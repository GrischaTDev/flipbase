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
revoke all on sequence public.cloud_beta_subscriptions_id_seq from public, anon, authenticated, service_role;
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

create or replace function public.cloud_beta_bind_setup()
returns trigger language plpgsql volatile security definer set search_path = '' as $$
declare booking public.cloud_beta_subscriptions; counts record; included_limit integer; addon_limit integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(91731,1);
  new.addon_change_id := null;
  select * into booking from public.cloud_beta_subscriptions s where s.account_id = new.requested_by
    and public.account_beta_has_access(s) and public.account_beta_owns_workspace(s.account_id,new.workspace_id) for update;
  if found then
    booking := public.account_subscription_prepare(booking.id);
    select * into counts from public.account_subscription_slot_counts(booking.id);
    included_limit := public.account_subscription_new_included_limit(booking);
    addon_limit := coalesce(booking.addon_seats,greatest(0,booking.seats-1))+public.account_cloud_addon_seats(booking);
    if counts.included_used < included_limit and counts.addon_used <= addon_limit then
      new.cloud_subscription_id := booking.id; new.subscription_slot_type := 'included'; return new;
    elsif counts.included_used <= included_limit and counts.addon_used < addon_limit then
      if (select count(*) from public.marketplace_cloud_setups c where c.cloud_subscription_id = booking.id
          and c.subscription_slot_type = 'addon' and c.addon_change_id is null and c.state <> 'cancelled') >= booking.addon_seats then
        select a.change_id into strict new.addon_change_id from public.account_cloud_addons(booking) a
          where a.quantity > (select count(*) from public.marketplace_cloud_setups c
            where c.addon_change_id = a.change_id and c.state <> 'cancelled')
          order by a.paid_until,a.change_id limit 1;
      end if;
      new.cloud_subscription_id := booking.id; new.subscription_slot_type := 'addon'; return new;
    elsif included_limit < (public.account_subscription_plan(booking.plan_key)->>'includedSeats')::integer
      and not exists(select 1 from public.platform_operators where user_id = new.requested_by) then
      raise exception 'Der geplante Paketwechsel erlaubt keine weiteren Cloud-Konten. Hebe den Wechsel zuerst auf.' using errcode = 'P5101';
    end if;
  end if;
  if not exists(select 1 from public.platform_operators where user_id = new.requested_by) then
    select s.id into new.cloud_subscription_id from public.cloud_beta_subscriptions s
      where s.workspace_id = new.workspace_id and public.cloud_beta_is_paid(s.workspace_id) for update;
    if new.cloud_subscription_id is null or public.account_beta_used(new.cloud_subscription_id) >= 1 then
      raise exception 'Kein freier Cloud-Platz' using errcode = '42501';
    end if;
    new.subscription_slot_type := 'included';
  elsif public.account_beta_free_inventory() < 1
    and not exists(select 1 from public.marketplace_cloud_ips ip where ip.id=new.cloud_ip_id and ip.slot_owner_id=new.requested_by)
    and not exists(
    select 1 from public.marketplace_cloud_ip_purchases purchase join public.marketplace_cloud_ips ip on ip.order_reference = purchase.provider_order_id
    where ip.id = new.cloud_ip_id and purchase.state = 'ordered' and purchase.workspace_id = new.workspace_id
      and purchase.requested_by = new.requested_by and purchase.request_id = new.request_id
  ) then raise exception 'Keine freie Proxy-IP' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.cloud_beta_bind_setup() from public, anon, authenticated;
create trigger cloud_beta_bind_setup before insert on public.marketplace_cloud_setups for each row execute function public.cloud_beta_bind_setup();

create or replace function public.cloud_beta_release_expired()
returns void language plpgsql volatile security invoker set search_path = '' as $$
declare setup public.marketplace_cloud_setups;
begin
  perform pg_catalog.pg_advisory_xact_lock(91731,1);
  for setup in select c.* from public.marketplace_cloud_setups c
    where c.cloud_subscription_id is not null and c.state not in ('cancelled','cleanup_pending')
      and (exists(select 1 from public.account_subscription_changes a
        join public.cloud_beta_subscriptions parent on parent.id = a.booking_id
        where a.id = c.addon_change_id and (
          a.details->>'subscriptionId' is distinct from parent.subscription_id
          or a.addon_status in ('canceled','unpaid','incomplete_expired')
          or (a.addon_status='gift' and a.addon_paid_until<=now())
          or (a.addon_paid_until <= now() and a.addon_reconciled_at >= a.addon_paid_until
            and a.addon_status in ('past_due','paused'))))
      or exists(select 1 from public.cloud_beta_subscriptions s where s.id = c.cloud_subscription_id
        and (case when s.account_id is null then not public.cloud_beta_is_paid(c.workspace_id)
          else not public.account_beta_has_access(s) or not public.account_beta_owns_workspace(s.account_id,c.workspace_id)
            or not public.workspace_access_is_valid(c.workspace_id) end)
        and (s.subscription_status in ('canceled','unpaid','incomplete_expired')
          -- Ein noch nicht abgeglichener Monatswechsel darf keine IP freigeben.
          or s.reconciled_at >= least(s.paid_until,s.cancels_at)
          or exists(select 1 from public.workspace_licenses blocked
            left join public.beta_applications application on application.id = blocked.beta_application_id
            where blocked.workspace_id = c.workspace_id
              and (blocked.status in ('pending','suspended') or application.revoked_at is not null))
          or (s.account_id is not null and not public.account_beta_owns_workspace(s.account_id,c.workspace_id))))
    ) for update of c skip locked
  loop
    -- Erst beim Ende der Nachbuchung einen tatsächlich freien Tarifplatz verwenden.
    -- Die Zuordnung zum bezahlten Zusatz bleibt bis dahin unverändert.
    if setup.addon_change_id is not null and exists (
      select from public.cloud_beta_subscriptions parent
        join public.account_subscription_changes a on a.booking_id=parent.id and a.id=setup.addon_change_id
        where parent.id=setup.cloud_subscription_id and parent.account_id=setup.requested_by
          and a.details->>'subscriptionId'=parent.subscription_id
          and public.account_beta_has_access(parent)
          and public.account_beta_owns_workspace(parent.account_id,setup.workspace_id)
          and public.workspace_access_is_valid(setup.workspace_id)
          and (select included_used from public.account_subscription_slot_counts(parent.id))
              < public.account_subscription_new_included_limit(parent)
    ) then
      update public.marketplace_cloud_setups set subscription_slot_type='included',
        addon_change_id=null,updated_at=clock_timestamp() where id=setup.id;
      continue;
    end if;
    update public.marketplace_browser_sessions set state = 'stopping',stop_reason = 'requested'
      where workspace_id = setup.workspace_id and connection_id = setup.connection_id and state = 'active';
    update public.marketplace_cloud_setups set state = 'cleanup_pending',updated_at = clock_timestamp() where id = setup.id;
  end loop;
end;
$$;
revoke all on function public.cloud_beta_release_expired() from public, anon, authenticated;
grant execute on function public.cloud_beta_release_expired() to service_role;
