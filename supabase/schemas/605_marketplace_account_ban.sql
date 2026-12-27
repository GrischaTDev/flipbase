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
revoke all on function public.marketplace_account_ban_apply(uuid, jsonb, timestamp with time zone) from public, anon, authenticated, service_role;
grant execute on function public.marketplace_account_ban_apply(uuid, jsonb, timestamp with time zone) to service_role;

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
create trigger marketplace_cancel_writes_on_account_ban
  after update of account_banned on public.marketplace_connections
  for each row when (not old.account_banned and new.account_banned)
  execute function public.marketplace_cancel_writes_on_account_ban();

drop trigger if exists marketplace_refresh_vinted_automation_identity on public.marketplace_connections;
create trigger marketplace_refresh_vinted_automation_identity
  after update of execution_mode, external_account_id, status, account_banned on public.marketplace_connections
  for each row when ((old.execution_mode, old.external_account_id, old.status, old.account_banned)
    is distinct from (new.execution_mode, new.external_account_id, new.status, new.account_banned))
  execute function public.marketplace_refresh_vinted_automation();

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
