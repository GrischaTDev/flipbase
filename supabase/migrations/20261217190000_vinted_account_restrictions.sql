-- Vinted-Kontosperren genauer erkennen und protokollieren.
-- * Neue Tabelle marketplace_vinted_account_signals: interne Codeliste aller von Vinted
--   gemeldeten Sperr- und Einschränkungssignale je Konto (nur für Betreiber lesbar).
-- * marketplace_vinted_account_signal_record trägt Rohsignale in die Codeliste ein;
--   marketplace_account_ban_apply nimmt das Rohsignal zusätzlich an.
-- * marketplace_sync_prepare_scheduled überspringt dauerhaft gesperrte Konten (Sperre ohne Ende).
--   Der Nutzer kann weiter manuell abrufen; meldet Vinted das Konto frei, wird die Sperre gelöst
--   und die Automatik läuft wieder an. Eine befristete Sperre ist nur eine Teilsperre: Dort
--   läuft der Abruf weiter und erkennt das Ende von selbst.
-- * Neue Funktion marketplace_sync_report_account_ban: ein Abruf, den Vinted schon bei der
--   Profilabfrage mit einer Sperrkennung ablehnt, meldet die Sperre trotz fehlgeschlagenem Import;
--   unbekannte Ablehnungscodes landen nur in der Codeliste.
-- * marketplace_cancel_writes_on_account_ban mustert die Cloud-IP nicht mehr sofort aus, und
--   marketplace_cloud_setup_update mustert sie beim Lösen eines gesperrten Kontos nicht mehr aus.
--   Gesperrte Konten stoppen nur ihre Aufträge; ein IP-Wechsel ist bewusst zurückgestellt.
-- * Gesperrte Cloud-Konten können nicht auf Lokal wechseln (350_marketplace_local_extension.sql):
--   Sie behalten ihren Cloud-Platz, bis die Sperre endet oder das Konto entfernt wird.

create table public.marketplace_vinted_account_signals (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  -- Ohne Fremdschlüssel: Die Beobachtung bleibt für die Mustersuche erhalten, wenn das Konto
  -- später entfernt wird. Mit dem Workspace wird sie gelöscht.
  connection_id uuid not null,
  external_account_id text,
  source text not null check (source in ('profile', 'forbidden')),
  signal jsonb not null check (jsonb_typeof(signal) = 'object' and octet_length(signal::text) <= 4096),
  signature text not null check (signature ~ '^[0-9a-f]{32}$'),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  seen_count integer not null default 1 check (seen_count > 0),
  unique (connection_id, signature)
);
comment on table public.marketplace_vinted_account_signals is 'Interne Codeliste: von Vinted gemeldete Sperr- und Einschränkungssignale je Konto (Profilfelder oder Ablehnungscode), um Muster und Bedeutungen der Codes abzuleiten. Nur Betreiber lesen.';
create index marketplace_vinted_account_signals_workspace on public.marketplace_vinted_account_signals (workspace_id);
create index marketplace_vinted_account_signals_last_seen on public.marketplace_vinted_account_signals (last_seen_at desc);
alter table public.marketplace_vinted_account_signals enable row level security;
revoke all on public.marketplace_vinted_account_signals from public, anon, authenticated;
grant select on public.marketplace_vinted_account_signals to authenticated;
grant all on public.marketplace_vinted_account_signals to service_role;

create policy "Betreiber lesen Vinted-Sperrsignale" on public.marketplace_vinted_account_signals
for select to authenticated using ((select public.is_platform_operator()));

-- Trägt ein Vinted-Rohsignal in die Codeliste ein oder zählt eine bekannte Beobachtung hoch.
-- Nur flache, kurze Werte: Die Codeliste speichert Kennungen, keine Profilinhalte.
create or replace function public.marketplace_vinted_account_signal_record(
  p_connection_id uuid,
  p_signal jsonb,
  p_observed_at timestamptz
)
returns void
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_connection public.marketplace_connections;
  v_source text;
  v_signal jsonb;
begin
  if p_signal is null or p_signal = 'null'::jsonb then
    return;
  end if;
  if jsonb_typeof(p_signal) is distinct from 'object'
    or jsonb_typeof(p_signal->'source') is distinct from 'string'
    or p_signal->>'source' not in ('profile', 'forbidden')
    or octet_length(p_signal::text) > 4096
    or (select count(*) from jsonb_object_keys(p_signal)) > 21
    or exists (
      select 1 from jsonb_each(p_signal) entry
      where entry.key !~ '^[a-z_][a-z0-9_.]{0,79}$'
        or jsonb_typeof(entry.value) not in ('string', 'number', 'boolean', 'null')
        or (jsonb_typeof(entry.value) = 'string' and char_length(entry.value #>> '{}') > 200)
    )
  then
    raise exception 'Ungültiges Sperrsignal' using errcode = '22023';
  end if;
  select * into v_connection from public.marketplace_connections where id = p_connection_id;
  if not found then
    return;
  end if;
  v_source := p_signal->>'source';
  v_signal := p_signal - 'source';
  insert into public.marketplace_vinted_account_signals as s
    (workspace_id, connection_id, external_account_id, source, signal, signature, first_seen_at, last_seen_at)
    values (v_connection.workspace_id, v_connection.id, v_connection.external_account_id, v_source, v_signal,
      md5(v_source || ':' || v_signal::text), p_observed_at, p_observed_at)
    on conflict (connection_id, signature) do update
      set last_seen_at = greatest(s.last_seen_at, excluded.last_seen_at),
        seen_count = s.seen_count + 1,
        external_account_id = coalesce(excluded.external_account_id, s.external_account_id);
end;
$$;
revoke all on function public.marketplace_vinted_account_signal_record(uuid, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.marketplace_vinted_account_signal_record(uuid, jsonb, timestamptz) to service_role;

-- Übernimmt den Sperrstatus aus einem Profilabruf. Eine Sperre mit Ende ist befristet und lässt
-- die Abrufe weiterlaufen; eine Sperre ohne Ende hält die automatischen Abrufe an.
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
    or exists (select 1 from jsonb_object_keys(p_ban) field where field <> all(array['banned', 'banDate', 'signal']))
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
  perform public.marketplace_vinted_account_signal_record(p_connection_id, p_ban->'signal', p_observed_at);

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

-- Vinted lehnt bei einer dauerhaften Sperre schon die Profilabfrage ab. Der Abruf scheitert dann
-- vor dem Import, meldet die erkannte Sperrkennung aber über diesen eigenen Weg.
create or replace function public.marketplace_sync_report_account_ban(
  p_operation_id uuid,
  p_runner_id uuid,
  p_worker_epoch bigint,
  p_ban jsonb
)
returns boolean
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_valid jsonb;
  v_operation public.marketplace_operations;
begin
  -- Mit `banned: true` eine erkannte Sperre, ohne `banned` nur ein unbekannter Ablehnungscode für die Codeliste.
  if jsonb_typeof(p_ban) is distinct from 'object'
    or exists (select 1 from jsonb_object_keys(p_ban) field where field <> all(array['banned', 'signal']))
    or (p_ban ? 'banned' and p_ban->'banned' is distinct from 'true'::jsonb)
    or jsonb_typeof(p_ban->'signal') is distinct from 'object' or p_ban->'signal'->>'source' is distinct from 'forbidden' then
    raise exception 'Ungültiger Kontosperrstatus' using errcode = '22023';
  end if;
  v_valid := public.marketplace_sync_validate(p_operation_id, p_runner_id, p_worker_epoch, false);
  if v_valid->>'active' <> 'true' then
    raise exception 'Auftragszugriff verweigert' using errcode = '42501';
  end if;
  select * into v_operation from public.marketplace_operations where id = p_operation_id;
  perform 1 from public.marketplace_connections
    where workspace_id = v_operation.workspace_id and id = v_operation.connection_id
      and marketplace = 'vinted' and status = 'connected' for update;
  if not found then
    raise exception 'Kontozugriff verweigert' using errcode = '42501';
  end if;
  if p_ban ? 'banned' then
    perform public.marketplace_account_ban_apply(v_operation.connection_id,
      jsonb_build_object('banned', true, 'banDate', null, 'signal', p_ban->'signal'), clock_timestamp());
  else
    perform public.marketplace_vinted_account_signal_record(v_operation.connection_id, p_ban->'signal', clock_timestamp());
  end if;
  return true;
end;
$$;
revoke all on function public.marketplace_sync_report_account_ban(uuid, uuid, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.marketplace_sync_report_account_ban(uuid, uuid, bigint, jsonb) to service_role;

-- Bei erkannter Kontosperre werden wartende Schreib- und Automatikaufträge sofort abgebrochen.
-- Die Cloud-IP bleibt dem Konto zugeordnet und wird nicht ausgemustert: Ein IP-Wechsel nach
-- einer Sperre ist bewusst zurückgestellt.
create or replace function public.marketplace_cancel_writes_on_account_ban()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(91731, 1);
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

-- Dauerhaft gesperrte Konten (Sperre ohne Ende) erhalten keine automatischen Abrufe mehr.
-- Der Zeitplan bleibt bestehen; ein manueller Abruf, der die Sperre löst, startet ihn wieder.
create or replace function public.marketplace_sync_prepare_scheduled()
returns void language plpgsql volatile security invoker set search_path='' as $$
declare v_schedule public.marketplace_sync_schedules; v_connection public.marketplace_connections;
begin
  perform pg_advisory_xact_lock(91731,1);
  for v_schedule in select * from public.marketplace_sync_schedules where enabled and next_due_at<=clock_timestamp()
    and (retry_after is null or retry_after<=clock_timestamp()) order by next_due_at,id loop
    select * into v_connection from public.marketplace_connections where workspace_id=v_schedule.workspace_id and id=v_schedule.connection_id and marketplace='vinted' for update;
    perform 1 from public.marketplace_sync_schedules where id=v_schedule.id for update;
    if v_connection.execution_mode<>'cloud' or v_connection.status is distinct from 'connected' or not public.marketplace_sync_authorization_valid(v_schedule.workspace_id,v_schedule.activated_by)
      or not public.marketplace_cloud_network_valid(v_schedule.workspace_id,v_schedule.connection_id) then
      update public.marketplace_sync_schedules set enabled=false,authorization_version=authorization_version+1,paused_reason='access_revoked',next_due_at=null,updated_at=clock_timestamp() where id=v_schedule.id;
      continue;
    end if;
    if v_connection.account_banned and v_connection.account_ban_until is null then
      update public.marketplace_sync_schedules set next_due_at=public.marketplace_next_sync_due_at(v_schedule.workspace_id,v_schedule.connection_id,v_schedule.interval_minutes),updated_at=clock_timestamp() where id=v_schedule.id;
      continue;
    end if;
    insert into public.marketplace_operations(workspace_id,connection_id,requested_by,authorization_kind,authorization_version,schedule_id,schedule_authorization_version)
      values(v_schedule.workspace_id,v_schedule.connection_id,v_schedule.activated_by,'scheduled_read',1,v_schedule.id,v_schedule.authorization_version)
      on conflict(workspace_id,connection_id) where state in ('queued','running') do nothing;
    update public.marketplace_sync_schedules set next_due_at=public.marketplace_next_sync_due_at(v_schedule.workspace_id,v_schedule.connection_id,v_schedule.interval_minutes),updated_at=clock_timestamp() where id=v_schedule.id;
  end loop;
end;
$$;
revoke all on function public.marketplace_sync_prepare_scheduled() from public, anon, authenticated;
grant execute on function public.marketplace_sync_prepare_scheduled() to service_role;

-- Lösen eines gesperrten Kontos mustert die Cloud-IP nicht mehr aus (aus 370_marketplace_cloud_setup.sql).
create or replace function public.marketplace_cloud_setup_update(
  p_workspace_id uuid,p_setup_id uuid,p_user_id uuid,p_worker_id uuid,p_worker_epoch bigint,p_action text,
  p_profile_id text default null,p_external_account_id text default null,p_username text default null)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_setup public.marketplace_cloud_setups; v_connection public.marketplace_connections; v_ip public.marketplace_cloud_ips; v_generation bigint; v_revoked_at timestamptz;
begin
  perform pg_advisory_xact_lock(91731,1);
  if p_action is null or p_action not in ('claim','bind','verify','finalize','complete','release','cleanup','recover','detach','unmap') then raise exception 'Ungültiger Einrichtungsschritt' using errcode='22023'; end if;
  perform 1 from public.marketplace_worker_runtime where id=1 and worker_id=p_worker_id and worker_epoch=p_worker_epoch and expires_at>clock_timestamp() for update;
  if not found then raise exception 'Workerfreigabe abgelaufen' using errcode='42501'; end if;
  select * into v_setup from public.marketplace_cloud_setups where workspace_id=p_workspace_id and public_id=p_setup_id and requested_by=p_user_id;
  if not found then raise exception 'Einrichtungszugriff verweigert' using errcode='42501'; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=v_setup.connection_id for update;
  if not found then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_setup from public.marketplace_cloud_setups where id=v_setup.id for update;
  select * into v_ip from public.marketplace_cloud_ips where id=v_setup.cloud_ip_id for update;
  if v_setup.move_target_id is not null then raise exception 'Cloudwechsel läuft' using errcode='55P03'; end if;
  -- Bereinigung darf auch nach Rechteentzug stattfinden; sie erteilt keine neuen Kontorechte.
  if p_action not in ('cleanup','release','recover','detach') and
    (not public.marketplace_sync_authorization_valid(p_workspace_id,p_user_id) or not public.marketplace_local_extension_user_valid(p_user_id)) then
    raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_action not in ('cleanup','release','recover','detach') and
    (not v_ip.enabled or v_ip.country_code<>'DE' or not v_ip.is_dedicated_isp or v_ip.verified_at is null or v_ip.expires_at<=clock_timestamp()) then
    raise exception 'Cloud-IP nicht verfügbar' using errcode='55000'; end if;
  if p_action in ('claim','recover') then
    if v_setup.state='cancelled' and p_action='claim' then raise exception 'Einrichtung beendet' using errcode='55000'; end if;
    if v_setup.worker_epoch is distinct from p_worker_epoch or v_setup.worker_id is distinct from p_worker_id then
      if exists(select 1 from public.marketplace_browser_sessions where cloud_setup_id=p_setup_id and state in ('active','stopping')) then
        raise exception 'Browserbereinigung ausstehend' using errcode='55P03'; end if;
      update public.marketplace_cloud_setups set worker_id=p_worker_id,worker_epoch=p_worker_epoch,updated_at=clock_timestamp() where id=v_setup.id returning * into v_setup;
    end if;
    if p_action='recover' and v_setup.state not in ('completed','cancelled') then
      update public.marketplace_cloud_setups set state='cleanup_pending',updated_at=clock_timestamp() where id=v_setup.id returning * into v_setup;
    end if;
  else
    if v_setup.worker_id is distinct from p_worker_id or v_setup.worker_epoch is distinct from p_worker_epoch then raise exception 'Veraltete Workerfreigabe' using errcode='42501'; end if;
    if p_action in ('bind','verify','finalize','complete') and v_setup.state<>'completed' then
      if v_setup.expires_at<=clock_timestamp() or v_connection.status in ('paused','blocked') then raise exception 'Einrichtung nicht verfügbar' using errcode='55000'; end if;
      select grant_generation,revoked_at into v_generation,v_revoked_at from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=v_connection.id;
      if v_generation is distinct from v_setup.expected_grant_generation or v_revoked_at is distinct from v_setup.expected_grant_revoked_at
        or v_connection.external_account_id is distinct from v_setup.expected_external_account_id then
        raise exception 'Kontofreigabe wurde geändert' using errcode='42501'; end if;
    end if;
    if p_action in ('unmap','detach') then
      if (p_action='unmap' and v_setup.state<>'reserved') or (p_action='detach' and v_setup.state<>'cleanup_pending') then
        raise exception 'Profilbereinigung nicht angefordert' using errcode='55000'; end if;
      if exists(select 1 from public.marketplace_browser_sessions where workspace_id=p_workspace_id and connection_id=v_connection.id and state in ('active','stopping')) then
        raise exception 'Browserstopp nicht bestätigt' using errcode='55P03'; end if;
      if p_action='unmap' and exists(select 1 from public.marketplace_operations where workspace_id=p_workspace_id and connection_id=v_connection.id and state in ('queued','running','outcome_unknown')) then
        raise exception 'Laufende oder ungeklärte Aktion verhindert den Wechsel' using errcode='55P03'; end if;
      if p_action='detach' and p_profile_id is distinct from v_setup.provider_profile_id then
        raise exception 'Profilzuordnung wurde geändert' using errcode='42501'; end if;
      if p_action='unmap' and p_profile_id is not null then
        if v_setup.previous_provider_profile_id is not null and v_setup.previous_provider_profile_id<>p_profile_id then
          raise exception 'Profilzuordnung wurde geändert' using errcode='42501'; end if;
        update public.marketplace_cloud_setups set previous_provider_profile_id=p_profile_id where id=v_setup.id returning * into v_setup;
      end if;
      delete from public.marketplace_browser_profiles where workspace_id=p_workspace_id and connection_id=v_connection.id and provider_profile_id=p_profile_id;
      if exists(select 1 from public.marketplace_browser_profiles where workspace_id=p_workspace_id and connection_id=v_connection.id) then
        raise exception 'Profilzuordnung wurde geändert' using errcode='42501'; end if;
    elsif p_action='bind' then
      if v_setup.state not in ('reserved','login') or p_profile_id is null or p_profile_id !~ '^chromium_[0-9a-f-]{36}$'
        or (v_setup.provider_profile_id is not null and v_setup.provider_profile_id<>p_profile_id) then raise exception 'Profilzuordnung ungültig' using errcode='42501'; end if;
      insert into public.marketplace_browser_profiles(workspace_id,connection_id,provider_profile_id)
        values(p_workspace_id,v_connection.id,p_profile_id) on conflict(workspace_id,connection_id) do nothing;
      if not exists(select 1 from public.marketplace_browser_profiles where workspace_id=p_workspace_id and connection_id=v_connection.id and provider_profile_id=p_profile_id) then
        raise exception 'Profilzuordnung wurde geändert' using errcode='42501'; end if;
      update public.marketplace_cloud_setups set provider_profile_id=p_profile_id,state='login',updated_at=clock_timestamp() where id=v_setup.id returning * into v_setup;
    elsif p_action='verify' then
      if v_setup.state not in ('login','verified') or p_external_account_id is null or p_external_account_id !~ '^[1-9][0-9]{0,31}$'
        or p_username is null or char_length(btrim(p_username)) not between 1 and 120 or p_username ~ '[[:cntrl:]]' then raise exception 'Ungültige Vinted-Identität' using errcode='22023'; end if;
      if v_setup.expected_external_account_id is not null and v_setup.expected_external_account_id<>p_external_account_id then raise exception 'Anderes Vinted-Konto angemeldet' using errcode='23505'; end if;
      if not exists(select 1 from public.marketplace_browser_sessions where cloud_setup_id=p_setup_id and state='active' and started_by=p_user_id
        and worker_id=p_worker_id and worker_epoch=p_worker_epoch and expires_at>clock_timestamp() and provider_profile_id=v_setup.provider_profile_id) then
        raise exception 'Bestätigte Browsersitzung fehlt' using errcode='42501'; end if;
      update public.marketplace_cloud_setups set verified_external_account_id=p_external_account_id,verified_username=btrim(p_username),state='verified',updated_at=clock_timestamp() where id=v_setup.id returning * into v_setup;
    elsif p_action='finalize' then
      if v_setup.state not in ('verified','finalizing','completed') then raise exception 'Identitätsprüfung fehlt' using errcode='55000'; end if;
      if v_setup.state<>'completed' then
        perform public.marketplace_local_message_expire_leases(p_workspace_id,v_connection.id);
        if exists(select 1 from public.marketplace_local_message_outbox where workspace_id=p_workspace_id and connection_id=v_connection.id and state in ('claimed','sending'))
          or exists(select 1 from public.marketplace_operations where workspace_id=p_workspace_id and connection_id=v_connection.id and state in ('queued','running','outcome_unknown')) then
          raise exception 'Laufende oder ungeklärte Aktion verhindert den Wechsel' using errcode='55P03'; end if;
        update public.marketplace_cloud_setups set state='finalizing',updated_at=clock_timestamp() where id=v_setup.id returning * into v_setup;
      end if;
    elsif p_action='complete' then
      if v_setup.state<>'completed' then
        if v_setup.state<>'finalizing' or v_setup.verified_external_account_id is null then raise exception 'Abschluss nicht vorbereitet' using errcode='55000'; end if;
        if exists(select 1 from public.marketplace_browser_sessions where workspace_id=p_workspace_id and connection_id=v_connection.id and state in ('active','stopping')) then
          raise exception 'Browserstopp nicht bestätigt' using errcode='55P03'; end if;
        if exists(select 1 from public.marketplace_local_message_outbox where workspace_id=p_workspace_id and connection_id=v_connection.id and state in ('claimed','sending')) then
          raise exception 'Lokale Aktion nicht abgeschlossen' using errcode='55P03'; end if;
        update public.marketplace_local_message_outbox set state='cancelled',error_code='execution_changed',updated_at=clock_timestamp()
          where workspace_id=p_workspace_id and connection_id=v_connection.id and state='queued';
        update public.marketplace_local_extension_grants set revoked_at=clock_timestamp(),grant_generation=grant_generation+1
          where workspace_id=p_workspace_id and connection_id=v_connection.id;
        update public.marketplace_cloud_setups set state='completed',updated_at=clock_timestamp() where id=v_setup.id returning * into v_setup;
        update public.marketplace_connections set execution_mode='cloud',external_account_id=v_setup.verified_external_account_id,
          status='connected',resume_status=null,capabilities='{"profile.read":"verified"}'::jsonb,updated_at=clock_timestamp() where id=v_connection.id;
      end if;
    elsif p_action='release' then
      if v_setup.state='completed' then
        if v_connection.execution_mode<>'local' and v_connection.status<>'paused' then raise exception 'Cloudbetrieb muss zuerst beendet werden' using errcode='55P03'; end if;
        if exists(select 1 from public.marketplace_browser_sessions where workspace_id=p_workspace_id and connection_id=v_connection.id and state in ('active','stopping')) then
          raise exception 'Browserstopp nicht bestätigt' using errcode='55P03'; end if;
        update public.marketplace_cloud_setups set state='cleanup_pending',updated_at=clock_timestamp() where id=v_setup.id returning * into v_setup;
      end if;
    elsif p_action='cleanup' then
      if v_setup.state<>'cancelled' then
        if v_setup.state<>'cleanup_pending' then raise exception 'Bereinigung nicht angefordert' using errcode='55000'; end if;
        if exists(select 1 from public.marketplace_browser_sessions where workspace_id=p_workspace_id and connection_id=v_connection.id and state in ('active','stopping'))
          or exists(select 1 from public.marketplace_browser_profiles where workspace_id=p_workspace_id and connection_id=v_connection.id and provider_profile_id=v_setup.provider_profile_id) then
          raise exception 'Profilbereinigung nicht bestätigt' using errcode='55P03'; end if;
        update public.marketplace_cloud_setups set state='cancelled',updated_at=clock_timestamp() where id=v_setup.id returning * into v_setup;
        -- Eine Kontosperre mustert die IP nicht mehr aus (IP-Wechsel bewusst zurückgestellt);
        -- nur eine bereits früher ausgemusterte IP bleibt beim Lösen gesperrt.
        if v_ip.retired_after_ban_at is not null then
          update public.marketplace_cloud_ips
            set enabled = false,
                retired_after_ban_at = coalesce(retired_after_ban_at, clock_timestamp())
            where id = v_ip.id;
        end if;
      end if;
    end if;
  end if;
  return jsonb_build_object('setup',public.marketplace_cloud_setup_public(v_setup),'networkId',v_ip.network_id,
    'profileId',v_setup.provider_profile_id,'previousProfileId',v_setup.previous_provider_profile_id,'expiresAt',v_setup.expires_at,'ipExpiresAt',v_ip.expires_at);
end;
$$;
revoke all on function public.marketplace_cloud_setup_update(uuid,uuid,uuid,uuid,bigint,text,text,text,text) from public,anon,authenticated;
grant execute on function public.marketplace_cloud_setup_update(uuid,uuid,uuid,uuid,bigint,text,text,text,text) to service_role;

-- Gesperrte Cloud-Konten können nicht auf Lokal wechseln und behalten ihren Cloud-Platz
-- (aus 350_marketplace_local_extension.sql). Frei wird er erst beim Entfernen des Kontos.
create or replace function public.marketplace_approve_local_extension(p_workspace_id uuid,p_connection_id uuid,p_token_hash text,p_expected_external_account_id text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_connection public.marketplace_connections; v_grant public.marketplace_local_extension_grants;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage(p_workspace_id) or not exists(select 1 from auth.users where id=(select auth.uid()) and not is_anonymous) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' or p_expected_external_account_id is null or p_expected_external_account_id !~ '^[1-9][0-9]{0,31}$' then raise exception 'Ungültige lokale Freigabe' using errcode='22023'; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found or v_connection.status in ('paused','blocked') then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  -- Gesperrte Cloud-Konten behalten ihren Cloud-Platz: befristet bis zur Aufhebung, dauerhaft bis zum Entfernen des Kontos.
  if v_connection.account_banned and v_connection.execution_mode='cloud' then raise exception 'Gesperrte Cloud-Konten behalten ihren Cloud-Platz' using errcode='42501'; end if;
  if v_connection.external_account_id is not null and v_connection.external_account_id<>p_expected_external_account_id then raise exception 'Kontoidentität stimmt nicht überein' using errcode='42501'; end if;
  if exists(select 1 from public.marketplace_browser_sessions where workspace_id=p_workspace_id and connection_id=p_connection_id and state in ('active','stopping'))
    or exists(select 1 from public.marketplace_operations where workspace_id=p_workspace_id and connection_id=p_connection_id and state in ('queued','running','outcome_unknown'))
    or exists(select 1 from public.marketplace_sync_schedules where workspace_id=p_workspace_id and connection_id=p_connection_id and enabled) then raise exception 'Cloudbetrieb muss zuerst beendet werden' using errcode='55P03'; end if;
  select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id for update;
  if found and v_grant.revoked_at is null and v_grant.expires_at>clock_timestamp() then
    if v_connection.execution_mode='local' and v_grant.token_hash=p_token_hash and v_grant.approved_by=(select auth.uid()) and v_grant.external_account_id=p_expected_external_account_id then
      return jsonb_build_object('workspaceId',p_workspace_id,'connectionId',p_connection_id,'externalAccountId',v_grant.external_account_id,'expiresAt',v_grant.expires_at);
    end if;
    raise exception 'Lokale Installation bereits verbunden' using errcode='55P03';
  end if;
  if not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid())) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  insert into public.marketplace_local_extension_grants(workspace_id,connection_id,approved_by,token_hash,external_account_id,expires_at)
    values(p_workspace_id,p_connection_id,(select auth.uid()),p_token_hash,p_expected_external_account_id,clock_timestamp()+interval '24 hours')
    on conflict(workspace_id,connection_id) do update set approved_by=excluded.approved_by,token_hash=excluded.token_hash,external_account_id=excluded.external_account_id,expires_at=excluded.expires_at,last_seen_at=null,revoked_at=null,messages_read=false,messages_send=false,grant_generation=public.marketplace_local_extension_grants.grant_generation+1,inbox_next_page=1 returning * into v_grant;
  update public.marketplace_connections set external_account_id=p_expected_external_account_id,execution_mode='local',status='needs_login',resume_status=null,capabilities='{}'::jsonb,updated_at=clock_timestamp() where id=p_connection_id;
  return jsonb_build_object('workspaceId',p_workspace_id,'connectionId',p_connection_id,'externalAccountId',v_grant.external_account_id,'expiresAt',v_grant.expires_at);
end;
$$;
