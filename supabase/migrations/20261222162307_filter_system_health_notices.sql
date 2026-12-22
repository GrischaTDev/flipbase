-- Systemzustand auf technische Fehler begrenzen. Vorhandene Einträge in platform_error_events bleiben erhalten.
-- Die Stundenübersicht berücksichtigt dieselbe Auswahl für marketplace_operations.
create or replace function public.platform_error_events_list (
  p_area      text,
  p_before_id bigint  default null::bigint,
  p_limit     integer default 100
)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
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
        and not public.platform_is_user_notice(ev.source, ev.code, ev.detail->>'state', ev.message)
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
$function$;

create or replace function public.platform_error_events_summary()
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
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
          and not exists (select 1 from public.platform_error_reads r where r.operator_id=auth.uid() and r.event_id=e.id)),'[]'::jsonb)));
end;
$function$;

create or replace function public.platform_error_log_state_change()
  returns trigger
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_new jsonb := to_jsonb(new);
  v_state text := v_new->>tg_argv[1];
  v_severity text;
  v_connection text := v_new->>'connection_id';
  v_workspace uuid;
  v_label text;
  v_detail jsonb := '{}'::jsonb;
  v_key text;
  v_content jsonb;
  v_fields jsonb;
begin
  if v_state is null then return null; end if;
  if tg_op = 'UPDATE' and (to_jsonb(old)->>tg_argv[1]) is not distinct from v_state then return null; end if;
  if v_state = any(string_to_array(tg_argv[2], ',')) then v_severity := 'error';
  elsif v_state = any(string_to_array(tg_argv[3], ',')) then v_severity := 'warning';
  else return null; end if;
  if public.platform_is_user_notice(tg_table_name, v_new->>tg_argv[4], v_state, null) then return null; end if;
  if v_new ? 'workspace_id' then v_workspace := (v_new->>'workspace_id')::uuid; end if;
  if v_connection is not null and v_workspace is not null then
    if tg_argv[0] = 'kleinanzeigen' then
      select display_name into v_label from public.kleinanzeigen_connections where workspace_id = v_workspace and id::text = v_connection;
    else
      select display_name into v_label from public.marketplace_connections where workspace_id = v_workspace and id::text = v_connection;
    end if;
  end if;
  -- Nur technische Merkmale übernehmen, niemals Nachrichtentexte oder Titel.
  foreach v_key in array array['kind','stage','action','authorization_kind','execution_mode','event_name','cloud_phase','attempts','consecutive_failures','retry_after','error_code','offer_error_code','stop_reason'] loop
    if v_new ? v_key and v_new->v_key <> 'null'::jsonb and v_key <> tg_argv[4] then v_detail := v_detail || jsonb_build_object(v_key, v_new->v_key); end if;
  end loop;
  if tg_argv[1] <> tg_argv[4] then v_detail := v_detail || jsonb_build_object('state', v_state); end if;
  if tg_table_name = 'marketplace_listing_jobs' then
    -- Feldbelegung des tatsächlichen Versuchs. Keine Fotos, Beschreibungen, Titel oder freien Schlüssel.
    v_content := v_new#>'{snapshot,content}';
    v_fields := jsonb_build_object(
      'title', nullif(btrim(v_content->>'title'),'') is not null,
      'description', nullif(btrim(v_content->>'description'),'') is not null,
      'price', v_content->>'priceCents' is not null,
      'currency', v_content->>'currency' is not null,
      'brand', nullif(v_content->>'brandLabel','') is not null or v_content->>'brandId' is not null,
      'size', v_content->>'sizeId' is not null or nullif(v_content->>'sizeLabel','') is not null,
      'condition', v_content->>'conditionId' is not null or nullif(v_content->>'conditionLabel','') is not null,
      'package', v_content->>'packageSizeId' is not null,
      'color', v_content#>>'{colorIds,0}' is not null or v_content#>>'{colorLabels,0}' is not null,
      'material', v_content#>>'{materialIds,0}' is not null or v_content#>>'{materialLabels,0}' is not null,
      'ai_photo', v_new#>>'{snapshot,aiPhoto}'='true',
      'photos', case when jsonb_typeof(v_new#>'{snapshot,images}')='array' then jsonb_array_length(v_new#>'{snapshot,images}') end);
    if v_content->>'categoryId' ~ '^[1-9][0-9]{0,8}$' then
      v_detail := v_detail || jsonb_build_object('category_id', (v_content->>'categoryId')::integer);
      for v_key in select field_code from public.vinted_listing_category_fields
        where category_id=(v_content->>'categoryId')::integer and not (v_fields ? field_code)
      loop
        if v_key='measurements' then
          v_fields := v_fields || jsonb_build_object('shoulder_width',v_content#>>'{attributes,text_shoulder_width}' is not null,
            'height',v_content#>>'{attributes,text_height}' is not null);
        else
          v_fields := v_fields || jsonb_build_object(v_key,coalesce(v_content->'attributes'->>v_key,v_content->'attributes'->>('text_'||v_key)) is not null);
        end if;
      end loop;
    end if;
    v_detail := v_detail || jsonb_build_object('fields',jsonb_strip_nulls(v_fields));
  end if;
  perform public.platform_record_error(tg_argv[0], v_severity, tg_table_name,
    coalesce(v_new->>tg_argv[4], v_state), null, v_workspace, v_label,
    coalesce((v_new->>'requested_by')::uuid, (v_new->>'started_by')::uuid, (v_new->>'activated_by')::uuid),
    coalesce(v_new->>'public_id', v_new->>'id'), v_detail);
  return null;
end;
$function$;

create or replace function public.platform_is_user_notice (
  p_source  text,
  p_code    text,
  p_state   text,
  p_message text
)
  returns boolean
  language sql
  immutable
  set search_path to ''
  as $function$
  select coalesce(case
    when p_state = 'outcome_unknown' then false
    when p_source = 'marketplace_operations' then p_code = 'identity'
    when p_source = 'marketplace_sync_schedules' then p_code in ('needs_login','challenge','access_revoked')
    when p_source in ('marketplace_local_message_outbox','marketplace_favorite_message_events',
        'marketplace_negotiation_jobs','marketplace_listing_jobs') then
      p_code in ('account_banned','login_required','identity_changed','challenge_required','reply_not_allowed','invalid_template')
    when p_source in ('kleinanzeigen_sync_runs','kleinanzeigen_publication_jobs') then
      p_code in ('needs_login','account_changed','access_revoked','account_or_grant_changed','grant_changed',
        'draft_changed','fees_due','quota_exhausted')
    when p_source = 'web_push_deliveries' then p_code in ('permission','expired')
    -- Die App meldet auch Texte aus role="alert". Der allgemeine Abgleich-Toast enthält
    -- nur den Kontonamen. Den eigentlichen Fehler liefert bereits marketplace_operations.
    when p_source = 'app' and p_code = 'visible_error' then p_message like any(array[
      'Aktualisierung fehlgeschlagen%',
      'Vinted hat die Zugangsdaten abgelehnt.%',
      'Vinted bestätigt Deine Anmeldung nicht mehr.%',
      'Vinted verlangt eine neue Anmeldung.%',
      'Vinted verlangt eine zusätzliche Prüfung.%',
      'Vinted hat die Anmeldung beim letzten Abruf nicht bestätigt.%',
      'Melde Dich für dieses Konto erneut bei Vinted an.',
      'Melde dieses Konto in der Vinted-Kontoverwaltung erneut an.',
      'Diese Kontoverbindung ist pausiert oder gesperrt.%',
      'Die Verbindung dieses Kontos ist gesperrt.%',
      'In diesem Browserprofil ist ein anderes Vinted-Konto angemeldet.%',
      'Dieses Vinted-Konto ist bei Vinted dauerhaft gesperrt.%',
      'Dieses Vinted-Konto ist bei Vinted gesperrt.%',
      'Die befristete Sperre dieses Vinted-Kontos ist abgelaufen.%',
      'Dieses Vinted-Konto ist bei Vinted noch % gesperrt%',
      'Im Browser ist ein anderes Kleinanzeigen-Konto angemeldet.%',
      'Melde Dich bei Kleinanzeigen erneut an und gleiche die Inserate ab.%',
      'Du hast keinen Verwaltungszugriff auf diese Marktplatzkonten.',
      'E-Mail-Adresse oder Passwort ist nicht korrekt%',
      'Das aktuelle Passwort ist nicht korrekt.',
      'Die Passwörter stimmen nicht überein.',
      'Das Passwort ist zu kurz.%',
      'Das neue Passwort muss mindestens % Zeichen lang sein.',
      'Ein Konto mit dieser E-Mail-Adresse existiert bereits.%',
      'Die E-Mail-Adresse wurde noch nicht bestätigt.',
      'Bitte gib % ein.', 'Bitte gib % an.', 'Bitte wähle % aus.'
    ])
    else false
  end, false);
$function$;

revoke all on function "public"."platform_is_user_notice"(text, text, text, text) from public, "anon", "authenticated", "service_role";

create or replace function public.platform_report_app_error (
  p_code    text,
  p_message text,
  p_page    text,
  p_device  text
)
  returns boolean
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare v_user uuid := (select auth.uid()); v_code text := left(btrim(coalesce(p_code,'')),120); v_message text := left(btrim(coalesce(p_message,'')),500);
begin
  if v_user is null or v_code = '' or v_code ~ '[[:cntrl:]]' then return false; end if;
  if public.platform_is_user_notice('app', v_code, null, v_message) then return false; end if;
  -- Gleiche Meldung höchstens alle fünf Minuten, insgesamt höchstens 60 pro Stunde.
  if exists(select 1 from public.platform_error_events where user_id = v_user and area = 'app' and code = v_code
      and message is not distinct from nullif(v_message,'') and occurred_at > clock_timestamp() - interval '5 minutes') then return false; end if;
  if (select count(*) from public.platform_error_events where user_id = v_user and area = 'app' and occurred_at > clock_timestamp() - interval '1 hour') >= 60 then return false; end if;
  perform public.platform_record_error('app','error','app',v_code,nullif(v_message,''),null,null,v_user,null,
    jsonb_strip_nulls(jsonb_build_object('page', left(nullif(btrim(p_page),''),200), 'device', left(nullif(btrim(p_device),''),40))));
  return true;
end;
$function$;

create or replace function public.platform_system_health()
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
begin
    if not public.is_platform_operator() then
        raise exception 'Nur Betreiber duerfen den Systemzustand lesen'
            using errcode = '42501';
    end if;

    return jsonb_build_object(
        'checkedAt', now(),
        'marketplaceWorker', (
            select jsonb_build_object(
                'heartbeatAt', runtime.heartbeat_at,
                'expiresAt', runtime.expires_at
            )
            from public.marketplace_worker_runtime as runtime
            where runtime.id = 1
        ),
        'feedBot', (
            select jsonb_build_object(
                'reportedAt', status.reported_at,
                'requestsLastMinute', status.requests_last_minute,
                'rejectedLastMinute', status.rejected_last_minute,
                'requestBudget', status.request_budget,
                'lastCycleError', status.last_cycle_error,
                'vintedRateLimitedUntil', status.vinted_rate_limited_until,
                'vintedLastSuccessAt', status.vinted_last_success_at
            )
            from public.sniper_runtime_status as status
            where status.id = 1
        ),
        'pushWorker', (
            select jsonb_build_object(
                'reportedAt', push.reported_at,
                'enabled', push.enabled,
                'waiting', push.waiting,
                'retry', push.retry,
                'configurationError', push.configuration_error
            )
            from public.push_worker_runtime_status as push
            where push.id = 1
        ),
        'storage', (
            select jsonb_build_object(
                'reportedAt', storage.reported_at,
                'totalBytes', storage.total_bytes,
                'usedBytes', storage.used_bytes
            )
            from public.server_storage_status as storage
            where storage.id = 1
        ),
        'operationsLastHour', (
            select jsonb_build_object(
                'queued', count(*) filter (where operation.state = 'queued'),
                'running', count(*) filter (where operation.state = 'running'),
                'succeeded', count(*) filter (where operation.state = 'succeeded'),
                'failed', count(*) filter (where operation.state = 'failed'
                    and not public.platform_is_user_notice('marketplace_operations', operation.error_code, operation.state, null))
            )
            from public.marketplace_operations as operation
            where operation.created_at >= now() - interval '1 hour'
                or operation.state in ('queued', 'running')
        ),
        'cloudIps', (
            select jsonb_build_object(
                'enabled', count(*) filter (where ip.enabled and ip.expires_at > now()),
                'expiringSoon', count(*) filter (
                    where ip.enabled
                        and ip.expires_at > now()
                        and ip.expires_at <= now() + interval '7 days'
                ),
                'expired', count(*) filter (where ip.expires_at <= now())
            )
            from public.marketplace_cloud_ips as ip
        )
    );
end;
$function$;
