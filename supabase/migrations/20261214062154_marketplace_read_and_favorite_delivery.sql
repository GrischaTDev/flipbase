-- Favoritentexte vor dem Versand bereinigen und Wartegründe in marketplace_sync_schedules und kleinanzeigen_sync_runs unterscheiden.
-- Beide Prüfbedingungen werden in derselben Transaktion um Fehlercodes erweitert. Bestehende Werte bleiben zulässig.
-- Migration unit 1: schema_changes
-- Transaction mode: transactional
-- Boundary reason: default

set local check_function_bodies = off;

alter table public.kleinanzeigen_sync_runs
  drop constraint kleinanzeigen_sync_runs_error_code_check;

alter table public.marketplace_sync_schedules
  drop constraint marketplace_sync_schedules_paused_reason_check;

create or replace function public.kleinanzeigen_fail_sync (
  p_workspace_id        uuid,
  p_connection_id       bigint,
  p_token_hash          text,
  p_generation          bigint,
  p_run_id              bigint,
  p_claim_token         text,
  p_external_account_id text,
  p_error_code          text
)
  returns jsonb
  language plpgsql
  set search_path to ''
  as $function$
declare v_run public.kleinanzeigen_sync_runs;
begin
 v_run:=public.kleinanzeigen_locked_sync(p_workspace_id,p_connection_id,p_token_hash,p_generation,p_run_id,p_claim_token,p_external_account_id);
 if v_run.state<>'reading' then raise exception 'Bestätigten Abgleich nicht nachträglich ändern.' using errcode='55000'; end if;
 if p_error_code is null or p_error_code not in ('schema_changed','page_timeout','extension_unreachable','needs_login','interrupted','account_changed','unsupported','access_revoked') then raise exception 'Ungültiger Abbruchgrund.' using errcode='22023'; end if;
 update public.kleinanzeigen_sync_runs set state='failed',error_code=p_error_code,completed_at=clock_timestamp() where id=v_run.id;
 return jsonb_build_object('workspaceId',p_workspace_id,'connectionId',p_connection_id::text,'runId',v_run.id::text,'generation',p_generation,'state','failed','errorCode',p_error_code);
end;
$function$;

create or replace function public.marketplace_prepare_favorite_message (
  p_event       public.marketplace_favorite_message_events,
  p_config      jsonb,
  p_publication jsonb,
  p_at          timestamp with time zone
)
  returns table (
    message_text                   text,
    offer_config                   jsonb,
    error_code                     text,
    message_offer_base_price_cents bigint
  )
  language plpgsql
  stable
  set search_path to ''
  as $function$
declare
  v_default_offer jsonb := nullif(p_config->'offer', 'null'::jsonb);
  v_discount jsonb;
  v_discount_percent numeric;
  v_price numeric;
  v_price_cents bigint;
  v_offer_price_cents bigint;
begin
  select discount_percent into v_discount_percent from public.marketplace_listing_favorite_discounts
    where workspace_id = p_event.workspace_id and connection_id = p_event.connection_id
      and external_account_id = p_event.external_account_id and item_id = p_event.item_id;
  v_discount := case when v_discount_percent is null then v_default_offer else jsonb_build_object('type', 'percentage', 'value', v_discount_percent) end;
  -- Der Inseratsrabatt ändert den Betrag. Nur die Kontoeinstellung gibt das separate Angebot frei.
  offer_config := case when v_default_offer is not null then v_discount end;
  if jsonb_typeof(p_publication->'price') = 'number' then v_price := (p_publication->>'price')::numeric; end if;
  message_text := public.marketplace_favorite_message_text(p_config, v_price, p_at, p_event.id);
  if strpos(message_text, '{discountPercent}') > 0 then
    if v_price between 0.01 and 1000000 and v_price = round(v_price, 2)
      and (v_discount->>'type' <> 'amount' or coalesce(p_publication->>'currency', 'EUR') = 'EUR') then
      v_price_cents := (v_price * 100)::bigint;
      v_offer_price_cents := public.marketplace_favorite_offer_price(v_discount, v_price_cents);
    end if;
    if v_offer_price_cents is not null then
      v_discount_percent := case v_discount->>'type'
        when 'percentage' then (v_discount->>'value')::numeric
        when 'amount' then round((v_price_cents - v_offer_price_cents) * 100::numeric / v_price_cents, 2)
      end;
    end if;
    if v_offer_price_cents is null or v_discount_percent <= 0 then
      message_text := null;
      offer_config := null;
      error_code := 'discount_unavailable';
      return next;
      return;
    end if;
    message_text := replace(message_text, '{discountPercent}', replace(trim_scale(v_discount_percent)::text, '.', ',') || ' %');
    -- Bei einem Euro-Rabatt bleibt der versprochene Prozentsatz nur beim gleichen Artikelpreis gültig.
    if offer_config->>'type' = 'amount' then message_offer_base_price_cents := v_price_cents; end if;
  end if;
  -- Vor dem Speichern des Versandauftrags bereinigen. Nachricht und Folgeangebot
  -- prüfen denselben Text. Umbrüche innerhalb der Vorlage bleiben unverändert.
  message_text := btrim(replace(message_text, '{article}', p_event.title), E' \t\n\r' || chr(160) || chr(8239));
  if char_length(message_text) not between 1 and 2000 then error_code := 'invalid_template'; end if;
  return next;
end;
$function$;

create or replace function public.marketplace_sync_finish (
  p_operation_id uuid,
  p_runner_id    uuid,
  p_worker_epoch bigint,
  p_outcome      jsonb
)
  returns boolean
  language plpgsql
  set search_path to ''
  as $function$
declare v_operation public.marketplace_operations; v_schedule public.marketplace_sync_schedules; v_reason text; v_retry timestamptz; v_failures integer; v_soft_login boolean := false;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform 1 from public.marketplace_worker_runtime where id=1 and worker_epoch=p_worker_epoch and expires_at>clock_timestamp() for update;
  if not found then return false; end if;
  select * into v_operation from public.marketplace_operations where id=p_operation_id;
  if not found then return false; end if;
  perform 1 from public.marketplace_connections where workspace_id=v_operation.workspace_id and id=v_operation.connection_id for update;
  if v_operation.schedule_id is not null then
    select * into v_schedule from public.marketplace_sync_schedules where id=v_operation.schedule_id for update;
  elsif v_operation.authorization_kind='manual_read' then
    select * into v_schedule from public.marketplace_sync_schedules
      where workspace_id=v_operation.workspace_id and connection_id=v_operation.connection_id for update;
  end if;
  select * into v_operation from public.marketplace_operations where id=p_operation_id and state='running' and runner_id=p_runner_id and worker_epoch=p_worker_epoch for update;
  if not found then return false; end if;
  if jsonb_typeof(p_outcome) is distinct from 'object' or p_outcome->>'state' is null or p_outcome->>'state' not in ('succeeded','failed') then raise exception 'Ungültiger Auftragsabschluss' using errcode='22023'; end if;
  if p_outcome->>'state'='succeeded' and (v_operation.observed_at is null or v_operation.counts is null or v_operation.source_results is null) then raise exception 'Bestätigter Import fehlt' using errcode='22023'; end if;
  v_reason := p_outcome->>'pausedReason';
  if v_reason is not null and v_reason not in ('needs_login','forbidden','challenge','rate_limited','network','timeout','browser_context','read_failed','inbox_read_failed','invalid_response','server','retry_limit','access_revoked','cleanup','interrupted') then raise exception 'Ungültiger Pausengrund' using errcode='22023'; end if;
  if p_outcome->>'retryAfter' is not null then
    begin v_retry := (p_outcome->>'retryAfter')::timestamptz;
    exception when invalid_datetime_format or datetime_field_overflow then raise exception 'Ungültige Wartezeit' using errcode='22023'; end;
    if not isfinite(v_retry) then raise exception 'Ungültige Wartezeit' using errcode='22023'; end if;
    v_retry := least(greatest(v_retry,clock_timestamp()+interval '15 minutes'),clock_timestamp()+interval '1 day');
  end if;
  -- Quellenfehler wirken auch bei einer insgesamt erfolgreich übernommenen Teilantwort.
  if v_reason is null and exists(select 1 from jsonb_each(coalesce(v_operation.source_results,'{}')) a where a.value->>'failure'='unauthorized') then v_reason:='needs_login'; end if;
  if v_reason is null and exists(select 1 from jsonb_each(coalesce(v_operation.source_results,'{}')) a where a.value->>'failure'='forbidden') then v_reason:='forbidden'; end if;
  if v_reason is null and exists(select 1 from jsonb_each(coalesce(v_operation.source_results,'{}')) a where a.value->>'failure'='rate_limited') then v_reason:='rate_limited'; end if;
  -- Ein einzelner vorübergehender Teilfehler in einem sonst übernommenen Abgleich ist keine
  -- Kontostörung: kein Warnschild und kein Aufschub, der nächste reguläre Abruf liest erneut.
  if v_reason is null and p_outcome->>'state'<>'succeeded' then
    select case when failure='provider_unavailable' then 'server' else failure end into v_reason
      from (select value->>'failure' as failure from jsonb_each(coalesce(v_operation.source_results,'{}'))) sources
      where failure in ('network','timeout','browser_context','provider_unavailable','invalid_response')
      order by array_position(array['network','timeout','browser_context','provider_unavailable','invalid_response'],failure)
      limit 1;
  end if;
  if exists(select 1 from public.marketplace_browser_sessions where public_id=v_operation.browser_session_id and state in ('active','stopping')) then v_reason:='cleanup'; end if;
  update public.marketplace_operations set state=p_outcome->>'state',stage='cleanup',error_code=case when v_reason='cleanup' then 'cleanup' else p_outcome->>'errorCode' end,finished_at=clock_timestamp() where id=p_operation_id;
  -- Kein alter Abschluss darf eine inzwischen neu erteilte Freigabe umschreiben.
  if v_operation.authorization_kind='scheduled_read' and v_schedule.id is not null and v_schedule.authorization_version=v_operation.schedule_authorization_version then
    v_failures:=case when v_reason is null then 0 else v_schedule.consecutive_failures+1 end;
    if v_reason in ('network','timeout','browser_context','read_failed','inbox_read_failed','invalid_response','server','interrupted','cleanup') then
      if v_failures>=3 then
        v_reason:='retry_limit';
      elsif v_reason in ('server','interrupted','cleanup') then
        -- Ein Dienstausfall oder eine offene Sitzung behält die bisherige Rückfallzeit.
        v_retry:=clock_timestamp()+make_interval(mins=>15*(2^v_failures)::integer);
      elsif v_failures=1 and v_reason in ('read_failed','inbox_read_failed') then
        -- Ohne Verbindungsfehler keine zusätzliche Sperre für manuelle Aufträge.
        -- Die Automatik wartet auf einen erfolgreichen regulären Abruf.
        v_retry:=null;
      else
        -- Ein Intervall, dann zwei. Bei langen Intervallen die Schreibpause nicht verlängern.
        v_retry:=clock_timestamp()+make_interval(mins=>least(30,v_schedule.interval_minutes)*v_failures);
      end if;
    elsif v_reason='needs_login' and v_failures<3 then
      -- Vinted bestätigt eine gültige Anmeldung gelegentlich nicht sofort. Erst die dritte
      -- Ablehnung in Folge beendet die Freigabe; bis dahin läuft der nächste reguläre Abruf.
      v_soft_login:=true;
    elsif v_reason='rate_limited' then v_retry:=coalesce(v_retry,clock_timestamp()+interval '15 minutes'); end if;
    update public.marketplace_sync_schedules set
      enabled=case when not v_soft_login and v_reason in ('needs_login','forbidden','challenge','access_revoked','retry_limit') then false else enabled end,
      authorization_version=authorization_version+case when not v_soft_login and v_reason in ('needs_login','forbidden','challenge','access_revoked','retry_limit') then 1 else 0 end,
      paused_reason=v_reason,retry_after=v_retry,consecutive_failures=v_failures,
      last_success_at=case when p_outcome->>'state'='succeeded' and v_reason is null then v_operation.observed_at else last_success_at end,
      next_due_at=case when not v_soft_login and v_reason in ('needs_login','forbidden','challenge','access_revoked','retry_limit') then null else greatest(public.marketplace_next_sync_due_at(v_schedule.workspace_id,v_schedule.connection_id,v_schedule.interval_minutes),v_retry) end,
      updated_at=clock_timestamp() where id=v_schedule.id;
  elsif v_operation.authorization_kind='manual_read' and p_outcome->>'state'='succeeded'
    and p_outcome->>'errorCode' is null and v_reason is null
    and v_operation.source_results->'profile'->>'status'='complete'
    and not exists(select 1 from jsonb_each(v_operation.source_results) a where a.value->>'failure' is not null)
    and public.marketplace_sync_authorization_valid(v_operation.workspace_id,v_operation.requested_by) then
    -- Ein neuer bestätigter Abruf löst die alte Anbieter- oder Verbindungswarnung und holt einen
    -- dadurch aufgeschobenen Abruf auf das gewählte Intervall zurück. Eine Pause, Wartezeit des
    -- Anbieters, Freigabeänderung nach Abrufbeginn oder ungeklärte Bereinigung bleibt erhalten.
    update public.marketplace_sync_schedules set paused_reason=null,retry_after=null,
      consecutive_failures=0,
      next_due_at=case when enabled and next_due_at is not null
        then least(next_due_at,public.marketplace_next_sync_due_at(workspace_id,connection_id,interval_minutes)) else next_due_at end,
      updated_at=clock_timestamp()
      where id=v_schedule.id and paused_reason in ('needs_login','forbidden','challenge','network','timeout','browser_context','read_failed','inbox_read_failed','invalid_response','server','interrupted')
        and updated_at<=v_operation.started_at;
  end if;
  return true;
end;
$function$;

alter table public.kleinanzeigen_sync_runs
  add constraint kleinanzeigen_sync_runs_error_code_check
    check
    (error_code = any (array['schema_changed'::text, 'page_timeout'::text, 'extension_unreachable'::text, 'needs_login'::text, 'interrupted'::text, 'account_changed'::text,
    'unsupported'::text, 'access_revoked'::text]));

alter table public.marketplace_sync_schedules
  add constraint marketplace_sync_schedules_paused_reason_check
    check
    (paused_reason = any (array['needs_login'::text, 'forbidden'::text, 'challenge'::text, 'rate_limited'::text, 'network'::text, 'timeout'::text, 'browser_context'::text,
    'read_failed'::text, 'inbox_read_failed'::text, 'invalid_response'::text, 'server'::text, 'retry_limit'::text, 'access_revoked'::text, 'cleanup'::text, 'interrupted'::text]));

create or replace trigger platform_error_log
  after update of paused_reason on public.marketplace_sync_schedules
  for each row
  execute function
    public.platform_error_log_state_change('vinted_sync', 'paused_reason', 'retry_limit,needs_login,forbidden,challenge,access_revoked',
    'network,timeout,browser_context,read_failed,inbox_read_failed,invalid_response,server,interrupted,rate_limited,cleanup', 'paused_reason');
