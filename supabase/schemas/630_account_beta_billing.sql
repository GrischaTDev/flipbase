-- Kontoweite Beta-Abos teilen Plätze und bezahlte KI-Kontingente über die eigenen Bereiche.
alter table public.cloud_beta_subscriptions alter column workspace_id drop not null;
alter table public.cloud_beta_subscriptions add column account_id uuid references auth.users(id) on delete restrict unique;
alter table public.cloud_beta_subscriptions add constraint cloud_beta_single_owner check (num_nonnulls(workspace_id, account_id)=1);
alter table public.cloud_beta_subscriptions add column seats integer not null default 1 check (seats>=1);
alter table public.cloud_beta_subscriptions add column paid_from timestamptz;
alter table public.listing_ai_usage add column plan_period_start timestamptz;
alter table public.listing_ai_usage add column plan_credits integer not null default 0 check (plan_credits>=0);
create index listing_ai_usage_plan_period on public.listing_ai_usage(user_id,plan_period_start) where plan_period_start is not null;
comment on table public.cloud_beta_subscriptions is 'Private Stripe-Zuordnung für kontoweite Abonnements und bestehende Arbeitsplatz-Piloten.';

create function public.account_beta_has_access(p_booking public.cloud_beta_subscriptions)
returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce(p_booking.account_id is not null and p_booking.subscription_status in ('active','past_due')
   and p_booking.paid_from<=now() and p_booking.paid_until>now()
   and (p_booking.cancels_at is null or p_booking.cancels_at>now()),false);
$$;

create function public.account_beta_owns_workspace(p_actor uuid,p_workspace uuid)
returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.workspace_members m where m.workspace_id=p_workspace and m.user_id=p_actor and m.role='owner');
$$;

create function public.account_beta_used(p_booking bigint)
returns integer language sql stable security invoker set search_path='' as $$
 select count(*)::integer from public.marketplace_cloud_setups c where c.cloud_subscription_id=p_booking and c.state<>'cancelled';
$$;

-- Freier Anbieterbestand wird erst bei der Einrichtung eines Cloud-Kontos benötigt.
create function public.account_beta_free_inventory()
returns integer language sql stable security invoker set search_path='' as $$
 select count(*)::integer from public.marketplace_cloud_ips i where i.slot_owner_id is null and i.enabled and i.country_code='DE'
   and i.is_dedicated_isp and i.verified_at is not null and i.retired_after_ban_at is null and i.expires_at>now()
   and not exists(select 1 from public.marketplace_cloud_setups s where s.cloud_ip_id=i.id and s.state<>'cancelled')
   and not exists(select 1 from public.marketplace_cloud_ip_purchases p where p.provider_order_id=i.order_reference and p.state='ordered')
$$;

-- Der aktuelle bezahlte Tarif bleibt unabhängig von der Testlizenz verfügbar.
-- Nur das Angebot des Beta-Tarifs für andere Kunden erfordert eine Freigabe.
create or replace function public.account_beta_license(p_actor uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with owned as (
    select license.access_source,license.status,license.starts_at,license.ends_at,license.ended_at,
      booking.plan_key,public.account_beta_has_access(booking) as paid,
      coalesce(booking.first_paid_at,booking.paid_from) as first_payment
    from public.workspace_members member
    join public.workspaces workspace on workspace.id = member.workspace_id
    left join public.workspace_licenses license on license.workspace_id = workspace.id
    left join public.beta_applications application on application.id = license.beta_application_id
    left join public.cloud_beta_subscriptions booking on booking.account_id = member.user_id
    where member.user_id = p_actor and member.role = 'owner' and workspace.archived_at is null
      and coalesce(license.status,'active') not in ('pending','suspended') and application.revoked_at is null
  ), eligible as (
    select * from owned
    where (paid and plan_key = 'beta')
      or (access_source = 'beta' and ended_at is null and starts_at <= now()
        and ((status = 'active' and ends_at > now())
          or (paid and first_payment >= starts_at and first_payment < ends_at)))
  )
  select jsonb_build_object('access',count(*) > 0,'eligible',count(*) > 0,
    'endsAt',max(ends_at) filter(where first_payment is null)) from eligible;
$$;

-- Pro eigenem aktivem Bereich lassen sich zehn Vinted-Verbindungen verwenden.
-- Lokale Konten können auf Cloud umgestellt werden; schon fremd finanzierte IPs zählen separat.
create or replace function public.account_beta_checkout_capacity(p_actor uuid)
returns integer language sql stable security invoker set search_path = '' as $$
  with booking as (select id from public.cloud_beta_subscriptions where account_id = p_actor)
  select coalesce(sum(greatest(0,10-(select count(*) from public.marketplace_cloud_setups setup
    where setup.workspace_id = member.workspace_id and setup.state <> 'cancelled'
      and setup.cloud_subscription_id is distinct from (select id from booking)))),0)::integer
  from public.workspace_members member join public.workspaces workspace on workspace.id = member.workspace_id
  left join public.workspace_licenses license on license.workspace_id = workspace.id
  left join public.beta_applications application on application.id = license.beta_application_id
  where member.user_id = p_actor and member.role = 'owner' and workspace.archived_at is null
    and coalesce(license.status,'active') not in ('pending','suspended') and application.revoked_at is null;
$$;
revoke all on function public.account_beta_checkout_capacity(uuid) from public,anon,authenticated;
grant execute on function public.account_beta_checkout_capacity(uuid) to service_role;

-- Noch laufende ältere Checkout-Aufrufe benutzen denselben kontoweiten Anspruch.
create or replace function public.account_beta_checkout_claim(p_actor uuid,p_seats integer)
returns public.cloud_beta_subscriptions language plpgsql volatile security invoker set search_path = '' as $$
begin
  if p_seats is null or p_seats < 1 or not public.account_subscription_checkout_eligible(p_actor,'beta') then
    raise exception 'Kein buchbarer Beta-Zugang' using errcode = '42501';
  end if;
  return public.account_subscription_checkout_claim(p_actor,'beta',p_seats-1);
end;
$$;

create or replace function public.account_beta_status(p_actor uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('eligible',public.account_subscription_checkout_eligible(p_actor,'standard'),
    'betaEligible',public.account_subscription_checkout_eligible(p_actor,'beta'),
    'betaEndsAt',public.account_beta_license(p_actor)->'endsAt',
    'capacity',public.account_beta_checkout_capacity(p_actor),'paid',coalesce(public.account_beta_has_access(booking),false),
    'seats',coalesce(booking.seats,0)+extras.seats,'cloudAccountBookings',extras.bookings,'used',public.account_beta_used(booking.id),
    'status',booking.subscription_status,'paidFrom',booking.paid_from,'paidUntil',booking.paid_until,
    'cancelsAt',booking.cancels_at,'hasCustomer',booking.customer_id is not null,
    'planKey',booking.plan_key,'includedSeats',coalesce((public.account_subscription_plan(booking.plan_key)->>'includedSeats')::integer,0),
    'addonSeats',coalesce(booking.addon_seats,greatest(0,booking.seats-1),0)+extras.seats,
    'includedUsed',counts.included_used,'addonUsed',counts.addon_used,
    'scheduledPlanKey',booking.scheduled_plan_key,
    'capacityBlocked',coalesce(counts.included_used > (public.account_subscription_plan(booking.plan_key)->>'includedSeats')::integer
      or counts.addon_used > coalesce(booking.addon_seats,greatest(0,booking.seats-1))+extras.seats,false),
    'pendingChangeKind',pending.kind,'pendingChangeId',pending.id,'pendingChangeStatus',pending.status)
  from (values(1)) x(n) left join public.cloud_beta_subscriptions booking on booking.account_id = p_actor
  cross join lateral public.account_subscription_slot_counts(booking.id) counts
  cross join lateral (select coalesce(sum(a.quantity),0)::integer as seats,
    coalesce(jsonb_agg(jsonb_build_object('quantity',a.quantity,'paidUntil',nullif(a.paid_until,'infinity'),'cancelsAt',a.cancels_at,'gift',exists(select 1 from public.customer_extras g where g.request_id=a.change_id))
      order by a.paid_until,a.change_id),'[]'::jsonb) as bookings from public.account_cloud_addons(booking) a) extras
  left join lateral (select c.id,c.status,c.details->>'kind' as kind from public.account_subscription_changes c where c.booking_id = booking.id
    and c.status in ('processing','pending_payment','scheduled') order by c.created_at desc limit 1) pending on true;
$$;

-- Der vorhandene Insert-Trigger bleibt an dieselbe Funktion gebunden.
-- create trigger cloud_beta_bind_setup before insert on public.marketplace_cloud_setups
-- for each row execute function public.cloud_beta_bind_setup();
create or replace function public.marketplace_cloud_actor_limit_reached(p_workspace_id uuid,p_actor uuid)
returns boolean language plpgsql stable security invoker set search_path = '' as $$
declare booking public.cloud_beta_subscriptions; counts record; included_limit integer; addon_limit integer;
begin
  select * into booking from public.cloud_beta_subscriptions s where s.account_id = p_actor
    and public.account_beta_has_access(s) and public.account_beta_owns_workspace(p_actor,p_workspace_id);
  if found then
    select * into counts from public.account_subscription_slot_counts(booking.id);
    included_limit := public.account_subscription_new_included_limit(booking);
    addon_limit := coalesce(booking.addon_seats,greatest(0,booking.seats-1))+public.account_cloud_addon_seats(booking);
    if counts.included_used < included_limit and counts.addon_used <= addon_limit then return false; end if;
    if counts.included_used <= included_limit and counts.addon_used < addon_limit then return false; end if;
    if included_limit < (public.account_subscription_plan(booking.plan_key)->>'includedSeats')::integer
      and not exists(select 1 from public.platform_operators where user_id = p_actor) then
      raise exception 'Der geplante Paketwechsel erlaubt keine weiteren Cloud-Konten. Hebe den Wechsel zuerst auf.' using errcode = 'P5101';
    end if;
    if not exists(select 1 from public.platform_operators where user_id = p_actor) then return true; end if;
  end if;
  select * into booking from public.cloud_beta_subscriptions s where s.workspace_id = p_workspace_id and public.cloud_beta_is_paid(p_workspace_id);
  if found then return public.account_beta_used(booking.id) >= 1; end if;
  return (select count(*) from public.marketplace_cloud_setups where workspace_id = p_workspace_id and state <> 'cancelled')
    >= coalesce((select ip_limit from public.marketplace_cloud_ip_allowances where workspace_id = p_workspace_id),2147483647);
end;
$$;

revoke all on function public.marketplace_cloud_actor_limit_reached(uuid,uuid) from public,anon,authenticated;
grant execute on function public.marketplace_cloud_actor_limit_reached(uuid,uuid) to service_role;

create or replace function public.account_beta_credit_balance(p_actor uuid,p_workspace uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with plan as (
    select booking.paid_from,booking.paid_until,booking.plan_key,
      coalesce(booking.period_credit_granted,(public.account_subscription_plan(booking.plan_key)->>'credits')::integer) as credits
    from public.cloud_beta_subscriptions booking where booking.account_id = p_actor and public.account_beta_has_access(booking)
      and (p_workspace is null or public.account_beta_owns_workspace(p_actor,p_workspace))
  )
  select jsonb_build_object('credits',coalesce((select credits from plan),0),
    'planUsed',coalesce(sum(least(usage.credits,usage.plan_credits)) filter(where usage.plan_period_start = (select paid_from from plan)),0),
    'personalUsed',coalesce(sum(greatest(0,usage.credits-usage.plan_credits-usage.purchased_credits))
      filter(where usage.created_at >= date_trunc('month',now(),'UTC')),0),
    'periodStart',(select paid_from from plan),'periodEnd',(select paid_until from plan),'planKey',(select plan_key from plan),
    'personalCreditsAllowed',not exists(select 1 from public.cloud_beta_subscriptions booking
      where booking.account_id = p_actor and (booking.first_paid_at is not null or booking.paid_from is not null)))
  from public.listing_ai_usage usage where usage.user_id = p_actor
    and (usage.created_at >= date_trunc('month',now(),'UTC') or usage.plan_period_start = (select paid_from from plan));
$$;
revoke all on function public.account_beta_has_access(public.cloud_beta_subscriptions) from public,anon,authenticated;
grant execute on function public.account_beta_has_access(public.cloud_beta_subscriptions) to service_role;
revoke all on function public.account_beta_owns_workspace(uuid,uuid) from public,anon,authenticated;
grant execute on function public.account_beta_owns_workspace(uuid,uuid) to service_role;
revoke all on function public.account_beta_used(bigint) from public,anon,authenticated;
grant execute on function public.account_beta_used(bigint) to service_role;
revoke all on function public.account_beta_free_inventory() from public,anon,authenticated;
grant execute on function public.account_beta_free_inventory() to service_role;
revoke all on function public.account_beta_license(uuid) from public,anon,authenticated;
grant execute on function public.account_beta_license(uuid) to service_role;
revoke all on function public.account_beta_checkout_claim(uuid,integer) from public,anon,authenticated;
grant execute on function public.account_beta_checkout_claim(uuid,integer) to service_role;
revoke all on function public.account_beta_status(uuid) from public,anon,authenticated;
grant execute on function public.account_beta_status(uuid) to service_role;
revoke all on function public.account_beta_credit_balance(uuid,uuid) from public,anon,authenticated;
grant execute on function public.account_beta_credit_balance(uuid,uuid) to service_role;
