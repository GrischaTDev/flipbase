-- Bezahlte Laufzeiten aus cloud_beta_subscriptions unabhängig vom Ende der kostenlosen workspace_licenses anwenden.
-- Aus dem Vergleich der vollständigen Migrationshistorie mit den geänderten Schemafunktionen erzeugt.

set local check_function_bodies = off;

create or replace function public.account_beta_license (
  p_actor uuid
)
  returns jsonb
  language sql
  stable
  set search_path to ''
  as $function$
  with owned as (
    select license.access_source,license.status,license.starts_at,license.ends_at,license.ended_at,
      booking.plan_key,public.account_beta_has_access(booking) as paid,
      coalesce(booking.first_paid_at,booking.paid_from) as first_payment
    from public.workspace_members member
    join public.workspaces workspace on workspace.id = member.workspace_id
    left join public.workspace_licenses license on license.workspace_id = workspace.id
    left join public.beta_applications application on application.id = license.beta_application_id
    left join public.cloud_beta_subscriptions booking on booking.account_id = member.user_id
    where member.user_id = p_actor and member.role = 'owner' and workspace.archived_at is null
      and coalesce(license.status,'active') not in ('pending','suspended') and application.revoked_at is null
  ), eligible as (
    select * from owned
    where (paid and plan_key = 'beta')
      or (access_source = 'beta' and ended_at is null and starts_at <= now()
        and ((status = 'active' and ends_at > now())
          or (paid and first_payment >= starts_at and first_payment < ends_at)))
  )
  select jsonb_build_object('access',count(*) > 0,'eligible',count(*) > 0,
    'endsAt',max(ends_at) filter(where first_payment is null)) from eligible;
$function$;

create or replace function public.account_subscription_validate_change (
  p_booking     public.cloud_beta_subscriptions,
  p_target_plan text
)
  returns void
  language plpgsql
  stable
  set search_path to ''
  as $function$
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

create or replace function public.account_subscription_workspace_paid_until (
  p_workspace_id uuid
)
  returns timestamp with time zone
  language sql
  stable
  security definer
  set search_path to ''
  as $function$
  -- Die kostenlose Beta begrenzt weder das Kontopaket noch einen bezahlten Pilotvertrag.
  select max(paid.until) from (
    select least(booking.paid_until,booking.cancels_at) as until
    from public.cloud_beta_subscriptions booking join public.workspace_members member
      on member.user_id = booking.account_id and member.role = 'owner' and member.workspace_id = p_workspace_id
    left join public.workspace_licenses license on license.workspace_id = p_workspace_id
    where public.account_beta_has_access(booking)
      and (license.account_subscription_id is null
        or (license.account_subscription_id = booking.id
          and (booking.plan_key in ('pro','ultra') or public.account_subscription_active_workspaces(booking.account_id) <= 1)))
    union all
    select least(pilot.paid_until,pilot.cancels_at)
    from public.cloud_beta_subscriptions pilot
    where pilot.workspace_id = p_workspace_id and pilot.subscription_status in ('active','past_due')
      and pilot.paid_until > now() and (pilot.cancels_at is null or pilot.cancels_at > now())
  ) paid;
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
      and exists(select 1 from public.cloud_beta_subscriptions s where s.id = c.cloud_subscription_id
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
    for update of c skip locked
  loop
    update public.marketplace_browser_sessions set state = 'stopping',stop_reason = 'requested'
      where workspace_id = setup.workspace_id and connection_id = setup.connection_id and state = 'active';
    update public.marketplace_cloud_setups set state = 'cleanup_pending',updated_at = clock_timestamp() where id = setup.id;
  end loop;
end;
$function$;

create or replace function public.list_my_workspace_access()
  returns table (
    workspace_id  uuid,
    access_status text,
    ends_at       timestamp with time zone,
    server_time   timestamp with time zone
  )
  language sql
  stable
  security definer
  set search_path to ''
  as $function$
  select member.workspace_id,
    case when application.revoked_at is not null then 'revoked'
      when license.status = 'pending' then 'pending'
      when license.status = 'suspended' then 'suspended'
      when paid.until > now() then 'active'
      when license.account_subscription_id is not null then 'expired'
      when license.ended_at is not null then 'ended'
      when not public.workspace_access_is_valid(member.workspace_id) then 'expired'
      else 'active' end,
    case when paid.until > now() then paid.until
      when license.ends_at > now() and not public.workspace_access_is_valid(member.workspace_id) then null
      else license.ends_at end,now()
  from public.workspace_members member
  left join public.workspace_licenses license on license.workspace_id = member.workspace_id
  left join public.beta_applications application on application.id = license.beta_application_id
  cross join lateral (select public.account_subscription_workspace_paid_until(member.workspace_id) as until) paid
  where member.user_id = (select auth.uid());
$function$;

create or replace function public.workspace_access_is_valid (
  p_workspace_id uuid
)
  returns boolean
  language sql
  stable
  security definer
  set search_path to ''
  as $function$
  select exists(select 1 from public.workspaces where id = p_workspace_id)
    and not exists(select 1 from public.workspace_licenses license
      left join public.beta_applications application on application.id = license.beta_application_id
      where license.workspace_id = p_workspace_id
        and (license.status in ('pending','suspended') or application.revoked_at is not null))
    and (coalesce(public.account_subscription_workspace_paid_until(p_workspace_id) > now(),false)
      or not exists(select 1 from public.workspace_licenses license where license.workspace_id = p_workspace_id
        and (license.account_subscription_id is not null or license.status <> 'active'
          or license.ended_at is not null or license.ends_at <= now()
          -- Nach der ersten Zahlung lebt die Gratiszeit auch bei einer offenen Wiederbuchung nicht auf.
          or (license.access_source = 'beta' and (
            exists(select 1 from public.workspace_members owner
              join public.cloud_beta_subscriptions booking on booking.account_id = owner.user_id
              where owner.workspace_id = p_workspace_id and owner.role = 'owner'
                and (booking.first_paid_at is not null or booking.paid_from is not null))
            or exists(select 1 from public.cloud_beta_subscriptions pilot
              where pilot.workspace_id = p_workspace_id
                and (pilot.first_paid_at is not null or pilot.paid_until is not null)))))));
$function$;
