-- Native Vinted-Favoritenmeldungen, getrennt von Versandaufträgen und System-Push.
-- Migration unit 1: schema_changes
-- Transaction mode: transactional
-- Boundary reason: default

set local check_function_bodies = off;

CREATE TABLE "public"."marketplace_native_favorite_notifications" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "connection_id" uuid NOT NULL, "external_event_id" uuid NOT NULL, "owner_account_id" text NOT NULL, "entry_id" uuid NOT NULL, "item_id" text NOT NULL, "actor_id" text, "title" text NOT NULL, "event_at" timestamp with time zone NOT NULL, "read" boolean NOT NULL DEFAULT false, "cleared" boolean NOT NULL DEFAULT false, "evidence_conflict" boolean NOT NULL DEFAULT false, CONSTRAINT "marketplace_native_favorite_n_workspace_id_connection_id_ex_key" UNIQUE (workspace_id, connection_id, external_event_id), CONSTRAINT "marketplace_native_favorite_notifications_actor_id_check" CHECK ((actor_id ~ '^[1-9][0-9]{0,31}$'::text)), CONSTRAINT "marketplace_native_favorite_notifications_check" CHECK ((cleared = (actor_id IS NULL))), CONSTRAINT "marketplace_native_favorite_notifications_event_at_check" CHECK (isfinite(event_at)), CONSTRAINT "marketplace_native_favorite_notifications_item_id_check" CHECK ((item_id ~ '^[1-9][0-9]{0,31}$'::text)), CONSTRAINT "marketplace_native_favorite_notifications_pkey" PRIMARY KEY (id));

ALTER TABLE "public"."marketplace_native_favorite_notifications" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."marketplace_favorite_notification_settings" ADD COLUMN "native_baseline_at" timestamp with time zone;

ALTER TABLE "public"."marketplace_favorite_notification_settings" ADD COLUMN "native_baseline_version" bigint;

ALTER TABLE "public"."marketplace_favorite_notification_settings" ADD COLUMN "native_baseline_owner_id" text;

ALTER TABLE "public"."marketplace_favorite_notification_settings" ADD COLUMN "native_last_checked_at" timestamp with time zone;

ALTER TABLE "public"."marketplace_favorite_notifications" ADD COLUMN "native_shadowed" boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.marketplace_apply_vinted_import(p_workspace_id uuid, p_connection_id uuid, p_session_id uuid, p_user_id uuid, p_snapshot jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_connection public.marketplace_connections;
  v_session public.marketplace_browser_sessions;
  v_observed_at timestamptz;
  v_entry jsonb;
  v_area text;
  v_status text;
  v_failure text;
  v_kind text;
  v_parent_id uuid;
  v_body jsonb;
  v_old_feedback jsonb;
  v_counts jsonb := '{"profile":0,"publication":0,"conversation":0,"message":0,"sale":0}';
begin
  if not public.workspace_access_is_valid(p_workspace_id) then raise exception 'Beta-Zugang ist abgelaufen oder gesperrt' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(91731, 1);
  -- Gleiche Sperrreihenfolge wie die bestehenden Browser-RPCs: Konto, dann Sitzung.
  select * into v_connection from public.marketplace_connections
    where workspace_id = p_workspace_id and id = p_connection_id and marketplace = 'vinted' for update;
  if not found or v_connection.execution_mode <> 'cloud' or v_connection.status <> 'connected' then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  select * into v_session from public.marketplace_browser_sessions
    where public_id = p_session_id and workspace_id = p_workspace_id and connection_id = p_connection_id
      and started_by = p_user_id for update;
  if not found or v_session.state <> 'active' or v_session.expires_at <= clock_timestamp() then
    raise exception 'Sitzungszugriff verweigert' using errcode = '42501';
  end if;
  -- Alte manuelle Sitzungen bleiben während des getrennten Worker-Rollouts nutzbar.
  if v_session.worker_epoch is not null and not exists (
    select 1 from public.marketplace_worker_runtime where worker_id = v_session.worker_id
      and worker_epoch = v_session.worker_epoch and expires_at > clock_timestamp()
  ) then raise exception 'Worker nicht mehr aktiv' using errcode = '42501'; end if;
  if v_session.account_action_id is not null and not exists (
    select 1 from public.marketplace_account_actions action where action.public_id=v_session.account_action_id
      and action.browser_session_id=v_session.public_id and action.kind='conversations_read' and action.state='running'
      and action.workspace_id=p_workspace_id and action.connection_id=p_connection_id and action.requested_by=p_user_id
      and action.worker_id=v_session.worker_id and action.worker_epoch=v_session.worker_epoch
      and public.marketplace_account_action_check(action.public_id,action.claim_token,action.worker_id,action.worker_epoch,action.runner_id,false)->>'active'='true'
      and p_snapshot->'areas'->'conversations'->>'status' is distinct from 'complete'
      and p_snapshot->'areas'->'publications'->>'status' is distinct from 'complete'
      and coalesce(p_snapshot->'rejectedSaleIds','[]'::jsonb)='[]'::jsonb
      and jsonb_typeof(p_snapshot->'entries')='array' and not exists(
        select 1 from jsonb_array_elements(p_snapshot->'entries') entry where entry->>'kind' not in ('profile','conversation','message','sale')
          or (entry->>'kind'='conversation' and entry->>'externalId' is distinct from action.external_id)
          or (entry->>'kind'='message' and entry->>'parentExternalId' is distinct from action.external_id)
          or (entry->>'kind'='sale' and (
            entry->'body'->>'externalConversationId' is distinct from action.external_id
            or entry->'body'->>'sellerId' is distinct from v_connection.external_account_id
            or not exists (
              select 1 from jsonb_array_elements(p_snapshot->'entries') conversation
              where conversation->>'kind'='conversation' and conversation->>'externalId'=action.external_id
                and conversation->'body'->'saleTrackingVersion'='3'::jsonb
                and conversation->'body'->>'saleTransactionId'=entry->>'externalId'
                and conversation->'body'->>'saleSellerId'=v_connection.external_account_id
                and conversation->'body'->>'detailCheckedAt'=p_snapshot->>'observedAt'
            )
          )))
  ) then raise exception 'Auftragsgebundener Importzugriff verweigert' using errcode='42501'; end if;
  if v_session.operation_id is not null and not exists (
    select 1 from public.marketplace_operations o
      left join public.marketplace_sync_schedules s on s.id=o.schedule_id and s.workspace_id=o.workspace_id and s.connection_id=o.connection_id
    where o.id=v_session.operation_id and o.browser_session_id=v_session.public_id and o.state='running'
      and o.workspace_id=p_workspace_id and o.connection_id=p_connection_id and o.requested_by=p_user_id
      and o.worker_epoch=v_session.worker_epoch and o.authorization_version=1 and o.lease_expires_at>clock_timestamp()
      and (o.authorization_kind='manual_read' or (o.authorization_kind='scheduled_read' and s.enabled
        and s.authorization_version=o.schedule_authorization_version and s.activated_by=o.requested_by))
  ) then raise exception 'Auftragsfreigabe widerrufen' using errcode='42501'; end if;
  -- Lesesperren verhindern Rechteentzug zwischen Prüfung und abschließendem Schreiben.
  if not public.marketplace_sync_authorization_valid(p_workspace_id,p_user_id) then
    raise exception 'Kontozugriff verweigert' using errcode = '42501';
  end if;
  perform 1 from public.workspace_members where workspace_id = p_workspace_id and user_id = p_user_id and role in ('owner', 'admin') for share;
  if not found then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  perform 1 from public.workspaces where id = p_workspace_id and archived_at is null for share;
  if not found then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;

  if jsonb_typeof(p_snapshot) is distinct from 'object'
    or jsonb_typeof(p_snapshot->'identity') is distinct from 'object'
    or p_snapshot->'identity'->>'id' is distinct from v_connection.external_account_id then
    raise exception 'Kontoidentität stimmt nicht überein' using errcode = '42501';
  end if;
  if jsonb_typeof(p_snapshot->'entries') is distinct from 'array'
    or jsonb_typeof(p_snapshot->'areas') is distinct from 'object'
    or jsonb_typeof(p_snapshot->'observedAt') is distinct from 'string'
    or (p_snapshot ? 'rejectedSaleIds' and jsonb_typeof(p_snapshot->'rejectedSaleIds') is distinct from 'array') then
    raise exception 'Ungültiger Import' using errcode = '22023';
  end if;
  begin
    v_observed_at := (p_snapshot->>'observedAt')::timestamptz;
  exception when invalid_datetime_format or datetime_field_overflow then
    raise exception 'Ungültige Abrufzeit' using errcode = '22023';
  end;
  if not isfinite(v_observed_at) or v_observed_at <= (
    select max(observed_at) from public.marketplace_account_sync_sources where workspace_id = p_workspace_id and connection_id = p_connection_id
  ) then raise exception 'Veralteter Import' using errcode = '22023'; end if;

  foreach v_area in array array['profile','publications','conversations','messages','sales','feedback'] loop
    v_status := p_snapshot->'areas'->v_area->>'status';
    v_failure := p_snapshot->'areas'->v_area->>'failure';
    if jsonb_typeof(p_snapshot->'areas'->v_area) is distinct from 'object'
      or v_status is null or v_status not in ('complete','partial','failed')
      or (v_failure is not null and v_failure not in ('unauthorized','forbidden','rate_limited','provider_unavailable','invalid_response','timeout','network','browser_context'))
      or (v_status = 'failed' and v_failure is null) or (v_area = 'profile' and v_status <> 'complete') then
      raise exception 'Ungültiger Quellenstatus' using errcode = '22023';
    end if;
  end loop;
  if (select count(*) from jsonb_array_elements(p_snapshot->'entries') e where e->>'kind' = 'profile') <> 1
    or exists (select 1 from jsonb_array_elements(p_snapshot->'entries') e group by e->>'kind',e->>'externalId' having count(*) > 1) then
    raise exception 'Profil oder eindeutige Einträge fehlen' using errcode = '22023';
  end if;
  select body->'feedbacks' into v_old_feedback from public.marketplace_account_entries
    where workspace_id = p_workspace_id and connection_id = p_connection_id and kind = 'profile';

  -- Gleiche Kontosperre und Einstellungsfassung für Ausgangsbasis und alle
  -- tatsächlich übernommenen Inserate dieses Batches.
  perform public.marketplace_prepare_favorite_import(p_workspace_id,p_connection_id,v_observed_at);

  for v_entry in select value from jsonb_array_elements(p_snapshot->'entries') order by (value->>'kind' = 'message') loop
    v_kind := v_entry->>'kind';
    v_area := case v_kind when 'profile' then 'profile' when 'publication' then 'publications' when 'conversation' then 'conversations' when 'message' then 'messages' when 'sale' then 'sales' end;
    if v_area is null or jsonb_typeof(v_entry) is distinct from 'object'
      or jsonb_typeof(v_entry->'externalId') is distinct from 'string' or char_length(v_entry->>'externalId') not between 1 and 256
      or jsonb_typeof(v_entry->'body') is distinct from 'object' or jsonb_typeof(v_entry->'sortAt') is distinct from 'string'
      or p_snapshot->'areas'->v_area->>'status' = 'failed'
      or (v_kind = 'profile' and v_entry->>'externalId' is distinct from v_connection.external_account_id)
      or (v_kind <> 'message' and v_entry ? 'parentExternalId') then
      raise exception 'Ungültiger Kontoeintrag' using errcode = '22023';
    end if;
    begin
      if not isfinite((v_entry->>'sortAt')::timestamptz) then raise exception 'Ungültige Eintragszeit' using errcode = '22023'; end if;
    exception when invalid_datetime_format or datetime_field_overflow then
      raise exception 'Ungültige Eintragszeit' using errcode = '22023';
    end;
    v_parent_id := null;
    if v_kind = 'message' then
      select id into v_parent_id from public.marketplace_account_entries
        where workspace_id = p_workspace_id and connection_id = p_connection_id and kind = 'conversation' and external_id = v_entry->>'parentExternalId';
      if v_parent_id is null or (p_snapshot->'areas'->'conversations'->>'status' = 'complete' and not exists (
        select 1 from jsonb_array_elements(p_snapshot->'entries') e where e->>'kind' = 'conversation' and e->>'externalId' = v_entry->>'parentExternalId'
      )) then raise exception 'Nachricht ohne Kontogespräch' using errcode = '22023'; end if;
    end if;
    v_body := v_entry->'body';
    if v_kind = 'profile' and p_snapshot->'areas'->'feedback'->>'status' <> 'failed' then
      if jsonb_typeof(v_body->'feedbacks') is distinct from 'array' then raise exception 'Ungültige Bewertungen' using errcode = '22023'; end if;
      if exists (select 1 from jsonb_array_elements(v_body->'feedbacks') feedback where jsonb_typeof(feedback) <> 'object'
        or jsonb_typeof(feedback->'id') is distinct from 'string' or char_length(feedback->>'id') not between 1 and 256) then
        raise exception 'Ungültige Bewertungskennung' using errcode = '22023';
      end if;
    end if;
    if v_kind = 'profile' and p_snapshot->'areas'->'feedback'->>'status' = 'failed' then
      v_body := (v_body - 'feedbacks') || case when v_old_feedback is null then '{}'::jsonb else jsonb_build_object('feedbacks',v_old_feedback) end;
    elsif v_kind = 'profile' and p_snapshot->'areas'->'feedback'->>'status' = 'partial' then
      if jsonb_typeof(v_body->'feedbacks') is distinct from 'array' then raise exception 'Ungültige Teilbewertungen' using errcode = '22023'; end if;
      v_body := jsonb_set(v_body,'{feedbacks}',coalesce((
        select jsonb_agg(merged.value order by merged.position) from (
          select distinct on (source.value->>'id') source.value, source.position from (
            select value, ordinality as position from jsonb_array_elements(v_body->'feedbacks') with ordinality
            union all
            select value, ordinality + jsonb_array_length(v_body->'feedbacks') from jsonb_array_elements(coalesce(v_old_feedback,'[]')) with ordinality
          ) source order by source.value->>'id',source.position
        ) merged
      ),'[]'::jsonb));
    end if;
    if v_kind='publication' and not public.marketplace_relisting_import_allowed(p_workspace_id,p_connection_id,v_entry->>'externalId') then continue; end if;
    insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,parent_id,body,sort_at,observed_at)
      values(p_workspace_id,p_connection_id,v_kind,v_entry->>'externalId',v_parent_id,v_body,(v_entry->>'sortAt')::timestamptz,v_observed_at)
      on conflict (workspace_id,connection_id,kind,external_id) do update
        set parent_id = excluded.parent_id,body = excluded.body,sort_at = excluded.sort_at,observed_at = excluded.observed_at
        where public.marketplace_account_entries.observed_at <= excluded.observed_at;
    if found then
      v_counts := jsonb_set(v_counts,array[v_kind],to_jsonb((v_counts->>v_kind)::int + 1));
      if v_kind='publication' then perform public.marketplace_accept_relisting_import(p_workspace_id,p_connection_id,v_entry->>'externalId',v_observed_at); end if;
    end if;
  end loop;

  -- Nur nachweislich vollständige Listen dürfen fehlende alte Einträge entfernen.
  delete from public.marketplace_account_entries a where a.workspace_id = p_workspace_id and a.connection_id = p_connection_id
    and a.observed_at < v_observed_at and a.kind in ('publication','conversation')
    and (a.kind<>'publication' or public.marketplace_relisting_import_allowed(p_workspace_id,p_connection_id,a.external_id,true))
    and not exists (select 1 from public.marketplace_account_entries child where child.parent_id = a.id and child.observed_at >= v_observed_at)
    and p_snapshot->'areas'->(case a.kind when 'publication' then 'publications' else 'conversations' end)->>'status' = 'complete'
    and not exists (select 1 from jsonb_array_elements(p_snapshot->'entries') e where e->>'kind' = a.kind and e->>'externalId' = a.external_id);
  if exists (select 1 from jsonb_array_elements(coalesce(p_snapshot->'rejectedSaleIds','[]')) e where jsonb_typeof(e) <> 'string' or char_length(e #>> '{}') not between 1 and 256)
    or (jsonb_array_length(coalesce(p_snapshot->'rejectedSaleIds','[]')) > 0 and p_snapshot->'areas'->'sales'->>'status' = 'failed') then
    raise exception 'Ungültige Verkaufsbereinigung' using errcode = '22023';
  end if;
  delete from public.marketplace_account_entries a where a.workspace_id = p_workspace_id and a.connection_id = p_connection_id
    and a.kind = 'sale' and a.body->>'saleState' is null and a.observed_at < v_observed_at and a.external_id in (select jsonb_array_elements_text(coalesce(p_snapshot->'rejectedSaleIds','[]')))
    and not exists (select 1 from jsonb_array_elements(p_snapshot->'entries') e where e->>'kind' = 'sale' and e->>'externalId' = a.external_id);

  foreach v_area in array array['profile','publications','conversations','messages','sales','feedback'] loop
    v_status := p_snapshot->'areas'->v_area->>'status';
    insert into public.marketplace_account_sync_sources(workspace_id,connection_id,area,status,failure,observed_at,last_success_at,last_complete_at)
      values(p_workspace_id,p_connection_id,v_area,v_status,p_snapshot->'areas'->v_area->>'failure',v_observed_at,
        case when v_status <> 'failed' then v_observed_at end,case when v_status = 'complete' then v_observed_at end)
      on conflict (workspace_id,connection_id,area) do update set status = excluded.status,failure = excluded.failure,observed_at = excluded.observed_at,
        last_success_at = coalesce(excluded.last_success_at,public.marketplace_account_sync_sources.last_success_at),
        last_complete_at = coalesce(excluded.last_complete_at,public.marketplace_account_sync_sources.last_complete_at);
  end loop;
  -- Sperrstatus vor den nachgelagerten Automatisierungen übernehmen, damit ein gesperrtes Konto keine Events auslöst.
  perform public.marketplace_account_ban_apply(p_connection_id, p_snapshot->'accountBan', v_observed_at);
  if not exists (select 1 from jsonb_each(p_snapshot->'areas') a where a.value->>'status' = 'failed') then
    update public.marketplace_connections set last_synced_at = v_observed_at where id = p_connection_id and (last_synced_at is null or last_synced_at < v_observed_at);
  end if;
  if v_session.expires_at <= clock_timestamp() then raise exception 'Sitzung während des Imports abgelaufen' using errcode = '42501'; end if;
  perform public.marketplace_finalize_favorite_import(p_workspace_id,p_connection_id,v_observed_at,p_snapshot->'areas'->'publications'->>'status' <> 'failed');
  if v_session.account_action_id is null and (p_snapshot ? 'nativeFavoriteEvents' or p_snapshot ? 'favoriteEvents') then
    perform public.marketplace_record_native_favorite_notifications(p_workspace_id,p_connection_id,v_connection.external_account_id,coalesce(p_snapshot->'nativeFavoriteEvents',p_snapshot->'favoriteEvents'));
  end if;
  if v_session.account_action_id is null and p_snapshot ? 'favoriteEvents' and public.marketplace_cloud_favorite_settings_valid(p_workspace_id,p_connection_id) then
    perform public.marketplace_record_favorite_events(p_workspace_id,p_connection_id,v_connection.external_account_id,'cloud',p_snapshot->'favoriteEvents');
  end if;
  if p_snapshot ? 'inboxEvents' then
    if (p_snapshot->'inboxEvents'->>'observedAt')::timestamptz is distinct from v_observed_at then raise exception 'Ungültiger Eingangsstand' using errcode='22023'; end if;
    perform public.marketplace_record_message_event_batch(p_workspace_id,p_connection_id,v_connection.external_account_id,p_snapshot->'inboxEvents');
  end if;
  return v_counts;
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_import_local_favorites(p_workspace_id uuid, p_connection_id uuid, p_token_hash text, p_events jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_grant public.marketplace_local_extension_grants; v_settings public.marketplace_favorite_message_settings;
begin
  v_grant:=public.marketplace_local_message_authorized(p_workspace_id,p_connection_id,p_token_hash);
  select * into v_settings from public.marketplace_favorite_message_settings where workspace_id=p_workspace_id and connection_id=p_connection_id;
  if v_settings.execution_mode is distinct from 'local' or not coalesce(v_settings.enabled,false) or v_settings.grant_generation is distinct from v_grant.grant_generation or v_settings.external_account_id is distinct from v_grant.external_account_id then return jsonb_build_object('ok',true,'skipped',true); end if;
  perform public.marketplace_record_native_favorite_notifications(p_workspace_id,p_connection_id,v_grant.external_account_id,p_events);
  return public.marketplace_record_favorite_events(p_workspace_id,p_connection_id,v_grant.external_account_id,'local',p_events);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_import_local_native_favorites(p_workspace_id uuid, p_connection_id uuid, p_token_hash text, p_events jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_external_account_id text;
begin
  -- Das Speichern der Glockenbelege braucht nur die gebundene Lesefreigabe.
  v_external_account_id:=public.marketplace_local_inbox_state(p_workspace_id,p_connection_id,p_token_hash)->>'externalAccountId';
  perform public.marketplace_record_native_favorite_notifications(p_workspace_id,p_connection_id,v_external_account_id,p_events);
  return jsonb_build_object('ok',true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_local_favorites_state(p_workspace_id uuid, p_connection_id uuid, p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_grant public.marketplace_local_extension_grants; v_settings public.marketplace_favorite_message_settings;
begin
  -- Der normale Lesepfad bestätigt auch eine deaktivierte Automatik, ohne Schreibrechte auszudehnen.
  perform public.marketplace_local_inbox_state(p_workspace_id,p_connection_id,p_token_hash);
  select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id;
  select * into v_settings from public.marketplace_favorite_message_settings where workspace_id=p_workspace_id and connection_id=p_connection_id;
  return jsonb_build_object('ok',true,'externalAccountId',v_grant.external_account_id,'expiresAt',v_grant.expires_at,
    'notificationReadEnabled',public.marketplace_native_favorites_read_enabled(p_workspace_id,p_connection_id),
    'enabled',coalesce(v_settings.enabled,false) and v_settings.execution_mode='local' and v_grant.messages_send and v_settings.external_account_id=v_grant.external_account_id and v_settings.grant_generation=v_grant.grant_generation);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_mark_favorite_notifications(p_workspace_id uuid, p_notification_id text DEFAULT NULL::text, p_clear boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_legacy_changed boolean;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage(p_workspace_id)
    or not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid())) then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  if p_clear is null then raise exception 'Ungültige Meldungsaktion' using errcode = '22023'; end if;
  if p_clear then
    delete from public.marketplace_favorite_notifications where workspace_id = p_workspace_id and (p_notification_id is null or id::text = p_notification_id);
  else
    update public.marketplace_favorite_notifications set read = true where workspace_id = p_workspace_id and not read and (p_notification_id is null or id::text = p_notification_id);
  end if;
  v_legacy_changed:=found;
  update public.marketplace_native_favorite_notifications set read=true,cleared=p_clear,actor_id=case when p_clear then null else actor_id end
    where workspace_id=p_workspace_id and not cleared and (p_clear or not read)
      and (p_notification_id is null or 'native:'||id::text=p_notification_id);
  if found or v_legacy_changed then perform realtime.send('{}'::jsonb,'favorite_notifications_changed','workspace:' || p_workspace_id::text || ':marketplace_notifications',true); end if;
  return jsonb_build_object('ok',true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_native_favorites_read_enabled(p_workspace_id uuid, p_connection_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.marketplace_connections c
    left join public.marketplace_favorite_notification_settings s on (s.workspace_id,s.connection_id)=(c.workspace_id,c.id)
    where c.workspace_id=p_workspace_id and c.id=p_connection_id and c.marketplace='vinted'
      and c.external_account_id is not null and c.status='connected'
      and coalesce(s.enabled,true)
  );
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_read_favorite_notifications(p_workspace_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare v_items jsonb; v_unread bigint;
begin
  if not public.marketplace_can_manage(p_workspace_id) then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  with sources as (
    select n.id::text as id,n.id as legacy_id,null::uuid as native_id,n.workspace_id,n.connection_id,n.observed_at,n.read
    from public.marketplace_favorite_notifications n where n.workspace_id=p_workspace_id and not n.native_shadowed
    union all
    select 'native:'||f.id::text,null::bigint,f.id,f.workspace_id,f.connection_id,f.event_at,f.read
    from public.marketplace_native_favorite_notifications f join public.marketplace_connections c
      on (c.workspace_id,c.id,c.external_account_id)=(f.workspace_id,f.connection_id,f.owner_account_id)
    where f.workspace_id=p_workspace_id and not f.cleared
  ), latest as (
    select s.*, c.display_name,c.status from sources s
    join public.marketplace_connections c on (c.workspace_id,c.id)=(s.workspace_id,s.connection_id) and c.marketplace='vinted'
    order by s.observed_at desc,s.id desc limit 50
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',n.id,'connectionId',n.connection_id,'accountName',n.display_name,'observedAt',n.observed_at,'read',n.read,
    'listings',case when f.id is not null then jsonb_build_array(jsonb_build_object('entryId',f.entry_id,'title',f.title,'previousFavorites',0,'favorites',1))
      else coalesce((select jsonb_agg(jsonb_build_object('entryId',e.entry_id,'title',e.title,'previousFavorites',e.previous_favorites,'favorites',e.favorites) order by e.id)
        from public.marketplace_favorite_notification_events e where (e.workspace_id,e.connection_id,e.notification_id)=(n.workspace_id,n.connection_id,n.legacy_id)),'[]'::jsonb) end,
    'nativeFavorite',case when f.id is not null and not f.evidence_conflict and n.status='connected' and exists (
      select 1 from public.marketplace_account_entries p where (p.workspace_id,p.connection_id,p.id)=(n.workspace_id,n.connection_id,f.entry_id)
        and p.kind='publication' and p.external_id=f.item_id
    ) then jsonb_build_object('itemId',f.item_id,'actorId',f.actor_id,'conversationId',(
      select case when count(*)=1 then min(chat.id::text) end from public.marketplace_account_entries chat
      where (chat.workspace_id,chat.connection_id)=(n.workspace_id,n.connection_id) and chat.kind='conversation'
        and chat.body->>'partnerId'=f.actor_id and chat.body->>'itemId'=f.item_id
    )) end) order by n.observed_at desc,n.id desc),'[]'::jsonb), (select count(*) from sources where not read)
    into v_items,v_unread from latest n left join public.marketplace_native_favorite_notifications f on (f.workspace_id,f.connection_id,f.id)=(n.workspace_id,n.connection_id,n.native_id);
  return jsonb_build_object('workspaceId',p_workspace_id,'items',v_items,'unreadCount',v_unread);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_record_native_favorite_notifications(p_workspace_id uuid, p_connection_id uuid, p_external_account_id text, p_events jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_settings public.marketplace_favorite_notification_settings; v_event jsonb; v_at timestamptz; v_inserted integer := 0; v_rowcount integer; v_now timestamptz := clock_timestamp();
begin
  if jsonb_typeof(p_events) is distinct from 'array' or jsonb_array_length(p_events)>200
    or octet_length(p_events::text)>131072 then raise exception 'Ungültige Favoritenmeldungen' using errcode='22023'; end if;
  if not exists (select 1 from public.marketplace_connections c where (c.workspace_id,c.id)=(p_workspace_id,p_connection_id)
    and c.marketplace='vinted' and c.external_account_id=p_external_account_id
    and c.status='connected') then return; end if;
  insert into public.marketplace_favorite_notification_settings(workspace_id,connection_id)
    values(p_workspace_id,p_connection_id) on conflict(workspace_id,connection_id) do nothing;
  select * into v_settings from public.marketplace_favorite_notification_settings
    where (workspace_id,connection_id)=(p_workspace_id,p_connection_id) for update;
  if not v_settings.enabled then return; end if;
  if v_settings.native_baseline_at is null or v_settings.native_baseline_version is distinct from v_settings.version
    or v_settings.native_baseline_owner_id is distinct from p_external_account_id then
    update public.marketplace_favorite_notification_settings set native_baseline_at=v_now,native_baseline_version=version,native_baseline_owner_id=p_external_account_id,native_last_checked_at=v_now where id=v_settings.id;
    return;
  end if;
  for v_event in select value from jsonb_array_elements(p_events) loop
    if jsonb_typeof(v_event) is distinct from 'object'
      or coalesce(v_event->>'externalId','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      or coalesce(v_event->>'actorId','') !~ '^[1-9][0-9]{0,31}$'
      or coalesce(v_event->>'itemId','') !~ '^[1-9][0-9]{0,31}$'
      or (v_event->>'actorId')=p_external_account_id
      or coalesce(v_event->>'eventAt','') !~ '^\d{4}-\d{2}-\d{2}T' then continue; end if;
    begin
      v_at:=(v_event->>'eventAt')::timestamptz;
    exception when invalid_datetime_format or datetime_field_overflow or invalid_text_representation then
      continue;
    end;
    if not isfinite(v_at) or v_at<=greatest(v_settings.native_baseline_at,v_now-interval '30 days') or v_at>v_now+interval '1 minute' then continue; end if;
    insert into public.marketplace_native_favorite_notifications as saved(workspace_id,connection_id,external_event_id,owner_account_id,entry_id,item_id,actor_id,title,event_at)
    select p_workspace_id,p_connection_id,(v_event->>'externalId')::uuid,p_external_account_id,p.id,p.external_id,v_event->>'actorId',coalesce(p.body->>'title','Inserat'),v_at
    from public.marketplace_account_entries p where (p.workspace_id,p.connection_id)=(p_workspace_id,p_connection_id)
      and p.kind='publication' and p.external_id=v_event->>'itemId'
    on conflict (workspace_id,connection_id,external_event_id) do update set evidence_conflict=true
      where not saved.cleared and not saved.evidence_conflict
        and (saved.owner_account_id,saved.item_id,saved.actor_id)<>(excluded.owner_account_id,excluded.item_id,excluded.actor_id);
    get diagnostics v_rowcount = row_count;
    v_inserted:=v_inserted+v_rowcount;
  end loop;
  -- Gelöschte Ereignisse innerhalb des Importfensters bleiben als Deduplizierbeleg bestehen.
  delete from public.marketplace_native_favorite_notifications where (workspace_id,connection_id)=(p_workspace_id,p_connection_id)
    and cleared and event_at<=v_now-interval '30 days';
  -- Nach einem frischen, erfolgreichen nativen Abruf gilt für dieses Zeitfenster
  -- genau eine Quelle in der Glocke. Nettozähler bleiben für Push und Ausfälle erhalten.
  if jsonb_array_length(p_events)<200 then
    update public.marketplace_favorite_notifications set native_shadowed=true
    where (workspace_id,connection_id)=(p_workspace_id,p_connection_id) and not native_shadowed
      and observed_at>greatest(v_settings.native_baseline_at,coalesce(v_settings.native_last_checked_at,v_settings.native_baseline_at),v_now-interval '30 minutes')
      and observed_at<=v_now;
    get diagnostics v_rowcount = row_count;
    v_inserted:=v_inserted+v_rowcount;
  end if;
  update public.marketplace_favorite_notification_settings set native_last_checked_at=v_now where id=v_settings.id;
  if v_inserted>0 then perform realtime.send('{}'::jsonb,'favorite_notifications_changed','workspace:' || p_workspace_id::text || ':marketplace_notifications',true); end if;
end;
$function$;

ALTER TABLE "public"."marketplace_native_favorite_notifications" ADD CONSTRAINT "marketplace_native_favorite_not_workspace_id_connection_id_fkey" FOREIGN KEY (workspace_id, connection_id) REFERENCES public.marketplace_connections(workspace_id, id) ON DELETE CASCADE;

CREATE INDEX marketplace_native_favorite_notifications_feed ON public.marketplace_native_favorite_notifications USING btree (workspace_id, event_at DESC, id DESC) WHERE (NOT cleared);

CREATE POLICY "Administrators read their native favorite notifications" ON "public"."marketplace_native_favorite_notifications" FOR SELECT TO "authenticated" USING (((NOT cleared) AND public.marketplace_can_manage(workspace_id) AND (EXISTS ( SELECT 1
   FROM public.marketplace_connections c
  WHERE ((c.workspace_id = marketplace_native_favorite_notifications.workspace_id) AND (c.id = marketplace_native_favorite_notifications.connection_id) AND (c.external_account_id = marketplace_native_favorite_notifications.owner_account_id))))));

CREATE POLICY "Worker deletes native favorite notifications" ON "public"."marketplace_native_favorite_notifications" FOR DELETE TO "service_role" USING (true);

CREATE POLICY "Worker inserts native favorite notifications" ON "public"."marketplace_native_favorite_notifications" FOR INSERT TO "service_role" WITH CHECK (true);

CREATE POLICY "Worker reads native favorite notifications" ON "public"."marketplace_native_favorite_notifications" FOR SELECT TO "service_role" USING (true);

CREATE POLICY "Worker updates native favorite notifications" ON "public"."marketplace_native_favorite_notifications" FOR UPDATE TO "service_role" USING (true) WITH CHECK (true);

COMMENT ON TABLE "public"."marketplace_native_favorite_notifications" IS 'Kontoidentifizierte, lesend importierte einzelne Vinted-Favoritenmeldungen; nie Versandaufträge.';

REVOKE ALL ON FUNCTION "public"."marketplace_import_local_native_favorites"(uuid, uuid, text, jsonb) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION "public"."marketplace_import_local_native_favorites"(uuid, uuid, text, jsonb) TO "service_role";

revoke all on public.marketplace_native_favorite_notifications from public, anon, authenticated;

revoke all on function public.marketplace_import_local_native_favorites(uuid,uuid,text,jsonb) from anon, authenticated;

revoke all on function public.marketplace_native_favorites_read_enabled(uuid,uuid) from anon, authenticated;

revoke all on function public.marketplace_record_native_favorite_notifications(uuid,uuid,text,jsonb) from anon, authenticated;

REVOKE ALL ON FUNCTION "public"."marketplace_native_favorites_read_enabled"(uuid, uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION "public"."marketplace_native_favorites_read_enabled"(uuid, uuid) TO "service_role";

REVOKE ALL ON FUNCTION "public"."marketplace_record_native_favorite_notifications"(uuid, uuid, text, jsonb) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION "public"."marketplace_record_native_favorite_notifications"(uuid, uuid, text, jsonb) TO "service_role";

GRANT SELECT ON TABLE "public"."marketplace_native_favorite_notifications" TO "authenticated";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."marketplace_native_favorite_notifications" TO "service_role";
