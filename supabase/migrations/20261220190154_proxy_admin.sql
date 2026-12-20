-- Betreiberverwaltung für marketplace_cloud_ips und manuelle Profilzuordnung in marketplace_cloud_setups.

alter table "public"."marketplace_cloud_ips" add column "admin_retired_at" timestamp with time zone;

alter table "public"."marketplace_cloud_setups" add column "admin_pinned" boolean not null default false;

-- Betreiberverwaltung. Der Worker übermittelt ausschließlich bestätigte Auftragsnummern.
create table public.marketplace_proxy_changes (
  id bigint generated always as identity primary key,
  request_id uuid not null unique,
  actor_id uuid not null,
  owner_id uuid,
  action text not null check(action in ('buy','replace','move','disable','enable','retire')),
  source_id bigint,
  target_id bigint,
  setups uuid[] not null default '{}',
  capacity integer,
  price_cents integer check(price_cents between 1 and 800),
  order_id text unique check(order_id ~ '^[1-9][0-9]{0,15}$'),
  state text not null check(state in ('submitting','ordered','moving','done','failed')),
  created_at timestamptz not null default now()
);
comment on table public.marketplace_proxy_changes is 'Betreiberaufträge und Verlauf für IP-Verträge, ohne Proxy- oder Zahlungszugänge.';
create index marketplace_proxy_pending on public.marketplace_proxy_changes(source_id)
  where state in ('submitting','ordered','moving');
alter table public.marketplace_proxy_changes enable row level security;
revoke all on public.marketplace_proxy_changes from public, anon, authenticated, service_role;
revoke all on sequence public.marketplace_proxy_changes_id_seq from public, anon, authenticated, service_role;
grant select,insert,update on public.marketplace_proxy_changes to service_role;
grant usage,select on sequence public.marketplace_proxy_changes_id_seq to service_role;
create policy "Worker reads proxy changes" on public.marketplace_proxy_changes for select to service_role using(true);
create policy "Worker records proxy changes" on public.marketplace_proxy_changes for insert to service_role with check(true);
create policy "Worker completes proxy changes" on public.marketplace_proxy_changes for update to service_role using(true) with check(true);

-- Neue Käufe dürfen zu keinem Zeitpunkt im freien Bestand anderer Kunden stehen.
create function public.marketplace_proxy_bind_order() returns trigger
language plpgsql security invoker set search_path='' as $$
declare customer uuid;
begin
  perform pg_advisory_xact_lock(91731,1);
  select owner_id into customer from public.marketplace_proxy_changes where order_id=new.order_reference and state='ordered';
  if found then
    new.slot_owner_id:=customer;
  elsif exists(select from public.marketplace_proxy_changes where state='submitting')
    and not exists(select from public.marketplace_cloud_ip_purchases where provider_order_id=new.order_reference and state='ordered') then
    -- Bei verlorener Zahlungsantwort den unbekannten Neuzugang nicht freigeben.
    new.enabled:=false;
  end if;
  return new;
end;
$$;
revoke all on function public.marketplace_proxy_bind_order() from public,anon,authenticated;
create trigger marketplace_proxy_bind_order before insert on public.marketplace_cloud_ips
  for each row execute function public.marketplace_proxy_bind_order();

create function public.marketplace_proxy_movable(p_setup public.marketplace_cloud_setups)
returns boolean language sql stable security invoker set search_path='' as $$
  select p_setup.state='completed' and p_setup.move_target_id is null
    and (p_setup.cloud_ip_slot is not null or p_setup.cloud_subscription_id is null)
    and exists(select from public.marketplace_connections c
      join public.marketplace_browser_profiles b on b.workspace_id=c.workspace_id and b.connection_id=c.id
      where c.id=p_setup.connection_id and c.workspace_id=p_setup.workspace_id and b.provider_profile_id=p_setup.provider_profile_id
        and not c.account_banned and (c.account_ban_until is null or c.account_ban_until<=now())
        and c.execution_mode='cloud' and c.status not in ('paused','blocked'))
    and not exists(select from public.marketplace_browser_sessions b where b.workspace_id=p_setup.workspace_id
      and b.connection_id=p_setup.connection_id and b.state in ('active','stopping'))
    and not exists(select from public.marketplace_account_actions a where a.workspace_id=p_setup.workspace_id
      and a.connection_id=p_setup.connection_id and a.state='running');
$$;
revoke all on function public.marketplace_proxy_movable(public.marketplace_cloud_setups) from public,anon,authenticated;
grant execute on function public.marketplace_proxy_movable(public.marketplace_cloud_setups) to service_role;

-- Unter dem bestehenden Reservierungslock im Worker. Erst nach bestätigter Profilbindung ausmustern.
create function public.marketplace_proxy_progress() returns void
language plpgsql security invoker set search_path='' as $$
declare r public.marketplace_proxy_changes; target public.marketplace_cloud_ips;
begin
  perform pg_advisory_xact_lock(91731,1);
  for r in select * from public.marketplace_proxy_changes where state in ('ordered','moving') for update loop
    if r.state='ordered' then
      select * into target from public.marketplace_cloud_ips where order_reference=r.order_id for update;
      if not found then continue; end if;
      if target.slot_owner_id is distinct from r.owner_id or not target.enabled or target.verified_at is null
        or exists(select from public.marketplace_cloud_ips where order_reference=r.order_id and id<>target.id)
        or target.expires_at<=now() or target.retired_after_ban_at is not null or target.admin_retired_at is not null
        or not target.is_dedicated_isp or target.country_code<>'DE' then
        update public.marketplace_proxy_changes set state='failed' where id=r.id;
        continue;
      end if;
      if r.action='buy' then
        update public.marketplace_proxy_changes set state='done',target_id=target.id where id=r.id;
        continue;
      end if;
      if exists(select from public.marketplace_cloud_setups where cloud_ip_id=r.source_id
        and state<>'cancelled' and not (public_id=any(r.setups)))
        or cardinality(r.setups)>public.marketplace_cloud_ip_capacity(r.owner_id)
        or exists(select from public.marketplace_cloud_setups where cloud_ip_id=target.id and state<>'cancelled')
        or (select count(*) from public.marketplace_cloud_setups s where s.public_id=any(r.setups)
          and s.requested_by=r.owner_id and s.cloud_ip_id=r.source_id and public.marketplace_proxy_movable(s))<>cardinality(r.setups) then
        update public.marketplace_proxy_changes set state='failed',target_id=target.id where id=r.id;
        continue;
      end if;
      update public.marketplace_cloud_setups set move_target_id=target.id,updated_at=clock_timestamp() where public_id=any(r.setups);
      r.target_id:=target.id;
      update public.marketplace_proxy_changes set state='moving',target_id=target.id where id=r.id;
    end if;
    if exists(select from public.marketplace_cloud_setups where public_id=any(r.setups) and move_target_id is not null) then continue; end if;
    if (select count(*) from public.marketplace_cloud_setups where public_id=any(r.setups)
        and cloud_ip_id=r.target_id and state='completed')<>cardinality(r.setups)
      or (r.action='replace' and exists(select from public.marketplace_cloud_setups
        where (cloud_ip_id=r.source_id or move_target_id=r.source_id) and state<>'cancelled')) then
      update public.marketplace_proxy_changes set state='failed' where id=r.id;
      continue;
    end if;
    if r.action='replace' then
      update public.marketplace_cloud_ips set enabled=false,admin_retired_at=now()
        where id=r.source_id and slot_owner_id=r.owner_id;
    end if;
    update public.marketplace_proxy_changes set state='done' where id=r.id;
  end loop;
end;
$$;
revoke all on function public.marketplace_proxy_progress() from public,anon,authenticated;
grant execute on function public.marketplace_proxy_progress() to service_role;

create function public.marketplace_proxy_admin(p_actor uuid,p_action text,p_args jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  source public.marketplace_cloud_ips;
  target public.marketplace_cloud_ips;
  customer uuid:=(p_args->>'owner')::uuid;
  request uuid:=(p_args->>'requestId')::uuid;
  selected uuid[]:='{}';
  price integer:=(p_args->>'price')::integer;
  pending boolean:=p_action in ('buy','replace');
begin
  if p_action in ('ordered','failed') then
    perform pg_advisory_xact_lock(91731,1);
    update public.marketplace_proxy_changes set state=p_action,order_id=p_args->>'orderId'
      where request_id=request and actor_id=p_actor and state='submitting';
    if not found then raise exception 'Unbekannter Auftrag'; end if;
    -- Der periodische Import kann vor der Zahlungsantwort eintreffen.
    if p_action='ordered' then
      update public.marketplace_cloud_ips i set slot_owner_id=r.owner_id,enabled=true
        from public.marketplace_proxy_changes r where r.request_id=request and i.order_reference=r.order_id
        and i.created_at>=r.created_at and i.slot_owner_id is null and not i.enabled and i.verified_at is not null
        and i.admin_retired_at is null and i.retired_after_ban_at is null;
    end if;
    return '{}'::jsonb;
  end if;
  if not exists(select from public.platform_operators where user_id=p_actor) then
    raise exception 'Nur Betreiber' using errcode='42501';
  end if;
  if p_action='list' then
    return jsonb_build_object(
      'ips',coalesce((select jsonb_agg(jsonb_build_object(
        'id',i.id,'network_id',i.network_id,'verified_at',i.verified_at,'exit_ip_fingerprint',i.exit_ip_fingerprint,
        'order_reference',i.order_reference,'owner',i.slot_owner_id,'enabled',i.enabled,
        'capacity',public.marketplace_cloud_ip_capacity(i.slot_owner_id),'created',i.created_at,'expires',i.expires_at,
        'retired',i.admin_retired_at is not null or i.retired_after_ban_at is not null,
        'managed',i.country_code='DE' and i.is_dedicated_isp and i.order_reference ~ '^[1-9][0-9]{0,15}$'
          and not exists(select from public.marketplace_cloud_ips j where j.order_reference=i.order_reference and j.id<>i.id),
        'busy',exists(select from public.marketplace_proxy_changes where state in ('submitting','ordered','moving')
            and (source_id=i.id or target_id=i.id or order_id=i.order_reference))
          or exists(select from public.marketplace_cloud_ip_purchases where provider_order_id=i.order_reference and state='ordered')
          or exists(select from public.marketplace_cloud_setups where move_target_id=i.id or (cloud_ip_id=i.id and move_target_id is not null)),
        'accounts',coalesce((select jsonb_agg(jsonb_build_object('id',s.public_id,'name',c.display_name,
            'movable',public.marketplace_proxy_movable(s),
            'status',case when c.account_banned or c.account_ban_until>now() or c.status='blocked' then 'banned'
              when s.move_target_id is not null then 'moving' when s.state='completed' then 'connected' else 'pending' end) order by s.id)
          from public.marketplace_cloud_setups s join public.marketplace_connections c
            on c.workspace_id=s.workspace_id and c.id=s.connection_id
          where s.cloud_ip_id=i.id and s.state<>'cancelled' and s.requested_by=i.slot_owner_id),'[]')
        ) order by i.id desc) from public.marketplace_cloud_ips i),'[]'),
      'history',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'action',r.action,'owner',r.owner_id,
        'source',r.source_id,'target',r.target_id,'state',r.state,'created',r.created_at,'price',r.price_cents,
        'actor',r.actor_id,'setup',r.setups[1]) order by r.id desc)
        from (select * from public.marketplace_proxy_changes order by id desc limit 500) r),'[]'));
  end if;
  perform pg_advisory_xact_lock(91731,1);
  if p_action not in ('buy','replace','move','disable','enable','retire') or request is null then raise exception 'Ungültige Aktion'; end if;
  if pending then
    if price is null or price not between 1 and 800
      or not exists(select from public.workspace_members where user_id=customer and role='owner')
      or exists(select from public.marketplace_cloud_ip_purchases where state in ('submitting','ordered'))
      or exists(select from public.marketplace_proxy_changes where owner_id=customer and state in ('submitting','ordered','moving'))
      or (select count(*) from public.marketplace_cloud_ips)>=128 then raise exception 'Bestellung nicht möglich'; end if;
    if p_action='buy' and exists(select from public.cloud_beta_subscriptions b where b.account_id=customer
      and (not public.account_beta_has_access(b) or (select count(*) from public.marketplace_cloud_ips i
        where i.slot_owner_id=customer and i.expires_at>now())*public.marketplace_cloud_ip_capacity(customer)
        >= b.seats+public.account_cloud_addon_seats(b))) then raise exception 'Paketgrenze erreicht'; end if;
  end if;
  if p_action<>'buy' then
    select * into strict source from public.marketplace_cloud_ips where id=(p_args->>'source')::bigint for update;
    if source.slot_owner_id is distinct from customer or source.retired_after_ban_at is not null or source.admin_retired_at is not null
      or (p_action<>'retire' and source.enabled=(p_action='enable')) or source.expires_at<=now() or source.verified_at is null
      or source.country_code<>'DE' or not source.is_dedicated_isp or source.order_reference !~ '^[1-9][0-9]{0,15}$'
      or exists(select from public.marketplace_cloud_ips where order_reference=source.order_reference and id<>source.id)
      or exists(select from public.marketplace_proxy_changes where state in ('submitting','ordered','moving')
        and (source_id=source.id or target_id=source.id or order_id=source.order_reference))
      or exists(select from public.marketplace_cloud_ip_purchases where provider_order_id=source.order_reference and state='ordered')
      or exists(select from public.marketplace_cloud_setups where move_target_id=source.id or (cloud_ip_id=source.id and move_target_id is not null))
      then raise exception 'IP nicht verfügbar'; end if;
    if p_action='move' then
      select * into strict target from public.marketplace_cloud_ips where id=(p_args->>'target')::bigint for update;
      if customer is null or target.slot_owner_id is distinct from customer or target.id=source.id or not target.enabled
        or target.retired_after_ban_at is not null or target.admin_retired_at is not null or target.expires_at<=now()
        or target.country_code<>'DE' or not target.is_dedicated_isp or target.verified_at is null
        or public.marketplace_cloud_ip_load(target.id,customer)>=public.marketplace_cloud_ip_capacity(customer)
        or exists(select from public.marketplace_proxy_changes where state in ('submitting','ordered','moving')
          and (target_id=target.id or order_id=target.order_reference))
        or exists(select from public.marketplace_cloud_ip_purchases where provider_order_id=target.order_reference and state='ordered')
        then raise exception 'Kein freier Platz'; end if;
      update public.marketplace_cloud_setups s set move_target_id=target.id,updated_at=clock_timestamp()
        where s.public_id=(p_args->>'setup')::uuid and s.requested_by=customer and s.cloud_ip_id=source.id
          and public.marketplace_proxy_movable(s) returning array[s.public_id] into strict selected;
    else
      select coalesce(array_agg(s.public_id order by s.public_id),'{}') into selected from public.marketplace_cloud_setups s
        where s.cloud_ip_id=source.id and s.state<>'cancelled';
      if p_action='replace' then
        if cardinality(selected)>public.marketplace_cloud_ip_capacity(customer)
          or to_jsonb(selected) is distinct from p_args->'setups'
          or exists(select from public.marketplace_cloud_setups s where s.public_id=any(selected)
            and (s.requested_by<>customer or not public.marketplace_proxy_movable(s))) then raise exception 'Konto nicht verfügbar'; end if;
      else
        if cardinality(selected)>0 then raise exception 'IP noch belegt'; end if;
        update public.marketplace_cloud_ips set enabled=p_action='enable',admin_retired_at=case when p_action='retire' then now() end
          where id=source.id;
      end if;
    end if;
  end if;
  insert into public.marketplace_proxy_changes(request_id,actor_id,owner_id,action,source_id,target_id,setups,capacity,price_cents,state)
    values(request,p_actor,customer,p_action,source.id,target.id,selected,public.marketplace_cloud_ip_capacity(customer),price,
      case when pending then 'submitting' when p_action='move' then 'moving' else 'done' end);
  return '{}'::jsonb;
end;
$$;
revoke all on function public.marketplace_proxy_admin(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.marketplace_proxy_admin(uuid,text,jsonb) to service_role;


create or replace function public.marketplace_cloud_ip_load(p_ip_id bigint,p_owner uuid)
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

create or replace function public.marketplace_cloud_move(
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
      where s.state='completed' and s.provider_profile_id is not null and not s.admin_pinned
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
  can_finish:=moving.state='completed' and destination.slot_owner_id is not distinct from moving.requested_by and destination.enabled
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

create or replace function public.marketplace_cloud_ip_purchase(p_action text,p_workspace_id uuid,p_request_id uuid,p_connection_id uuid,p_display_name text,p_user_id uuid,p_attempt_id uuid,p_price_cents bigint,p_order_id text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_purchase public.marketplace_cloud_ip_purchases;
begin
  -- Derselbe globale Lock wie bei Einrichtung und Reservierung.
  perform pg_advisory_xact_lock(91731,1);
  -- Eine bereits abgesendete Zahlung auch bei inzwischen abgelaufenem Abo verbuchen.
  if p_action not in ('ordered','failed') and (not public.marketplace_sync_authorization_valid(p_workspace_id,p_user_id)
      or not public.marketplace_local_extension_user_valid(p_user_id)) then
    raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_request_id is null or (p_connection_id is null and (p_display_name is null or char_length(btrim(p_display_name)) not between 1 and 120 or p_display_name ~ '[[:cntrl:]]'))
    or (p_connection_id is not null and p_display_name is not null) then raise exception 'Ungültige Kontoeinrichtung' using errcode='22023'; end if;
  if p_action not in ('ordered','failed') and p_connection_id is not null and not exists(select 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' and status not in ('paused','blocked') and not account_banned) then
    raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_action='reconcile' then
    -- Verlassene Einrichtungen erst nach Schonfrist und verifiziertem Bestandsimport freigeben.
    -- Ohne bekannte Bestellkennung bleibt die Zahlung ungeklärt und dauerhaft gesperrt.
    -- Auch nach einem abgebrochenen Kauf bleibt die importierte IP beim Besteller.
    update public.marketplace_cloud_ips ip set slot_owner_id=p.requested_by
      from public.marketplace_cloud_ip_purchases p
      where p.state='ordered' and p.provider_order_id=ip.order_reference and ip.slot_owner_id is null;
    update public.marketplace_cloud_ip_purchases purchase set state='completed',updated_at=clock_timestamp()
      where purchase.state='ordered' and purchase.created_at<clock_timestamp()-interval '2 minutes'
      and exists(select 1 from public.marketplace_cloud_ips ip where ip.order_reference=purchase.provider_order_id
        and ip.enabled and ip.retired_after_ban_at is null and ip.country_code='DE' and ip.is_dedicated_isp and ip.verified_at is not null and ip.expires_at>clock_timestamp());
    return jsonb_build_object('status','completed');
  end if;
  select * into v_purchase from public.marketplace_cloud_ip_purchases where workspace_id=p_workspace_id and requested_by=p_user_id and request_id=p_request_id for update;
  if found and (v_purchase.connection_id is distinct from p_connection_id or v_purchase.display_name is distinct from case when p_connection_id is null then btrim(p_display_name) end) then
    raise exception 'Einrichtungskennung bereits verwendet' using errcode='23505'; end if;
  if p_action='complete' then
    if v_purchase.id is null then return jsonb_build_object('status','completed'); end if;
    if v_purchase.state='completed' then return jsonb_build_object('status','completed'); end if;
    if v_purchase.state<>'ordered' or not exists(select 1 from public.marketplace_cloud_setups where workspace_id=p_workspace_id and requested_by=p_user_id and request_id=p_request_id and state<>'cancelled') then
      raise exception 'Bestellung noch nicht zugeordnet' using errcode='55000'; end if;
    update public.marketplace_cloud_ip_purchases set state='completed',updated_at=clock_timestamp() where id=v_purchase.id;
    return jsonb_build_object('status','completed');
  elsif p_action in ('ordered','failed') then
    if v_purchase.id is null or v_purchase.attempt_id is distinct from p_attempt_id or v_purchase.state<>'submitting' then
      raise exception 'Bestellversuch wurde geändert' using errcode='42501'; end if;
    if p_action='ordered' and (p_order_id is null or p_order_id !~ '^[1-9][0-9]{0,15}$') then raise exception 'Ungültige Anbieterbestellung' using errcode='22023'; end if;
    update public.marketplace_cloud_ip_purchases set state=case when p_action='ordered' then 'ordered' else 'failed' end,
      provider_order_id=case when p_action='ordered' then p_order_id end,updated_at=clock_timestamp() where id=v_purchase.id returning * into v_purchase;
  elsif p_action is null or p_action not in ('inspect','claim') then raise exception 'Ungültiger Bestellschritt' using errcode='22023'; end if;
  if v_purchase.id is not null then
    return case v_purchase.state when 'ordered' then jsonb_build_object('status','ordered','orderId',v_purchase.provider_order_id)
      when 'completed' then jsonb_build_object('status','available') when 'failed' then jsonb_build_object('status','purchase_failed')
      else jsonb_build_object('status','purchase_pending') end;
  end if;
  -- Zwischen Bestandsprüfung und Kauf kann ein paralleler Aufruf das Konto bereits einrichten.
  if exists(select 1 from public.marketplace_cloud_setups c where c.workspace_id=p_workspace_id
      and ((c.requested_by=p_user_id and c.request_id=p_request_id) or (c.connection_id=p_connection_id and c.state<>'cancelled'))) then
    return jsonb_build_object('status','available');
  end if;
  if p_connection_id is null and (select count(*) from public.marketplace_connections c
      where c.workspace_id=p_workspace_id and c.marketplace='vinted')>=10 then
    return jsonb_build_object('status','limit_reached');
  end if;
  if public.marketplace_cloud_actor_limit_reached(p_workspace_id,p_user_id) then return jsonb_build_object('status','limit_reached'); end if;
  if exists(select 1 from public.marketplace_cloud_ip_purchases where state in ('submitting','ordered')) then return jsonb_build_object('status','purchase_pending'); end if;
  if exists(select from public.marketplace_proxy_changes where owner_id=p_user_id and state in ('submitting','ordered')) then
    return jsonb_build_object('status','purchase_pending'); end if;
  if exists(select 1 from public.marketplace_cloud_ips ip where (ip.slot_owner_id is null or ip.slot_owner_id=p_user_id)
    and ip.enabled and ip.retired_after_ban_at is null and ip.country_code='DE' and ip.is_dedicated_isp and ip.verified_at is not null and ip.expires_at>clock_timestamp()
    and public.marketplace_cloud_ip_load(ip.id,p_user_id)<public.marketplace_cloud_ip_capacity(p_user_id)) then return jsonb_build_object('status','available'); end if;
  -- Auch gesperrte und deaktivierte IPs kosten bis zum Mietende Geld.
  -- Auf dem bestehenden Kauf-Lock prüfen, bevor eine neue Zahlung erlaubt wird.
  if exists(
    select 1 from public.cloud_beta_subscriptions b
    where ((b.account_id=p_user_id and public.account_beta_has_access(b)
            and public.account_beta_owns_workspace(p_user_id,p_workspace_id))
      or (b.account_id is null and b.workspace_id=p_workspace_id and public.cloud_beta_is_paid(p_workspace_id)))
      and (select count(*) from public.marketplace_cloud_ips ip
           where ip.slot_owner_id=p_user_id and ip.expires_at>clock_timestamp()) >=
          (select legacy.count + (greatest(0,b.seats+public.account_cloud_addon_seats(b)-legacy.count)
              +public.marketplace_cloud_ip_capacity(p_user_id)-1)/public.marketplace_cloud_ip_capacity(p_user_id)
             from (select count(*) from public.marketplace_cloud_setups s
               where s.cloud_subscription_id=b.id and s.cloud_ip_slot is null and s.state<>'cancelled') legacy)
  ) then return jsonb_build_object('status','limit_reached'); end if;
  if p_action='inspect' then return jsonb_build_object('status','missing'); end if;
  if p_attempt_id is null or p_price_cents is null or p_price_cents<0 then raise exception 'Ungültige Kaufabsicht' using errcode='22023'; end if;
  insert into public.marketplace_cloud_ip_purchases(workspace_id,requested_by,request_id,connection_id,display_name,attempt_id,price_cents)
    values(p_workspace_id,p_user_id,p_request_id,p_connection_id,case when p_connection_id is null then btrim(p_display_name) end,p_attempt_id,p_price_cents);
  return jsonb_build_object('status','submit');
end;
$$;
