-- Kontoweite Credit-Einmalkäufe und gekauftes Guthaben in listing_ai_usage.

create table public.listing_ai_credit_purchases (
  id                       bigint                   generated always as identity not null,
  account_id               uuid                     not null,
  stripe_session_id        text                     not null,
  stripe_payment_intent_id text                     not null,
  credits                  integer                  not null,
  amount_cents             integer                  not null,
  refunded_cents           integer                  default 0 not null,
  created_at               timestamp with time zone default now() not null
);

comment on table public.listing_ai_credit_purchases is 'Bestätigte Stripe-Einmalkäufe für dauerhaftes KI-Guthaben.';

alter table public.listing_ai_credit_purchases
  enable row level security;

alter table public.listing_ai_credit_purchases
  add constraint listing_ai_credit_purchases_account_id_fkey foreign key (account_id) references auth.users(id) on delete restrict;

alter table public.listing_ai_credit_purchases
  add constraint listing_ai_credit_purchases_amount_cents_check check (amount_cents > 0);

alter table public.listing_ai_credit_purchases
  add constraint listing_ai_credit_purchases_check check (refunded_cents >= 0 and refunded_cents <= amount_cents);

alter table public.listing_ai_credit_purchases
  add constraint listing_ai_credit_purchases_credits_check check (credits > 0);

alter table public.listing_ai_credit_purchases
  add constraint listing_ai_credit_purchases_pkey primary key (id);

alter table public.listing_ai_credit_purchases
  add constraint listing_ai_credit_purchases_stripe_payment_intent_id_key unique (stripe_payment_intent_id);

alter table public.listing_ai_credit_purchases
  add constraint listing_ai_credit_purchases_stripe_session_id_key unique (stripe_session_id);

revoke all on public.listing_ai_credit_purchases from public, anon, authenticated;
grant select,insert,update on public.listing_ai_credit_purchases to service_role;

create index listing_ai_credit_purchases_account_idx on public.listing_ai_credit_purchases (account_id);

create policy "Credit-Käufe erhalten" on public.listing_ai_credit_purchases
  for delete
  to authenticated
  using (false);

create policy "Credit-Käufe nur serverseitig buchen" on public.listing_ai_credit_purchases
  for insert
  to authenticated
  with check (false);

create policy "Credit-Käufe nur serverseitig erstatten" on public.listing_ai_credit_purchases
  for update
  to authenticated
  using (false)
  with check (false);

create policy "Credit-Käufe nur serverseitig lesen" on public.listing_ai_credit_purchases
  for select
  to authenticated
  using (false);

alter table public.listing_ai_usage
  add column purchased_credits integer default 0 not null;

alter table public.listing_ai_usage
  add constraint listing_ai_usage_purchased_credits_check check (purchased_credits >= 0);

create index listing_ai_usage_purchased_user_idx on public.listing_ai_usage (user_id)
  where purchased_credits > 0;

create or replace function public.account_beta_credit_balance (
  p_actor     uuid,
  p_workspace uuid
)
  returns jsonb
  language sql
  stable
  set search_path to ''
  as $function$
  with plan as (
    select s.paid_from from public.cloud_beta_subscriptions s
    where s.account_id = p_actor and public.account_beta_has_access(s)
      and (p_workspace is null or public.account_beta_owns_workspace(p_actor,p_workspace))
  )
  select jsonb_build_object(
    'credits', case when exists(select 1 from plan) then 250 else 0 end,
    'planUsed', coalesce(sum(least(u.credits, u.plan_credits))
      filter(where u.plan_period_start = (select paid_from from plan)), 0),
    'personalUsed', coalesce(sum(greatest(0, u.credits - u.plan_credits - u.purchased_credits))
      filter(where u.created_at >= date_trunc('month',now(),'UTC')), 0)
  )
  from public.listing_ai_usage u
  where u.user_id = p_actor
    and (u.created_at >= date_trunc('month',now(),'UTC') or u.plan_period_start = (select paid_from from plan));
$function$;

create function public.listing_ai_purchased_credit_balance (
  p_actor uuid
)
  returns bigint
  language sql
  stable
  set search_path to ''
  as $function$
  select greatest(0,
    coalesce((select sum(credits - ceil(credits::numeric * refunded_cents / amount_cents))::bigint
      from public.listing_ai_credit_purchases where account_id = p_actor), 0)
    - coalesce((select sum(least(purchased_credits, greatest(0, credits - plan_credits)))
      from public.listing_ai_usage where user_id = p_actor and purchased_credits > 0), 0));
$function$;

revoke all on function public.listing_ai_purchased_credit_balance(uuid) from public, anon, authenticated;

grant execute on function public.listing_ai_purchased_credit_balance(uuid) to service_role;

create function public.refund_listing_ai_credit_purchase (
  p_payment_intent text,
  p_refunded_cents integer
)
  returns boolean
  language plpgsql
  set search_path to ''
  as $function$
declare actor uuid;
begin
  select account_id into actor from public.listing_ai_credit_purchases
    where stripe_payment_intent_id = p_payment_intent;
  if actor is null then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor::text,596));
  update public.listing_ai_credit_purchases
    set refunded_cents = greatest(refunded_cents, p_refunded_cents)
    where stripe_payment_intent_id = p_payment_intent;
  return true;
end;
$function$;

revoke all on function public.refund_listing_ai_credit_purchase(text, integer) from public, anon, authenticated;

grant execute on function public.refund_listing_ai_credit_purchase(text, integer) to service_role;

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
declare
  balance jsonb;
  plan_portion integer;
  purchased_portion integer := 0;
  period_start timestamptz;
begin
  if p_credits is null or p_credits < 1 or p_monthly_limit is null or p_monthly_limit < 0 then
    raise exception 'Ungültiges Kontingent' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text,596));
  if exists(select 1 from public.listing_ai_usage where id = p_id) then return 'already_requested'; end if;
  select s.paid_from into period_start from public.cloud_beta_subscriptions s
    where s.account_id = p_user_id and public.account_beta_has_access(s)
      and public.account_beta_owns_workspace(p_user_id,p_workspace_id) for share;
  balance := public.account_beta_credit_balance(p_user_id,p_workspace_id);
  plan_portion := case when period_start is null then 0
    else least(p_credits, greatest(0, (balance->>'credits')::integer - (balance->>'planUsed')::integer)) end;
  if not exists(select 1 from public.platform_operators where user_id = p_user_id) then
    purchased_portion := greatest(0, p_credits - plan_portion
      - greatest(0, p_monthly_limit - (balance->>'personalUsed')::bigint));
    if purchased_portion > 0 and purchased_portion > public.listing_ai_purchased_credit_balance(p_user_id) then
      return 'credit_limit';
    end if;
  end if;
  insert into public.listing_ai_usage(
    id,run_id,user_id,workspace_id,operation,model,credits,plan_period_start,plan_credits,purchased_credits
  ) values(
    p_id,coalesce(p_run_id,p_id),p_user_id,p_workspace_id,p_operation,p_model,p_credits,
    case when plan_portion > 0 then period_start end,plan_portion,purchased_portion
  );
  return 'reserved';
end;
$function$;
