-- Zuschnitte aus marketplace_listing_jobs.snapshot und marketplace_listing_images.edit_crop je Veröffentlichung erhalten.
-- marketplace_account_actions.prepared_photo_urls ermöglicht die schnelle, rein lesende Nachprüfung nach 5, 15 und 45 Sekunden.
-- Nur die bisherige Funktionssignatur entfällt, damit Aufrufe ohne Zuschnitt eindeutig bleiben.
-- Die Ersatzfunktion akzeptiert dieselben sechs Argumente und ein optionales p_crop. Bilddaten bleiben erhalten.
set local check_function_bodies = off;

drop function "public"."marketplace_reserve_listing_edit_image"(uuid, uuid, uuid, text, text, bigint);

alter table "public"."marketplace_account_actions"
  add column "prepared_photo_urls" text[];

alter table "public"."marketplace_listing_images"
  add column "edit_crop" jsonb;

create or replace function public.marketplace_account_action_auto_reconcile (
  p_action public.marketplace_account_actions
)
  returns void
  language plpgsql
  set search_path to ''
  as $function$
declare v_payload jsonb:=jsonb_build_object('actionId',p_action.public_id); v_attempts integer;
  v_owner uuid:=public.marketplace_account_owner(p_action.workspace_id);
  v_pauses text[] := array['login_required','identity_changed','challenge_required','rate_limited'];
  v_delay interval;
begin
  if v_owner is null then return; end if;
  if p_action.state<>'outcome_unknown' or p_action.history_purged_at is not null
    or not (public.marketplace_account_action_self_guarded(p_action.kind) or p_action.kind='listing_edit_intent')
    or exists(select 1 from public.marketplace_account_actions where reconciliation_action_id=p_action.public_id and state in ('queued','running')) then return; end if;
  select count(*) into v_attempts from public.marketplace_account_actions where reconciliation_action_id=p_action.public_id;
  if v_attempts>=3 then return; end if;
  -- finish plant vor dem Aktualisieren der Kontopause. Deshalb dort gemeldete
  -- Sperren auch am Auftrag und an den bisherigen Folgeprüfungen berücksichtigen.
  if p_action.kind = 'listing_edit_intent' and cardinality(p_action.prepared_photo_urls) > 0
    and not (coalesce(p_action.error_code, '') = any(v_pauses))
    and public.marketplace_cloud_write_available(p_action.workspace_id, p_action.connection_id)
    and exists (select from public.marketplace_connections c where c.workspace_id = p_action.workspace_id
      and c.id = p_action.connection_id and c.status = 'connected' and not c.account_banned
      and c.external_account_id = p_action.external_account_id)
    and not exists (select from public.marketplace_account_actions a where a.reconciliation_action_id = p_action.public_id
      and a.error_code = any(v_pauses)) then
    v_delay := case v_attempts when 0 then interval '5 seconds' when 1 then interval '15 seconds' else interval '45 seconds' end;
  else
    v_delay := case v_attempts when 0 then interval '1 minute' when 1 then interval '5 minutes' else interval '15 minutes' end;
  end if;
  insert into public.marketplace_account_actions(workspace_id,connection_id,requested_by,request_id,request_hash,kind,payload,external_account_id,provider_profile_id,title,is_write,reconciliation_action_id,not_before)
    values(p_action.workspace_id,p_action.connection_id,v_owner,gen_random_uuid(),
      encode(pg_catalog.sha256(convert_to(jsonb_build_array('outcome_reconcile',v_payload)::text,'utf8')),'hex'),
      'outcome_reconcile',v_payload,p_action.external_account_id,p_action.provider_profile_id,p_action.title,false,p_action.public_id,
      clock_timestamp()+v_delay);
end;
$function$;

create or replace function public.marketplace_account_action_begin_write (
  p_action_id    uuid,
  p_claim_token  uuid,
  p_worker_id    uuid,
  p_worker_epoch bigint,
  p_runner_id    uuid
)
  returns boolean
  language plpgsql
  set search_path to ''
  as $function$
begin
  if public.marketplace_account_action_check(p_action_id,p_claim_token,p_worker_id,p_worker_epoch,p_runner_id,false)->>'active'<>'true' then return false; end if;
  update public.marketplace_account_actions set write_started_at=coalesce(write_started_at,clock_timestamp())
    where public_id=p_action_id and is_write and (kind <> 'listing_edit_intent' or write_started_at is null);
  return found;
end;
$function$;

create or replace function public.marketplace_account_action_claim (
  p_worker_id    uuid,
  p_worker_epoch bigint,
  p_runner_id    uuid,
  p_target_id    uuid
)
  returns jsonb
  language plpgsql
  set search_path to ''
  as $function$
declare v_action public.marketplace_account_actions; v_session public.marketplace_browser_sessions; v_parent public.marketplace_account_actions;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform 1 from public.marketplace_worker_runtime where id=1 and worker_id=p_worker_id and worker_epoch=p_worker_epoch and expires_at>clock_timestamp() for update;
  if not found or p_runner_id is null then return null; end if;
  select * into v_action from public.marketplace_account_actions where public_id=p_target_id and state='queued' for update;
  if not found or not public.marketplace_browser_job_eligible('account_action',v_action.public_id::text) then return null; end if;
  insert into public.marketplace_browser_sessions(workspace_id,connection_id,started_by,provider_profile_id,expires_at,worker_id,worker_epoch,heartbeat_at,absolute_expires_at,account_action_id,uses_chrome,cloud_setup_id)
    values(v_action.workspace_id,v_action.connection_id,v_action.requested_by,v_action.provider_profile_id,clock_timestamp()+interval '90 seconds',p_worker_id,p_worker_epoch,clock_timestamp(),clock_timestamp()+interval '10 minutes',v_action.public_id,
      not public.marketplace_browser_job_reads_directly('account_action',v_action.public_id::text,v_action.workspace_id,v_action.connection_id),
      case when v_action.kind='cloud_setup_open' then (v_action.payload->>'setupId')::uuid end) returning * into v_session;
  update public.marketplace_account_actions set state='running',claim_token=gen_random_uuid(),worker_id=p_worker_id,worker_epoch=p_worker_epoch,runner_id=p_runner_id,browser_session_id=v_session.public_id,
    lease_expires_at=v_session.expires_at,absolute_expires_at=v_session.absolute_expires_at,attempts=attempts+1,started_at=clock_timestamp() where id=v_action.id returning * into v_action;
  if v_action.reconciliation_action_id is not null then select * into v_parent from public.marketplace_account_actions where public_id=v_action.reconciliation_action_id; end if;
  return jsonb_build_object('actionId',v_action.public_id,'claimToken',v_action.claim_token,'workspaceId',v_action.workspace_id,'connectionId',v_action.connection_id,'userId',v_action.requested_by,
    'externalAccountId',v_action.external_account_id,'providerProfileId',v_action.provider_profile_id,'workerId',p_worker_id,'workerEpoch',p_worker_epoch,'runnerId',p_runner_id,
    'sessionId',v_session.public_id,'expiresAt',v_session.expires_at,'absoluteExpiresAt',v_session.absolute_expires_at,'actionKind',v_action.kind,'payload',v_action.payload,'target',public.marketplace_account_action_target(v_action),
    'reconciliationContext',case when v_parent.id is not null then jsonb_build_object('actionId',v_parent.public_id,'kind',v_parent.kind,
      'userId',v_parent.requested_by,'photoUrls',v_parent.prepared_photo_urls,
      'payload',v_parent.payload,'target',public.marketplace_account_action_target(v_parent),'result',v_parent.result,'startedAt',v_parent.started_at) end);
end;
$function$;

create or replace function public.marketplace_account_action_guard()
  returns trigger
  language plpgsql
  set search_path to ''
  as $function$
begin
  if row(new.public_id,new.workspace_id,new.connection_id,new.requested_by,new.request_id,new.request_hash,new.kind,new.queue_order,new.created_at,new.is_write,new.reconciliation_action_id)
    is distinct from row(old.public_id,old.workspace_id,old.connection_id,old.requested_by,old.request_id,old.request_hash,old.kind,old.queue_order,old.created_at,old.is_write,old.reconciliation_action_id) then
    raise exception 'Angenommene Anfrage ist unveränderlich' using errcode='22023';
  end if;
  if new.history_purged_at is null and row(new.payload,new.external_account_id,new.provider_profile_id,new.entry_id,new.entry_kind,new.external_id,new.resource_key,new.title)
    is distinct from row(old.payload,old.external_account_id,old.provider_profile_id,old.entry_id,old.entry_kind,old.external_id,old.resource_key,old.title) then
    raise exception 'Angenommener Inhalt ist unveränderlich' using errcode='22023';
  end if;
  if old.history_purged_at is not null and row(new.payload,new.result,new.state,new.history_purged_at) is distinct from row(old.payload,old.result,old.state,old.history_purged_at) then
    raise exception 'Anfragequittung ist unveränderlich' using errcode='22023';
  end if;
  -- Ein neuer Versuch übernimmt nie Belege aus einem früheren Browser.
  if new.state not in ('running','outcome_unknown') or (new.state = 'running' and new.claim_token is distinct from old.claim_token) then
    new.prepared_photo_urls := null;
  end if;
  if row(new.state,new.error_code,new.result,new.started_at,new.finished_at,new.history_purged_at)
    is distinct from row(old.state,old.error_code,old.result,old.started_at,old.finished_at,old.history_purged_at) then
    new.version:=old.version+1; new.updated_at:=clock_timestamp();
  else new.version:=old.version; new.updated_at:=old.updated_at;
  end if;
  return new;
end;
$function$;

create or replace function public.marketplace_account_action_prepare_photos (
  p_action_id    uuid,
  p_claim_token  uuid,
  p_worker_id    uuid,
  p_worker_epoch bigint,
  p_runner_id    uuid,
  p_photo_urls   jsonb
)
  returns boolean
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_action public.marketplace_account_actions;
  v_photos jsonb;
  v_replacements jsonb;
  v_edit jsonb;
  v_base text[];
  v_desired text[];
  v_before text[];
  v_keys text[] := '{}';
  v_urls text[] := '{}';
  v_url text;
  v_key text;
  v_index integer := 0;
begin
  if public.marketplace_account_action_check(
    p_action_id, p_claim_token, p_worker_id, p_worker_epoch, p_runner_id, false
  )->>'active' is distinct from 'true' then return false; end if;
  select * into v_action from public.marketplace_account_actions
  where public_id = p_action_id and kind = 'listing_edit_intent' and is_write and write_started_at is null;
  if not found then return false; end if;
  v_photos := v_action.payload#>'{intent,photos}';
  if jsonb_typeof(v_photos->'base') is distinct from 'array'
    or jsonb_typeof(v_photos->'desired') is distinct from 'array'
    or jsonb_typeof(v_photos->'replacements') is distinct from 'object'
    or v_photos->'replacements' = '{}'::jsonb or jsonb_typeof(p_photo_urls) is distinct from 'array'
  then return false; end if;
  if jsonb_array_length(p_photo_urls) not between 1 and 20
    or jsonb_array_length(p_photo_urls) <> jsonb_array_length(v_photos->'desired')
    or jsonb_array_length(v_photos->'base') not between 1 and 20
    or exists (select from jsonb_array_elements_text((v_photos->'base') || (v_photos->'desired')) k
      where k is null or k !~ '^fb:[1-9][0-9]{0,18}$')
    or exists (select from jsonb_each_text(v_photos->'replacements')
      where key !~ '^fb:[1-9][0-9]{0,18}$' or value is null or value !~ '^fb:[1-9][0-9]{0,18}$')
  then return false; end if;
  v_base := array(select substr(value, 4) from jsonb_array_elements_text(v_photos->'base'));
  v_desired := array(select substr(value, 4) from jsonb_array_elements_text(v_photos->'desired'));
  select jsonb_object_agg(substr(key, 4), substr(value, 4)) into v_replacements
    from jsonb_each_text(v_photos->'replacements');
  -- Dieselben Berechtigungen, Originale, reservierten Dateien und dieselbe
  -- Zuordnung wie beim späteren Bestätigen, auch nach einem Benutzerwechsel.
  v_edit := public.marketplace_listing_edit_photos(
    v_action.workspace_id, v_action.connection_id, v_action.entry_id, v_action.external_id,
    v_action.external_account_id, v_action.requested_by, v_base, v_desired, v_replacements
  );
  v_before := array(select public.marketplace_listing_photo_key(value)
    from jsonb_array_elements_text(v_edit->'providerUrls'));
  if cardinality(v_before) <> cardinality(v_base) then return false; end if;
  for v_url in select value from jsonb_array_elements_text(p_photo_urls) loop
    v_index := v_index + 1;
    if v_url ~ '^id:[a-zA-Z0-9_-]{33}$' then
      v_key := substr(v_url, 4);
    else
      v_url := (public.marketplace_listing_photo_urls(array[v_url]))[1];
      v_key := public.marketplace_listing_photo_key(v_url);
    end if;
    if v_key is null or v_key = any(v_keys) or (case when v_replacements ? v_desired[v_index]
      then v_key = any(v_before)
      else v_key is distinct from v_before[array_position(v_base, v_desired[v_index])]
    end) then return false; end if;
    v_keys := array_append(v_keys, v_key);
    v_urls := array_append(v_urls, v_url);
  end loop;
  update public.marketplace_account_actions set prepared_photo_urls = v_urls where id = v_action.id;
  return found;
end;
$function$;

revoke all on function "public"."marketplace_account_action_prepare_photos"(uuid, uuid, uuid, bigint, uuid, jsonb) from public, "anon", "authenticated";

create or replace function public.marketplace_account_action_public (
  p_action public.marketplace_account_actions
)
  returns jsonb
  language plpgsql
  stable
  set search_path to ''
  as $function$
declare v_wait text; v_blocker uuid; v_cover_path text; v_cover_crop jsonb;
  v_photos jsonb := p_action.payload#>'{intent,photos}';
  v_first text := v_photos#>>'{desired,0}';
begin
  if p_action.state='queued' then
    if p_action.is_write and p_action.resource_key is not null then
      select public_id into v_blocker from public.marketplace_account_actions where workspace_id=p_action.workspace_id and connection_id=p_action.connection_id
        and is_write and resource_key=p_action.resource_key and state='outcome_unknown' and queue_order<p_action.queue_order
        and not (public.marketplace_account_action_self_guarded(kind) and public.marketplace_account_action_self_guarded(p_action.kind)) order by queue_order limit 1;
    end if;
    v_wait:=case when v_blocker is not null or (p_action.is_write and p_action.resource_key is not null and exists(
        select 1 from public.marketplace_browser_queue_entries() previous where previous.workspace_id=p_action.workspace_id and previous.connection_id=p_action.connection_id
          and previous.is_write and previous.resource_key=p_action.resource_key and previous.queue_order<p_action.queue_order and previous.state='outcome_unknown'
          and public.marketplace_browser_write_waits_for('account_action',p_action.public_id::text,previous.kind,previous.job_id,previous.state))) then 'dependency_unresolved'
      when p_action.kind not in ('cloud_setup_open','cloud_session_open') and (not public.marketplace_cloud_write_available(p_action.workspace_id,p_action.connection_id)
        or exists(select 1 from public.marketplace_connections where workspace_id=p_action.workspace_id and id=p_action.connection_id and status in ('needs_login','paused'))) then 'account_paused'
      else public.marketplace_browser_slot_status(p_action.workspace_id,p_action.connection_id,
        public.marketplace_browser_job_reads_directly('account_action',p_action.public_id::text,p_action.workspace_id,p_action.connection_id)) end;
  end if;
  if p_action.entry_kind = 'publication' and p_action.history_purged_at is null then
    -- Die Aktion zeigt das gewählte Titelbild. Ein Ersatz muss genau diesem
    -- Bearbeiter, Inserat und Entwurf gehören. JPEG-Ausgaben sind bereits zugeschnitten.
    select coalesce(r.storage_path, img->>'storagePath'),
      case when r.id is null then public.marketplace_listing_source_options(s)->'crops'->(img->>'id') end
    into v_cover_path, v_cover_crop
    from public.marketplace_listing_photo_sources s
    join public.marketplace_account_entries e on e.workspace_id = s.workspace_id and e.connection_id = s.connection_id
      and e.external_id = s.external_id and e.id = p_action.entry_id and e.kind = 'publication'
    cross join lateral jsonb_array_elements(coalesce(s.current_images, s.images)) with ordinality i(img, pos)
    left join public.marketplace_listing_images r on p_action.kind = 'listing_edit_intent'
      and r.workspace_id = s.workspace_id and r.draft_id = s.draft_id and r.edit_entry_id = e.id
      and r.created_by = p_action.requested_by and r.state in ('pending','ready')
      and 'fb:' || r.id::text = v_photos->'replacements'->>v_first
    where s.workspace_id = p_action.workspace_id and s.connection_id = p_action.connection_id
      and s.external_account_id = p_action.external_account_id and s.external_id = p_action.external_id
      and case when p_action.kind = 'listing_edit_intent' and v_first ~ '^fb:[1-9][0-9]{0,18}$'
        then 'fb:' || (img->>'id') in (v_first, v_photos->'replacements'->>v_first)
        else pos = 1 end
    limit 1;
  end if;
  return jsonb_build_object('id',p_action.public_id,'workspaceId',p_action.workspace_id,'connectionId',p_action.connection_id,'requestId',p_action.request_id,
    'coverStoragePath',v_cover_path,'coverCrop',v_cover_crop,
    'canRetryPhotoEdit',coalesce(p_action.kind = 'listing_edit_intent' and p_action.state = 'failed'
      and p_action.write_started_at is null and p_action.history_purged_at is null
      and p_action.requested_by = (select auth.uid())
      and v_first ~ '^fb:[1-9][0-9]{0,18}$',false),
    'kind',p_action.kind,'state',p_action.state,'version',p_action.version,'waitReason',v_wait,'errorCode',p_action.error_code,'result',p_action.result,'entryId',p_action.entry_id,'title',p_action.title,
    'imageUrl',(select coalesce(entry.body->>'imageUrl',entry.body->>'itemImageUrl') from public.marketplace_account_entries entry
      where entry.id=p_action.entry_id and entry.workspace_id=p_action.workspace_id and entry.connection_id=p_action.connection_id),
    'createdAt',p_action.created_at,'startedAt',p_action.started_at,'finishedAt',p_action.finished_at,'updatedAt',p_action.updated_at,
    'historyPurged',p_action.history_purged_at is not null,'resultExpired',p_action.history_purged_at is not null,'blockedByActionId',v_blocker,
    'reconciling',p_action.state='outcome_unknown' and exists(select 1 from public.marketplace_account_actions check_action
      where check_action.reconciliation_action_id=p_action.public_id and check_action.state in ('queued','running')));
end;
$function$;

create or replace function public.marketplace_confirm_listing_edit_photos (
  p_workspace_id  uuid,
  p_connection_id uuid,
  p_entry_id      uuid,
  p_external_id   text,
  p_account_id    text,
  p_user_id       uuid,
  p_base          text[],
  p_desired       text[],
  p_replacements  jsonb,
  p_photo_urls    text[],
  p_content       jsonb
)
  returns boolean
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_edit jsonb;
  v_images jsonb;
  v_before text[];
  v_urls text[] := public.marketplace_listing_photo_urls(p_photo_urls);
begin
  if v_urls is null or cardinality(v_urls) is distinct from cardinality(p_desired) then return false; end if;
  v_edit := public.marketplace_listing_edit_photos(
    p_workspace_id, p_connection_id, p_entry_id, p_external_id, p_account_id, p_user_id,
    p_base, p_desired, p_replacements
  );
  if jsonb_array_length(v_edit->'providerUrls') <> cardinality(p_base) then return false; end if;
  v_before := array(select public.marketplace_listing_photo_key(value)
    from jsonb_array_elements_text(v_edit->'providerUrls'));
  if exists (
    select from unnest(p_desired) with ordinality d(id, position)
    where case when p_replacements ? d.id
      then public.marketplace_listing_photo_key(v_urls[d.position]) = any(v_before)
      else public.marketplace_listing_photo_key(v_urls[d.position]) is distinct from v_before[array_position(p_base, d.id)]
    end
  ) then return false; end if;
  -- Reine Zuschnitte behalten ihre Basis auch beim erneuten Zuschneiden. Nach Effekten
  -- ist die jeweilige Studiofassung selbst die Basis, damit die Effekte erhalten bleiben.
  select jsonb_agg(a.value || case when replacement.edit_crop is null then '{}'::jsonb
    else jsonb_build_object(
      'originalImageId', coalesce(previous.value->>'originalImageId', d.id),
      'originalImage', coalesce(previous.value->'originalImage', previous.value),
      'originalCrop', replacement.edit_crop
    ) end order by d.position) into v_images
  from unnest(p_desired) with ordinality d(id, position)
  join jsonb_array_elements(v_edit->'images') previous on previous.value->>'id' = d.id
  join jsonb_array_elements((v_edit->'images') || (v_edit->'replacements')) a
    on a.value->>'id' = coalesce(p_replacements->>d.id, d.id)
  left join public.marketplace_listing_images replacement on replacement.id = (p_replacements->>d.id)::bigint;
  if jsonb_array_length(v_images) is distinct from cardinality(p_desired) then return false; end if;
  if not public.marketplace_cache_listing_content(
    p_workspace_id, p_connection_id, p_entry_id, p_external_id, p_content, v_urls
  ) then return false; end if;
  update public.marketplace_listing_images set state = 'ready'
  where id in (select value::bigint from jsonb_each_text(p_replacements))
    and workspace_id = p_workspace_id and edit_entry_id = p_entry_id and state = 'pending';
  update public.marketplace_listing_photo_sources
  set current_images = v_images, current_provider_urls = v_urls
  where workspace_id = p_workspace_id and connection_id = p_connection_id
    and external_account_id = p_account_id and external_id = p_external_id;
  return true;
end;
$function$;

create or replace function public.marketplace_listing_job_document (
  p_job public.marketplace_listing_jobs
)
  returns jsonb
  language sql
  stable
  set search_path to ''
  as $function$
  select jsonb_build_object('id',p_job.id::text,'workspaceId',p_job.workspace_id,'connectionId',p_job.connection_id,'draftId',p_job.draft_id::text,
    'draftRevision',p_job.draft_revision,'executionMode',p_job.execution_mode,'externalAccountId',p_job.external_account_id,'action',p_job.action,
    'state',p_job.state,'version',p_job.version,'scheduledAt',coalesce(p_job.relist_publish_at,p_job.scheduled_at),'timeZone',case when coalesce(p_job.relist_publish_at,p_job.scheduled_at) is not null then coalesce(p_job.time_zone,'Europe/Berlin') else null end,'latePolicy',p_job.late_policy,
    'errorCode',p_job.error_code,'stage',p_job.stage,'externalId',p_job.external_id,'providerState',p_job.provider_state,'verifiedAt',p_job.verified_at,'createdAt',p_job.created_at,'updatedAt',p_job.updated_at,'replacesJobId',p_job.replaces_job_id::text,
    'relistEntryId',p_job.relist_entry_id,'relistDeletedAt',(select relist_deleted_at from public.marketplace_listing_drafts where id=p_job.draft_id),'relistDelaySeconds',p_job.relist_delay_seconds,'relistExternalId',p_job.snapshot->>'relistExternalId','itemTitle',p_job.snapshot->'content'->>'title',
    -- Vorschaubild für die Aktionsübersicht: bestätigtes oder bisheriges Vinted-Inserat, sonst erstes Entwurfsfoto.
    'imageUrl',coalesce(
      (select entry.body->>'imageUrl' from public.marketplace_account_entries entry where entry.workspace_id=p_job.workspace_id and entry.connection_id=p_job.connection_id
        and entry.kind='publication' and entry.external_id=p_job.external_id),
      (select entry.body->>'imageUrl' from public.marketplace_account_entries entry where entry.workspace_id=p_job.workspace_id and entry.connection_id=p_job.connection_id
        and entry.kind='publication' and entry.external_id=p_job.snapshot->>'relistExternalId')),
    'coverStoragePath',p_job.snapshot->'images'->0->>'storagePath',
    'coverCrop',p_job.snapshot->'photoOptions'->'crops'->(p_job.snapshot#>>'{images,0,id}'),
    'confirmationPending',case when p_job.state='outcome_unknown' and p_job.action='publish' and p_job.execution_mode='cloud'
      and p_job.provider_result->>'externalAccountId'=p_job.external_account_id
      and (not (p_job.snapshot ? 'relistExternalId') or (p_job.relist_imported_at is null and public.marketplace_relisting_job_is_latest(p_job)))
      and ((p_job.external_id is not null and p_job.external_id is distinct from p_job.snapshot->>'relistExternalId'
        and p_job.external_id=p_job.provider_result->>'externalId' and p_job.error_code in (
          'provider_unconfirmed_save_navigation','provider_unconfirmed_saved_navigation','provider_unconfirmed_saved_form',
          'provider_unconfirmed_active_navigation','provider_unconfirmed_active_filter','provider_unconfirmed_active_loading','provider_unconfirmed_active_evidence'))
        or (p_job.external_id is null and p_job.error_code='provider_unconfirmed_save_response'
          and p_job.provider_result ? 'uploadedPhotoFolders'))
      then exists(select 1 from public.marketplace_connections account
        where account.workspace_id=p_job.workspace_id and account.id=p_job.connection_id
          and account.status='connected' and account.external_account_id=p_job.external_account_id
          and (
            exists(select 1 from public.marketplace_operations op
              where op.workspace_id=account.workspace_id and op.connection_id=account.id and op.state in ('queued','running'))
            -- Vinted kann ein gerade veröffentlichtes Inserat im ersten Abruf noch auslassen.
            -- Bei aktivem Zeitplan den nächsten vollständigen Abgleich abwarten.
            or exists(select 1 from public.marketplace_sync_schedules schedule
              where schedule.workspace_id=account.workspace_id and schedule.connection_id=account.id
                and schedule.enabled and schedule.paused_reason is null
                and schedule.next_due_at <= p_job.finished_at + make_interval(mins=>schedule.interval_minutes+2)
                and statement_timestamp() <= p_job.finished_at + make_interval(mins=>schedule.interval_minutes+2)
                and not exists(select 1 from public.marketplace_operations op
                  where op.workspace_id=account.workspace_id and op.connection_id=account.id
                    and op.state='succeeded' and op.observed_at>p_job.finished_at
                    and op.source_results->'publications'->>'status'='complete'
                  limit 1 offset 1))
          ))
      else false end)
    || (select jsonb_build_object('waitReason',case when blocker.id is not null then 'dependency_unresolved' end,'blockedByActionId',blocker.id)
      from (select public.marketplace_listing_job_blocker(p_job) as id) blocker);
$function$;

create or replace function public.marketplace_listing_source_options (
  p_source public.marketplace_listing_photo_sources
)
  returns jsonb
  language sql
  stable
  set search_path to ''
  as $function$
  select nullif(j.snapshot->'photoOptions', 'null'::jsonb)
  from public.marketplace_listing_jobs j
  where j.draft_id = p_source.draft_id and j.workspace_id = p_source.workspace_id
    and j.connection_id = p_source.connection_id and j.external_account_id = p_source.external_account_id
    and j.external_id = p_source.external_id and j.action = 'publish' and j.state = 'confirmed'
    and j.snapshot->'images' = p_source.images
  order by j.created_at, j.id limit 1
$function$;

revoke all on function "public"."marketplace_listing_source_options"(public.marketplace_listing_photo_sources) from public, "anon", "authenticated";

create or replace function public.marketplace_read_listing_photo_sources (
  p_workspace_id  uuid,
  p_connection_id uuid,
  p_external_ids  text[]
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare v_account text; v_items jsonb;
begin
  perform public.team_lock_listing_workspace(p_workspace_id);
  if p_external_ids is null or cardinality(p_external_ids)>50 or exists(select 1 from unnest(p_external_ids) id where id is null or id !~ '^[1-9][0-9]{0,31}$') then raise exception 'Ungültige Artikelzuordnung.' using errcode='22023'; end if;
  select external_account_id into v_account from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id;
  if not found then raise exception 'Kein Zugriff auf dieses Marktplatzkonto.' using errcode='42501'; end if;
  -- Frühere bestätigte Aufträge sind die früheste noch verfügbare Sicherung. Nur einmal zuordnen.
  insert into public.marketplace_listing_photo_sources(workspace_id,connection_id,external_account_id,external_id,draft_id,images)
    select distinct on (external_id) workspace_id,connection_id,external_account_id,external_id,draft_id,snapshot->'images'
    from public.marketplace_listing_jobs where workspace_id=p_workspace_id and connection_id=p_connection_id and external_account_id=v_account
      and external_id=any(p_external_ids) and action='publish' and state='confirmed'
      and case when jsonb_typeof(snapshot->'images')='array' then jsonb_array_length(snapshot->'images') between 1 and 20 else false end
    order by external_id,created_at,id on conflict(connection_id,external_account_id,external_id) do nothing;

  select coalesce(jsonb_agg(jsonb_build_object(
      'externalId',source.external_id,'currentImages',source.current_images,
      'currentPhotoOptions',case when source.current_images is null then saved.options
        else public.marketplace_keep_photo_option_images(saved.options,
          array(select img->>'id' from jsonb_array_elements(source.current_images) img)) end,
      'draft',public.marketplace_listing_draft_document(draft)||jsonb_build_object('images',source.images,'photoOptions',saved.options,'connectionId',source.connection_id)
    )),'[]'::jsonb) into v_items
    from public.marketplace_listing_photo_sources source join public.marketplace_listing_drafts draft on draft.id=source.draft_id and draft.workspace_id=source.workspace_id
    cross join lateral public.marketplace_listing_source_options(source) saved(options)
    where source.workspace_id=p_workspace_id and source.connection_id=p_connection_id and source.external_account_id=v_account and source.external_id=any(p_external_ids);
  return jsonb_build_object('items',v_items);
end;
$function$;

create or replace function public.marketplace_reserve_listing_edit_image (
  p_workspace_id  uuid,
  p_connection_id uuid,
  p_entry_id      uuid,
  p_file_name     text,
  p_mime_type     text,
  p_byte_size     bigint,
  p_crop          jsonb  default null::jsonb
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_actor uuid := (select auth.uid());
  v_source public.marketplace_listing_photo_sources;
  v_image public.marketplace_listing_images;
begin
  perform public.team_lock_listing_workspace(p_workspace_id);
  v_source := public.marketplace_lock_listing_edit_source(p_workspace_id, p_connection_id, p_entry_id, v_actor);
  if p_file_name is null or length(p_file_name) not between 1 and 255 or btrim(p_file_name) = ''
    or p_file_name ~ '[[:cntrl:]]' or p_mime_type is distinct from 'image/jpeg'
    or p_byte_size is null or p_byte_size not between 1 and 15728640 then
    raise exception 'Bitte ein JPEG-Foto bis 15 MB auswählen.' using errcode = '22023';
  end if;
  -- Dieselben Grenzen und Rotationen wie beim ersten Zuschneiden im Inseratseditor.
  if p_crop is not null and not public.marketplace_listing_photo_options_valid(
    jsonb_build_object('resize', null, 'crops', jsonb_build_object('1', p_crop)), array[1::bigint]
  ) then
    raise exception 'Ungültiger Fotoausschnitt.' using errcode = '22023';
  end if;
  insert into public.marketplace_listing_images(
    workspace_id, draft_id, edit_entry_id, storage_path, file_name, mime_type, byte_size, created_by, edit_crop
  ) values (
    p_workspace_id, v_source.draft_id, p_entry_id,
    p_workspace_id::text || '/' || v_source.draft_id::text || '/' || gen_random_uuid()::text || '.jpg',
    p_file_name, p_mime_type, p_byte_size, v_actor, p_crop
  ) returning * into v_image;
  return jsonb_build_object('id', v_image.id::text, 'storagePath', v_image.storage_path);
end;
$function$;

revoke all on function "public"."marketplace_reserve_listing_edit_image"(uuid, uuid, uuid, text, text, bigint, jsonb) from public, "anon";

revoke all on function "public"."marketplace_account_action_prepare_photos"(uuid, uuid, uuid, bigint, uuid, jsonb) from "postgres";

grant execute on function "public"."marketplace_account_action_prepare_photos"(uuid, uuid, uuid, bigint, uuid, jsonb) to "postgres";

grant execute on function "public"."marketplace_account_action_prepare_photos"(uuid, uuid, uuid, bigint, uuid, jsonb) to "service_role";

revoke all on function "public"."marketplace_listing_source_options"(public.marketplace_listing_photo_sources) from "postgres";

grant execute on function "public"."marketplace_listing_source_options"(public.marketplace_listing_photo_sources) to "postgres";

grant execute on function "public"."marketplace_listing_source_options"(public.marketplace_listing_photo_sources) to "service_role";

grant execute on function "public"."marketplace_reserve_listing_edit_image"(uuid, uuid, uuid, text, text, bigint, jsonb) to "authenticated";

revoke all on function "public"."marketplace_reserve_listing_edit_image"(uuid, uuid, uuid, text, text, bigint, jsonb) from "postgres";

grant execute on function "public"."marketplace_reserve_listing_edit_image"(uuid, uuid, uuid, text, text, bigint, jsonb) to "postgres";

grant execute on function "public"."marketplace_reserve_listing_edit_image"(uuid, uuid, uuid, text, text, bigint, jsonb) to "service_role";
