-- Zweck: Plattform-Übersicht um laufende Abo-Kennzahlen (aktive Abos, Kündigungen, Zusatzplätze,
-- laufender Monatsumsatz in EUR-Cent) für Betreiber erweitern.
-- Betroffen: ausschließlich public.platform_error_events_summary() (lesend, nur Betreiber).
create or replace function public.platform_error_events_summary()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_now timestamptz := statement_timestamp();
  v_start timestamptz;
begin
  if not public.is_platform_operator() then raise exception 'Kein Betreiberzugriff' using errcode = '42501'; end if;
  select seen_at into v_start from public.platform_error_reads where operator_id=auth.uid() and event_id is null;
  return (with visible_events as (
      select e.id, e.area, e.severity, e.occurred_at
      from public.platform_error_events e
      left join public.marketplace_listing_jobs j on e.source='marketplace_listing_jobs' and j.workspace_id=e.workspace_id
        and j.id=case when e.reference_id ~ '^[0-9]{1,18}$' then e.reference_id::bigint end
      where e.occurred_at >= v_now - interval '30 days'
        and not public.platform_is_user_notice(e.source, e.code, e.detail->>'state', e.message)
        and not (
          e.source='marketplace_listing_jobs'
          and e.code='provider_unconfirmed_save_response'
          and (
            j.state='confirmed'
            or (j.state='outcome_unknown' and j.provider_result ? 'uploadedPhotoFolders' and e.occurred_at > v_now - interval '5 minutes')
          )
        )
    )
    select coalesce((select jsonb_object_agg(s.area, jsonb_build_object('lastDay', s.last_day, 'errorsLastDay', s.errors_last_day, 'lastAt', s.last_at))
      from (select e.area,
          count(*) filter (where e.occurred_at > v_now - interval '24 hours') as last_day,
          count(*) filter (where e.severity = 'error' and e.occurred_at > v_now - interval '24 hours') as errors_last_day,
          max(e.occurred_at) as last_at
        from visible_events e group by e.area) s), '{}'::jsonb)
    || jsonb_build_object('openApplications',(select count(*) from public.beta_applications where status='open'),
      'applicationsToday',(select count(*) from public.beta_applications where status='open'
        and created_at>=date_trunc('day',v_now,'Europe/Berlin')),
      'openTickets',(select count(*) from public.support_tickets where status in ('new','open','waiting')),
      'newTickets',(select count(*) from public.support_tickets where status='new'),
      'checkedAt',v_now,
      'hours',coalesce((select jsonb_agg(jsonb_build_object('bucket',b.bucket,'errors',b.errors,'warnings',b.warnings))
        from (select floor(extract(epoch from (v_now-e.occurred_at))/3600)::integer as bucket,
          count(*) filter (where e.severity='error') as errors, count(*) filter (where e.severity='warning') as warnings
          from visible_events e
          where e.occurred_at>v_now-interval '24 hours'
          group by 1) b),'[]'::jsonb),
      'unseenIds',coalesce((select jsonb_agg(e.id order by e.occurred_at desc,e.id desc)
        from visible_events e
        where e.occurred_at>=v_start
          and not exists (select 1 from public.platform_error_reads r where r.operator_id=auth.uid() and r.event_id=e.id)),'[]'::jsonb),
      'subscriptions',(
        with active_accounts as (
          select s.id,
            s.plan_key,
            s.cancels_at,
            coalesce(
              s.addon_seats,
              greatest(s.seats - coalesce((public.account_subscription_plan(s.plan_key)->>'includedSeats')::integer, 1), 0)
            ) as bundled_addons,
            coalesce((
              select sum((c.details->>'additionalSeats')::integer)
              from public.account_subscription_changes c
              where c.booking_id = s.id
                and c.details->>'subscriptionId' = s.subscription_id
                and c.status = 'applied'
                and c.addon_status in ('active', 'past_due')
                and c.addon_paid_until > v_now
                and (c.addon_cancels_at is null or c.addon_cancels_at > v_now)
            ), 0)::integer as extra_paid_addons
          from public.cloud_beta_subscriptions s
          where s.account_id is not null
            and s.subscription_status in ('active', 'past_due')
            and s.paid_from <= v_now
            and s.paid_until > v_now
            and (s.cancels_at is null or s.cancels_at > v_now)
        ),
        active_pilots as (
          select s.seats, s.cancels_at
          from public.cloud_beta_subscriptions s
          where s.workspace_id is not null
            and s.account_id is null
            and s.paid_until > v_now
            and s.subscription_status in ('active', 'past_due')
            and (s.cancels_at is null or s.cancels_at > v_now)
            and public.workspace_access_is_valid(s.workspace_id)
        )
        select jsonb_build_object(
          'activeCount', (select count(*)::integer from active_accounts) + (select count(*)::integer from active_pilots),
          'cancelingCount', (select count(*)::integer from active_accounts where cancels_at is not null)
            + (select count(*)::integer from active_pilots where cancels_at is not null),
          'addonSeats', coalesce((select sum(bundled_addons + extra_paid_addons)::integer from active_accounts), 0),
          'monthlyRevenueCents', coalesce((
            select sum(
              coalesce((public.account_subscription_plan(a.plan_key)->>'amountCents')::integer, 0)
              + (a.bundled_addons + a.extra_paid_addons) * 999
            )::integer
            from active_accounts a
          ), 0) + coalesce((select sum(p.seats * 999)::integer from active_pilots p), 0)
        )
      )));
end;
$$;

revoke all on function public.platform_error_events_summary() from public, anon, service_role;
grant execute on function public.platform_error_events_summary() to authenticated;
