-- Vinted-Kontosperre am verbundenen Konto erkennen, Schreib-/Automatikpfade sperren
-- und Chatverlauf sowie Geldbeutel weiter abrufbar halten (mit automatischer Freigabe nach Entsperrung).
alter table public.marketplace_connections
  add column account_banned boolean not null default false,
  add column account_banned_at timestamptz,
  add column account_ban_until timestamptz,
  add constraint marketplace_connections_account_ban_check check (
    (not account_banned and account_banned_at is null and account_ban_until is null)
    or (account_banned and account_banned_at is not null)
  );

comment on column public.marketplace_connections.account_banned is 'Vom Anbieter gemeldete Kontosperre (z. B. Vinted is_account_banned). Schreibaktionen und Automatisierungen sind gesperrt; Chatverlauf und Geldbeutel bleiben lesbar.';
comment on column public.marketplace_connections.account_banned_at is 'Erster Beobachtungszeitpunkt der aktuellen Anbietersperre.';
comment on column public.marketplace_connections.account_ban_until is 'Optionales Sperrende vom Anbieter bei befristeter Sperre; null bei dauerhafter Sperre.';

create or replace function public.marketplace_account_ban_apply(
  p_connection_id uuid,
  p_ban jsonb,
  p_observed_at timestamptz
)
returns void
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_banned boolean;
  v_ban_until timestamptz;
begin
  if p_ban is null or p_ban = 'null'::jsonb then
    return;
  end if;
  if jsonb_typeof(p_ban) is distinct from 'object'
    or exists (select 1 from jsonb_object_keys(p_ban) field where field <> all(array['banned', 'banDate']))
    or jsonb_typeof(p_ban->'banned') is distinct from 'boolean'
  then
    raise exception 'Ungültiger Kontosperrstatus' using errcode = '22023';
  end if;
  v_banned := (p_ban->>'banned')::boolean;
  if p_ban ? 'banDate' and p_ban->'banDate' <> 'null'::jsonb then
    if not v_banned or jsonb_typeof(p_ban->'banDate') is distinct from 'string' then
      raise exception 'Ungültiges Sperrende' using errcode = '22023';
    end if;
    begin
      v_ban_until := (p_ban->>'banDate')::timestamptz;
    exception when invalid_datetime_format or datetime_field_overflow then
      raise exception 'Ungültiges Sperrende' using errcode = '22023';
    end;
    if not isfinite(v_ban_until) then
      raise exception 'Ungültiges Sperrende' using errcode = '22023';
    end if;
  end if;
  if v_banned then
    update public.marketplace_connections
      set account_banned = true,
        account_banned_at = coalesce(account_banned_at, p_observed_at),
        account_ban_until = v_ban_until,
        updated_at = clock_timestamp()
      where id = p_connection_id
        and (not account_banned or account_ban_until is distinct from v_ban_until);
  else
    update public.marketplace_connections
      set account_banned = false,
        account_banned_at = null,
        account_ban_until = null,
        updated_at = clock_timestamp()
      where id = p_connection_id
        and (account_banned or account_banned_at is not null or account_ban_until is not null);
  end if;
end;
$$;
revoke all on function public.marketplace_account_ban_apply(uuid, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.marketplace_account_ban_apply(uuid, jsonb, timestamptz) to service_role;

-- Ein Kontowechsel oder eine Trennung darf keine alte Anbietersperre auf das nächste Konto übernehmen.
create or replace function public.marketplace_reset_account_ban_on_identity_change()
returns trigger
language plpgsql
volatile
security invoker
set search_path = ''
as $$
begin
  if new.external_account_id is distinct from old.external_account_id or new.status = 'disconnected' then
    new.account_banned := false;
    new.account_banned_at := null;
    new.account_ban_until := null;
  end if;
  return new;
end;
$$;
revoke all on function public.marketplace_reset_account_ban_on_identity_change() from public, anon, authenticated;
create trigger marketplace_reset_account_ban_on_identity_change
  before update of external_account_id, status on public.marketplace_connections
  for each row execute function public.marketplace_reset_account_ban_on_identity_change();

-- Bei erkannter Kontosperre werden wartende Schreib- und Automatikaufträge sofort abgebrochen;
-- Freigaben bleiben erhalten, damit eine spätere Entsperrung das Konto selbstständig wieder freigibt.
create or replace function public.marketplace_cancel_writes_on_account_ban()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(91731, 1);
  update public.marketplace_cloud_ips ip
    set retired_after_ban_at = coalesce(ip.retired_after_ban_at, clock_timestamp())
    from public.marketplace_cloud_setups setup
    where setup.cloud_ip_id = ip.id
      and setup.workspace_id = new.workspace_id
      and setup.connection_id = new.id
      and setup.state <> 'cancelled'
      and ip.retired_after_ban_at is null;
  update public.marketplace_account_actions
    set state = case
        when state = 'queued' then 'cancelled'
        when write_started_at is null then 'failed'
        else 'outcome_unknown'
      end,
      error_code = 'account_banned',
      finished_at = clock_timestamp(),
      lease_expires_at = null
    where workspace_id = new.workspace_id
      and connection_id = new.id
      and kind not in ('conversations_read', 'cloud_session_open', 'cloud_setup_open', 'outcome_reconcile')
      and state in ('queued', 'running');
  update public.marketplace_listing_jobs
    set state = case when started_at is not null then 'outcome_unknown' else 'cancelled' end,
      error_code = 'account_banned',
      lease_expires_at = null
    where workspace_id = new.workspace_id
      and connection_id = new.id
      and state in ('queued', 'paused', 'claimed', 'writing');
  update public.marketplace_local_message_outbox
    set state = 'cancelled',
      error_code = 'account_banned',
      lease_expires_at = null,
      updated_at = clock_timestamp()
    where workspace_id = new.workspace_id
      and connection_id = new.id
      and state in ('queued', 'claimed');
  update public.marketplace_negotiation_jobs
    set state = 'cancelled',
      error_code = 'account_banned',
      lease_expires_at = null,
      updated_at = clock_timestamp()
    where workspace_id = new.workspace_id
      and connection_id = new.id
      and state in ('queued', 'claimed');
  update public.marketplace_favorite_message_events
    set state = 'cancelled',
      error_code = 'account_banned',
      lease_expires_at = null,
      updated_at = clock_timestamp()
    where workspace_id = new.workspace_id
      and connection_id = new.id
      and state in ('queued', 'claimed');
  update public.marketplace_favorite_message_events
    set offer_state = 'skipped',
      offer_error_code = 'account_banned',
      lease_expires_at = null,
      updated_at = clock_timestamp()
    where workspace_id = new.workspace_id
      and connection_id = new.id
      and offer_state in ('pending', 'claimed');
  return null;
end;
$$;
revoke all on function public.marketplace_cancel_writes_on_account_ban() from public, anon, authenticated, service_role;
create trigger marketplace_cancel_writes_on_account_ban
  after update of account_banned on public.marketplace_connections
  for each row when (not old.account_banned and new.account_banned)
  execute function public.marketplace_cancel_writes_on_account_ban();

create or replace function public.marketplace_list_connections(p_workspace_id uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if not public.marketplace_can_manage(p_workspace_id) then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  return jsonb_build_object('canManage', true, 'connections', coalesce((
    select jsonb_agg(jsonb_build_object(
      'workspaceId', c.workspace_id, 'connectionId', c.id, 'marketplace', c.marketplace,
      'displayName', c.display_name, 'externalAccountId', c.external_account_id,
      'status', c.status, 'executionMode', c.execution_mode, 'capabilities', c.capabilities,
      'allowedActions', case
        when c.account_banned then
          case when c.execution_mode = 'local' then
            jsonb_build_array('profile.read', 'listings.read') || case when c.capabilities->>'conversations.read' = 'verified' then jsonb_build_array('conversations.read') else '[]'::jsonb end
          else
            jsonb_build_array('profile.read', 'listings.read', 'metrics.read', 'conversations.read', 'sales.read')
          end
        when c.execution_mode = 'local' then
          jsonb_build_array('profile.read', 'listings.read') || case when c.capabilities->>'conversations.read' = 'verified' then jsonb_build_array('conversations.read') else '[]'::jsonb end
          || case when c.capabilities->>'messages.sendText' = 'verified' then jsonb_build_array('messages.sendText') else '[]'::jsonb end
        else
          jsonb_build_array('profile.read', 'listings.read', 'metrics.read', 'conversations.read', 'messages.sendText', 'listings.update', 'listings.publish', 'sales.read')
        end,
      'lastSyncedAt', c.last_synced_at,
      'accountBanned', c.account_banned,
      'accountBannedAt', c.account_banned_at,
      'accountBanUntil', c.account_ban_until
    ) order by c.sort_order, c.created_at, c.id) from public.marketplace_connections c
    where c.workspace_id = p_workspace_id and c.marketplace = 'vinted'
  ), '[]'::jsonb));
end;
$$;
revoke all on function public.marketplace_list_connections(uuid) from public, anon;
grant execute on function public.marketplace_list_connections(uuid) to authenticated;

create or replace function public.marketplace_apply_vinted_import(
  p_workspace_id uuid, p_connection_id uuid, p_session_id uuid, p_user_id uuid, p_snapshot jsonb
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_connection public.marketplace_connections;
  v_session public.marketplace_browser_sessions;
  v_observed_at timestamptz;
  v_entry jsonb;
  v_area text;
  v_status text;
  v_failure text;
  v_kind text;
  v_parent_id uuid;
  v_body jsonb;
  v_old_feedback jsonb;
  v_counts jsonb := '{"profile":0,"publication":0,"conversation":0,"message":0,"sale":0}';
begin
  if not public.workspace_access_is_valid(p_workspace_id) then raise exception 'Beta-Zugang ist abgelaufen oder gesperrt' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(91731, 1);
  -- Gleiche Sperrreihenfolge wie die bestehenden Browser-RPCs: Konto, dann Sitzung.
  select * into v_connection from public.marketplace_connections
    where workspace_id = p_workspace_id and id = p_connection_id and marketplace = 'vinted' for update;
  if not found or v_connection.execution_mode <> 'cloud' or v_connection.status <> 'connected' then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  select * into v_session from public.marketplace_browser_sessions
    where public_id = p_session_id and workspace_id = p_workspace_id and connection_id = p_connection_id
      and started_by = p_user_id for update;
  if not found or v_session.state <> 'active' or v_session.expires_at <= clock_timestamp() then
    raise exception 'Sitzungszugriff verweigert' using errcode = '42501';
  end if;
  -- Alte manuelle Sitzungen bleiben während des getrennten Worker-Rollouts nutzbar.
  if v_session.worker_epoch is not null and not exists (
    select 1 from public.marketplace_worker_runtime where worker_id = v_session.worker_id
      and worker_epoch = v_session.worker_epoch and expires_at > clock_timestamp()
  ) then raise exception 'Worker nicht mehr aktiv' using errcode = '42501'; end if;
  if v_session.account_action_id is not null and not exists (
    select 1 from public.marketplace_account_actions action where action.public_id=v_session.account_action_id
      and action.browser_session_id=v_session.public_id and action.kind='conversations_read' and action.state='running'
      and action.workspace_id=p_workspace_id and action.connection_id=p_connection_id and action.requested_by=p_user_id
      and action.worker_id=v_session.worker_id and action.worker_epoch=v_session.worker_epoch
      and public.marketplace_account_action_check(action.public_id,action.claim_token,action.worker_id,action.worker_epoch,action.runner_id,false)->>'active'='true'
      and p_snapshot->'areas'->'conversations'->>'status' is distinct from 'complete'
      and p_snapshot->'areas'->'publications'->>'status' is distinct from 'complete'
      and coalesce(p_snapshot->'rejectedSaleIds','[]'::jsonb)='[]'::jsonb
      and jsonb_typeof(p_snapshot->'entries')='array' and not exists(
        select 1 from jsonb_array_elements(p_snapshot->'entries') entry where entry->>'kind' not in ('profile','conversation','message','sale')
          or (entry->>'kind'='conversation' and entry->>'externalId' is distinct from action.external_id)
          or (entry->>'kind'='message' and entry->>'parentExternalId' is distinct from action.external_id)
          or (entry->>'kind'='sale' and (
            entry->'body'->>'externalConversationId' is distinct from action.external_id
            or entry->'body'->>'sellerId' is distinct from v_connection.external_account_id
            or not exists (
              select 1 from jsonb_array_elements(p_snapshot->'entries') conversation
              where conversation->>'kind'='conversation' and conversation->>'externalId'=action.external_id
                and conversation->'body'->'saleTrackingVersion'='3'::jsonb
                and conversation->'body'->>'saleTransactionId'=entry->>'externalId'
                and conversation->'body'->>'saleSellerId'=v_connection.external_account_id
                and conversation->'body'->>'detailCheckedAt'=p_snapshot->>'observedAt'
            )
          )))
  ) then raise exception 'Auftragsgebundener Importzugriff verweigert' using errcode='42501'; end if;
  if v_session.operation_id is not null and not exists (
    select 1 from public.marketplace_operations o
      left join public.marketplace_sync_schedules s on s.id=o.schedule_id and s.workspace_id=o.workspace_id and s.connection_id=o.connection_id
    where o.id=v_session.operation_id and o.browser_session_id=v_session.public_id and o.state='running'
      and o.workspace_id=p_workspace_id and o.connection_id=p_connection_id and o.requested_by=p_user_id
      and o.worker_epoch=v_session.worker_epoch and o.authorization_version=1 and o.lease_expires_at>clock_timestamp()
      and (o.authorization_kind='manual_read' or (o.authorization_kind='scheduled_read' and s.enabled
        and s.authorization_version=o.schedule_authorization_version and s.activated_by=o.requested_by))
  ) then raise exception 'Auftragsfreigabe widerrufen' using errcode='42501'; end if;
  -- Lesesperren verhindern Rechteentzug zwischen Prüfung und abschließendem Schreiben.
  if not public.marketplace_sync_authorization_valid(p_workspace_id,p_user_id) then
    raise exception 'Kontozugriff verweigert' using errcode = '42501';
  end if;
  perform 1 from public.workspace_members where workspace_id = p_workspace_id and user_id = p_user_id and role in ('owner', 'admin') for share;
  if not found then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  perform 1 from public.workspaces where id = p_workspace_id and archived_at is null for share;
  if not found then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;

  if jsonb_typeof(p_snapshot) is distinct from 'object'
    or jsonb_typeof(p_snapshot->'identity') is distinct from 'object'
    or p_snapshot->'identity'->>'id' is distinct from v_connection.external_account_id then
    raise exception 'Kontoidentität stimmt nicht überein' using errcode = '42501';
  end if;
  if jsonb_typeof(p_snapshot->'entries') is distinct from 'array'
    or jsonb_typeof(p_snapshot->'areas') is distinct from 'object'
    or jsonb_typeof(p_snapshot->'observedAt') is distinct from 'string'
    or (p_snapshot ? 'rejectedSaleIds' and jsonb_typeof(p_snapshot->'rejectedSaleIds') is distinct from 'array') then
    raise exception 'Ungültiger Import' using errcode = '22023';
  end if;
  begin
    v_observed_at := (p_snapshot->>'observedAt')::timestamptz;
  exception when invalid_datetime_format or datetime_field_overflow then
    raise exception 'Ungültige Abrufzeit' using errcode = '22023';
  end;
  if not isfinite(v_observed_at) or v_observed_at <= (
    select max(observed_at) from public.marketplace_account_sync_sources where workspace_id = p_workspace_id and connection_id = p_connection_id
  ) then raise exception 'Veralteter Import' using errcode = '22023'; end if;

  foreach v_area in array array['profile','publications','conversations','messages','sales','feedback'] loop
    v_status := p_snapshot->'areas'->v_area->>'status';
    v_failure := p_snapshot->'areas'->v_area->>'failure';
    if jsonb_typeof(p_snapshot->'areas'->v_area) is distinct from 'object'
      or v_status is null or v_status not in ('complete','partial','failed')
      or (v_failure is not null and v_failure not in ('unauthorized','forbidden','rate_limited','provider_unavailable','invalid_response','timeout','network','browser_context'))
      or (v_status = 'failed' and v_failure is null) or (v_area = 'profile' and v_status <> 'complete') then
      raise exception 'Ungültiger Quellenstatus' using errcode = '22023';
    end if;
  end loop;
  if (select count(*) from jsonb_array_elements(p_snapshot->'entries') e where e->>'kind' = 'profile') <> 1
    or exists (select 1 from jsonb_array_elements(p_snapshot->'entries') e group by e->>'kind',e->>'externalId' having count(*) > 1) then
    raise exception 'Profil oder eindeutige Einträge fehlen' using errcode = '22023';
  end if;
  select body->'feedbacks' into v_old_feedback from public.marketplace_account_entries
    where workspace_id = p_workspace_id and connection_id = p_connection_id and kind = 'profile';

  -- Gleiche Kontosperre und Einstellungsfassung für Ausgangsbasis und alle
  -- tatsächlich übernommenen Inserate dieses Batches.
  perform public.marketplace_prepare_favorite_import(p_workspace_id,p_connection_id,v_observed_at);

  for v_entry in select value from jsonb_array_elements(p_snapshot->'entries') order by (value->>'kind' = 'message') loop
    v_kind := v_entry->>'kind';
    v_area := case v_kind when 'profile' then 'profile' when 'publication' then 'publications' when 'conversation' then 'conversations' when 'message' then 'messages' when 'sale' then 'sales' end;
    if v_area is null or jsonb_typeof(v_entry) is distinct from 'object'
      or jsonb_typeof(v_entry->'externalId') is distinct from 'string' or char_length(v_entry->>'externalId') not between 1 and 256
      or jsonb_typeof(v_entry->'body') is distinct from 'object' or jsonb_typeof(v_entry->'sortAt') is distinct from 'string'
      or p_snapshot->'areas'->v_area->>'status' = 'failed'
      or (v_kind = 'profile' and v_entry->>'externalId' is distinct from v_connection.external_account_id)
      or (v_kind <> 'message' and v_entry ? 'parentExternalId') then
      raise exception 'Ungültiger Kontoeintrag' using errcode = '22023';
    end if;
    begin
      if not isfinite((v_entry->>'sortAt')::timestamptz) then raise exception 'Ungültige Eintragszeit' using errcode = '22023'; end if;
    exception when invalid_datetime_format or datetime_field_overflow then
      raise exception 'Ungültige Eintragszeit' using errcode = '22023';
    end;
    v_parent_id := null;
    if v_kind = 'message' then
      select id into v_parent_id from public.marketplace_account_entries
        where workspace_id = p_workspace_id and connection_id = p_connection_id and kind = 'conversation' and external_id = v_entry->>'parentExternalId';
      if v_parent_id is null or (p_snapshot->'areas'->'conversations'->>'status' = 'complete' and not exists (
        select 1 from jsonb_array_elements(p_snapshot->'entries') e where e->>'kind' = 'conversation' and e->>'externalId' = v_entry->>'parentExternalId'
      )) then raise exception 'Nachricht ohne Kontogespräch' using errcode = '22023'; end if;
    end if;
    v_body := v_entry->'body';
    if v_kind = 'profile' and p_snapshot->'areas'->'feedback'->>'status' <> 'failed' then
      if jsonb_typeof(v_body->'feedbacks') is distinct from 'array' then raise exception 'Ungültige Bewertungen' using errcode = '22023'; end if;
      if exists (select 1 from jsonb_array_elements(v_body->'feedbacks') feedback where jsonb_typeof(feedback) <> 'object'
        or jsonb_typeof(feedback->'id') is distinct from 'string' or char_length(feedback->>'id') not between 1 and 256) then
        raise exception 'Ungültige Bewertungskennung' using errcode = '22023';
      end if;
    end if;
    if v_kind = 'profile' and p_snapshot->'areas'->'feedback'->>'status' = 'failed' then
      v_body := (v_body - 'feedbacks') || case when v_old_feedback is null then '{}'::jsonb else jsonb_build_object('feedbacks',v_old_feedback) end;
    elsif v_kind = 'profile' and p_snapshot->'areas'->'feedback'->>'status' = 'partial' then
      if jsonb_typeof(v_body->'feedbacks') is distinct from 'array' then raise exception 'Ungültige Teilbewertungen' using errcode = '22023'; end if;
      v_body := jsonb_set(v_body,'{feedbacks}',coalesce((
        select jsonb_agg(merged.value order by merged.position) from (
          select distinct on (source.value->>'id') source.value, source.position from (
            select value, ordinality as position from jsonb_array_elements(v_body->'feedbacks') with ordinality
            union all
            select value, ordinality + jsonb_array_length(v_body->'feedbacks') from jsonb_array_elements(coalesce(v_old_feedback,'[]')) with ordinality
          ) source order by source.value->>'id',source.position
        ) merged
      ),'[]'::jsonb));
    end if;
    if v_kind='publication' and not public.marketplace_relisting_import_allowed(p_workspace_id,p_connection_id,v_entry->>'externalId') then continue; end if;
    insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,parent_id,body,sort_at,observed_at)
      values(p_workspace_id,p_connection_id,v_kind,v_entry->>'externalId',v_parent_id,v_body,(v_entry->>'sortAt')::timestamptz,v_observed_at)
      on conflict (workspace_id,connection_id,kind,external_id) do update
        set parent_id = excluded.parent_id,body = excluded.body,sort_at = excluded.sort_at,observed_at = excluded.observed_at
        where public.marketplace_account_entries.observed_at <= excluded.observed_at;
    if found then
      v_counts := jsonb_set(v_counts,array[v_kind],to_jsonb((v_counts->>v_kind)::int + 1));
      if v_kind='publication' then perform public.marketplace_accept_relisting_import(p_workspace_id,p_connection_id,v_entry->>'externalId',v_observed_at); end if;
    end if;
  end loop;

  -- Nur nachweislich vollständige Listen dürfen fehlende alte Einträge entfernen.
  delete from public.marketplace_account_entries a where a.workspace_id = p_workspace_id and a.connection_id = p_connection_id
    and a.observed_at < v_observed_at and a.kind in ('publication','conversation')
    -- Der Anbieter kann einen frisch bestätigten Favoritenchat im Listen-Endpunkt verzögert zeigen.
    and (a.kind<>'conversation' or a.body->'favoriteReceiptPending' is distinct from 'true'::jsonb
      or v_observed_at >= a.observed_at + interval '15 minutes')
    and (a.kind<>'publication' or public.marketplace_relisting_import_allowed(p_workspace_id,p_connection_id,a.external_id,true))
    and not exists (select 1 from public.marketplace_account_entries child where child.parent_id = a.id and child.observed_at >= v_observed_at)
    and p_snapshot->'areas'->(case a.kind when 'publication' then 'publications' else 'conversations' end)->>'status' = 'complete'
    and not exists (select 1 from jsonb_array_elements(p_snapshot->'entries') e where e->>'kind' = a.kind and e->>'externalId' = a.external_id);
  if exists (select 1 from jsonb_array_elements(coalesce(p_snapshot->'rejectedSaleIds','[]')) e where jsonb_typeof(e) <> 'string' or char_length(e #>> '{}') not between 1 and 256)
    or (jsonb_array_length(coalesce(p_snapshot->'rejectedSaleIds','[]')) > 0 and p_snapshot->'areas'->'sales'->>'status' = 'failed') then
    raise exception 'Ungültige Verkaufsbereinigung' using errcode = '22023';
  end if;
  delete from public.marketplace_account_entries a where a.workspace_id = p_workspace_id and a.connection_id = p_connection_id
    and a.kind = 'sale' and a.body->>'saleState' is null and a.observed_at < v_observed_at and a.external_id in (select jsonb_array_elements_text(coalesce(p_snapshot->'rejectedSaleIds','[]')))
    and not exists (select 1 from jsonb_array_elements(p_snapshot->'entries') e where e->>'kind' = 'sale' and e->>'externalId' = a.external_id);

  foreach v_area in array array['profile','publications','conversations','messages','sales','feedback'] loop
    v_status := p_snapshot->'areas'->v_area->>'status';
    insert into public.marketplace_account_sync_sources(workspace_id,connection_id,area,status,failure,observed_at,last_success_at,last_complete_at)
      values(p_workspace_id,p_connection_id,v_area,v_status,p_snapshot->'areas'->v_area->>'failure',v_observed_at,
        case when v_status <> 'failed' then v_observed_at end,case when v_status = 'complete' then v_observed_at end)
      on conflict (workspace_id,connection_id,area) do update set status = excluded.status,failure = excluded.failure,observed_at = excluded.observed_at,
        last_success_at = coalesce(excluded.last_success_at,public.marketplace_account_sync_sources.last_success_at),
        last_complete_at = coalesce(excluded.last_complete_at,public.marketplace_account_sync_sources.last_complete_at);
  end loop;
  -- Sperrstatus vor den nachgelagerten Automatisierungen übernehmen, damit ein gesperrtes Konto keine Events auslöst.
  perform public.marketplace_account_ban_apply(p_connection_id, p_snapshot->'accountBan', v_observed_at);
  if not exists (select 1 from jsonb_each(p_snapshot->'areas') a where a.value->>'status' = 'failed') then
    update public.marketplace_connections set last_synced_at = v_observed_at where id = p_connection_id and (last_synced_at is null or last_synced_at < v_observed_at);
  end if;
  if v_session.expires_at <= clock_timestamp() then raise exception 'Sitzung während des Imports abgelaufen' using errcode = '42501'; end if;
  perform public.marketplace_finalize_favorite_import(p_workspace_id,p_connection_id,v_observed_at,p_snapshot->'areas'->'publications'->>'status' <> 'failed');
  if v_session.account_action_id is null and (p_snapshot ? 'nativeFavoriteEvents' or p_snapshot ? 'favoriteEvents') then
    perform public.marketplace_record_native_favorite_notifications(p_workspace_id,p_connection_id,v_connection.external_account_id,coalesce(p_snapshot->'nativeFavoriteEvents',p_snapshot->'favoriteEvents'));
  end if;
  if v_session.account_action_id is null and p_snapshot ? 'favoriteEvents' and public.marketplace_cloud_favorite_settings_valid(p_workspace_id,p_connection_id) then
    perform public.marketplace_record_favorite_events(p_workspace_id,p_connection_id,v_connection.external_account_id,'cloud',p_snapshot->'favoriteEvents');
  end if;
  if p_snapshot ? 'inboxEvents' then
    if (p_snapshot->'inboxEvents'->>'observedAt')::timestamptz is distinct from v_observed_at then raise exception 'Ungültiger Eingangsstand' using errcode='22023'; end if;
    perform public.marketplace_record_message_event_batch(p_workspace_id,p_connection_id,v_connection.external_account_id,p_snapshot->'inboxEvents');
  end if;
  return v_counts;
end;
$$;
revoke all on function public.marketplace_apply_vinted_import(uuid, uuid, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.marketplace_apply_vinted_import(uuid, uuid, uuid, uuid, jsonb) to service_role;

create or replace function public.marketplace_ingest_local_extension(p_workspace_id uuid,p_connection_id uuid,p_token_hash text,p_snapshot jsonb default null)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_connection public.marketplace_connections; v_grant public.marketplace_local_extension_grants; v_observed timestamptz; v_entry jsonb; v_count integer:=0; v_complete boolean;
begin
  perform pg_advisory_xact_lock(91731,1);
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found or v_connection.execution_mode<>'local' or v_connection.status in ('paused','blocked','disconnected') then raise exception 'Lokale Freigabe ungültig' using errcode='42501'; end if;
  select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id and token_hash=p_token_hash for update;
  if not found or v_grant.revoked_at is not null or v_grant.expires_at<=clock_timestamp()
    or not public.marketplace_workspace_authorization_valid(p_workspace_id,v_grant.approved_by)
    or not public.marketplace_local_extension_user_valid(v_grant.approved_by)
    or (v_connection.external_account_id is not null and v_connection.external_account_id<>v_grant.external_account_id) then raise exception 'Lokale Freigabe ungültig' using errcode='42501'; end if;
  if p_snapshot is null then
    update public.marketplace_local_extension_grants set last_seen_at=clock_timestamp() where id=v_grant.id;
    return jsonb_build_object('ok',true,'externalAccountId',v_grant.external_account_id,'expiresAt',v_grant.expires_at,'messagesRead',v_grant.messages_read,'messagesSend',v_grant.messages_send,'inboxSyncedAt',(
      select max(last_success_at) from public.marketplace_account_sync_sources where workspace_id=p_workspace_id and connection_id=p_connection_id and area in ('conversations','messages')));
  end if;
  if jsonb_typeof(p_snapshot) is distinct from 'object' or octet_length(p_snapshot::text)>524288
    or jsonb_typeof(p_snapshot->'identity') is distinct from 'object' or p_snapshot->'identity'->>'id' is distinct from v_grant.external_account_id then raise exception 'Kontoidentität stimmt nicht überein' using errcode='42501'; end if;
  if jsonb_typeof(p_snapshot->'entries') is distinct from 'array' or jsonb_array_length(p_snapshot->'entries')>501
    or jsonb_typeof(p_snapshot->'publicationsComplete') is distinct from 'boolean' or jsonb_typeof(p_snapshot->'observedAt') is distinct from 'string'
    or jsonb_typeof(p_snapshot->'identity'->'username') is distinct from 'string' or char_length(p_snapshot->'identity'->>'username') not between 1 and 120 then raise exception 'Ungültiger lokaler Import' using errcode='22023'; end if;
  begin v_observed:=(p_snapshot->>'observedAt')::timestamptz;
  exception when invalid_datetime_format or datetime_field_overflow then raise exception 'Ungültige Abrufzeit' using errcode='22023'; end;
  if not isfinite(v_observed) or v_observed>clock_timestamp()+interval '5 minutes' or v_observed<clock_timestamp()-interval '24 hours'
    or v_observed<=coalesce((select max(observed_at) from public.marketplace_account_sync_sources where workspace_id=p_workspace_id and connection_id=p_connection_id and area in ('profile','publications')),'-infinity') then raise exception 'Veralteter Import' using errcode='22023'; end if;
  if (select count(*) from jsonb_array_elements(p_snapshot->'entries') e where e->>'kind'='profile')<>1
    or exists(select 1 from jsonb_array_elements(p_snapshot->'entries') e group by e->>'kind',e->>'externalId' having count(*)>1) then raise exception 'Ungültige Einträge' using errcode='22023'; end if;
  for v_entry in select value from jsonb_array_elements(p_snapshot->'entries') loop
    if jsonb_typeof(v_entry) is distinct from 'object' or v_entry->>'kind' is null or v_entry->>'kind' not in ('profile','publication')
      or jsonb_typeof(v_entry->'body') is distinct from 'object' or jsonb_typeof(v_entry->'externalId') is distinct from 'string' or v_entry->>'externalId' !~ '^[1-9][0-9]{0,31}$'
      or jsonb_typeof(v_entry->'sortAt') is distinct from 'string'
      or exists(select 1 from jsonb_object_keys(v_entry->'body') field where field<>all(case when v_entry->>'kind'='profile' then array['username','displayName','location','bio','bioState','imageUrl','feedbackCount','feedbackReputation','positiveFeedbackCount','neutralFeedbackCount','negativeFeedbackCount','itemCount','observedAt'] else array['title','text','textState','occurredAt','createdAt','publicationState','publicationAge','price','currency','status','imageUrl','imageUrls','metrics','promoted','brand','size','priceLabel','isClosed','isReserved'] end))
      or (v_entry->>'kind'='profile' and (v_entry->>'externalId'<>v_grant.external_account_id or v_entry->'body'->>'username' is distinct from p_snapshot->'identity'->>'username')) then raise exception 'Ungültiger Kontoeintrag' using errcode='22023'; end if;
    begin
      if not isfinite((v_entry->>'sortAt')::timestamptz) then raise exception 'Ungültige Eintragszeit' using errcode='22023'; end if;
    exception when invalid_datetime_format or datetime_field_overflow then raise exception 'Ungültige Eintragszeit' using errcode='22023'; end;
    if v_entry->>'kind'='publication' then
      if (v_entry->'body' ? 'publicationState' and (
          jsonb_typeof(v_entry->'body'->'publicationState') is distinct from 'string'
          or v_entry->'body'->>'publicationState' not in ('active','reserved','draft','hidden','processing','ended','unknown')))
        or (coalesce(v_entry->'body'->'createdAt','null'::jsonb)<>'null'::jsonb and (
          jsonb_typeof(v_entry->'body'->'createdAt') is distinct from 'string'
          or not public.marketplace_publication_time_valid(v_entry->'body'->>'createdAt',v_observed)))
        or (coalesce(v_entry->'body'->'occurredAt','null'::jsonb)<>'null'::jsonb and (
          jsonb_typeof(v_entry->'body'->'occurredAt') is distinct from 'string'
          or not public.marketplace_publication_time_valid(v_entry->'body'->>'occurredAt',v_observed)))
        or (coalesce(v_entry->'body'->'publicationAge','null'::jsonb)<>'null'::jsonb
          and public.marketplace_publication_age_sort_at(v_entry->'body'->'publicationAge',v_observed) is null)
      then raise exception 'Ungültige Inseratquelle' using errcode='22023'; end if;
    end if;
    if v_entry->>'kind'='publication' and not public.marketplace_relisting_import_allowed(p_workspace_id,p_connection_id,v_entry->>'externalId') then continue; end if;
    insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,body,sort_at,observed_at)
      values(p_workspace_id,p_connection_id,v_entry->>'kind',v_entry->>'externalId',v_entry->'body',(v_entry->>'sortAt')::timestamptz,v_observed)
      on conflict(workspace_id,connection_id,kind,external_id) do update set body=excluded.body,sort_at=excluded.sort_at,observed_at=excluded.observed_at;
    if v_entry->>'kind'='publication' then
      v_count:=v_count+1;
      perform public.marketplace_accept_relisting_import(p_workspace_id,p_connection_id,v_entry->>'externalId',v_observed);
    end if;
  end loop;
  v_complete:=(p_snapshot->>'publicationsComplete')::boolean;
  insert into public.marketplace_account_sync_sources(workspace_id,connection_id,area,status,observed_at,last_success_at,last_complete_at)
    values(p_workspace_id,p_connection_id,'profile','complete',v_observed,v_observed,v_observed),
      (p_workspace_id,p_connection_id,'publications',case when v_complete then 'complete' else 'partial' end,v_observed,v_observed,case when v_complete then v_observed end)
    on conflict(workspace_id,connection_id,area) do update set status=excluded.status,failure=null,observed_at=excluded.observed_at,last_success_at=excluded.last_success_at,
      last_complete_at=coalesce(excluded.last_complete_at,public.marketplace_account_sync_sources.last_complete_at);
  update public.marketplace_connections set external_account_id=v_grant.external_account_id,status='connected',capabilities=capabilities || '{"profile.read":"verified","listings.read":"verified"}'::jsonb,last_synced_at=greatest(last_synced_at,v_observed),updated_at=clock_timestamp() where id=p_connection_id;
  perform public.marketplace_account_ban_apply(p_connection_id, p_snapshot->'accountBan', v_observed);
  update public.marketplace_local_extension_grants set last_seen_at=clock_timestamp() where id=v_grant.id;
  if v_grant.expires_at<=clock_timestamp() then raise exception 'Lokale Freigabe abgelaufen' using errcode='42501'; end if;
  return jsonb_build_object('ok',true,'counts',jsonb_build_object('profile',1,'publication',v_count),'observedAt',v_observed);
end;
$$;
revoke all on function public.marketplace_ingest_local_extension(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.marketplace_ingest_local_extension(uuid, uuid, text, jsonb) to service_role;

create or replace function public.marketplace_cloud_message_permission_valid(p_workspace_id uuid,p_connection_id uuid,p_user_id uuid,p_version bigint default null)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
begin
  return exists(select 1 from public.marketplace_cloud_message_permissions permission
    join public.marketplace_connections connection on connection.workspace_id=permission.workspace_id and connection.id=permission.connection_id
    join public.marketplace_browser_profiles profile on profile.id=permission.browser_profile_id and profile.workspace_id=permission.workspace_id and profile.connection_id=permission.connection_id
    where permission.workspace_id=p_workspace_id and permission.connection_id=p_connection_id and permission.approved_by=p_user_id
      and permission.revoked_at is null and (p_version is null or permission.authorization_version=p_version)
      and connection.marketplace='vinted' and connection.execution_mode='cloud' and connection.status='connected'
      and not connection.account_banned
      and connection.external_account_id=permission.external_account_id and profile.provider_profile_id=permission.provider_profile_id)
    and public.marketplace_local_extension_user_valid(p_user_id)
    and public.marketplace_sync_authorization_valid(p_workspace_id,p_user_id)
    and public.marketplace_cloud_network_valid(p_workspace_id,p_connection_id);
end;
$$;
revoke all on function public.marketplace_cloud_message_permission_valid(uuid,uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.marketplace_cloud_message_permission_valid(uuid,uuid,uuid,bigint) to service_role;

create or replace function public.marketplace_read_message_permission(p_workspace_id uuid,p_connection_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_connection public.marketplace_connections; v_allowed boolean; v_version bigint;
begin
  if not public.marketplace_can_manage(p_workspace_id) or not exists(select 1 from auth.users where id=(select auth.uid()) and not is_anonymous)
    then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted';
  if not found then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if v_connection.execution_mode='cloud' then
    v_allowed:=public.marketplace_cloud_message_permission_valid(p_workspace_id,p_connection_id,(select auth.uid()));
    select authorization_version into v_version from public.marketplace_cloud_message_permissions where workspace_id=p_workspace_id and connection_id=p_connection_id and approved_by=(select auth.uid());
  else
    select grant_generation into v_version from public.marketplace_local_extension_grants
      where workspace_id=p_workspace_id and connection_id=p_connection_id and approved_by=(select auth.uid()) and messages_send
        and revoked_at is null and expires_at>clock_timestamp() and external_account_id=v_connection.external_account_id;
    v_allowed:=v_version is not null and v_connection.status='connected' and not v_connection.account_banned and public.marketplace_sync_authorization_valid(p_workspace_id,(select auth.uid()));
  end if;
  return jsonb_build_object('executionMode',v_connection.execution_mode,'allowed',coalesce(v_allowed,false),'authorizationVersion',coalesce(v_version,0));
end;
$$;
revoke all on function public.marketplace_read_message_permission(uuid,uuid) from public,anon;
grant execute on function public.marketplace_read_message_permission(uuid,uuid) to authenticated;

create or replace function public.marketplace_enqueue_local_message(p_workspace_id uuid,p_connection_id uuid,p_conversation_id uuid,p_request_id uuid,p_text text,p_attachment jsonb default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_connection public.marketplace_connections; v_grant public.marketplace_local_extension_grants; v_conversation public.marketplace_account_entries; v_message public.marketplace_local_message_outbox; v_bytes bytea; v_hash text; v_name text; v_mime text; v_base64 text;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage(p_workspace_id) or not exists(select 1 from auth.users where id=(select auth.uid()) and not is_anonymous)
    or not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid())) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found or v_connection.execution_mode<>'local' or v_connection.status<>'connected' then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if v_connection.account_banned then raise exception 'Dieses Vinted-Konto ist bei Vinted gesperrt.' using errcode='42501'; end if;
  select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id for update;
  if not found or v_grant.approved_by<>(select auth.uid()) or not v_grant.messages_send or v_grant.revoked_at is not null or v_grant.expires_at<=clock_timestamp()
    or v_connection.external_account_id is distinct from v_grant.external_account_id then raise exception 'Nachrichtenfreigabe ungültig' using errcode='42501'; end if;
  select * into v_conversation from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_conversation_id and kind='conversation' for share;
  if not found or v_conversation.external_id !~ '^[1-9][0-9]{0,31}$' then raise exception 'Gespräch nicht verfügbar' using errcode='42501'; end if;
  if p_request_id is null or p_text is null or char_length(p_text)>5000 or p_text ~ '[\x01-\x08\x0b\x0c\x0e-\x1f]' then raise exception 'Ungültige Nachricht' using errcode='22023'; end if;
  if p_attachment is not null then
    if jsonb_typeof(p_attachment)<>'object' or (select count(*) from jsonb_object_keys(p_attachment))<>3
      or exists(select 1 from jsonb_object_keys(p_attachment) field where field<>all(array['name','mimeType','base64']))
      or jsonb_typeof(p_attachment->'name')<>'string' or jsonb_typeof(p_attachment->'mimeType')<>'string' or jsonb_typeof(p_attachment->'base64')<>'string' then raise exception 'Ungültiger Anhang' using errcode='22023'; end if;
    v_name:=p_attachment->>'name'; v_mime:=p_attachment->>'mimeType'; v_base64:=p_attachment->>'base64';
    if char_length(v_name) not between 1 and 120 or v_name ~ '[[:cntrl:]/\\]' or v_mime not in ('image/png','image/jpeg')
      or char_length(v_base64)>349528 or v_base64 !~ '^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$' then raise exception 'Ungültiger Anhang' using errcode='22023'; end if;
    begin v_bytes:=decode(v_base64,'base64'); exception when others then raise exception 'Ungültiger Anhang' using errcode='22023'; end;
    if octet_length(v_bytes)>262144 or octet_length(v_bytes)<4
      or (v_mime='image/png' and encode(substring(v_bytes from 1 for 8),'hex')<>'89504e470d0a1a0a')
      or (v_mime='image/jpeg' and (encode(substring(v_bytes from 1 for 3),'hex')<>'ffd8ff' or encode(substring(v_bytes from octet_length(v_bytes)-1 for 2),'hex')<>'ffd9'))
      then raise exception 'Ungültiger Anhang' using errcode='22023'; end if;
  end if;
  if char_length(btrim(p_text))=0 and v_bytes is null then raise exception 'Leere Nachricht' using errcode='22023'; end if;
  v_hash:=encode(extensions.digest(convert_to(jsonb_build_array(p_conversation_id,p_text,v_name,v_mime,case when v_bytes is null then null else encode(extensions.digest(v_bytes,'sha256'),'hex') end)::text,'utf8'),'sha256'),'hex');
  insert into public.marketplace_local_message_outbox(workspace_id,connection_id,conversation_id,external_conversation_id,external_account_id,grant_generation,requested_by,request_id,payload_hash,message_text,attachment_name,attachment_mime_type,attachment_base64)
    values(p_workspace_id,p_connection_id,p_conversation_id,v_conversation.external_id,v_grant.external_account_id,v_grant.grant_generation,(select auth.uid()),p_request_id,v_hash,p_text,v_name,v_mime,v_base64)
    on conflict(workspace_id,connection_id,request_id) do nothing returning * into v_message;
  if not found then
    select * into v_message from public.marketplace_local_message_outbox where workspace_id=p_workspace_id and connection_id=p_connection_id and request_id=p_request_id;
    if v_message.execution_mode<>'local' or v_message.payload_hash<>v_hash or v_message.requested_by<>(select auth.uid()) or v_message.grant_generation is distinct from v_grant.grant_generation then raise exception 'Nachrichtenkennung bereits verwendet' using errcode='23505'; end if;
  end if;
  return jsonb_build_object('ok',true,'workspaceId',p_workspace_id,'connectionId',p_connection_id,'message',public.marketplace_local_message_public(v_message));
end;
$$;
revoke all on function public.marketplace_enqueue_local_message(uuid,uuid,uuid,uuid,text,jsonb) from public,anon;
grant execute on function public.marketplace_enqueue_local_message(uuid,uuid,uuid,uuid,text,jsonb) to authenticated;

create or replace function public.marketplace_retry_local_message(p_workspace_id uuid,p_connection_id uuid,p_conversation_id uuid,p_message_id uuid,p_confirmed_unknown boolean default false)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_message public.marketplace_local_message_outbox; v_attachment jsonb; v_result jsonb;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage(p_workspace_id) or not exists(select 1 from auth.users where id=(select auth.uid()) and not is_anonymous)
    or not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid())) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_message from public.marketplace_local_message_outbox
    where workspace_id=p_workspace_id and connection_id=p_connection_id and execution_mode='local' and conversation_id=p_conversation_id and id=p_message_id for update;
  if not found or v_message.requested_by<>(select auth.uid()) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if not exists(select 1 from public.marketplace_local_extension_grants g join public.marketplace_connections c on c.workspace_id=g.workspace_id and c.id=g.connection_id
    where g.workspace_id=p_workspace_id and g.connection_id=p_connection_id and g.approved_by=(select auth.uid()) and g.messages_send
      and g.revoked_at is null and g.expires_at>clock_timestamp() and g.external_account_id=v_message.external_account_id
      and c.external_account_id=v_message.external_account_id and c.execution_mode='local' and c.status='connected' and not c.account_banned)
    then raise exception 'Nachrichtenfreigabe ungültig' using errcode='42501'; end if;
  if v_message.state='outcome_unknown' and p_confirmed_unknown is distinct from true then raise exception 'Unklaren Versand zuerst prüfen' using errcode='22023'; end if;
  if v_message.state not in ('failed','outcome_unknown') and not (v_message.state='cancelled' and v_message.error_code='retried')
    then raise exception 'Nachricht kann nicht wiederholt werden' using errcode='22023'; end if;
  if v_message.state='outcome_unknown' and v_message.attachment_name is null and exists(select 1 from public.marketplace_account_entries
    where workspace_id=p_workspace_id and connection_id=p_connection_id and parent_id=p_conversation_id and kind='message'
      and body->>'direction'='outbound' and body->>'text'=v_message.message_text and sort_at>=v_message.created_at)
    then raise exception 'Nachricht bereits im Verlauf vorhanden' using errcode='22023'; end if;
  if v_message.attachment_name is not null then
    v_attachment:=jsonb_build_object('name',v_message.attachment_name,'mimeType',v_message.attachment_mime_type,'base64',v_message.attachment_base64);
  end if;
  v_result:=public.marketplace_enqueue_local_message(p_workspace_id,p_connection_id,p_conversation_id,v_message.id,v_message.message_text,v_attachment);
  update public.marketplace_local_message_outbox set state='cancelled',error_code='retried',lease_expires_at=null,updated_at=clock_timestamp() where id=v_message.id;
  return v_result;
end;
$$;
revoke all on function public.marketplace_retry_local_message(uuid,uuid,uuid,uuid,boolean) from public,anon;
grant execute on function public.marketplace_retry_local_message(uuid,uuid,uuid,uuid,boolean) to authenticated;

create or replace function public.marketplace_local_message_authorized(p_workspace_id uuid,p_connection_id uuid,p_token_hash text)
returns public.marketplace_local_extension_grants language plpgsql volatile security invoker set search_path='' as $$
declare v_connection public.marketplace_connections; v_grant public.marketplace_local_extension_grants;
begin
  perform pg_advisory_xact_lock(91731,1);
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found or v_connection.execution_mode<>'local' or v_connection.status<>'connected' or v_connection.account_banned then raise exception 'Lokale Freigabe ungültig' using errcode='42501'; end if;
  select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id and token_hash=p_token_hash for update;
  if not found or not v_grant.messages_send or v_grant.revoked_at is not null or v_grant.expires_at<=clock_timestamp()
    or not public.marketplace_workspace_authorization_valid(p_workspace_id,v_grant.approved_by)
    or not public.marketplace_local_extension_user_valid(v_grant.approved_by)
    or v_connection.external_account_id is distinct from v_grant.external_account_id then raise exception 'Lokale Freigabe ungültig' using errcode='42501'; end if;
  return v_grant;
end;
$$;
revoke all on function public.marketplace_local_message_authorized(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.marketplace_local_message_authorized(uuid,uuid,text) to service_role;

create or replace function public.marketplace_read_favorite_messages(p_workspace_id uuid,p_connection_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_settings public.marketplace_favorite_message_settings; v_events jsonb;
begin
  if not public.marketplace_can_manage(p_workspace_id) or not exists(select 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted') then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_settings from public.marketplace_favorite_message_settings where workspace_id=p_workspace_id and connection_id=p_connection_id;
  select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'title',e.title,'eventAt',e.event_at,'state',case when e.state='sending' and e.lease_expires_at<=now() then 'outcome_unknown' else e.state end,'text',e.message_text,'errorCode',e.error_code,
    'offerState',case when e.offer_state='sending' and e.lease_expires_at<=now() then 'outcome_unknown' else e.offer_state end,'offerPriceCents',e.offer_price_cents,'offerErrorCode',e.offer_error_code) order by e.event_at desc,e.id desc),'[]'::jsonb) into v_events
    from (select * from public.marketplace_favorite_message_events where workspace_id=p_workspace_id and connection_id=p_connection_id and origin='automation' order by event_at desc,id desc limit 30) e;
  return jsonb_build_object('workspaceId',p_workspace_id,'connectionId',p_connection_id,'enabled',coalesce(v_settings.enabled,false),
    'active',public.marketplace_cloud_favorite_settings_valid(p_workspace_id,p_connection_id) or (coalesce(v_settings.enabled,false) and v_settings.execution_mode='local' and exists(select 1 from public.marketplace_local_extension_grants g join public.marketplace_connections c on c.workspace_id=g.workspace_id and c.id=g.connection_id
      where g.workspace_id=p_workspace_id and g.connection_id=p_connection_id and g.revoked_at is null and g.expires_at>now() and g.messages_read and g.messages_send and g.grant_generation=v_settings.grant_generation and g.external_account_id=v_settings.external_account_id and c.external_account_id=g.external_account_id and c.execution_mode='local' and c.status='connected' and not c.account_banned)),
    'config',v_settings.config,'version',coalesce(v_settings.version,0),'lastCheckedAt',v_settings.last_checked_at,'events',v_events);
end;
$$;
revoke all on function public.marketplace_read_favorite_messages(uuid,uuid) from public,anon;
grant execute on function public.marketplace_read_favorite_messages(uuid,uuid) to authenticated;

create or replace function public.marketplace_negotiation_authorized(p_workspace_id uuid,p_connection_id uuid,p_user_id uuid,p_mode text,p_account_id text,p_grant_generation bigint,p_authorization_version bigint)
returns boolean language sql volatile security invoker set search_path='' as $$
  select public.marketplace_workspace_authorization_valid(p_workspace_id,p_user_id)
    and public.marketplace_local_extension_user_valid(p_user_id)
    and exists(select 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' and status='connected' and not account_banned and execution_mode=p_mode and external_account_id=p_account_id)
    and case p_mode when 'cloud' then public.marketplace_cloud_message_permission_valid(p_workspace_id,p_connection_id,p_user_id,p_authorization_version)
      and public.marketplace_cloud_write_available(p_workspace_id,p_connection_id)
    when 'local' then exists(select 1 from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id and approved_by=p_user_id and external_account_id=p_account_id
      and grant_generation=p_grant_generation and messages_read and messages_send and revoked_at is null and expires_at>clock_timestamp()) else false end;
$$;
revoke all on function public.marketplace_negotiation_authorized(uuid,uuid,uuid,text,text,bigint,bigint) from public,anon,authenticated;
grant execute on function public.marketplace_negotiation_authorized(uuid,uuid,uuid,text,text,bigint,bigint) to service_role;

create or replace function public.marketplace_listing_permission_valid(p_permission_id bigint,p_user_id uuid,p_version bigint default null)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare v_permission public.marketplace_listing_permissions; v_connection public.marketplace_connections;
begin
  select * into v_permission from public.marketplace_listing_permissions where id=p_permission_id and approved_by=p_user_id and revoked_at is null;
  if not found or (p_version is not null and v_permission.authorization_version<>p_version)
    or not public.marketplace_local_extension_user_valid(p_user_id)
    or not public.marketplace_workspace_authorization_valid(v_permission.workspace_id,p_user_id) then return false; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=v_permission.workspace_id and id=v_permission.connection_id
    and marketplace='vinted' and status='connected' and not account_banned and execution_mode=v_permission.execution_mode and external_account_id=v_permission.external_account_id;
  if not found then return false; end if;
  if v_permission.execution_mode='local' then
    return exists(select 1 from public.marketplace_local_extension_grants where workspace_id=v_permission.workspace_id and connection_id=v_permission.connection_id
      and approved_by=p_user_id and external_account_id=v_permission.external_account_id and grant_generation=v_permission.local_grant_generation
      and revoked_at is null and expires_at>clock_timestamp());
  end if;
  return public.marketplace_sync_authorization_valid(v_permission.workspace_id,p_user_id)
    and exists(select 1 from public.marketplace_browser_profiles where id=v_permission.browser_profile_id and workspace_id=v_permission.workspace_id
    and connection_id=v_permission.connection_id and provider_profile_id=v_permission.provider_profile_id)
    and public.marketplace_cloud_network_valid(v_permission.workspace_id,v_permission.connection_id);
end;
$$;
revoke all on function public.marketplace_listing_permission_valid(bigint,uuid,bigint) from public,anon,authenticated;
grant execute on function public.marketplace_listing_permission_valid(bigint,uuid,bigint) to service_role;

create or replace function public.marketplace_approve_listings(p_workspace_id uuid,p_connection_id uuid,p_expected_external_account_id text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_connection public.marketplace_connections; v_profile public.marketplace_browser_profiles; v_generation bigint; v_permission public.marketplace_listing_permissions;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform public.marketplace_lock_listing_workspace(p_workspace_id);
  if not public.marketplace_local_extension_user_valid((select auth.uid())) or not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid())) then raise exception 'Kontozugriff verweigert.' using errcode='42501'; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found or v_connection.status<>'connected' or p_expected_external_account_id is null or v_connection.external_account_id is distinct from p_expected_external_account_id then raise exception 'Kontozugriff verweigert.' using errcode='42501'; end if;
  if v_connection.account_banned then raise exception 'Dieses Vinted-Konto ist bei Vinted gesperrt.' using errcode='42501'; end if;
  if v_connection.execution_mode='cloud' and not public.marketplace_sync_authorization_valid(p_workspace_id,(select auth.uid())) then raise exception 'Kontozugriff verweigert.' using errcode='42501'; end if;
  if v_connection.execution_mode='local' then
    select grant_generation into v_generation from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id
      and approved_by=(select auth.uid()) and external_account_id=p_expected_external_account_id and revoked_at is null and expires_at>clock_timestamp() for share;
    if not found then raise exception 'Lokale Verbindung nicht freigegeben.' using errcode='42501'; end if;
  else
    select * into v_profile from public.marketplace_browser_profiles where workspace_id=p_workspace_id and connection_id=p_connection_id for share;
    if not found or not public.marketplace_cloud_network_valid(p_workspace_id,p_connection_id) then raise exception 'Cloud-Verbindung nicht verfügbar.' using errcode='42501'; end if;
  end if;
  select * into v_permission from public.marketplace_listing_permissions where workspace_id=p_workspace_id and connection_id=p_connection_id;
  if public.marketplace_listing_permission_valid(v_permission.id,(select auth.uid())) then return public.marketplace_read_listing_permission(p_workspace_id,p_connection_id); end if;
  insert into public.marketplace_listing_permissions(workspace_id,connection_id,approved_by,external_account_id,execution_mode,local_grant_generation,browser_profile_id,provider_profile_id)
    values(p_workspace_id,p_connection_id,(select auth.uid()),p_expected_external_account_id,v_connection.execution_mode,v_generation,v_profile.id,v_profile.provider_profile_id)
    on conflict (workspace_id,connection_id) do update set approved_by=excluded.approved_by,external_account_id=excluded.external_account_id,execution_mode=excluded.execution_mode,
      local_grant_generation=excluded.local_grant_generation,browser_profile_id=excluded.browser_profile_id,provider_profile_id=excluded.provider_profile_id,
      authorization_version=public.marketplace_listing_permissions.authorization_version+1,revoked_at=null,updated_at=clock_timestamp();
  return public.marketplace_read_listing_permission(p_workspace_id,p_connection_id);
end;
$$;
revoke all on function public.marketplace_approve_listings(uuid,uuid,text) from public,anon;
grant execute on function public.marketplace_approve_listings(uuid,uuid,text) to authenticated;

create or replace function public.marketplace_account_action_authorized(p_action public.marketplace_account_actions)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare v_connection public.marketplace_connections;
begin
  if not public.ai_connection_price_valid(p_action) then return false; end if;
  if p_action.ai_connection_id is not null and (p_action.kind<>'price_save' or not public.ai_connection_execution_valid(
    p_action.ai_connection_id,p_action.requested_by,p_action.workspace_id,p_action.connection_id)) then return false; end if;
  if not public.marketplace_account_action_user_authorized(p_action.workspace_id,p_action.requested_by) then return false; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_action.workspace_id and id=p_action.connection_id and marketplace='vinted' for share;
  if not found then return false; end if;
  if p_action.kind='cloud_session_open' then
    return v_connection.execution_mode='cloud' and v_connection.status not in ('paused','blocked')
      and v_connection.browser_dialog_id=(p_action.payload->>'dialogId')::uuid and v_connection.browser_dialog_user_id=p_action.requested_by
      and v_connection.browser_presence_expires_at>clock_timestamp() and exists(select 1 from public.marketplace_browser_profiles
        where workspace_id=p_action.workspace_id and connection_id=p_action.connection_id and provider_profile_id=p_action.provider_profile_id);
  end if;
  if p_action.kind='cloud_setup_open' then
    return exists(select 1 from public.marketplace_cloud_setups setup where setup.public_id=(p_action.payload->>'setupId')::uuid
      and setup.workspace_id=p_action.workspace_id and setup.connection_id=p_action.connection_id and setup.requested_by=p_action.requested_by
      and setup.state in ('login','verified') and setup.expires_at>clock_timestamp() and setup.provider_profile_id=p_action.provider_profile_id
      and setup.browser_dialog_id=(p_action.payload->>'dialogId')::uuid and setup.browser_presence_expires_at>clock_timestamp());
  end if;
  if v_connection.account_banned and p_action.kind not in ('conversations_read','outcome_reconcile') then
    return false;
  end if;
  if v_connection.execution_mode<>'cloud' or v_connection.status not in ('connected','needs_login','paused') or v_connection.external_account_id is distinct from p_action.external_account_id
    or not public.marketplace_cloud_network_valid(p_action.workspace_id,p_action.connection_id)
    or not exists(select 1 from public.marketplace_browser_profiles where workspace_id=p_action.workspace_id and connection_id=p_action.connection_id and provider_profile_id=p_action.provider_profile_id) then return false; end if;
  if p_action.entry_id is not null and not exists(select 1 from public.marketplace_account_entries where workspace_id=p_action.workspace_id and connection_id=p_action.connection_id
      and id=p_action.entry_id and kind=p_action.entry_kind and external_id=p_action.external_id) then return false; end if;
  if p_action.kind='listing_content_read' and p_action.payload ? 'saleItemId' and not exists(
    select 1 from public.marketplace_account_entries where workspace_id=p_action.workspace_id and connection_id=p_action.connection_id
      and id=p_action.entry_id and kind='sale' and external_id=p_action.external_id
      and body->'itemIds' ? (p_action.payload->>'saleItemId') and coalesce(body->>'saleState','')<>'relisted'
      and (not body ? 'sellerId' or body->>'sellerId'=p_action.external_account_id)
  ) then return false; end if;
  return true;
end;
$$;
revoke all on function public.marketplace_account_action_authorized(public.marketplace_account_actions) from public,anon,authenticated;
grant execute on function public.marketplace_account_action_authorized(public.marketplace_account_actions) to service_role;

create or replace function public.marketplace_account_action_enqueue(p_workspace_id uuid,p_connection_id uuid,p_request_id uuid,p_kind text,p_payload jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_action public.marketplace_account_actions; v_connection public.marketplace_connections; v_entry public.marketplace_account_entries;
  v_setup public.marketplace_cloud_setups; v_parent public.marketplace_account_actions; v_profile text; v_hash text; v_entry_kind text; v_entry_id uuid; v_write boolean; v_resource text; v_allowed text[];
begin
  if not public.marketplace_can_manage_cloud(p_workspace_id) or not public.workspace_access_is_valid(p_workspace_id)
    or not exists(select 1 from auth.users where id=(select auth.uid()) and not is_anonymous) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_request_id is null or p_kind is null or p_kind not in ('profile_details_read','profile_details_save','profile_cities_read','profile_edit_read','profile_edit_save','listing_category_read','listing_content_read','listing_content_save','listing_edit_read','listing_edit_save','listing_edit_intent','listing_delete','price_save','conversations_read','shipping_label_request','outcome_reconcile','cloud_setup_open','cloud_session_open')
    or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>1048576
    or p_payload ?| array['workspaceId','connectionId','requestId','userId','userAccessToken','accessToken','authorization','cookie','cookies'] then raise exception 'Ungültiger Cloudauftrag' using errcode='22023'; end if;
  v_allowed:=case p_kind
    when 'price_save' then array['entryId','expectedPriceCents','priceCents']
    when 'listing_delete' then array['entryId']
    when 'listing_edit_read' then array['entryId']
    when 'listing_content_read' then array['entryId','saleItemId']
    when 'listing_edit_save' then array['entryId','fields']
    when 'listing_edit_intent' then array['entryId','intent']
    when 'listing_content_save' then array['entryId','base','content','photos']
    when 'listing_category_read' then array['categoryId','categoryLabel']
    when 'conversations_read' then array['conversationId']
    when 'shipping_label_request' then array['saleId']
    when 'profile_details_save' then array['changes','expected']
    when 'profile_edit_save' then array['about','expectedAbout']
    when 'profile_cities_read' then array['query']
    when 'outcome_reconcile' then array['actionId']
    when 'cloud_setup_open' then array['setupId','dialogId']
    when 'cloud_session_open' then array['dialogId']
    else array[]::text[] end;
  if exists(select 1 from jsonb_object_keys(p_payload) field where not field=any(v_allowed)) then raise exception 'Ungültige Auftragsfelder' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(91731,1);
  v_hash:=encode(extensions.digest(convert_to(jsonb_build_array(p_kind,p_payload)::text,'utf8'),'sha256'),'hex');
  select * into v_action from public.marketplace_account_actions where workspace_id=p_workspace_id and connection_id=p_connection_id and request_id=p_request_id;
  if found then
    if v_action.requested_by<>(select auth.uid()) or v_action.kind<>p_kind or v_action.request_hash<>v_hash then raise exception 'Anfragekennung bereits mit anderem Inhalt verwendet' using errcode='23505'; end if;
    return jsonb_build_object('action',public.marketplace_account_action_public(v_action));
  end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if (select count(*) from public.marketplace_account_actions where workspace_id=p_workspace_id and connection_id=p_connection_id and state='queued')>=50 then
    raise exception 'Für dieses Konto warten bereits 50 Aktionen. Warte, bis eine ausgeführt oder abgebrochen wurde.' using errcode='P0001',detail='account_action_queue_full';
  end if;
  v_write:=p_kind in ('profile_details_save','profile_edit_save','listing_content_save','listing_edit_save','listing_edit_intent','listing_delete','price_save','shipping_label_request');
  if p_kind='cloud_setup_open' then
    if (select count(*) from jsonb_object_keys(p_payload))<>2 or not (p_payload ?& array['setupId','dialogId']) then raise exception 'Ungültiger Einrichtungsauftrag' using errcode='22023'; end if;
    select * into v_setup from public.marketplace_cloud_setups where public_id=(p_payload->>'setupId')::uuid and workspace_id=p_workspace_id and connection_id=p_connection_id and requested_by=(select auth.uid());
    if not found or v_setup.state not in ('login','verified') or v_setup.browser_dialog_id is distinct from (p_payload->>'dialogId')::uuid or v_setup.browser_presence_expires_at is null or v_setup.browser_presence_expires_at<=clock_timestamp() then raise exception 'Einrichtungsdialog ist nicht verbunden' using errcode='22023'; end if;
    v_profile:=v_setup.provider_profile_id;
  elsif p_kind='cloud_session_open' then
    if v_connection.execution_mode<>'cloud' or v_connection.status in ('paused','blocked') or v_connection.browser_dialog_id is distinct from (p_payload->>'dialogId')::uuid
      or v_connection.browser_dialog_user_id is distinct from (select auth.uid()) or v_connection.browser_presence_expires_at is null or v_connection.browser_presence_expires_at<=clock_timestamp() then
      raise exception 'Anmeldedialog ist nicht verbunden' using errcode='22023'; end if;
    select provider_profile_id into v_profile from public.marketplace_browser_profiles where workspace_id=p_workspace_id and connection_id=p_connection_id;
  else
    if v_connection.execution_mode<>'cloud' or v_connection.status<>'connected' or v_connection.external_account_id is null then raise exception 'Konto ist nicht verbunden' using errcode='22023'; end if;
    if v_connection.account_banned and p_kind not in ('conversations_read','outcome_reconcile') then
      raise exception 'Dieses Vinted-Konto ist bei Vinted gesperrt.' using errcode='42501';
    end if;
    select provider_profile_id into v_profile from public.marketplace_browser_profiles where workspace_id=p_workspace_id and connection_id=p_connection_id;
    if p_kind like 'listing_%' and p_kind<>'listing_category_read' or p_kind='price_save' then
      v_entry_kind:=case when p_kind='listing_content_read' and p_payload ? 'saleItemId' then 'sale' else 'publication' end; v_entry_id:=(p_payload->>'entryId')::uuid;
    elsif p_kind='conversations_read' then v_entry_kind:='conversation'; v_entry_id:=(p_payload->>'conversationId')::uuid;
    elsif p_kind='shipping_label_request' then v_entry_kind:='sale'; v_entry_id:=(p_payload->>'saleId')::uuid;
    elsif p_kind like 'profile_%' or p_kind='listing_category_read' then v_entry_kind:='profile';
    elsif p_kind='outcome_reconcile' then
      select * into v_parent from public.marketplace_account_actions where public_id=(p_payload->>'actionId')::uuid and workspace_id=p_workspace_id and connection_id=p_connection_id;
      if not found or v_parent.state<>'outcome_unknown' or v_parent.external_account_id is distinct from v_connection.external_account_id then raise exception 'Kein passendes ungeklärtes Ergebnis' using errcode='22023'; end if;
      update public.marketplace_account_actions set state='cancelled',error_code='superseded',finished_at=clock_timestamp(),updated_at=clock_timestamp()
        where reconciliation_action_id=v_parent.public_id and state='queued' and not_before>clock_timestamp();
    end if;
    if v_entry_kind is not null then
      select * into v_entry from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id and kind=v_entry_kind
        and ((v_entry_id is not null and id=v_entry_id) or (v_entry_id is null and v_entry_kind='profile' and external_id=v_connection.external_account_id));
      if not found or v_entry.external_id !~ '^[1-9][0-9]{0,31}$' then raise exception 'Kontoeintrag ist nicht verfügbar' using errcode='22023'; end if;
    end if;
    if p_kind='listing_content_read' and p_payload ? 'saleItemId' and (
      jsonb_typeof(p_payload->'saleItemId') is distinct from 'string' or p_payload->>'saleItemId' !~ '^[1-9][0-9]{0,31}$'
      or not coalesce(v_entry.body->'itemIds' ? (p_payload->>'saleItemId'),false)
      or v_entry.body->>'saleState'='relisted'
      or (v_entry.body ? 'sellerId' and v_entry.body->>'sellerId' is distinct from v_connection.external_account_id)
    ) then raise exception 'Artikel gehört nicht zum Verkauf' using errcode='22023'; end if;
    if p_kind='price_save' and (jsonb_typeof(p_payload->'priceCents') is distinct from 'number' or (p_payload->>'priceCents')::numeric not between 1 and 100000000 or (p_payload->>'priceCents')::numeric<>trunc((p_payload->>'priceCents')::numeric)
      or jsonb_typeof(p_payload->'expectedPriceCents') is distinct from 'number') then raise exception 'Ungültiger Preisauftrag' using errcode='22023'; end if;
    if p_kind='listing_category_read' and (jsonb_typeof(p_payload->'categoryId') is distinct from 'number' or (p_payload->>'categoryId')::numeric not between 1 and 2147483647) then raise exception 'Ungültige Kategorie' using errcode='22023'; end if;
    if p_kind='profile_cities_read' and (jsonb_typeof(p_payload->'query') is distinct from 'string' or char_length(btrim(p_payload->>'query')) not between 2 and 80) then raise exception 'Ungültige Stadtsuche' using errcode='22023'; end if;
    if p_kind='profile_edit_save' and (jsonb_typeof(p_payload->'about') is distinct from 'string' or char_length(p_payload->>'about')>2000) then raise exception 'Ungültiger Profiltext' using errcode='22023'; end if;
    if p_kind='profile_details_save' and (jsonb_typeof(p_payload->'changes') is distinct from 'object' or jsonb_typeof(p_payload->'expected') is distinct from 'object') then raise exception 'Ungültige Profiländerung' using errcode='22023'; end if;
    if p_kind='listing_edit_save' and jsonb_typeof(p_payload->'fields') is distinct from 'object' then raise exception 'Ungültige Inseratänderung' using errcode='22023'; end if;
    if p_kind='listing_edit_intent' and jsonb_typeof(p_payload->'intent') is distinct from 'object' then raise exception 'Ungültige Inseratänderung' using errcode='22023'; end if;
    if p_kind='listing_content_save' and (not public.marketplace_listing_content_valid(p_payload->'base') or not public.marketplace_listing_content_valid(p_payload->'content')) then raise exception 'Ungültige Inseratangaben' using errcode='22023'; end if;
    if v_write then v_resource:=case v_entry_kind when 'publication' then 'listing:'||v_entry.external_id when 'sale' then 'shipping_label:'||v_entry.external_id else 'profile:'||v_connection.external_account_id end; end if;
  end if;
  if v_profile is null then raise exception 'Browserprofil fehlt' using errcode='22023'; end if;
  insert into public.marketplace_account_actions(workspace_id,connection_id,requested_by,request_id,request_hash,kind,payload,external_account_id,provider_profile_id,entry_id,entry_kind,external_id,resource_key,title,is_write,reconciliation_action_id)
    values(p_workspace_id,p_connection_id,(select auth.uid()),p_request_id,v_hash,p_kind,p_payload,v_connection.external_account_id,v_profile,v_entry.id,v_entry_kind,v_entry.external_id,v_resource,left(v_entry.body->>'title',500),v_write,v_parent.public_id) returning * into v_action;
  return jsonb_build_object('action',public.marketplace_account_action_public(v_action));
end;
$$;
revoke all on function public.marketplace_account_action_enqueue(uuid,uuid,uuid,text,jsonb) from public,anon;
grant execute on function public.marketplace_account_action_enqueue(uuid,uuid,uuid,text,jsonb) to authenticated;

create or replace function public.marketplace_apply_vinted_automation(
  p_workspace_id uuid, p_connection_id uuid, p_automation text default null
)
returns void language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_connection public.marketplace_connections;
  v_grant public.marketplace_local_extension_grants;
  v_permission public.marketplace_cloud_message_permissions;
  v_rule public.marketplace_vinted_automation_settings;
  v_approver uuid;
  v_generation bigint;
  v_authorization_version bigint;
  v_enabled boolean;
  v_config jsonb;
begin
  select * into v_connection from public.marketplace_connections
    where workspace_id = p_workspace_id and id = p_connection_id and marketplace = 'vinted';
  if not found then return; end if;

  if v_connection.status = 'connected' and not v_connection.account_banned and v_connection.execution_mode = 'local' then
    select * into v_grant from public.marketplace_local_extension_grants
      where workspace_id = p_workspace_id and connection_id = p_connection_id
        and external_account_id = v_connection.external_account_id
        and messages_read and messages_send and revoked_at is null and expires_at > clock_timestamp();
    v_approver := v_grant.approved_by;
    v_generation := v_grant.grant_generation;
  elsif v_connection.status = 'connected' and not v_connection.account_banned and v_connection.execution_mode = 'cloud' then
    select * into v_permission from public.marketplace_cloud_message_permissions
      where workspace_id = p_workspace_id and connection_id = p_connection_id
        and external_account_id = v_connection.external_account_id and revoked_at is null;
    v_approver := v_permission.approved_by;
    v_authorization_version := v_permission.authorization_version;
  end if;
  if not coalesce(public.marketplace_workspace_authorization_valid(p_workspace_id, v_approver)
    and public.marketplace_local_extension_user_valid(v_approver), false) then
    v_approver := null;
  end if;

  for v_rule in select * from public.marketplace_vinted_automation_settings
    where workspace_id = p_workspace_id and (p_automation is null or automation = p_automation)
  loop
    v_enabled := v_rule.enabled and v_approver is not null;
    if v_rule.automation = 'favorite_messages' then
      insert into public.marketplace_favorite_message_settings as current (
        workspace_id, connection_id, enabled, config, activated_at, external_account_id,
        execution_mode, approved_by, grant_generation, cloud_authorization_version
      ) values (
        p_workspace_id, p_connection_id, v_enabled, v_rule.config, case when v_enabled then clock_timestamp() end,
        v_connection.external_account_id, v_connection.execution_mode, v_approver, v_generation, v_authorization_version
      )
      on conflict (workspace_id, connection_id) do update set
        enabled = excluded.enabled, config = excluded.config, version = current.version + 1,
        activated_at = case when excluded.enabled then clock_timestamp() end,
        external_account_id = excluded.external_account_id, execution_mode = excluded.execution_mode,
        approved_by = excluded.approved_by, grant_generation = excluded.grant_generation,
        cloud_authorization_version = excluded.cloud_authorization_version
      where (current.enabled, current.config, current.external_account_id, current.execution_mode,
        current.approved_by, current.grant_generation, current.cloud_authorization_version)
        is distinct from (excluded.enabled, excluded.config, excluded.external_account_id, excluded.execution_mode,
        excluded.approved_by, excluded.grant_generation, excluded.cloud_authorization_version);
      if found then
        update public.marketplace_favorite_message_events set state = 'cancelled',
          error_code = 'settings_changed', updated_at = clock_timestamp()
          where workspace_id = p_workspace_id and connection_id = p_connection_id and origin = 'automation' and state in ('queued', 'claimed');
        update public.marketplace_favorite_message_events set offer_state = 'skipped',
          offer_error_code = 'configuration_changed', lease_expires_at = null, updated_at = clock_timestamp()
          where workspace_id = p_workspace_id and connection_id = p_connection_id and origin = 'automation' and offer_state in ('pending', 'claimed');
      end if;
    else
      if v_approver is null then
        update public.marketplace_negotiation_settings
          set enabled = false, config = jsonb_set(config, '{purchaseEnabled}', 'false'),
            version = version + 1, updated_at = clock_timestamp()
          where workspace_id = p_workspace_id and connection_id = p_connection_id
            and (enabled or (config->>'purchaseEnabled')::boolean);
      else
        v_config := v_rule.config;
        insert into public.marketplace_negotiation_settings as current (
          workspace_id, connection_id, enabled, config, approved_by, execution_mode,
          external_account_id, grant_generation, cloud_authorization_version
        ) values (
          p_workspace_id, p_connection_id, v_enabled, v_config, v_approver, v_connection.execution_mode,
          v_connection.external_account_id, v_generation, v_authorization_version
        )
        on conflict (workspace_id, connection_id) do update set
          enabled = excluded.enabled, config = excluded.config, version = current.version + 1,
          activated_at = clock_timestamp(), updated_at = clock_timestamp(),
          approved_by = excluded.approved_by, execution_mode = excluded.execution_mode,
          external_account_id = excluded.external_account_id, grant_generation = excluded.grant_generation,
          cloud_authorization_version = excluded.cloud_authorization_version
        where (current.enabled, current.config, current.approved_by, current.execution_mode,
          current.external_account_id, current.grant_generation, current.cloud_authorization_version)
          is distinct from (excluded.enabled, excluded.config, excluded.approved_by, excluded.execution_mode,
          excluded.external_account_id, excluded.grant_generation, excluded.cloud_authorization_version);
      end if;
      if found then
        update public.marketplace_negotiation_jobs set state = 'cancelled',
          error_code = 'settings_changed', updated_at = clock_timestamp()
          where workspace_id = p_workspace_id and connection_id = p_connection_id
            and automated and state in ('queued', 'claimed');
      end if;
    end if;
  end loop;
end;
$$;
revoke all on function public.marketplace_apply_vinted_automation(uuid, uuid, text) from public, anon, authenticated, service_role;

drop trigger if exists marketplace_refresh_vinted_automation_identity on public.marketplace_connections;
create trigger marketplace_refresh_vinted_automation_identity
  after update of execution_mode, external_account_id, status, account_banned on public.marketplace_connections
  for each row when ((old.execution_mode, old.external_account_id, old.status, old.account_banned)
    is distinct from (new.execution_mode, new.external_account_id, new.status, new.account_banned))
  execute function public.marketplace_refresh_vinted_automation();

create or replace function public.ai_connection_context()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare g public.ai_connections; v_role text;
begin
  select * into g from public.ai_connections where id=auth.uid() and client_id::text=auth.jwt()->>'client_id' and revoked_at is null and not pending;
  if auth.role()<>'anon' or g.id is null or not exists(select 1 from auth.sessions where id=(auth.jwt()->>'session_id')::uuid and user_id=g.user_id and oauth_client_id=g.client_id and created_at>=g.created_at and (not_after is null or not_after>now()))
    or not exists(select 1 from auth.users where id=g.user_id and deleted_at is null and not coalesce(is_anonymous,false) and (banned_until is null or banned_until<now()))
    or not public.workspace_access_is_valid(g.workspace_id)
    or not exists(select 1 from public.workspaces where id=g.workspace_id and archived_at is null) then
    raise exception 'Die KI-Freigabe ist nicht mehr gültig.' using errcode='42501';
  end if;
  select role::text into v_role from public.workspace_members where workspace_id=g.workspace_id and user_id=g.user_id;
  if v_role is null then raise insufficient_privilege; end if;
  return jsonb_build_object('id',g.id,'user_id',g.user_id,'session_id',auth.jwt()->>'session_id','workspace_id',g.workspace_id,
    'workspace_name',(select name from public.workspaces where id=g.workspace_id),'role',v_role,
    'permissions',case when v_role in ('owner','admin') then g.permissions else g.permissions-'accounts'-'vinted' end,
    'access_mode',case when v_role in ('owner','admin','member') then g.access_mode else 'read' end,
    'connection_ids',case when v_role in ('owner','admin') then coalesce((select jsonb_agg(connection_id) from public.ai_connection_scope(g) where ai_connection_id=g.id),'[]'::jsonb) else '[]'::jsonb end,
    'accounts',case when v_role in ('owner','admin') then coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'display_name',c.display_name,'status',c.status,'execution_mode',c.execution_mode,'account_banned',c.account_banned))
      from public.ai_connection_scope(g) a join public.marketplace_connections c on c.id=a.connection_id where a.ai_connection_id=g.id and c.workspace_id=g.workspace_id and c.marketplace='vinted'),'[]'::jsonb) else '[]'::jsonb end);
end $$;
revoke all on function public.ai_connection_context() from public,authenticated,service_role;
grant execute on function public.ai_connection_context() to anon;

-- „Neu einstellen“ aus einem gesperrten Konto: Quellinserat ausblenden, Lesekopie behalten.
create or replace function public.marketplace_mark_banned_entry_reposted(
  p_workspace_id uuid,
  p_connection_id uuid,
  p_entry_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not public.marketplace_can_manage(p_workspace_id) then
    raise exception 'Kontozugriff verweigert' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.marketplace_account_entries e
    join public.marketplace_connections c on c.workspace_id = e.workspace_id and c.id = e.connection_id
      and c.marketplace = 'vinted' and c.account_banned
    where e.workspace_id = p_workspace_id and e.connection_id = p_connection_id
      and e.id = p_entry_id and e.kind = 'publication'
  ) then
    raise exception 'Nur Inserate gesperrter Konten können als neu eingestellt markiert werden' using errcode = '42501';
  end if;
  insert into public.marketplace_reposted_account_entries (workspace_id, connection_id, entry_id)
  values (p_workspace_id, p_connection_id, p_entry_id)
  on conflict (workspace_id, connection_id, entry_id) do nothing;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.marketplace_mark_banned_entry_reposted(uuid,uuid,uuid) from public, anon;
grant execute on function public.marketplace_mark_banned_entry_reposted(uuid,uuid,uuid) to authenticated;
