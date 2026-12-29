-- Paketwechsel erhalten IP-Zuordnungen und trennen Monatsguthaben von Creditkäufen.
alter table public.cloud_beta_subscriptions
  add column plan_key text not null default 'beta' check (plan_key in ('beta','standard','pro','ultra')),
  add column addon_seats integer check (addon_seats >= 0),
  add column period_credit_granted integer check (period_credit_granted >= 0),
  add column first_paid_at timestamptz,
  add column scheduled_plan_key text check (scheduled_plan_key in ('beta','standard','pro','ultra'));

alter table public.workspace_licenses add column account_subscription_id bigint
  references public.cloud_beta_subscriptions(id) on delete restrict;
create index workspace_licenses_account_subscription_idx on public.workspace_licenses(account_subscription_id)
  where account_subscription_id is not null;

alter table public.marketplace_cloud_setups
  add column subscription_slot_type text check (subscription_slot_type in ('included','addon'));

create function public.account_subscription_plan(p_plan_key text)
returns jsonb language sql immutable security invoker set search_path = '' as $$
  select jsonb_build_object('key',key,'rank',rank,'amountCents',amount_cents,
    'includedSeats',included_seats,'credits',credits)
  from (values ('beta',0,999,1,250),('standard',1,1999,1,500),
    ('pro',2,3599,3,1500),('ultra',3,5999,6,3000))
    plans(key,rank,amount_cents,included_seats,credits)
  where key = p_plan_key;
$$;

create table public.account_subscription_changes (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references auth.users(id) on delete restrict,
  booking_id bigint not null references public.cloud_beta_subscriptions(id) on delete restrict,
  expected_revision bigint not null,
  details jsonb not null check (jsonb_typeof(details) = 'object'),
  status text not null default 'quoted' check (status in
    ('quoted','processing','pending_payment','applied','scheduled','failed','expired','canceled')),
  expires_at timestamptz not null,
  invoice_id text unique,
  schedule_id text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.account_subscription_changes is 'Serverseitige Preisvorschauen und einmalige Stripe-Paketwechsel je zahlendem Konto.';
create index account_subscription_changes_booking_idx on public.account_subscription_changes(booking_id,created_at desc);
create unique index account_subscription_change_inflight on public.account_subscription_changes(account_id)
  where status in ('processing','pending_payment','scheduled');
alter table public.account_subscription_changes enable row level security;
revoke all on public.account_subscription_changes from public,anon,authenticated;
grant select,insert,update on public.account_subscription_changes to service_role;
create policy "Paketwechsel serverseitig lesen" on public.account_subscription_changes for select to service_role using (true);
create policy "Paketwechsel serverseitig anlegen" on public.account_subscription_changes for insert to service_role with check (true);
create policy "Paketwechsel serverseitig aktualisieren" on public.account_subscription_changes for update to service_role using (true) with check (true);

create table public.account_subscription_credit_grants (
  id bigint generated always as identity primary key,
  booking_id bigint not null references public.cloud_beta_subscriptions(id) on delete restrict,
  stripe_invoice_id text not null unique,
  change_id uuid unique references public.account_subscription_changes(id) on delete restrict,
  period_start timestamptz not null,
  period_end timestamptz not null check (period_end > period_start),
  plan_key text not null check (plan_key in ('beta','standard','pro','ultra')),
  credits integer not null check (credits >= 0),
  kind text not null check (kind in ('renewal','upgrade','legacy')),
  created_at timestamptz not null default now()
);
comment on table public.account_subscription_credit_grants is 'Einmalig bestätigte Monats- und Upgradegutschriften; verknüpft mit bezahlten Stripe-Rechnungen.';
create index account_subscription_credit_grants_booking_idx on public.account_subscription_credit_grants(booking_id,period_start);
alter table public.account_subscription_credit_grants enable row level security;
revoke all on public.account_subscription_credit_grants from public,anon,authenticated;
grant select,insert on public.account_subscription_credit_grants to service_role;
revoke all on sequence public.account_subscription_credit_grants_id_seq from public,anon,authenticated,service_role;
grant usage,select on sequence public.account_subscription_credit_grants_id_seq to service_role;
create policy "Abo-Gutschriften serverseitig lesen" on public.account_subscription_credit_grants for select to service_role using (true);
create policy "Abo-Gutschriften serverseitig buchen" on public.account_subscription_credit_grants for insert to service_role with check (true);

-- Erst hier existieren sowohl die Tarifrechnungen als auch die zugehörigen Gutschriften.
alter table public.membership_receipts
  add constraint membership_receipts_invoice_id_fkey foreign key (invoice_id) references public.account_subscription_credit_grants(stripe_invoice_id);

-- Alte Beta-Mengen enthalten genau einen Paketplatz. Die übrigen Plätze bleiben Zusätze.
-- Die Zuordnung wird unter derselben Sperre wie Cloud-Einrichtungen dauerhaft nachgetragen;
-- bestehende Verbindungen, Anbieterprofile und IP-Adressen werden nicht geändert.
create function public.account_subscription_prepare(p_booking_id bigint)
returns public.cloud_beta_subscriptions language plpgsql volatile security invoker set search_path = '' as $$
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
$$;

create function public.account_subscription_slot_counts(p_booking_id bigint)
returns table(included_used integer,addon_used integer) language sql stable security invoker set search_path = '' as $$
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
$$;

create function public.account_subscription_new_included_limit(p_booking public.cloud_beta_subscriptions)
returns integer language sql stable security invoker set search_path = '' as $$
  select least((public.account_subscription_plan(p_booking.plan_key)->>'includedSeats')::integer,
    coalesce((public.account_subscription_plan(p_booking.scheduled_plan_key)->>'includedSeats')::integer,2147483647),
    coalesce((select min((public.account_subscription_plan(c.details->>'targetPlanKey')->>'includedSeats')::integer)
      from public.account_subscription_changes c where c.booking_id = p_booking.id
        and c.status in ('processing','pending_payment','scheduled')),2147483647));
$$;

create function public.account_subscription_workspace_paid_until(p_workspace_id uuid)
returns timestamptz language sql stable security definer set search_path = '' as $$
  -- Die kostenlose Beta begrenzt weder das Kontopaket noch einen bezahlten Pilotvertrag.
  select max(paid.until) from (
    select least(booking.paid_until,booking.cancels_at) as until
    from public.cloud_beta_subscriptions booking join public.workspace_members member
      on member.user_id = booking.account_id and member.role = 'owner' and member.workspace_id = p_workspace_id
    left join public.workspace_licenses license on license.workspace_id = p_workspace_id
    where public.account_beta_has_access(booking)
      and (license.account_subscription_id is null
        or license.account_subscription_id = booking.id)
    union all
    select least(pilot.paid_until,pilot.cancels_at)
    from public.cloud_beta_subscriptions pilot
    where pilot.workspace_id = p_workspace_id and pilot.subscription_status in ('active','past_due')
      and pilot.paid_until > now() and (pilot.cancels_at is null or pilot.cancels_at > now())
  ) paid;
$$;

create function public.account_subscription_checkout_eligible(p_actor uuid,p_plan_key text)
returns boolean language sql stable security invoker set search_path = '' as $$
  select case when public.account_subscription_plan(p_plan_key) is null then false
    when p_plan_key = 'beta' then coalesce((public.account_beta_license(p_actor)->>'eligible')::boolean,false)
    else exists(select 1 from public.workspace_members member join public.workspaces workspace on workspace.id = member.workspace_id
      left join public.workspace_licenses license on license.workspace_id = workspace.id
      left join public.beta_applications application on application.id = license.beta_application_id
      where member.user_id = p_actor and member.role = 'owner' and workspace.archived_at is null
        and coalesce(license.status,'active') not in ('pending','suspended') and application.revoked_at is null) end;
$$;

create function public.account_subscription_checkout_claim(p_actor uuid,p_plan_key text,p_addon_seats integer default 0)
returns public.cloud_beta_subscriptions language plpgsql volatile security invoker set search_path = '' as $$
declare booking public.cloud_beta_subscriptions; plan jsonb; total integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(91731,1);
  plan := public.account_subscription_plan(p_plan_key);
  if plan is null or p_addon_seats is null or p_addon_seats < 0 or p_addon_seats > 99998
    or not public.account_subscription_checkout_eligible(p_actor,p_plan_key) then
    raise exception 'Kein buchbarer Zugang' using errcode = '42501';
  end if;
  total := (plan->>'includedSeats')::integer + p_addon_seats;
  select * into booking from public.cloud_beta_subscriptions where account_id = p_actor for update;
  if booking.subscription_status = 'checkout_pending' then
    perform public.validate_subscription_team(p_actor,booking.plan_key,'[]',false);
    return booking;
  end if;
  if booking.id is not null and booking.subscription_status not in ('available','canceled','incomplete_expired') then
    raise exception 'Abo vorhanden' using errcode = '55000';
  end if;
  perform public.validate_subscription_team(p_actor,p_plan_key,'[]',false);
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
$$;

create function public.account_subscription_validate_change(p_booking public.cloud_beta_subscriptions,p_target_plan text)
returns void language plpgsql stable security invoker set search_path = '' as $$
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
  if (target->>'rank')::integer < (public.account_subscription_plan(p_booking.plan_key)->>'rank')::integer then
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
$$;

-- Vorschau und Bestätigung prüfen denselben Stand unter der Buchungssperre.
-- Die Bestätigung einer Nachbuchung ist zugleich ihre dauerhafte Zuordnung.
alter table public.account_subscription_changes
  add column addon_subscription_id text unique,
  add column addon_paid_until timestamptz,
  add column addon_cancels_at timestamptz,
  add column addon_status text,
  add column addon_reconciled_at timestamptz;
create index account_addon_refresh_idx on public.account_subscription_changes(addon_reconciled_at)
  where addon_subscription_id is not null and addon_status not in ('canceled','incomplete_expired');
alter table public.marketplace_cloud_setups add column addon_change_id uuid
  references public.account_subscription_changes(id) on delete restrict;
create index marketplace_cloud_setup_addon_idx on public.marketplace_cloud_setups(addon_change_id)
  where addon_change_id is not null;

create function public.account_cloud_addons(p_booking public.cloud_beta_subscriptions)
returns table(change_id uuid,quantity integer,paid_until timestamptz,cancels_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select c.id,(c.details->>'additionalSeats')::integer,c.addon_paid_until,least(c.addon_cancels_at,p_booking.cancels_at)
    from public.account_subscription_changes c
    where c.booking_id = p_booking.id and c.details->>'subscriptionId' = p_booking.subscription_id
      and c.status = 'applied' and c.addon_status in ('active','past_due','gift')
      and c.addon_paid_until > now() and (c.addon_cancels_at is null or c.addon_cancels_at > now())
      and public.account_beta_has_access(p_booking);
$$;
revoke all on function public.account_cloud_addons(public.cloud_beta_subscriptions) from public,anon,authenticated;
grant execute on function public.account_cloud_addons(public.cloud_beta_subscriptions) to service_role;

create function public.account_cloud_addon_seats(p_booking public.cloud_beta_subscriptions)
returns integer language sql stable security invoker set search_path = '' as $$
  select coalesce(sum(quantity),0)::integer from public.account_cloud_addons(p_booking);
$$;
revoke all on function public.account_cloud_addon_seats(public.cloud_beta_subscriptions) from public,anon,authenticated;
grant execute on function public.account_cloud_addon_seats(public.cloud_beta_subscriptions) to service_role;

create function public.account_cloud_addon_apply(
  p_actor uuid,p_change_id uuid,p_parent_id text,p_subscription_id text,p_status text,
  p_invoice_id text,p_paid_until timestamptz,p_cancels_at timestamptz,p_expected_update timestamptz
)
returns text language plpgsql volatile security invoker set search_path = '' as $$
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
$$;
revoke all on function public.account_cloud_addon_apply(uuid,uuid,text,text,text,text,timestamptz,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.account_cloud_addon_apply(uuid,uuid,text,text,text,text,timestamptz,timestamptz,timestamptz) to service_role;

create function public.account_subscription_validate_quote(p_booking public.cloud_beta_subscriptions,p_details jsonb)
returns void language plpgsql volatile security invoker set search_path = '' as $$
declare additional integer; existing integer;
begin
  if p_details->>'kind' is distinct from 'addon' then
    perform public.account_subscription_validate_change(p_booking,p_details->>'targetPlanKey');
    perform public.validate_subscription_team(p_booking.account_id,p_details->>'targetPlanKey',
      coalesce(p_details->'teamRemovalIds','[]'),
      (public.account_subscription_plan(p_details->>'targetPlanKey')->>'rank')::integer
        < (public.account_subscription_plan(p_booking.plan_key)->>'rank')::integer);
    return;
  end if;
  if p_details ? 'teamRemovalIds' then raise exception 'team_selection_invalid' using errcode='P0001'; end if;
  if not public.account_subscription_checkout_eligible(p_booking.account_id,'standard') then
    raise exception 'Kein buchbarer Zugang' using errcode='42501';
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
$$;
revoke all on function public.account_subscription_validate_quote(public.cloud_beta_subscriptions,jsonb) from public,anon,authenticated;
grant execute on function public.account_subscription_validate_quote(public.cloud_beta_subscriptions,jsonb) to service_role;

create function public.account_subscription_change_create(p_actor uuid,p_booking_id bigint,p_expected_revision bigint,p_details jsonb)
returns public.account_subscription_changes language plpgsql volatile security invoker set search_path = '' as $$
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
$$;

create function public.account_subscription_change_claim(p_actor uuid,p_change_id uuid)
returns public.account_subscription_changes language plpgsql volatile security invoker set search_path = '' as $$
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
$$;

create function public.account_subscription_change_update(p_change_id uuid,p_status text,p_invoice_id text default null,p_schedule_id text default null)
returns public.account_subscription_changes language plpgsql volatile security invoker set search_path = '' as $$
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
$$;

create function public.account_subscription_apply(
  p_actor uuid,p_revision bigint,p_subscription_id text,p_status text,p_cancels_at timestamptz,
  p_plan_key text,p_paid_from timestamptz,p_paid_until timestamptz,p_invoice_id text,
  p_change_id uuid default null,p_proration_at timestamptz default null,p_addon_seats integer default 0
)
returns public.cloud_beta_subscriptions language plpgsql volatile security invoker set search_path = '' as $$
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
$$;

revoke all on function public.account_subscription_plan(text) from public,anon,authenticated;
grant execute on function public.account_subscription_plan(text) to service_role;
revoke all on function public.account_subscription_prepare(bigint) from public,anon,authenticated;
grant execute on function public.account_subscription_prepare(bigint) to service_role;
revoke all on function public.account_subscription_slot_counts(bigint) from public,anon,authenticated;
grant execute on function public.account_subscription_slot_counts(bigint) to service_role;
revoke all on function public.account_subscription_new_included_limit(public.cloud_beta_subscriptions) from public,anon,authenticated;
grant execute on function public.account_subscription_new_included_limit(public.cloud_beta_subscriptions) to service_role;
revoke all on function public.account_subscription_workspace_paid_until(uuid) from public,anon,authenticated;
grant execute on function public.account_subscription_workspace_paid_until(uuid) to service_role;
revoke all on function public.account_subscription_checkout_eligible(uuid,text) from public,anon,authenticated;
grant execute on function public.account_subscription_checkout_eligible(uuid,text) to service_role;
revoke all on function public.account_subscription_checkout_claim(uuid,text,integer) from public,anon,authenticated;
grant execute on function public.account_subscription_checkout_claim(uuid,text,integer) to service_role;
revoke all on function public.account_subscription_validate_change(public.cloud_beta_subscriptions,text) from public,anon,authenticated;
grant execute on function public.account_subscription_validate_change(public.cloud_beta_subscriptions,text) to service_role;
revoke all on function public.account_subscription_change_create(uuid,bigint,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.account_subscription_change_create(uuid,bigint,bigint,jsonb) to service_role;
revoke all on function public.account_subscription_change_claim(uuid,uuid) from public,anon,authenticated;
grant execute on function public.account_subscription_change_claim(uuid,uuid) to service_role;
revoke all on function public.account_subscription_change_update(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.account_subscription_change_update(uuid,text,text,text) to service_role;
revoke all on function public.account_subscription_apply(uuid,bigint,text,text,timestamptz,text,timestamptz,timestamptz,text,uuid,timestamptz,integer) from public,anon,authenticated;
grant execute on function public.account_subscription_apply(uuid,bigint,text,text,timestamptz,text,timestamptz,timestamptz,text,uuid,timestamptz,integer) to service_role;
