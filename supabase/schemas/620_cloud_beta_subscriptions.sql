-- Stripe-Abrechnung und bezahlter Cloud-Zugang je Arbeitsplatz.
create table public.cloud_beta_subscriptions (
  id bigint generated always as identity primary key,
  workspace_id uuid not null unique references public.workspaces(id) on delete restrict,
  checkout_attempt uuid not null default gen_random_uuid(),
  attempt_started_at timestamptz not null default now(),
  checkout_session_id text unique,
  customer_id text unique,
  subscription_id text unique,
  paid_until timestamptz,
  subscription_status text not null default 'available',
  cancels_at timestamptz,
  revision bigint not null default 0,
  reconciled_at timestamptz
);
comment on table public.cloud_beta_subscriptions is 'Private Zuordnung eines Stripe-Abos zum gebuchten Flipbase-Arbeitsplatz.';
alter table public.cloud_beta_subscriptions enable row level security;
revoke all on public.cloud_beta_subscriptions from public, anon, authenticated, service_role;
grant select, insert, update on public.cloud_beta_subscriptions to service_role;
grant usage, select on sequence public.cloud_beta_subscriptions_id_seq to service_role;
create policy "Server reads cloud subscriptions" on public.cloud_beta_subscriptions for select to service_role using (true);
create policy "Server creates cloud subscriptions" on public.cloud_beta_subscriptions for insert to service_role with check (true);
create policy "Server updates cloud subscriptions" on public.cloud_beta_subscriptions for update to service_role using (true) with check (true);

create function public.cloud_beta_is_paid(p_workspace_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.cloud_beta_subscriptions s
    where s.workspace_id=p_workspace_id and s.paid_until>now()
      and s.subscription_status in ('active','past_due')
      and (s.cancels_at is null or s.cancels_at>now())
      and public.workspace_access_is_valid(p_workspace_id));
$$;
revoke all on function public.cloud_beta_is_paid(uuid) from public, anon, authenticated;
grant execute on function public.cloud_beta_is_paid(uuid) to service_role;

create or replace function public.marketplace_can_manage_cloud(p_workspace_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.marketplace_can_manage(p_workspace_id)
    and (public.is_platform_operator() or public.cloud_beta_is_paid(p_workspace_id));
$$;
revoke all on function public.marketplace_can_manage_cloud(uuid) from public, anon;
grant execute on function public.marketplace_can_manage_cloud(uuid) to authenticated, service_role;

create or replace function public.marketplace_sync_authorization_valid(p_workspace_id uuid,p_user_id uuid)
returns boolean language plpgsql volatile security invoker set search_path = '' as $$
begin
  if not public.workspace_access_is_valid(p_workspace_id) then return false; end if;
  perform 1 from public.platform_operators where user_id=p_user_id for share;
  if not found then
    perform 1 from public.cloud_beta_subscriptions where workspace_id=p_workspace_id
      and public.cloud_beta_is_paid(p_workspace_id) for share;
    if not found then return false; end if;
  end if;
  perform 1 from public.workspace_members where workspace_id=p_workspace_id and user_id=p_user_id and role in ('owner','admin') for share;
  if not found then return false; end if;
  perform 1 from public.workspaces where id=p_workspace_id and archived_at is null for share;
  return found;
end;
$$;
revoke all on function public.marketplace_sync_authorization_valid(uuid,uuid) from public, anon, authenticated;
grant execute on function public.marketplace_sync_authorization_valid(uuid,uuid) to service_role;

-- Bestehende Pilotgrenzen gelten weiterhin, ein bezahlter Platz zÃ¤hlt auch Reservierungen.
create or replace function public.marketplace_cloud_ip_limit_reached(p_workspace_id uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select (select count(*) from public.marketplace_cloud_setups setup
    where setup.workspace_id=p_workspace_id and setup.state<>'cancelled')
    >= coalesce(least((select ip_limit from public.marketplace_cloud_ip_allowances where workspace_id=p_workspace_id),
      case when public.cloud_beta_is_paid(p_workspace_id) then 1 end),2147483647);
$$;

create function public.cloud_beta_workspace(p_workspace_id uuid,p_actor uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('owner',m.role='owner','name',w.name,
    'betaEndsAt',l.ends_at,'eligible',coalesce(l.access_source='beta' and l.status='active'
      and l.ended_at is null and w.archived_at is null and public.workspace_access_is_valid(w.id)
      and (l.ends_at is null or l.ends_at>=now()+interval '1 month'+interval '1 hour'),false),
    'capacity',exists(select 1 from public.marketplace_cloud_ips ip where ip.enabled and ip.is_dedicated_isp
      and ip.country_code='DE' and ip.verified_at is not null and ip.retired_after_ban_at is null and ip.expires_at>now()
      and not exists(select 1 from public.marketplace_cloud_setups setup where setup.cloud_ip_id=ip.id and setup.state<>'cancelled')),
    'betaActive',w.archived_at is null and public.workspace_access_is_valid(w.id),
    'paid',public.cloud_beta_is_paid(w.id),'paidUntil',s.paid_until,'status',s.subscription_status,
    'cancelsAt',s.cancels_at,'hasCustomer',s.customer_id is not null,
    'used',(select count(*) from public.marketplace_cloud_setups c where c.workspace_id=w.id and c.state<>'cancelled'))
  from public.workspace_members m join public.workspaces w on w.id=m.workspace_id
  left join public.workspace_licenses l on l.workspace_id=w.id
  left join public.cloud_beta_subscriptions s on s.workspace_id=w.id
  where m.workspace_id=p_workspace_id and m.user_id=p_actor;
$$;
revoke all on function public.cloud_beta_workspace(uuid,uuid) from public, anon, authenticated;
grant execute on function public.cloud_beta_workspace(uuid,uuid) to service_role;

create function public.cloud_beta_checkout_attempt(p_workspace_id uuid,p_actor uuid)
returns public.cloud_beta_subscriptions language plpgsql volatile security invoker set search_path = '' as $$
declare access jsonb; booking public.cloud_beta_subscriptions;
begin
  access:=public.cloud_beta_workspace(p_workspace_id,p_actor);
  if (access->>'owner')::boolean is not true or (access->>'eligible')::boolean is not true then
    raise insufficient_privilege; end if;
  insert into public.cloud_beta_subscriptions(workspace_id) values(p_workspace_id) on conflict(workspace_id) do nothing;
  select * into strict booking from public.cloud_beta_subscriptions where workspace_id=p_workspace_id for update;
  if booking.subscription_status not in ('available','canceled','incomplete_expired') then raise exception 'Abo bereits vorhanden'; end if;
  return booking;
end;
$$;
revoke all on function public.cloud_beta_checkout_attempt(uuid,uuid) from public, anon, authenticated;
grant execute on function public.cloud_beta_checkout_attempt(uuid,uuid) to service_role;

create table public.cloud_beta_webhook_receipts (
  id bigint generated always as identity primary key,
  event_id text not null unique,
  received_at timestamptz not null default now()
);
comment on table public.cloud_beta_webhook_receipts is 'Stripe-Ereigniskennungen nach erfolgreichem Abo-Abgleich ohne Zahlungsinhalte.';
alter table public.cloud_beta_webhook_receipts enable row level security;
revoke all on public.cloud_beta_webhook_receipts from public,anon,authenticated,service_role;
grant select,insert on public.cloud_beta_webhook_receipts to service_role;
revoke all on sequence public.cloud_beta_webhook_receipts_id_seq from public,anon,authenticated;
grant usage,select on sequence public.cloud_beta_webhook_receipts_id_seq to service_role;
create policy "Server reads processed billing events" on public.cloud_beta_webhook_receipts for select to service_role using(true);
create policy "Server records processed billing events" on public.cloud_beta_webhook_receipts for insert to service_role with check(true);

-- Die Zuordnung kennzeichnet ausschlieÃŸlich neu Ã¼ber ein bezahltes Abo belegte PlÃ¤tze.
alter table public.marketplace_cloud_setups add column cloud_subscription_id bigint references public.cloud_beta_subscriptions(id);
create index marketplace_cloud_setups_subscription on public.marketplace_cloud_setups(cloud_subscription_id) where cloud_subscription_id is not null;
create function public.cloud_beta_bind_setup()
returns trigger language plpgsql volatile security definer set search_path = '' as $$
begin
  if not exists(select 1 from public.platform_operators where user_id=new.requested_by) then
    select s.id into new.cloud_subscription_id from public.cloud_beta_subscriptions s where s.workspace_id=new.workspace_id and public.cloud_beta_is_paid(s.workspace_id) for update;
    if new.cloud_subscription_id is null or public.marketplace_cloud_ip_limit_reached(new.workspace_id) then
      raise exception 'Kein freier Cloud-Platz' using errcode='42501';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.cloud_beta_bind_setup() from public, anon, authenticated;
create trigger cloud_beta_bind_setup before insert on public.marketplace_cloud_setups for each row execute function public.cloud_beta_bind_setup();

create function public.cloud_beta_release_expired()
returns void language plpgsql volatile security invoker set search_path='' as $$
declare setup public.marketplace_cloud_setups;
begin
  perform pg_advisory_xact_lock(91731,1);
  for setup in select c.* from public.marketplace_cloud_setups c
    where c.cloud_subscription_id is not null and c.state not in ('cancelled','cleanup_pending')
      and not public.cloud_beta_is_paid(c.workspace_id)
      and exists(select 1 from public.cloud_beta_subscriptions s where s.id=c.cloud_subscription_id
        and (s.subscription_status in ('canceled','unpaid','incomplete_expired') or
          s.reconciled_at>=least(s.paid_until, s.cancels_at) or not public.workspace_access_is_valid(c.workspace_id)))
      for update of c skip locked
  loop
    update public.marketplace_browser_sessions set state='stopping',stop_reason='requested'
      where workspace_id=setup.workspace_id and connection_id=setup.connection_id and state='active';
    update public.marketplace_cloud_setups set state='cleanup_pending',updated_at=clock_timestamp() where id=setup.id;
  end loop;
end;
$$;
revoke all on function public.cloud_beta_release_expired() from public, anon, authenticated;
grant execute on function public.cloud_beta_release_expired() to service_role;
