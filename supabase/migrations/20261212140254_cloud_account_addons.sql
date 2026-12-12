-- Zusätzliche Cloud-Plätze am aktiven Abo prüfen und nur über bezahlte account_subscription_changes freigeben.
-- Die Monatsgutschrift in cloud_beta_subscriptions bleibt bei Nachbuchungen unverändert.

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
    'pendingChangeKind',pending.kind,'pendingChangeId',pending.id,'pendingChangeStatus',pending.status)
  from (values(1)) x(n) left join public.cloud_beta_subscriptions booking on booking.account_id = p_actor
  cross join lateral public.account_subscription_slot_counts(booking.id) counts
  left join lateral (select c.id,c.status,c.details->>'kind' as kind from public.account_subscription_changes c where c.booking_id = booking.id
    and c.status in ('processing','pending_payment','scheduled') order by c.created_at desc limit 1) pending on true;
$function$;

create or replace function public.account_subscription_apply (
  p_actor           uuid,
  p_revision        bigint,
  p_subscription_id text,
  p_status          text,
  p_cancels_at      timestamp with time zone,
  p_plan_key        text,
  p_paid_from       timestamp with time zone,
  p_paid_until      timestamp with time zone,
  p_invoice_id      text,
  p_change_id       uuid                     DEFAULT NULL::uuid,
  p_proration_at    timestamp with time zone DEFAULT NULL::timestamp WITH time zone,
  p_addon_seats     integer                  DEFAULT 0
)
  returns public.cloud_beta_subscriptions
  language plpgsql
  set search_path to ''
  as $function$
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
        or (case when change.details->>'kind' = 'addon' then
          p_plan_key <> booking.plan_key or p_addon_seats <= booking.addon_seats
          or p_addon_seats is distinct from (change.details->>'addonSeats')::integer
          or p_addon_seats - booking.addon_seats is distinct from (change.details->>'additionalSeats')::integer
        else
          (plan->>'rank')::integer <= (public.account_subscription_plan(booking.plan_key)->>'rank')::integer
          or p_addon_seats <> booking.addon_seats
        end) then
        raise exception 'Bezahlter Paketwechsel passt nicht zur Preisvorschau' using errcode = '22023';
      end if;
      -- Beim gleichen Tarif ist die Creditdifferenz null. Die Rechnung wird
      -- trotzdem einmalig verbucht und schützt auch Zusatzplätze vor Wiederholung.
      added := floor(((plan->>'credits')::integer-(public.account_subscription_plan(booking.plan_key)->>'credits')::integer)::numeric
        * extract(epoch from (p_paid_until-p_proration_at)) / extract(epoch from (p_paid_until-p_paid_from)))::integer;
      grant_kind := 'upgrade';
      booking.period_credit_granted := coalesce(booking.period_credit_granted,
        (public.account_subscription_plan(booking.plan_key)->>'credits')::integer)+added;
    elsif p_addon_seats <> booking.addon_seats then
      raise exception 'Zusatzplätze passen nicht zur Buchung' using errcode = '22023';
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

create or replace function public.account_subscription_change_claim (
  p_actor     uuid,
  p_change_id uuid
)
  returns public.account_subscription_changes
  language plpgsql
  set search_path to ''
  as $function$
declare booking public.cloud_beta_subscriptions; change public.account_subscription_changes;
begin
  perform pg_catalog.pg_advisory_xact_lock(91731,1);
  select * into strict booking from public.cloud_beta_subscriptions where account_id = p_actor for update;
  select * into strict change from public.account_subscription_changes where id = p_change_id and account_id = p_actor and booking_id = booking.id for update;
  if change.status in ('processing','pending_payment','scheduled','applied') then return change; end if;
  if change.status <> 'quoted' or change.expires_at <= now() then raise exception 'Preisvorschau abgelaufen' using errcode = '55000'; end if;
  if booking.revision <> change.expected_revision then raise exception 'Buchungsstand erneut abrufen' using errcode = '40001'; end if;
  booking := public.account_subscription_prepare(booking.id);
  perform public.account_subscription_validate_quote(booking,change.details);
  if exists(select 1 from public.account_subscription_changes c where c.account_id = p_actor and c.id <> change.id
    and c.status in ('processing','pending_payment','scheduled')) then
    raise exception 'Ein Paketwechsel ist bereits in Bearbeitung' using errcode = '55000';
  end if;
  update public.account_subscription_changes set status = 'processing',updated_at = now()
    where id = change.id returning * into change;
  return change;
end;
$function$;

create or replace function public.account_subscription_change_create (
  p_actor             uuid,
  p_booking_id        bigint,
  p_expected_revision bigint,
  p_details           jsonb
)
  returns public.account_subscription_changes
  language plpgsql
  set search_path to ''
  as $function$
declare booking public.cloud_beta_subscriptions; change public.account_subscription_changes; expires timestamptz; proration timestamptz;
begin
  perform pg_catalog.pg_advisory_xact_lock(91731,1);
  select * into strict booking from public.cloud_beta_subscriptions where id = p_booking_id and account_id = p_actor for update;
  if booking.revision <> p_expected_revision then raise exception 'Buchungsstand erneut abrufen' using errcode = '40001'; end if;
  booking := public.account_subscription_prepare(booking.id);
  perform public.account_subscription_validate_quote(booking,p_details);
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

create function public.account_subscription_validate_quote (
  p_booking public.cloud_beta_subscriptions,
  p_details jsonb
)
  returns void
  language plpgsql
  stable
  set search_path to ''
  as $function$
declare additional integer;
begin
  if p_details->>'kind' is distinct from 'addon' then
    perform public.account_subscription_validate_change(p_booking,p_details->>'targetPlanKey');
    return;
  end if;
  if not public.account_beta_has_access(p_booking) or p_booking.subscription_status <> 'active'
    or p_booking.cancels_at is not null or p_booking.scheduled_plan_key is not null
    or p_details->>'targetPlanKey' is distinct from p_booking.plan_key then
    raise exception 'Zusatzplätze erfordern ein aktives Abo' using errcode = '55000';
  end if;
  additional := (p_details->>'additionalSeats')::integer;
  if additional is null or additional not between 1 and 99999 - p_booking.seats
    or (p_details->>'addonSeats')::integer is distinct from p_booking.addon_seats + additional
    or p_booking.seats + additional > public.account_beta_checkout_capacity(p_booking.account_id) then
    raise exception 'Zu wenige freie Cloud-Plätze für diese Buchung' using errcode = '55000';
  end if;
end;
$function$;

revoke all on function public.account_subscription_validate_quote(public.cloud_beta_subscriptions, jsonb) from public, anon, authenticated;

grant all on function public.account_subscription_validate_quote(public.cloud_beta_subscriptions, jsonb) to service_role;
