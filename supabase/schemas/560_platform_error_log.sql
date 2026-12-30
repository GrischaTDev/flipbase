-- Zentrales Fehlerprotokoll für den Systemzustand der Administration.
--
-- Technische Abbrüche landen hier, sobald eine Quelltabelle einen Fehlerzustand speichert.
-- Die Einträge entstehen in derselben Transaktion wie der Fehler und bleiben damit
-- auch nach einem Worker-Neustart erhalten. Kein Freitext von Kundinnen oder Kunden,
-- keine Nachrichteninhalte, keine Zugangsdaten. Aufbewahrung: 30 Tage.

create table public.platform_error_events (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default clock_timestamp(),
  area text not null check (area in ('vinted_sync','vinted_actions','kleinanzeigen','push','feed_bot','app')),
  severity text not null default 'error' check (severity in ('error','warning')),
  source text not null check (source ~ '^[a-z_]{1,80}$'),
  code text not null check (char_length(code) between 1 and 120),
  message text check (char_length(message) <= 500),
  workspace_id uuid,
  account_label text check (char_length(account_label) <= 120),
  user_id uuid,
  reference_id text check (char_length(reference_id) <= 80),
  detail jsonb not null default '{}'::jsonb check (jsonb_typeof(detail) = 'object' and pg_column_size(detail) <= 2048)
);
comment on table public.platform_error_events is
  'Fehler und Abbrüche aller Bereiche für die Detailanalyse im Systemzustand; 30 Tage, ohne Inhalte oder Zugangsdaten.';
create index platform_error_events_area_time on public.platform_error_events(area, occurred_at desc, id desc);
create index platform_error_events_time on public.platform_error_events(occurred_at);
create index platform_error_events_user_time on public.platform_error_events(user_id, occurred_at) where user_id is not null;

alter table public.platform_error_events enable row level security;
revoke all on public.platform_error_events from public, anon, authenticated, service_role;
grant select on public.platform_error_events to authenticated;
revoke all on sequence public.platform_error_events_id_seq from public, anon, authenticated;

-- Geschrieben wird nur über die Triggerfunktion und platform_report_app_error.
create policy "Betreiber lesen das Fehlerprotokoll" on public.platform_error_events
  for select to authenticated
  using ((select public.is_platform_operator()));

-- Gemeinsame Auswahl für neue Meldungen, ältere App-Versionen und den vorhandenen Verlauf.
-- Nur eindeutige Nutzerhinweise ausnehmen. Unklare Schreibergebnisse bleiben immer prüfbar.
create or replace function public.platform_is_user_notice(p_source text, p_code text, p_state text, p_message text)
returns boolean language sql immutable security invoker set search_path = '' as $$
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
$$;
revoke all on function public.platform_is_user_notice(text,text,text,text) from public, anon, authenticated, service_role;

-- Schreibt einen Eintrag und hält die Tabelle schlank. Läuft als Eigentümer, weil
-- Fehlerzustände von Workern, Erweiterungen und Nutzern gespeichert werden.
create or replace function public.platform_record_error(
  p_area text, p_severity text, p_source text, p_code text, p_message text,
  p_workspace_id uuid, p_account_label text, p_user_id uuid, p_reference_id text, p_detail jsonb)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  insert into public.platform_error_events(area,severity,source,code,message,workspace_id,account_label,user_id,reference_id,detail)
  values (p_area, p_severity, p_source, left(coalesce(nullif(btrim(p_code),''),'unknown'),120), left(p_message,500),
    p_workspace_id, left(p_account_label,120), p_user_id, left(p_reference_id,80),
    case when pg_column_size(coalesce(p_detail,'{}'::jsonb)) <= 2048 then coalesce(p_detail,'{}'::jsonb) else '{}'::jsonb end);
  -- Aufräumen in kleinen Schritten, damit kein Fehlerpfad lange blockiert.
  delete from public.platform_error_events where id in (
    select id from public.platform_error_events where occurred_at < clock_timestamp() - interval '30 days' order by occurred_at limit 200);
end;
$$;
revoke all on function public.platform_record_error(text,text,text,text,text,uuid,text,uuid,text,jsonb) from public, anon, authenticated, service_role;

-- Gemeinsamer Trigger für Tabellen mit Zustandsspalte.
-- Argumente: Bereich, Zustandsspalte, Fehlerzustände (Komma), Warnzustände (Komma), Codespalte.
create or replace function public.platform_error_log_state_change()
returns trigger language plpgsql volatile security definer set search_path = '' as $$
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
$$;
revoke all on function public.platform_error_log_state_change() from public, anon, authenticated, service_role;

-- Vinted: Abrufe, abgebrochene Browsersitzungen und Pausen der Automatik.
create trigger platform_error_log after insert or update of state on public.marketplace_operations
  for each row execute function public.platform_error_log_state_change('vinted_sync','state','failed','','error_code');
create trigger platform_error_log after update of stop_reason on public.marketplace_browser_sessions
  for each row execute function public.platform_error_log_state_change('vinted_sync','stop_reason','interrupted','expired','stop_reason');
create trigger platform_error_log after update of paused_reason on public.marketplace_sync_schedules
  for each row execute function public.platform_error_log_state_change('vinted_sync','paused_reason',
    'retry_limit,needs_login,forbidden,challenge,access_revoked','network,timeout,browser_context,read_failed,inbox_read_failed,invalid_response,server,interrupted,rate_limited,cleanup','paused_reason');

-- Vinted: Aktionen in der Cloud oder über die Erweiterung.
create trigger platform_error_log after update of state on public.marketplace_local_message_outbox
  for each row execute function public.platform_error_log_state_change('vinted_actions','state','failed','outcome_unknown','error_code');
create trigger platform_error_log after update of state on public.marketplace_favorite_message_events
  for each row execute function public.platform_error_log_state_change('vinted_actions','state','failed','outcome_unknown','error_code');
create trigger platform_error_log_offer after update of offer_state on public.marketplace_favorite_message_events
  for each row execute function public.platform_error_log_state_change('vinted_actions','offer_state','failed','outcome_unknown','offer_error_code');
create trigger platform_error_log after update of state on public.marketplace_negotiation_jobs
  for each row execute function public.platform_error_log_state_change('vinted_actions','state','failed','outcome_unknown','error_code');
create trigger platform_error_log after update of state on public.marketplace_listing_jobs
  for each row execute function public.platform_error_log_state_change('vinted_actions','state','failed','outcome_unknown','error_code');

-- Kleinanzeigen: Abgleich und Veröffentlichung.
create trigger platform_error_log after update of state on public.kleinanzeigen_sync_runs
  for each row execute function public.platform_error_log_state_change('kleinanzeigen','state','failed','','error_code');
create trigger platform_error_log after update of state on public.kleinanzeigen_publication_jobs
  for each row execute function public.platform_error_log_state_change('kleinanzeigen','state','failed','outcome_unknown,needs_user_action','error_code');

-- Push: endgültig gescheiterte und wiederholte Zustellungen.
create trigger platform_error_log after update of status on public.web_push_deliveries
  for each row execute function public.platform_error_log_state_change('push','status','expired,configuration_error','retry','last_error_class');

-- Feed-Bot: jeder neue Zyklusfehler.
create or replace function public.platform_error_log_feed_bot()
returns trigger language plpgsql volatile security definer set search_path = '' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_event bigint;
begin
  if new.vinted_rate_limited_until is not null and
      (tg_op = 'INSERT' or old.vinted_rate_limited_until is distinct from new.vinted_rate_limited_until) then
    -- The singleton runtime row serializes this trigger. Coalesce only HTTP 429
    -- pauses, not genuine failures; keep the first timestamp and latest count.
    select id into v_event from public.platform_error_events
      where area = 'feed_bot' and code = 'vinted_rate_limited'
        and occurred_at > v_now - interval '15 minutes'
      order by occurred_at desc, id desc limit 1;
    if found then
      update public.platform_error_events
        set detail = jsonb_build_object('count', coalesce((detail->>'count')::int, 1) + 1,
          'last_at', v_now, 'until', new.vinted_rate_limited_until)
        where id = v_event;
    else
      perform public.platform_record_error('feed_bot','warning',tg_table_name,'vinted_rate_limited',
        'Vinted begrenzt die Anfragen; der Feed wartet bis zur nächsten erlaubten Abfrage.',
        null,null,null,null,jsonb_build_object('count',1,'last_at',v_now,'until',new.vinted_rate_limited_until));
    end if;
  end if;
  if new.last_cycle_error is not null and (tg_op = 'INSERT' or old.last_cycle_error is distinct from new.last_cycle_error) then
    perform public.platform_record_error('feed_bot','error',tg_table_name,
      case
        when new.last_cycle_error like 'Alte Artikel konnten nicht bereinigt werden%' then 'listing_retention_failed'
        else 'cycle_error'
      end,
      new.last_cycle_error,null,null,null,null,'{}'::jsonb);
  end if;
  return null;
end;
$$;
revoke all on function public.platform_error_log_feed_bot() from public, anon, authenticated, service_role;
create trigger platform_error_log after insert or update of last_cycle_error, vinted_rate_limited_until on public.sniper_runtime_status
  for each row execute function public.platform_error_log_feed_bot();

-- App: sichtbare Fehlermeldungen aus Browser und PWA. Gedrosselt je Nutzer.
create or replace function public.platform_report_app_error(p_code text, p_message text, p_page text, p_device text)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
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
$$;
revoke all on function public.platform_report_app_error(text,text,text,text) from public, anon, service_role;
grant execute on function public.platform_report_app_error(text,text,text,text) to authenticated;

-- Der Eintrag ohne Ereignis markiert den ersten Besuch. Einzelne Lesemarken
-- verschwinden zusammen mit dem Ereignis oder beim Entzug der Betreiberrolle.
create table public.platform_error_reads (
  id bigint generated always as identity primary key,
  operator_id uuid not null references public.platform_operators(user_id) on delete cascade,
  event_id bigint references public.platform_error_events(id) on delete cascade,
  seen_at timestamptz not null default statement_timestamp(),
  unique nulls not distinct (operator_id,event_id)
);
comment on table public.platform_error_reads is 'Persönliche Lesemarken im Systemzustand. Ein Eintrag ohne Ereignis legt den ersten Besuch fest.';
create index platform_error_reads_event on public.platform_error_reads(event_id);
alter table public.platform_error_reads enable row level security;
revoke all on public.platform_error_reads from public,anon,authenticated,service_role;
revoke all on sequence public.platform_error_reads_id_seq from public,anon,authenticated,service_role;
grant select on public.platform_error_reads to authenticated;
create policy "Betreiber lesen eigene Lesemarken" on public.platform_error_reads for select to authenticated
  using (operator_id=(select auth.uid()) and (select public.is_platform_operator()));

-- Nur konkrete, bereits bekannte Ereignisse markieren. Kein globaler Höchststand.
create or replace function public.platform_error_mark_seen(p_ids bigint[])
returns void language plpgsql volatile security definer set search_path = '' as $$
declare v_operator uuid := auth.uid();
begin
  if not public.is_platform_operator() then raise exception 'Kein Betreiberzugriff' using errcode = '42501'; end if;
  insert into public.platform_error_reads(operator_id) values (v_operator) on conflict do nothing;
  if cardinality(p_ids)>0 then
    insert into public.platform_error_reads(operator_id,event_id)
      select v_operator,id from public.platform_error_events
      where id=any(p_ids) and occurred_at>=now()-interval '30 days'
      on conflict do nothing;
    if found then
      perform realtime.send('{}'::jsonb,'reads_changed','platform:errors:operator:'||v_operator::text,true);
    end if;
  end if;
end;
$$;
revoke all on function public.platform_error_mark_seen(bigint[]) from public,anon,service_role;
grant execute on function public.platform_error_mark_seen(bigint[]) to authenticated;

-- Keine Diagnose oder Kontodaten im Kanal. Die Liste prüft die Rolle bei jedem Abruf.
create or replace function public.platform_notify_error_event()
returns trigger language plpgsql volatile security definer set search_path = '' as $$
begin
  perform realtime.send('{}'::jsonb,'errors_changed','platform:errors:all',true);
  return null;
end;
$$;
revoke all on function public.platform_notify_error_event() from public,anon,authenticated,service_role;
create trigger platform_notify_error_event after insert on public.platform_error_events
for each statement execute function public.platform_notify_error_event();

create policy "Betreiber empfangen Hinweise zum Fehlerprotokoll" on realtime.messages for select to authenticated
  using (extension='broadcast' and topic=(select realtime.topic())
    -- Die Beitrittsprüfung von Realtime hat keine Nutzdaten und kein Private-Kennzeichen.
    and (private is true or (event is null and payload is null))
    and topic in ('platform:errors:all','platform:errors:operator:'||(select auth.uid())::text)
    and (select public.is_platform_operator()));

-- Liste für die Detailseite. Betreiber sehen zusätzlich, wem der Eintrag gehört.
-- Vorläufige Speicherhinweise mit Fotobeleg bleiben ausgeblendet, solange die automatische
-- Nachprüfung noch läuft (5 Min.) oder das Inserat bereits bestätigt wurde; läuft das Fenster
-- ohne Bestätigung ab, erscheint der Hinweis automatisch im Protokoll.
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
$$;
revoke all on function public.platform_error_events_list(text,bigint,integer) from public, anon, service_role;
grant execute on function public.platform_error_events_list(text,bigint,integer) to authenticated;

-- Zähler je Bereich für die Übersicht und das Seitenmenü.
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
