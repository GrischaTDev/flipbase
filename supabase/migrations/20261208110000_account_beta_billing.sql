-- Kontoweite Beta-Buchungen und bezahlte Monatskontingente in cloud_beta_subscriptions und listing_ai_usage.
set local check_function_bodies = false;

create function public.account_beta_checkout_capacity (
  p_actor uuid
)
  returns integer
  language sql
  stable
  set search_path to ''
  as $function$
  with booking as (
    select id, seats, subscription_status from public.cloud_beta_subscriptions where account_id=p_actor
  ), usable as (
    select coalesce(sum(greatest(0, 10 - (
      select count(*) from public.marketplace_cloud_setups setup
      where setup.workspace_id=m.workspace_id and setup.state<>'cancelled'
        and (setup.cloud_subscription_id is null or setup.cloud_subscription_id is distinct from (select id from booking))
    ))),0) as seats
    from public.workspace_members m join public.workspaces w on w.id=m.workspace_id
    where m.user_id=p_actor and m.role='owner' and w.archived_at is null and public.workspace_access_is_valid(w.id)
  )
  select least(usable.seats, public.account_beta_free_inventory() + coalesce(
    (select seats from booking where subscription_status='checkout_pending'),0))::integer from usable;
$function$;

revoke all on function public.account_beta_checkout_capacity(uuid) from public, anon, authenticated;

grant all on function public.account_beta_checkout_capacity(uuid) to service_role;

create function public.account_beta_checkout_claim (
  p_actor uuid,
  p_seats integer
)
  returns public.cloud_beta_subscriptions
  language plpgsql
  set search_path to ''
  as $function$
 declare b public.cloud_beta_subscriptions;
 begin
   perform pg_advisory_xact_lock(91731,1);
   if p_seats is null or p_seats<1 or (public.account_beta_license(p_actor)->>'eligible')::boolean is not true then
     raise exception 'Kein buchbarer Beta-Zugang' using errcode='42501'; end if;
   select * into b from public.cloud_beta_subscriptions where account_id=p_actor for update;
   if b.subscription_status='checkout_pending' then return b; end if;
   if b.id is not null and b.subscription_status not in ('available','canceled','incomplete_expired') then raise exception 'Abo vorhanden'; end if;
   if b.id is not null and public.account_beta_used(b.id)>0 then raise exception 'Freigabe vorheriger Plätze ausstehend'; end if;
   if public.account_beta_checkout_capacity(p_actor)<p_seats then raise exception 'Nicht genügend freie Plätze' using errcode='P0002'; end if;
   insert into public.cloud_beta_subscriptions(account_id,seats,subscription_status) values(p_actor,p_seats,'checkout_pending')
   on conflict(account_id) do update set seats=excluded.seats,subscription_status=excluded.subscription_status,
     checkout_attempt=gen_random_uuid(),attempt_started_at=now(),checkout_session_id=null,subscription_id=null,
     paid_from=null,paid_until=null,cancels_at=null,reconciled_at=null,revision=public.cloud_beta_subscriptions.revision+1
   returning * into b;
   return b;
 end;
$function$;

revoke all on function public.account_beta_checkout_claim(uuid, integer) from public, anon, authenticated;

grant all on function public.account_beta_checkout_claim(uuid, integer) to service_role;

create function public.account_beta_credit_balance (
  p_actor     uuid,
  p_workspace uuid
)
  returns jsonb
  language sql
  stable
  set search_path to ''
  as $function$
 with plan as (select s.paid_from from public.cloud_beta_subscriptions s where s.account_id=p_actor and public.account_beta_has_access(s)
   and public.account_beta_owns_workspace(p_actor,p_workspace))
 select jsonb_build_object('credits',case when exists(select 1 from plan) then 100 else 0 end,
  'planUsed',coalesce(sum(least(u.credits,u.plan_credits)) filter(where u.plan_period_start=(select paid_from from plan)),0),
  'personalUsed',coalesce(sum(u.credits-least(u.credits,u.plan_credits)) filter(where u.created_at>=date_trunc('month',now(),'UTC')),0))
 from public.listing_ai_usage u where u.user_id=p_actor and (u.created_at>=date_trunc('month',now(),'UTC') or u.plan_period_start=(select paid_from from plan));
$function$;

revoke all on function public.account_beta_credit_balance(uuid, uuid) from public, anon, authenticated;

grant all on function public.account_beta_credit_balance(uuid, uuid) to service_role;

create function public.account_beta_free_inventory()
  returns integer
  language sql
  stable
  set search_path to ''
  as $function$
 select greatest(0,(select count(*) from public.marketplace_cloud_ips i where i.enabled and i.country_code='DE'
   and i.is_dedicated_isp and i.verified_at is not null and i.retired_after_ban_at is null and i.expires_at>now()
   and not exists(select 1 from public.marketplace_cloud_setups s where s.cloud_ip_id=i.id and s.state<>'cancelled')
   and not exists(select 1 from public.marketplace_cloud_ip_purchases p where p.provider_order_id=i.order_reference and p.state='ordered'))
   - coalesce((select sum(greatest(0,b.seats-public.account_beta_used(b.id))) from public.cloud_beta_subscriptions b
       where (b.workspace_id is not null and (public.cloud_beta_is_paid(b.workspace_id) or b.pilot_reserved_until>now() or (b.subscription_status='available' and b.checkout_session_id is not null and b.attempt_started_at+interval '1 hour'>now())))
       or (b.account_id is not null and (b.subscription_status in ('checkout_pending','incomplete') or (b.subscription_status in ('active','past_due') and b.paid_until is null) or public.account_beta_has_access(b)))),0))::integer;
$function$;

revoke all on function public.account_beta_free_inventory() from public, anon, authenticated;

grant all on function public.account_beta_free_inventory() to service_role;

create function public.account_beta_has_access (
  p_booking public.cloud_beta_subscriptions
)
  returns boolean
  language sql
  stable
  set search_path to ''
  as $function$
 select coalesce(p_booking.account_id is not null and p_booking.subscription_status in ('active','past_due')
   and p_booking.paid_from<=now() and p_booking.paid_until>now()
   and (p_booking.cancels_at is null or p_booking.cancels_at>now()),false);
$function$;

revoke all on function public.account_beta_has_access(public.cloud_beta_subscriptions) from public, anon, authenticated;

grant all on function public.account_beta_has_access(public.cloud_beta_subscriptions) to service_role;

create function public.account_beta_license (
  p_actor uuid
)
  returns jsonb
  language sql
  stable
  set search_path to ''
  as $function$
 with licenses as (select l.ends_at from public.workspace_members m join public.workspaces w on w.id=m.workspace_id
   join public.workspace_licenses l on l.workspace_id=w.id where m.user_id=p_actor and m.role='owner' and w.archived_at is null
   and l.access_source='beta' and l.status='active' and l.ended_at is null and public.workspace_access_is_valid(w.id))
 select jsonb_build_object('access',count(*)>0,'eligible',coalesce(bool_or(ends_at is null or ends_at>=now()+interval '1 month 1 hour'),false),
 'endsAt',case when count(ends_at)=count(*) then max(ends_at) end) from licenses;
$function$;

revoke all on function public.account_beta_license(uuid) from public, anon, authenticated;

grant all on function public.account_beta_license(uuid) to service_role;

create function public.account_beta_owns_workspace (
  p_actor     uuid,
  p_workspace uuid
)
  returns boolean
  language sql
  stable
  set search_path to ''
  as $function$
 select exists(select 1 from public.workspace_members m where m.workspace_id=p_workspace and m.user_id=p_actor and m.role='owner');
$function$;

revoke all on function public.account_beta_owns_workspace(uuid, uuid) from public, anon, authenticated;

grant all on function public.account_beta_owns_workspace(uuid, uuid) to service_role;

create function public.account_beta_status (
  p_actor uuid
)
  returns jsonb
  language sql
  stable
  set search_path to ''
  as $function$
 select jsonb_build_object('eligible',(public.account_beta_license(p_actor)->>'eligible')::boolean,
  'capacity',public.account_beta_checkout_capacity(p_actor),
  'paid',coalesce(public.account_beta_has_access(b),false),'seats',coalesce(b.seats,0),'used',public.account_beta_used(b.id),
  'status',b.subscription_status,'paidUntil',b.paid_until,'cancelsAt',b.cancels_at,'hasCustomer',b.customer_id is not null)
 from (values(1)) x(n) left join public.cloud_beta_subscriptions b on b.account_id=p_actor;
$function$;

revoke all on function public.account_beta_status(uuid) from public, anon, authenticated;

grant all on function public.account_beta_status(uuid) to service_role;

create function public.account_beta_used (
  p_booking bigint
)
  returns integer
  language sql
  stable
  set search_path to ''
  as $function$
 select count(*)::integer from public.marketplace_cloud_setups c where c.cloud_subscription_id=p_booking and c.state<>'cancelled';
$function$;

revoke all on function public.account_beta_used(bigint) from public, anon, authenticated;

grant all on function public.account_beta_used(bigint) to service_role;

create or replace function public.cloud_beta_bind_setup()
  returns trigger
  language plpgsql
  security definer
  set search_path to ''
  as $function$
 declare b public.cloud_beta_subscriptions;
 begin
   perform pg_advisory_xact_lock(91731,1);
   select * into b from public.cloud_beta_subscriptions s where s.account_id=new.requested_by and public.account_beta_has_access(s)
     and public.account_beta_owns_workspace(s.account_id,new.workspace_id) for update;
   if found and public.account_beta_used(b.id)<b.seats then new.cloud_subscription_id:=b.id; return new; end if;
   if not exists(select 1 from public.platform_operators o where o.user_id=new.requested_by) then
     select s.id into new.cloud_subscription_id from public.cloud_beta_subscriptions s where s.workspace_id=new.workspace_id and public.cloud_beta_is_paid(s.workspace_id) for update;
     if new.cloud_subscription_id is null or public.account_beta_used(new.cloud_subscription_id)>=1 then raise exception 'Kein freier Cloud-Platz' using errcode='42501'; end if;
   elsif public.account_beta_free_inventory()<1 and not exists(
     select 1 from public.marketplace_cloud_ip_purchases purchase join public.marketplace_cloud_ips ip on ip.order_reference=purchase.provider_order_id
     where ip.id=new.cloud_ip_id and purchase.state='ordered' and purchase.workspace_id=new.workspace_id
       and purchase.requested_by=new.requested_by and purchase.request_id=new.request_id
   ) then raise exception 'Keine freie Proxy-IP' using errcode='42501';
   end if;
   return new;
 end;
$function$;

create or replace function public.cloud_beta_checkout_attempt (
  p_workspace_id uuid,
  p_actor        uuid
)
  returns public.cloud_beta_subscriptions
  language plpgsql
  set search_path to ''
  as $function$
declare access jsonb; booking public.cloud_beta_subscriptions;
begin
  perform pg_advisory_xact_lock(91731,1);
  access:=public.cloud_beta_workspace(p_workspace_id,p_actor);
  if (access->>'owner')::boolean is not true or (access->>'eligible')::boolean is not true then
    raise insufficient_privilege; end if;
  insert into public.cloud_beta_subscriptions(workspace_id) values(p_workspace_id) on conflict(workspace_id) do nothing;
  select * into strict booking from public.cloud_beta_subscriptions where workspace_id=p_workspace_id for update;
  if booking.subscription_status not in ('available','canceled','incomplete_expired') then raise exception 'Abo bereits vorhanden'; end if;
  if (access->>'capacity')::boolean is not true then raise exception 'Keine freie Proxy-IP' using errcode='P0002'; end if;
  update public.cloud_beta_subscriptions set pilot_reserved_until=now()+interval '65 minutes' where id=booking.id returning * into booking;
  return booking;
end;
$function$;

create or replace function public.cloud_beta_release_expired()
  returns void
  language plpgsql
  set search_path to ''
  as $function$
declare setup public.marketplace_cloud_setups;
begin
  perform pg_advisory_xact_lock(91731,1);
  for setup in select c.* from public.marketplace_cloud_setups c
    where c.cloud_subscription_id is not null and c.state not in ('cancelled','cleanup_pending')
      and exists(select 1 from public.cloud_beta_subscriptions s where s.id=c.cloud_subscription_id and
        (case when s.account_id is null then not public.cloud_beta_is_paid(c.workspace_id)
          else not public.account_beta_has_access(s) or not public.account_beta_owns_workspace(s.account_id,c.workspace_id) or not public.workspace_access_is_valid(c.workspace_id) end)
        and (s.subscription_status in ('canceled','unpaid','incomplete_expired') or
          s.reconciled_at>=least(s.paid_until, s.cancels_at) or not public.workspace_access_is_valid(c.workspace_id) or (s.account_id is not null and not public.account_beta_owns_workspace(s.account_id,c.workspace_id))))
      for update of c skip locked
  loop
    update public.marketplace_browser_sessions set state='stopping',stop_reason='requested'
      where workspace_id=setup.workspace_id and connection_id=setup.connection_id and state='active';
    update public.marketplace_cloud_setups set state='cleanup_pending',updated_at=clock_timestamp() where id=setup.id;
  end loop;
end;
$function$;

create or replace function public.cloud_beta_workspace (
  p_workspace_id uuid,
  p_actor        uuid
)
  returns jsonb
  language sql
  stable
  set search_path to ''
  as $function$
  select jsonb_build_object('owner',m.role='owner','name',w.name,
    'betaEndsAt',l.ends_at,'eligible',coalesce(l.access_source='beta' and l.status='active'
      and l.ended_at is null and w.archived_at is null and public.workspace_access_is_valid(w.id)
      and (l.ends_at is null or l.ends_at>=now()+interval '1 month'+interval '1 hour'),false),
    'capacity',public.account_beta_free_inventory()>0 or coalesce(s.pilot_reserved_until>now(),false),
    'betaActive',w.archived_at is null and public.workspace_access_is_valid(w.id),
    'paid',public.cloud_beta_is_paid(w.id),'paidUntil',s.paid_until,'status',s.subscription_status,
    'cancelsAt',s.cancels_at,'hasCustomer',s.customer_id is not null,
    'used',(select count(*) from public.marketplace_cloud_setups c where c.workspace_id=w.id and c.state<>'cancelled'))
  from public.workspace_members m join public.workspaces w on w.id=m.workspace_id
  left join public.workspace_licenses l on l.workspace_id=w.id
  left join public.cloud_beta_subscriptions s on s.workspace_id=w.id
  where m.workspace_id=p_workspace_id and m.user_id=p_actor;
$function$;

create or replace function public.marketplace_can_manage_cloud (
  p_workspace_id uuid
)
  returns boolean
  language sql
  stable
  security definer
  set search_path to ''
  as $function$
 select public.marketplace_can_manage(p_workspace_id) and (public.is_platform_operator() or public.cloud_beta_is_paid(p_workspace_id)
   or exists(select 1 from public.cloud_beta_subscriptions b where b.account_id=(select auth.uid())
     and public.account_beta_has_access(b) and public.account_beta_owns_workspace(b.account_id,p_workspace_id)));
$function$;

create or replace function public.marketplace_cloud_ip_limit_reached (
  p_workspace_id uuid
)
  returns boolean
  language sql
  stable
  set search_path to ''
  as $function$
 with account_plan as (
   select b.id,b.seats from public.cloud_beta_subscriptions b where b.account_id=(select auth.uid())
     and public.account_beta_has_access(b) and public.account_beta_owns_workspace(b.account_id,p_workspace_id)
 ), pilot as (
   select b.id from public.cloud_beta_subscriptions b where b.workspace_id=p_workspace_id and public.cloud_beta_is_paid(p_workspace_id)
 )
 select case
   when exists(select 1 from account_plan where public.account_beta_used(id)<seats) then false
   when exists(select 1 from pilot) then (select public.account_beta_used(id)>=1 from pilot)
   when exists(select 1 from account_plan) and not public.is_platform_operator() then true
   else (select count(*) from public.marketplace_cloud_setups c where c.workspace_id=p_workspace_id and c.state<>'cancelled')
     >=coalesce((select ip_limit from public.marketplace_cloud_ip_allowances where workspace_id=p_workspace_id),2147483647)
 end;
$function$;

create or replace function public.marketplace_sync_authorization_valid (
  p_workspace_id uuid,
  p_user_id      uuid
)
  returns boolean
  language plpgsql
  set search_path to ''
  as $function$
begin
  if not public.workspace_access_is_valid(p_workspace_id) then return false; end if;
  perform 1 from public.platform_operators where user_id=p_user_id for share;
  if not found then
    perform 1 from public.cloud_beta_subscriptions s where (s.workspace_id=p_workspace_id and public.cloud_beta_is_paid(p_workspace_id))
      or (s.account_id=p_user_id and public.account_beta_has_access(s) and public.account_beta_owns_workspace(s.account_id,p_workspace_id)) for share;
    if not found then return false; end if;
  end if;
  perform 1 from public.workspace_members where workspace_id=p_workspace_id and user_id=p_user_id and role in ('owner','admin') for share;
  if not found then return false; end if;
  perform 1 from public.workspaces where id=p_workspace_id and archived_at is null for share;
  return found;
end;
$function$;

create or replace function public.reserve_listing_ai_credits (
  p_id            uuid,
  p_user_id       uuid,
  p_workspace_id  uuid,
  p_operation     text,
  p_model         text,
  p_credits       integer,
  p_monthly_limit integer,
  p_run_id        uuid    default null::uuid
)
  returns text
  language plpgsql
  set search_path to ''
  as $function$
 declare balance jsonb; portion integer; period_start timestamptz;
 begin
   if p_credits is null or p_credits<1 or p_monthly_limit is null or p_monthly_limit<0 then raise exception 'Ungültiges Kontingent' using errcode='22023'; end if;
   perform pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text,596));
   if exists(select 1 from public.listing_ai_usage where id=p_id) then return 'already_requested'; end if;
   select s.paid_from into period_start from public.cloud_beta_subscriptions s where s.account_id=p_user_id and public.account_beta_has_access(s)
     and public.account_beta_owns_workspace(p_user_id,p_workspace_id) for share;
   balance:=public.account_beta_credit_balance(p_user_id,p_workspace_id);
   portion:=case when period_start is null then 0 else least(p_credits,greatest(0,100-(balance->>'planUsed')::integer)) end;
   if p_credits-portion>0 and (balance->>'personalUsed')::bigint+p_credits-portion>p_monthly_limit and not exists(select 1 from public.platform_operators where user_id=p_user_id) then return 'credit_limit'; end if;
   insert into public.listing_ai_usage(id,run_id,user_id,workspace_id,operation,model,credits,plan_period_start,plan_credits)
     values(p_id,coalesce(p_run_id,p_id),p_user_id,p_workspace_id,p_operation,p_model,p_credits,case when portion>0 then period_start end,portion);
   return 'reserved';
 end;
$function$;

create or replace function public.vinted_cloud_account_capacity (
  p_workspace_id uuid
)
  returns table (
    used_slots integer,
    free_slots integer
  )
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
 declare b public.cloud_beta_subscriptions;
 begin
   if not public.marketplace_can_manage(p_workspace_id) then raise insufficient_privilege; end if;
   select * into b from public.cloud_beta_subscriptions s where s.account_id=(select auth.uid()) and public.account_beta_has_access(s)
     and public.account_beta_owns_workspace(s.account_id,p_workspace_id);
   if found then used_slots:=public.account_beta_used(b.id); free_slots:=greatest(0,b.seats-used_slots);
   else
     select count(*)::integer into used_slots from public.marketplace_cloud_setups where workspace_id=p_workspace_id and state<>'cancelled';
     free_slots:=0;
     if public.marketplace_can_manage_cloud(p_workspace_id) then free_slots:=greatest(0,least(10-used_slots,
       (select a.ip_limit from public.marketplace_cloud_ip_allowances a where a.workspace_id=p_workspace_id)-used_slots,
       case when public.cloud_beta_is_paid(p_workspace_id) then 1-used_slots end,public.account_beta_free_inventory()+case when public.cloud_beta_is_paid(p_workspace_id) then greatest(0,1-used_slots) else 0 end)); end if;
   end if;
   return next;
 end;
$function$;

alter table public.cloud_beta_subscriptions
  alter column workspace_id drop not null;

comment on table public.cloud_beta_subscriptions is 'Private Stripe-Zuordnung für kontoweite Abonnements und bestehende Arbeitsplatz-Piloten.';

alter table public.cloud_beta_subscriptions
  add column account_id uuid;

alter table public.cloud_beta_subscriptions
  add constraint cloud_beta_single_owner check (num_nonnulls(workspace_id, account_id) = 1);

alter table public.cloud_beta_subscriptions
  add constraint cloud_beta_subscriptions_account_id_fkey foreign key (account_id) references auth.users(id) on delete restrict;

alter table public.cloud_beta_subscriptions
  add constraint cloud_beta_subscriptions_account_id_key unique (account_id);

alter table public.cloud_beta_subscriptions
  add column seats integer default 1 not null;

alter table public.cloud_beta_subscriptions
  add constraint cloud_beta_subscriptions_seats_check check (seats >= 1);

alter table public.cloud_beta_subscriptions
  add column paid_from timestamp with time zone;

alter table public.cloud_beta_subscriptions
  add column pilot_reserved_until timestamp with time zone;

alter table public.listing_ai_usage
  add column plan_period_start timestamp with time zone;

alter table public.listing_ai_usage
  add column plan_credits integer default 0 not null;

alter table public.listing_ai_usage
  add constraint listing_ai_usage_plan_credits_check check (plan_credits >= 0);

create index listing_ai_usage_plan_period on public.listing_ai_usage (user_id, plan_period_start)
  where plan_period_start is not null;