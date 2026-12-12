-- Eigene Monatszeiträume in account_subscription_changes und bezahlte IP-Plätze für marketplace_cloud_setups.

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
    coalesce(jsonb_agg(jsonb_build_object('quantity',a.quantity,'paidUntil',a.paid_until,'cancelsAt',a.cancels_at)
      order by a.paid_until,a.change_id),'[]'::jsonb) as bookings from public.account_cloud_addons(booking) a) extras
  left join lateral (select c.id,c.status,c.details->>'kind' as kind from public.account_subscription_changes c where c.booking_id = booking.id
    and c.status in ('processing','pending_payment','scheduled') order by c.created_at desc limit 1) pending on true;
$function$;

create function public.account_cloud_addon_apply (
  p_actor           uuid,
  p_change_id       uuid,
  p_parent_id       text,
  p_subscription_id text,
  p_status          text,
  p_invoice_id      text,
  p_paid_until      timestamp with time zone,
  p_cancels_at      timestamp with time zone,
  p_expected_update timestamp with time zone
)
  returns text
  language plpgsql
  set search_path to ''
  as $function$
declare
  change public.account_subscription_changes;
  next_status text;
begin
  perform pg_catalog.pg_advisory_xact_lock(91731,1);
  select * into strict change from public.account_subscription_changes
    where id = p_change_id and account_id = p_actor for update;
  if change.details->>'kind' is distinct from 'addon' or p_parent_id is null
    or change.details->>'subscriptionId' is distinct from p_parent_id
    or p_subscription_id is null or p_subscription_id = p_parent_id
    or (change.addon_subscription_id is not null and change.addon_subscription_id <> p_subscription_id)
    or change.status not in ('processing','pending_payment','applied','canceled','expired')
    or p_status is null or p_status not in ('active','incomplete','past_due','canceled','incomplete_expired','unpaid','paused')
    or (p_paid_until is not null and (not isfinite(p_paid_until) or p_invoice_id is null))
    or (change.invoice_id is not null and change.status <> 'applied' and p_invoice_id is distinct from change.invoice_id
      and p_status not in ('canceled','incomplete_expired')) then
    raise exception 'Ungültige Nachbuchung' using errcode = '22023';
  end if;
  if change.addon_reconciled_at is distinct from p_expected_update then
    raise exception 'Nachbuchung erneut abrufen' using errcode = '40001';
  end if;
  next_status := case
    when change.status in ('canceled','expired') then change.status
    when p_status in ('canceled','incomplete_expired') then 'canceled'
    when change.status = 'applied' or p_paid_until is not null then 'applied'
    else 'pending_payment' end;
  update public.account_subscription_changes set
    addon_subscription_id = p_subscription_id,addon_status = p_status,
    addon_paid_until = greatest(addon_paid_until,p_paid_until),addon_cancels_at = p_cancels_at,
    addon_reconciled_at = clock_timestamp(),invoice_id = coalesce(invoice_id,p_invoice_id),
    status = next_status,updated_at = now()
    where id = p_change_id;
  return next_status;
end;
$function$;

revoke all on function public.account_cloud_addon_apply(uuid, uuid, text, text, text, text, timestamp with time zone, timestamp with time zone, timestamp
  with time zone) from public, anon, authenticated;

grant all on function public.account_cloud_addon_apply(uuid, uuid, text, text, text, text, timestamp with time zone, timestamp with time zone, timestamp
  with time zone) to service_role;

create function public.account_cloud_addon_seats (
  p_booking public.cloud_beta_subscriptions
)
  returns integer
  language sql
  stable
  set search_path to ''
  as $function$
  select coalesce(sum(quantity),0)::integer from public.account_cloud_addons(p_booking);
$function$;

revoke all on function public.account_cloud_addon_seats(public.cloud_beta_subscriptions) from public, anon, authenticated;

grant all on function public.account_cloud_addon_seats(public.cloud_beta_subscriptions) to service_role;

create function public.account_cloud_addons (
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
      and c.status = 'applied' and c.addon_status in ('active','past_due')
      and c.addon_paid_until > now() and (c.addon_cancels_at is null or c.addon_cancels_at > now())
      and public.account_beta_has_access(p_booking);
$function$;

revoke all on function public.account_cloud_addons(public.cloud_beta_subscriptions) from public, anon, authenticated;

grant all on function public.account_cloud_addons(public.cloud_beta_subscriptions) to service_role;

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
declare additional integer; existing integer;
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
  existing := public.account_cloud_addon_seats(p_booking);
  if (p_details->>'amountDueCents')::integer is distinct from additional * 999
    or (p_details->>'nextAmountCents')::integer is distinct from additional * 999
    or additional is null or additional not between 1 and 99999 - p_booking.seats - existing
    or (p_details->>'addonSeats')::integer is distinct from p_booking.addon_seats + existing + additional
    or p_booking.seats + existing + additional > public.account_beta_checkout_capacity(p_booking.account_id) then
    raise exception 'Zu wenige freie Cloud-Plätze für diese Buchung' using errcode = '55000';
  end if;
end;
$function$;

revoke all on function public.account_subscription_validate_quote(public.cloud_beta_subscriptions, jsonb) from public, anon, authenticated;

grant all on function public.account_subscription_validate_quote(public.cloud_beta_subscriptions, jsonb) to service_role;

create or replace function public.cloud_beta_bind_setup()
  returns trigger
  language plpgsql
  security definer
  set search_path to ''
  as $function$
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

create or replace function public.marketplace_cloud_actor_limit_reached (
  p_workspace_id uuid,
  p_actor        uuid
)
  returns boolean
  language plpgsql
  stable
  set search_path to ''
  as $function$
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
$function$;

create or replace function public.marketplace_cloud_ip_purchase (
  p_action        text,
  p_workspace_id  uuid,
  p_request_id    uuid,
  p_connection_id uuid,
  p_display_name  text,
  p_user_id       uuid,
  p_attempt_id    uuid,
  p_price_cents   bigint,
  p_order_id      text
)
  returns jsonb
  language plpgsql
  set search_path to ''
  as $function$
declare v_purchase public.marketplace_cloud_ip_purchases;
begin
  -- Derselbe globale Lock wie bei Einrichtung und Reservierung.
  perform pg_advisory_xact_lock(91731,1);
  -- Eine bereits abgesendete Zahlung auch bei inzwischen abgelaufenem Abo verbuchen.
  if p_action not in ('ordered','failed') and (not public.marketplace_sync_authorization_valid(p_workspace_id,p_user_id)
      or not public.marketplace_local_extension_user_valid(p_user_id)) then
    raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_request_id is null or (p_connection_id is null and (p_display_name is null or char_length(btrim(p_display_name)) not between 1 and 120 or p_display_name ~ '[[:cntrl:]]'))
    or (p_connection_id is not null and p_display_name is not null) then raise exception 'Ungültige Kontoeinrichtung' using errcode='22023'; end if;
  if p_action not in ('ordered','failed') and p_connection_id is not null and not exists(select 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' and status not in ('paused','blocked') and not account_banned) then
    raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_action='reconcile' then
    -- Verlassene Einrichtungen erst nach Schonfrist und verifiziertem Bestandsimport freigeben.
    -- Ohne bekannte Bestellkennung bleibt die Zahlung ungeklärt und dauerhaft gesperrt.
    -- Auch nach einem abgebrochenen Kauf bleibt die importierte IP beim Besteller.
    update public.marketplace_cloud_ips ip set slot_owner_id=p.requested_by
      from public.marketplace_cloud_ip_purchases p
      where p.state='ordered' and p.provider_order_id=ip.order_reference and ip.slot_owner_id is null;
    update public.marketplace_cloud_ip_purchases purchase set state='completed',updated_at=clock_timestamp()
      where purchase.state='ordered' and purchase.created_at<clock_timestamp()-interval '2 minutes'
      and exists(select 1 from public.marketplace_cloud_ips ip where ip.order_reference=purchase.provider_order_id
        and ip.enabled and ip.retired_after_ban_at is null and ip.country_code='DE' and ip.is_dedicated_isp and ip.verified_at is not null and ip.expires_at>clock_timestamp());
    return jsonb_build_object('status','completed');
  end if;
  select * into v_purchase from public.marketplace_cloud_ip_purchases where workspace_id=p_workspace_id and requested_by=p_user_id and request_id=p_request_id for update;
  if found and (v_purchase.connection_id is distinct from p_connection_id or v_purchase.display_name is distinct from case when p_connection_id is null then btrim(p_display_name) end) then
    raise exception 'Einrichtungskennung bereits verwendet' using errcode='23505'; end if;
  if p_action='complete' then
    if v_purchase.id is null then return jsonb_build_object('status','completed'); end if;
    if v_purchase.state='completed' then return jsonb_build_object('status','completed'); end if;
    if v_purchase.state<>'ordered' or not exists(select 1 from public.marketplace_cloud_setups where workspace_id=p_workspace_id and requested_by=p_user_id and request_id=p_request_id and state<>'cancelled') then
      raise exception 'Bestellung noch nicht zugeordnet' using errcode='55000'; end if;
    update public.marketplace_cloud_ip_purchases set state='completed',updated_at=clock_timestamp() where id=v_purchase.id;
    return jsonb_build_object('status','completed');
  elsif p_action in ('ordered','failed') then
    if v_purchase.id is null or v_purchase.attempt_id is distinct from p_attempt_id or v_purchase.state<>'submitting' then
      raise exception 'Bestellversuch wurde geändert' using errcode='42501'; end if;
    if p_action='ordered' and (p_order_id is null or p_order_id !~ '^[1-9][0-9]{0,15}$') then raise exception 'Ungültige Anbieterbestellung' using errcode='22023'; end if;
    update public.marketplace_cloud_ip_purchases set state=case when p_action='ordered' then 'ordered' else 'failed' end,
      provider_order_id=case when p_action='ordered' then p_order_id end,updated_at=clock_timestamp() where id=v_purchase.id returning * into v_purchase;
  elsif p_action is null or p_action not in ('inspect','claim') then raise exception 'Ungültiger Bestellschritt' using errcode='22023'; end if;
  if v_purchase.id is not null then
    return case v_purchase.state when 'ordered' then jsonb_build_object('status','ordered','orderId',v_purchase.provider_order_id)
      when 'completed' then jsonb_build_object('status','available') when 'failed' then jsonb_build_object('status','purchase_failed')
      else jsonb_build_object('status','purchase_pending') end;
  end if;
  -- Zwischen Bestandsprüfung und Kauf kann ein paralleler Aufruf das Konto bereits einrichten.
  if exists(select 1 from public.marketplace_cloud_setups c where c.workspace_id=p_workspace_id
      and ((c.requested_by=p_user_id and c.request_id=p_request_id) or (c.connection_id=p_connection_id and c.state<>'cancelled'))) then
    return jsonb_build_object('status','available');
  end if;
  if p_connection_id is null and (select count(*) from public.marketplace_connections c
      where c.workspace_id=p_workspace_id and c.marketplace='vinted')>=10 then
    return jsonb_build_object('status','limit_reached');
  end if;
  if public.marketplace_cloud_actor_limit_reached(p_workspace_id,p_user_id) then return jsonb_build_object('status','limit_reached'); end if;
  if exists(select 1 from public.marketplace_cloud_ip_purchases where state in ('submitting','ordered')) then return jsonb_build_object('status','purchase_pending'); end if;
  if exists(select 1 from public.marketplace_cloud_ips ip where (ip.slot_owner_id is null or ip.slot_owner_id=p_user_id)
    and ip.enabled and ip.retired_after_ban_at is null and ip.country_code='DE' and ip.is_dedicated_isp and ip.verified_at is not null and ip.expires_at>clock_timestamp()
    and not exists(select 1 from public.marketplace_cloud_setups setup where setup.cloud_ip_id=ip.id and setup.state<>'cancelled')) then return jsonb_build_object('status','available'); end if;
  -- Auch gesperrte und deaktivierte IPs kosten bis zum Mietende Geld.
  -- Auf dem bestehenden Kauf-Lock prüfen, bevor eine neue Zahlung erlaubt wird.
  if exists(
    select 1 from public.cloud_beta_subscriptions b
    where ((b.account_id=p_user_id and public.account_beta_has_access(b)
            and public.account_beta_owns_workspace(p_user_id,p_workspace_id))
      or (b.account_id is null and b.workspace_id=p_workspace_id and public.cloud_beta_is_paid(p_workspace_id)))
      and (select count(*) from public.marketplace_cloud_ips ip
           where ip.slot_owner_id=p_user_id and ip.expires_at>clock_timestamp()) >= b.seats + public.account_cloud_addon_seats(b)
  ) then return jsonb_build_object('status','limit_reached'); end if;
  if p_action='inspect' then return jsonb_build_object('status','missing'); end if;
  if p_attempt_id is null or p_price_cents is null or p_price_cents<0 then raise exception 'Ungültige Kaufabsicht' using errcode='22023'; end if;
  insert into public.marketplace_cloud_ip_purchases(workspace_id,requested_by,request_id,connection_id,display_name,attempt_id,price_cents)
    values(p_workspace_id,p_user_id,p_request_id,p_connection_id,case when p_connection_id is null then btrim(p_display_name) end,p_attempt_id,p_price_cents);
  return jsonb_build_object('status','submit');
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
   if found then used_slots:=public.account_beta_used(b.id); free_slots:=greatest(0,b.seats+public.account_cloud_addon_seats(b)-used_slots);
   else
     select count(*)::integer into used_slots from public.marketplace_cloud_setups where workspace_id=p_workspace_id and state<>'cancelled';
     free_slots:=0;
     if public.marketplace_can_manage_cloud(p_workspace_id) then free_slots:=greatest(0,least(10-used_slots,
       (select a.ip_limit from public.marketplace_cloud_ip_allowances a where a.workspace_id=p_workspace_id)-used_slots,
       case when public.cloud_beta_is_paid(p_workspace_id) then 1-used_slots else public.account_beta_free_inventory() end)); end if;
   end if;
   return next;
 end;
$function$;

alter table public.account_subscription_changes
  add column addon_subscription_id text;

alter table public.account_subscription_changes
  add constraint account_subscription_changes_addon_subscription_id_key unique (addon_subscription_id);

alter table public.account_subscription_changes
  add column addon_paid_until timestamp with time zone;

alter table public.account_subscription_changes
  add column addon_cancels_at timestamp with time zone;

alter table public.account_subscription_changes
  add column addon_status text;

alter table public.account_subscription_changes
  add column addon_reconciled_at timestamp with time zone;

create index account_addon_refresh_idx on public.account_subscription_changes (addon_reconciled_at)
  where addon_subscription_id is not null and (addon_status <> all (array['canceled'::text, 'incomplete_expired'::text]));

alter table public.marketplace_cloud_setups
  add column addon_change_id uuid;

alter table public.marketplace_cloud_setups
  add constraint marketplace_cloud_setups_addon_change_id_fkey foreign key (addon_change_id) references public.account_subscription_changes(id) on delete restrict;

create index marketplace_cloud_setup_addon_idx on public.marketplace_cloud_setups (addon_change_id)
  where addon_change_id is not null;
