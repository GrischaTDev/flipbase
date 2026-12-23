-- Bearbeitungen gehören zum bestätigten Inserat, unabhängig von der aktuellen Auswahl im Entwurf.
-- Ausschließlich aus den beiden geschützten Zugriffswegen aufrufen.
create or replace function public.marketplace_lock_listing_edit_source(
  p_workspace_id uuid, p_connection_id uuid, p_entry_id uuid, p_user_id uuid
) returns public.marketplace_listing_photo_sources
language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_source public.marketplace_listing_photo_sources;
begin
  if p_user_id is null or not (
    public.marketplace_account_action_user_authorized(p_workspace_id, p_user_id)
    or public.team_action_allowed(p_workspace_id, p_user_id, 'listing_edit_save')
  ) then
    raise exception 'Kein Bearbeitungsrecht für dieses Inserat.' using errcode = '42501';
  end if;
  select s.* into v_source
  from public.marketplace_connections c
  join public.marketplace_account_entries e on e.workspace_id = c.workspace_id and e.connection_id = c.id
  join public.marketplace_listing_photo_sources s on s.workspace_id = c.workspace_id and s.connection_id = c.id
    and s.external_account_id = c.external_account_id and s.external_id = e.external_id
  where c.workspace_id = p_workspace_id and c.id = p_connection_id and c.marketplace = 'vinted'
    and c.execution_mode = 'cloud' and c.status = 'connected' and not c.account_banned
    and e.id = p_entry_id and e.kind = 'publication'
  for share of c for update of e, s;
  if not found then
    raise exception 'Keine passenden Originalfotos für dieses Inserat.' using errcode = '42501';
  end if;
  return v_source;
end;
$$;
revoke all on function public.marketplace_lock_listing_edit_source(uuid, uuid, uuid, uuid)
  from public, anon, authenticated, service_role;

-- Kein Zugriff auf Entwurfsänderungen nötig. Die bestehende Storage-Regel erlaubt exakt diesen Upload.
create or replace function public.marketplace_reserve_listing_edit_image(
  p_workspace_id uuid, p_connection_id uuid, p_entry_id uuid,
  p_file_name text, p_mime_type text, p_byte_size bigint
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
  insert into public.marketplace_listing_images(
    workspace_id, draft_id, edit_entry_id, storage_path, file_name, mime_type, byte_size, created_by
  ) values (
    p_workspace_id, v_source.draft_id, p_entry_id,
    p_workspace_id::text || '/' || v_source.draft_id::text || '/' || gen_random_uuid()::text || '.jpg',
    p_file_name, p_mime_type, p_byte_size, v_actor
  ) returning * into v_image;
  return jsonb_build_object('id', v_image.id::text, 'storagePath', v_image.storage_path);
end;
$$;
revoke all on function public.marketplace_reserve_listing_edit_image(uuid, uuid, uuid, text, text, bigint)
  from public, anon;
grant execute on function public.marketplace_reserve_listing_edit_image(uuid, uuid, uuid, text, text, bigint)
  to authenticated;

-- Die Galerie und der Editor können dasselbe Foto in verschiedenen Größen und Formaten liefern.
create or replace function public.marketplace_listing_photo_key(p_url text)
returns text language sql immutable strict security invoker set search_path = '' as $$
  select coalesce(
    substring(p_url from '/tc?/([A-Za-z0-9_-]{33})/'),
    regexp_replace(p_url, '^https://images[1-9][0-9]*\.vinted\.net/tc?/([A-Za-z0-9_-]{1,128})/(f[1-9][0-9]{0,4}|[1-9][0-9]{0,4}x[1-9][0-9]{0,4})/', '\1/')
  )
$$;
revoke all on function public.marketplace_listing_photo_key(text) from public, anon, authenticated, service_role;

-- Nur Vinteds Bildserver. Die kurzlebige CDN-Signatur darf nicht in der Sicherung landen.
create or replace function public.marketplace_listing_photo_urls(p_urls text[])
returns text[] language plpgsql immutable security invoker set search_path = '' as $$
declare
  v_url text;
  v_result text[] := '{}';
  v_keys text[] := '{}';
  v_key text;
begin
  if p_urls is null or cardinality(p_urls) not between 1 and 20 or array_ndims(p_urls) <> 1 then
    return null;
  end if;
  foreach v_url in array p_urls loop
    if v_url is null or length(v_url) > 2000
      or v_url !~ '^https://images[0-9]*\.vinted\.net/[A-Za-z0-9_./-]+\.(webp|jpe?g|png)(\?s=[0-9A-Fa-f]{40,128})?$'
      or v_url ~ '/\.{1,2}(/|$)' then
      return null;
    end if;
    v_url := split_part(v_url, '?', 1);
    v_key := public.marketplace_listing_photo_key(v_url);
    if v_key = any(v_keys) then return null; end if;
    v_keys := array_append(v_keys, v_key);
    v_result := array_append(v_result, v_url);
  end loop;
  return v_result;
end;
$$;
revoke all on function public.marketplace_listing_photo_urls(text[]) from public, anon, authenticated, service_role;

-- Autorisierung und aktuelle Fassung vor dem Upload sowie erneut im Bestätigungsvorgang sperren.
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

-- Der Worker bestätigt erst nach erfolgreichem Abgleich bei Vinted. Cache und Fassung gehören in eine Transaktion.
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
  join jsonb_array_elements((v_edit->'images') || (v_edit->'replacements')) a
    on a.value->>'id' = coalesce(p_replacements->>d.id, d.id);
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
$$;
revoke all on function public.marketplace_confirm_listing_edit_photos(uuid, uuid, uuid, text, text, uuid, text[], text[], jsonb, text[], jsonb)
  from public, anon, authenticated;
grant execute on function public.marketplace_confirm_listing_edit_photos(uuid, uuid, uuid, text, text, uuid, text[], text[], jsonb, text[], jsonb)
  to service_role;
