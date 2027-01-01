-- Zweck: KI-Studiolicht buchen und sichern sowie KI-Bilder beim Bearbeiten eines Inserats übernehmen.
-- Betroffen: listing_ai_usage.operation und vinted_media_library.source (je ein neuer erlaubter Wert),
-- Bucket marketplace-listing-backgrounds (zusätzlich JPEG) und die Funktionen zur Fotobearbeitung.
-- Bestehende Daten bleiben unverändert.

alter table public.listing_ai_usage drop constraint listing_ai_usage_operation_check;
alter table public.listing_ai_usage add constraint listing_ai_usage_operation_check
  check (operation in ('details', 'rewrite', 'extract-foreground', 'generate-background', 'replace-background', 'generate-tryon', 'studio-light'));

alter table public.vinted_media_library drop constraint vinted_media_library_source_check;
alter table public.vinted_media_library add constraint vinted_media_library_source_check
  check (source in ('upload', 'ai_background', 'ai_tryon', 'ai_studio_light'));
comment on table public.vinted_media_library is
  'Gespeicherte Vinted-Mediathek-Bilder (eigene Uploads sowie KI-Hintergründe, KI-Tragebilder und KI-Studiolicht) mit 500-MiB-Limit pro Arbeitsbereich.';
create or replace function public.vinted_media_library_usage(p_workspace_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'usedBytes', coalesce(sum(byte_size), 0),
    'limitBytes', 524288000,
    'totalCount', count(*)::integer,
    'aiCount', count(*) filter (where source <> 'upload')::integer,
    'uploadCount', count(*) filter (where source = 'upload')::integer
  )
  from public.vinted_media_library
  where workspace_id = p_workspace_id;
$$;

revoke all on function public.vinted_media_library_usage(uuid) from public, anon;
grant execute on function public.vinted_media_library_usage(uuid) to authenticated;

-- JPEG: fertige Fotos für die Bearbeitung eines importierten Inserats.
update storage.buckets set allowed_mime_types = array['image/png','image/jpeg'] where id = 'marketplace-listing-backgrounds';
drop policy "Eigene KI-Hintergruende hochladen" on storage.objects;
create policy "Eigene KI-Hintergruende hochladen" on storage.objects for insert to authenticated with check (
  bucket_id='marketplace-listing-backgrounds'
  and public.marketplace_can_manage(
    case when name~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg)$'
      then split_part(name,'/',1)::uuid end
  )
);
drop policy "Eigene KI-Hintergruende lesen" on storage.objects;
create policy "Eigene KI-Hintergruende lesen" on storage.objects for select to authenticated using (
  bucket_id='marketplace-listing-backgrounds'
  and public.marketplace_can_manage(
    case when name~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg)$'
      then split_part(name,'/',1)::uuid end
  )
);

-- Das Titelbild einer laufenden Bearbeitung darf ein zusätzliches Foto sein.
create or replace function public.marketplace_account_action_public(p_action public.marketplace_account_actions)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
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
    -- Die Aktion zeigt das gewählte Titelbild. Ein neues Foto muss genau diesem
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
      and 'fb:' || r.id::text = coalesce(v_photos->'replacements'->>v_first, v_first)
    where s.workspace_id = p_action.workspace_id and s.connection_id = p_action.connection_id
      and s.external_account_id = p_action.external_account_id and s.external_id = p_action.external_id
      and case when p_action.kind = 'listing_edit_intent' and v_first ~ '^fb:[1-9][0-9]{0,18}$'
        then r.id is not null or 'fb:' || (img->>'id') in (v_first, v_photos->'replacements'->>v_first)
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
$$;
revoke all on function public.marketplace_account_action_public(public.marketplace_account_actions) from public,anon,authenticated;
grant execute on function public.marketplace_account_action_public(public.marketplace_account_actions) to service_role;

-- Nur intern aufgerufen und direkt neu angelegt: Ein Parameter heißt jetzt treffender.
drop function public.marketplace_apply_listing_crops(public.marketplace_listing_photo_sources, uuid, jsonb);
drop function public.marketplace_apply_listing_look(public.marketplace_listing_photo_sources, text[], jsonb);

create or replace function public.marketplace_listing_edit_files(p_base text[], p_desired text[], p_replacements jsonb)
returns jsonb language sql immutable security invoker set search_path = '' as $$
  select coalesce(p_replacements, '{}'::jsonb) || coalesce(jsonb_object_agg(id, id), '{}'::jsonb)
  from unnest(p_desired) id where id <> all(p_base)
$$;
revoke all on function public.marketplace_listing_edit_files(text[], text[], jsonb)
  from public, anon, authenticated, service_role;

create or replace function public.marketplace_reserve_listing_edit_image(
  p_workspace_id uuid, p_connection_id uuid, p_entry_id uuid,
  p_file_name text, p_mime_type text, p_byte_size bigint, p_crop jsonb default null,
  p_look jsonb default null, p_original_image_id text default null
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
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
  -- Die Optik gilt für die ganze Fotoreihe und darf nur deren aktuelle Bilder nennen,
  -- dazu das gleichzeitig hochgeladene Original.
  if p_look is not null and (p_crop is not null or p_look - array['resize','filter','border','adjustments','photoAdjustments'] <> '{}'::jsonb
    or not public.marketplace_listing_photo_options_valid(p_look || '{"crops":{}}'::jsonb,
      array(select (img->>'id')::bigint from jsonb_array_elements(coalesce(v_source.current_images, v_source.images)) img
        union all select p_original_image_id::bigint where p_original_image_id ~ '^[1-9][0-9]{0,17}$'))) then
    raise exception 'Ungültige Bildbearbeitung.' using errcode = '22023';
  end if;
  if p_original_image_id is not null and (p_look is null or p_original_image_id !~ '^[1-9][0-9]{0,18}$' or not exists (
    select from public.marketplace_listing_images i
    where i.id = p_original_image_id::bigint and i.workspace_id = p_workspace_id and i.draft_id = v_source.draft_id
      and i.edit_entry_id = p_entry_id and i.created_by = v_actor and i.state = 'pending' and i.edit_crop is not null
  )) then
    raise exception 'Der Ausschnitt gehört nicht zu dieser Bearbeitung.' using errcode = '42501';
  end if;
  insert into public.marketplace_listing_images(
    workspace_id, draft_id, edit_entry_id, storage_path, file_name, mime_type, byte_size, created_by, edit_crop,
    edit_look, edit_original_id
  ) values (
    p_workspace_id, v_source.draft_id, p_entry_id,
    p_workspace_id::text || '/' || v_source.draft_id::text || '/' || gen_random_uuid()::text || '.jpg',
    p_file_name, p_mime_type, p_byte_size, v_actor, p_crop, p_look, p_original_image_id::bigint
  ) returning * into v_image;
  return jsonb_build_object('id', v_image.id::text, 'storagePath', v_image.storage_path);
end;
$$;
revoke all on function public.marketplace_reserve_listing_edit_image(uuid, uuid, uuid, text, text, bigint, jsonb, jsonb, text)
  from public, anon;
grant execute on function public.marketplace_reserve_listing_edit_image(uuid, uuid, uuid, text, text, bigint, jsonb, jsonb, text)
  to authenticated;

create or replace function public.marketplace_listing_edit_photos(
  p_workspace_id uuid, p_connection_id uuid, p_entry_id uuid,
  p_external_id text, p_account_id text, p_user_id uuid,
  p_base text[], p_desired text[], p_replacements jsonb, p_live_urls text[] default null
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_source public.marketplace_listing_photo_sources;
  v_images jsonb;
  v_new jsonb := '[]'::jsonb;
  v_asset public.marketplace_listing_images;
  v_pair record;
  v_urls text[];
  v_known text[];
  v_body jsonb;
  v_files jsonb;
begin
  v_source := public.marketplace_lock_listing_edit_source(p_workspace_id, p_connection_id, p_entry_id, p_user_id);
  if p_external_id is distinct from v_source.external_id or p_account_id is distinct from v_source.external_account_id then
    raise exception 'Die Artikelzuordnung stimmt nicht mehr.' using errcode = '42501';
  end if;
  v_images := coalesce(v_source.current_images, v_source.images);
  if p_base is distinct from array(select value->>'id' from jsonb_array_elements(v_images)) then
    raise exception 'Die Fotoreihenfolge hat sich geändert.' using errcode = '40001';
  end if;
  if exists (select from unnest(p_base) id where id is null or id !~ '^[1-9][0-9]{0,18}$')
    or cardinality(p_base) <> (select count(distinct id) from unnest(p_base) id)
    or p_desired is null or cardinality(p_desired) not between 1 and 20 or array_ndims(p_desired) <> 1
    or cardinality(p_desired) <> (select count(distinct id) from unnest(p_desired) id)
    or exists (select from unnest(p_desired) id where id is null or id !~ '^[1-9][0-9]{0,18}$')
    or jsonb_typeof(p_replacements) is distinct from 'object' then
    raise exception 'Ungültige Bildauswahl.' using errcode = '22023';
  end if;
  if exists (select from jsonb_each(p_replacements) r
    where not (r.key = any(p_desired)) or not (r.key = any(p_base)) or jsonb_typeof(r.value) <> 'string'
      or p_replacements->>r.key !~ '^[1-9][0-9]{0,18}$') then
    raise exception 'Ungültige Bildersetzung.' using errcode = '22023';
  end if;
  v_files := public.marketplace_listing_edit_files(p_base, p_desired, p_replacements);
  if exists (select from jsonb_each_text(v_files) group by value having count(*) > 1) then
    raise exception 'Ungültige Bildersetzung.' using errcode = '22023';
  end if;

  -- Aufnahmen müssen weiterhin genau zu den unveränderlichen Dateien und dem Arbeitsbereich gehören.
  if exists (
    select from jsonb_array_elements(v_images) a
    where not exists (
      select from public.marketplace_listing_images i
      join storage.objects o on o.bucket_id = 'marketplace-listing-media' and o.name = i.storage_path
      where i.id = (a->>'id')::bigint and i.draft_id = v_source.draft_id and i.workspace_id = p_workspace_id
        and i.state = 'ready' and i.storage_path = a->>'storagePath'
        and i.byte_size::text = a->>'byteSize' and i.mime_type = a->>'mimeType'
        and o.metadata->>'size' = i.byte_size::text and o.metadata->>'mimetype' = i.mime_type
    )
  ) then
    raise exception 'Gesichertes Foto nicht verfügbar.' using errcode = '42501';
  end if;
  for v_pair in select * from jsonb_each_text(v_files) order by array_position(p_desired, key) loop
    select i.* into v_asset
    from public.marketplace_listing_images i
    join storage.objects o on o.bucket_id = 'marketplace-listing-media' and o.name = i.storage_path
    where i.id = v_pair.value::bigint and i.draft_id = v_source.draft_id and i.workspace_id = p_workspace_id
      and i.edit_entry_id = p_entry_id and i.created_by = p_user_id and i.state = 'pending'
      and i.mime_type = 'image/jpeg' and i.byte_size <= 15728640
      and o.metadata->>'size' = i.byte_size::text and o.metadata->>'mimetype' = i.mime_type
      and (o.owner_id is null or o.owner_id = p_user_id::text)
    for update of i for share of o;
    if not found then
      raise exception 'Upload fehlt oder gehört nicht zu dieser Bearbeitung.' using errcode = '42501';
    end if;
    -- Ein zusätzliches Foto braucht ein Original ohne Optik für spätere Bearbeitungen und Relists.
    if v_pair.key = v_pair.value and v_asset.edit_crop is null and v_asset.edit_original_id is null then
      raise exception 'Das Original des zusätzlichen Fotos fehlt.' using errcode = '22023';
    end if;
    -- Der neue Ausschnitt wird zum Original und muss deshalb ebenso vollständig vorliegen.
    if v_asset.edit_original_id is not null then
      perform 1 from public.marketplace_listing_images i
      join storage.objects o on o.bucket_id = 'marketplace-listing-media' and o.name = i.storage_path
      where i.id = v_asset.edit_original_id and i.draft_id = v_source.draft_id and i.workspace_id = p_workspace_id
        and i.edit_entry_id = p_entry_id and i.created_by = p_user_id and i.state = 'pending' and i.edit_crop is not null
        and o.metadata->>'size' = i.byte_size::text and o.metadata->>'mimetype' = i.mime_type
      for update of i for share of o;
      if not found then
        raise exception 'Upload fehlt oder gehört nicht zu dieser Bearbeitung.' using errcode = '42501';
      end if;
    end if;
    v_new := v_new || jsonb_build_array(jsonb_build_object(
      'id', v_asset.id::text, 'storagePath', v_asset.storage_path, 'fileName', v_asset.file_name,
      'mimeType', v_asset.mime_type, 'byteSize', v_asset.byte_size
    ));
  end loop;

  -- Ein späterer Abgleich darf den neuen Online-Stand nicht nachträglich zur alten Basis erklären.
  v_known := v_source.current_provider_urls;
  if p_live_urls is not null then
    v_urls := public.marketplace_listing_photo_urls(p_live_urls);
    if v_urls is null or cardinality(v_urls) <> cardinality(p_base) then
      raise exception 'Unvollständige Vinted-Fotoliste.' using errcode = '22023';
    end if;
    if v_known is null then
      select body into v_body from public.marketplace_account_entries where id = p_entry_id;
      if jsonb_typeof(v_body->'imageUrls') = 'array' then
        v_known := array(select jsonb_array_elements_text(v_body->'imageUrls'));
      end if;
      if coalesce(cardinality(v_known), 0) = 0 and nullif(v_body->>'imageUrl', '') is not null then
        v_known := array[v_body->>'imageUrl'];
      end if;
    end if;
    if cardinality(v_known) > 0 then
      v_known := public.marketplace_listing_photo_urls(v_known);
      if v_known is null or exists (
        select from generate_subscripts(v_known, 1) j
        where public.marketplace_listing_photo_key(v_known[j])
          is distinct from public.marketplace_listing_photo_key(v_urls[j])
      ) then
        raise exception 'Der Vinted-Fotostand hat sich geändert.' using errcode = '40001';
      end if;
    end if;
    if v_source.current_provider_urls is null then
      update public.marketplace_listing_photo_sources set current_provider_urls = v_urls where id = v_source.id;
      v_known := v_urls;
    end if;
  end if;
  return jsonb_build_object('images', v_images, 'replacements', v_new, 'providerUrls', coalesce(v_known, '{}'::text[]));
end;
$$;
revoke all on function public.marketplace_listing_edit_photos(uuid, uuid, uuid, text, text, uuid, text[], text[], jsonb, text[])
  from public, anon, authenticated;
grant execute on function public.marketplace_listing_edit_photos(uuid, uuid, uuid, text, text, uuid, text[], text[], jsonb, text[])
  to service_role;

create or replace function public.marketplace_account_action_prepare_photos(
  p_action_id uuid, p_claim_token uuid, p_worker_id uuid, p_worker_epoch bigint,
  p_runner_id uuid, p_photo_urls jsonb
) returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare
  v_action public.marketplace_account_actions;
  v_photos jsonb;
  v_replacements jsonb;
  v_files jsonb;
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
  -- Zusätzliche Fotos allein brauchen keine Ersetzungen.
  v_photos := '{"replacements":{}}'::jsonb || (v_action.payload#>'{intent,photos}');
  if jsonb_typeof(v_photos->'base') is distinct from 'array'
    or jsonb_typeof(v_photos->'desired') is distinct from 'array'
    or jsonb_typeof(v_photos->'replacements') is distinct from 'object'
    or jsonb_typeof(p_photo_urls) is distinct from 'array'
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
  select coalesce(jsonb_object_agg(substr(key, 4), substr(value, 4)), '{}'::jsonb) into v_replacements
    from jsonb_each_text(v_photos->'replacements');
  v_files := public.marketplace_listing_edit_files(v_base, v_desired, v_replacements);
  if v_files = '{}'::jsonb then return false; end if;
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
    if v_key is null or v_key = any(v_keys) or (case when v_files ? v_desired[v_index]
      then v_key = any(v_before)
      else v_key is distinct from v_before[array_position(v_base, v_desired[v_index])]
    end) then return false; end if;
    v_keys := array_append(v_keys, v_key);
    v_urls := array_append(v_urls, v_url);
  end loop;
  update public.marketplace_account_actions set prepared_photo_urls = v_urls where id = v_action.id;
  return found;
end;
$$;
revoke all on function public.marketplace_account_action_prepare_photos(uuid, uuid, uuid, bigint, uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.marketplace_account_action_prepare_photos(uuid, uuid, uuid, bigint, uuid, jsonb)
  to service_role;

create or replace function public.marketplace_apply_listing_crops(
  p_source public.marketplace_listing_photo_sources, p_entry_id uuid, p_files jsonb
) returns void language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_images jsonb := p_source.images;
  v_options jsonb := public.marketplace_listing_source_options(p_source);
  v_revision bigint := p_source.saved_draft_revision;
  v_draft public.marketplace_listing_drafts;
  v_crop record;
  v_origin text;
  v_index integer;
begin
  if v_revision is null then
    select j.draft_revision into v_revision from public.marketplace_listing_jobs j
    where j.draft_id = p_source.draft_id and j.workspace_id = p_source.workspace_id
      and j.connection_id = p_source.connection_id and j.external_account_id = p_source.external_account_id
      and j.external_id = p_source.external_id and j.action = 'publish' and j.state = 'confirmed'
      and j.snapshot->'images' = p_source.images
    order by j.created_at, j.id limit 1;
  end if;
  select d.* into v_draft from public.marketplace_listing_drafts d
  where d.id = p_source.draft_id and d.workspace_id = p_source.workspace_id
    and d.connection_id = p_source.connection_id and d.revision = v_revision
    and not exists (select from public.marketplace_listing_jobs j where j.draft_id = d.id
      and j.state in ('queued','paused','claimed','writing','outcome_unknown'))
  for update;
  for v_crop in
    select old.value as previous, i.id, jsonb_build_object(
      'id', i.id::text, 'storagePath', i.storage_path, 'fileName', i.file_name,
      'mimeType', i.mime_type, 'byteSize', i.byte_size
    ) as image
    from jsonb_array_elements(coalesce(p_source.current_images, p_source.images)) old
    join public.marketplace_listing_images output on output.id = (p_files->>(old.value->>'id'))::bigint
    join public.marketplace_listing_images i on i.id = coalesce(output.edit_original_id, output.id)
    where i.workspace_id = p_source.workspace_id and i.draft_id = p_source.draft_id
      and i.edit_entry_id = p_entry_id and i.state = 'ready' and i.edit_crop is not null
  loop
    -- Bei zuvor reversiblen Zuschnitten existieren noch eine JPEG-Fassung und
    -- ihre Basis. Beide werden erst nach der separaten Referenzprüfung freigegeben.
    v_origin := coalesce(v_crop.previous->>'originalImageId', v_crop.previous->>'id');
    update public.marketplace_listing_images i set superseded_at = clock_timestamp()
    where i.workspace_id = p_source.workspace_id and i.draft_id = p_source.draft_id and i.state = 'ready'
      and (i.edit_entry_id is null or i.edit_entry_id = p_entry_id)
      and ((i.id = (v_crop.previous->>'id')::bigint and i.storage_path = v_crop.previous->>'storagePath')
        or (i.id = v_origin::bigint and (i.storage_path = v_crop.previous#>>'{originalImage,storagePath}'
          or p_source.images @> jsonb_build_array(jsonb_build_object('id', v_origin, 'storagePath', i.storage_path)))));
    select pos::integer - 1 into v_index from jsonb_array_elements(v_images) with ordinality a(img, pos)
      where img->>'id' = v_origin;
    if v_index is not null then
      v_images := jsonb_set(v_images, array[v_index::text], v_crop.image);
      v_options := public.marketplace_drop_photo_option_image(v_options, v_origin);
      if v_origin::bigint = any(v_draft.image_ids) then
        v_draft.image_ids := array_replace(v_draft.image_ids, v_origin::bigint, v_crop.id);
        v_draft.photo_options := public.marketplace_drop_photo_option_image(v_draft.photo_options, v_origin);
      end if;
    end if;
    update public.marketplace_listing_images set edit_crop = null,
      edit_entry_id = case when v_crop.id = any(v_draft.image_ids) then null else edit_entry_id end
    where id = v_crop.id;
  end loop;
  -- Zusätzliche Fotos gehören danach auch zu Entwurf und Relist, soweit dort Platz ist.
  for v_crop in
    select i.id, jsonb_build_object(
      'id', i.id::text, 'storagePath', i.storage_path, 'fileName', i.file_name,
      'mimeType', i.mime_type, 'byteSize', i.byte_size
    ) as image
    from jsonb_each_text(p_files) added
    join public.marketplace_listing_images output on output.id = added.value::bigint
    join public.marketplace_listing_images i on i.id = coalesce(output.edit_original_id, output.id)
    where added.key = added.value and i.workspace_id = p_source.workspace_id and i.draft_id = p_source.draft_id
      and i.edit_entry_id = p_entry_id and i.state = 'ready' and i.edit_crop is not null
    order by i.id
  loop
    if jsonb_array_length(v_images) < 20 then v_images := v_images || jsonb_build_array(v_crop.image); end if;
    if cardinality(v_draft.image_ids) < 20 then
      v_draft.image_ids := array_append(v_draft.image_ids, v_crop.id);
    end if;
    update public.marketplace_listing_images set edit_crop = null,
      edit_entry_id = case when v_crop.id = any(v_draft.image_ids) then null else edit_entry_id end
    where id = v_crop.id;
  end loop;
  if v_images is distinct from p_source.images then
    update public.marketplace_listing_drafts
      set image_ids = v_draft.image_ids, photo_options = v_draft.photo_options, revision = revision + 1, updated_at = clock_timestamp()
    where id = v_draft.id and image_ids is distinct from v_draft.image_ids
    returning revision into v_revision;
    update public.marketplace_listing_photo_sources
      -- Bis zum Abschluss gehören die Vinted-Adressen noch zum bisherigen Stand.
      set images = v_images, current_images = coalesce(current_images, p_source.images), saved_photo_options = v_options, saved_draft_revision = v_revision
    where id = p_source.id;
  end if;
end;
$$;
revoke all on function public.marketplace_apply_listing_crops(public.marketplace_listing_photo_sources, uuid, jsonb)
  from public, anon, authenticated, service_role;

create or replace function public.marketplace_apply_listing_look(
  p_source public.marketplace_listing_photo_sources, p_base text[], p_files jsonb
) returns void language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_look jsonb;
  v_options jsonb := coalesce(public.marketplace_listing_source_options(p_source), '{"resize":null,"crops":{}}'::jsonb);
  v_photos jsonb;
begin
  select i.edit_look into v_look
  from jsonb_each_text(p_files) r
  join public.marketplace_listing_images i on i.id = r.value::bigint
  where i.edit_look is not null
  order by i.id desc limit 1;
  if v_look is null then return; end if;
  select coalesce(jsonb_object_agg(entry.id, entry.value), '{}'::jsonb) into v_photos
  from (
    -- Aus der Anzeige entfernte Originale behalten ihre frühere Einstellung.
    select old.key as id, old.value from jsonb_each(coalesce(v_options->'photoAdjustments', '{}'::jsonb)) old
    where not (old.key = any(p_base))
    union all
    select coalesce(output.edit_original_id::text, new.key), new.value
    from jsonb_each(coalesce(v_look->'photoAdjustments', '{}'::jsonb)) new
    left join public.marketplace_listing_images output on output.id = (p_files->>new.key)::bigint
    union
    -- Die eigene Einstellung eines zusätzlichen Fotos kennt nur dessen Ausgabe.
    select added.edit_original_id::text, added.edit_look->'photoAdjustments'->(added.edit_original_id::text)
    from jsonb_each_text(p_files) f
    join public.marketplace_listing_images added on added.id = f.value::bigint and f.key = f.value
    where added.edit_look->'photoAdjustments' ? (added.edit_original_id::text)
  ) entry
  where p_source.images @> jsonb_build_array(jsonb_build_object('id', entry.id));
  v_options := (v_options - array['filter','border','adjustments','photoAdjustments'])
    || (v_look - 'photoAdjustments')
    || case when v_photos = '{}'::jsonb then '{}'::jsonb else jsonb_build_object('photoAdjustments', v_photos) end;
  update public.marketplace_listing_photo_sources set saved_photo_options = v_options where id = p_source.id;
  -- Die Ausgabedatei liegt jetzt bei Vinted und wird hier nicht mehr gebraucht.
  update public.marketplace_listing_images set superseded_at = clock_timestamp()
  where id in (select value::bigint from jsonb_each_text(p_files)) and edit_look is not null;
end;
$$;
revoke all on function public.marketplace_apply_listing_look(public.marketplace_listing_photo_sources, text[], jsonb)
  from public, anon, authenticated, service_role;

create or replace function public.marketplace_confirm_listing_edit_photos(
  p_workspace_id uuid, p_connection_id uuid, p_entry_id uuid,
  p_external_id text, p_account_id text, p_user_id uuid,
  p_base text[], p_desired text[], p_replacements jsonb, p_photo_urls text[], p_content jsonb
) returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare
  v_edit jsonb;
  v_images jsonb;
  v_before text[];
  v_urls text[] := public.marketplace_listing_photo_urls(p_photo_urls);
  v_files jsonb := public.marketplace_listing_edit_files(p_base, p_desired, p_replacements);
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
    where case when v_files ? d.id
      then public.marketplace_listing_photo_key(v_urls[d.position]) = any(v_before)
      else public.marketplace_listing_photo_key(v_urls[d.position]) is distinct from v_before[array_position(p_base, d.id)]
    end
  ) then return false; end if;
  select jsonb_agg(a.value order by d.position) into v_images
  from unnest(p_desired) with ordinality d(id, position)
  left join public.marketplace_listing_images r on r.id = (v_files->>d.id)::bigint
  left join public.marketplace_listing_images o on o.id = r.edit_original_id
  join jsonb_array_elements((v_edit->'images') || (v_edit->'replacements') || case when o.id is null then '[]'::jsonb
    else jsonb_build_array(jsonb_build_object('id', o.id::text, 'storagePath', o.storage_path, 'fileName', o.file_name,
      'mimeType', o.mime_type, 'byteSize', o.byte_size)) end) a
    -- Eine reine Farbausgabe steht nur bei Vinted; Flipbase zeigt weiterhin das Original.
    on a.value->>'id' = case when r.edit_look is null then coalesce(r.id::text, d.id) else coalesce(o.id::text, d.id) end;
  if jsonb_array_length(v_images) is distinct from cardinality(p_desired) then return false; end if;
  if not public.marketplace_cache_listing_content(
    p_workspace_id, p_connection_id, p_entry_id, p_external_id, p_content, v_urls
  ) then return false; end if;
  update public.marketplace_listing_images set state = 'ready'
  where id in (select value::bigint from jsonb_each_text(v_files)
      union all select i.edit_original_id from jsonb_each_text(v_files) r
      join public.marketplace_listing_images i on i.id = r.value::bigint)
    and workspace_id = p_workspace_id and edit_entry_id = p_entry_id and state = 'pending';
  if v_files <> '{}'::jsonb then
    perform public.marketplace_apply_listing_crops(s, p_entry_id, v_files)
    from public.marketplace_listing_photo_sources s
    where s.workspace_id = p_workspace_id and s.connection_id = p_connection_id
      and s.external_account_id = p_account_id and s.external_id = p_external_id;
    perform public.marketplace_apply_listing_look(s, p_base, v_files)
    from public.marketplace_listing_photo_sources s
    where s.workspace_id = p_workspace_id and s.connection_id = p_connection_id
      and s.external_account_id = p_account_id and s.external_id = p_external_id;
  end if;
  update public.marketplace_listing_photo_sources
  set current_images = v_images, current_provider_urls = v_urls
  where workspace_id = p_workspace_id and connection_id = p_connection_id
    and external_account_id = p_account_id and external_id = p_external_id;
  return true;
end;
$$;
revoke all on function public.marketplace_confirm_listing_edit_photos(uuid, uuid, uuid, text, text, uuid, text[], text[], jsonb, text[], jsonb)
  from public, anon, authenticated;
grant execute on function public.marketplace_confirm_listing_edit_photos(uuid, uuid, uuid, text, text, uuid, text[], text[], jsonb, text[], jsonb)
  to service_role;
