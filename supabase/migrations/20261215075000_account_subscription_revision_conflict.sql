-- A stale revision cannot become current by replaying the same transaction.
-- Return HTTP 409 instead of asking the database client to retry SQLSTATE 40001.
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
  if booking.revision <> p_revision then raise exception 'Buchungsstand erneut abrufen' using errcode = 'PT409'; end if;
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
