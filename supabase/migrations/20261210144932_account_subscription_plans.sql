-- Kontoweite Pakete, zeitanteilige Upgrades, periodische Credits und getrennte Proxyplätze.
-- Betroffen: cloud_beta_subscriptions, marketplace_cloud_setups, workspace_licenses,
-- private Wechsel-/Creditbuchungen und ihre berechtigten RPCs.
-- Erzeugt mit Supabase CLI pg-delta aus vollständig angewandter Historie und
-- den deklarativen Schemadateien; anschließend mit pgFormatter formatiert.

set local check_function_bodies = off;

drop view "public"."sniper_active_feed_sources";

drop view "public"."sniper_needed_feed_sources";

drop function "public"."marketplace_cloud_actor_limit_reached" (uuid, uuid);

create table "public"."account_subscription_changes" (
    "id" uuid not null default gen_random_uuid (),
    "account_id" uuid not null,
    "booking_id" bigint not null,
    "expected_revision" bigint not null,
    "details" jsonb not null,
    "status" text not null default 'quoted'::text,
    "expires_at" timestamp with time zone not null,
    "invoice_id" text,
    "schedule_id" text,
    "created_at" timestamp with time zone not null default now(),
    "updated_at" timestamp with time zone not null default now(),
    constraint "account_subscription_changes_details_check" check ((jsonb_typeof(details) = 'object'::text)),
    constraint "account_subscription_changes_invoice_id_key" unique (invoice_id),
    constraint "account_subscription_changes_pkey" primary key (id),
    constraint "account_subscription_changes_schedule_id_key" unique (schedule_id),
    constraint "account_subscription_changes_status_check" check ((status = any (array['quoted'::text, 'processing'::text, 'pending_payment'::text, 'applied'::text, 'scheduled'::text, 'failed'::text, 'expired'::text, 'canceled'::text])))
);

alter table "public"."account_subscription_changes" enable row level security;

revoke all on table "public"."account_subscription_changes" from "anon", "authenticated";

create table "public"."account_subscription_credit_grants" (
    "id" bigint generated always as identity not null,
    "booking_id" bigint not null,
    "stripe_invoice_id" text not null,
    "change_id" uuid,
    "period_start" timestamp with time zone not null,
    "period_end" timestamp with time zone not null,
    "plan_key" text not null,
    "credits" integer not null,
    "kind" text not null,
    "created_at" timestamp with time zone not null default now(),
    constraint "account_subscription_credit_grants_change_id_key" unique (change_id),
    constraint "account_subscription_credit_grants_check" check ((period_end > period_start)),
    constraint "account_subscription_credit_grants_credits_check" check ((credits >= 0)),
    constraint "account_subscription_credit_grants_kind_check" check ((kind = any (array['renewal'::text, 'upgrade'::text, 'legacy'::text]))),
    constraint "account_subscription_credit_grants_pkey" primary key (id),
    constraint "account_subscription_credit_grants_plan_key_check" check ((plan_key = any (array['beta'::text, 'standard'::text, 'pro'::text, 'ultra'::text]))),
    constraint "account_subscription_credit_grants_stripe_invoice_id_key" unique (stripe_invoice_id)
);

alter table "public"."account_subscription_credit_grants" enable row level security;

revoke all on table "public"."account_subscription_credit_grants" from "anon", "authenticated";

alter table "public"."cloud_beta_subscriptions"
    add column "plan_key" text not null default 'beta'::text;

alter table "public"."cloud_beta_subscriptions"
    add column "addon_seats" integer;

alter table "public"."cloud_beta_subscriptions"
    add column "period_credit_granted" integer;

alter table "public"."cloud_beta_subscriptions"
    add column "first_paid_at" timestamp with time zone;

alter table "public"."cloud_beta_subscriptions"
    add column "scheduled_plan_key" text;

alter table "public"."cloud_beta_subscriptions"
    add column "legacy_workspace_id" uuid;

alter table "public"."cloud_beta_subscriptions"
    add column "legacy_price_id" text;

alter table "public"."cloud_beta_subscriptions"
    add column "pilot_operation_id" uuid;

alter table "public"."cloud_beta_subscriptions"
    add column "pilot_operation_started_at" timestamp with time zone;

alter table "public"."cloud_beta_subscriptions"
    add column "pilot_operation_details" jsonb;

alter table "public"."marketplace_cloud_setups"
    add column "subscription_slot_type" text;

alter table "public"."workspace_licenses"
    add column "account_subscription_id" bigint;

revoke all on sequence "public"."account_subscription_credit_grants_id_seq"
    from "anon";

create or replace function public.account_beta_checkout_capacity (p_actor uuid)
    returns integer
    language sql
    stable
    set search_path to ''
    as $function$
  with booking as (select id from public.cloud_beta_subscriptions where account_id = p_actor)
  select coalesce(sum(greatest(0,10-(select count(*) from public.marketplace_cloud_setups setup
    where setup.workspace_id = member.workspace_id and setup.state <> 'cancelled'
      and setup.cloud_subscription_id is distinct from (select id from booking)))),0)::integer
  from public.workspace_members member join public.workspaces workspace on workspace.id = member.workspace_id
  left join public.workspace_licenses license on license.workspace_id = workspace.id
  left join public.beta_applications application on application.id = license.beta_application_id
  where member.user_id = p_actor and member.role = 'owner' and workspace.archived_at is null
    and coalesce(license.status,'active') not in ('pending','suspended') and application.revoked_at is null;
$function$
;
    create or replace function public.account_beta_checkout_claim (p_actor uuid, p_seats integer)
        returns public.cloud_beta_subscriptions
        language plpgsql
        set search_path to '' as $function$
begin
  if p_seats is null or p_seats < 1 or not public.account_subscription_checkout_eligible(p_actor,'beta') then
    raise exception 'Kein buchbarer Beta-Zugang' using errcode = '42501';
  end if;
  return public.account_subscription_checkout_claim(p_actor,'beta',p_seats-1);
end;
$function$;
        create or replace function public.account_beta_credit_balance (p_actor uuid, p_workspace uuid)
            returns jsonb
            language sql
            stable
            set search_path to '' as $function$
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
$function$;
            create or replace function public.account_beta_license (p_actor uuid)
                returns jsonb
                language sql
                stable
                set search_path to '' as $function$
  with licenses as (
    select license.ends_at from public.workspace_members member
    join public.workspaces workspace on workspace.id = member.workspace_id
    join public.workspace_licenses license on license.workspace_id = workspace.id
    left join public.beta_applications application on application.id = license.beta_application_id
    where member.user_id = p_actor and member.role = 'owner' and workspace.archived_at is null
      and license.access_source = 'beta' and license.status = 'active' and license.ended_at is null
      and license.starts_at <= now() and license.ends_at > now() and application.revoked_at is null
  )
  select jsonb_build_object('access',count(*) > 0,'eligible',count(*) > 0,'endsAt',max(ends_at)) from licenses;
$function$;
                create or replace function public.account_beta_status (p_actor uuid)
                    returns jsonb
                    language sql
                    stable
                    set search_path to '' as $function$
  select jsonb_build_object('eligible',public.account_subscription_checkout_eligible(p_actor,'standard'),
    'betaEligible',public.account_subscription_checkout_eligible(p_actor,'beta'),
    'betaEndsAt',public.account_beta_license(p_actor)->'endsAt',
    'capacity',public.account_beta_checkout_capacity(p_actor),'paid',coalesce(public.account_beta_has_access(booking),false),
    'seats',coalesce(booking.seats,0),'used',public.account_beta_used(booking.id),
    'status',booking.subscription_status,'paidFrom',booking.paid_from,'paidUntil',booking.paid_until,
    'cancelsAt',booking.cancels_at,'hasCustomer',booking.customer_id is not null,
    'planKey',booking.plan_key,'includedSeats',coalesce((public.account_subscription_plan(booking.plan_key)->>'includedSeats')::integer,0),
    'addonSeats',coalesce(booking.addon_seats,greatest(0,booking.seats-1),0),
    'includedUsed',counts.included_used,'addonUsed',counts.addon_used,
    'scheduledPlanKey',booking.scheduled_plan_key,
    'capacityBlocked',coalesce(counts.included_used > (public.account_subscription_plan(booking.plan_key)->>'includedSeats')::integer
      or counts.addon_used > coalesce(booking.addon_seats,greatest(0,booking.seats-1))
      or (booking.plan_key in ('beta','standard') and public.account_subscription_active_workspaces(p_actor) > 1),false),
    'pendingChangeId',pending.id,'pendingChangeStatus',pending.status)
  from (values(1)) x(n) left join public.cloud_beta_subscriptions booking on booking.account_id = p_actor
  cross join lateral public.account_subscription_slot_counts(booking.id) counts
  left join lateral (select c.id,c.status from public.account_subscription_changes c where c.booking_id = booking.id
    and c.status in ('processing','pending_payment','scheduled') order by c.created_at desc limit 1) pending on true;
$function$;
                    create or replace function public.account_subscription_active_workspaces (p_actor uuid)
                        returns integer
                        language sql
                        stable
                        set search_path to '' as $function$
  select count(*)::integer from public.workspace_members member
  join public.workspaces workspace on workspace.id = member.workspace_id
  where member.user_id = p_actor and member.role = 'owner' and workspace.archived_at is null;
$function$;
                        revoke all on function "public"."account_subscription_active_workspaces" (uuid) from PUBLIC, "anon", "authenticated";
                        create or replace function public.account_subscription_adopt_pilot (p_actor uuid, p_booking_id bigint, p_revision bigint, p_subscription_id text, p_customer_id text, p_price_id text, p_paid_from timestamp with time zone, p_paid_until timestamp with time zone, p_invoice_id text)
                            returns public.cloud_beta_subscriptions
                            language plpgsql
                            set search_path to '' as $function$
declare booking public.cloud_beta_subscriptions; pilot jsonb;
begin
  perform pg_catalog.pg_advisory_xact_lock(91731,1);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_actor::text,596));
  select * into strict booking from public.cloud_beta_subscriptions where id = p_booking_id for update;
  if booking.account_id = p_actor and booking.legacy_workspace_id is not null
    and booking.subscription_id = p_subscription_id and booking.customer_id = p_customer_id
    and booking.legacy_price_id = p_price_id then return booking; end if;
  perform 1 from public.workspaces where id = booking.workspace_id for update;
  pilot := public.account_subscription_pilot_status(p_actor);
  if pilot->>'state' is distinct from 'adoptable' or (pilot->>'bookingId')::bigint is distinct from booking.id
    or booking.revision is distinct from p_revision or booking.pilot_operation_id is not null
    or booking.subscription_id is distinct from p_subscription_id or booking.customer_id is distinct from p_customer_id
    or coalesce(p_price_id,'') = '' or coalesce(p_invoice_id,'') = '' or p_paid_from is null or p_paid_until is null
    or p_paid_from > now() or p_paid_until <= now() or p_paid_until <= p_paid_from
    or p_paid_until is distinct from booking.paid_until then
    raise exception 'Das bestehende Cloud-Abo kann gerade nicht übernommen werden.' using errcode = 'P5102';
  end if;
  insert into public.account_subscription_credit_grants(booking_id,stripe_invoice_id,period_start,period_end,plan_key,credits,kind)
    values(booking.id,p_invoice_id,p_paid_from,p_paid_until,'beta',250,'legacy');
  update public.cloud_beta_subscriptions set legacy_workspace_id = workspace_id,workspace_id = null,account_id = p_actor,
    legacy_price_id = p_price_id,plan_key = 'beta',seats = 1,addon_seats = 0,
    paid_from = p_paid_from,paid_until = p_paid_until,period_credit_granted = 250,
    first_paid_at = coalesce(first_paid_at,p_paid_from),revision = revision+1,reconciled_at = now()
    where id = booking.id returning * into booking;
  booking := public.account_subscription_prepare(booking.id);
  return booking;
end;
$function$;
                            revoke all on function "public"."account_subscription_adopt_pilot" (uuid, bigint, bigint, text, text, text, timestamp WITH time zone, timestamp WITH time zone, text) from PUBLIC, "anon", "authenticated";
                            create or replace function public.account_subscription_apply (p_actor uuid, p_revision bigint, p_subscription_id text, p_status text, p_cancels_at timestamp with time zone, p_plan_key text, p_paid_from timestamp with time zone, p_paid_until timestamp with time zone, p_invoice_id text, p_change_id uuid default null::uuid, p_proration_at timestamp with time zone default null::timestamp with time zone, p_addon_seats integer default 0)
                                returns public.cloud_beta_subscriptions
                                language plpgsql
                                set search_path to '' as $function$
declare
  booking public.cloud_beta_subscriptions; change public.account_subscription_changes;
  prior public.account_subscription_credit_grants; plan jsonb; added integer := 0; grant_kind text;
begin
  perform pg_catalog.pg_advisory_xact_lock(91731,1);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_actor::text,596));
  select * into strict booking from public.cloud_beta_subscriptions where account_id = p_actor for update;
  if p_invoice_id is not null then
    select * into prior from public.account_subscription_credit_grants where stripe_invoice_id = p_invoice_id;
    if found then
      if prior.booking_id <> booking.id then raise exception 'Rechnung gehört zu einem anderen Konto' using errcode = '42501'; end if;
      if booking.revision <> p_revision then return booking; end if;
      p_invoice_id := null;
      p_change_id := null;
    end if;
  end if;
  if booking.revision <> p_revision then raise exception 'Buchungsstand erneut abrufen' using errcode = '40001'; end if;
  if p_subscription_id is null or (booking.subscription_id is not null and booking.subscription_id <> p_subscription_id)
    or p_status not in ('incomplete','incomplete_expired','trialing','active','past_due','canceled','unpaid','paused') then
    raise exception 'Ungültiger Abostand' using errcode = '22023';
  end if;
  booking := public.account_subscription_prepare(booking.id);
  if p_invoice_id is not null then
    plan := public.account_subscription_plan(p_plan_key);
    if plan is null or p_paid_from is null or p_paid_until is null or not isfinite(p_paid_from) or not isfinite(p_paid_until)
      or p_paid_until <= p_paid_from or p_addon_seats is null or p_addon_seats < 0 or p_addon_seats > 99998 then
      raise exception 'Ungültige bezahlte Periode' using errcode = '22023';
    end if;
    if p_change_id is not null then
      select * into strict change from public.account_subscription_changes
        where id = p_change_id and booking_id = booking.id and account_id = p_actor for update;
      if change.status not in ('processing','pending_payment')
        or change.details->>'sourcePlanKey' <> booking.plan_key or change.details->>'targetPlanKey' <> p_plan_key
        or (change.invoice_id is not null and change.invoice_id <> p_invoice_id)
        or p_paid_from is distinct from booking.paid_from or p_paid_until is distinct from booking.paid_until
        or p_proration_at is null or p_proration_at < p_paid_from or p_proration_at >= p_paid_until
        or p_proration_at is distinct from to_timestamp((change.details->>'prorationDate')::double precision)
        or (plan->>'rank')::integer <= (public.account_subscription_plan(booking.plan_key)->>'rank')::integer
        or p_addon_seats <> booking.addon_seats then
        raise exception 'Bezahlter Paketwechsel passt nicht zur Preisvorschau' using errcode = '22023';
      end if;
      added := floor(((plan->>'credits')::integer-(public.account_subscription_plan(booking.plan_key)->>'credits')::integer)::numeric
        * extract(epoch from (p_paid_until-p_proration_at)) / extract(epoch from (p_paid_until-p_paid_from)))::integer;
      grant_kind := 'upgrade';
      booking.period_credit_granted := coalesce(booking.period_credit_granted,
        (public.account_subscription_plan(booking.plan_key)->>'credits')::integer)+added;
    elsif booking.paid_from is null or (p_paid_from >= booking.paid_until and p_paid_until > booking.paid_until) then
      added := (plan->>'credits')::integer;
      grant_kind := 'renewal';
      booking.period_credit_granted := added;
      booking.paid_from := p_paid_from;
      booking.paid_until := p_paid_until;
    elsif p_paid_from = booking.paid_from and p_paid_until = booking.paid_until and p_plan_key = booking.plan_key then
      grant_kind := 'legacy';
      booking.period_credit_granted := coalesce(booking.period_credit_granted,(plan->>'credits')::integer);
    elsif p_paid_until <= booking.paid_until then
      grant_kind := null;
    else
      raise exception 'Die bezahlte Periode überschneidet sich mit bestehendem Guthaben' using errcode = '22023';
    end if;
    if grant_kind is not null then
      insert into public.account_subscription_credit_grants(booking_id,stripe_invoice_id,change_id,period_start,period_end,plan_key,credits,kind)
        values(booking.id,p_invoice_id,p_change_id,p_paid_from,p_paid_until,p_plan_key,added,grant_kind);
      booking.plan_key := p_plan_key;
      booking.addon_seats := p_addon_seats;
      booking.seats := (plan->>'includedSeats')::integer+p_addon_seats;
      booking.first_paid_at := coalesce(booking.first_paid_at,p_paid_from);
      if p_change_id is not null then
        update public.account_subscription_changes set status = 'applied',invoice_id = p_invoice_id,updated_at = now() where id = p_change_id;
      elsif grant_kind = 'renewal' then
        update public.account_subscription_changes set
          status = case when details->>'targetPlanKey' = p_plan_key then 'applied' else 'failed' end,
          invoice_id = case when details->>'targetPlanKey' = p_plan_key then p_invoice_id else invoice_id end,updated_at = now()
          where booking_id = booking.id and status in ('scheduled','processing')
            and (public.account_subscription_plan(details->>'targetPlanKey')->>'rank')::integer
              < (public.account_subscription_plan(details->>'sourcePlanKey')->>'rank')::integer
            and (details->>'periodEnd')::timestamptz <= p_paid_from;
        booking.scheduled_plan_key := null;
      end if;
    end if;
  end if;
  if p_status in ('canceled','incomplete_expired') then
    update public.account_subscription_changes set status = 'canceled',updated_at = now()
      where booking_id = booking.id and status in ('processing','pending_payment','scheduled');
    booking.scheduled_plan_key := null;
  end if;
  update public.cloud_beta_subscriptions set subscription_id = p_subscription_id,subscription_status = p_status,
    cancels_at = p_cancels_at,reconciled_at = now(),revision = revision+1,
    plan_key = booking.plan_key,addon_seats = booking.addon_seats,seats = booking.seats,
    paid_from = booking.paid_from,paid_until = booking.paid_until,period_credit_granted = booking.period_credit_granted,
    first_paid_at = coalesce(booking.first_paid_at,booking.paid_from),
    scheduled_plan_key = booking.scheduled_plan_key where id = booking.id returning * into booking;
  return booking;
end;
$function$;
                                revoke all on function "public"."account_subscription_apply" (uuid, bigint, text, text, timestamp WITH time zone, text, timestamp WITH time zone, timestamp WITH time zone, text, uuid, timestamp WITH time zone, integer) from PUBLIC, "anon", "authenticated";
                                create or replace function public.account_subscription_change_claim (p_actor uuid, p_change_id uuid)
                                    returns public.account_subscription_changes
                                    language plpgsql
                                    set search_path to '' as $function$
declare booking public.cloud_beta_subscriptions; change public.account_subscription_changes;
begin
  perform pg_catalog.pg_advisory_xact_lock(91731,1);
  select * into strict booking from public.cloud_beta_subscriptions where account_id = p_actor for update;
  select * into strict change from public.account_subscription_changes where id = p_change_id and account_id = p_actor and booking_id = booking.id for update;
  if change.status in ('processing','pending_payment','scheduled','applied') then return change; end if;
  if change.status <> 'quoted' or change.expires_at <= now() then raise exception 'Preisvorschau abgelaufen' using errcode = '55000'; end if;
  if booking.revision <> change.expected_revision then raise exception 'Buchungsstand erneut abrufen' using errcode = '40001'; end if;
  booking := public.account_subscription_prepare(booking.id);
  perform public.account_subscription_validate_change(booking,change.details->>'targetPlanKey');
  if exists(select 1 from public.account_subscription_changes c where c.account_id = p_actor and c.id <> change.id
    and c.status in ('processing','pending_payment','scheduled')) then
    raise exception 'Ein Paketwechsel ist bereits in Bearbeitung' using errcode = '55000';
  end if;
  update public.account_subscription_changes set status = 'processing',updated_at = now()
    where id = change.id returning * into change;
  return change;
end;
$function$;
                                    revoke all on function "public"."account_subscription_change_claim" (uuid, uuid) from PUBLIC, "anon", "authenticated";
                                    create or replace function public.account_subscription_change_create (p_actor uuid, p_booking_id bigint, p_expected_revision bigint, p_details jsonb)
                                        returns public.account_subscription_changes
                                        language plpgsql
                                        set search_path to '' as $function$
declare booking public.cloud_beta_subscriptions; change public.account_subscription_changes; expires timestamptz; proration timestamptz;
begin
  perform pg_catalog.pg_advisory_xact_lock(91731,1);
  select * into strict booking from public.cloud_beta_subscriptions where id = p_booking_id and account_id = p_actor for update;
  if booking.revision <> p_expected_revision then raise exception 'Buchungsstand erneut abrufen' using errcode = '40001'; end if;
  booking := public.account_subscription_prepare(booking.id);
  perform public.account_subscription_validate_change(booking,p_details->>'targetPlanKey');
  expires := (p_details->>'expiresAt')::timestamptz;
  proration := to_timestamp((p_details->>'prorationDate')::double precision);
  if jsonb_typeof(p_details) <> 'object' or p_details->>'sourcePlanKey' is distinct from booking.plan_key
    or p_details->>'subscriptionId' is distinct from booking.subscription_id
    or (p_details->>'periodStart')::timestamptz is distinct from booking.paid_from
    or (p_details->>'periodEnd')::timestamptz is distinct from booking.paid_until
    or expires is null or not isfinite(expires) or expires <= now() or expires > now()+interval '1 hour'
    or proration is null or proration < booking.paid_from or proration >= booking.paid_until then
    raise exception 'Ungültige Preisvorschau' using errcode = '22023';
  end if;
  if exists(select 1 from public.account_subscription_changes c where c.account_id = p_actor
    and c.status in ('processing','pending_payment','scheduled')) then
    raise exception 'Ein Paketwechsel ist bereits in Bearbeitung' using errcode = '55000';
  end if;
  insert into public.account_subscription_changes(account_id,booking_id,expected_revision,details,expires_at)
    values(p_actor,booking.id,booking.revision,p_details,expires) returning * into change;
  return change;
end;
$function$;
                                        revoke all on function "public"."account_subscription_change_create" (uuid, bigint, bigint, jsonb) from PUBLIC, "anon", "authenticated";
                                        create or replace function public.account_subscription_change_update (p_change_id uuid, p_status text, p_invoice_id text default null::text, p_schedule_id text default null::text)
                                            returns public.account_subscription_changes
                                            language plpgsql
                                            set search_path to '' as $function$
declare booking public.cloud_beta_subscriptions; change public.account_subscription_changes;
begin
  perform pg_catalog.pg_advisory_xact_lock(91731,1);
  select booking_row.* into strict booking from public.cloud_beta_subscriptions booking_row
    join public.account_subscription_changes c on c.booking_id = booking_row.id where c.id = p_change_id for update of booking_row;
  select * into strict change from public.account_subscription_changes where id = p_change_id for update;
  if change.status = 'applied' and (p_invoice_id is null or p_invoice_id = change.invoice_id) then return change; end if;
  if change.status = p_status then
    if (change.invoice_id is not null and p_invoice_id is not null and change.invoice_id <> p_invoice_id)
      or (change.schedule_id is not null and p_schedule_id is not null and change.schedule_id <> p_schedule_id) then
      raise exception 'Wechselreferenz bereits verwendet' using errcode = '22023';
    end if;
    update public.account_subscription_changes set invoice_id = coalesce(invoice_id,p_invoice_id),
      schedule_id = coalesce(schedule_id,p_schedule_id),updated_at = now() where id = change.id returning * into change;
    return change;
  end if;
  if change.status in ('applied','canceled','failed','expired') or p_status not in ('pending_payment','scheduled','failed','expired','canceled')
    or (p_status in ('pending_payment','scheduled') and change.status <> 'processing') then
    raise exception 'Ungültiger Wechselstatus' using errcode = '22023';
  end if;
  if p_status = 'scheduled' then
    if p_schedule_id is null or (public.account_subscription_plan(change.details->>'targetPlanKey')->>'rank')::integer
      >= (public.account_subscription_plan(booking.plan_key)->>'rank')::integer then
      raise exception 'Ungültiger vorgemerkter Paketwechsel' using errcode = '22023';
    end if;
    update public.cloud_beta_subscriptions set scheduled_plan_key = change.details->>'targetPlanKey',revision = revision+1 where id = booking.id;
  elsif change.status = 'scheduled' and p_status = 'canceled' then
    update public.cloud_beta_subscriptions set scheduled_plan_key = null,revision = revision+1 where id = booking.id;
  end if;
  update public.account_subscription_changes set status = p_status,
    invoice_id = coalesce(p_invoice_id,invoice_id),schedule_id = coalesce(p_schedule_id,schedule_id),updated_at = now()
    where id = change.id returning * into change;
  return change;
end;
$function$;
                                            revoke all on function "public"."account_subscription_change_update" (uuid, text, text, text) from PUBLIC, "anon", "authenticated";
                                            create or replace function public.account_subscription_checkout_claim (p_actor uuid, p_plan_key text, p_addon_seats integer default 0)
                                                returns public.cloud_beta_subscriptions
                                                language plpgsql
                                                set search_path to '' as $function$
declare booking public.cloud_beta_subscriptions; plan jsonb; total integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(91731,1);
  if public.account_subscription_pilot_status(p_actor)->>'state' <> 'none' then
    raise exception 'Dein bestehendes Cloud-Abo muss vor einer neuen Buchung zugeordnet werden.' using errcode = 'P5102';
  end if;
  plan := public.account_subscription_plan(p_plan_key);
  if plan is null or p_addon_seats is null or p_addon_seats < 0 or p_addon_seats > 99998
    or not public.account_subscription_checkout_eligible(p_actor,p_plan_key) then
    raise exception 'Kein buchbarer Zugang' using errcode = '42501';
  end if;
  total := (plan->>'includedSeats')::integer + p_addon_seats;
  select * into booking from public.cloud_beta_subscriptions where account_id = p_actor for update;
  if booking.subscription_status = 'checkout_pending' then return booking; end if;
  if booking.id is not null and booking.subscription_status not in ('available','canceled','incomplete_expired') then
    raise exception 'Abo vorhanden' using errcode = '55000';
  end if;
  if booking.id is not null and public.account_beta_used(booking.id) > 0 then
    raise exception 'Freigabe vorheriger Plätze ausstehend' using errcode = '55000';
  end if;
  if (select coalesce(sum(greatest(0,10-(select count(*) from public.marketplace_cloud_setups setup
    where setup.workspace_id = member.workspace_id and setup.state <> 'cancelled'
      and setup.cloud_subscription_id is distinct from booking.id))),0)
    from public.workspace_members member join public.workspaces workspace on workspace.id = member.workspace_id
    left join public.workspace_licenses license on license.workspace_id = workspace.id
    left join public.beta_applications application on application.id = license.beta_application_id
    where member.user_id = p_actor and member.role = 'owner' and workspace.archived_at is null
      and coalesce(license.status,'active') not in ('pending','suspended') and application.revoked_at is null) < total then
    raise exception 'Nicht genügend freie Plätze' using errcode = 'P0002';
  end if;
  insert into public.cloud_beta_subscriptions(account_id,seats,addon_seats,plan_key,subscription_status)
    values(p_actor,total,p_addon_seats,p_plan_key,'checkout_pending')
    on conflict(account_id) do update set seats = excluded.seats,addon_seats = excluded.addon_seats,
      plan_key = excluded.plan_key,subscription_status = excluded.subscription_status,
      checkout_attempt = gen_random_uuid(),attempt_started_at = now(),checkout_session_id = null,subscription_id = null,
      first_paid_at = coalesce(public.cloud_beta_subscriptions.first_paid_at,public.cloud_beta_subscriptions.paid_from),
      paid_from = null,paid_until = null,cancels_at = null,reconciled_at = null,period_credit_granted = null,
      scheduled_plan_key = null,revision = public.cloud_beta_subscriptions.revision+1
    returning * into booking;
  return booking;
end;
$function$;
                                                revoke all on function "public"."account_subscription_checkout_claim" (uuid, text, integer) from PUBLIC, "anon", "authenticated";
                                                create or replace function public.account_subscription_checkout_eligible (p_actor uuid, p_plan_key text)
                                                    returns boolean
                                                    language sql
                                                    stable
                                                    set search_path to '' as $function$
  select case when public.account_subscription_plan(p_plan_key) is null then false
    when p_plan_key = 'beta' then coalesce((public.account_beta_license(p_actor)->>'eligible')::boolean,false)
    else exists(select 1 from public.workspace_members member join public.workspaces workspace on workspace.id = member.workspace_id
      left join public.workspace_licenses license on license.workspace_id = workspace.id
      left join public.beta_applications application on application.id = license.beta_application_id
      where member.user_id = p_actor and member.role = 'owner' and workspace.archived_at is null
        and coalesce(license.status,'active') not in ('pending','suspended') and application.revoked_at is null) end;
$function$;
                                                    revoke all on function "public"."account_subscription_checkout_eligible" (uuid, text) from PUBLIC, "anon", "authenticated";
                                                    create or replace function public.account_subscription_new_included_limit (p_booking public.cloud_beta_subscriptions)
                                                        returns integer
                                                        language sql
                                                        stable
                                                        set search_path to '' as $function$
  select least((public.account_subscription_plan(p_booking.plan_key)->>'includedSeats')::integer,
    coalesce((public.account_subscription_plan(p_booking.scheduled_plan_key)->>'includedSeats')::integer,2147483647),
    coalesce((select min((public.account_subscription_plan(c.details->>'targetPlanKey')->>'includedSeats')::integer)
      from public.account_subscription_changes c where c.booking_id = p_booking.id
        and c.status in ('processing','pending_payment','scheduled')),2147483647));
$function$;
                                                        revoke all on function "public"."account_subscription_new_included_limit" (public.cloud_beta_subscriptions) from PUBLIC, "anon", "authenticated";
                                                        create or replace function public.account_subscription_pilot_mutation_claim (p_workspace_id uuid, p_revision bigint, p_operation_id uuid, p_details jsonb)
                                                            returns boolean
                                                            language plpgsql
                                                            set search_path to '' as $function$
declare booking public.cloud_beta_subscriptions;
begin
  perform pg_catalog.pg_advisory_xact_lock(91731,1);
  select * into booking from public.cloud_beta_subscriptions where workspace_id = p_workspace_id for update;
  if booking.id is null or booking.account_id is not null or p_operation_id is null
    or jsonb_typeof(p_details) is distinct from 'object'
    or coalesce(p_details->>'kind','') not in ('cancel','cancel_at_period_end','refund')
    or coalesce(p_details->>'subscriptionId','') = ''
    or (booking.subscription_id is not null and p_details->>'subscriptionId' is distinct from booking.subscription_id) then return false; end if;
  if booking.pilot_operation_id is not null then
    return booking.pilot_operation_id = p_operation_id and booking.pilot_operation_details = p_details;
  end if;
  if booking.revision is distinct from p_revision then return false; end if;
  update public.cloud_beta_subscriptions set pilot_operation_id = p_operation_id,
    pilot_operation_started_at = now(),pilot_operation_details = p_details where id = booking.id;
  return true;
end;
$function$;
                                                            revoke all on function "public"."account_subscription_pilot_mutation_claim" (uuid, bigint, uuid, jsonb) from PUBLIC, "anon", "authenticated";
                                                            create or replace function public.account_subscription_pilot_mutation_release (p_workspace_id uuid, p_operation_id uuid)
                                                                returns void
                                                                language plpgsql
                                                                set search_path to '' as $function$
begin
  perform pg_catalog.pg_advisory_xact_lock(91731,1);
  update public.cloud_beta_subscriptions set pilot_operation_id = null,pilot_operation_started_at = null,pilot_operation_details = null
    where workspace_id = p_workspace_id and account_id is null and pilot_operation_id = p_operation_id;
end;
$function$;
                                                                revoke all on function "public"."account_subscription_pilot_mutation_release" (uuid, uuid) from PUBLIC, "anon", "authenticated";
                                                                create or replace function public.account_subscription_pilot_status (p_actor uuid)
                                                                    returns jsonb
                                                                    language plpgsql
                                                                    stable
                                                                    set search_path to '' as $function$
declare booking public.cloud_beta_subscriptions; candidates integer; reason text;
begin
  select count(*) into candidates from public.cloud_beta_subscriptions subscription
    where subscription.account_id is null and public.account_beta_owns_workspace(p_actor,subscription.workspace_id)
      and (subscription.subscription_status not in ('available','canceled','incomplete_expired')
        or subscription.paid_until > now() or public.account_beta_used(subscription.id) > 0
        or subscription.pilot_operation_id is not null or subscription.pilot_reserved_until > now()
        or (subscription.subscription_status = 'available' and (subscription.customer_id is not null
          or subscription.checkout_session_id is not null or subscription.subscription_id is not null
          or subscription.attempt_started_at > now()-interval '1 hour')));
  if candidates = 0 then return jsonb_build_object('state','none'); end if;
  if candidates > 1 then return jsonb_build_object('state','blocked',
    'reason','Mehrere alte Cloud-Abos müssen vor einer neuen Buchung zugeordnet werden.'); end if;
  select * into booking from public.cloud_beta_subscriptions subscription
    where subscription.account_id is null and public.account_beta_owns_workspace(p_actor,subscription.workspace_id)
      and (subscription.subscription_status not in ('available','canceled','incomplete_expired')
        or subscription.paid_until > now() or public.account_beta_used(subscription.id) > 0
        or subscription.pilot_operation_id is not null or subscription.pilot_reserved_until > now()
        or (subscription.subscription_status = 'available' and (subscription.customer_id is not null
          or subscription.checkout_session_id is not null or subscription.subscription_id is not null
          or subscription.attempt_started_at > now()-interval '1 hour')));
  if exists(select 1 from public.cloud_beta_subscriptions where account_id = p_actor) then
    reason := 'Ein Kontovertrag und ein altes Cloud-Abo müssen zuerst gemeinsam geprüft werden.';
  elsif booking.pilot_operation_id is not null then
    reason := 'Dein bestehendes Cloud-Abo wird noch mit Stripe abgeglichen. Bitte erneut versuchen.';
  elsif exists(select 1 from public.workspace_members where workspace_id = booking.workspace_id and user_id <> p_actor) then
    reason := 'Ein gemeinsam genutztes altes Cloud-Abo muss vor einer neuen Buchung zugeordnet werden.';
  elsif booking.subscription_status <> 'active' or booking.customer_id is null or booking.subscription_id is null
    or booking.paid_until is null or booking.paid_until <= now() or booking.cancels_at is not null or booking.seats <> 1 then
    reason := 'Dein bestehendes Cloud-Abo oder dessen Zahlung muss vor einer neuen Buchung geklärt werden.';
  elsif not public.workspace_access_is_valid(booking.workspace_id)
    or exists(select 1 from public.workspaces where id = booking.workspace_id and archived_at is not null) then
    reason := 'Der Zugang des bisherigen Cloud-Bereichs muss vor der Übernahme geklärt werden.';
  elsif public.account_beta_used(booking.id) > 1 or exists(select 1 from public.marketplace_cloud_setups setup
    where setup.cloud_subscription_id = booking.id and setup.state <> 'cancelled'
      and (setup.workspace_id <> booking.workspace_id or setup.requested_by <> p_actor)) then
    reason := 'Die bestehenden Cloud-Konten müssen vor der Übernahme eindeutig zugeordnet werden.';
  elsif exists(select 1 from public.marketplace_cloud_ip_purchases purchase
    where purchase.workspace_id = booking.workspace_id and purchase.state in ('submitting','ordered')
      and not exists(select 1 from public.marketplace_cloud_setups setup
        where (setup.workspace_id,setup.requested_by,setup.request_id) = (purchase.workspace_id,purchase.requested_by,purchase.request_id))) then
    reason := 'Eine Cloud-Einrichtung läuft noch. Warte vor der Übernahme auf den Abschluss.';
  end if;
  return jsonb_build_object('state',case when reason is null then 'adoptable' else 'blocked' end,
    'reason',reason,'bookingId',booking.id,'workspaceId',booking.workspace_id);
end;
$function$;
                                                                    revoke all on function "public"."account_subscription_pilot_status" (uuid) from PUBLIC, "anon", "authenticated";
                                                                    create or replace function public.account_subscription_plan (p_plan_key text)
                                                                        returns jsonb
                                                                        language sql
                                                                        immutable
                                                                        set search_path to '' as $function$
  select jsonb_build_object('key',key,'rank',rank,'amountCents',amount_cents,
    'includedSeats',included_seats,'credits',credits)
  from (values ('beta',0,999,1,250),('standard',1,1999,1,500),
    ('pro',2,3599,3,1500),('ultra',3,5999,6,3000))
    plans(key,rank,amount_cents,included_seats,credits)
  where key = p_plan_key;
$function$;
                                                                        revoke all on function "public"."account_subscription_plan" (text) from PUBLIC, "anon", "authenticated";
                                                                        create or replace function public.account_subscription_prepare (p_booking_id bigint)
                                                                            returns public.cloud_beta_subscriptions
                                                                            language plpgsql
                                                                            set search_path to '' as $function$
declare booking public.cloud_beta_subscriptions;
begin
  perform pg_catalog.pg_advisory_xact_lock(91731,1);
  select * into strict booking from public.cloud_beta_subscriptions where id = p_booking_id for update;
  if booking.account_id is null then return booking; end if;
  if booking.addon_seats is null then
    update public.cloud_beta_subscriptions set addon_seats = greatest(0,seats-1)
      where id = booking.id returning * into booking;
  end if;
  with unassigned as (
    select id,row_number() over(order by created_at,id) as position
    from public.marketplace_cloud_setups
    where cloud_subscription_id = booking.id and state <> 'cancelled' and subscription_slot_type is null
  ), assigned as (
    select count(*) as included from public.marketplace_cloud_setups
    where cloud_subscription_id = booking.id and state <> 'cancelled' and subscription_slot_type = 'included'
  )
  update public.marketplace_cloud_setups setup
    set subscription_slot_type = case when unassigned.position = 1 and assigned.included = 0 then 'included' else 'addon' end
    from unassigned cross join assigned where setup.id = unassigned.id;
  return booking;
end;
$function$;
                                                                            revoke all on function "public"."account_subscription_prepare" (bigint) from PUBLIC, "anon", "authenticated";
                                                                            create or replace function public.account_subscription_single_workspace (p_booking public.cloud_beta_subscriptions)
                                                                                returns boolean
                                                                                language sql
                                                                                stable
                                                                                set search_path to '' as $function$
  select coalesce(p_booking.plan_key in ('beta','standard'),false) or coalesce(p_booking.scheduled_plan_key in ('beta','standard'),false)
    or exists(select 1 from public.account_subscription_changes change where change.booking_id = p_booking.id
      and change.status in ('processing','pending_payment','scheduled')
      and change.details->>'targetPlanKey' in ('beta','standard'));
$function$;
                                                                                revoke all on function "public"."account_subscription_single_workspace" (public.cloud_beta_subscriptions) from PUBLIC, "anon", "authenticated";
                                                                                create or replace function public.account_subscription_slot_counts (p_booking_id bigint)
                                                                                    returns table (
                                                                                        included_used integer,
                                                                                        addon_used integer)
                                                                                    language sql
                                                                                    stable
                                                                                    set search_path to '' as $function$
  with slots as (
    select subscription_slot_type,
      sum(case when subscription_slot_type is null then 1 else 0 end) over(order by created_at,id) as unassigned_position,
      count(*) filter(where subscription_slot_type = 'included') over() as assigned_included
    from public.marketplace_cloud_setups where cloud_subscription_id = p_booking_id and state <> 'cancelled'
  ), classified as (
    select case when subscription_slot_type is not null then subscription_slot_type
      when assigned_included = 0 and unassigned_position = 1 then 'included' else 'addon' end as slot_type
    from slots
  )
  select count(*) filter(where slot_type = 'included')::integer,
    count(*) filter(where slot_type = 'addon')::integer from classified;
$function$;
                                                                                    revoke all on function "public"."account_subscription_slot_counts" (bigint) from PUBLIC, "anon", "authenticated";
                                                                                    create or replace function public.account_subscription_validate_change (p_booking public.cloud_beta_subscriptions, p_target_plan text)
                                                                                        returns void
                                                                                        language plpgsql
                                                                                        stable
                                                                                        set search_path to '' as $function$
declare target jsonb; counts record;
begin
  target := public.account_subscription_plan(p_target_plan);
  if target is null or p_target_plan = p_booking.plan_key or not public.account_beta_has_access(p_booking)
    or p_booking.subscription_status <> 'active' or p_booking.cancels_at is not null then
    raise exception 'Paketwechsel derzeit nicht verfügbar' using errcode = '55000';
  end if;
  if p_target_plan = 'beta' and not public.account_subscription_checkout_eligible(p_booking.account_id,'beta') then
    raise exception 'Kein buchbarer Beta-Zugang' using errcode = '42501';
  end if;
  if p_target_plan = 'beta' and (public.account_beta_license(p_booking.account_id)->>'endsAt')::timestamptz < p_booking.paid_until then
    raise exception 'Dein Beta-Zugang endet vor dem geplanten Paketwechsel.' using errcode = '42501';
  end if;
  if (target->>'rank')::integer < (public.account_subscription_plan(p_booking.plan_key)->>'rank')::integer then
    if p_target_plan in ('beta','standard') and public.account_subscription_active_workspaces(p_booking.account_id) > 1 then
      raise exception 'Archiviere zuerst Deine weiteren Bereiche. Dieses Paket erlaubt einen aktiven Bereich.' using errcode = 'P0002';
    end if;
    select * into counts from public.account_subscription_slot_counts(p_booking.id);
    if counts.included_used > (target->>'includedSeats')::integer then
      raise exception 'Reduziere zuerst Deine im Paket enthaltenen Cloud-Konten auf %.',target->>'includedSeats' using errcode = 'P0002';
    end if;
    if exists(select 1 from public.marketplace_cloud_ip_purchases purchase
      where purchase.requested_by = p_booking.account_id and purchase.state in ('submitting','ordered')
        and not exists(select 1 from public.marketplace_cloud_setups setup
          where (setup.workspace_id,setup.requested_by,setup.request_id) = (purchase.workspace_id,purchase.requested_by,purchase.request_id))) then
      raise exception 'Eine Cloud-Einrichtung läuft noch. Warte vor dem Paketwechsel auf den Abschluss.' using errcode = '55000';
    end if;
  end if;
end;
$function$;
                                                                                        revoke all on function "public"."account_subscription_validate_change" (public.cloud_beta_subscriptions, text) from PUBLIC, "anon", "authenticated";
                                                                                        create or replace function public.account_subscription_workspace_paid_until (p_workspace_id uuid)
                                                                                            returns timestamp with time zone
                                                                                            language sql
                                                                                            stable
                                                                                            security definer
                                                                                            set search_path to '' as $function$
  select max(least(booking.paid_until,coalesce(booking.cancels_at,booking.paid_until),
    case when booking.plan_key = 'beta' then (public.account_beta_license(booking.account_id)->>'endsAt')::timestamptz
      else booking.paid_until end))
  from public.cloud_beta_subscriptions booking join public.workspace_members member
    on member.user_id = booking.account_id and member.role = 'owner' and member.workspace_id = p_workspace_id
  left join public.workspace_licenses license on license.workspace_id = p_workspace_id
  where public.account_beta_has_access(booking)
    and ((license.account_subscription_id is null and booking.plan_key <> 'beta')
      or (license.account_subscription_id = booking.id
        and (booking.plan_key in ('pro','ultra') or public.account_subscription_active_workspaces(booking.account_id) <= 1)
        and (booking.plan_key <> 'beta' or (public.account_beta_license(booking.account_id)->>'access')::boolean)));
$function$;
                                                                                            revoke all on function "public"."account_subscription_workspace_paid_until" (uuid) from PUBLIC, "anon", "authenticated";
                                                                                            create or replace function public.cloud_beta_bind_setup ()
                                                                                                returns trigger
                                                                                                language plpgsql
                                                                                                security definer
                                                                                                set search_path to '' as $function$
declare booking public.cloud_beta_subscriptions; counts record; included_limit integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(91731,1);
  select * into booking from public.cloud_beta_subscriptions s where s.account_id = new.requested_by
    and public.account_beta_has_access(s) and public.account_beta_owns_workspace(s.account_id,new.workspace_id) for update;
  if found then
    booking := public.account_subscription_prepare(booking.id);
    select * into counts from public.account_subscription_slot_counts(booking.id);
    included_limit := public.account_subscription_new_included_limit(booking);
    if counts.included_used < included_limit and counts.addon_used <= booking.addon_seats then
      new.cloud_subscription_id := booking.id; new.subscription_slot_type := 'included'; return new;
    elsif counts.included_used <= included_limit and counts.addon_used < booking.addon_seats then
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
  elsif public.account_beta_free_inventory() < 1 and not exists(
    select 1 from public.marketplace_cloud_ip_purchases purchase join public.marketplace_cloud_ips ip on ip.order_reference = purchase.provider_order_id
    where ip.id = new.cloud_ip_id and purchase.state = 'ordered' and purchase.workspace_id = new.workspace_id
      and purchase.requested_by = new.requested_by and purchase.request_id = new.request_id
  ) then raise exception 'Keine freie Proxy-IP' using errcode = '42501';
  end if;
  return new;
end;
$function$;
                                                                                                create or replace function public.cloud_beta_checkout_attempt (p_workspace_id uuid, p_actor uuid)
                                                                                                    returns public.cloud_beta_subscriptions
                                                                                                    language plpgsql
                                                                                                    set search_path to '' as $function$
declare access jsonb; booking public.cloud_beta_subscriptions;
begin
  perform pg_catalog.pg_advisory_xact_lock(91731,1);
  access := public.cloud_beta_workspace(p_workspace_id,p_actor);
  if (access->>'owner')::boolean is not true or (access->>'eligible')::boolean is not true then raise insufficient_privilege; end if;
  if exists(select 1 from public.cloud_beta_subscriptions where account_id = p_actor or legacy_workspace_id = p_workspace_id) then
    raise exception 'Dein Cloud-Zugang wird über Dein Konto abgerechnet. Öffne Deine Aboeinstellungen.' using errcode = 'P5103';
  end if;
  insert into public.cloud_beta_subscriptions(workspace_id) values(p_workspace_id) on conflict(workspace_id) do nothing;
  select * into strict booking from public.cloud_beta_subscriptions where workspace_id = p_workspace_id for update;
  if booking.subscription_status not in ('available','canceled','incomplete_expired') then raise exception 'Abo bereits vorhanden'; end if;
  if booking.pilot_operation_id is not null then
    raise exception 'Dein bestehendes Cloud-Abo wird noch mit Stripe abgeglichen. Bitte erneut versuchen.' using errcode = '55000';
  end if;
  -- Auch ein lange verwaister Platzhalter reserviert vor dem ersten Stripe-Aufruf wieder den Checkout.
  update public.cloud_beta_subscriptions set pilot_reserved_until = now()+interval '1 hour',revision = revision+1
    where id = booking.id returning * into booking;
  return booking;
end;
$function$;
                                                                                                    create or replace function public.cloud_beta_release_expired ()
                                                                                                        returns void
                                                                                                        language plpgsql
                                                                                                        set search_path to '' as $function$
declare setup public.marketplace_cloud_setups;
begin
  perform pg_catalog.pg_advisory_xact_lock(91731,1);
  for setup in select c.* from public.marketplace_cloud_setups c
    where c.cloud_subscription_id is not null and c.state not in ('cancelled','cleanup_pending')
      and exists(select 1 from public.cloud_beta_subscriptions s where s.id = c.cloud_subscription_id
        and (case when s.account_id is null then not public.cloud_beta_is_paid(c.workspace_id)
          else not public.account_beta_has_access(s) or not public.account_beta_owns_workspace(s.account_id,c.workspace_id)
            or not public.workspace_access_is_valid(c.workspace_id) end)
        and (s.subscription_status in ('canceled','unpaid','incomplete_expired')
          or s.reconciled_at >= least(s.paid_until,s.cancels_at) or not public.workspace_access_is_valid(c.workspace_id)
          or (s.account_id is not null and not public.account_beta_owns_workspace(s.account_id,c.workspace_id)))
        and not (public.account_beta_has_access(s) and public.account_beta_owns_workspace(s.account_id,c.workspace_id)
          and s.plan_key in ('beta','standard') and public.account_subscription_active_workspaces(s.account_id) > 1
          and (s.plan_key <> 'beta' or (public.account_beta_license(s.account_id)->>'access')::boolean)
          and exists(select 1 from public.workspace_licenses license
            left join public.beta_applications application on application.id = license.beta_application_id
            where license.workspace_id = c.workspace_id and license.account_subscription_id = s.id
              and license.status not in ('pending','suspended') and application.revoked_at is null)))
    for update of c skip locked
  loop
    update public.marketplace_browser_sessions set state = 'stopping',stop_reason = 'requested'
      where workspace_id = setup.workspace_id and connection_id = setup.connection_id and state = 'active';
    update public.marketplace_cloud_setups set state = 'cleanup_pending',updated_at = clock_timestamp() where id = setup.id;
  end loop;
end;
$function$;
                                                                                                        create or replace function public.create_workspace (p_name text)
                                                                                                            returns uuid
                                                                                                            language plpgsql
                                                                                                            security definer
                                                                                                            set search_path to '' as $function$
declare new_ws_id uuid; caller_id uuid := (select auth.uid()); booking public.cloud_beta_subscriptions;
  paid boolean; operator boolean;
begin
  if caller_id is null then raise exception 'Nicht angemeldet'; end if;
  perform pg_catalog.pg_advisory_xact_lock(91731,1);
  operator := public.is_platform_operator();
  select * into booking from public.cloud_beta_subscriptions where account_id = caller_id for share;
  paid := public.account_beta_has_access(booking);
  if not operator and booking.id is not null and (booking.first_paid_at is not null or booking.paid_from is not null)
    and not paid then
    raise exception 'Dein bezahlter Zugang ist abgelaufen. Verlängere zuerst Dein Abo.' using errcode = '42501';
  end if;
  if not operator and paid and public.account_subscription_single_workspace(booking)
    and public.account_subscription_active_workspaces(caller_id) >= 1 then
    raise exception 'Dein Paket oder geplanter Paketwechsel erlaubt nur einen aktiven Bereich.' using errcode = 'P0002';
  end if;
  if exists(select 1 from public.beta_applications where auth_user_id = caller_id and status = 'accepted')
    and not exists(select 1 from public.workspace_members member join public.workspaces workspace on workspace.id = member.workspace_id
      where member.user_id = caller_id and member.role = 'owner' and workspace.archived_at is null
        and public.workspace_access_is_valid(member.workspace_id)) then
    raise exception 'Dein Beta-Zugang ist abgelaufen oder noch nicht registriert' using errcode = '42501';
  end if;
  if not operator and not (paid and booking.plan_key in ('pro','ultra'))
    and exists(select 1 from public.beta_applications where auth_user_id = caller_id and status = 'accepted')
    and not exists(select 1 from public.workspace_members member join public.workspaces workspace on workspace.id = member.workspace_id
      left join public.workspace_licenses license on license.workspace_id = member.workspace_id
      where member.user_id = caller_id and member.role = 'owner' and workspace.archived_at is null
        and public.workspace_access_is_valid(member.workspace_id)
        and (license.workspace_id is null or license.access_source <> 'beta')) then
    raise exception 'Während der Beta kannst Du keinen weiteren Workspace erstellen' using errcode = '42501';
  end if;
  if not operator and paid and not exists(select 1 from public.workspace_members member join public.workspaces workspace on workspace.id = member.workspace_id
    where member.user_id = caller_id and member.role = 'owner' and workspace.archived_at is null
      and public.workspace_access_is_valid(member.workspace_id)) then
    raise exception 'Kein gültiger Zugang für einen weiteren Bereich' using errcode = '42501';
  end if;
  insert into public.workspaces(name,setup_completed_at)
    values(coalesce(nullif(trim(p_name),''),'Mein Workspace'),now()) returning id into new_ws_id;
  insert into public.workspace_members(workspace_id,user_id,role) values(new_ws_id,caller_id,'owner');
  insert into public.workspace_company_profiles(workspace_id) values(new_ws_id);
  if paid and not operator then
    insert into public.workspace_licenses(workspace_id,access_source,status,granted_days,starts_at,ends_at,account_subscription_id)
      values(new_ws_id,'subscription','active',least(3650,greatest(1,ceil(extract(epoch from (booking.paid_until-now()))/86400)::integer)),
        now(),booking.paid_until,booking.id);
  end if;
  return new_ws_id;
end;
$function$;
                                                                                                            create or replace function public.list_my_workspace_access ()
                                                                                                                returns table (
                                                                                                                    workspace_id uuid,
                                                                                                                    access_status text,
                                                                                                                    ends_at timestamp with time zone,
                                                                                                                    server_time timestamp with time zone)
                                                                                                                language sql
                                                                                                                stable
                                                                                                                security definer
                                                                                                                set search_path to '' as $function$
  select member.workspace_id,
    case when application.revoked_at is not null then 'revoked'
      when license.status = 'pending' then 'pending'
      when license.status = 'suspended' then 'suspended'
      when paid.until > now() then 'active'
      when license.account_subscription_id is not null then 'expired'
      when license.ended_at is not null then 'ended'
      when license.status = 'expired' or license.ends_at <= now() then 'expired'
      else 'active' end,
    case when paid.until > now() then paid.until else license.ends_at end,now()
  from public.workspace_members member
  left join public.workspace_licenses license on license.workspace_id = member.workspace_id
  left join public.beta_applications application on application.id = license.beta_application_id
  cross join lateral (select public.account_subscription_workspace_paid_until(member.workspace_id) as until) paid
  where member.user_id = (select auth.uid());
$function$;
                                                                                                                create or replace function public.marketplace_cloud_actor_limit_reached (p_workspace_id uuid, p_actor uuid)
                                                                                                                    returns boolean
                                                                                                                    language plpgsql
                                                                                                                    stable
                                                                                                                    set search_path to '' as $function$
declare booking public.cloud_beta_subscriptions; counts record; included_limit integer;
begin
  select * into booking from public.cloud_beta_subscriptions s where s.account_id = p_actor
    and public.account_beta_has_access(s) and public.account_beta_owns_workspace(p_actor,p_workspace_id);
  if found then
    select * into counts from public.account_subscription_slot_counts(booking.id);
    included_limit := public.account_subscription_new_included_limit(booking);
    if counts.included_used < included_limit and counts.addon_used <= coalesce(booking.addon_seats,greatest(0,booking.seats-1)) then return false; end if;
    if counts.included_used <= included_limit and counts.addon_used < coalesce(booking.addon_seats,greatest(0,booking.seats-1)) then return false; end if;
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
$function$;
                                                                                                                    revoke all on function "public"."marketplace_cloud_actor_limit_reached" (uuid, uuid) from PUBLIC, "anon", "authenticated";
                                                                                                                    create or replace function public.reserve_listing_ai_credits (p_id uuid, p_user_id uuid, p_workspace_id uuid, p_operation text, p_model text, p_credits integer, p_monthly_limit integer, p_run_id uuid default null::uuid)
                                                                                                                        returns text
                                                                                                                        language plpgsql
                                                                                                                        set search_path to '' as $function$
declare balance jsonb; plan_portion integer; purchased_portion integer := 0; personal_limit integer; period_start timestamptz;
begin
  if p_credits is null or p_credits < 1 or p_monthly_limit is null or p_monthly_limit < 0 then
    raise exception 'Ungültiges Kontingent' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text,596));
  if exists(select 1 from public.listing_ai_usage where id = p_id) then return 'already_requested'; end if;
  select booking.paid_from into period_start from public.cloud_beta_subscriptions booking
    where booking.account_id = p_user_id and public.account_beta_has_access(booking)
      and public.account_beta_owns_workspace(p_user_id,p_workspace_id) for share;
  balance := public.account_beta_credit_balance(p_user_id,p_workspace_id);
  personal_limit := case when (balance->>'personalCreditsAllowed')::boolean then p_monthly_limit else 0 end;
  plan_portion := case when period_start is null then 0
    else least(p_credits,greatest(0,(balance->>'credits')::integer-(balance->>'planUsed')::integer)) end;
  if not exists(select 1 from public.platform_operators where user_id = p_user_id) then
    purchased_portion := greatest(0,p_credits-plan_portion-greatest(0,personal_limit-(balance->>'personalUsed')::bigint));
    if purchased_portion > public.listing_ai_purchased_credit_balance(p_user_id) then return 'credit_limit'; end if;
  end if;
  insert into public.listing_ai_usage(id,run_id,user_id,workspace_id,operation,model,credits,plan_period_start,plan_credits,purchased_credits)
    values(p_id,coalesce(p_run_id,p_id),p_user_id,p_workspace_id,p_operation,p_model,p_credits,
      case when plan_portion > 0 then period_start end,plan_portion,purchased_portion);
  return 'reserved';
end;
$function$;
                                                                                                                        create or replace function public.set_workspace_archive_state (p_workspace_id uuid, p_archived boolean)
                                                                                                                            returns public.workspaces
                                                                                                                            language plpgsql
                                                                                                                            security definer
                                                                                                                            set search_path to '' as $function$
declare v_workspace public.workspaces; v_before timestamptz;
begin
  perform pg_catalog.pg_advisory_xact_lock(91731,1);
  perform 1 from public.workspace_members
    where workspace_id = p_workspace_id and user_id = (select auth.uid()) and role = 'owner' for share;
  if not found then
    raise exception 'Nur der Inhaber darf den Workspace archivieren oder wiederherstellen.' using errcode = '42501';
  end if;
  select * into strict v_workspace from public.workspaces where id = p_workspace_id for update;
  if (v_workspace.archived_at is not null) = p_archived then return v_workspace; end if;
  if not p_archived and not public.is_platform_operator() and exists(
    select 1 from public.workspace_members member join public.cloud_beta_subscriptions booking on booking.account_id = member.user_id
    where member.workspace_id = p_workspace_id and member.role = 'owner' and public.account_beta_has_access(booking)
      and public.account_subscription_single_workspace(booking)
      and public.account_subscription_active_workspaces(booking.account_id) >= 1) then
    raise exception 'Dein Paket oder geplanter Paketwechsel erlaubt nur einen aktiven Bereich.' using errcode = 'P0002';
  end if;
  v_before := v_workspace.archived_at;
  update public.workspaces set archived_at = case when p_archived then clock_timestamp() else null end,
    updated_at = clock_timestamp() where id = p_workspace_id returning * into v_workspace;
  insert into public.business_events(workspace_id,entity_type,entity_id,event_type,actor_id,changes)
    values(p_workspace_id,'workspace',p_workspace_id,case when p_archived then 'workspace_archived' else 'workspace_restored' end,
      (select auth.uid()),jsonb_build_object('archived_at',jsonb_build_object('before',v_before,'after',v_workspace.archived_at)));
  return v_workspace;
end;
$function$;
                                                                                                                            create or replace function public.sniper_can_access_feed_topic (p_topic text)
                                                                                                                                returns boolean
                                                                                                                                language plpgsql
                                                                                                                                stable
                                                                                                                                set search_path to '' as $function$
declare v_workspace_id uuid;
begin
  if cardinality(string_to_array(p_topic,':')) <> 3 or split_part(p_topic,':',1) <> 'workspace'
    or split_part(p_topic,':',3) <> 'sniper_feed' then return false; end if;
  begin
    v_workspace_id := split_part(p_topic,':',2)::uuid;
  exception when invalid_text_representation then return false;
  end;
  return p_topic = 'workspace:' || v_workspace_id::text || ':sniper_feed'
    and public.sniper_can_access_workspace(v_workspace_id);
end;
$function$;
                                                                                                                                create or replace function public.sniper_can_access_workspace (p_workspace_id uuid)
                                                                                                                                    returns boolean
                                                                                                                                    language sql
                                                                                                                                    stable
                                                                                                                                    security definer
                                                                                                                                    set search_path to '' as $function$
  select public.sniper_user_workspace_access_status(p_workspace_id,(select auth.uid())) = 'allowed';
$function$;
                                                                                                                                    create or replace function public.sniper_feed_access_status (p_workspace_id uuid)
                                                                                                                                        returns text
                                                                                                                                        language sql
                                                                                                                                        stable
                                                                                                                                        security definer
                                                                                                                                        set search_path to '' as $function$
  select public.sniper_user_workspace_access_status(p_workspace_id,(select auth.uid()));
$function$;
                                                                                                                                        revoke all on function "public"."sniper_feed_access_status" (uuid) from PUBLIC, "anon";
                                                                                                                                        create or replace function public.sniper_notify_feed_updates (p_query_id uuid)
                                                                                                                                            returns void
                                                                                                                                            language plpgsql
                                                                                                                                            set search_path to '' as $function$
declare v_key text; v_workspace_id uuid;
begin
  select query_key into v_key from public.sniper_queries where id = p_query_id;
  if v_key is null then return; end if;
  for v_workspace_id in
    select distinct feed.workspace_id from public.sniper_watchlists feed
    where feed.is_active
      and v_key = any(public.sniper_watchlist_source_keys(feed.catalog_id,feed.audience,feed.brand_id))
      and public.sniper_user_workspace_access_status(feed.workspace_id,feed.user_id) = 'allowed'
  loop
    perform realtime.send(jsonb_build_object('refresh',true),'feed_updated',
      'workspace:' || v_workspace_id::text || ':sniper_feed',true);
  end loop;
end;
$function$;
                                                                                                                                            create or replace function public.sniper_user_workspace_access_status (p_workspace_id uuid, p_user_id uuid)
                                                                                                                                                returns text
                                                                                                                                                language sql
                                                                                                                                                stable
                                                                                                                                                security definer
                                                                                                                                                set search_path to '' as $function$
  with owner_bookings as (
    select booking.*,
      public.account_beta_has_access(booking) as paid,
      ((booking.plan_key in ('standard','pro','ultra')
          and booking.first_paid_at is not null and booking.paid_from is not null)
        or exists(select 1 from public.account_subscription_credit_grants credit
          where credit.booking_id = booking.id and credit.plan_key in ('standard','pro','ultra'))
      ) as previously_regular
    from public.cloud_beta_subscriptions booking
    join public.workspace_members member on member.user_id = booking.account_id
      and member.workspace_id = p_workspace_id and member.role = 'owner'
  )
  select case
    when p_user_id is null or not public.user_can_access_workspace(p_workspace_id,p_user_id)
      or not exists(select 1 from public.workspaces where id = p_workspace_id and archived_at is null)
      then 'workspace_denied'
    when exists(select 1 from public.platform_operators where user_id = p_user_id) then 'allowed'
    when exists(select 1 from owner_bookings where paid and plan_key in ('beta','pro','ultra'))
      then 'allowed'
    when exists(select 1 from owner_bookings where previously_regular or (paid and plan_key = 'standard'))
      then 'plan_required'
    else 'allowed'
  end;
$function$;
                                                                                                                                                revoke all on function "public"."sniper_user_workspace_access_status" (uuid, uuid) from PUBLIC, "anon", "authenticated";
                                                                                                                                                create or replace function public.workspace_access_is_valid (p_workspace_id uuid)
                                                                                                                                                    returns boolean
                                                                                                                                                    language sql
                                                                                                                                                    stable
                                                                                                                                                    security definer
                                                                                                                                                    set search_path to '' as $function$
  select exists(select 1 from public.workspaces where id = p_workspace_id)
    and not exists(select 1 from public.workspace_licenses license
      left join public.beta_applications application on application.id = license.beta_application_id
      where license.workspace_id = p_workspace_id
        and (license.status in ('pending','suspended') or application.revoked_at is not null))
    and (coalesce(public.account_subscription_workspace_paid_until(p_workspace_id) > now(),false)
      or not exists(select 1 from public.workspace_licenses license where license.workspace_id = p_workspace_id
        and (license.account_subscription_id is not null or license.status <> 'active'
          or license.ended_at is not null or license.ends_at <= now())));
$function$;
                                                                                                                                                    alter table "public"."account_subscription_changes"
                                                                                                                                                        add constraint "account_subscription_changes_account_id_fkey" foreign key (account_id) references auth.users (id) on delete restrict;
                                                                                                                                                        alter table "public"."account_subscription_changes"
                                                                                                                                                            add constraint "account_subscription_changes_booking_id_fkey" foreign key (booking_id) references public.cloud_beta_subscriptions (id) on delete restrict;
                                                                                                                                                            alter table "public"."account_subscription_credit_grants"
                                                                                                                                                                add constraint "account_subscription_credit_grants_booking_id_fkey" foreign key (booking_id) references public.cloud_beta_subscriptions (id) on delete restrict;
                                                                                                                                                                alter table "public"."account_subscription_credit_grants"
                                                                                                                                                                    add constraint "account_subscription_credit_grants_change_id_fkey" foreign key (change_id) references public.account_subscription_changes (id) on delete restrict;
                                                                                                                                                                    alter table "public"."cloud_beta_subscriptions"
                                                                                                                                                                        add constraint "cloud_beta_pilot_operation_complete" check (((num_nonnulls (pilot_operation_id, pilot_operation_started_at, pilot_operation_details) = any (array[0, 3])) and ((pilot_operation_details is null) or (jsonb_typeof(pilot_operation_details) = 'object'::text))));
                                                                                                                                                                        alter table "public"."cloud_beta_subscriptions"
                                                                                                                                                                            add constraint "cloud_beta_subscriptions_addon_seats_check" check ((addon_seats >= 0));
                                                                                                                                                                            alter table "public"."cloud_beta_subscriptions"
                                                                                                                                                                                add constraint "cloud_beta_subscriptions_legacy_workspace_id_fkey" foreign key (legacy_workspace_id) references public.workspaces (id) on delete restrict;
                                                                                                                                                                                alter table "public"."cloud_beta_subscriptions"
                                                                                                                                                                                    add constraint "cloud_beta_subscriptions_legacy_workspace_id_key" unique (legacy_workspace_id);
                                                                                                                                                                                    alter table "public"."cloud_beta_subscriptions"
                                                                                                                                                                                        add constraint "cloud_beta_subscriptions_period_credit_granted_check" check ((period_credit_granted >= 0));
                                                                                                                                                                                        alter table "public"."cloud_beta_subscriptions"
                                                                                                                                                                                            add constraint "cloud_beta_subscriptions_plan_key_check" check ((plan_key = any (array['beta'::text, 'standard'::text, 'pro'::text, 'ultra'::text])));
                                                                                                                                                                                            alter table "public"."cloud_beta_subscriptions"
                                                                                                                                                                                                add constraint "cloud_beta_subscriptions_scheduled_plan_key_check" check ((scheduled_plan_key = any (array['beta'::text, 'standard'::text, 'pro'::text, 'ultra'::text])));
                                                                                                                                                                                                alter table "public"."marketplace_cloud_setups"
                                                                                                                                                                                                    add constraint "marketplace_cloud_setups_subscription_slot_type_check" check ((subscription_slot_type = any (array['included'::text, 'addon'::text])));
                                                                                                                                                                                                    alter table "public"."workspace_licenses"
                                                                                                                                                                                                        add constraint "workspace_licenses_account_subscription_id_fkey" foreign key (account_subscription_id) references public.cloud_beta_subscriptions (id) on delete restrict;
                                                                                                                                                                                                        create view "public"."sniper_needed_feed_sources" with ( security_invoker = true
                                                                                                                                                                                                    ) as
                                                                                                                                                                                                    select
                                                                                                                                                                                                        source.key,
                                                                                                                                                                                                        (
                                                                                                                                                                                                            count(
                                                                                                                                                                                                                *
                                                                                                                                                                                                            ))::integer as feed_count
                                                                                                                                                                                                    from (public.sniper_watchlists feed
                                                                                                                                                                                                    cross join lateral unnest(public.sniper_watchlist_source_keys (feed.catalog_id, feed.audience, feed.brand_id)) source (key))
                                                                                                                                                                                            where (feed.is_active
                                                                                                                                                                                                and (public.sniper_user_workspace_access_status (feed.workspace_id, feed.user_id) = 'allowed'::text))
                                                                                                                                                                                        group by
                                                                                                                                                                                            source.key;
                                                                                                                                                                                            create view "public"."sniper_active_feed_sources" with ( security_invoker = true
                                                                                                                                                                                        ) as
                                                                                                                                                                                        select
                                                                                                                                                                                            query.id,
                                                                                                                                                                                            query.query_key,
                                                                                                                                                                                            query.marketplace,
                                                                                                                                                                                            query.search_text,
                                                                                                                                                                                            query.catalog_id,
                                                                                                                                                                                            query.brand_id,
                                                                                                                                                                                            query.price_to,
                                                                                                                                                                                            query.is_standard,
                                                                                                                                                                                            query.poll_interval_ms,
                                                                                                                                                                                            query.is_seeded,
                                                                                                                                                                                            query.is_active,
                                                                                                                                                                                            query.last_polled_at,
                                                                                                                                                                                            query.last_status,
                                                                                                                                                                                            query.consecutive_failures,
                                                                                                                                                                                            query.created_at,
                                                                                                                                                                                            query.updated_at,
                                                                                                                                                                                            query.price_from,
                                                                                                                                                                                            query.notes,
                                                                                                                                                                                            query.title,
                                                                                                                                                                                            query.run_state,
                                                                                                                                                                                            query.next_attempt_at,
                                                                                                                                                                                            query.last_attempt_at,
                                                                                                                                                                                            query.last_success_at,
                                                                                                                                                                                            query.last_error_kind,
                                                                                                                                                                                            query.last_error_at,
                                                                                                                                                                                            query.last_error_message,
                                                                                                                                                                                            query.deleted_at,
                                                                                                                                                                                            query.brand_ids,
                                                                                                                                                                                            query.brand_names,
                                                                                                                                                                                            query.title_keywords,
                                                                                                                                                                                            query.keyword_mode,
                                                                                                                                                                                            query.filter_revision,
                                                                                                                                                                                            query.filter_format_version,
                                                                                                                                                                                            query.request_cursor,
                                                                                                                                                                                            query.seeded_requests,
                                                                                                                                                                                            query.coverage_checked_at,
                                                                                                                                                                                            query.coverage_status,
                                                                                                                                                                                            query.excluded_title_keywords,
                                                                                                                                                                                            query.last_request_duration_ms,
                                                                                                                                                                                            query.shared_filter_count,
                                                                                                                                                                                            query.newest_external_id,
                                                                                                                                                                                            query.results_reset_at,
                                                                                                                                                                                            query.reset_baseline_external_id,
                                                                                                                                                                                            query.last_source_external_ids
                                                                                                                                                                                        from (
                                                                                                                                                                                            public.sniper_queries query
                                                                                                                                                                                            join public.sniper_needed_feed_sources needed on ((
                                                                                                                                                                                                    needed.key = query.query_key
                                                                                                                                                                                                )
                                                                                                                                                                                            ))
                                                                                                                                                                                    where ((query.marketplace = 'vinted'::text)
                                                                                                                                                                                        and query.is_active
                                                                                                                                                                                        and (query.deleted_at is null));
                                                                                                                                                                                    revoke all on table "public"."sniper_active_feed_sources" from "anon", "authenticated";
                                                                                                                                                                                    revoke all on table "public"."sniper_needed_feed_sources" from "anon", "authenticated";
                                                                                                                                                                                    create unique index account_subscription_change_inflight on public.account_subscription_changes using btree (account_id)
                                                                                                                                                                                    where (status = any (array['processing'::text, 'pending_payment'::text, 'scheduled'::text]));
                                                                                                                                                                                    create index account_subscription_changes_booking_idx on public.account_subscription_changes using btree (booking_id, created_at desc);
                                                                                                                                                                                        create index account_subscription_credit_grants_booking_idx on public.account_subscription_credit_grants using btree (booking_id, period_start);
                                                                                                                                                                                            create index workspace_licenses_account_subscription_idx on public.workspace_licenses using btree (account_subscription_id)
                                                                                                                                                                                            where (account_subscription_id is not null);
                                                                                                                                                                                            create policy "Paketwechsel serverseitig aktualisieren" on "public"."account_subscription_changes"
                                                                                                                                                                                                for update to "service_role"
                                                                                                                                                                                                using (true)
    with check (true);
    create policy "Paketwechsel serverseitig anlegen" on "public"."account_subscription_changes"
        for insert to "service_role"
        with check (true);
        create policy "Paketwechsel serverseitig lesen" on "public"."account_subscription_changes"
            for select to "service_role"
            using (true);
            create policy "Abo-Gutschriften serverseitig buchen" on "public"."account_subscription_credit_grants"
                for insert to "service_role"
                with check (true);
                create policy "Abo-Gutschriften serverseitig lesen" on "public"."account_subscription_credit_grants"
                    for select to "service_role"
                    using (true);
                    comment on function "public"."sniper_user_workspace_access_status" (uuid, uuid) is 'Dienstprüfung für den Feed-Besitzer: gültiger Workspace, Betreiberzugang und bezahlter Tarif eines Eigentümers; Admins anderer Konten gewähren keinen Tarifzugriff.';
                    comment on table "public"."account_subscription_changes" is 'Serverseitige Preisvorschauen und einmalige Stripe-Paketwechsel je zahlendem Konto.';
                    comment on table "public"."account_subscription_credit_grants" is 'Einmalig bestätigte Monats- und Upgradegutschriften; verknüpft mit bezahlten Stripe-Rechnungen.';
                    comment on view "public"."sniper_active_feed_sources" is 'Kategorie- und Markenquellen mit mindestens einem aktiven und zugangsberechtigten Feed. Nur der Sammeldienst darf sie lesen.';
                    comment on view "public"."sniper_needed_feed_sources" is 'Quellschlüssel, die mindestens ein aktiver und zugangsberechtigter Feed braucht.';
                    revoke all on function "public"."account_subscription_active_workspaces" (uuid) from "postgres";
                    grant execute on function "public"."account_subscription_active_workspaces" (uuid) to "postgres";
                    grant execute on function "public"."account_subscription_active_workspaces" (uuid) to "service_role";
                    revoke all on function "public"."account_subscription_adopt_pilot" (uuid, bigint, bigint, text, text, text, timestamp WITH time zone, timestamp WITH time zone, text) from "postgres";
                    grant execute on function "public"."account_subscription_adopt_pilot" (uuid, bigint, bigint, text, text, text, timestamp WITH time zone, timestamp WITH time zone, text) to "postgres";
                    grant execute on function "public"."account_subscription_adopt_pilot" (uuid, bigint, bigint, text, text, text, timestamp WITH time zone, timestamp WITH time zone, text) to "service_role";
                    revoke all on function "public"."account_subscription_apply" (uuid, bigint, text, text, timestamp WITH time zone, text, timestamp WITH time zone, timestamp WITH time zone, text, uuid, timestamp WITH time zone, integer) from "postgres";
                    grant execute on function "public"."account_subscription_apply" (uuid, bigint, text, text, timestamp WITH time zone, text, timestamp WITH time zone, timestamp WITH time zone, text, uuid, timestamp WITH time zone, integer) to "postgres";
                    grant execute on function "public"."account_subscription_apply" (uuid, bigint, text, text, timestamp WITH time zone, text, timestamp WITH time zone, timestamp WITH time zone, text, uuid, timestamp WITH time zone, integer) to "service_role";
                    revoke all on function "public"."account_subscription_change_claim" (uuid, uuid) from "postgres";
                    grant execute on function "public"."account_subscription_change_claim" (uuid, uuid) to "postgres";
                    grant execute on function "public"."account_subscription_change_claim" (uuid, uuid) to "service_role";
                    revoke all on function "public"."account_subscription_change_create" (uuid, bigint, bigint, jsonb) from "postgres";
                    grant execute on function "public"."account_subscription_change_create" (uuid, bigint, bigint, jsonb) to "postgres";
                    grant execute on function "public"."account_subscription_change_create" (uuid, bigint, bigint, jsonb) to "service_role";
                    revoke all on function "public"."account_subscription_change_update" (uuid, text, text, text) from "postgres";
                    grant execute on function "public"."account_subscription_change_update" (uuid, text, text, text) to "postgres";
                    grant execute on function "public"."account_subscription_change_update" (uuid, text, text, text) to "service_role";
                    revoke all on function "public"."account_subscription_checkout_claim" (uuid, text, integer) from "postgres";
                    grant execute on function "public"."account_subscription_checkout_claim" (uuid, text, integer) to "postgres";
                    grant execute on function "public"."account_subscription_checkout_claim" (uuid, text, integer) to "service_role";
                    revoke all on function "public"."account_subscription_checkout_eligible" (uuid, text) from "postgres";
                    grant execute on function "public"."account_subscription_checkout_eligible" (uuid, text) to "postgres";
                    grant execute on function "public"."account_subscription_checkout_eligible" (uuid, text) to "service_role";
                    revoke all on function "public"."account_subscription_new_included_limit" (public.cloud_beta_subscriptions) from "postgres";
                    grant execute on function "public"."account_subscription_new_included_limit" (public.cloud_beta_subscriptions) to "postgres";
                    grant execute on function "public"."account_subscription_new_included_limit" (public.cloud_beta_subscriptions) to "service_role";
                    revoke all on function "public"."account_subscription_pilot_mutation_claim" (uuid, bigint, uuid, jsonb) from "postgres";
                    grant execute on function "public"."account_subscription_pilot_mutation_claim" (uuid, bigint, uuid, jsonb) to "postgres";
                    grant execute on function "public"."account_subscription_pilot_mutation_claim" (uuid, bigint, uuid, jsonb) to "service_role";
                    revoke all on function "public"."account_subscription_pilot_mutation_release" (uuid, uuid) from "postgres";
                    grant execute on function "public"."account_subscription_pilot_mutation_release" (uuid, uuid) to "postgres";
                    grant execute on function "public"."account_subscription_pilot_mutation_release" (uuid, uuid) to "service_role";
                    revoke all on function "public"."account_subscription_pilot_status" (uuid) from "postgres";
                    grant execute on function "public"."account_subscription_pilot_status" (uuid) to "postgres";
                    grant execute on function "public"."account_subscription_pilot_status" (uuid) to "service_role";
                    revoke all on function "public"."account_subscription_plan" (text) from "postgres";
                    grant execute on function "public"."account_subscription_plan" (text) to "postgres";
                    grant execute on function "public"."account_subscription_plan" (text) to "service_role";
                    revoke all on function "public"."account_subscription_prepare" (bigint) from "postgres";
                    grant execute on function "public"."account_subscription_prepare" (bigint) to "postgres";
                    grant execute on function "public"."account_subscription_prepare" (bigint) to "service_role";
                    revoke all on function "public"."account_subscription_single_workspace" (public.cloud_beta_subscriptions) from "postgres";
                    grant execute on function "public"."account_subscription_single_workspace" (public.cloud_beta_subscriptions) to "postgres";
                    grant execute on function "public"."account_subscription_single_workspace" (public.cloud_beta_subscriptions) to "service_role";
                    revoke all on function "public"."account_subscription_slot_counts" (bigint) from "postgres";
                    grant execute on function "public"."account_subscription_slot_counts" (bigint) to "postgres";
                    grant execute on function "public"."account_subscription_slot_counts" (bigint) to "service_role";
                    revoke all on function "public"."account_subscription_validate_change" (public.cloud_beta_subscriptions, text) from "postgres";
                    grant execute on function "public"."account_subscription_validate_change" (public.cloud_beta_subscriptions, text) to "postgres";
                    grant execute on function "public"."account_subscription_validate_change" (public.cloud_beta_subscriptions, text) to "service_role";
                    revoke all on function "public"."account_subscription_workspace_paid_until" (uuid) from "postgres";
                    grant execute on function "public"."account_subscription_workspace_paid_until" (uuid) to "postgres";
                    grant execute on function "public"."account_subscription_workspace_paid_until" (uuid) to "service_role";
                    revoke all on function "public"."marketplace_cloud_actor_limit_reached" (uuid, uuid) from "postgres";
                    grant execute on function "public"."marketplace_cloud_actor_limit_reached" (uuid, uuid) to "postgres";
                    grant execute on function "public"."marketplace_cloud_actor_limit_reached" (uuid, uuid) to "service_role";
                    grant execute on function "public"."sniper_feed_access_status" (uuid) to "authenticated";
                    revoke all on function "public"."sniper_feed_access_status" (uuid) from "postgres";
                    grant execute on function "public"."sniper_feed_access_status" (uuid) to "postgres";
                    grant execute on function "public"."sniper_feed_access_status" (uuid) to "service_role";
                    revoke all on function "public"."sniper_user_workspace_access_status" (uuid, uuid) from "postgres";
                    grant execute on function "public"."sniper_user_workspace_access_status" (uuid, uuid) to "postgres";
                    grant execute on function "public"."sniper_user_workspace_access_status" (uuid, uuid) to "service_role";
                    revoke all on sequence "public"."account_subscription_credit_grants_id_seq"
                        from "authenticated";
                        grant select, USAGE on sequence "public"."account_subscription_credit_grants_id_seq"
                            to "authenticated";
                            revoke all on sequence "public"."account_subscription_credit_grants_id_seq"
                                from "postgres";
                                grant select, update, USAGE on sequence "public"."account_subscription_credit_grants_id_seq"
                                    to "postgres";
                                    revoke all on sequence "public"."account_subscription_credit_grants_id_seq"
                                        from "service_role";
                                        grant select, USAGE on sequence "public"."account_subscription_credit_grants_id_seq"
                                            to "service_role";
                                            revoke all on table "public"."account_subscription_changes" from "postgres";
                                            grant delete, insert, MAINTAIN, references, select, trigger, truncate, update on table "public"."account_subscription_changes" to "postgres";
                                            grant delete, insert, MAINTAIN, references, select, trigger, truncate, update on table "public"."account_subscription_changes" to "service_role";
                                            revoke all on table "public"."account_subscription_credit_grants" from "postgres";
                                            grant delete, insert, MAINTAIN, references, select, trigger, truncate, update on table "public"."account_subscription_credit_grants" to "postgres";
                                            grant delete, insert, MAINTAIN, references, select, trigger, truncate, update on table "public"."account_subscription_credit_grants" to "service_role";
                                            revoke all on table "public"."sniper_active_feed_sources" from "postgres";
                                            grant delete, insert, MAINTAIN, references, select, trigger, truncate, update on table "public"."sniper_active_feed_sources" to "postgres";
                                            revoke all on table "public"."sniper_active_feed_sources" from "service_role";
                                            grant select on table "public"."sniper_active_feed_sources" to "service_role";
                                            revoke all on table "public"."sniper_needed_feed_sources" from "postgres";
                                            grant delete, insert, MAINTAIN, references, select, trigger, truncate, update on table "public"."sniper_needed_feed_sources" to "postgres";
                                            revoke all on table "public"."sniper_needed_feed_sources" from "service_role";
                                            grant select on table "public"."sniper_needed_feed_sources" to "service_role";
