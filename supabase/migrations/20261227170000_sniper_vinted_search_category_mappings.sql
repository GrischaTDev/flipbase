-- Zweck: Vinteds Verkaufsbaum führt Modeaccessoires (5496 ff., z. B. 5555 Tücher & Schals)
-- sowie Damen > Kleidung > Röcke (5523) unter eigenen IDs, die im öffentlichen Vinted-Suchkatalog
-- (/catalog?catalog_ids=...) 0 Treffer liefern. Diese Migration ordnet sie je Zielgruppe
-- (Damen/Herren/Mädchen/Jungs) den funktionierenden Suchkatalog-IDs (z. B. 89/87/1580/1741) zu
-- und stellt bereits laufende Feeds automatisch auf die wirksamen Quellen um.
-- Betroffen: public.sniper_vinted_search_category_mappings, public.sniper_watchlist_source_keys,
-- public.set_sniper_watchlist_active, public.save_sniper_watchlist, public.sniper_feed_search,
-- public.complete_sniper_search_filter_run, public.refresh_changed_sniper_listings,
-- public.sniper_feed_capacity.

create table if not exists public.sniper_vinted_search_category_mappings (
    listing_catalog_id integer not null check (listing_catalog_id > 0),
    audience text check (audience in ('women', 'men', 'girls', 'boys')),
    search_catalog_id integer not null check (search_catalog_id > 0),
    search_category_path text not null,
    is_leaf boolean not null default true,
    unique nulls not distinct (listing_catalog_id, audience)
);
comment on table public.sniper_vinted_search_category_mappings is 'Übersetzt Vinted-Verkaufskategorien, die der öffentliche Suchkatalog nicht kennt (z. B. Modeaccessoires), je Zielgruppe auf die funktionierenden Suchkatalog-IDs.';
create index if not exists sniper_vinted_search_category_mappings_search_idx
    on public.sniper_vinted_search_category_mappings(search_catalog_id);
alter table public.sniper_vinted_search_category_mappings enable row level security;
revoke all on table public.sniper_vinted_search_category_mappings from public, anon, authenticated;
grant select on table public.sniper_vinted_search_category_mappings to service_role;

insert into public.sniper_vinted_search_category_mappings (
    listing_catalog_id, audience, search_catalog_id, search_category_path, is_leaf
) values
    (5496, 'women', 1187, 'Damen > Accessoires', false),
    (5496, 'men', 82, 'Herren > Accessoires', false),
    (5496, 'girls', 1574, 'Kinder > Mädchen > Accessoires', false),
    (5496, 'boys', 1714, 'Kinder > Jungs > Accessoires', false),
    (5498, 'women', 21, 'Damen > Accessoires > Schmuck', false),
    (5498, 'men', 95, 'Herren > Accessoires > Schmuck', false),
    (5498, 'girls', 1586, 'Kinder > Mädchen > Accessoires > Schmuck für Kinder', false),
    (5498, 'boys', 5610, 'Kinder > Jungs > Accessoires > Schmuck', false),
    (5523, null, 11, 'Damen > Kleidung > Röcke', false),
    (5541, 'women', 2931, 'Damen > Accessoires > Bandanas & Kopftücher', true),
    (5541, 'men', 2960, 'Herren > Accessoires > Bandanas & Kopftücher', true),
    (5541, 'girls', 5593, 'Kinder > Mädchen > Accessoires > Bandanas & Kopftücher', true),
    (5541, 'boys', 5608, 'Kinder > Jungs > Accessoires > Bandanas & Kopftücher', true),
    (5542, 'women', 20, 'Damen > Accessoires > Gürtel', true),
    (5542, 'men', 96, 'Herren > Accessoires > Gürtel', true),
    (5542, 'girls', 1581, 'Kinder > Mädchen > Accessoires > Gürtel', true),
    (5542, 'boys', 1743, 'Kinder > Jungs > Accessoires > Gürtel', true),
    (5546, 'women', 26, 'Damen > Accessoires > Sonnenbrillen', true),
    (5546, 'men', 98, 'Herren > Accessoires > Sonnenbrillen', true),
    (5546, 'girls', 5605, 'Kinder > Mädchen > Accessoires > Sonnenbrillen', true),
    (5546, 'boys', 5620, 'Kinder > Jungs > Accessoires > Sonnenbrillen', true),
    (5547, 'women', 90, 'Damen > Accessoires > Handschuhe', true),
    (5547, 'men', 91, 'Herren > Accessoires > Handschuhe', true),
    (5547, 'girls', 1578, 'Kinder > Mädchen > Accessoires > Handschuhe', true),
    (5547, 'boys', 1740, 'Kinder > Jungs > Accessoires > Handschuhe', true),
    (5548, 'women', 1123, 'Damen > Accessoires > Haarschmuck', true),
    (5548, 'girls', 1582, 'Kinder > Mädchen > Accessoires > Haarschmuck', true),
    (5549, 'women', 2932, 'Damen > Accessoires > Halstücher', true),
    (5549, 'men', 2958, 'Herren > Accessoires > Halstücher', true),
    (5552, 'women', 1852, 'Damen > Accessoires > Schlüsselanhänger', true),
    (5552, 'men', 2980, 'Herren > Accessoires > Schlüsselanhänger', true),
    (5552, 'girls', 5604, 'Kinder > Mädchen > Accessoires > Schlüsselanhänger', true),
    (5552, 'boys', 5619, 'Kinder > Jungs > Accessoires > Schlüsselanhänger', true),
    (5553, 'men', 2956, 'Herren > Accessoires > Krawatten & Fliegen', true),
    (5553, 'boys', 1746, 'Kinder > Jungs > Accessoires > Schleifen & Bänder', true),
    (5554, 'men', 2957, 'Herren > Accessoires > Einstecktücher', true),
    (5554, 'boys', 5618, 'Kinder > Jungs > Accessoires > Einstecktücher', true),
    (5555, 'women', 89, 'Damen > Accessoires > Tücher & Schals', true),
    (5555, 'men', 87, 'Herren > Accessoires > Tücher & Schals', true),
    (5555, 'girls', 1580, 'Kinder > Mädchen > Accessoires > Schals & Tücher', true),
    (5555, 'boys', 1741, 'Kinder > Jungs > Accessoires > Schals & Tücher', true),
    (5556, 'men', 2959, 'Herren > Accessoires > Hosenträger', true),
    (5556, 'boys', 5609, 'Kinder > Jungs > Accessoires > Hosenträger', true),
    (5557, 'women', 1851, 'Damen > Accessoires > Regenschirme', true),
    (5557, 'men', 2981, 'Herren > Accessoires > Regenschirme', true),
    (5557, 'girls', 5606, 'Kinder > Mädchen > Accessoires > Regenschirme', true),
    (5557, 'boys', 5621, 'Kinder > Jungs > Accessoires > Regenschirme', true),
    (5559, 'women', 1785, 'Damen > Accessoires > Schmuck > Fußkettchen', true),
    (5559, 'girls', 5594, 'Kinder > Mädchen > Accessoires > Schmuck für Kinder > Fußkettchen', true),
    (5560, 'women', 2937, 'Damen > Accessoires > Schmuck > Körperschmuck', true),
    (5560, 'girls', 5595, 'Kinder > Mädchen > Accessoires > Schmuck für Kinder > Körperschmuck', true),
    (5561, 'women', 165, 'Damen > Accessoires > Schmuck > Armbänder', true),
    (5561, 'men', 243, 'Herren > Accessoires > Schmuck > Armbänder', true),
    (5561, 'girls', 5596, 'Kinder > Mädchen > Accessoires > Schmuck für Kinder > Armbänder', true),
    (5561, 'boys', 5611, 'Kinder > Jungs > Accessoires > Schmuck > Armbänder', true),
    (5562, 'women', 167, 'Damen > Accessoires > Schmuck > Broschen', true),
    (5562, 'girls', 5597, 'Kinder > Mädchen > Accessoires > Schmuck für Kinder > Broschen', true),
    (5563, 'women', 2938, 'Damen > Accessoires > Schmuck > Charms & Anhänger', true),
    (5563, 'men', 2967, 'Herren > Accessoires > Schmuck > Charms & Anhänger', true),
    (5563, 'girls', 5598, 'Kinder > Mädchen > Accessoires > Schmuck für Kinder > Charms & Anhänger', true),
    (5563, 'boys', 5612, 'Kinder > Jungs > Accessoires > Schmuck > Charms & Anhänger', true),
    (5564, 'men', 1800, 'Herren > Accessoires > Schmuck > Manschettenknöpfe', true),
    (5564, 'boys', 5613, 'Kinder > Jungs > Accessoires > Schmuck > Manschettenknöpfe', true),
    (5565, 'women', 163, 'Damen > Accessoires > Schmuck > Ohrringe', true),
    (5565, 'men', 2966, 'Herren > Accessoires > Schmuck > Ohrschmuck', true),
    (5565, 'girls', 5599, 'Kinder > Mädchen > Accessoires > Schmuck für Kinder > Ohrschmuck', true),
    (5565, 'boys', 5614, 'Kinder > Jungs > Accessoires > Schmuck > Ohrschmuck', true),
    (5567, 'women', 166, 'Damen > Accessoires > Schmuck > Schmucksets', true),
    (5567, 'girls', 5600, 'Kinder > Mädchen > Accessoires > Schmuck für Kinder > Schmucksets', true),
    (5568, 'women', 164, 'Damen > Accessoires > Schmuck > Halsketten', true),
    (5568, 'men', 241, 'Herren > Accessoires > Schmuck > Halsketten', true),
    (5568, 'girls', 5601, 'Kinder > Mädchen > Accessoires > Schmuck für Kinder > Halsketten', true),
    (5568, 'boys', 5615, 'Kinder > Jungs > Accessoires > Schmuck > Halsketten', true),
    (5569, 'women', 553, 'Damen > Accessoires > Schmuck > Ringe', true),
    (5569, 'men', 242, 'Herren > Accessoires > Schmuck > Ringe', true),
    (5569, 'girls', 5602, 'Kinder > Mädchen > Accessoires > Schmuck für Kinder > Ringe', true),
    (5569, 'boys', 5616, 'Kinder > Jungs > Accessoires > Schmuck > Ringe', true),
    (5570, 'women', 22, 'Damen > Accessoires > Uhren', true),
    (5570, 'men', 97, 'Herren > Accessoires > Uhren', true),
    (5570, 'girls', 5607, 'Kinder > Mädchen > Accessoires > Uhren', true),
    (5570, 'boys', 5622, 'Kinder > Jungs > Accessoires > Uhren', true)
on conflict (listing_catalog_id, audience) do update
set search_catalog_id = excluded.search_catalog_id,
    search_category_path = excluded.search_category_path,
    is_leaf = excluded.is_leaf;

create or replace function public.sniper_watchlist_source_keys(
    p_catalog_id integer, p_audience text, p_brand_id integer
)
returns text[] language sql stable security invoker set search_path = '' as $$
    select case
        when p_catalog_id is not null and p_catalog_id <> all(public.sniper_vinted_audience_root_ids('both')) then
            case
                when exists (
                    select 1 from public.sniper_vinted_search_category_mappings as mapped
                    where mapped.listing_catalog_id = p_catalog_id
                ) then coalesce((
                    select array_agg('vinted-source|category|' || mapped.search_catalog_id::text order by mapped.search_catalog_id)
                    from public.sniper_vinted_search_category_mappings as mapped
                    where mapped.listing_catalog_id = p_catalog_id
                      and (
                          mapped.audience is null
                          or p_audience is null
                          or (p_audience = 'both' and mapped.audience in ('women', 'men'))
                          or mapped.audience = p_audience
                      )
                ), '{}'::text[])
                else array['vinted-source|category|' || p_catalog_id::text]
            end
        when p_brand_id is not null
            then array['vinted-source|brand|' || p_brand_id::text]
        else '{}'::text[]
    end;
$$;

create or replace function public.set_sniper_watchlist_active(p_workspace_id uuid, p_id uuid, p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
    v_user uuid := (select auth.uid());
    v_feed public.sniper_watchlists;
    v_keys text[];
    v_new_categories integer;
    v_running_categories integer;
    v_limit integer;
begin
    if v_user is null or not public.sniper_can_access_workspace(p_workspace_id) then
        raise exception 'Kein Zugriff auf dieses Konto.' using errcode = '42501';
    end if;
    if p_active is null then
        raise exception 'Feed-Status fehlt.' using errcode = '22023';
    end if;
    perform public.lock_sniper_feed_changes();
    select * into v_feed from public.sniper_watchlists
    where id = p_id and workspace_id = p_workspace_id and user_id = v_user for update;
    if not found then
        raise exception 'Feed nicht gefunden.' using errcode = '42501';
    end if;
    if v_feed.is_active = p_active then return; end if;
    if not p_active then
        update public.sniper_watchlists set is_active = false, started_at = null where id = p_id;
        return;
    end if;

    if v_feed.catalog_id is not null and not exists (
        select 1 from public.vinted_listing_categories where id = v_feed.catalog_id
    ) then
        raise exception 'Bitte wähle eine verfügbare Vinted-Kategorie.' using errcode = '22023';
    end if;
    v_keys := public.sniper_watchlist_source_keys(v_feed.catalog_id, v_feed.audience, v_feed.brand_id);
    if cardinality(v_keys) = 0 then
        if v_feed.catalog_id is not null and exists (
            select 1 from public.sniper_vinted_search_category_mappings
            where listing_catalog_id = v_feed.catalog_id
        ) then
            raise exception 'Diese Zielgruppe wird für diese Kategorie bei Vinted nicht einzeln durchsucht. Bitte wähle eine andere Zielgruppe oder „Alle Zielgruppen“.'
                using errcode = '22023';
        end if;
        raise exception 'Bitte wähle mindestens eine Unterkategorie oder eine Marke aus.'
            using errcode = '22023';
    end if;
    if (select count(*) from public.sniper_watchlists where user_id = v_user and is_active) >= 12 then
        raise exception 'Du kannst höchstens zwölf Vinted-Feeds gleichzeitig starten.' using errcode = '54000';
    end if;

    select count(*) into v_new_categories from unnest(v_keys) as wanted(source_key)
    where wanted.source_key like 'vinted-source|category|%'
      and not exists (
          select 1 from public.sniper_needed_feed_sources as needed where needed.key = wanted.source_key
      );
    if v_new_categories > 0 then
        select max_category_sources into v_limit from public.sniper_feed_settings where id = 1;
        select count(*) into v_running_categories from public.sniper_needed_feed_sources
        where key like 'vinted-source|category|%';
        if v_running_categories + v_new_categories > coalesce(v_limit, 10) then
            raise exception 'Diese Kategorie ist gerade ausgelastet. Wähle eine Marke oder versuche es später.'
                using errcode = '54000';
        end if;
    end if;

    perform public.ensure_sniper_feed_sources(v_keys);
    update public.sniper_watchlists set is_active = true, started_at = clock_timestamp() where id = p_id;
end;
$$;

create or replace function public.save_sniper_watchlist(
    p_workspace_id uuid, p_id uuid, p_title text, p_catalog_id integer, p_brand text,
    p_search_text text, p_price_from numeric, p_price_to numeric, p_condition text,
    p_audience text, p_sizes text[], p_brand_id integer
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
    v_user uuid := (select auth.uid());
    v_existing public.sniper_watchlists;
    v_id uuid;
    v_restart boolean;
begin
    if v_user is null or not public.sniper_can_access_workspace(p_workspace_id) then
        raise exception 'Kein Zugriff auf dieses Konto.' using errcode = '42501';
    end if;
    p_title := btrim(p_title);
    p_brand := nullif(btrim(p_brand), '');
    p_search_text := nullif(btrim(p_search_text), '');
    p_condition := nullif(btrim(p_condition), '');
    if coalesce(length(p_title), 0) not between 1 and 100
        or length(p_brand) > 100 or length(p_search_text) > 200 or length(p_condition) > 100
        or p_brand_id <= 0 then
        raise exception 'Name oder Suchkriterien sind ungültig.' using errcode = '22023';
    end if;
    if p_brand_id is not null and p_brand is null then
        raise exception 'Bitte wähle die Marke aus.' using errcode = '22023';
    end if;
    if p_catalog_id is not null and not exists (select 1 from public.vinted_listing_categories where id = p_catalog_id) then
        raise exception 'Bitte wähle eine verfügbare Vinted-Kategorie.' using errcode = '22023';
    end if;
    if p_audience not in ('women', 'men', 'girls', 'boys', 'both') or p_sizes is null or cardinality(p_sizes) > 7
        or not p_sizes <@ array['xs', 's', 'm', 'l', 'xl', 'xxl', '3xl'] then
        raise exception 'Zielgruppe oder Größe sind ungültig.' using errcode = '22023';
    end if;
    if (p_price_from is not null and (p_price_from not between 0 and 9999999999.99 or round(p_price_from, 2) <> p_price_from))
        or (p_price_to is not null and (p_price_to not between 0 and 9999999999.99 or round(p_price_to, 2) <> p_price_to))
        or p_price_from > p_price_to then
        raise exception 'Bitte gib gültige Preisgrenzen an.' using errcode = '22023';
    end if;
    select coalesce(array_agg(size order by size), '{}') into p_sizes
    from (select distinct unnest(p_sizes) as size) as normalized;
    perform public.lock_sniper_feed_changes();
    if p_id is null then
        if cardinality(public.sniper_watchlist_source_keys(p_catalog_id, p_audience, p_brand_id)) = 0 then
            if p_catalog_id is not null and exists (
                select 1 from public.sniper_vinted_search_category_mappings
                where listing_catalog_id = p_catalog_id
            ) then
                raise exception 'Diese Zielgruppe wird für diese Kategorie bei Vinted nicht einzeln durchsucht. Bitte wähle eine andere Zielgruppe oder „Alle Zielgruppen“.'
                    using errcode = '22023';
            end if;
            raise exception 'Bitte wähle mindestens eine Unterkategorie oder eine Marke aus.' using errcode = '22023';
        end if;
        insert into public.sniper_watchlists(workspace_id, user_id, title, catalog_id, brand, brand_id,
            search_text, price_from, price_to, condition, audience, sizes)
        values (p_workspace_id, v_user, p_title, p_catalog_id, p_brand, p_brand_id,
            p_search_text, p_price_from, p_price_to, p_condition, p_audience, p_sizes)
        returning id into v_id;
        return v_id;
    end if;
    select * into v_existing from public.sniper_watchlists
    where id = p_id and workspace_id = p_workspace_id and user_id = v_user for update;
    if not found then
        raise exception 'Feed nicht gefunden.' using errcode = '42501';
    end if;
    if p_brand_id is null and p_brand is not distinct from v_existing.brand then
        p_brand_id := v_existing.brand_id;
    end if;
    if cardinality(public.sniper_watchlist_source_keys(p_catalog_id, p_audience, p_brand_id)) = 0 then
        if p_catalog_id is not null and exists (
            select 1 from public.sniper_vinted_search_category_mappings
            where listing_catalog_id = p_catalog_id
        ) then
            raise exception 'Diese Zielgruppe wird für diese Kategorie bei Vinted nicht einzeln durchsucht. Bitte wähle eine andere Zielgruppe oder „Alle Zielgruppen“.'
                using errcode = '22023';
        end if;
        raise exception 'Bitte wähle mindestens eine Unterkategorie oder eine Marke aus.' using errcode = '22023';
    end if;
    v_restart := v_existing.is_active and
        (v_existing.catalog_id, v_existing.brand, v_existing.brand_id, v_existing.search_text,
         v_existing.price_from, v_existing.price_to, v_existing.condition, v_existing.audience, v_existing.sizes)
        is distinct from (p_catalog_id, p_brand, p_brand_id, p_search_text,
         p_price_from, p_price_to, p_condition, p_audience, p_sizes);
    if v_restart then perform public.set_sniper_watchlist_active(p_workspace_id, p_id, false); end if;
    update public.sniper_watchlists set title = p_title, catalog_id = p_catalog_id, brand = p_brand,
        brand_id = p_brand_id, search_text = p_search_text, price_from = p_price_from, price_to = p_price_to,
        condition = p_condition, audience = p_audience, sizes = p_sizes,
        legacy_brand_id = case when p_brand is not distinct from v_existing.brand and p_brand_id is null then legacy_brand_id end
    where id = p_id;
    if v_restart then perform public.set_sniper_watchlist_active(p_workspace_id, p_id, true); end if;
    return p_id;
end;
$$;

create or replace function public.complete_sniper_search_filter_run(
    p_query_id uuid, p_revision integer, p_cursor integer, p_listings jsonb, p_diagnostics jsonb default '{}'
)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
    v_query public.sniper_queries;
    v_count integer;
    v_index integer;
    v_created integer;
    v_seed boolean;
    v_newest bigint;
    v_external_ids text[];
    v_new_matches uuid[];
    v_reset_baseline text;
    v_source_external_ids text[];
begin
    select * into v_query from public.sniper_queries where id = p_query_id for update;
    if not found or v_query.deleted_at is not null or not v_query.is_active
       or v_query.filter_revision is distinct from p_revision or v_query.request_cursor is distinct from p_cursor then
        return jsonb_build_object('accepted', false, 'created', 0, 'seeded', false);
    end if;
    if v_query.filter_format_version <> 1 then raise exception 'Ungültiges Suchfilterformat.' using errcode = '22023'; end if;
    if v_query.catalog_id is not null
       and not exists (select 1 from public.vinted_listing_categories where id = v_query.catalog_id)
       and not exists (select 1 from public.vinted_categories where id = v_query.catalog_id)
       and not exists (select 1 from public.sniper_vinted_search_category_mappings where search_catalog_id = v_query.catalog_id) then
        update public.sniper_queries set is_active = false, run_state = 'invalid',
            last_error_kind = 'invalid_category', last_error_message = 'Die Kategorie ist nicht mehr verfügbar.', updated_at = now() where id = p_query_id;
        return jsonb_build_object('accepted', false, 'created', 0, 'seeded', false);
    end if;
    if p_listings is null or jsonb_typeof(p_listings) <> 'array' then raise exception 'Ungültiges Artikelpaket.' using errcode = '22023'; end if;
    if jsonb_array_length(p_listings) > 288 then raise exception 'Zu viele Artikel in einem Abruf.' using errcode = '22023'; end if;
    if p_diagnostics is null or jsonb_typeof(p_diagnostics) <> 'object'
       or exists (select 1 from jsonb_object_keys(p_diagnostics) key where key not in ('coverage','duration_ms','source_pages','shared_filter_count','baseline_external_id','source_external_ids'))
       or (p_diagnostics ? 'baseline_external_id' and (jsonb_typeof(p_diagnostics->'baseline_external_id') <> 'string' or p_diagnostics->>'baseline_external_id' !~ '^(0|[1-9][0-9]{0,17})$'))
       or (p_diagnostics ? 'coverage' and (jsonb_typeof(p_diagnostics->'coverage') <> 'string' or p_diagnostics->>'coverage' not in ('unknown','initial','caught_up','limited')))
       or (p_diagnostics ? 'duration_ms' and (jsonb_typeof(p_diagnostics->'duration_ms') <> 'number' or (p_diagnostics->>'duration_ms')::numeric not between 0 and 86400000 or trunc((p_diagnostics->>'duration_ms')::numeric) <> (p_diagnostics->>'duration_ms')::numeric))
       or (p_diagnostics ? 'source_pages' and (jsonb_typeof(p_diagnostics->'source_pages') <> 'number' or (p_diagnostics->>'source_pages')::numeric not between 1 and 3 or trunc((p_diagnostics->>'source_pages')::numeric) <> (p_diagnostics->>'source_pages')::numeric))
       or (p_diagnostics ? 'shared_filter_count' and (jsonb_typeof(p_diagnostics->'shared_filter_count') <> 'number' or (p_diagnostics->>'shared_filter_count')::numeric not between 1 and 10000 or trunc((p_diagnostics->>'shared_filter_count')::numeric) <> (p_diagnostics->>'shared_filter_count')::numeric))
       or (p_diagnostics ? 'source_external_ids' and (
           jsonb_typeof(p_diagnostics->'source_external_ids') <> 'array'
           or jsonb_array_length(p_diagnostics->'source_external_ids') > 288
           or exists (
               select 1 from jsonb_array_elements(p_diagnostics->'source_external_ids') entry
               where jsonb_typeof(entry) <> 'string' or length(entry #>> '{}') not between 1 and 64
           )
       )) then
        raise exception 'Ungültige Abrufdiagnose.' using errcode = '22023';
    end if;
    if p_diagnostics ? 'source_external_ids' then
        select coalesce(array_agg(entry #>> '{}'), '{}'::text[]) into v_source_external_ids
        from jsonb_array_elements(p_diagnostics->'source_external_ids') entry;
    else
        v_source_external_ids := v_query.last_source_external_ids;
    end if;
    v_reset_baseline := p_diagnostics->>'baseline_external_id';
    if v_query.results_reset_at is not null and v_query.reset_baseline_external_id is null then
        if v_reset_baseline is null then
            return jsonb_build_object('accepted', false, 'created', 0, 'seeded', false);
        end if;
        if jsonb_array_length(p_listings) <> 0 then
            raise exception 'Der erste Abruf nach einem Reset speichert nur den Ausgangsstand.' using errcode = '22023';
        end if;
        v_query.reset_baseline_external_id := v_reset_baseline;
    elsif v_reset_baseline is not null then
        raise exception 'Der Suchfilter benötigt keinen neuen Ausgangsstand.' using errcode = '22023';
    end if;
    select coalesce(jsonb_agg(item), '[]'::jsonb) into p_listings from (
        select distinct on (item->>'external_id') item
        from jsonb_array_elements(p_listings) item
        where public.sniper_search_filter_matches_title(v_query, item->>'title')
          and public.sniper_listing_after_reset(item->>'external_id', now(), v_query.results_reset_at,
              v_query.reset_baseline_external_id)
          and (v_query.results_reset_at is null or not exists (
              select 1 from public.sniper_listings existing
              where existing.marketplace = v_query.marketplace and existing.external_id = item->>'external_id'
                and existing.first_seen_at < v_query.results_reset_at))
        order by item->>'external_id'
    ) accepted;
    v_count := greatest(cardinality(v_query.brand_ids), 1) * case
        when v_query.search_text is not null or v_query.keyword_mode = 'all' then 1
        else greatest(cardinality(v_query.title_keywords), 1) end;
    if p_cursor < 0 or p_cursor >= 2147483647 then raise exception 'Ungültige Abrufposition.' using errcode = '22023'; end if;
    v_index := p_cursor % v_count;
    v_seed := not v_index = any(v_query.seeded_requests);
    select max((item->>'external_id')::bigint) into v_newest from jsonb_array_elements(p_listings) item
    where item->>'external_id' ~ '^[1-9][0-9]{0,17}$';
    perform set_config('flipbase.sniper_run', v_query.id::text || ':' || v_query.filter_revision::text, true);
    with inserted as (
        insert into public.sniper_listings(marketplace, external_id, title, url, description, image_urls,
            item_price, total_price, currency, brand, size, condition, country_code, seller_name,
            seller_avatar_url, seller_rating, seller_review_count, is_hidden, item_updated_at,
            photo_uploaded_at, discovered_by_query_id, is_initial_stock)
        select v_query.marketplace, item.external_id, item.title, item.url, item.description, coalesce(item.image_urls, '{}'),
            item.item_price, item.total_price, item.currency, item.brand, item.size, item.condition,
            item.country_code, item.seller_name, item.seller_avatar_url, item.seller_rating, item.seller_review_count,
            coalesce(item.is_hidden, false), item.item_updated_at, item.photo_uploaded_at, p_query_id, v_seed
        from jsonb_to_recordset(p_listings) item(external_id text, title text, url text, description text, image_urls text[],
            item_price numeric, total_price numeric, currency text, brand text, size text, condition text,
            country_code text, seller_name text, seller_avatar_url text, seller_rating numeric,
            seller_review_count integer, is_hidden boolean, item_updated_at timestamptz, photo_uploaded_at timestamptz)
        on conflict (marketplace, external_id) do nothing returning 1
    ) select count(*)::integer into v_created from inserted;
    select coalesce(array_agg(item->>'external_id'), '{}') into v_external_ids from jsonb_array_elements(p_listings) item;
    with matched as (
        insert into public.sniper_query_matches(query_id, listing_id, filter_revision, is_seed)
        select p_query_id, listing.id, p_revision, v_seed
        from public.sniper_listings listing
        where listing.marketplace = v_query.marketplace and listing.external_id = any(v_external_ids)
        on conflict (query_id, listing_id) do nothing returning listing_id
    ) select coalesce(array_agg(listing_id), '{}') into v_new_matches from matched;
    if not v_seed then
        update public.sniper_listings listing set is_initial_stock = false
        where listing.id = any(v_new_matches) and listing.is_initial_stock;
    end if;
    if exists (select 1 from public.vinted_listing_categories where id = v_query.catalog_id and is_leaf)
       or exists (select 1 from public.vinted_categories where id = v_query.catalog_id and is_leaf)
       or exists (select 1 from public.sniper_vinted_search_category_mappings where search_catalog_id = v_query.catalog_id and is_leaf) then
        perform public.record_sniper_listing_category(p_query_id, v_external_ids);
    end if;
    if v_seed then v_query.seeded_requests := array_append(v_query.seeded_requests, v_index); end if;
    update public.sniper_queries set seeded_requests = v_query.seeded_requests,
        reset_baseline_external_id = v_query.reset_baseline_external_id,
        newest_external_id = greatest(v_query.newest_external_id, v_newest),
        last_source_external_ids = v_source_external_ids,
        is_seeded = cardinality(v_query.seeded_requests) = v_count,
        request_cursor = p_cursor + 1, run_state = 'ready', next_attempt_at = null,
        last_attempt_at = now(), last_success_at = now(), last_polled_at = now(), last_status = 'ok',
        consecutive_failures = 0, coverage_status = coalesce(p_diagnostics->>'coverage', 'unknown'),
        coverage_checked_at = now(), last_request_duration_ms = (p_diagnostics->>'duration_ms')::integer,
        shared_filter_count = coalesce((p_diagnostics->>'shared_filter_count')::integer, 1),
        updated_at = now() where id = p_query_id;
    perform set_config('flipbase.sniper_run', '', true);
    return jsonb_build_object('accepted', true, 'created', v_created, 'seeded', v_seed);
end;
$$;

create or replace function public.sniper_feed_search(
    p_workspace_id uuid, p_watchlist_id uuid, p_brand text, p_size text, p_min_price numeric,
    p_max_price numeric, p_before_time timestamptz, p_before_id uuid, p_limit integer,
    p_title_query text, p_catalog_id integer, p_audience text, p_sizes text[],
    p_query_id uuid, p_after_time timestamptz
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
    v_user uuid := (select auth.uid());
    v_feed public.sniper_watchlists;
    v_source_ids uuid[];
    v_source_count integer;
    v_covered boolean;
    v_title_query tsquery;
    v_feed_query tsquery;
    v_audience integer[];
    v_saved_audience integer[];
    v_window_start timestamptz;
    v_last_checked_at timestamptz;
    v_rows jsonb := '[]';
    v_reported_at timestamptz;
begin
    if v_user is null or not public.sniper_can_access_workspace(p_workspace_id) then
        raise exception 'Kein Zugriff auf dieses Konto.' using errcode = '42501';
    end if;
    if p_query_id is not null then
        raise exception 'Wähle Deinen persönlichen Feed.' using errcode = '22023';
    end if;
    if p_limit is null or p_limit not between 1 and 100
        or (p_before_time is null) <> (p_before_id is null)
        or (p_before_time is not null and p_after_time is not null)
        or length(p_title_query) > 200 or length(p_brand) > 100
        or p_audience not in ('women','men','both')
        or p_size not in ('xs','s','m','l','xl','xxl','3xl')
        or p_sizes is null or cardinality(p_sizes) > 7
        or not p_sizes <@ array['xs','s','m','l','xl','xxl','3xl']
        or (p_min_price is not null and p_min_price not between 0 and 9999999999.99)
        or (p_max_price is not null and p_max_price not between 0 and 9999999999.99)
        or p_min_price > p_max_price then
        raise exception 'Ungültige Suchanfrage.' using errcode = '22023';
    end if;
    if p_watchlist_id is null then
        return jsonb_build_object('items', v_rows, 'covered', false, 'reported_at', null, 'last_checked_at', null);
    end if;
    select * into v_feed from public.sniper_watchlists
    where id = p_watchlist_id and workspace_id = p_workspace_id and user_id = v_user;
    if not found then raise exception 'Feed nicht gefunden.' using errcode = '42501'; end if;
    if not v_feed.is_active then
        return jsonb_build_object('items', v_rows, 'covered', false, 'reported_at', null, 'last_checked_at', null);
    end if;

    select array_agg(query.id), count(*), max(query.last_success_at),
        coalesce(bool_and(query.is_active and query.deleted_at is null and query.run_state <> 'invalid'
            and query.coverage_status <> 'limited'
            and query.last_success_at >= now() - make_interval(secs => greatest(60, query.poll_interval_ms * 2 / 1000) + 30)
        ), false)
    into v_source_ids, v_source_count, v_last_checked_at, v_covered
    from public.sniper_queries as query
    where query.query_key = any(public.sniper_watchlist_source_keys(v_feed.catalog_id, v_feed.audience, v_feed.brand_id));
    if v_source_count = 0 then
        return jsonb_build_object('items', v_rows, 'covered', false, 'reported_at', null, 'last_checked_at', null);
    end if;

    if nullif(btrim(p_title_query), '') is not null then
        select string_agg(quote_literal(lexeme) || ':*', ' & ')::tsquery
        into v_title_query
        from unnest(tsvector_to_array(to_tsvector('simple', p_title_query))) as lexeme;
    end if;
    if nullif(btrim(v_feed.search_text), '') is not null then
        select string_agg(quote_literal(lexeme) || ':*', ' & ')::tsquery
        into v_feed_query
        from unnest(tsvector_to_array(to_tsvector('simple', v_feed.search_text))) as lexeme;
    end if;
    v_audience := case when p_audience is not null then public.sniper_vinted_audience_root_ids(p_audience) end;
    v_saved_audience := case when v_feed.audience is not null then public.sniper_vinted_audience_root_ids(v_feed.audience) end;
    v_window_start := now() - interval '3 days';

    with recursive category_tree(root_id, id) as (
        select root, root from unnest(array_remove(
            array[p_catalog_id, v_feed.catalog_id] || v_audience || v_saved_audience, null)) as root
        union
        select tree.root_id, child.id from category_tree as tree
        join public.vinted_listing_categories as child on child.parent_id = tree.id
    ), matched as (
        select matched.listing_id, min(source.catalog_id) as source_catalog_id
        from public.sniper_query_matches as matched
        join public.sniper_queries as source on source.id = matched.query_id
        where matched.query_id = any(v_source_ids)
          and matched.first_matched_at >= v_window_start
          and not matched.is_seed
        group by matched.listing_id
    ), page as (
        select listing.id, listing.title, listing.url, listing.image_urls, listing.item_price,
            listing.total_price, listing.currency, listing.brand, listing.size, listing.condition,
            listing.is_hidden, listing.first_seen_at, listing.catalog_id, listing.country_code,
            coalesce(
                case
                    when category.id is null then null
                    when category.path = '' then category.title
                    else category.path || ' > ' || category.title
                end,
                mapped_category.search_category_path
            ) as category_path
        from matched
        join public.sniper_listings as listing on listing.id = matched.listing_id
        left join public.vinted_listing_categories as category on category.id = listing.catalog_id
        left join lateral (
            select m.search_category_path
            from public.sniper_vinted_search_category_mappings as m
            where m.search_catalog_id = coalesce(listing.catalog_id, matched.source_catalog_id)
            limit 1
        ) as mapped_category on true
        where listing.first_seen_at >= v_window_start
          and not listing.is_initial_stock
          and (p_after_time is null or listing.first_seen_at >= p_after_time)
          and (p_before_time is null or (listing.first_seen_at, listing.id) < (p_before_time, p_before_id))
          and (v_feed.brand is null or lower(btrim(listing.brand)) = lower(btrim(v_feed.brand)))
          and (v_feed_query is null or to_tsvector('simple', listing.title) @@ v_feed_query)
          and (v_feed.condition is null or lower(replace(v_feed.condition, ',', '')) = lower(replace(listing.condition, ',', '')))
          and (cardinality(v_feed.sizes) = 0 or exists (
              select 1 from unnest(v_feed.sizes) as size where public.sniper_feed_matches_size(listing.size, size)
          ))
          and (v_feed.price_from is null or listing.item_price >= v_feed.price_from)
          and (v_feed.price_to is null or listing.item_price <= v_feed.price_to)
          and ((v_feed.price_from is null and v_feed.price_to is null) or listing.currency = 'EUR')
          and (
              (v_feed.catalog_id is not null and v_feed.catalog_id <> all(public.sniper_vinted_audience_root_ids('both')))
              or (v_feed.catalog_id is null and v_saved_audience is null)
              or coalesce(listing.catalog_id, matched.source_catalog_id) is null
              or exists (
                  select 1 from category_tree
                  where root_id = any(coalesce(v_saved_audience, array[v_feed.catalog_id]))
                    and id = coalesce(listing.catalog_id, matched.source_catalog_id)
              )
          )
          and (v_title_query is null or to_tsvector('simple', listing.title || ' ' || coalesce(listing.brand, '')) @@ v_title_query)
          and (p_brand is null or lower(btrim(listing.brand)) = lower(btrim(p_brand)))
          and (p_size is null or public.sniper_feed_matches_size(listing.size, p_size))
          and (cardinality(p_sizes) = 0 or exists (
              select 1 from unnest(p_sizes) as requested_size where public.sniper_feed_matches_size(listing.size, requested_size)
          ))
          and (p_min_price is null or listing.item_price >= p_min_price)
          and (p_max_price is null or listing.item_price <= p_max_price)
          and ((p_min_price is null and p_max_price is null) or listing.currency = 'EUR')
          and (p_catalog_id is null or exists (
              select 1 from category_tree where root_id = p_catalog_id and id = coalesce(listing.catalog_id, matched.source_catalog_id)
          ))
          and (v_audience is null or exists (
              select 1 from category_tree where root_id = any(v_audience) and id = coalesce(listing.catalog_id, matched.source_catalog_id)
          ))
        order by listing.first_seen_at desc, listing.id desc
        limit p_limit
    )
    select coalesce(jsonb_agg(to_jsonb(page) order by first_seen_at desc, id desc), '[]'::jsonb) into v_rows from page;
    select reported_at into v_reported_at from public.sniper_runtime_status where id = 1;
    return jsonb_build_object('items', v_rows, 'covered', v_covered, 'reported_at', v_reported_at, 'last_checked_at', v_last_checked_at);
end;
$$;

create or replace function public.refresh_changed_sniper_listings(p_query_id uuid, p_revision integer, p_listings jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
    v_query public.sniper_queries;
    v_external_ids text[];
    v_updated text[];
    v_restored text[];
    v_touched text[];
begin
    select * into v_query from public.sniper_queries where id = p_query_id;
    if not found or v_query.deleted_at is not null or not v_query.is_active
       or v_query.filter_revision is distinct from p_revision then
        return 0;
    end if;
    if v_query.filter_format_version <> 1 then raise exception 'Ungültiges Suchfilterformat.' using errcode = '22023'; end if;
    if p_listings is null or jsonb_typeof(p_listings) <> 'array' then raise exception 'Ungültiges Artikelpaket.' using errcode = '22023'; end if;
    if jsonb_array_length(p_listings) > 288 then raise exception 'Zu viele Artikel in einem Abruf.' using errcode = '22023'; end if;
    select coalesce(jsonb_agg(item), '[]'::jsonb) into p_listings from (
        select distinct on (item->>'external_id') item
        from jsonb_array_elements(p_listings) item
        where nullif(item->>'external_id', '') is not null
          and public.sniper_search_filter_matches_title(v_query, item->>'title')
          and public.sniper_listing_after_reset(item->>'external_id', now(), v_query.results_reset_at,
              v_query.reset_baseline_external_id)
        order by item->>'external_id'
    ) accepted;
    select coalesce(array_agg(item->>'external_id'), '{}') into v_external_ids from jsonb_array_elements(p_listings) item;
    if cardinality(v_external_ids) = 0 then return 0; end if;

    with incoming as (
        select * from jsonb_to_recordset(p_listings) item(external_id text, title text, url text, image_urls text[],
            item_price numeric, total_price numeric, currency text, brand text, size text, condition text,
            is_hidden boolean, item_updated_at timestamptz, photo_uploaded_at timestamptz)
    ), updated as (
        update public.sniper_listings as listing
        set title = incoming.title, url = incoming.url, image_urls = coalesce(incoming.image_urls, listing.image_urls),
            item_price = incoming.item_price, total_price = incoming.total_price, currency = incoming.currency,
            brand = incoming.brand, size = incoming.size, condition = incoming.condition,
            is_hidden = coalesce(incoming.is_hidden, listing.is_hidden),
            item_updated_at = coalesce(incoming.item_updated_at, listing.item_updated_at),
            photo_uploaded_at = coalesce(incoming.photo_uploaded_at, listing.photo_uploaded_at),
            first_seen_at = now(), is_initial_stock = false
        from incoming
        where listing.marketplace = v_query.marketplace and listing.external_id = incoming.external_id
          and (v_query.results_reset_at is null or listing.first_seen_at >= v_query.results_reset_at)
          and (listing.title, listing.item_price, listing.currency, listing.brand, listing.size, listing.condition)
              is distinct from (incoming.title, incoming.item_price, incoming.currency, incoming.brand, incoming.size, incoming.condition)
        returning listing.external_id
    ) select coalesce(array_agg(external_id), '{}') into v_updated from updated;

    with released as (
        delete from public.sniper_recent_listing_keys as remembered
        where remembered.marketplace = v_query.marketplace
          and remembered.external_id = any(v_external_ids)
          and (v_query.results_reset_at is null or remembered.first_seen_at >= v_query.results_reset_at)
          and not exists (
              select 1 from public.sniper_listings as listing
              where listing.marketplace = remembered.marketplace and listing.external_id = remembered.external_id
          )
        returning remembered.external_id
    ) select coalesce(array_agg(external_id), '{}') into v_restored from released;

    perform set_config('flipbase.sniper_run', v_query.id::text || ':' || v_query.filter_revision::text, true);
    if cardinality(v_restored) > 0 then
        insert into public.sniper_listings(marketplace, external_id, title, url, description, image_urls,
            item_price, total_price, currency, brand, size, condition, country_code, seller_name,
            seller_avatar_url, seller_rating, seller_review_count, is_hidden, item_updated_at,
            photo_uploaded_at, discovered_by_query_id, is_initial_stock)
        select v_query.marketplace, item.external_id, item.title, item.url, item.description, coalesce(item.image_urls, '{}'),
            item.item_price, item.total_price, item.currency, item.brand, item.size, item.condition,
            item.country_code, item.seller_name, item.seller_avatar_url, item.seller_rating, item.seller_review_count,
            coalesce(item.is_hidden, false), item.item_updated_at, item.photo_uploaded_at, p_query_id, false
        from jsonb_to_recordset(p_listings) item(external_id text, title text, url text, description text, image_urls text[],
            item_price numeric, total_price numeric, currency text, brand text, size text, condition text,
            country_code text, seller_name text, seller_avatar_url text, seller_rating numeric,
            seller_review_count integer, is_hidden boolean, item_updated_at timestamptz, photo_uploaded_at timestamptz)
        where item.external_id = any(v_restored)
        on conflict (marketplace, external_id) do nothing;
    end if;

    v_touched := v_updated || v_restored;
    if cardinality(v_touched) > 0 then
        insert into public.sniper_query_matches(query_id, listing_id, filter_revision, is_seed)
        select p_query_id, listing.id, p_revision, false
        from public.sniper_listings as listing
        where listing.marketplace = v_query.marketplace and listing.external_id = any(v_touched)
        on conflict (query_id, listing_id) do update set is_seed = false
        where public.sniper_query_matches.is_seed;
        if exists (select 1 from public.vinted_listing_categories where id = v_query.catalog_id and is_leaf)
           or exists (select 1 from public.vinted_categories where id = v_query.catalog_id and is_leaf)
           or exists (select 1 from public.sniper_vinted_search_category_mappings where search_catalog_id = v_query.catalog_id and is_leaf) then
            perform public.record_sniper_listing_category(p_query_id, v_touched);
        end if;
    end if;
    perform set_config('flipbase.sniper_run', '', true);
    return (select count(*)::integer from public.sniper_listings
        where marketplace = v_query.marketplace and external_id = any(v_touched));
end;
$$;

create or replace function public.sniper_feed_capacity()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_result jsonb;
begin
    if not (select public.is_platform_operator()) then
        raise exception 'Nur für die Plattform-Administration.' using errcode = '42501';
    end if;
    select jsonb_build_object(
        'max_category_sources', settings.max_category_sources,
        'category_poll_interval_seconds', settings.category_poll_interval_seconds,
        'active_category_sources', (select count(*) from public.sniper_needed_feed_sources
            where key like 'vinted-source|category|%'),
        'active_brand_sources', (select count(*) from public.sniper_needed_feed_sources
            where key like 'vinted-source|brand|%'),
        'active_feeds', (select count(*) from public.sniper_watchlists where is_active),
        'requests_last_minute', status.requests_last_minute,
        'request_budget', status.request_budget,
        'reported_at', status.reported_at,
        'sources', coalesce((
            select jsonb_agg(jsonb_build_object(
                'key', query.query_key,
                'kind', split_part(query.query_key, '|', 2),
                'catalog_id', query.catalog_id,
                'brand_id', query.brand_id,
                'category_path', coalesce(
                    case
                        when category.id is null then null
                        when category.path = '' then category.title
                        else category.path || ' > ' || category.title
                    end,
                    mapped.search_category_path,
                    query.brand_names[1]
                ),
                'feed_count', needed.feed_count,
                'last_success_at', query.last_success_at,
                'coverage_status', query.coverage_status,
                'run_state', query.run_state,
                'last_status', query.last_status
            ) order by split_part(query.query_key, '|', 2), coalesce(
                case
                    when category.id is null then null
                    when category.path = '' then category.title
                    else category.path || ' > ' || category.title
                end,
                mapped.search_category_path,
                query.brand_names[1]
            ))
            from public.sniper_queries as query
            join public.sniper_needed_feed_sources as needed on needed.key = query.query_key
            left join public.vinted_listing_categories as category on category.id = query.catalog_id
            left join lateral (
                select m.search_category_path
                from public.sniper_vinted_search_category_mappings as m
                where m.search_catalog_id = query.catalog_id
                limit 1
            ) as mapped on true
            where query.is_active and query.deleted_at is null
        ), '[]'::jsonb)
    ) into v_result
    from public.sniper_feed_settings as settings
    left join public.sniper_runtime_status as status on status.id = 1
    where settings.id = 1;
    return v_result;
end;
$$;

-- Bereits laufende Feeds (z. B. Modeaccessoires > Tücher & Schals) sofort auf die
-- wirksamen Suchkatalog-Quellen umstellen und verwaiste tote Quellen stoppen.
do $$
begin
    perform public.lock_sniper_feed_changes();
    perform public.ensure_sniper_feed_sources(array(
        select key from public.sniper_needed_feed_sources
    ));
    perform public.stop_unused_sniper_feed_sources();
end;
$$;
