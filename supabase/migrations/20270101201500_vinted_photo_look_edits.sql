-- Zweck: Fotos farblich angleichen und die Optik auch bei veröffentlichten Inseraten speichern.
-- Betroffen: marketplace_listing_images (zwei neue Spalten), marketplace_listing_photo_sources
-- (saved_photo_options wird nach bestätigter Bearbeitung fortgeschrieben) und die Fotofunktionen.
-- Bestehende Fotos und Einstellungen bleiben unverändert.

alter table public.marketplace_listing_images
  -- Nur für Vinted gerenderte Ausgabe: gewünschte Optik des Inserats. Die Datei selbst wird kein Original.
  add column edit_look jsonb,
  -- Gleichzeitig neu zugeschnittenes Original ohne Farbänderung, aus dem diese Ausgabe entstand.
  add column edit_original_id bigint references public.marketplace_listing_images(id) on delete cascade;
create index marketplace_listing_images_edit_original on public.marketplace_listing_images(edit_original_id) where edit_original_id is not null;

-- Acht feste Regler und die optionale Tönung zwischen Grün und Magenta.
create or replace function public.marketplace_listing_photo_adjustment_valid(p_adjustment jsonb)
returns boolean language sql immutable security invoker set search_path='' as $$
  select case when jsonb_typeof(p_adjustment) is distinct from 'object' then false
    when p_adjustment-array['exposure','contrast','warmth','tint','saturation','sharpness','denoise','straighten','flipX']<>'{}'::jsonb
      or not (p_adjustment ?& array['exposure','contrast','warmth','saturation','sharpness','denoise','straighten','flipX'])
      or jsonb_typeof(p_adjustment->'flipX')<>'boolean'
      or exists(select 1 from jsonb_each(p_adjustment-'flipX') where jsonb_typeof(value)<>'number') then false
    else not exists(select 1 from jsonb_each_text(p_adjustment-'flipX') entry
      where case entry.key
        when 'straighten' then entry.value::numeric*2<>trunc(entry.value::numeric*2) or entry.value::numeric not between -15 and 15
        when 'sharpness' then entry.value::numeric<>trunc(entry.value::numeric) or entry.value::numeric not between 0 and 100
        when 'denoise' then entry.value::numeric<>trunc(entry.value::numeric) or entry.value::numeric not between 0 and 100
        else entry.value::numeric<>trunc(entry.value::numeric) or entry.value::numeric not between -50 and 50 end) end;
$$;
revoke all on function public.marketplace_listing_photo_adjustment_valid(jsonb) from public,anon;
grant execute on function public.marketplace_listing_photo_adjustment_valid(jsonb) to authenticated,service_role;

create or replace function public.marketplace_listing_photo_options_valid(p_options jsonb,p_image_ids bigint[])
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare v_key text; v_crop jsonb; v_adj jsonb; v_calm jsonb; v_replacement jsonb;
begin
  if p_image_ids is null or p_options is null or octet_length(p_options::text)>20000 or jsonb_typeof(p_options)<>'object' or p_options-array['resize','crops','filter','border','adjustments','photoAdjustments','backgroundCalm','backgroundReplacements']<>'{}'::jsonb
    or not (p_options ?& array['resize','crops']) or (p_options->'resize'<>'null'::jsonb and p_options->'resize' not in ('1200'::jsonb,'1600'::jsonb,'2400'::jsonb))
    or (p_options ? 'filter' and p_options->'filter' not in ('"none"'::jsonb,'"lighter"'::jsonb,'"darker"'::jsonb,'"soft"'::jsonb,'"natural"'::jsonb,'"contrast"'::jsonb))
    or (p_options ? 'border' and p_options->'border' not in ('"none"'::jsonb,'"small"'::jsonb,'"medium"'::jsonb,'"large"'::jsonb))
    or jsonb_typeof(p_options->'crops')<>'object' then return false; end if;
  for v_key,v_crop in select key,value from jsonb_each(p_options->'crops') loop
    if v_key !~ '^[1-9][0-9]{0,18}$' or not (v_key::bigint=any(p_image_ids)) or jsonb_typeof(v_crop)<>'object'
      or (select count(*) from jsonb_object_keys(v_crop))<>5 or not (v_crop ?& array['x','y','width','height','rotation'])
      or exists(select 1 from jsonb_each(v_crop) where jsonb_typeof(value)<>'number') then return false; end if;
    if v_crop->'rotation' not in ('0'::jsonb,'90'::jsonb,'180'::jsonb,'270'::jsonb) or (v_crop->>'x')::numeric<0 or (v_crop->>'y')::numeric<0
      or (v_crop->>'width')::numeric<=0 or (v_crop->>'height')::numeric<=0 or (v_crop->>'x')::numeric+(v_crop->>'width')::numeric>1.000000001
      or (v_crop->>'y')::numeric+(v_crop->>'height')::numeric>1.000000001 then return false; end if;
  end loop;
  if p_options ? 'adjustments' and not public.marketplace_listing_photo_adjustment_valid(p_options->'adjustments') then return false; end if;
  if p_options ? 'photoAdjustments' then
    if jsonb_typeof(p_options->'photoAdjustments')<>'object' then return false; end if;
    for v_key,v_adj in select key,value from jsonb_each(p_options->'photoAdjustments') loop
      if v_key !~ '^[1-9][0-9]{0,18}$' or not (v_key::bigint=any(p_image_ids))
        or not public.marketplace_listing_photo_adjustment_valid(v_adj) then return false; end if;
    end loop;
  end if;
  if p_options ? 'backgroundCalm' then
    if jsonb_typeof(p_options->'backgroundCalm')<>'object' then return false; end if;
    for v_key,v_calm in select key,value from jsonb_each(p_options->'backgroundCalm') loop
      if v_key !~ '^[1-9][0-9]{0,18}$' or not (v_key::bigint=any(p_image_ids))
        or jsonb_typeof(v_calm)<>'object' or (select count(*) from jsonb_object_keys(v_calm))<>2
        or not (v_calm ?& array['maskId','strength'])
        or jsonb_typeof(v_calm->'maskId')<>'string'
        or (v_calm->>'maskId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        or jsonb_typeof(v_calm->'strength')<>'number'
        or (v_calm->>'strength')::numeric<>trunc((v_calm->>'strength')::numeric)
        or (v_calm->>'strength')::numeric not between 1 and 100 then return false; end if;
    end loop;
  end if;
  if p_options ? 'backgroundReplacements' then
    if jsonb_typeof(p_options->'backgroundReplacements')<>'object' then return false; end if;
    for v_key,v_replacement in select key,value from jsonb_each(p_options->'backgroundReplacements') loop
      if not (v_key=any(p_image_ids::text[])) or jsonb_typeof(v_replacement)<>'string'
        or (v_replacement #>> '{}') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        return false;
      end if;
    end loop;
  end if;
  return true;
end;
$$;
revoke all on function public.marketplace_listing_photo_options_valid(jsonb,bigint[]) from public,anon;
grant execute on function public.marketplace_listing_photo_options_valid(jsonb,bigint[]) to authenticated,service_role;

-- Ersetzt durch dieselbe Funktion mit zwei optionalen Angaben. Ohne das Entfernen wären Aufrufe
-- der bisherigen Anwendung zwischen beiden Fassungen mehrdeutig. Es gehen keine Daten verloren.
drop function public.marketplace_reserve_listing_edit_image(uuid, uuid, uuid, text, text, bigint, jsonb);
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
  -- Die Optik gilt für die ganze Fotoreihe und darf nur deren aktuelle Bilder nennen.
  if p_look is not null and (p_crop is not null or p_look - array['resize','filter','border','adjustments','photoAdjustments'] <> '{}'::jsonb
    or not public.marketplace_listing_photo_options_valid(p_look || '{"crops":{}}'::jsonb,
      array(select (img->>'id')::bigint from jsonb_array_elements(coalesce(v_source.current_images, v_source.images)) img))) then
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
    or not (p_desired <@ p_base) or jsonb_typeof(p_replacements) is distinct from 'object' then
    raise exception 'Ungültige Bildauswahl.' using errcode = '22023';
  end if;
  if exists (select from jsonb_each(p_replacements) r
    where not (r.key = any(p_desired)) or jsonb_typeof(r.value) <> 'string'
      or p_replacements->>r.key !~ '^[1-9][0-9]{0,18}$')
    or exists (select from jsonb_each_text(p_replacements) group by value having count(*) > 1) then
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
  for v_pair in select * from jsonb_each_text(p_replacements) order by array_position(p_desired, key) loop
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

create or replace function public.marketplace_apply_listing_crops(
  p_source public.marketplace_listing_photo_sources, p_entry_id uuid, p_replacements jsonb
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
    join public.marketplace_listing_images output on output.id = (p_replacements->>(old.value->>'id'))::bigint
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
  if v_images is distinct from p_source.images then
    update public.marketplace_listing_drafts
      set image_ids = v_draft.image_ids, photo_options = v_draft.photo_options, revision = revision + 1, updated_at = clock_timestamp()
    where id = v_draft.id and image_ids is distinct from v_draft.image_ids
    returning revision into v_revision;
    update public.marketplace_listing_photo_sources
      set images = v_images, saved_photo_options = v_options, saved_draft_revision = v_revision
    where id = p_source.id;
  end if;
end;
$$;
revoke all on function public.marketplace_apply_listing_crops(public.marketplace_listing_photo_sources, uuid, jsonb)
  from public, anon, authenticated, service_role;

-- Nach bestätigter Veröffentlichung nur die Einstellungen merken. Ein späterer Relist
-- und die nächste Bearbeitung beginnen damit wieder beim unveränderten Original.
create or replace function public.marketplace_apply_listing_look(
  p_source public.marketplace_listing_photo_sources, p_base text[], p_replacements jsonb
) returns void language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_look jsonb;
  v_options jsonb := coalesce(public.marketplace_listing_source_options(p_source), '{"resize":null,"crops":{}}'::jsonb);
  v_photos jsonb;
begin
  select i.edit_look into v_look
  from jsonb_each_text(p_replacements) r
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
    left join public.marketplace_listing_images output on output.id = (p_replacements->>new.key)::bigint
  ) entry
  where p_source.images @> jsonb_build_array(jsonb_build_object('id', entry.id));
  v_options := (v_options - array['filter','border','adjustments','photoAdjustments'])
    || (v_look - 'photoAdjustments')
    || case when v_photos = '{}'::jsonb then '{}'::jsonb else jsonb_build_object('photoAdjustments', v_photos) end;
  update public.marketplace_listing_photo_sources set saved_photo_options = v_options where id = p_source.id;
  -- Die Ausgabedatei liegt jetzt bei Vinted und wird hier nicht mehr gebraucht.
  update public.marketplace_listing_images set superseded_at = clock_timestamp()
  where id in (select value::bigint from jsonb_each_text(p_replacements)) and edit_look is not null;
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
  select jsonb_agg(a.value order by d.position) into v_images
  from unnest(p_desired) with ordinality d(id, position)
  left join public.marketplace_listing_images r on r.id = (p_replacements->>d.id)::bigint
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
  where id in (select value::bigint from jsonb_each_text(p_replacements)
      union all select i.edit_original_id from jsonb_each_text(p_replacements) r
      join public.marketplace_listing_images i on i.id = r.value::bigint)
    and workspace_id = p_workspace_id and edit_entry_id = p_entry_id and state = 'pending';
  if p_replacements <> '{}'::jsonb then
    perform public.marketplace_apply_listing_crops(s, p_entry_id, p_replacements)
    from public.marketplace_listing_photo_sources s
    where s.workspace_id = p_workspace_id and s.connection_id = p_connection_id
      and s.external_account_id = p_account_id and s.external_id = p_external_id;
    perform public.marketplace_apply_listing_look(s, p_base, p_replacements)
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
