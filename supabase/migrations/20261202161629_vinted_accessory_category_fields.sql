-- Zweck: Zustand, Material und Zielgruppe der Vinted-Modeaccessoires wiederherstellen und
-- künftig vor unvollständigen Katalogabgleichen schützen.
-- Ursache: Der Abgleich vom 14.11.2026 fragte Vinted nur mit der Kategorie ab. Bei 20 Endkategorien
-- unter „Modeaccessoires“ liefert Vinted Zielgruppe, Zustand und Material erst nach gewählter
-- Zielgruppe; die gespeicherten Felder wurden dadurch auf Marke, Farbe und Paketgröße gekürzt.
-- Ohne Zustand ließ sich dort kein Inserat veröffentlichen.
-- Betroffen: vinted_listing_category_fields (Kategorien 5541, 5542, 5546, 5547, 5548, 5549, 5552, 5553, 5554, 5555, 5556, 5557, 5559, 5560, 5561, 5562, 5563, 5564, 5565, 5567) und
-- marketplace_save_vinted_listing_category_fields (behält vollständige Felder bei einer Antwort
-- ohne Zustand). Nicht destruktiv: Es werden nur fehlende Felder ergänzt und Positionen geordnet.

-- Reihenfolge wie in der Erstbefüllung (Muster 64): Zielgruppe, Marke, Zustand, Farbe, Material, Paketgröße.
update public.vinted_listing_category_fields f
set position = case f.field_code when 'brand' then 1 when 'color' then 3 when 'package' then 5 end
where f.category_id in (5541, 5542, 5546, 5547, 5548, 5549, 5552, 5553, 5554, 5555, 5556, 5557, 5559, 5560, 5561, 5562, 5563, 5564, 5565, 5567)
  and f.field_code in ('brand', 'color', 'package')
  and not exists (
    select 1 from public.vinted_listing_category_fields c
    where c.category_id = f.category_id and c.field_code = 'condition'
  );

-- Werte wie am 06.11.2026 im Verkaufsformular von vinted.de gelesen.
insert into public.vinted_listing_category_fields(category_id, field_code, position, required,
  selection_type, selection_limit, display_type, title, option_ids)
select c.id, r.field_code, r.position, r.required, r.selection_type, r.selection_limit,
  r.display_type, r.title, r.option_ids
from public.vinted_listing_categories c
cross join (values
  ('accessory_department', 0, true, 'single', 1, 'list', null::text, array[576,575,573,572]::integer[]),
  ('condition', 2, true, 'single', 1, 'list', 'Zustand', array[6,1,2,3,4]::integer[]),
  ('material', 4, false, 'multi', 3, 'list', 'Material (empfohlen)', array[149,122,440,44,441,444,299,445,303,53,448,451,120,452,453,301,467,454,123,443,446,447,305,302,43,146,121,456,457,152,178,52,226,458,442,300,45,459,460,466,311,449,49,461,470,455,468,462,463,465,464,177,48,298,46]::integer[])
) as r(field_code, position, required, selection_type, selection_limit, display_type, title, option_ids)
where c.id in (5541, 5542, 5546, 5547, 5548, 5549, 5552, 5553, 5554, 5555, 5556, 5557, 5559, 5560, 5561, 5562, 5563, 5564, 5565, 5567)
  and c.is_leaf
  and not exists (
    select 1 from public.vinted_listing_category_fields f
    where f.category_id = c.id and f.field_code = 'condition'
  )
on conflict (category_id, field_code) do nothing;

create or replace function public.marketplace_save_vinted_listing_category_fields(
  p_category_id integer, p_observed_at timestamptz, p_fields jsonb
) returns boolean language plpgsql security invoker set search_path = '' as $$
declare v_field jsonb; v_group jsonb; v_option jsonb; v_size jsonb;
  v_option_ids integer[]; v_index integer; v_codes text[] := '{}';
begin
  if p_category_id is null or p_observed_at is null or p_observed_at > clock_timestamp() + interval '5 minutes'
    or p_fields is null or jsonb_typeof(p_fields) <> 'array' or jsonb_array_length(p_fields) > 50
  then raise exception 'Invalid Vinted category fields'; end if;
  perform 1 from public.vinted_listing_categories c where c.id = p_category_id and c.is_leaf for update;
  if not found then raise exception 'Unknown Vinted listing category'; end if;
  if exists (select 1 from public.vinted_listing_categories c where c.id = p_category_id
    and c.fields_observed_at > p_observed_at) then return false; end if;
  for v_field in select value from jsonb_array_elements(p_fields) loop
    if jsonb_typeof(v_field) <> 'object' or jsonb_typeof(v_field->'code') <> 'string'
      or (v_field->>'code') !~ '^[a-z][a-z0-9_]{0,39}$' or (v_field->>'code') = any(v_codes)
      or jsonb_typeof(v_field->'position') <> 'number' or (v_field->>'position') !~ '^[0-9]{1,4}$'
      or jsonb_typeof(coalesce(v_field->'required', 'null')) not in ('null', 'boolean')
      or coalesce(v_field->>'selectionType', 'single') not in ('single', 'multi')
      or jsonb_typeof(coalesce(v_field->'limit', 'null')) not in ('null', 'number')
      or (v_field->'limit' is not null and jsonb_typeof(v_field->'limit') = 'number'
        and (v_field->>'limit') !~ '^[1-9][0-9]?$')
      or ((v_field->>'code') = 'size') <> (v_field->'sizeGroups' is not null)
      or (v_field->'sizeGroups' is not null and (jsonb_typeof(v_field->'sizeGroups') <> 'array'
        or jsonb_array_length(v_field->'sizeGroups') not between 1 and 30))
      or (v_field->'options' is not null and (jsonb_typeof(v_field->'options') <> 'array'
        or jsonb_array_length(v_field->'options') > 1000 or (v_field->>'code') = 'size'))
      or (v_field->'recommendedId' is not null and jsonb_typeof(v_field->'recommendedId') <> 'null'
        and (jsonb_typeof(v_field->'recommendedId') <> 'number'
          or (v_field->>'recommendedId') !~ '^[1-9][0-9]{0,8}$'
          or not exists (select 1 from jsonb_array_elements(coalesce(v_field->'options', '[]')) o
            where o->>'id' = v_field->>'recommendedId')))
    then raise exception 'Invalid Vinted category fields'; end if;
    v_codes := v_codes || (v_field->>'code');
    for v_group in select value from jsonb_array_elements(coalesce(v_field->'sizeGroups', '[]')) loop
      if jsonb_typeof(v_group->'id') <> 'number' or (v_group->>'id') !~ '^[1-9][0-9]{0,8}$'
        or jsonb_typeof(v_group->'title') <> 'string' or char_length(btrim(v_group->>'title')) not between 1 and 200
        or jsonb_typeof(v_group->'sizes') <> 'array' or jsonb_array_length(v_group->'sizes') not between 1 and 500
      then raise exception 'Invalid Vinted category fields'; end if;
      for v_size in select value from jsonb_array_elements(v_group->'sizes') loop
        if jsonb_typeof(v_size->'id') <> 'number' or (v_size->>'id') !~ '^[1-9][0-9]{0,8}$'
          or jsonb_typeof(v_size->'title') <> 'string' or char_length(btrim(v_size->>'title')) not between 1 and 200
        then raise exception 'Invalid Vinted category fields'; end if;
      end loop;
    end loop;
    for v_option in select value from jsonb_array_elements(coalesce(v_field->'options', '[]')) loop
      if jsonb_typeof(v_option->'id') <> 'number' or (v_option->>'id') !~ '^[1-9][0-9]{0,8}$'
        or jsonb_typeof(v_option->'title') <> 'string' or char_length(btrim(v_option->>'title')) not between 1 and 200
      then raise exception 'Invalid Vinted category fields'; end if;
    end loop;
  end loop;

  -- Eine Antwort ohne Zustand ist unvollständig: Bei Modeaccessoires liefert Vinted Zielgruppe,
  -- Zustand und Material erst nach gewählter Zielgruppe. Vollständige Felder bleiben dann erhalten.
  if not ('condition' = any(v_codes)) and exists (select 1 from public.vinted_listing_category_fields f
    where f.category_id = p_category_id and f.field_code = 'condition')
  then
    update public.vinted_listing_categories set fields_observed_at = p_observed_at where id = p_category_id;
    return false;
  end if;

  delete from public.vinted_listing_category_fields f where f.category_id = p_category_id;
  delete from public.vinted_listing_category_size_groups g where g.category_id = p_category_id;
  for v_field in select value from jsonb_array_elements(p_fields) loop
    v_option_ids := null;
    v_index := 0;
    for v_group in select value from jsonb_array_elements(coalesce(v_field->'sizeGroups', '[]')) loop
      insert into public.vinted_listing_size_groups(id, title)
      values((v_group->>'id')::integer, btrim(v_group->>'title'))
      on conflict (id) do update set title = excluded.title;
      insert into public.vinted_listing_sizes(id, size_group_id, title, position)
      select (s.value->>'id')::integer, (v_group->>'id')::integer, btrim(s.value->>'title'), (s.ordinality - 1)::integer
      from jsonb_array_elements(v_group->'sizes') with ordinality s
      on conflict (id) do update set size_group_id = excluded.size_group_id, title = excluded.title,
        position = excluded.position;
      insert into public.vinted_listing_category_size_groups(category_id, size_group_id, position)
      values(p_category_id, (v_group->>'id')::integer, v_index);
      v_index := v_index + 1;
    end loop;
    if v_field->'options' is not null then
      insert into public.vinted_listing_options(field_code, id, title, position, hex, color_code)
      select v_field->>'code', (o.value->>'id')::integer, btrim(o.value->>'title'), (o.ordinality - 1)::integer,
        nullif(o.value->>'hex', ''), nullif(o.value->>'code', '')
      from jsonb_array_elements(v_field->'options') with ordinality o
      on conflict (field_code, id) do update set title = excluded.title, position = excluded.position,
        hex = coalesce(excluded.hex, vinted_listing_options.hex),
        color_code = coalesce(excluded.color_code, vinted_listing_options.color_code);
      select coalesce(array_agg((o.value->>'id')::integer order by o.ordinality), '{}')
      into v_option_ids from jsonb_array_elements(v_field->'options') with ordinality o;
    end if;
    insert into public.vinted_listing_category_fields(category_id, field_code, position, required,
      selection_type, selection_limit, display_type, option_ids, title, recommended_option_id)
    values(p_category_id, v_field->>'code', (v_field->>'position')::integer,
      (v_field->>'required')::boolean, v_field->>'selectionType', (v_field->>'limit')::integer,
      nullif(left(v_field->>'display', 40), ''), v_option_ids,
      nullif(left(btrim(coalesce(v_field->>'title', '')), 200), ''),
      (v_field->>'recommendedId')::integer);
  end loop;
  update public.vinted_listing_categories set fields_observed_at = p_observed_at where id = p_category_id;
  return true;
end;
$$;
revoke all on function public.marketplace_save_vinted_listing_category_fields(integer, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.marketplace_save_vinted_listing_category_fields(integer, timestamptz, jsonb) to service_role;
