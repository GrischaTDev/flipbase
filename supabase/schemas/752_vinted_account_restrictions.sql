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
-- * marketplace_cancel_writes_on_account_ban mustert die Cloud-IP nicht mehr sofort aus
--   (ebenso das Lösen eines gesperrten Kontos in 370_marketplace_cloud_setup.sql).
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
