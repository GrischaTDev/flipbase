-- Blendet vorläufige Speicherhinweise (provider_unconfirmed_save_response) im Admin-Protokoll
-- leseseitig aus, solange die automatische Nachprüfung über Fotobelege (5 Min.) läuft oder das
-- Inserat bereits bestätigt wurde. Läuft das Zeitfenster ohne Bestätigung ab, erscheint der
-- Hinweis automatisch im Protokoll und in den ungelesenen Meldungen.
-- Migration unit 1: schema_changes
-- Transaction mode: transactional
-- Boundary reason: default

create or replace function public.platform_error_events_list(p_area text, p_before_id bigint default null, p_limit integer default 100)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_platform_operator() then raise exception 'Kein Betreiberzugriff' using errcode = '42501'; end if;
  if p_area not in ('all','vinted_sync','vinted_actions','kleinanzeigen','push','feed_bot','app') then raise exception 'Ungültiger Bereich' using errcode = '22023'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id',e.id,'occurredAt',e.occurred_at,'severity',e.severity,'source',e.source,'code',e.code,
      'area',e.area,'message',e.message,'accountLabel',e.account_label,'workspaceName',w.name,'userEmail',u.email,'referenceId',e.reference_id,
      'detail',case when j.state in ('confirmed','cancelled') then e.detail || jsonb_build_object('current_state',j.state) else e.detail end)
      order by e.occurred_at desc, e.id desc)
    from (select ev.* from public.platform_error_events ev
      left join public.marketplace_listing_jobs job on ev.source='marketplace_listing_jobs' and job.workspace_id=ev.workspace_id
        and job.id=case when ev.reference_id ~ '^[0-9]{1,18}$' then ev.reference_id::bigint end
      where (p_area='all' or ev.area=p_area) and (p_before_id is null or (ev.occurred_at,ev.id) < (select cursor_event.occurred_at,cursor_event.id from public.platform_error_events cursor_event where cursor_event.id=p_before_id))
        and ev.occurred_at >= now() - interval '30 days'
        and not (
          ev.source='marketplace_listing_jobs'
          and ev.code='provider_unconfirmed_save_response'
          and (
            job.state='confirmed'
            or (job.state='outcome_unknown' and job.provider_result ? 'uploadedPhotoFolders' and ev.occurred_at > now() - interval '5 minutes')
          )
        )
      order by ev.occurred_at desc, ev.id desc limit least(greatest(coalesce(p_limit,100),1),200)) e
    left join public.marketplace_listing_jobs j on e.source='marketplace_listing_jobs' and j.workspace_id=e.workspace_id
      and j.id=case when e.reference_id ~ '^[0-9]{1,18}$' then e.reference_id::bigint end
    left join public.workspaces w on w.id = e.workspace_id
    left join auth.users u on u.id = e.user_id), '[]'::jsonb);
end;
$$;

create or replace function public.platform_error_events_summary()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_now timestamptz := statement_timestamp();
  v_start timestamptz;
begin
  if not public.is_platform_operator() then raise exception 'Kein Betreiberzugriff' using errcode = '42501'; end if;
  select seen_at into v_start from public.platform_error_reads where operator_id=auth.uid() and event_id is null;
  return coalesce((select jsonb_object_agg(s.area, jsonb_build_object('lastDay', s.last_day, 'errorsLastDay', s.errors_last_day, 'lastAt', s.last_at))
    from (select e.area,
        count(*) filter (where e.occurred_at > v_now - interval '24 hours') as last_day,
        count(*) filter (where e.severity = 'error' and e.occurred_at > v_now - interval '24 hours') as errors_last_day,
        max(e.occurred_at) as last_at
      from public.platform_error_events e
      left join public.marketplace_listing_jobs j on e.source='marketplace_listing_jobs' and j.workspace_id=e.workspace_id
        and j.id=case when e.reference_id ~ '^[0-9]{1,18}$' then e.reference_id::bigint end
      where not (
        e.source='marketplace_listing_jobs'
        and e.code='provider_unconfirmed_save_response'
        and (
          j.state='confirmed'
          or (j.state='outcome_unknown' and j.provider_result ? 'uploadedPhotoFolders' and e.occurred_at > v_now - interval '5 minutes')
        )
      )
      group by e.area) s), '{}'::jsonb)
    || jsonb_build_object('openApplications',(select count(*) from public.beta_applications where status='open'),
      'applicationsToday',(select count(*) from public.beta_applications where status='open'
        and created_at>=date_trunc('day',v_now,'Europe/Berlin')),
      'openTickets',(select count(*) from public.support_tickets where status in ('new','open','waiting')),
      'newTickets',(select count(*) from public.support_tickets where status='new'),
      'checkedAt',v_now,
      'hours',coalesce((select jsonb_agg(jsonb_build_object('bucket',b.bucket,'errors',b.errors,'warnings',b.warnings))
        from (select floor(extract(epoch from (v_now-e.occurred_at))/3600)::integer as bucket,
          count(*) filter (where e.severity='error') as errors, count(*) filter (where e.severity='warning') as warnings
          from public.platform_error_events e
          left join public.marketplace_listing_jobs j on e.source='marketplace_listing_jobs' and j.workspace_id=e.workspace_id
            and j.id=case when e.reference_id ~ '^[0-9]{1,18}$' then e.reference_id::bigint end
          where e.occurred_at>v_now-interval '24 hours'
            and not (
              e.source='marketplace_listing_jobs'
              and e.code='provider_unconfirmed_save_response'
              and (
                j.state='confirmed'
                or (j.state='outcome_unknown' and j.provider_result ? 'uploadedPhotoFolders' and e.occurred_at > v_now - interval '5 minutes')
              )
            )
          group by 1) b),'[]'::jsonb),
      'unseenIds',coalesce((select jsonb_agg(e.id order by e.occurred_at desc,e.id desc)
        from public.platform_error_events e
        left join public.marketplace_listing_jobs j on e.source='marketplace_listing_jobs' and j.workspace_id=e.workspace_id
          and j.id=case when e.reference_id ~ '^[0-9]{1,18}$' then e.reference_id::bigint end
        where e.occurred_at>=v_start and e.occurred_at>=v_now-interval '30 days'
          and not (
            e.source='marketplace_listing_jobs'
            and e.code='provider_unconfirmed_save_response'
            and (
              j.state='confirmed'
              or (j.state='outcome_unknown' and j.provider_result ? 'uploadedPhotoFolders' and e.occurred_at > v_now - interval '5 minutes')
            )
          )
          and not exists (select 1 from public.platform_error_reads r where r.operator_id=auth.uid() and r.event_id=e.id)),'[]'::jsonb));
end;
$$;
