-- Arbeitskopien für Vinted: unvollständige Inhalte, getrennte Konten und sichere Revisionen.
create or replace function public.marketplace_listing_content_valid(p_content jsonb)
returns boolean language plpgsql immutable security invoker set search_path = '' as $$
declare
  v_key text;
  v_value jsonb;
  v_entry jsonb;
begin
  if p_content is null or jsonb_typeof(p_content) <> 'object' or octet_length(p_content::text) > 200000 then return false; end if;
  for v_key, v_value in select key, value from jsonb_each(p_content) loop
    if v_key in ('title', 'description', 'categoryLabel', 'brandLabel', 'sizeLabel', 'conditionLabel') then
      if jsonb_typeof(v_value) <> 'string' or length(v_value #>> '{}') > 20000 or regexp_replace(v_value #>> '{}', E'[\\t\\n\\r]', '', 'g') ~ '[[:cntrl:]]' then return false; end if;
    elsif v_key = 'aiPhoto' then
      if jsonb_typeof(v_value) <> 'boolean' then return false; end if;
    elsif v_key = 'favoriteDiscountPercent' then
      if v_value <> 'null'::jsonb then
        if jsonb_typeof(v_value) <> 'number' then return false; end if;
        if (v_value::text)::numeric not between 1 and 50
          or round((v_value::text)::numeric,2) <> (v_value::text)::numeric then return false; end if;
      end if;
    elsif v_key = 'currency' then
      if v_value <> '"EUR"'::jsonb then return false; end if;
    elsif v_key in ('priceCents', 'categoryId', 'brandId', 'sizeId', 'conditionId', 'packageSizeId') then
      if v_value <> 'null'::jsonb then
        if jsonb_typeof(v_value) <> 'number' then return false; end if;
        if (v_value::text)::numeric <> trunc((v_value::text)::numeric) or (v_value::text)::numeric > 9007199254740991
          or (v_value::text)::numeric < (case when v_key = 'priceCents' then 0 else 1 end) then return false; end if;
      end if;
    elsif v_key in ('colorIds', 'materialIds', 'colorLabels', 'materialLabels') then
      if jsonb_typeof(v_value) <> 'array' or jsonb_array_length(v_value) > 100 then return false; end if;
      for v_entry in select value from jsonb_array_elements(v_value) loop
        if v_key in ('colorIds', 'materialIds') then
          if jsonb_typeof(v_entry) <> 'number' then return false; end if;
          if (v_entry::text)::numeric <> trunc((v_entry::text)::numeric) or (v_entry::text)::numeric not between 1 and 9007199254740991 then return false; end if;
        elsif jsonb_typeof(v_entry) <> 'string' or length(v_entry #>> '{}') > 20000 or regexp_replace(v_entry #>> '{}', E'[\\t\\n\\r]', '', 'g') ~ '[[:cntrl:]]' then return false;
        end if;
      end loop;
      if v_key in ('colorIds', 'materialIds') and (select count(distinct value) from jsonb_array_elements(v_value)) <> jsonb_array_length(v_value) then return false; end if;
    elsif v_key = 'attributes' then
      if jsonb_typeof(v_value) <> 'object' then return false; end if;
      if (select count(*) from jsonb_each(v_value)) > 100 or exists (
        select 1 from jsonb_each(v_value) where key !~ '^[a-zA-Z][a-zA-Z0-9_]{0,99}$'
          or key in ('constructor', 'prototype', '__proto__') or jsonb_typeof(value) <> 'string' or length(value #>> '{}') > 20000 or regexp_replace(value #>> '{}', E'[\\t\\n\\r]', '', 'g') ~ '[[:cntrl:]]'
      ) then return false; end if;
    else return false;
    end if;
  end loop;
  return true;
end;
$$;
revoke all on function public.marketplace_listing_content_valid(jsonb) from public, anon;
grant execute on function public.marketplace_listing_content_valid(jsonb) to authenticated, service_role;

-- Bearbeitung beschreibt ausschließlich die Vinted-Ausgabe; gespeicherte Quelldateien bleiben unverändert.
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
$$;
revoke all on function public.marketplace_listing_photo_options_valid(jsonb,bigint[]) from public,anon;
grant execute on function public.marketplace_listing_photo_options_valid(jsonb,bigint[]) to authenticated,service_role;

-- Prüft private Bildbearbeitungsdateien beim Speichern sowie bei der Auftragsannahme.
create or replace function public.marketplace_listing_photo_masks_accessible(p_workspace_id uuid,p_options jsonb)
returns boolean language sql stable security definer set search_path='' as $$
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
$$;
revoke all on function public.marketplace_listing_photo_masks_accessible(uuid,jsonb) from public,anon,authenticated,service_role;

create or replace function public.marketplace_drop_photo_option_image(p_options jsonb,p_image_id text)
returns jsonb language plpgsql immutable security invoker set search_path='' as $$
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
$$;
revoke all on function public.marketplace_drop_photo_option_image(jsonb,text) from public,anon,authenticated;
grant execute on function public.marketplace_drop_photo_option_image(jsonb,text) to service_role;

create or replace function public.marketplace_keep_photo_option_images(p_options jsonb,p_image_ids text[])
returns jsonb language plpgsql immutable security invoker set search_path='' as $$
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
$$;
revoke all on function public.marketplace_keep_photo_option_images(jsonb,text[]) from public,anon,authenticated;
grant execute on function public.marketplace_keep_photo_option_images(jsonb,text[]) to service_role;

create table public.marketplace_listing_drafts (
  photo_options jsonb not null default '{"resize":null,"crops":{}}'::jsonb,
  relist_deleted_at timestamptz,
  relist_deleted_account_id text,
  check ((relist_deleted_at is null) = (relist_deleted_account_id is null)),
  relist_external_id text check (relist_external_id ~ '^[1-9][0-9]{0,31}$'),
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  connection_id uuid,
  content jsonb not null default '{}'::jsonb check (public.marketplace_listing_content_valid(content)),
  revision bigint not null default 1 check (revision between 1 and 9007199254740991),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  inventory_item_id uuid,
  image_ids bigint[] not null default '{}'::bigint[] check (cardinality(image_ids) <= 100),
  request_id uuid not null default gen_random_uuid(),
  foreign key (workspace_id, connection_id) references public.marketplace_connections(workspace_id, id) on delete set null (connection_id),
  foreign key (workspace_id, inventory_item_id) references public.inventory_items(workspace_id, id) on delete set null (inventory_item_id),
  unique (workspace_id, id),
  unique (workspace_id, created_by, request_id),
  deleted_at timestamptz
);
comment on table public.marketplace_listing_drafts is 'Unvollständige Vinted-Arbeitskopien; jede Inhalts- und Bildänderung benötigt die aktuelle Revision.';
comment on column public.marketplace_listing_drafts.deleted_at is 'Gelöschte Arbeitskopien bleiben für abgeschlossene Aufträge und Originalfotos erhalten, sind aber nicht mehr lesbar oder bearbeitbar.';
create index marketplace_listing_drafts_workspace on public.marketplace_listing_drafts(workspace_id, created_at desc, id desc) where deleted_at is null;
create index marketplace_listing_drafts_connection on public.marketplace_listing_drafts(connection_id);
create index marketplace_listing_drafts_creator on public.marketplace_listing_drafts(created_by);
create index marketplace_listing_drafts_inventory on public.marketplace_listing_drafts(inventory_item_id);
alter table public.marketplace_listing_drafts enable row level security;
create policy "Eigene Inseratentwürfe lesen" on public.marketplace_listing_drafts
for select to authenticated using (deleted_at is null and public.marketplace_can_manage(workspace_id));
create policy "Entwürfe nur per RPC anlegen" on public.marketplace_listing_drafts for insert to authenticated with check (false);
create policy "Entwürfe nur per RPC ändern" on public.marketplace_listing_drafts for update to authenticated using (false) with check (false);
create policy "Entwürfe nur per RPC löschen" on public.marketplace_listing_drafts for delete to authenticated using (false);
-- Schreibrechte ausschließlich für RPCs: direkte Updates könnten den Revisionsvergleich umgehen.
revoke all on public.marketplace_listing_drafts from public, anon, authenticated;
grant select on public.marketplace_listing_drafts to authenticated;
grant all on public.marketplace_listing_drafts to service_role;
grant usage, select on sequence public.marketplace_listing_drafts_id_seq to service_role;

create or replace function public.marketplace_listing_draft_document(p_draft public.marketplace_listing_drafts)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id',p_draft.id::text,'workspaceId',p_draft.workspace_id,'connectionId',p_draft.connection_id,
    'photoOptions',p_draft.photo_options,'content',p_draft.content,'revision',p_draft.revision,'inventoryItemId',p_draft.inventory_item_id,'relistExternalId',p_draft.relist_external_id,
    'createdAt',p_draft.created_at,'updatedAt',p_draft.updated_at,'images',coalesce((
      select jsonb_agg(jsonb_build_object('id',i.id::text,'storagePath',i.storage_path,'fileName',i.file_name,
        'mimeType',i.mime_type,'byteSize',i.byte_size) order by selected.position)
      from unnest(p_draft.image_ids) with ordinality selected(id,position)
      join public.marketplace_listing_images i on i.id=selected.id::bigint and i.draft_id=p_draft.id and i.state='ready'
    ),'[]'::jsonb));
$$;
revoke all on function public.marketplace_listing_draft_document(public.marketplace_listing_drafts) from public, anon, authenticated;

-- SECURITY DEFINER ist nötig, um direkte Schreibrechte ohne Revisionskontrolle zu sperren.
-- Diese private Prüfung sperrt den Workspace gegen gleichzeitige Archivierung.
create or replace function public.marketplace_lock_listing_workspace(p_workspace_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  perform 1 from public.workspaces where id = p_workspace_id for share;
  if not public.marketplace_can_manage(p_workspace_id) then raise exception 'Kein Zugriff auf dieses Konto.' using errcode = '42501'; end if;
end;
$$;
revoke all on function public.marketplace_lock_listing_workspace(uuid) from public, anon, authenticated, service_role;

-- Nach dem Workspace-Recht auch den aktiven Entwurf sperren und erneut prüfen.
-- So können alte Tabs nach einer gleichzeitigen Löschung weder speichern noch veröffentlichen.
create or replace function public.marketplace_lock_listing_draft(p_id text)
returns public.marketplace_listing_drafts language plpgsql volatile security definer set search_path = '' as $$
declare v_draft public.marketplace_listing_drafts;
begin
  select * into v_draft from public.marketplace_listing_drafts where id=p_id::bigint and deleted_at is null;
  if not found then raise exception 'Kein Zugriff auf diesen Entwurf.' using errcode='42501'; end if;
  perform public.team_lock_listing_workspace(v_draft.workspace_id);
  select * into v_draft from public.marketplace_listing_drafts where id=p_id::bigint and deleted_at is null for update;
  if not found then raise exception 'Kein Zugriff auf diesen Entwurf.' using errcode='42501'; end if;
  return v_draft;
end;
$$;
revoke all on function public.marketplace_lock_listing_draft(text) from public, anon, authenticated, service_role;

create or replace function public.marketplace_create_listing_draft(p_workspace_id uuid, p_connection_id uuid, p_content jsonb, p_inventory_item_id uuid default null, p_request_id uuid default gen_random_uuid())
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_draft public.marketplace_listing_drafts;
begin
  perform public.team_lock_listing_workspace(p_workspace_id);
  if not public.marketplace_listing_content_valid(p_content) then raise exception 'Ungültige Inseratangaben.' using errcode = '22023'; end if;
  if p_request_id is null then raise exception 'Die Anfragekennung fehlt.' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id::text||':'||(select auth.uid())::text||':'||p_request_id::text,460));
  select * into v_draft from public.marketplace_listing_drafts where workspace_id=p_workspace_id and created_by=(select auth.uid()) and request_id=p_request_id;
  if found then
    if v_draft.deleted_at is not null then raise exception 'Kein Zugriff auf diesen Entwurf.' using errcode='42501'; end if;
    return public.marketplace_listing_draft_document(v_draft);
  end if;
  if p_connection_id is not null and not exists (select 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted') then raise exception 'Kein Zugriff auf dieses Konto.' using errcode='42501'; end if;
  if p_inventory_item_id is not null and not exists (select 1 from public.inventory_items where workspace_id=p_workspace_id and id=p_inventory_item_id and archived_at is null) then raise exception 'Kein Zugriff auf diesen Artikel.' using errcode='42501'; end if;
  insert into public.marketplace_listing_drafts(workspace_id, connection_id, content, created_by, inventory_item_id, request_id)
  values(p_workspace_id, p_connection_id, p_content, (select auth.uid()), p_inventory_item_id,p_request_id) returning * into v_draft;
  return public.marketplace_listing_draft_document(v_draft);
end;
$$;

create or replace function public.marketplace_read_listing_draft(p_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_draft public.marketplace_listing_drafts;
begin
  select * into v_draft from public.marketplace_listing_drafts where id=p_id::bigint and deleted_at is null;
  if not found or not public.team_can_sell(v_draft.workspace_id) then raise exception 'Kein Zugriff auf diesen Entwurf.' using errcode='42501'; end if;
  return public.marketplace_listing_draft_document(v_draft);
end;
$$;

create or replace function public.marketplace_list_listing_drafts_scoped(p_workspace_id uuid,p_query text,p_cursor jsonb,p_limit integer,p_connection_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_rows jsonb; v_last jsonb; v_cursor_id bigint; v_cursor_at timestamptz; v_more boolean;
begin
  if not public.team_can_sell(p_workspace_id) then raise exception 'Kein Zugriff auf dieses Konto.' using errcode='42501'; end if;
  if p_connection_id is not null and not exists(select 1 from public.marketplace_connections
    where workspace_id=p_workspace_id and id=p_connection_id) then
    raise exception 'Kein Zugriff auf dieses Marktplatzkonto.' using errcode='42501';
  end if;
  if p_query is null or length(p_query)>160 or p_limit is null or p_limit not between 1 and 100 then raise exception 'Ungültige Entwurfssuche.' using errcode='22023'; end if;
  if p_cursor is not null and p_cursor<>'null'::jsonb then
    if jsonb_typeof(p_cursor)<>'object' or jsonb_typeof(p_cursor->'id') is distinct from 'string'
      or coalesce(p_cursor->>'id','') !~ '^[1-9][0-9]{0,18}$' then raise exception 'Ungültiger Seitenzeiger.' using errcode='22023'; end if;
    v_cursor_id:=(p_cursor->>'id')::bigint;
    if p_cursor ? 'createdAt' then
      if jsonb_typeof(p_cursor->'createdAt') is distinct from 'string'
        or coalesce(p_cursor->>'createdAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' then raise exception 'Ungültiger Seitenzeiger.' using errcode='22023'; end if;
      v_cursor_at:=(p_cursor->>'createdAt')::timestamptz;
    else
      -- Bereits geöffnete ältere Clients senden nur updatedAt. Ihr Datum bestimmt niemals die Sortierung.
      -- Auch gelöschte Arbeitskopien bleiben als eindeutig zugeordnete Cursor-Anker erhalten.
      if jsonb_typeof(p_cursor->'updatedAt') is distinct from 'string'
        or coalesce(p_cursor->>'updatedAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' then raise exception 'Ungültiger Seitenzeiger.' using errcode='22023'; end if;
      perform (p_cursor->>'updatedAt')::timestamptz;
      select created_at into v_cursor_at from public.marketplace_listing_drafts where workspace_id=p_workspace_id and id=v_cursor_id;
      if not found then raise exception 'Ungültiger Seitenzeiger.' using errcode='22023'; end if;
    end if;
  end if;
  -- Der jüngste Veröffentlichungsauftrag zeigt in der Übersicht, ob ein Entwurf gerade veröffentlicht wird.
  select coalesce(jsonb_agg(public.marketplace_listing_draft_document(d)||jsonb_build_object('publication',(
    select public.marketplace_listing_job_document(j) from public.marketplace_listing_jobs j
    where j.draft_id=d.id and j.action='publish' order by j.id desc limit 1)) order by d.created_at desc,d.id desc),'[]'::jsonb) into v_rows from (
    select * from public.marketplace_listing_drafts where workspace_id=p_workspace_id and deleted_at is null and relist_external_id is null
      and (p_connection_id is null or connection_id is null or connection_id=p_connection_id)
      -- Während Vinteds Prüfung bleibt die gesicherte Arbeitskopie sichtbar.
      and not exists (select 1 from public.marketplace_listing_jobs j where j.draft_id=marketplace_listing_drafts.id
        and j.state='confirmed' and j.provider_state is distinct from 'processing')
      and (btrim(p_query)='' or position(lower(btrim(p_query)) in lower(content->>'title'))>0)
      and (v_cursor_id is null or (created_at,id)<(v_cursor_at,v_cursor_id))
    order by created_at desc,id desc limit p_limit+1
  ) d;
  v_more:=jsonb_array_length(v_rows)>p_limit;
  if v_more then
    v_last:=v_rows->(p_limit-1);
    select jsonb_agg(value order by position) into v_rows from jsonb_array_elements(v_rows) with ordinality page(value,position) where position<=p_limit;
  end if;
  return jsonb_build_object('items',v_rows,'nextCursor',case when v_more then jsonb_build_object('id',v_last->>'id','createdAt',v_last->>'createdAt','updatedAt',v_last->>'updatedAt') else null end);
end;
$$;
revoke all on function public.marketplace_list_listing_drafts_scoped(uuid,text,jsonb,integer,uuid) from public,anon;
grant execute on function public.marketplace_list_listing_drafts_scoped(uuid,text,jsonb,integer,uuid) to authenticated,service_role;

create or replace function public.marketplace_list_listing_drafts(p_workspace_id uuid,p_query text default '',p_cursor jsonb default null,p_limit integer default 50)
returns jsonb language sql stable security definer set search_path='' as $$
  select public.marketplace_list_listing_drafts_scoped(p_workspace_id,p_query,p_cursor,p_limit,null);
$$;

create or replace function public.marketplace_save_listing_draft(p_id text, p_expected_revision bigint, p_content jsonb, p_connection_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_draft public.marketplace_listing_drafts;
begin
  v_draft:=public.marketplace_lock_listing_draft(p_id);
  if p_expected_revision is null or v_draft.revision <> p_expected_revision then raise exception 'Der Entwurf wurde auf einem anderen Gerät geändert. Lade den aktuellen Stand.' using errcode='40001'; end if;
  if not public.marketplace_listing_content_valid(p_content) then raise exception 'Ungültige Inseratangaben.' using errcode='22023'; end if;
  if p_connection_id is not null and not exists (select 1 from public.marketplace_connections where workspace_id=v_draft.workspace_id and id=p_connection_id and marketplace='vinted') then raise exception 'Kein Zugriff auf dieses Konto.' using errcode='42501'; end if;
  if v_draft.relist_external_id is not null and p_connection_id is distinct from v_draft.connection_id then raise exception 'Relisten ist nur im ursprünglichen Konto möglich.' using errcode='22023'; end if;
  update public.marketplace_listing_drafts set content=p_content, connection_id=p_connection_id, revision=revision+1, updated_at=now() where id=p_id::bigint returning * into v_draft;
  return public.marketplace_listing_draft_document(v_draft);
end;
$$;

-- Nur die Arbeitskopie ausblenden: Auftragsverlauf, Originalfotos und öffentliche Inserate bleiben erhalten.
-- Die Entwurfsperre serialisiert das Löschen mit Änderungen und der Annahme neuer Aufträge.
create or replace function public.marketplace_delete_listing_draft(p_workspace_id uuid, p_id text, p_expected_revision bigint)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare v_draft public.marketplace_listing_drafts;
begin
  v_draft:=public.marketplace_lock_listing_draft(p_id);
  if p_workspace_id is null or v_draft.workspace_id<>p_workspace_id then raise exception 'Kein Zugriff auf diesen Entwurf.' using errcode='42501'; end if;
  if p_expected_revision is null or v_draft.revision<>p_expected_revision then raise exception 'Der Entwurf wurde inzwischen geändert.' using errcode='40001'; end if;
  if exists(select 1 from public.marketplace_listing_jobs where workspace_id=p_workspace_id and draft_id=v_draft.id
    and state in ('queued','paused','claimed','writing','outcome_unknown')) then
    raise exception 'Dieser Entwurf hat noch eine geplante, laufende oder ungeklärte Veröffentlichung.' using errcode='55000';
  end if;
  update public.marketplace_listing_drafts set deleted_at=now(),revision=revision+1,updated_at=now() where workspace_id=p_workspace_id and id=v_draft.id;
end;
$$;

revoke all on function public.marketplace_create_listing_draft(uuid, uuid, jsonb, uuid, uuid), public.marketplace_read_listing_draft(text), public.marketplace_list_listing_drafts(uuid,text,jsonb,integer), public.marketplace_save_listing_draft(text, bigint, jsonb, uuid) from public, anon;
grant execute on function public.marketplace_create_listing_draft(uuid, uuid, jsonb, uuid, uuid), public.marketplace_read_listing_draft(text), public.marketplace_list_listing_drafts(uuid,text,jsonb,integer), public.marketplace_save_listing_draft(text, bigint, jsonb, uuid) to authenticated;
revoke all on function public.marketplace_delete_listing_draft(uuid, text, bigint) from public, anon;
grant execute on function public.marketplace_delete_listing_draft(uuid, text, bigint) to authenticated;
