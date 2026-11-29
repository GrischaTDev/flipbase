-- OpenAI-Bildbearbeitung beim Relisten mit privaten Ausgaben und unveränderten Originalen.
-- Die Provider-Constraint wird für OpenAI erweitert. Bestehende Anfragen bleiben erhalten.

alter table "public"."vinted_photo_background_masks" drop constraint "vinted_photo_background_masks_provider_check";

create index vinted_photo_background_masks_edit_time_idx on public.vinted_photo_background_masks using btree (workspace_id, created_at desc) where (provider = 'openai'::text);

alter table "public"."vinted_photo_background_masks" add constraint "vinted_photo_background_masks_provider_check" check ((provider = any (array['fal'::text, 'replicate'::text, 'openai'::text]))) not valid;

alter table "public"."vinted_photo_background_masks" validate constraint "vinted_photo_background_masks_provider_check";

create or replace function public.marketplace_drop_photo_option_image(p_options jsonb, p_image_id text)
 returns jsonb
 language plpgsql
 immutable
 set search_path to ''
as $function$
declare v_res jsonb:=jsonb_set(p_options,'{crops}',(p_options->'crops')-coalesce(p_image_id,''));
begin
  if v_res ? 'photoAdjustments' then
    v_res:=jsonb_set(v_res,'{photoAdjustments}',(v_res->'photoAdjustments')-coalesce(p_image_id,''));
  end if;
  if v_res ? 'backgroundCalm' then
    v_res:=jsonb_set(v_res,'{backgroundCalm}',(v_res->'backgroundCalm')-coalesce(p_image_id,''));
  end if;
  if v_res ? 'backgroundReplacements' then
    v_res:=jsonb_set(v_res,'{backgroundReplacements}',(v_res->'backgroundReplacements')-coalesce(p_image_id,''));
  end if;
  return v_res;
end;
$function$
;

create or replace function public.marketplace_keep_photo_option_images(p_options jsonb, p_image_ids text[])
 returns jsonb
 language plpgsql
 immutable
 set search_path to ''
as $function$
declare v_res jsonb:=jsonb_set(p_options,'{crops}',coalesce((select jsonb_object_agg(key,value) from jsonb_each(p_options->'crops') where key=any(p_image_ids)),'{}'::jsonb));
begin
  if v_res ? 'photoAdjustments' then
    v_res:=jsonb_set(v_res,'{photoAdjustments}',coalesce((select jsonb_object_agg(key,value) from jsonb_each(v_res->'photoAdjustments') where key=any(p_image_ids)),'{}'::jsonb));
  end if;
  if v_res ? 'backgroundCalm' then
    v_res:=jsonb_set(v_res,'{backgroundCalm}',coalesce((select jsonb_object_agg(key,value) from jsonb_each(v_res->'backgroundCalm') where key=any(p_image_ids)),'{}'::jsonb));
  end if;
  if v_res ? 'backgroundReplacements' then
    v_res:=jsonb_set(v_res,'{backgroundReplacements}',coalesce((select jsonb_object_agg(key,value) from jsonb_each(v_res->'backgroundReplacements') where key=any(p_image_ids)),'{}'::jsonb));
  end if;
  return v_res;
end;
$function$
;

create or replace function public.marketplace_listing_photo_masks_accessible(p_workspace_id uuid, p_options jsonb)
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $function$
  select not exists (
    select 1 from jsonb_each(p_options->'backgroundCalm') entry
    where not exists (
      select 1 from public.vinted_photo_background_masks mask
      where mask.id=(entry.value->>'maskId')::uuid
        and mask.workspace_id=p_workspace_id
        and mask.status='completed'
        and mask.provider<>'openai'
    )
  ) and not exists (
    select 1 from jsonb_each_text(p_options->'backgroundReplacements') entry
    where not exists (
      select 1 from storage.objects asset
      where asset.bucket_id='marketplace-listing-backgrounds'
        and asset.name=p_workspace_id::text||'/'||entry.value||'.png'
        and asset.metadata->>'mimetype'='image/png'
    )
  );
$function$
;

create or replace function public.marketplace_listing_photo_options_valid(p_options jsonb, p_image_ids bigint[])
 returns boolean
 language plpgsql
 immutable
 set search_path to ''
as $function$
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
  if p_options ? 'adjustments' then
    v_adj:=p_options->'adjustments';
    if jsonb_typeof(v_adj)<>'object' or (select count(*) from jsonb_object_keys(v_adj))<>8
      or not (v_adj ?& array['exposure','contrast','warmth','saturation','sharpness','denoise','straighten','flipX'])
      or jsonb_typeof(v_adj->'flipX')<>'boolean'
      or exists(select 1 from unnest(array['exposure','contrast','warmth','saturation','sharpness','denoise','straighten']) k where jsonb_typeof(v_adj->k)<>'number')
      or exists(select 1 from unnest(array['exposure','contrast','warmth','saturation']) k where (v_adj->>k)::numeric<>trunc((v_adj->>k)::numeric) or (v_adj->>k)::numeric not between -50 and 50)
      or exists(select 1 from unnest(array['sharpness','denoise']) k where (v_adj->>k)::numeric<>trunc((v_adj->>k)::numeric) or (v_adj->>k)::numeric not between 0 and 100)
      or ((v_adj->>'straighten')::numeric*2)<>trunc((v_adj->>'straighten')::numeric*2)
      or (v_adj->>'straighten')::numeric not between -15 and 15 then return false; end if;
  end if;
  if p_options ? 'photoAdjustments' then
    if jsonb_typeof(p_options->'photoAdjustments')<>'object' then return false; end if;
    for v_key,v_adj in select key,value from jsonb_each(p_options->'photoAdjustments') loop
      if v_key !~ '^[1-9][0-9]{0,18}$' or not (v_key::bigint=any(p_image_ids))
        or jsonb_typeof(v_adj)<>'object' or (select count(*) from jsonb_object_keys(v_adj))<>8
        or not (v_adj ?& array['exposure','contrast','warmth','saturation','sharpness','denoise','straighten','flipX'])
        or jsonb_typeof(v_adj->'flipX')<>'boolean'
        or exists(select 1 from unnest(array['exposure','contrast','warmth','saturation','sharpness','denoise','straighten']) k where jsonb_typeof(v_adj->k)<>'number')
        or exists(select 1 from unnest(array['exposure','contrast','warmth','saturation']) k where (v_adj->>k)::numeric<>trunc((v_adj->>k)::numeric) or (v_adj->>k)::numeric not between -50 and 50)
        or exists(select 1 from unnest(array['sharpness','denoise']) k where (v_adj->>k)::numeric<>trunc((v_adj->>k)::numeric) or (v_adj->>k)::numeric not between 0 and 100)
        or ((v_adj->>'straighten')::numeric*2)<>trunc((v_adj->>'straighten')::numeric*2)
        or (v_adj->>'straighten')::numeric not between -15 and 15 then return false; end if;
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
$function$
;

create or replace function public.reserve_vinted_photo_background_mask(p_user_id uuid, p_workspace_id uuid, p_input_hash text, p_provider text, p_model text)
 returns jsonb
 language plpgsql
 set search_path to ''
as $function$
declare
  v_mask public.vinted_photo_background_masks;
  v_id uuid;
  v_path text;
begin
  if p_user_id is null or p_workspace_id is null
    or not public.user_can_access_workspace(p_workspace_id, p_user_id)
    or not exists (
      select 1 from public.workspace_members m
      join public.workspaces w on w.id = m.workspace_id
      where m.workspace_id = p_workspace_id and m.user_id = p_user_id
        and m.role in ('owner', 'admin') and w.archived_at is null
    ) then
    raise exception 'Kein Zugriff auf diesen Arbeitsbereich.' using errcode = '42501';
  end if;
  if p_input_hash is null or p_input_hash !~ '^[a-f0-9]{64}$'
    or p_provider is null or p_provider not in ('fal', 'replicate', 'openai')
    or p_model is null or length(btrim(p_model)) not between 1 and 120 then
    raise exception 'Ungueltige Maskendaten.' using errcode = '22023';
  end if;
  if p_provider = 'openai' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_workspace_id::text, 460));
  else
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 459));
  end if;
  select * into v_mask from public.vinted_photo_background_masks m
    where m.workspace_id = p_workspace_id and m.input_hash = p_input_hash and m.status = 'completed'
      and ((p_provider <> 'openai' and m.provider <> 'openai')
        or (m.provider = 'openai' and p_provider = 'openai' and m.model = btrim(p_model)))
      and m.storage_path is not null
      and exists (select 1 from storage.objects o where o.bucket_id = 'marketplace-listing-masks' and o.name = m.storage_path)
    order by m.created_at desc limit 1;
  if found then
    return jsonb_build_object('id', v_mask.id, 'storagePath', v_mask.storage_path, 'cached', true);
  end if;
  if p_provider = 'openai' then
    if exists (select 1 from public.vinted_photo_background_masks where workspace_id = p_workspace_id and provider = 'openai' and status = 'pending' and created_at > now() - interval '3 minutes') then
      return jsonb_build_object('error', 'mask_busy');
    end if;
    if (select count(*) from public.vinted_photo_background_masks where workspace_id = p_workspace_id and provider = 'openai' and created_at > now() - interval '1 hour') >= 24
      or (select count(*) from public.vinted_photo_background_masks where workspace_id = p_workspace_id and provider = 'openai' and created_at > now() - interval '1 day') >= 48 then
      return jsonb_build_object('error', 'mask_limit');
    end if;
    update public.vinted_photo_background_masks set status = 'unknown', error_code = 'interrupted', finished_at = now()
      where workspace_id = p_workspace_id and provider = 'openai' and status = 'pending';
  else
    if exists (select 1 from public.vinted_photo_background_masks where user_id = p_user_id and provider <> 'openai' and status = 'pending' and created_at > now() - interval '2 minutes') then
      return jsonb_build_object('error', 'mask_busy');
    end if;
    if (select count(*) from public.vinted_photo_background_masks where user_id = p_user_id and provider <> 'openai' and created_at > now() - interval '1 hour') >= 60
      or (select count(*) from public.vinted_photo_background_masks where user_id = p_user_id and provider <> 'openai' and created_at > now() - interval '1 day') >= 300 then
      return jsonb_build_object('error', 'mask_limit');
    end if;
    update public.vinted_photo_background_masks set status = 'unknown', error_code = 'interrupted', finished_at = now()
      where user_id = p_user_id and provider <> 'openai' and status = 'pending';
  end if;
  v_id := gen_random_uuid();
  v_path := p_workspace_id::text || '/' || v_id::text || '.png';
  insert into public.vinted_photo_background_masks(id, workspace_id, user_id, input_hash, provider, model, storage_path)
    values (v_id, p_workspace_id, p_user_id, p_input_hash, p_provider, btrim(p_model), v_path) returning * into v_mask;
  return jsonb_build_object('id', v_mask.id, 'storagePath', v_mask.storage_path, 'cached', false);
end;
$function$
;

comment on table public.vinted_photo_background_masks is 'Vordergrundmasken und generierte Hintergruende fuer den Vinted-Relist-Editor; Originale bleiben im separaten Bucket unveraendert.';

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('marketplace-listing-backgrounds','marketplace-listing-backgrounds',false,15728640,array['image/png']) on conflict(id) do nothing;

-- Einmaliges Speichern unter einer zufälligen ID. Bereits geplante Ausgaben bleiben unveränderlich.
create policy "Eigene KI-Hintergruende hochladen" on storage.objects for insert to authenticated with check (
  bucket_id='marketplace-listing-backgrounds'
  and public.marketplace_can_manage(
    case when name~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$'
      then split_part(name,'/',1)::uuid end
  )
);
create policy "Eigene KI-Hintergruende lesen" on storage.objects for select to authenticated using (
  bucket_id='marketplace-listing-backgrounds'
  and public.marketplace_can_manage(
    case when name~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$'
      then split_part(name,'/',1)::uuid end
  )
);
