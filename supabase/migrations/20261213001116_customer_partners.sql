-- Partner, Tarifrechnungen, Abrechnungen und zusätzliche Kundenkontingente mit getrennten Rechten.
set local check_function_bodies = off;

create or replace function public.account_beta_status (
  p_actor uuid
)
  returns jsonb
  language sql
  stable
  set search_path to ''
  as $function$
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
      or counts.addon_used > coalesce(booking.addon_seats,greatest(0,booking.seats-1))+extras.seats
      or (booking.plan_key in ('beta','standard') and public.account_subscription_active_workspaces(p_actor) > 1),false),
    'pendingChangeKind',pending.kind,'pendingChangeId',pending.id,'pendingChangeStatus',pending.status)
  from (values(1)) x(n) left join public.cloud_beta_subscriptions booking on booking.account_id = p_actor
  cross join lateral public.account_subscription_slot_counts(booking.id) counts
  cross join lateral (select coalesce(sum(a.quantity),0)::integer as seats,
    coalesce(jsonb_agg(jsonb_build_object('quantity',a.quantity,'paidUntil',nullif(a.paid_until,'infinity'),'cancelsAt',a.cancels_at,'gift',exists(select 1 from public.customer_extras g where g.request_id=a.change_id))
      order by a.paid_until,a.change_id),'[]'::jsonb) as bookings from public.account_cloud_addons(booking) a) extras
  left join lateral (select c.id,c.status,c.details->>'kind' as kind from public.account_subscription_changes c where c.booking_id = booking.id
    and c.status in ('processing','pending_payment','scheduled') order by c.created_at desc limit 1) pending on true;
$function$;

create or replace function public.account_cloud_addons (
  p_booking public.cloud_beta_subscriptions
)
  returns table (
    change_id  uuid,
    quantity   integer,
    paid_until timestamp with time zone,
    cancels_at timestamp with time zone
  )
  language sql
  stable
  set search_path to ''
  as $function$
  select c.id,(c.details->>'additionalSeats')::integer,c.addon_paid_until,least(c.addon_cancels_at,p_booking.cancels_at)
    from public.account_subscription_changes c
    where c.booking_id = p_booking.id and c.details->>'subscriptionId' = p_booking.subscription_id
      and c.status = 'applied' and c.addon_status in ('active','past_due','gift')
      and c.addon_paid_until > now() and (c.addon_cancels_at is null or c.addon_cancels_at > now())
      and public.account_beta_has_access(p_booking);
$function$;

create or replace function public.cloud_beta_release_expired()
  returns void
  language plpgsql
  set search_path to ''
  as $function$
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
          -- Ein noch nicht abgeglichener Monatswechsel darf keine ip freigeben.
          or s.reconciled_at >= least(s.paid_until,s.cancels_at)
          or exists(select 1 from public.workspace_licenses blocked
            left join public.beta_applications application on application.id = blocked.beta_application_id
            where blocked.workspace_id = c.workspace_id
              and (blocked.status in ('pending','suspended') or application.revoked_at is not null))
          or (s.account_id is not null and not public.account_beta_owns_workspace(s.account_id,c.workspace_id)))
        and not (public.account_beta_has_access(s) and public.account_beta_owns_workspace(s.account_id,c.workspace_id)
          and s.plan_key in ('beta','standard') and public.account_subscription_active_workspaces(s.account_id) > 1
          and exists(select 1 from public.workspace_licenses license
            left join public.beta_applications application on application.id = license.beta_application_id
            where license.workspace_id = c.workspace_id and license.account_subscription_id = s.id
              and license.status not in ('pending','suspended') and application.revoked_at is null)))
    ) for update of c skip locked
  loop
    update public.marketplace_browser_sessions set state = 'stopping',stop_reason = 'requested'
      where workspace_id = setup.workspace_id and connection_id = setup.connection_id and state = 'active';
    update public.marketplace_cloud_setups set state = 'cleanup_pending',updated_at = clock_timestamp() where id = setup.id;
  end loop;
end;
$function$;

create function public.confirm_partner_payout (
  p_actor    uuid,
  p_partner  bigint,
  p_request  uuid,
  p_expected bigint,
  p_items    bigint[]
)
  returns void
  language plpgsql
  set search_path to ''
  as $function$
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
$function$;

revoke all on function public.confirm_partner_payout(uuid, bigint, uuid, bigint, bigint[]) from public;

grant all on function public.confirm_partner_payout(uuid, bigint, uuid, bigint, bigint[]) to service_role;

create function public.grant_customer_extra (
  p_actor    uuid,
  p_account  uuid,
  p_request  uuid,
  p_kind     text,
  p_quantity integer,
  p_expires  timestamp with time zone,
  p_note     text
)
  returns void
  language plpgsql
  set search_path to ''
  as $function$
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
$function$;

revoke all on function public.grant_customer_extra(uuid, uuid, uuid, text, integer, timestamp with time zone, text) from public;

grant all on function public.grant_customer_extra(uuid, uuid, uuid, text, integer, timestamp with time zone, text) to service_role;

create or replace function public.listing_ai_purchased_credit_balance (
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
    + coalesce((select sum(quantity) from public.customer_extras where account_id = p_actor and kind='credits'),0)
    - coalesce((select sum(least(purchased_credits, greatest(0, credits - plan_credits)))
      from public.listing_ai_usage where user_id = p_actor and purchased_credits > 0), 0));
$function$;

create function public.partner_report (
  p_actor uuid
)
  returns jsonb
  language plpgsql
  stable
  set search_path to ''
  as $function$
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
$function$;

revoke all on function public.partner_report(uuid) from public;

grant all on function public.partner_report(uuid) to service_role;

create table public.billing_promotions (
  id               bigint                   generated always as identity not null,
  request_id       uuid                     not null,
  partner_id       bigint,
  code             text                     not null,
  plan_keys        text[]                   not null,
  percent_off      integer,
  cents_off        integer,
  duration_months  integer                  not null,
  new_only         boolean                  not null,
  expires_at       timestamp with time zone,
  redemption_limit integer,
  stripe_code_id   text,
  active           boolean                  default false not null,
  created_by       uuid                     not null,
  created_at       timestamp with time zone default now() not null
);

comment on table public.billing_promotions is 'Feste Zuordnung der Stripe-Aktionscodes zu Tarifprodukten und optional einem Partner.';

alter table public.billing_promotions
  enable row level security;

alter table public.billing_promotions
  add constraint billing_promotions_cents_off_check check (cents_off > 0);

alter table public.billing_promotions
  add constraint billing_promotions_check check (num_nonnulls(percent_off, cents_off) = 1 and (not active or stripe_code_id is not null));

alter table public.billing_promotions
  add constraint billing_promotions_code_check check (code ~ '^[A-Z0-9-]{3,40}$'::text);

alter table public.billing_promotions
  add constraint billing_promotions_code_key unique (code);

alter table public.billing_promotions
  add constraint billing_promotions_duration_months_check check (duration_months >= 0 and duration_months <= 36);

alter table public.billing_promotions
  add constraint billing_promotions_percent_off_check check (percent_off >= 1 and percent_off <= 99);

alter table public.billing_promotions
  add constraint billing_promotions_pkey primary key (id);

alter table public.billing_promotions
  add constraint billing_promotions_redemption_limit_check check (redemption_limit > 0);

alter table public.billing_promotions
  add constraint billing_promotions_request_id_key unique (request_id);

alter table public.billing_promotions
  add constraint billing_promotions_stripe_code_id_key unique (stripe_code_id);

grant insert, select, update on public.billing_promotions to service_role;

create index billing_promotions_partner_idx on public.billing_promotions (partner_id);

create policy "Rabattcodes delete nur serverseitig" on public.billing_promotions
  for delete
  to anon, authenticated
  using (false);

create policy "Rabattcodes insert nur serverseitig" on public.billing_promotions
  for insert
  to anon, authenticated
  with check (false);

create policy "Rabattcodes select nur serverseitig" on public.billing_promotions
  for select
  to anon, authenticated
  using (false);

create policy "Rabattcodes update nur serverseitig" on public.billing_promotions
  for update
  to anon, authenticated
  using (false)
  with check (false);

create table public.customer_extras (
  id         bigint                   generated always as identity not null,
  request_id uuid                     not null,
  account_id uuid                     not null,
  kind       text                     not null,
  quantity   integer                  not null,
  expires_at timestamp with time zone,
  note       text                     not null,
  created_by uuid                     not null,
  created_at timestamp with time zone default now() not null
);

comment on table public.customer_extras is 'Zusätzliche kostenlose Kontingente und interne Notizen. Vertragliche Leistungen bleiben unverändert.';

alter table public.customer_extras
  enable row level security;

alter table public.customer_extras
  add constraint customer_extras_account_id_fkey foreign key (account_id) references auth.users(id) on delete cascade;

alter table public.customer_extras
  add constraint customer_extras_check check (kind = 'note'::text and quantity = 0 or kind <> 'note'::text and quantity > 0);

alter table public.customer_extras
  add constraint customer_extras_kind_check check (kind = any (array['cloud'::text, 'credits'::text, 'note'::text]));

alter table public.customer_extras
  add constraint customer_extras_note_check check (length(note) <= 500);

alter table public.customer_extras
  add constraint customer_extras_pkey primary key (id);

alter table public.customer_extras
  add constraint customer_extras_request_id_key unique (request_id);

grant insert, select on public.customer_extras to service_role;

create index customer_extras_account_idx on public.customer_extras (account_id, kind);

create policy "Extras delete nur serverseitig" on public.customer_extras
  for delete
  to anon, authenticated
  using (false);

create policy "Extras insert nur serverseitig" on public.customer_extras
  for insert
  to anon, authenticated
  with check (false);

create policy "Extras select nur serverseitig" on public.customer_extras
  for select
  to anon, authenticated
  using (false);

create policy "Extras update nur serverseitig" on public.customer_extras
  for update
  to anon, authenticated
  using (false)
  with check (false);

create table public.membership_receipts (
  id              bigint                   generated always as identity not null,
  account_id      uuid                     not null,
  subscription_id text                     not null,
  invoice_id      text                     not null,
  payment_intents text[]                   not null,
  paid_at         timestamp with time zone not null,
  paid_cents      integer                  not null,
  discount_cents  integer                  not null,
  first_order     boolean                  not null,
  stripe_code_id  text,
  partner_id      bigint,
  reward_cents    integer,
  recurring       boolean,
  hold_days       integer
);

comment on table public.membership_receipts is 'Bezahlte Tarifrechnungen mit einmalig festgehaltenen Konditionen des Erstkaufs.';

alter table public.membership_receipts
  enable row level security;

alter table public.membership_receipts
  add constraint membership_receipts_check check (partner_id is null or first_order and num_nonnulls(reward_cents, recurring, hold_days) = 3);

alter table public.membership_receipts
  add constraint membership_receipts_discount_cents_check check (discount_cents >= 0);

alter table public.membership_receipts
  add constraint membership_receipts_invoice_id_fkey foreign key (invoice_id) references public.account_subscription_credit_grants(stripe_invoice_id);

alter table public.membership_receipts
  add constraint membership_receipts_invoice_id_key unique (invoice_id);

alter table public.membership_receipts
  add constraint membership_receipts_paid_cents_check check (paid_cents >= 0);

alter table public.membership_receipts
  add constraint membership_receipts_pkey primary key (id);

grant insert, select on public.membership_receipts to service_role;

create index membership_receipts_account_idx on public.membership_receipts (account_id, subscription_id);

create index membership_receipts_partner_idx on public.membership_receipts (partner_id);

create unique index membership_first_order_idx on public.membership_receipts (account_id)
  where first_order;

create policy "Tarifzahlungen delete nur serverseitig" on public.membership_receipts
  for delete
  to anon, authenticated
  using (false);

create policy "Tarifzahlungen insert nur serverseitig" on public.membership_receipts
  for insert
  to anon, authenticated
  with check (false);

create policy "Tarifzahlungen select nur serverseitig" on public.membership_receipts
  for select
  to anon, authenticated
  using (false);

create policy "Tarifzahlungen update nur serverseitig" on public.membership_receipts
  for update
  to anon, authenticated
  using (false)
  with check (false);

create table public.membership_refunds (
  id             bigint                   generated always as identity not null,
  payment_intent text                     not null,
  recorded_at    timestamp with time zone default now() not null
);

comment on table public.membership_refunds is 'Erstattete Zahlungen sperren die Provision auch bei verspäteten Rechnungsmeldungen.';

alter table public.membership_refunds
  enable row level security;

alter table public.membership_refunds
  add constraint membership_refunds_payment_intent_key unique (payment_intent);

alter table public.membership_refunds
  add constraint membership_refunds_pkey primary key (id);

grant insert, select on public.membership_refunds to service_role;

create policy "Erstattungen delete nur serverseitig" on public.membership_refunds
  for delete
  to anon, authenticated
  using (false);

create policy "Erstattungen insert nur serverseitig" on public.membership_refunds
  for insert
  to anon, authenticated
  with check (false);

create policy "Erstattungen select nur serverseitig" on public.membership_refunds
  for select
  to anon, authenticated
  using (false);

create policy "Erstattungen update nur serverseitig" on public.membership_refunds
  for update
  to anon, authenticated
  using (false)
  with check (false);

create table public.partner_payouts (
  id             bigint                   generated always as identity not null,
  request_id     uuid                     not null,
  partner_id     bigint                   not null,
  paid_cents     bigint                   not null,
  receipt_ids    bigint[]                 not null,
  correction_ids bigint[]                 not null,
  created_by     uuid                     not null,
  paid_at        timestamp with time zone default now() not null
);

comment on table public.partner_payouts is 'Manuell bestätigte Auszahlungen mit unveränderlichen Rechnungs- und Korrekturposten.';

alter table public.partner_payouts
  enable row level security;

alter table public.partner_payouts
  add constraint partner_payouts_paid_cents_check check (paid_cents > 0);

alter table public.partner_payouts
  add constraint partner_payouts_pkey primary key (id);

alter table public.partner_payouts
  add constraint partner_payouts_request_id_key unique (request_id);

grant insert, select on public.partner_payouts to service_role;

create index partner_payouts_partner_idx on public.partner_payouts (partner_id);

create policy "Auszahlungen delete nur serverseitig" on public.partner_payouts
  for delete
  to anon, authenticated
  using (false);

create policy "Auszahlungen insert nur serverseitig" on public.partner_payouts
  for insert
  to anon, authenticated
  with check (false);

create policy "Auszahlungen select nur serverseitig" on public.partner_payouts
  for select
  to anon, authenticated
  using (false);

create policy "Auszahlungen update nur serverseitig" on public.partner_payouts
  for update
  to anon, authenticated
  using (false)
  with check (false);

create table public.referral_partners (
  id           bigint                   generated always as identity not null,
  name         text                     not null,
  handle       text                     not null,
  reward_cents integer                  not null,
  recurring    boolean                  not null,
  hold_days    integer                  default 14 not null,
  created_by   uuid                     not null,
  created_at   timestamp with time zone default now() not null
);

comment on table public.referral_partners is 'Werbepartner mit vereinbarter Provision je Neukunde oder bezahltem Tarifmonat.';

alter table public.referral_partners
  enable row level security;

alter table public.referral_partners
  add constraint referral_partners_handle_check check (handle ~ '^[a-z0-9._-]{1,50}$'::text);

alter table public.referral_partners
  add constraint referral_partners_handle_key unique (handle);

alter table public.referral_partners
  add constraint referral_partners_hold_days_check check (hold_days >= 0 and hold_days <= 365);

alter table public.referral_partners
  add constraint referral_partners_name_check check (length(name) >= 1 and length(name) <= 80);

alter table public.referral_partners
  add constraint referral_partners_pkey primary key (id);

alter table public.billing_promotions
  add constraint billing_promotions_partner_id_fkey foreign key (partner_id) references public.referral_partners(id);

alter table public.membership_receipts
  add constraint membership_receipts_partner_id_fkey foreign key (partner_id) references public.referral_partners(id);

alter table public.partner_payouts
  add constraint partner_payouts_partner_id_fkey foreign key (partner_id) references public.referral_partners(id);

alter table public.referral_partners
  add constraint referral_partners_reward_cents_check check (reward_cents >= 1 and reward_cents <= 1000000);

grant insert, select, update on public.referral_partners to service_role;

create policy "Partner delete nur serverseitig" on public.referral_partners
  for delete
  to anon, authenticated
  using (false);

create policy "Partner insert nur serverseitig" on public.referral_partners
  for insert
  to anon, authenticated
  with check (false);

create policy "Partner select nur serverseitig" on public.referral_partners
  for select
  to anon, authenticated
  using (false);

create policy "Partner update nur serverseitig" on public.referral_partners
  for update
  to anon, authenticated
  using (false)
  with check (false);

create view public.partner_commissions with (security_invoker=true) as select r.id,
    r.account_id,
    r.paid_at,
    r.invoice_id,
    r.paid_cents,
    first.partner_id,
    first.stripe_code_id,
    first.reward_cents,
    r.first_order,
    first.recurring,
    (r.paid_at + ((first.hold_days)::double precision * '24:00:00'::interval)) as available_at,
        case
            when (refund.id is not null) then
            case
                when ((paid.id is not null) and (corrected.id is null)) then 'correction'::text
                else 'refunded'::text
            end
            when (paid.id is not null) then 'paid'::text
            when ((r.paid_at + ((first.hold_days)::double precision * '24:00:00'::interval)) <= now()) then 'ready'::text
            else 'waiting'::text
        end as state
   from ((((public.membership_receipts first
     join public.membership_receipts r on (((r.account_id = first.account_id) and (r.subscription_id = first.subscription_id) and (r.first_order or first.recurring))))
     left join lateral ( select f.id
           from public.membership_refunds f
          where (f.payment_intent = any (r.payment_intents))
         limit 1) refund on (true))
     left join public.partner_payouts paid on (((paid.partner_id = first.partner_id) and (r.id = any (paid.receipt_ids)))))
     left join public.partner_payouts corrected on (((corrected.partner_id = first.partner_id) and (r.id = any (corrected.correction_ids)))))
  where (first.first_order and (first.partner_id is not null) and (first.paid_cents > 0) and (r.paid_cents > 0));

grant all on public.partner_commissions to service_role;

-- Explizite Rechte einschließlich der bestehenden Standardrollen aus dem deklarativen Schema.
revoke all on public.referral_partners from public,anon,authenticated,service_role;
grant select,insert,update on public.referral_partners to service_role;
revoke all on public.billing_promotions from public,anon,authenticated,service_role;
grant select,insert,update on public.billing_promotions to service_role;
revoke all on public.membership_receipts from public,anon,authenticated,service_role;
grant select,insert on public.membership_receipts to service_role;
revoke all on public.membership_refunds from public,anon,authenticated,service_role;
grant select,insert on public.membership_refunds to service_role;
revoke all on public.partner_payouts from public,anon,authenticated,service_role;
grant select,insert on public.partner_payouts to service_role;
revoke all on public.customer_extras from public,anon,authenticated,service_role;
grant select,insert on public.customer_extras to service_role;
revoke all on public.partner_commissions from public,anon,authenticated;
grant select on public.partner_commissions to service_role;
revoke all on function public.partner_report(uuid) from public,anon,authenticated;
grant execute on function public.partner_report(uuid) to service_role;
revoke all on function public.confirm_partner_payout(uuid,bigint,uuid,bigint,bigint[]) from public,anon,authenticated;
grant execute on function public.confirm_partner_payout(uuid,bigint,uuid,bigint,bigint[]) to service_role;
revoke all on function public.grant_customer_extra(uuid,uuid,uuid,text,integer,timestamptz,text) from public,anon,authenticated;
grant execute on function public.grant_customer_extra(uuid,uuid,uuid,text,integer,timestamptz,text) to service_role;
