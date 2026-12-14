-- Entfernt die alte Cloud-Pilot-Abrechnung je Arbeitsplatz.
-- Grund: Seit der kontoweiten Abrechnung gibt es keinen Pilotvertrag mehr; eine
-- lesende Prüfung der Produktion am 13.12.2026 ergab keine Pilotzeile und keine
-- gesetzten Pilot- oder Übernahmefelder.
-- Betroffen: public.cloud_beta_subscriptions (Spalten pilot_operation_id,
-- pilot_operation_started_at, pilot_operation_details, pilot_reserved_until,
-- legacy_workspace_id, legacy_price_id), Funktionen cloud_beta_workspace,
-- cloud_beta_checkout_attempt, account_subscription_pilot_status,
-- account_subscription_pilot_mutation_claim, account_subscription_pilot_mutation_release,
-- account_subscription_adopt_pilot und account_subscription_checkout_claim.

create or replace function public.account_subscription_checkout_claim(p_actor uuid,p_plan_key text,p_addon_seats integer default 0)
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
$$;

drop function public.account_subscription_adopt_pilot(uuid,bigint,bigint,text,text,text,timestamptz,timestamptz,text);
drop function public.account_subscription_pilot_mutation_release(uuid,uuid);
drop function public.account_subscription_pilot_mutation_claim(uuid,bigint,uuid,jsonb);
drop function public.account_subscription_pilot_status(uuid);
drop function public.cloud_beta_checkout_attempt(uuid,uuid);
drop function public.cloud_beta_workspace(uuid,uuid);

-- Destruktiv: die Spalten sind in der Produktion durchgehend leer (geprüft am 13.12.2026).
alter table public.cloud_beta_subscriptions
  drop constraint cloud_beta_pilot_operation_complete,
  drop column pilot_operation_id,
  drop column pilot_operation_started_at,
  drop column pilot_operation_details,
  drop column pilot_reserved_until,
  drop column legacy_workspace_id,
  drop column legacy_price_id;
