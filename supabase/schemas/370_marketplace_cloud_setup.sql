-- Gekaufte ISP-IPs, kontogebundene Einrichtung und kontrollierter Lokal-/Cloudwechsel.
-- Geheimnisse bleiben im privaten Netzwerkbestand des Chromiumworkers.
create table public.marketplace_cloud_ips (
  id bigint generated always as identity primary key,
  network_id text not null unique check (network_id ~ '^[a-z0-9][a-z0-9_-]{0,63}$' and network_id<>'direct'),
  exit_ip_fingerprint text not null unique check (exit_ip_fingerprint ~ '^[0-9a-f]{64}$'),
  provider text not null default 'iproyal' check (provider='iproyal'),
  order_reference text not null check (char_length(order_reference) between 1 and 128),
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  is_dedicated_isp boolean not null default true,
  expires_at timestamptz not null check (isfinite(expires_at)),
  enabled boolean not null default false,
  verified_at timestamptz,
  retired_after_ban_at timestamptz,
  admin_retired_at timestamptz,
  slot_owner_id uuid,
  created_at timestamptz not null default now()
);
comment on table public.marketplace_cloud_ips is 'Administrativ geprüfte gekaufte ISP-IPs; nur Netzwerkreferenzen, keine Proxyzugangsdaten.';
-- Die Bindung überlebt die Löschung der Marktplatzverbindung. Die ID ist
-- ausschließlich für den Worker sichtbar und darf bei Löschung nie frei werden.
create index marketplace_cloud_ips_slot_owner on public.marketplace_cloud_ips(slot_owner_id,expires_at) where slot_owner_id is not null;
alter table public.marketplace_cloud_ips enable row level security;
revoke all on public.marketplace_cloud_ips from public,anon,authenticated;
grant all on public.marketplace_cloud_ips to service_role;
revoke all on sequence public.marketplace_cloud_ips_id_seq from public,anon,authenticated;
grant usage,select on sequence public.marketplace_cloud_ips_id_seq to service_role;
create policy "Worker reads cloud IPs" on public.marketplace_cloud_ips for select to service_role using(true);
create policy "Worker inserts cloud IPs" on public.marketplace_cloud_ips for insert to service_role with check(true);
create policy "Worker updates cloud IPs" on public.marketplace_cloud_ips for update to service_role using(true) with check(true);
create policy "Worker deletes cloud IPs" on public.marketplace_cloud_ips for delete to service_role using(true);

create table public.marketplace_cloud_setups (
  id bigint generated always as identity primary key,
  public_id uuid not null default gen_random_uuid() unique,
  workspace_id uuid not null,
  connection_id uuid not null,
  requested_by uuid not null references auth.users(id),
  request_id uuid not null,
  requested_name text,
  is_new_connection boolean not null,
  cloud_ip_id bigint not null references public.marketplace_cloud_ips(id),
  cloud_ip_slot smallint check (cloud_ip_slot between 1 and 10),
  move_target_id bigint check (move_target_id <> cloud_ip_id),
  admin_pinned boolean not null default false,
  state text not null default 'reserved' check (state in ('reserved','login','verified','finalizing','completed','cleanup_pending','cancelled')),
  expected_external_account_id text,
  expected_grant_generation bigint,
  expected_grant_revoked_at timestamptz,
  verified_external_account_id text,
  verified_username text,
  provider_profile_id text check (
    provider_profile_id ~ '^chromium_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or (provider_profile_id !~* '^chromium_' and provider_profile_id ~ '^[a-zA-Z0-9_-]{1,128}$')
  ),
  previous_provider_profile_id text check (previous_provider_profile_id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  worker_id uuid,
  worker_epoch bigint,
  expires_at timestamptz not null default now()+interval '30 minutes',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(workspace_id,requested_by,request_id),
  foreign key(workspace_id,connection_id) references public.marketplace_connections(workspace_id,id) on delete cascade
);
comment on table public.marketplace_cloud_setups is 'Dauerhafte IP-Reservierung und Zustandswechsel; Freigabe erst nach bestätigter Browserbereinigung.';
-- Bestehende Bindungen behalten ihren Platz. Die Freigabe für alte Verträge erfolgt separat.
create unique index marketplace_cloud_ip_slot_reserved on public.marketplace_cloud_setups(cloud_ip_id,coalesce(cloud_ip_slot,1)) where state<>'cancelled';
create index marketplace_cloud_ip_moving on public.marketplace_cloud_setups(move_target_id) where move_target_id is not null;
create unique index marketplace_cloud_connection_reserved on public.marketplace_cloud_setups(workspace_id,connection_id) where state<>'cancelled';
create index marketplace_cloud_setup_requester on public.marketplace_cloud_setups(requested_by,workspace_id);
alter table public.marketplace_cloud_setups enable row level security;
revoke all on public.marketplace_cloud_setups from public,anon,authenticated;
grant all on public.marketplace_cloud_setups to service_role;
revoke all on sequence public.marketplace_cloud_setups_id_seq from public,anon,authenticated;
grant usage,select on sequence public.marketplace_cloud_setups_id_seq to service_role;
create policy "Worker reads cloud setups" on public.marketplace_cloud_setups for select to service_role using(true);
create policy "Worker inserts cloud setups" on public.marketplace_cloud_setups for insert to service_role with check(true);
create policy "Worker updates cloud setups" on public.marketplace_cloud_setups for update to service_role using(true) with check(true);
create policy "Worker deletes cloud setups" on public.marketplace_cloud_setups for delete to service_role using(true);

alter table public.marketplace_browser_sessions add column cloud_setup_id uuid references public.marketplace_cloud_setups(public_id);
create index marketplace_browser_cloud_setup on public.marketplace_browser_sessions(cloud_setup_id);

create or replace function public.marketplace_cloud_setup_public(p_setup public.marketplace_cloud_setups)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('workspaceId',p_setup.workspace_id,'connectionId',p_setup.connection_id,
    'setupId',p_setup.public_id,'state',p_setup.state,'sessionId',(
      select public_id from public.marketplace_browser_sessions where cloud_setup_id=p_setup.public_id
        and state in ('active','stopping') order by created_at desc limit 1));
$$;
revoke all on function public.marketplace_cloud_setup_public(public.marketplace_cloud_setups) from public,anon,authenticated;
grant execute on function public.marketplace_cloud_setup_public(public.marketplace_cloud_setups) to service_role;

-- Die Migration selbst stellt niemanden um. Nur der Betrieb kann einzelne
-- Inhaber zulassen. Ein Entzug stoppt neue Wechsel und weitere Belegungen.
create table public.marketplace_cloud_pool_members (
  id bigint generated always as identity primary key,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  capacity smallint not null check (capacity between 2 and 10)
);
comment on table public.marketplace_cloud_pool_members is 'Freigegebene Inhaber für die gemeinsame Nutzung eigener Cloud-Verbindungen.';
alter table public.marketplace_cloud_pool_members enable row level security;
revoke all on public.marketplace_cloud_pool_members from public,anon,authenticated,service_role;
revoke all on sequence public.marketplace_cloud_pool_members_id_seq from public,anon,authenticated,service_role;
grant select on public.marketplace_cloud_pool_members to service_role;
create policy "Worker reads cloud pool members" on public.marketplace_cloud_pool_members for select to service_role using(true);

create function public.marketplace_cloud_ip_capacity(p_owner uuid)
returns integer language sql stable security invoker set search_path='' as $$
  select coalesce((select capacity::integer from public.marketplace_cloud_pool_members where user_id=p_owner),1);
$$;
revoke all on function public.marketplace_cloud_ip_capacity(uuid) from public,anon,authenticated;
grant execute on function public.marketplace_cloud_ip_capacity(uuid) to service_role;

-- Die Zieladresse eines laufenden Wechsels ist bereits belegt. Bis zur Bestätigung
-- bleibt zugleich die bisherige Adresse gebunden. Auch die Kaufprüfung nutzt diese Auswahl.
create function public.marketplace_cloud_ip_load(p_ip_id bigint,p_owner uuid)
returns integer language plpgsql stable security invoker set search_path='' as $$
begin
  if exists(select from public.marketplace_proxy_changes where source_id=p_ip_id and action='replace'
    and state in ('submitting','ordered','moving')) then return public.marketplace_cloud_ip_capacity(p_owner); end if;
  if exists(select from public.marketplace_proxy_changes r join public.marketplace_cloud_ips i on i.order_reference=r.order_id
    where i.id=p_ip_id and r.action='replace' and r.state='ordered') then return public.marketplace_cloud_ip_capacity(p_owner); end if;
  return (select case when bool_or(s.requested_by<>p_owner or s.move_target_id is not null
      or (s.cloud_ip_slot is null and s.cloud_subscription_id is not null)
      or s.state='cleanup_pending') then public.marketplace_cloud_ip_capacity(p_owner) else count(*)::integer end
  from public.marketplace_cloud_setups s
  where (s.cloud_ip_id=p_ip_id or s.move_target_id=p_ip_id) and s.state<>'cancelled');
end;
$$;
revoke all on function public.marketplace_cloud_ip_load(bigint,uuid) from public,anon,authenticated;
grant execute on function public.marketplace_cloud_ip_load(bigint,uuid) to service_role;

-- Der Worker reserviert erst das Ziel. Bis die Profilbindung bestätigt ist,
-- bleibt die Quelle zugeordnet und beide Adressen sind für weitere Wechsel gesperrt.
create function public.marketplace_cloud_move(
  p_worker_id uuid,p_worker_epoch bigint,p_setup_id uuid,p_profile_id text,p_network_id text
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  moving public.marketplace_cloud_setups;
  destination public.marketplace_cloud_ips;
  source_network text;
  can_finish boolean;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform 1 from public.marketplace_worker_runtime where id=1 and worker_id=p_worker_id
    and worker_epoch=p_worker_epoch and expires_at>clock_timestamp() for update;
  if not found then raise exception 'Workerfreigabe abgelaufen' using errcode='42501'; end if;

  if p_setup_id is null and exists(select from public.marketplace_proxy_changes where state in ('ordered','moving')) then
    perform public.marketplace_proxy_progress();
  end if;
  select * into moving from public.marketplace_cloud_setups
    where move_target_id is not null and (p_setup_id is null or public_id=p_setup_id)
    order by updated_at,id limit 1 for update;
  if not found then
    if p_setup_id is not null then return null; end if;
    -- Erst betroffene, weiterhin zulässige Konten versorgen. Sonst nur von
    -- geringer belegten auf vollere IPs wechseln. Bei Gleichstand entscheidet die ID.
    with inventory as materialized (
      select i.*, public.marketplace_cloud_ip_load(i.id,i.slot_owner_id) as occupied
      from public.marketplace_cloud_ips i where public.marketplace_cloud_ip_capacity(i.slot_owner_id)>1
    ), candidate as (
      select s.id, target.id as target_id
      from public.marketplace_cloud_setups s
      join public.marketplace_connections c on c.id=s.connection_id and c.workspace_id=s.workspace_id
      join inventory origin on origin.id=s.cloud_ip_id and origin.slot_owner_id=s.requested_by
      join inventory target on target.slot_owner_id=origin.slot_owner_id and target.id<>origin.id
      where s.state='completed'
        and s.provider_profile_id ~ '^chromium_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and not s.admin_pinned
        and not exists(select from public.marketplace_proxy_changes r where r.source_id=origin.id
          and r.state in ('submitting','ordered','moving'))
        and exists(select from public.marketplace_browser_profiles b where b.workspace_id=s.workspace_id
          and b.connection_id=s.connection_id and b.provider_profile_id=s.provider_profile_id)
        and (s.cloud_ip_slot is not null or s.cloud_subscription_id is null)
        and c.execution_mode='cloud' and not c.account_banned
        and c.status not in ('paused','blocked') and (c.account_ban_until is null or c.account_ban_until<=now())
        and target.enabled and target.is_dedicated_isp and target.country_code='DE'
        and target.retired_after_ban_at is null and target.verified_at is not null
        and target.expires_at>clock_timestamp() and target.occupied<public.marketplace_cloud_ip_capacity(target.slot_owner_id)
        and not exists(select from public.marketplace_cloud_ip_purchases p
          where p.provider_order_id=target.order_reference and p.state='ordered')
        and (origin.retired_after_ban_at is not null or
          (target.occupied>0 and (target.occupied>origin.occupied or
            (target.occupied=origin.occupied and target.id<origin.id))))
        and not exists(select from public.marketplace_browser_sessions b
          where b.workspace_id=s.workspace_id and b.connection_id=s.connection_id and b.state in ('active','stopping'))
        and not exists(select from public.marketplace_account_actions a
          where a.workspace_id=s.workspace_id and a.connection_id=s.connection_id and a.state='running')
      order by (origin.retired_after_ban_at is not null) desc,origin.occupied,target.occupied desc,target.id,s.id desc
      limit 1
    )
    update public.marketplace_cloud_setups s set move_target_id=candidate.target_id,updated_at=clock_timestamp()
      from candidate where s.id=candidate.id returning s.* into moving;
    if not found then return null; end if;
  end if;
  select * into strict destination from public.marketplace_cloud_ips where id=moving.move_target_id for update;
  select network_id into strict source_network from public.marketplace_cloud_ips
    where id=moving.cloud_ip_id and slot_owner_id=moving.requested_by;
  can_finish:=moving.state='completed'
    and moving.provider_profile_id ~ '^chromium_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and destination.slot_owner_id is not distinct from moving.requested_by and destination.enabled
    and (public.marketplace_cloud_ip_capacity(moving.requested_by)>1 or exists(
      select from public.marketplace_proxy_changes r where r.state='moving' and r.source_id=moving.cloud_ip_id
        and r.target_id=destination.id and moving.public_id=any(r.setups) and r.capacity=1))
    and (select count(*) from public.marketplace_cloud_setups s
      where s.cloud_ip_id=destination.id and s.state<>'cancelled')<public.marketplace_cloud_ip_capacity(moving.requested_by)
    and destination.retired_after_ban_at is null and destination.expires_at>clock_timestamp()
    and destination.verified_at is not null and destination.is_dedicated_isp and destination.country_code='DE'
    and exists(select from public.marketplace_connections c where c.id=moving.connection_id
      and c.workspace_id=moving.workspace_id and not c.account_banned and c.execution_mode='cloud'
      and c.status not in ('paused','blocked') and (c.account_ban_until is null or c.account_ban_until<=now()));
  if p_setup_id is not null then
    if moving.provider_profile_id is distinct from p_profile_id or
      p_network_id is distinct from (case when can_finish then destination.network_id else source_network end)
    then raise exception 'Profilwechsel muss erneut geprüft werden' using errcode='55000'; end if;
    if can_finish then
      update public.marketplace_cloud_setups set cloud_ip_id=destination.id,move_target_id=null,updated_at=clock_timestamp(),
        admin_pinned=exists(select from public.marketplace_proxy_changes r where r.state='moving'
          and r.source_id=moving.cloud_ip_id and r.target_id=destination.id and moving.public_id=any(r.setups))
        where id=moving.id;
    else
      update public.marketplace_cloud_setups set move_target_id=null,updated_at=clock_timestamp() where id=moving.id;
    end if;
    return null;
  end if;
  return jsonb_build_object('setupId',moving.public_id,'workspaceId',moving.workspace_id,
    'connectionId',moving.connection_id,'profileId',moving.provider_profile_id,
    'fromNetwork',source_network,'toNetwork',destination.network_id,'rollback',not can_finish);
end;
$$;
revoke all on function public.marketplace_cloud_move(uuid,bigint,uuid,text,text) from public,anon,authenticated;
grant execute on function public.marketplace_cloud_move(uuid,bigint,uuid,text,text) to service_role;

create function public.marketplace_assign_cloud_ip_slot()
returns trigger language plpgsql volatile security definer set search_path='' as $$
declare ip public.marketplace_cloud_ips;
begin
  perform pg_advisory_xact_lock(91731,1);
  if new.state='cancelled' then return new; end if;
  select * into strict ip from public.marketplace_cloud_ips where id=new.cloud_ip_id for update;
  if (ip.slot_owner_id is not null and ip.slot_owner_id<>new.requested_by)
    or ip.retired_after_ban_at is not null or exists(select from public.marketplace_cloud_setups s
      where s.cloud_ip_id=ip.id and s.state<>'cancelled' and s.requested_by<>new.requested_by)
    then raise exception 'Cloud-Zuordnung nicht erlaubt' using errcode='42501'; end if;
  select n into new.cloud_ip_slot from generate_series(1,public.marketplace_cloud_ip_capacity(new.requested_by)) n where not exists(
    select from public.marketplace_cloud_setups s where s.cloud_ip_id=ip.id
      and s.state<>'cancelled' and coalesce(s.cloud_ip_slot,1)=n)
    order by n limit 1;
  if new.cloud_ip_slot is null then raise exception 'Kein freier Cloud-Platz' using errcode='23505'; end if;
  return new;
end;
$$;
revoke all on function public.marketplace_assign_cloud_ip_slot() from public,anon,authenticated;
create trigger marketplace_assign_cloud_ip_slot before insert or update of cloud_ip_id on public.marketplace_cloud_setups
  for each row execute function public.marketplace_assign_cloud_ip_slot();

create or replace function public.marketplace_cloud_network_valid(p_workspace_id uuid,p_connection_id uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
begin
  return not exists(select 1 from public.marketplace_cloud_setups where workspace_id=p_workspace_id and connection_id=p_connection_id)
    or exists(select 1 from public.marketplace_cloud_setups setup join public.marketplace_cloud_ips ip on ip.id=setup.cloud_ip_id
      where setup.workspace_id=p_workspace_id and setup.connection_id=p_connection_id and setup.state='completed' and setup.move_target_id is null
        and (ip.retired_after_ban_at is null or exists(select from public.marketplace_connections c where c.id=p_connection_id and c.workspace_id=p_workspace_id and c.account_banned))
        and ip.enabled and ip.country_code='DE' and ip.is_dedicated_isp and ip.verified_at is not null and ip.expires_at>now());
end;
$$;
revoke all on function public.marketplace_cloud_network_valid(uuid,uuid) from public,anon,authenticated;
grant execute on function public.marketplace_cloud_network_valid(uuid,uuid) to service_role;

create or replace function public.marketplace_cloud_setup_begin(p_workspace_id uuid,p_connection_id uuid,p_request_id uuid,p_display_name text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_setup public.marketplace_cloud_setups; v_connection public.marketplace_connections; v_ip_id bigint; v_generation bigint; v_revoked_at timestamptz;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage_cloud(p_workspace_id) or not public.marketplace_local_extension_user_valid((select auth.uid())) then
    raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_request_id is null or (p_connection_id is null and
    (p_display_name is null or char_length(btrim(p_display_name)) not between 1 and 120 or p_display_name ~ '[[:cntrl:]]')) then
    raise exception 'Ungültige Kontoeinrichtung' using errcode='22023'; end if;
  select * into v_setup from public.marketplace_cloud_setups where workspace_id=p_workspace_id and requested_by=(select auth.uid()) and request_id=p_request_id;
  if found then
    if (v_setup.is_new_connection and (p_connection_id is not null or v_setup.requested_name is distinct from btrim(p_display_name)))
      or (not v_setup.is_new_connection and v_setup.connection_id is distinct from p_connection_id) then
      raise exception 'Einrichtungskennung bereits verwendet' using errcode='23505'; end if;
    return jsonb_build_object('status','ready','setup',public.marketplace_cloud_setup_public(v_setup));
  end if;
  if p_connection_id is not null then
    select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
    if not found or v_connection.status in ('paused','blocked') or v_connection.account_banned then
      raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
    select * into v_setup from public.marketplace_cloud_setups where workspace_id=p_workspace_id and connection_id=p_connection_id and state<>'cancelled';
    if found then
      if v_setup.requested_by<>(select auth.uid()) then raise exception 'Einrichtung wird bereits bedient' using errcode='55P03'; end if;
      return jsonb_build_object('status','ready','setup',public.marketplace_cloud_setup_public(v_setup));
    end if;
    if exists(select 1 from public.marketplace_browser_sessions where workspace_id=p_workspace_id and connection_id=p_connection_id and state in ('active','stopping')) then
      raise exception 'Browsersitzung muss zuerst beendet werden' using errcode='55P03'; end if;
    -- Nur ein gerade laufender Versand sperrt; alte ungeklärte Nachrichten bleiben unverändert im Verlauf.
    perform public.marketplace_local_message_expire_leases(p_workspace_id,p_connection_id);
    if exists(select 1 from public.marketplace_operations where workspace_id=p_workspace_id and connection_id=p_connection_id and state in ('queued','running','outcome_unknown'))
      or exists(select 1 from public.marketplace_local_message_outbox where workspace_id=p_workspace_id and connection_id=p_connection_id and state in ('claimed','sending')) then
      raise exception 'Laufende oder ungeklärte Aktion verhindert den Wechsel' using errcode='55P03'; end if;
    select grant_generation,revoked_at into v_generation,v_revoked_at from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id;
  end if;
  if p_connection_id is null and (select count(*) from public.marketplace_connections c
      where c.workspace_id=p_workspace_id and c.marketplace='vinted')>=10 then
    raise exception 'Du kannst höchstens zehn Vinted-Konten hinzufügen.' using errcode = '54000';
  end if;
  if public.marketplace_cloud_ip_limit_reached(p_workspace_id) then return jsonb_build_object('status','limit_reached'); end if;
  -- Ein laufender Kauf behält den angeforderten Platz bis zur Zuordnung der IP.
  if exists(select 1 from public.marketplace_cloud_ip_purchases p
    where p.state in ('submitting','ordered') and (p.requested_by=(select auth.uid()) or p.workspace_id=p_workspace_id)
      and (p.workspace_id,p.requested_by,p.request_id)<>(p_workspace_id,(select auth.uid()),p_request_id)
      and not exists(select 1 from public.marketplace_cloud_setups c where
        (c.workspace_id,c.requested_by,c.request_id)=(p.workspace_id,p.requested_by,p.request_id))) then
    return jsonb_build_object('status','no_capacity');
  end if;
  -- Der bezahlte Platz behält die IP unabhängig von der kurzlebigen Verbindung.
  select ip.id into v_ip_id from public.marketplace_cloud_ips ip
    where (ip.slot_owner_id is null or ip.slot_owner_id=(select auth.uid()))
      and ip.enabled and ip.retired_after_ban_at is null and ip.country_code='DE' and ip.is_dedicated_isp and ip.verified_at is not null and ip.expires_at>clock_timestamp()
      and public.marketplace_cloud_ip_load(ip.id,(select auth.uid()))<public.marketplace_cloud_ip_capacity((select auth.uid()))
      and not exists(select 1 from public.marketplace_cloud_ip_purchases purchase where purchase.provider_order_id=ip.order_reference and purchase.state='ordered'
        and (purchase.workspace_id<>p_workspace_id or purchase.requested_by<>(select auth.uid()) or purchase.request_id<>p_request_id))
    order by exists(select 1 from public.marketplace_cloud_ip_purchases p where p.state='ordered'
      and p.provider_order_id=ip.order_reference and (p.workspace_id,p.requested_by,p.request_id)=(p_workspace_id,(select auth.uid()),p_request_id)) desc,
      public.marketplace_cloud_ip_load(ip.id,(select auth.uid())) desc,
      (ip.slot_owner_id is not null) desc, ip.expires_at desc, ip.created_at,ip.id limit 1 for update of ip;
  if not found then return jsonb_build_object('status','no_capacity'); end if;
  if p_connection_id is null then
    insert into public.marketplace_connections(workspace_id,display_name) values(p_workspace_id,btrim(p_display_name)) returning * into v_connection;
  end if;
  -- Ein alter Cloudzeitplan darf während der Profilumstellung nicht wieder starten.
  update public.marketplace_sync_schedules set enabled=false,next_due_at=null,
    authorization_version=authorization_version+1,updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=v_connection.id;
  insert into public.marketplace_cloud_setups(workspace_id,connection_id,requested_by,request_id,requested_name,is_new_connection,cloud_ip_id,expected_external_account_id,expected_grant_generation,expected_grant_revoked_at)
    values(p_workspace_id,v_connection.id,(select auth.uid()),p_request_id,case when p_connection_id is null then btrim(p_display_name) end,p_connection_id is null,v_ip_id,v_connection.external_account_id,v_generation,v_revoked_at)
    returning * into v_setup;
  update public.marketplace_cloud_ips set slot_owner_id=(select auth.uid())
    where id=v_ip_id and slot_owner_id is null;
  return jsonb_build_object('status','ready','setup',public.marketplace_cloud_setup_public(v_setup));
end;
$$;
revoke all on function public.marketplace_cloud_setup_begin(uuid,uuid,uuid,text) from public,anon;
grant execute on function public.marketplace_cloud_setup_begin(uuid,uuid,uuid,text) to authenticated;

-- Eine unterbrochene Anmeldung verwendet nur ihre bestehende Verbindung und eigene IP.
-- Der ursprüngliche Abbruch bleibt erhalten; ein neuer Versuch erhält eine neue Reservation.
create or replace function public.marketplace_cloud_setup_resume(p_workspace_id uuid,p_connection_id uuid,p_request_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  v_actor uuid := (select auth.uid());
  v_setup public.marketplace_cloud_setups;
  v_connection public.marketplace_connections;
  v_ip public.marketplace_cloud_ips;
  v_generation bigint;
  v_revoked_at timestamptz;
begin
  perform pg_advisory_xact_lock(91731,1);
  if public.marketplace_can_manage_cloud(p_workspace_id) is not true
    or public.marketplace_local_extension_user_valid(v_actor) is not true then
    raise exception 'Kontozugriff verweigert' using errcode='42501';
  end if;
  if p_connection_id is null or p_request_id is null then
    raise exception 'Ungültige Kontoeinrichtung' using errcode='22023';
  end if;
  select * into v_connection from public.marketplace_connections
    where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found or v_connection.status in ('paused','blocked') or v_connection.account_banned then
    raise exception 'Kontozugriff verweigert' using errcode='42501';
  end if;

  select * into v_setup from public.marketplace_cloud_setups
    where workspace_id=p_workspace_id and requested_by=v_actor and request_id=p_request_id;
  if found then
    if v_setup.connection_id<>p_connection_id then
      raise exception 'Einrichtungskennung bereits verwendet' using errcode='23505';
    end if;
    if v_setup.state='cancelled' then return jsonb_build_object('status','unavailable'); end if;
  end if;

  select * into v_setup from public.marketplace_cloud_setups
    where workspace_id=p_workspace_id and connection_id=p_connection_id and state<>'cancelled' for update;
  if found then
    if v_setup.move_target_id is not null or v_setup.state in ('finalizing','cleanup_pending')
      or (v_setup.state<>'completed' and v_setup.expires_at<=clock_timestamp()) then
      return jsonb_build_object('status','pending');
    end if;
    select * into v_ip from public.marketplace_cloud_ips where id=v_setup.cloud_ip_id for update;
    if not found or not v_ip.enabled or v_ip.retired_after_ban_at is not null
      or v_ip.country_code is distinct from 'DE' or not v_ip.is_dedicated_isp
      or v_ip.verified_at is null or v_ip.expires_at<=clock_timestamp() then
      return jsonb_build_object('status','unavailable');
    end if;
    -- Die normale Wiederanmeldung fertiger Konten behält die bisherigen Workspace-Rechte.
    if v_setup.state='completed' then
      return jsonb_build_object('status',case when v_connection.execution_mode='cloud' then 'normal' else 'unavailable' end);
    end if;
    if v_setup.requested_by<>v_actor or v_ip.slot_owner_id is distinct from v_actor then
      return jsonb_build_object('status','unavailable');
    end if;
    if exists(select 1 from public.marketplace_browser_sessions s where s.workspace_id=p_workspace_id
      and s.connection_id=p_connection_id and s.state in ('active','stopping')
      and (s.state='stopping' or s.cloud_setup_id is distinct from v_setup.public_id
        or s.started_by<>v_actor or s.expires_at<=clock_timestamp())) then
      return jsonb_build_object('status','pending');
    end if;
    select grant_generation,revoked_at into v_generation,v_revoked_at from public.marketplace_local_extension_grants
      where workspace_id=p_workspace_id and connection_id=p_connection_id;
    if v_generation is distinct from v_setup.expected_grant_generation
      or v_revoked_at is distinct from v_setup.expected_grant_revoked_at
      or v_connection.external_account_id is distinct from v_setup.expected_external_account_id then
      return jsonb_build_object('status','unavailable');
    end if;
    return jsonb_build_object('status','ready','setup',public.marketplace_cloud_setup_public(v_setup));
  end if;

  select * into v_setup from public.marketplace_cloud_setups
    where workspace_id=p_workspace_id and connection_id=p_connection_id order by id desc limit 1 for update;
  if not found then
    return jsonb_build_object('status',case when v_connection.execution_mode='cloud' then 'normal' else 'unavailable' end);
  end if;
  if v_setup.requested_by<>v_actor then return jsonb_build_object('status','unavailable'); end if;
  if v_setup.move_target_id is not null
    or exists(select 1 from public.marketplace_browser_sessions where workspace_id=p_workspace_id
      and connection_id=p_connection_id and state in ('active','stopping'))
    or exists(select 1 from public.marketplace_browser_profiles where workspace_id=p_workspace_id
      and connection_id=p_connection_id and provider_profile_id=v_setup.provider_profile_id) then
    return jsonb_build_object('status','pending');
  end if;
  select * into v_ip from public.marketplace_cloud_ips where id=v_setup.cloud_ip_id for update;
  if not found or v_ip.slot_owner_id is distinct from v_actor or not v_ip.enabled
    or v_ip.retired_after_ban_at is not null or v_ip.country_code is distinct from 'DE'
    or not v_ip.is_dedicated_isp or v_ip.verified_at is null or v_ip.expires_at<=clock_timestamp()
    or public.marketplace_cloud_ip_load(v_ip.id,v_actor)>=public.marketplace_cloud_ip_capacity(v_actor) then
    return jsonb_build_object('status','unavailable');
  end if;
  if public.marketplace_cloud_ip_limit_reached(p_workspace_id) then
    return jsonb_build_object('status','unavailable');
  end if;
  -- Laufende Käufe behalten ihren Platz; Resume bestellt oder wählt keine andere IP.
  if exists(select 1 from public.marketplace_cloud_ip_purchases p
    where p.state in ('submitting','ordered') and (p.requested_by=v_actor or p.workspace_id=p_workspace_id)
      and (p.workspace_id,p.requested_by,p.request_id)<>(p_workspace_id,v_actor,p_request_id)
      and not exists(select 1 from public.marketplace_cloud_setups c
        where (c.workspace_id,c.requested_by,c.request_id)=(p.workspace_id,p.requested_by,p.request_id))) then
    return jsonb_build_object('status','pending');
  end if;
  perform public.marketplace_local_message_expire_leases(p_workspace_id,p_connection_id);
  if exists(select 1 from public.marketplace_operations where workspace_id=p_workspace_id
      and connection_id=p_connection_id and state in ('queued','running','outcome_unknown'))
    or exists(select 1 from public.marketplace_local_message_outbox where workspace_id=p_workspace_id
      and connection_id=p_connection_id and state in ('claimed','sending'))
    or exists(select 1 from public.marketplace_account_actions where workspace_id=p_workspace_id
      and connection_id=p_connection_id and state in ('queued','running','outcome_unknown')) then
    raise exception 'Laufende oder ungeklärte Aktion verhindert den Wechsel' using errcode='55P03';
  end if;
  select grant_generation,revoked_at into v_generation,v_revoked_at from public.marketplace_local_extension_grants
    where workspace_id=p_workspace_id and connection_id=p_connection_id;
  update public.marketplace_sync_schedules set enabled=false,next_due_at=null,
    authorization_version=authorization_version+1,updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=p_connection_id;
  insert into public.marketplace_cloud_setups(workspace_id,connection_id,requested_by,request_id,is_new_connection,
    cloud_ip_id,expected_external_account_id,expected_grant_generation,expected_grant_revoked_at)
    values(p_workspace_id,p_connection_id,v_actor,p_request_id,false,
      v_ip.id,v_connection.external_account_id,v_generation,v_revoked_at) returning * into v_setup;
  return jsonb_build_object('status','ready','setup',public.marketplace_cloud_setup_public(v_setup));
end;
$$;
revoke all on function public.marketplace_cloud_setup_resume(uuid,uuid,uuid) from public,anon;
grant execute on function public.marketplace_cloud_setup_resume(uuid,uuid,uuid) to authenticated;

create or replace function public.marketplace_cloud_setup_read(p_workspace_id uuid,p_setup_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_setup public.marketplace_cloud_setups;
begin
  if not public.marketplace_can_manage_cloud(p_workspace_id) or not public.marketplace_local_extension_user_valid((select auth.uid())) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_setup from public.marketplace_cloud_setups where workspace_id=p_workspace_id and public_id=p_setup_id and requested_by=(select auth.uid());
  if not found then raise exception 'Einrichtungszugriff verweigert' using errcode='42501'; end if;
  return public.marketplace_cloud_setup_public(v_setup);
end;
$$;
revoke all on function public.marketplace_cloud_setup_read(uuid,uuid) from public,anon;
grant execute on function public.marketplace_cloud_setup_read(uuid,uuid) to authenticated;

create or replace function public.marketplace_cloud_setup_cancel(p_workspace_id uuid,p_setup_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_setup public.marketplace_cloud_setups;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform public.marketplace_cloud_setup_read(p_workspace_id,p_setup_id);
  select * into v_setup from public.marketplace_cloud_setups where public_id=p_setup_id for update;
  if v_setup.state not in ('completed','cancelled') then
    update public.marketplace_cloud_setups set state='cleanup_pending',updated_at=clock_timestamp() where id=v_setup.id returning * into v_setup;
  end if;
  return public.marketplace_cloud_setup_public(v_setup);
end;
$$;
revoke all on function public.marketplace_cloud_setup_cancel(uuid,uuid) from public,anon;
grant execute on function public.marketplace_cloud_setup_cancel(uuid,uuid) to authenticated;

-- Alle privaten Übergänge teilen dieselbe Sperrreihenfolge und Workerprüfung.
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
      if v_setup.state not in ('reserved','login') or p_profile_id is null
        or not (
          p_profile_id ~ '^chromium_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          or (p_profile_id !~* '^chromium_' and p_profile_id ~ '^[a-zA-Z0-9_-]{1,128}$')
        )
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

create or replace function public.marketplace_cloud_setup_session_reserve(p_workspace_id uuid,p_setup_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_setup public.marketplace_cloud_setups; v_session public.marketplace_browser_sessions;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform public.marketplace_cloud_setup_read(p_workspace_id,p_setup_id);
  select * into v_setup from public.marketplace_cloud_setups where public_id=p_setup_id for update;
  if v_setup.state not in ('login','verified') or v_setup.provider_profile_id is null or v_setup.expires_at<=clock_timestamp() then raise exception 'Einrichtung nicht verfügbar' using errcode='55000'; end if;
  if public.marketplace_browser_slot_status(p_workspace_id,v_setup.connection_id) is not null then raise exception 'Browser wird bereits bedient oder bereinigt' using errcode='55P03'; end if;
  insert into public.marketplace_browser_sessions(workspace_id,connection_id,started_by,provider_profile_id,expires_at,cloud_setup_id)
    values(p_workspace_id,v_setup.connection_id,(select auth.uid()),v_setup.provider_profile_id,least(v_setup.expires_at,clock_timestamp()+interval '10 minutes'),p_setup_id) returning * into v_session;
  return jsonb_build_object('id',v_session.public_id,'workspaceId',v_session.workspace_id,'connectionId',v_session.connection_id,'state',v_session.state,'expiresAt',v_session.expires_at);
end;
$$;
revoke all on function public.marketplace_cloud_setup_session_reserve(uuid,uuid) from public,anon;
grant execute on function public.marketplace_cloud_setup_session_reserve(uuid,uuid) to authenticated;

create or replace function public.marketplace_cloud_setup_session_check(p_workspace_id uuid,p_setup_id uuid,p_session_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_setup public.marketplace_cloud_setups; v_session public.marketplace_browser_sessions; v_active boolean;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform public.marketplace_cloud_setup_read(p_workspace_id,p_setup_id);
  select * into v_setup from public.marketplace_cloud_setups where public_id=p_setup_id;
  select * into v_session from public.marketplace_browser_sessions where cloud_setup_id=p_setup_id and public_id=p_session_id and started_by=(select auth.uid()) and account_action_id is null for update;
  if not found then raise exception 'Sitzungszugriff verweigert' using errcode='42501'; end if;
  v_active:=v_session.state='active' and v_session.expires_at>clock_timestamp() and v_setup.expires_at>clock_timestamp()
    and v_setup.state in ('login','verified') and exists(select 1 from public.marketplace_cloud_ips where id=v_setup.cloud_ip_id and enabled and country_code='DE' and is_dedicated_isp and verified_at is not null and expires_at>clock_timestamp())
    and exists(select 1 from public.marketplace_worker_runtime where id=1 and worker_id=v_session.worker_id and worker_epoch=v_session.worker_epoch and expires_at>clock_timestamp());
  return jsonb_build_object('id',v_session.public_id,'workspaceId',v_session.workspace_id,'connectionId',v_session.connection_id,'active',v_active);
end;
$$;
revoke all on function public.marketplace_cloud_setup_session_check(uuid,uuid,uuid) from public,anon;
grant execute on function public.marketplace_cloud_setup_session_check(uuid,uuid,uuid) to authenticated;

create or replace function public.marketplace_require_cloud_execution()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare v_setup_id uuid;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform 1 from public.marketplace_connections where workspace_id=new.workspace_id and id=new.connection_id for update;
  if tg_table_name='marketplace_browser_sessions' then v_setup_id:=new.cloud_setup_id; end if;
  if v_setup_id is not null then
    if not exists(select 1 from public.marketplace_cloud_setups setup join public.marketplace_cloud_ips ip on ip.id=setup.cloud_ip_id
      where setup.public_id=v_setup_id and setup.workspace_id=new.workspace_id and setup.connection_id=new.connection_id
        and setup.requested_by=new.started_by and setup.provider_profile_id=new.provider_profile_id and setup.state in ('login','verified')
        and setup.expires_at>clock_timestamp() and ip.enabled and ip.country_code='DE' and ip.is_dedicated_isp and ip.verified_at is not null and ip.expires_at>clock_timestamp()) then
      raise exception 'Ungültige Cloud-Einrichtungssitzung' using errcode='42501'; end if;
  elsif not exists(select 1 from public.marketplace_connections where workspace_id=new.workspace_id and id=new.connection_id and execution_mode='cloud')
    or not public.marketplace_cloud_network_valid(new.workspace_id,new.connection_id) then
    raise exception 'Keine aktive Cloudfreigabe' using errcode='42501';
  end if;
  return new;
end;
$$;

-- Eine Verbindung darf den Bestand nicht durch Kaskadenlöschung vorzeitig freigeben.
create or replace function public.marketplace_prevent_cloud_setup_delete()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
begin
  if exists(select 1 from public.marketplace_cloud_setups where workspace_id=old.workspace_id and connection_id=old.id and state<>'cancelled') then
    raise exception 'Cloud-IP muss zuerst bereinigt werden' using errcode='23503'; end if;
  return old;
end;
$$;
revoke all on function public.marketplace_prevent_cloud_setup_delete() from public,anon,authenticated;
create trigger marketplace_prevent_cloud_setup_delete before delete on public.marketplace_connections for each row execute function public.marketplace_prevent_cloud_setup_delete();

-- Finale Übergabe sperrt neue lokale Versandclaims und erneute Freigaben.
create or replace function public.marketplace_guard_cloud_finalizing()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
begin
  perform pg_advisory_xact_lock(91731,1);
  if exists(select 1 from public.marketplace_cloud_setups where workspace_id=new.workspace_id and connection_id=new.connection_id and state='finalizing') then
    if tg_table_name='marketplace_local_message_outbox' then
      if new.state in ('queued','claimed','sending') then raise exception 'Cloudwechsel wird abgeschlossen' using errcode='55P03'; end if;
    elsif new.revoked_at is null then
      raise exception 'Cloudwechsel wird abgeschlossen' using errcode='55P03';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.marketplace_guard_cloud_finalizing() from public,anon,authenticated;
create trigger marketplace_local_outbox_cloud_fence before insert or update on public.marketplace_local_message_outbox for each row execute function public.marketplace_guard_cloud_finalizing();
create trigger marketplace_local_grant_cloud_fence before insert or update on public.marketplace_local_extension_grants for each row execute function public.marketplace_guard_cloud_finalizing();
