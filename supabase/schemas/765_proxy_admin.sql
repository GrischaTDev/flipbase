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
    and p_setup.provider_profile_id ~ '^chromium_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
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
