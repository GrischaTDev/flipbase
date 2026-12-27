-- Kontoweite Credit-Einmalkäufe und Verbrauch aus dem Kaufguthaben.
create table public.listing_ai_credit_purchases (
  id bigint generated always as identity primary key,
  account_id uuid not null references auth.users(id) on delete restrict,
  stripe_session_id text not null unique,
  stripe_payment_intent_id text not null unique,
  credits integer not null check (credits > 0),
  amount_cents integer not null check (amount_cents > 0),
  refunded_cents integer not null default 0 check (refunded_cents between 0 and amount_cents),
  created_at timestamptz not null default now()
);
comment on table public.listing_ai_credit_purchases is 'Bestätigte Stripe-Einmalkäufe für dauerhaftes KI-Guthaben.';
create index listing_ai_credit_purchases_account_idx on public.listing_ai_credit_purchases(account_id);
alter table public.listing_ai_credit_purchases enable row level security;
create policy "Credit-Käufe nur serverseitig lesen" on public.listing_ai_credit_purchases
  for select to authenticated using (false);
create policy "Credit-Käufe nur serverseitig buchen" on public.listing_ai_credit_purchases
  for insert to authenticated with check (false);
create policy "Credit-Käufe nur serverseitig erstatten" on public.listing_ai_credit_purchases
  for update to authenticated using (false) with check (false);
create policy "Credit-Käufe erhalten" on public.listing_ai_credit_purchases
  for delete to authenticated using (false);
revoke all on public.listing_ai_credit_purchases from public, anon, authenticated;
grant select,insert,update on public.listing_ai_credit_purchases to service_role;

alter table public.listing_ai_usage
  add column purchased_credits integer not null default 0 check (purchased_credits >= 0);
create index listing_ai_usage_purchased_user_idx on public.listing_ai_usage(user_id)
  where purchased_credits > 0;

create function public.listing_ai_purchased_credit_balance(p_actor uuid)
returns bigint language sql stable security invoker set search_path = '' as $$
  select greatest(0,
    coalesce((select sum(credits - ceil(credits::numeric * refunded_cents / amount_cents))::bigint
      from public.listing_ai_credit_purchases where account_id = p_actor), 0)
    + coalesce((select sum(quantity) from public.customer_extras where account_id = p_actor and kind='credits'),0)
    - coalesce((select sum(least(purchased_credits, greatest(0, credits - plan_credits)))
      from public.listing_ai_usage where user_id = p_actor and purchased_credits > 0), 0));
$$;
revoke all on function public.listing_ai_purchased_credit_balance(uuid) from public, anon, authenticated;
grant execute on function public.listing_ai_purchased_credit_balance(uuid) to service_role;

create function public.refund_listing_ai_credit_purchase(p_payment_intent text, p_refunded_cents integer)
returns boolean language plpgsql volatile security invoker set search_path = '' as $$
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
$$;
revoke all on function public.refund_listing_ai_credit_purchase(text, integer) from public, anon, authenticated;
grant execute on function public.refund_listing_ai_credit_purchase(text, integer) to service_role;
