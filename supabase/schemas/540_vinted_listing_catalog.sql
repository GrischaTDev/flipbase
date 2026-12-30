-- Lokaler Vinted-Katalog für Erstellen, Bearbeiten und Relisten.
--
-- Verkaufsbaum, Felder je Kategorie und alle Auswahlwerte stehen hier mit Vinteds
-- Originalkennungen. Die Oberfläche liest ausschließlich diese Tabellen; Vinted wird erst
-- beim Absenden abgeglichen. Der Katalog ist für alle Konten gleich (vinted.de) und hat
-- deshalb keinen Konto- oder Arbeitsbereichsbezug. Geschrieben wird vom Worker und der Markensuche über
-- die Funktionen unten. Quellen und Nachweis: docs/implementation/vinted-local-catalog.md.

create table public.vinted_listing_categories (
  id integer primary key check (id > 0),
  parent_id integer references public.vinted_listing_categories(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  full_title text not null check (char_length(btrim(full_title)) between 1 and 300),
  path text not null check (char_length(path) <= 2000),
  position integer not null check (position >= 0),
  is_leaf boolean not null,
  restricted_to_status_id integer,
  tree_observed_at timestamptz not null,
  fields_observed_at timestamptz,
  check (parent_id is null or parent_id <> id)
);
comment on table public.vinted_listing_categories is 'Vinteds Verkaufsbaum (item_upload/catalogs) mit Originalkennungen; Grundlage der Kategorieauswahl beim Inserieren.';
comment on column public.vinted_listing_categories.path is 'Pfad der Elternkategorien wie bei Vinted, etwa "Herren > Kleidung > Jeans".';
comment on column public.vinted_listing_categories.fields_observed_at is 'Zeitpunkt der zuletzt gespeicherten Felder dieser Kategorie; leer, solange keine gelesen wurden.';
create index vinted_listing_categories_parent on public.vinted_listing_categories(parent_id);

-- Marken aus dem Verkaufsformular und der Suche sind Teillisten. Fehlende Marken bleiben erhalten.
create table public.vinted_listing_brands (
  id integer primary key check (id > 0),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  is_hvf boolean not null,
  observed_at timestamptz not null
);
comment on table public.vinted_listing_brands is 'Vinted-Marken und Kennzeichen für die eingeschränkte nachträgliche Auswahl bei bestehenden Inseraten.';
alter table public.vinted_listing_brands enable row level security;
revoke all on public.vinted_listing_brands from public, anon, authenticated;
grant select on public.vinted_listing_brands to authenticated;
grant all on public.vinted_listing_brands to service_role;
create policy "Signed-in users read Vinted listing brands" on public.vinted_listing_brands
  for select to authenticated using (true);

create or replace function public.marketplace_save_vinted_listing_brands(p_observed_at timestamptz, p_brands jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_observed_at is null or p_observed_at > clock_timestamp() + interval '5 minutes'
    or jsonb_typeof(p_brands) is distinct from 'array' or jsonb_array_length(p_brands) > 10000 then
    raise exception 'Invalid brand snapshot';
  end if;
  insert into public.vinted_listing_brands as target (id, title, is_hvf, observed_at)
  select b.id, btrim(b.name), b."isHvf", p_observed_at
    from jsonb_to_recordset(p_brands) as b(id integer, name text, "isHvf" boolean)
    order by b.id
  on conflict (id) do update set title = excluded.title, is_hvf = excluded.is_hvf,
    observed_at = excluded.observed_at
    where target.observed_at < excluded.observed_at;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.marketplace_save_vinted_listing_brands(timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.marketplace_save_vinted_listing_brands(timestamptz, jsonb) to service_role;

create table public.vinted_listing_size_groups (
  id integer primary key check (id > 0),
  title text not null check (char_length(btrim(title)) between 1 and 200)
);
comment on table public.vinted_listing_size_groups is 'Vinteds Größengruppen wie "S/M/L", "EU" oder "Hosen für Herren"; mehrere Kategorien teilen sich eine Gruppe.';

create table public.vinted_listing_sizes (
  id integer primary key check (id > 0),
  size_group_id integer not null references public.vinted_listing_size_groups(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  position integer not null check (position >= 0)
);
comment on table public.vinted_listing_sizes is 'Größen mit Vinteds Kennung und exakter Bezeichnung, etwa 1640 "W32 | DE 48".';
create index vinted_listing_sizes_group on public.vinted_listing_sizes(size_group_id, position);

-- Kennungen sind nur je Merkmal eindeutig (Farbe 1 ist nicht Zustand 1), daher kein eigenes id-Feld.
create table public.vinted_listing_options (
  field_code text not null check (field_code ~ '^[a-z][a-z0-9_]{0,39}$' and field_code <> 'size'),
  id integer not null check (id > 0),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  position integer not null check (position >= 0),
  hex text check (hex is null or hex ~ '^[0-9A-Fa-f]{6}$'),
  color_code text check (color_code is null or char_length(color_code) between 1 and 40),
  primary key (field_code, id)
);
comment on table public.vinted_listing_options is 'Auswahlwerte außer Größen je Merkmal (Zustand, Farbe, Material, Zielgruppe, Paketgröße) mit Vinteds Kennungen.';

create table public.vinted_listing_category_fields (
  category_id integer not null references public.vinted_listing_categories(id) on delete cascade,
  field_code text not null check (field_code ~ '^[a-z][a-z0-9_]{0,39}$'),
  position integer not null check (position >= 0),
  required boolean,
  selection_type text check (selection_type is null or selection_type in ('single', 'multi')),
  selection_limit integer check (selection_limit is null or selection_limit between 1 and 100),
  display_type text check (display_type is null or char_length(display_type) between 1 and 40),
  title text check (title is null or char_length(btrim(title)) between 1 and 200),
  option_ids integer[] check (option_ids is null or cardinality(option_ids) <= 1000),
  recommended_option_id integer check (recommended_option_id is null
    or (option_ids is not null and recommended_option_id = any(option_ids))),
  primary key (category_id, field_code)
);
comment on table public.vinted_listing_category_fields is 'Felder einer Kategorie in Vinteds Reihenfolge mit Pflicht, Auswahlart und Höchstanzahl.';
comment on column public.vinted_listing_category_fields.title is 'Feldtitel wie bei Vinted, etwa "Rocklänge" oder "Material (empfohlen)"; leer bei Feldern ohne eigene Konfiguration.';
comment on column public.vinted_listing_category_fields.option_ids is 'Erlaubte Werte aus vinted_listing_options in Vinteds Reihenfolge; leer heißt alle Werte des Merkmals (z. B. Farben). Größen stehen in vinted_listing_category_size_groups.';
comment on column public.vinted_listing_category_fields.recommended_option_id is 'Von Vinted für die Kategorie vorgeschlagener Wert aus option_ids, bisher nur bei der Paketgröße (package); leer ohne Vorschlag.';

create table public.vinted_listing_category_size_groups (
  category_id integer not null references public.vinted_listing_categories(id) on delete cascade,
  size_group_id integer not null references public.vinted_listing_size_groups(id) on delete cascade,
  position integer not null check (position >= 0),
  primary key (category_id, size_group_id)
);
comment on table public.vinted_listing_category_size_groups is 'Größengruppen, die Vinted für eine Kategorie anbietet, in Vinteds Reihenfolge.';
create index vinted_listing_category_size_groups_group on public.vinted_listing_category_size_groups(size_group_id);

-- Lesen darf jeder Angemeldete: Der Katalog enthält keine Nutzer- oder Kontodaten.
-- Schreib-Policies gibt es absichtlich nicht; nur der Dienstschlüssel schreibt über die Funktionen.
alter table public.vinted_listing_categories enable row level security;
alter table public.vinted_listing_size_groups enable row level security;
alter table public.vinted_listing_sizes enable row level security;
alter table public.vinted_listing_options enable row level security;
alter table public.vinted_listing_category_fields enable row level security;
alter table public.vinted_listing_category_size_groups enable row level security;

revoke all on public.vinted_listing_categories, public.vinted_listing_size_groups, public.vinted_listing_sizes,
  public.vinted_listing_options, public.vinted_listing_category_fields, public.vinted_listing_category_size_groups
  from public, anon, authenticated;
grant select on public.vinted_listing_categories, public.vinted_listing_size_groups, public.vinted_listing_sizes,
  public.vinted_listing_options, public.vinted_listing_category_fields, public.vinted_listing_category_size_groups
  to authenticated;
grant all on public.vinted_listing_categories, public.vinted_listing_size_groups, public.vinted_listing_sizes,
  public.vinted_listing_options, public.vinted_listing_category_fields, public.vinted_listing_category_size_groups
  to service_role;

create policy "Signed-in users read Vinted listing categories" on public.vinted_listing_categories
  for select to authenticated using (true);
create policy "Signed-in users read Vinted size groups" on public.vinted_listing_size_groups
  for select to authenticated using (true);
create policy "Signed-in users read Vinted sizes" on public.vinted_listing_sizes
  for select to authenticated using (true);
create policy "Signed-in users read Vinted listing options" on public.vinted_listing_options
  for select to authenticated using (true);
create policy "Signed-in users read Vinted category fields" on public.vinted_listing_category_fields
  for select to authenticated using (true);
create policy "Signed-in users read Vinted category size groups" on public.vinted_listing_category_size_groups
  for select to authenticated using (true);

-- Alte Kategorien ohne eindeutiges Ziel bleiben für die Katalogprüfung erhalten.
create table public.vinted_listing_category_redirects (
  old_id integer primary key check (old_id > 0),
  category_path text[] not null,
  was_leaf boolean not null,
  restricted_to_status_id integer,
  target_id integer check (target_id is null or (target_id > 0 and target_id <> old_id)),
  was_unique boolean not null,
  removed_at timestamptz not null
);
alter table public.vinted_listing_category_redirects enable row level security;
revoke all on public.vinted_listing_category_redirects from public, anon, authenticated;
grant select on public.vinted_listing_category_redirects to authenticated;
grant select, insert, update, delete on public.vinted_listing_category_redirects to service_role;
create policy "Plattform-Admins lesen alte Vinted-Kategorien" on public.vinted_listing_category_redirects
  for select to authenticated using ((select public.is_platform_operator()));

-- Ersetzt den Verkaufsbaum vollständig. Kategorien, die Vinted nicht mehr anbietet, entfallen
-- samt ihren Feldern. Ein älterer Lesestand überschreibt keinen neueren.
create or replace function public.marketplace_save_vinted_listing_categories(
  p_observed_at timestamptz, p_categories jsonb
) returns integer language plpgsql security invoker set search_path = '' as $$
declare v_count integer;
begin
  if p_observed_at is null or p_observed_at > clock_timestamp() + interval '5 minutes'
    or p_categories is null or jsonb_typeof(p_categories) <> 'array'
    or jsonb_array_length(p_categories) not between 1 and 10000
  then raise exception 'Invalid Vinted listing categories'; end if;
  if exists (
    select 1 from jsonb_array_elements(p_categories) n
    where jsonb_typeof(n) <> 'object'
      or jsonb_typeof(n->'id') <> 'number' or (n->>'id') !~ '^[1-9][0-9]{0,9}$'
      or (n->'parentId' is not null and jsonb_typeof(n->'parentId') <> 'null'
        and (jsonb_typeof(n->'parentId') <> 'number' or (n->>'parentId') !~ '^[1-9][0-9]{0,9}$'))
      or jsonb_typeof(n->'title') <> 'string' or jsonb_typeof(n->'fullTitle') <> 'string'
      or jsonb_typeof(n->'path') <> 'string' or jsonb_typeof(n->'isLeaf') <> 'boolean'
      or jsonb_typeof(n->'position') <> 'number' or (n->>'position') !~ '^[0-9]{1,9}$'
      or (n->'restrictedToStatusId' is not null and jsonb_typeof(n->'restrictedToStatusId') not in ('null', 'number'))
  ) then raise exception 'Invalid Vinted listing categories'; end if;
  drop table if exists pg_temp.vinted_listing_category_input;
  create temporary table vinted_listing_category_input on commit drop as
  select (n->>'id')::bigint as id, nullif(n->>'parentId', '')::bigint as parent_id,
    btrim(n->>'title') as title, btrim(n->>'fullTitle') as full_title, n->>'path' as path,
    (n->>'position')::integer as position, (n->>'isLeaf')::boolean as is_leaf,
    nullif(n->>'restrictedToStatusId', '')::bigint as restricted_to_status_id
  from jsonb_array_elements(p_categories) n;
  if exists (select 1 from pg_temp.vinted_listing_category_input where id > 2147483647 or parent_id > 2147483647)
    or (select count(*) <> count(distinct id) from pg_temp.vinted_listing_category_input)
    or exists (select 1 from pg_temp.vinted_listing_category_input c where c.parent_id is not null
      and not exists (select 1 from pg_temp.vinted_listing_category_input p where p.id = c.parent_id))
    or exists (select 1 from pg_temp.vinted_listing_category_input c where c.is_leaf
      and exists (select 1 from pg_temp.vinted_listing_category_input k where k.parent_id = c.id))
    or exists (select 1 from pg_temp.vinted_listing_category_input c where not c.is_leaf
      and not exists (select 1 from pg_temp.vinted_listing_category_input k where k.parent_id = c.id))
  then raise exception 'Invalid Vinted listing categories'; end if;
  -- Gleichzeitige Katalogschreibvorgänge dürfen nicht denselben alten Stand migrieren.
  perform pg_catalog.pg_advisory_xact_lock(540, 1);
  if exists (select 1 from public.vinted_listing_categories where tree_observed_at > p_observed_at)
  then return 0; end if;

  -- Titelpfade aus der Elternkette ableiten, nicht aus Anzeigename oder numerischer Eltern-ID.
  drop table if exists pg_temp.vinted_listing_category_paths;
  create temporary table vinted_listing_category_paths on commit drop as
  with recursive paths as (
    select id::integer, array[title] as category_path, is_leaf, restricted_to_status_id::integer
    from pg_temp.vinted_listing_category_input where parent_id is null
    union all
    select child.id::integer, parent.category_path || child.title, child.is_leaf, child.restricted_to_status_id::integer
    from paths parent join pg_temp.vinted_listing_category_input child on child.parent_id = parent.id
  )
  select * from paths;
  if (select count(*) from pg_temp.vinted_listing_category_paths) <>
     (select count(*) from pg_temp.vinted_listing_category_input)
  then raise exception 'Invalid Vinted listing categories'; end if;

  with recursive old_paths as (
    select id, array[title] as category_path, is_leaf, restricted_to_status_id
    from public.vinted_listing_categories where parent_id is null
    union all
    select child.id, parent.category_path || child.title, child.is_leaf, child.restricted_to_status_id
    from old_paths parent join public.vinted_listing_categories child on child.parent_id = parent.id
  ), counted_paths as (
    select *, count(*) over (partition by category_path) = 1 as unique_path from old_paths
  )
  insert into public.vinted_listing_category_redirects(old_id, category_path, was_leaf,
    restricted_to_status_id, was_unique, removed_at)
  select old.id, old.category_path, old.is_leaf, old.restricted_to_status_id, old.unique_path, p_observed_at
  from counted_paths old
  where not exists (select 1 from pg_temp.vinted_listing_category_paths seen where seen.id = old.id)
  on conflict (old_id) do update set category_path = excluded.category_path, was_leaf = excluded.was_leaf,
    restricted_to_status_id = excluded.restricted_to_status_id, was_unique = excluded.was_unique,
    removed_at = excluded.removed_at;

  -- Erneut gültige IDs gelten als Original. Bei Split, Wegfall oder Dublette nicht raten.
  delete from public.vinted_listing_category_redirects r
  using pg_temp.vinted_listing_category_paths current_node where r.old_id = current_node.id;
  with resolved as (
    select r.old_id, case when r.was_unique and count(n.id) = 1
      and bool_and(n.is_leaf = r.was_leaf and n.restricted_to_status_id is not distinct from r.restricted_to_status_id)
      then min(n.id) end as target_id
    from public.vinted_listing_category_redirects r
    left join pg_temp.vinted_listing_category_paths n using (category_path)
    group by r.old_id
  )
  update public.vinted_listing_category_redirects r set target_id = resolved.target_id
  from resolved where r.old_id = resolved.old_id and r.target_id is distinct from resolved.target_id;

  insert into public.vinted_listing_categories(id, parent_id, title, full_title, path, position, is_leaf,
    restricted_to_status_id, tree_observed_at)
  select id::integer, parent_id::integer, title, full_title, path, position, is_leaf,
    restricted_to_status_id::integer, p_observed_at
  from pg_temp.vinted_listing_category_input
  on conflict (id) do update set parent_id = excluded.parent_id, title = excluded.title,
    full_title = excluded.full_title, path = excluded.path, position = excluded.position,
    is_leaf = excluded.is_leaf, restricted_to_status_id = excluded.restricted_to_status_id,
    tree_observed_at = excluded.tree_observed_at;
  get diagnostics v_count = row_count;
  -- Erhaltene Knoten zuerst umhängen, sonst löscht die alte Eltern-ID sie per FK-Kaskade.
  delete from public.vinted_listing_categories c
  where not exists (select 1 from pg_temp.vinted_listing_category_paths i where i.id = c.id);

  if exists (select 1 from public.vinted_listing_category_redirects) then
    perform public.marketplace_apply_vinted_listing_category_redirects();
  end if;
  return v_count;
end;
$$;
revoke all on function public.marketplace_save_vinted_listing_categories(timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.marketplace_save_vinted_listing_categories(timestamptz, jsonb) to service_role;

-- Speichert die Felder einer Endkategorie samt Größengruppen und Auswahlwerten.
-- p_fields: [{code, position, required, selectionType, limit, display,
--   sizeGroups?: [{id, title, sizes: [{id, title}]}], options?: [{id, title, hex?, code?}]}]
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

-- Speichert eine merkmalsweite Liste wie die Farben (item_upload/colors) oder Paketgrößen.
create or replace function public.marketplace_save_vinted_listing_options(
  p_field_code text, p_options jsonb
) returns integer language plpgsql security invoker set search_path = '' as $$
declare v_count integer;
begin
  if p_field_code is null or p_field_code !~ '^[a-z][a-z0-9_]{0,39}$' or p_field_code = 'size'
    or p_options is null or jsonb_typeof(p_options) <> 'array' or jsonb_array_length(p_options) not between 1 and 1000
    or exists (select 1 from jsonb_array_elements(p_options) o
      where jsonb_typeof(o->'id') <> 'number' or (o->>'id') !~ '^[1-9][0-9]{0,8}$'
        or jsonb_typeof(o->'title') <> 'string' or char_length(btrim(o->>'title')) not between 1 and 200
        or (o->'hex' is not null and jsonb_typeof(o->'hex') <> 'null'
          and coalesce(o->>'hex', '') !~ '^([0-9A-Fa-f]{6})?$'))
    or (select count(*) <> count(distinct o->>'id') from jsonb_array_elements(p_options) o)
  then raise exception 'Invalid Vinted listing options'; end if;
  insert into public.vinted_listing_options(field_code, id, title, position, hex, color_code)
  select p_field_code, (o.value->>'id')::integer, btrim(o.value->>'title'), (o.ordinality - 1)::integer,
    nullif(o.value->>'hex', ''), nullif(o.value->>'code', '')
  from jsonb_array_elements(p_options) with ordinality o
  on conflict (field_code, id) do update set title = excluded.title, position = excluded.position,
    hex = excluded.hex, color_code = excluded.color_code;
  get diagnostics v_count = row_count;
  -- Werte, die Vinted nicht mehr anbietet, entfallen.
  delete from public.vinted_listing_options v where v.field_code = p_field_code
    and not exists (select 1 from jsonb_array_elements(p_options) o where (o->>'id')::integer = v.id);
  return v_count;
end;
$$;
revoke all on function public.marketplace_save_vinted_listing_options(text, jsonb) from public, anon, authenticated;
grant execute on function public.marketplace_save_vinted_listing_options(text, jsonb) to service_role;

-- Auftrag aus dem Plattform-Admin, den Katalog sofort vollständig neu einzulesen. Der Worker liest
-- dann beim nächsten Kontoabgleich alles, was vor dem Auftrag gelesen wurde, in größeren Blöcken.
create table public.vinted_listing_catalog_refreshes (
  id integer primary key default 1 check (id = 1),
  requested_at timestamptz not null,
  requested_by uuid references auth.users(id) on delete set null
);
comment on table public.vinted_listing_catalog_refreshes is 'Letzter Auftrag, den Vinted-Katalog neu einzulesen; genau eine Zeile.';
create index vinted_listing_catalog_refreshes_requested_by on public.vinted_listing_catalog_refreshes(requested_by);
alter table public.vinted_listing_catalog_refreshes enable row level security;
revoke all on public.vinted_listing_catalog_refreshes from public, anon, authenticated;
grant select on public.vinted_listing_catalog_refreshes to authenticated;
grant all on public.vinted_listing_catalog_refreshes to service_role;
create policy "Platform operators read catalog refreshes" on public.vinted_listing_catalog_refreshes
  for select to authenticated using ((select public.is_platform_operator()));

-- Setzt den Auftrag; nur für Plattform-Admins. Läuft als Eigentümer, weil Clients die Tabelle
-- nicht direkt beschreiben dürfen.
create or replace function public.request_vinted_listing_catalog_refresh()
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare v_at timestamptz := clock_timestamp();
begin
  if not public.is_platform_operator() then raise exception 'Nur für die Plattform-Administration.'; end if;
  insert into public.vinted_listing_catalog_refreshes(id, requested_at, requested_by)
  values (1, v_at, (select auth.uid()))
  on conflict (id) do update set requested_at = excluded.requested_at, requested_by = excluded.requested_by;
  return v_at;
end;
$$;
revoke all on function public.request_vinted_listing_catalog_refresh() from public, anon;
grant execute on function public.request_vinted_listing_catalog_refresh() to authenticated;

-- Stand des Katalogs für die Administration: Umfang, Aktualität und offener Auftrag.
create or replace function public.vinted_listing_catalog_status()
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare v_requested timestamptz; v_due timestamptz;
begin
  if not public.is_platform_operator() then raise exception 'Nur für die Plattform-Administration.'; end if;
  select r.requested_at into v_requested from public.vinted_listing_catalog_refreshes r where r.id = 1;
  v_due := greatest(clock_timestamp() - interval '7 days', coalesce(v_requested, '-infinity'::timestamptz));
  return (
    select jsonb_build_object(
      'categories', count(*),
      'leaves', count(*) filter (where c.is_leaf),
      'leavesWithFields', count(*) filter (where c.is_leaf and c.fields_observed_at is not null),
      'leavesDue', count(*) filter (where c.is_leaf and (c.fields_observed_at is null or c.fields_observed_at < v_due)),
      'treeObservedAt', max(c.tree_observed_at),
      'oldestFieldsObservedAt', min(c.fields_observed_at) filter (where c.is_leaf),
      'refreshRequestedAt', v_requested,
      'categoryIdsToReview', (select count(*) from public.vinted_listing_category_redirects where target_id is null),
      'categoryReview', coalesce((
        select jsonb_agg(jsonb_build_object('oldId', r.old_id, 'path', array_to_string(r.category_path, ' > '))
          order by r.removed_at desc, r.old_id)
        from (select old_id, category_path, removed_at from public.vinted_listing_category_redirects
          where target_id is null order by removed_at desc, old_id limit 50) r
      ), '[]'::jsonb)
    )
    from public.vinted_listing_categories c
  );
end;
$$;
revoke all on function public.vinted_listing_catalog_status() from public, anon;
grant execute on function public.vinted_listing_catalog_status() to authenticated;

-- Gemeinsame Prüfung vor der Auftragsannahme, auch für geplante Relists und lokale Browser.
create or replace function public.marketplace_check_vinted_listing_catalog()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  v_content jsonb := new.snapshot->'content';
  v_category public.vinted_listing_categories;
  v_field record;
  v_value text;
  v_size_id bigint;
begin
  if new.action <> 'publish' then return new; end if;
  select * into v_category from public.vinted_listing_categories
    where id = (v_content->>'categoryId')::bigint;
  if not found then
    -- Ohne synchronisierten Verkaufsbaum bleibt die Prüfung im Anbieterformular zuständig.
    if not exists(select 1 from public.vinted_listing_categories) then return new; end if;
    raise exception 'Wähle im Entwurf eine aktuelle Vinted-Kategorie.' using errcode = 'PV001';
  end if;
  if not v_category.is_leaf then
    raise exception 'Wähle im Entwurf eine Vinted-Unterkategorie.' using errcode = 'PV001';
  end if;
  if v_category.fields_observed_at is null then return new; end if;

  v_size_id := (v_content->>'sizeId')::bigint;
  if exists(select 1 from public.vinted_listing_category_fields
    where category_id = v_category.id and field_code = 'size' and required)
    and v_size_id is null then
    raise exception 'Wähle eine Vinted-Größe für diese Kategorie.' using errcode = 'PV001';
  end if;
  if v_size_id is not null
    and exists(select 1 from public.vinted_listing_category_size_groups where category_id = v_category.id)
    and not exists(select 1 from public.vinted_listing_category_size_groups g
      join public.vinted_listing_sizes s using (size_group_id)
      where g.category_id = v_category.id and s.id = v_size_id) then
    raise exception 'Die gewählte Größe passt nicht zur Vinted-Kategorie.' using errcode = 'PV001';
  end if;

  for v_field in
    select f.required, f.option_ids, field.content_key, field.label
    from public.vinted_listing_category_fields f
    join (values ('condition', 'conditionId', 'Zustand'),
                 ('package', 'packageSizeId', 'Paketgröße'),
                 ('accessory_department', 'accessory_department', 'Zielgruppe'))
      field(code, content_key, label) on field.code = f.field_code
    where f.category_id = v_category.id
    order by f.position
  loop
    v_value := case when v_field.content_key = 'accessory_department'
      then v_content->'attributes'->>v_field.content_key else v_content->>v_field.content_key end;
    if (v_field.required and nullif(v_value, '') is null)
      or (nullif(v_value, '') is not null and v_field.option_ids is not null
        and not exists(select 1 from unnest(v_field.option_ids) id where id::text = v_value)) then
      raise exception 'Wähle im Entwurf einen gültigen Wert für „%“.', v_field.label using errcode = 'PV001';
    end if;
  end loop;

  -- Ohne ausdrückliche Pflicht sind leere Mehrfachauswahlen zulässig.
  for v_field in
    select field.code, field.label from public.vinted_listing_category_fields f
    join (values ('color','Farbe'),('material','Material')) field(code,label) on f.field_code=field.code
    where f.category_id=v_category.id and f.required is true
  loop
    if nullif(btrim(v_content->(v_field.code||'Labels')->>0),'') is null
      and nullif(v_content->(v_field.code||'Ids')->>0,'') is null then
      raise exception 'Ergänze im Entwurf „%“ für diese Vinted-Kategorie.', v_field.label using errcode = 'PV001';
    end if;
  end loop;

  -- Marken werden bei Vinted gesucht; der lokale Katalog enthält keine vollständige Markenliste.
  if nullif(btrim(v_content->>'brandLabel'), '') is null and (
    v_content->>'brandId' is not null or exists(select 1 from public.vinted_listing_category_fields
      where category_id = v_category.id and field_code = 'brand' and required)
  ) then
    raise exception 'Wähle die Marke im Entwurf erneut aus.' using errcode = 'PV001';
  end if;
  return new;
end;
$$;

revoke all on function public.marketplace_check_vinted_listing_catalog() from public, anon, authenticated;

create trigger marketplace_check_vinted_listing_catalog
before insert on public.marketplace_listing_jobs
for each row execute function public.marketplace_check_vinted_listing_catalog();
