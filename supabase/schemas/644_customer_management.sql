-- Partner und Codes werden ausschließlich vom geprüften Abrechnungsdienst geschrieben.
create table public.referral_partners (
 id bigint generated always as identity primary key,
 name text not null check (length(name) between 1 and 80),
 handle text not null unique check (handle ~ '^[a-z0-9._-]{1,50}$'),
 reward_cents integer not null check (reward_cents between 1 and 1000000),
 recurring boolean not null,
 hold_days integer not null default 14 check (hold_days between 0 and 365),
 created_by uuid not null,
 created_at timestamptz not null default now()
);
comment on table public.referral_partners is 'Werbepartner mit vereinbarter Provision je Neukunde oder bezahltem Tarifmonat.';

create table public.billing_promotions (
 id bigint generated always as identity primary key,
 request_id uuid not null unique,
 partner_id bigint references public.referral_partners(id),
 code text not null unique check (code ~ '^[A-Z0-9-]{3,40}$'),
 plan_keys text[] not null,
 percent_off integer check (percent_off between 1 and 99),
 cents_off integer check (cents_off > 0),
 duration_months integer not null check (duration_months between 0 and 36),
 new_only boolean not null,
 expires_at timestamptz,
 redemption_limit integer check (redemption_limit > 0),
 stripe_code_id text unique,
 active boolean not null default false,
 created_by uuid not null,
 created_at timestamptz not null default now(),
 check (num_nonnulls(percent_off,cents_off)=1 and (not active or stripe_code_id is not null))
);
comment on table public.billing_promotions is 'Feste Zuordnung der Stripe-Aktionscodes zu Tarifprodukten und optional einem Partner.';
create index billing_promotions_partner_idx on public.billing_promotions(partner_id);

create table public.membership_receipts (
 id bigint generated always as identity primary key,
 account_id uuid not null,
 subscription_id text not null,
 invoice_id text not null unique references public.account_subscription_credit_grants(stripe_invoice_id),
 payment_intents text[] not null,
 paid_at timestamptz not null,
 paid_cents integer not null check(paid_cents >= 0),
 discount_cents integer not null check(discount_cents >= 0),
 first_order boolean not null,
 stripe_code_id text,
 partner_id bigint references public.referral_partners(id),
 reward_cents integer,
 recurring boolean,
 hold_days integer,
 check (partner_id is null or (first_order and num_nonnulls(reward_cents,recurring,hold_days)=3))
);
comment on table public.membership_receipts is 'Bezahlte Tarifrechnungen mit einmalig festgehaltenen Konditionen des Erstkaufs.';
create unique index membership_first_order_idx on public.membership_receipts(account_id) where first_order;
create index membership_receipts_account_idx on public.membership_receipts(account_id,subscription_id);
create index membership_receipts_partner_idx on public.membership_receipts(partner_id);

create table public.membership_refunds (
 id bigint generated always as identity primary key,
 payment_intent text not null unique,
 recorded_at timestamptz not null default now()
);
comment on table public.membership_refunds is 'Erstattete Zahlungen sperren die Provision auch bei verspäteten Rechnungsmeldungen.';

create table public.partner_payouts (
 id bigint generated always as identity primary key,
 request_id uuid not null unique,
 partner_id bigint not null references public.referral_partners(id),
 paid_cents bigint not null check(paid_cents > 0),
 receipt_ids bigint[] not null,
 correction_ids bigint[] not null,
 created_by uuid not null,
 paid_at timestamptz not null default now()
);
comment on table public.partner_payouts is 'Manuell bestätigte Auszahlungen mit unveränderlichen Rechnungs- und Korrekturposten.';
create index partner_payouts_partner_idx on public.partner_payouts(partner_id);

create table public.customer_extras (
 id bigint generated always as identity primary key,
 request_id uuid not null unique,
 account_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in ('cloud','credits','note')),
 quantity integer not null check((kind='note' and quantity=0) or (kind<>'note' and quantity>0)),
 expires_at timestamptz,
 note text not null check(length(note)<=500),
 created_by uuid not null,
 created_at timestamptz not null default now()
);
comment on table public.customer_extras is 'Zusätzliche kostenlose Kontingente und interne Notizen. Vertragliche Leistungen bleiben unverändert.';
create index customer_extras_account_idx on public.customer_extras(account_id,kind);

alter table public.referral_partners enable row level security;
revoke all on public.referral_partners from public,anon,authenticated,service_role;
grant select,insert,update on public.referral_partners to service_role;
create policy "Partner select nur serverseitig" on public.referral_partners for select to anon,authenticated using (false);
create policy "Partner insert nur serverseitig" on public.referral_partners for insert to anon,authenticated with check (false);
create policy "Partner update nur serverseitig" on public.referral_partners for update to anon,authenticated using (false) with check (false);
create policy "Partner delete nur serverseitig" on public.referral_partners for delete to anon,authenticated using (false);

alter table public.billing_promotions enable row level security;
revoke all on public.billing_promotions from public,anon,authenticated,service_role;
grant select,insert,update on public.billing_promotions to service_role;
create policy "Rabattcodes select nur serverseitig" on public.billing_promotions for select to anon,authenticated using (false);
create policy "Rabattcodes insert nur serverseitig" on public.billing_promotions for insert to anon,authenticated with check (false);
create policy "Rabattcodes update nur serverseitig" on public.billing_promotions for update to anon,authenticated using (false) with check (false);
create policy "Rabattcodes delete nur serverseitig" on public.billing_promotions for delete to anon,authenticated using (false);

alter table public.membership_receipts enable row level security;
revoke all on public.membership_receipts from public,anon,authenticated,service_role;
grant select,insert on public.membership_receipts to service_role;
create policy "Tarifzahlungen select nur serverseitig" on public.membership_receipts for select to anon,authenticated using (false);
create policy "Tarifzahlungen insert nur serverseitig" on public.membership_receipts for insert to anon,authenticated with check (false);
create policy "Tarifzahlungen update nur serverseitig" on public.membership_receipts for update to anon,authenticated using (false) with check (false);
create policy "Tarifzahlungen delete nur serverseitig" on public.membership_receipts for delete to anon,authenticated using (false);

alter table public.membership_refunds enable row level security;
revoke all on public.membership_refunds from public,anon,authenticated,service_role;
grant select,insert on public.membership_refunds to service_role;
create policy "Erstattungen select nur serverseitig" on public.membership_refunds for select to anon,authenticated using (false);
create policy "Erstattungen insert nur serverseitig" on public.membership_refunds for insert to anon,authenticated with check (false);
create policy "Erstattungen update nur serverseitig" on public.membership_refunds for update to anon,authenticated using (false) with check (false);
create policy "Erstattungen delete nur serverseitig" on public.membership_refunds for delete to anon,authenticated using (false);

alter table public.partner_payouts enable row level security;
revoke all on public.partner_payouts from public,anon,authenticated,service_role;
grant select,insert on public.partner_payouts to service_role;
create policy "Auszahlungen select nur serverseitig" on public.partner_payouts for select to anon,authenticated using (false);
create policy "Auszahlungen insert nur serverseitig" on public.partner_payouts for insert to anon,authenticated with check (false);
create policy "Auszahlungen update nur serverseitig" on public.partner_payouts for update to anon,authenticated using (false) with check (false);
create policy "Auszahlungen delete nur serverseitig" on public.partner_payouts for delete to anon,authenticated using (false);

alter table public.customer_extras enable row level security;
revoke all on public.customer_extras from public,anon,authenticated,service_role;
grant select,insert on public.customer_extras to service_role;
create policy "Extras select nur serverseitig" on public.customer_extras for select to anon,authenticated using (false);
create policy "Extras insert nur serverseitig" on public.customer_extras for insert to anon,authenticated with check (false);
create policy "Extras update nur serverseitig" on public.customer_extras for update to anon,authenticated using (false) with check (false);
create policy "Extras delete nur serverseitig" on public.customer_extras for delete to anon,authenticated using (false);

-- Die Provision entsteht pro bezahlter Hauptrechnung. Nur das ursprüngliche Abo zählt.
create view public.partner_commissions with (security_invoker = true) as
select r.id,r.account_id,r.paid_at,r.invoice_id,r.paid_cents,first.partner_id,first.stripe_code_id,
 first.reward_cents,r.first_order,first.recurring,
 r.paid_at+first.hold_days*interval '24 hours' as available_at,
 case when refund.id is not null then
   case when paid.id is not null and corrected.id is null then 'correction' else 'refunded' end
   when paid.id is not null then 'paid'
   when r.paid_at+first.hold_days*interval '24 hours' <= now() then 'ready' else 'waiting' end as state
from public.membership_receipts first
join public.membership_receipts r on r.account_id=first.account_id and r.subscription_id=first.subscription_id
 and (r.first_order or first.recurring)
left join lateral (select f.id from public.membership_refunds f where f.payment_intent=any(r.payment_intents) limit 1) refund on true
left join public.partner_payouts paid on paid.partner_id=first.partner_id and r.id=any(paid.receipt_ids)
left join public.partner_payouts corrected on corrected.partner_id=first.partner_id and r.id=any(corrected.correction_ids)
where first.first_order and first.partner_id is not null and first.paid_cents>0 and r.paid_cents>0;
revoke all on public.partner_commissions from public,anon,authenticated;
grant select on public.partner_commissions to service_role;

create function public.confirm_partner_payout(p_actor uuid,p_partner bigint,p_request uuid,p_expected bigint,p_items bigint[])
returns void language plpgsql volatile security invoker set search_path = '' as $$
declare total bigint; items bigint[]; corrections bigint[]; expected bigint[];
begin
 if not exists(select 1 from public.platform_operators where user_id=p_actor) then raise insufficient_privilege; end if;
 perform 1 from public.referral_partners where id=p_partner for update;
 if exists(select 1 from public.partner_payouts where request_id=p_request and partner_id=p_partner and created_by=p_actor) then return; end if;
 select sum(case when state='ready' then reward_cents else -reward_cents end),
   array_agg(id order by id),array_agg(id) filter(where state='ready'),array_agg(id) filter(where state='correction')
 into total,expected,items,corrections from public.partner_commissions where partner_id=p_partner and state in ('ready','correction');
 if total is null or total<=0 or total is distinct from p_expected or expected is distinct from p_items then
   raise exception 'Abrechnung hat sich geändert' using errcode='40001';
 end if;
 insert into public.partner_payouts(request_id,partner_id,paid_cents,receipt_ids,correction_ids,created_by)
 values(p_request,p_partner,total,items,coalesce(corrections,'{}'),p_actor);
end;
$$;

create function public.grant_customer_extra(p_actor uuid,p_account uuid,p_request uuid,p_kind text,p_quantity integer,p_expires timestamptz,p_note text)
returns void language plpgsql volatile security invoker set search_path = '' as $$
declare booking public.cloud_beta_subscriptions; seats integer;
begin
 if not exists(select 1 from public.platform_operators where user_id=p_actor) then raise insufficient_privilege; end if;
 perform pg_catalog.pg_advisory_xact_lock(91731,1);
 if exists(select 1 from public.customer_extras where request_id=p_request and created_by=p_actor and account_id=p_account) then return; end if;
 if (p_kind='note' and length(trim(p_note))=0) or (p_expires is not null and (p_kind<>'cloud' or p_expires<=now())) then raise invalid_parameter_value; end if;
 insert into public.customer_extras(request_id,account_id,kind,quantity,expires_at,note,created_by)
 values(p_request,p_account,p_kind,p_quantity,p_expires,p_note,p_actor);
 if p_kind='cloud' then
   select * into strict booking from public.cloud_beta_subscriptions where account_id=p_account for update;
   seats:=booking.seats+public.account_cloud_addon_seats(booking);
   if not coalesce(public.account_beta_has_access(booking),false) or booking.subscription_status<>'active'
     or booking.subscription_id is null or p_quantity>public.account_beta_checkout_capacity(p_account)-seats
     or p_quantity>public.account_beta_free_inventory()-greatest(0,seats-public.account_beta_used(booking.id))
     or exists(select 1 from public.account_subscription_changes where booking_id=booking.id and status in ('processing','pending_payment'))
     then raise exception 'Kein freier Platz oder kein aktives Abo' using errcode='55000'; end if;
   insert into public.account_subscription_changes(id,account_id,booking_id,expected_revision,details,status,expires_at,addon_status,addon_paid_until,addon_cancels_at)
    values(p_request,p_account,booking.id,booking.revision,jsonb_build_object('kind','gift','subscriptionId',booking.subscription_id,'additionalSeats',p_quantity),
      'applied',coalesce(p_expires,'infinity'),'gift',coalesce(p_expires,'infinity'),p_expires);
 end if;
end;
$$;

create function public.partner_report(p_actor uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
 if not exists(select 1 from public.platform_operators where user_id=p_actor) then raise insufficient_privilege; end if;
 return jsonb_build_object(
 'partners',coalesce((select jsonb_agg(p order by p.name) from public.referral_partners p),'[]'),
 'codes',coalesce((select jsonb_agg(c order by c.created_at desc) from public.billing_promotions c where c.stripe_code_id is not null),'[]'),
 'commissions',coalesce((select jsonb_agg(c order by c.paid_at desc) from public.partner_commissions c),'[]'),
 'payouts',coalesce((select jsonb_agg(p order by p.paid_at desc) from public.partner_payouts p),'[]'),
 'customers',coalesce((select jsonb_object_agg(b.account_id,jsonb_build_object(
   'plan',b.plan_key,'since',b.first_paid_at,'paid',public.account_beta_has_access(b),
   'status',b.subscription_status,'until',b.paid_until,'ends',b.cancels_at,'scheduled',b.scheduled_plan_key,
   'seats',b.seats,'extras',coalesce(b.addon_seats,0),'used',public.account_beta_used(b.id),
   'bookings',(public.account_beta_status(b.account_id)->'cloudAccountBookings'),
   'credit',public.account_beta_credit_balance(b.account_id,null),
   'balance',public.listing_ai_purchased_credit_balance(b.account_id)
 )) from public.cloud_beta_subscriptions b where b.account_id is not null),'{}'),
 'invoices',coalesce((select jsonb_agg(jsonb_build_object('account_id',m.account_id,'first_order',m.first_order,
   'paid_at',m.paid_at,'paid_cents',m.paid_cents,'discount_cents',m.discount_cents,
   'stripe_code_id',m.stripe_code_id,'refunded',exists(select 1 from public.membership_refunds f where f.payment_intent=any(m.payment_intents)))
   order by m.paid_at desc) from public.membership_receipts m),'[]'),
 'gifts',coalesce((select jsonb_agg(g order by g.created_at desc) from public.customer_extras g),'[]'));
end;
$$;
revoke all on function public.partner_report(uuid) from public,anon,authenticated;
grant execute on function public.partner_report(uuid) to service_role;
revoke all on function public.confirm_partner_payout(uuid,bigint,uuid,bigint,bigint[]) from public,anon,authenticated;
grant execute on function public.confirm_partner_payout(uuid,bigint,uuid,bigint,bigint[]) to service_role;
revoke all on function public.grant_customer_extra(uuid,uuid,uuid,text,integer,timestamptz,text) from public,anon,authenticated;
grant execute on function public.grant_customer_extra(uuid,uuid,uuid,text,integer,timestamptz,text) to service_role;
