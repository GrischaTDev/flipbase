-- Zweck: Der automatische Vinted-Abgleich läuft nach einer erneuten Anmeldung wieder an, wenn Flipbase ihn
-- selbst abgeschaltet hatte. Eine bewusste Pause bleibt bestehen. Automatische Favoritennachrichten, die einen
-- Tag nach ihrem Termin nicht heraus sind, werden ausgelassen statt dauerhaft zu warten.
-- Betroffen: public.marketplace_sync_schedules (neu: resume_after_login), public.marketplace_favorite_message_events
-- (nur Zustand wartender Einträge) und die unten ersetzten Funktionen.
-- Bestand: Abgeschaltete Zeitpläne laufen nur wieder an, wenn der letzte planmäßige Abruf an der Anmeldung
-- scheiterte und seitdem ausschließlich die Neuanmeldung den Zeitplan verändert hat.

set local lock_timeout='15s';
select pg_advisory_xact_lock(91731,1);

alter table public.marketplace_sync_schedules add column resume_after_login boolean not null default false;
comment on column public.marketplace_sync_schedules.resume_after_login is 'Flipbase hat den Abgleich selbst abgeschaltet; die nächste bestätigte Anmeldung startet ihn wieder.';

-- Merkt sich eine Abschaltung durch Flipbase selbst (Anmeldung, Zugriff, Sicherheitsprüfung).
-- Eine bewusste Pause trägt keinen solchen Grund und läuft deshalb nie von allein wieder an.
create or replace function public.marketplace_mark_sync_schedule_resumable()
returns trigger language plpgsql volatile security invoker set search_path = '' as $$
begin
  if new.enabled then
    new.resume_after_login := false;
  elsif old.enabled then
    new.resume_after_login := coalesce(new.paused_reason in ('needs_login','forbidden','challenge'),false);
  end if;
  return new;
end;
$$;
revoke all on function public.marketplace_mark_sync_schedule_resumable() from public, anon, authenticated;
create trigger marketplace_mark_sync_schedule_resumable before update of enabled on public.marketplace_sync_schedules
  for each row execute function public.marketplace_mark_sync_schedule_resumable();

create or replace function public.marketplace_browser_confirm_account(
  p_workspace_id uuid,
  p_connection_id uuid,
  p_session_id uuid,
  p_user_id uuid,
  p_external_account_id text,
  p_username text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_connection public.marketplace_connections;
  v_session public.marketplace_browser_sessions;
  v_observed_at timestamptz := clock_timestamp();
begin
  -- Gleiche Sperrreihenfolge wie Zeitplanänderungen und Dispatcher.
  perform pg_advisory_xact_lock(91731, 1);
  if p_external_account_id is null or p_external_account_id !~ '^[1-9][0-9]{0,31}$'
    or p_username is null or char_length(btrim(p_username)) not between 1 and 120
    or p_username ~ '[[:cntrl:]]'
  then
    raise exception 'Ungültige Vinted-Identität' using errcode = '22023';
  end if;

  select * into v_connection
    from public.marketplace_connections
    where workspace_id = p_workspace_id and id = p_connection_id and marketplace = 'vinted'
    for update;
  if not found or v_connection.execution_mode <> 'cloud' or v_connection.status in ('paused', 'blocked') then
    raise exception 'Kontoverbindung nicht verfügbar' using errcode = '42501';
  end if;

  select * into v_session
    from public.marketplace_browser_sessions
    where public_id = p_session_id and workspace_id = p_workspace_id
      and connection_id = p_connection_id and started_by = p_user_id
    for update;
  if not found or v_session.state <> 'active' or v_session.expires_at <= v_observed_at then
    raise exception 'Browsersitzung nicht verfügbar' using errcode = '42501';
  end if;

  if not public.marketplace_sync_authorization_valid(p_workspace_id,p_user_id)
    or not exists (
      select 1 from public.workspace_members
      where workspace_id = p_workspace_id and user_id = p_user_id and role in ('owner', 'admin')
    )
    or not exists (
      select 1 from public.workspaces where id = p_workspace_id and archived_at is null
    )
  then
    raise exception 'Kontozugriff verweigert' using errcode = '42501';
  end if;

  if v_connection.external_account_id is not null
    and v_connection.external_account_id <> p_external_account_id
  then
    raise exception 'Anderes Vinted-Konto angemeldet' using errcode = '23505';
  end if;

  update public.marketplace_connections
    set external_account_id = p_external_account_id,
      status = 'connected',
      capabilities = jsonb_set(capabilities, '{profile.read}', '"verified"'::jsonb, true),
      updated_at = v_observed_at
    where id = p_connection_id;

  -- Neue bestätigte Konten erhalten die Standardautomatik. Eine vorhandene
  -- Pause oder ein bewusst gewählter Abstand wird niemals überschrieben.
  insert into public.marketplace_sync_schedules
    (workspace_id, connection_id, enabled, activated_by, interval_minutes, next_due_at)
  values (p_workspace_id, p_connection_id, true, p_user_id, 15,
    v_observed_at + interval '15 minutes')
  on conflict (workspace_id, connection_id) do nothing;

  -- Die bestätigte Identität löst nur den alten Anmeldefehler. Hatte Flipbase den
  -- Abgleich deshalb selbst abgeschaltet, läuft er wieder an. Eine bewusste Pause
  -- bleibt erhalten; veraltete Auftragsabschlüsse dürfen ihn nicht zurücksetzen.
  update public.marketplace_sync_schedules
    set paused_reason = null, retry_after = null, consecutive_failures = 0,
      enabled = enabled or resume_after_login,
      next_due_at = case when resume_after_login
        then public.marketplace_next_sync_due_at(workspace_id, connection_id, interval_minutes)
        else next_due_at end,
      authorization_version = authorization_version + 1, updated_at = v_observed_at
    where workspace_id = p_workspace_id and connection_id = p_connection_id
      and paused_reason = 'needs_login';

  insert into public.marketplace_account_entries
    (workspace_id, connection_id, kind, external_id, body, sort_at, observed_at)
  values (
    p_workspace_id, p_connection_id, 'profile', p_external_account_id,
    jsonb_build_object('username', btrim(p_username), 'displayName', btrim(p_username)),
    v_observed_at, v_observed_at
  )
  on conflict (workspace_id, connection_id, kind, external_id)
  do update set body = public.marketplace_account_entries.body || excluded.body;

  return jsonb_build_object('workspaceId', p_workspace_id,
    'connectionId', p_connection_id, 'externalAccountId', p_external_account_id,
    'username', btrim(p_username));
end;
$$;

create or replace function public.marketplace_sync_finish(p_operation_id uuid,p_runner_id uuid,p_worker_epoch bigint,p_outcome jsonb)
returns boolean language plpgsql volatile security invoker set search_path = '' as $$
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
    -- Hatte Flipbase den Abgleich wegen dieser Warnung selbst abgeschaltet, läuft er wieder an.
    update public.marketplace_sync_schedules set paused_reason=null,retry_after=null,
      consecutive_failures=0,enabled=enabled or resume_after_login,
      next_due_at=case when (enabled and next_due_at is not null) or resume_after_login
        then least(next_due_at,public.marketplace_next_sync_due_at(workspace_id,connection_id,interval_minutes)) else next_due_at end,
      updated_at=clock_timestamp()
      where id=v_schedule.id and paused_reason in ('needs_login','forbidden','challenge','network','timeout','browser_context','read_failed','inbox_read_failed','invalid_response','server','interrupted')
        and updated_at<=v_operation.started_at;
  end if;
  return true;
end;
$$;

create or replace function public.marketplace_set_sync_schedule (
  p_workspace_id          uuid,
  p_connection_id         uuid,
  p_enabled               boolean,
  p_interval_minutes      integer,
  p_authorization_version bigint
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  AS $function$
declare v_schedule public.marketplace_sync_schedules;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage(p_workspace_id) then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  perform 1 from public.marketplace_connections where workspace_id = p_workspace_id and id = p_connection_id and marketplace = 'vinted'
    and (not p_enabled or (execution_mode = 'cloud' and status = 'connected')) for update;
  if not found then raise exception 'Konto nicht verbunden' using errcode = '22023'; end if;
  if p_enabled is null or p_interval_minutes is null or p_interval_minutes not in (3,5,10,15,30,60) or p_authorization_version is null or p_authorization_version < 0 then
    raise exception 'Ungültiger Zeitplan' using errcode = '22023';
  end if;
  select * into v_schedule from public.marketplace_sync_schedules where workspace_id = p_workspace_id and connection_id = p_connection_id for update;
  if coalesce(v_schedule.authorization_version,0) <> p_authorization_version then raise exception 'Zeitplan wurde zwischenzeitlich geändert' using errcode = '40001'; end if;
  if not public.marketplace_sync_authorization_valid(p_workspace_id,(select auth.uid())) then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  insert into public.marketplace_sync_schedules(workspace_id,connection_id,enabled,activated_by,interval_minutes,next_due_at)
    values(p_workspace_id,p_connection_id,p_enabled,public.marketplace_sync_actor(p_workspace_id),p_interval_minutes,case when p_enabled then clock_timestamp()+make_interval(mins=>p_interval_minutes) end)
    on conflict(workspace_id,connection_id) do update set enabled=excluded.enabled,activated_by=excluded.activated_by,
      authorization_version=public.marketplace_sync_schedules.authorization_version+1,interval_minutes=excluded.interval_minutes,next_due_at=excluded.next_due_at,
      paused_reason=null,retry_after=null,consecutive_failures=0,resume_after_login=false,updated_at=clock_timestamp();
  update public.marketplace_operations set state='failed',error_code='access',finished_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=p_connection_id and state='queued' and authorization_kind='scheduled_read'
      and schedule_authorization_version is distinct from (select authorization_version from public.marketplace_sync_schedules where workspace_id=p_workspace_id and connection_id=p_connection_id);
  return public.marketplace_read_sync_schedule(p_workspace_id,p_connection_id);
end;
$function$;

-- Eine automatische Favoritennachricht, die einen Tag nach ihrem Termin nicht heraus ist, kommt zu spät:
-- Sie bleibt weder dauerhaft auf „Wartet“ noch geht sie nach einer langen Pause plötzlich an Interessenten.
create or replace function public.marketplace_expire_waiting_favorites()
returns void language sql volatile security invoker set search_path='' as $$
  update public.marketplace_favorite_message_events e set state='skipped',error_code='expired',updated_at=clock_timestamp()
    where e.origin='automation' and e.state='queued'
      and e.event_at+interval '1 day'+make_interval(mins=>coalesce((select (s.config->>'delayMinutes')::integer
        from public.marketplace_favorite_message_settings s where s.workspace_id=e.workspace_id and s.connection_id=e.connection_id),0))<=clock_timestamp();
  update public.marketplace_favorite_message_events e set offer_state='skipped',offer_error_code='expired',updated_at=clock_timestamp()
    where e.origin='automation' and e.state='sent' and e.offer_state='pending' and e.updated_at+interval '1 day'<=clock_timestamp();
$$;
revoke all on function public.marketplace_expire_waiting_favorites() from public,anon,authenticated;
grant execute on function public.marketplace_expire_waiting_favorites() to service_role;

create or replace function public.marketplace_browser_prepare_work(p_worker_id uuid,p_worker_epoch bigint,p_include_scheduled boolean)
returns void language plpgsql volatile security invoker set search_path='' as $$
begin
  perform public.marketplace_account_actions_recover(p_worker_id,p_worker_epoch);
  perform public.marketplace_account_actions_purge_history();
  -- Je Konto wartet höchstens ein Abruf. Fehlt dem Auftraggeber die Berechtigung, würde sein Auftrag
  -- nie übernommen und alle weiteren Abrufe dieses Kontos aufhalten.
  update public.marketplace_operations o set state='failed',error_code='access',finished_at=clock_timestamp()
    where o.state='queued' and not public.marketplace_sync_authorization_valid(o.workspace_id,o.requested_by);
  if p_include_scheduled then perform public.marketplace_sync_prepare_scheduled(); end if;
  perform public.marketplace_expire_cloud_listing_attempts();
  update public.marketplace_local_message_outbox m set state='outcome_unknown',error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='cloud' and state='sending' and (lease_expires_at<=clock_timestamp() or exists(select 1 from public.marketplace_browser_sessions where public_id=m.cloud_browser_session_id and state='closed'));
  update public.marketplace_local_message_outbox m set state='queued',claim_token=null,lease_expires_at=null,cloud_browser_session_id=null,cloud_worker_id=null,cloud_worker_epoch=null,cloud_runner_id=null,updated_at=clock_timestamp()
    where execution_mode='cloud' and state='claimed' and exists(select 1 from public.marketplace_browser_sessions where public_id=m.cloud_browser_session_id and state='closed');
  update public.marketplace_local_message_outbox m set state='cancelled',error_code='authorization_expired',updated_at=clock_timestamp()
    where execution_mode='cloud' and state in ('queued','claimed') and not public.team_message_permission_valid(workspace_id,connection_id,requested_by,cloud_authorization_version);
  update public.marketplace_negotiation_jobs j set state='outcome_unknown',error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='cloud' and state='sending' and (lease_expires_at<=clock_timestamp() or exists(select 1 from public.marketplace_browser_sessions where public_id=j.cloud_browser_session_id and state='closed'));
  update public.marketplace_negotiation_jobs j set state='queued',claim_token=null,lease_expires_at=null,cloud_browser_session_id=null,cloud_worker_id=null,cloud_worker_epoch=null,cloud_runner_id=null,updated_at=clock_timestamp()
    where execution_mode='cloud' and state='claimed' and exists(select 1 from public.marketplace_browser_sessions where public_id=j.cloud_browser_session_id and state='closed');
  update public.marketplace_favorite_message_events e set state='outcome_unknown',error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='cloud' and state='sending' and (lease_expires_at<=clock_timestamp() or exists(select 1 from public.marketplace_browser_sessions where public_id=e.cloud_browser_session_id and state='closed'));
  update public.marketplace_favorite_message_events e set offer_state='outcome_unknown',offer_error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='cloud' and offer_state='sending' and (lease_expires_at<=clock_timestamp() or exists(select 1 from public.marketplace_browser_sessions where public_id=e.cloud_browser_session_id and state='closed'));
  update public.marketplace_favorite_message_events e set state=case when state='claimed' then 'queued' else state end,offer_state=case when offer_state='claimed' then 'pending' else offer_state end,
    claim_token=null,lease_expires_at=null,cloud_browser_session_id=null,cloud_worker_id=null,cloud_worker_epoch=null,cloud_runner_id=null,updated_at=clock_timestamp()
    where execution_mode='cloud' and (state='claimed' or offer_state='claimed') and exists(select 1 from public.marketplace_browser_sessions where public_id=e.cloud_browser_session_id and state='closed');
  perform public.marketplace_expire_waiting_favorites();
end;
$$;

-- Noch bestehende Abschaltungen durch Flipbase selbst.
update public.marketplace_sync_schedules set resume_after_login=true
  where not enabled and paused_reason in ('needs_login','forbidden','challenge');

-- Zwei Freigabestände seit dem letzten Abruf: Abschaltung durch Flipbase und Neuanmeldung. Jede Änderung
-- durch den Nutzer hätte den Stand weiter erhöht.
update public.marketplace_sync_schedules schedule set enabled=true,updated_at=clock_timestamp(),
    next_due_at=public.marketplace_next_sync_due_at(schedule.workspace_id,schedule.connection_id,schedule.interval_minutes)
  from public.marketplace_connections connection
  where (connection.workspace_id,connection.id)=(schedule.workspace_id,schedule.connection_id)
    and not schedule.enabled and schedule.paused_reason is null
    and connection.execution_mode='cloud' and connection.status='connected' and not connection.account_banned
    and exists(select 1 from (select operation.state,operation.error_code,operation.schedule_authorization_version
        from public.marketplace_operations operation where operation.schedule_id=schedule.id
        order by operation.created_at desc limit 1) latest
      where latest.state='failed' and latest.error_code='identity'
        and schedule.authorization_version=latest.schedule_authorization_version+2);
