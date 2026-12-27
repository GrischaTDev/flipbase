-- Die Suche filtert auf dem Server vor der Seitengrenze. Mehrere Wörter gelten gemeinsam.
create index sniper_listings_title_search_idx on public.sniper_listings using gin (to_tsvector('simple', coalesce(title,'')));

-- Während der Auslieferung gelten dieselben persönlichen Grenzen auch für ältere Clients.
create or replace function public.save_sniper_watchlist(
    p_workspace_id uuid, p_id uuid, p_title text, p_catalog_id integer, p_brand text,
    p_search_text text, p_price_from numeric, p_price_to numeric, p_condition text,
    p_audience text, p_sizes text[]
)
returns uuid language sql security invoker set search_path = '' as $$
    select public.save_sniper_watchlist(p_workspace_id, p_id, p_title, p_catalog_id, p_brand,
        p_search_text, p_price_from, p_price_to, p_condition, p_audience, p_sizes, null);
$$;
revoke all on function public.save_sniper_watchlist(uuid,uuid,text,integer,text,text,numeric,numeric,text,text,text[]) from public, anon;
grant execute on function public.save_sniper_watchlist(uuid,uuid,text,integer,text,text,numeric,numeric,text,text,text[]) to authenticated;

create or replace function public.sniper_listing_has_source(
    p_listing_id uuid, p_discovered_by uuid, p_source_ids uuid[]
)
returns boolean language sql stable security invoker set search_path = '' as $$
    select coalesce(p_discovered_by = any(p_source_ids), false) or exists (
        select 1 from public.sniper_query_matches as matched
        where matched.listing_id = p_listing_id and matched.query_id = any(p_source_ids)
    );
$$;
revoke all on function public.sniper_listing_has_source(uuid,uuid,uuid[]) from public, anon, authenticated;
grant execute on function public.sniper_listing_has_source(uuid,uuid,uuid[]) to service_role;

-- Eine Seite darf nur auf dem persönlichen laufenden Feed aufsetzen. Gelesen wird aus
-- den Treffern aller Quellen des Feeds; alle Feed-Filter wirken in der Datenbank.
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

    -- Abgedeckt ist ein Feed nur, wenn jede Quelle läuft, aufholt und kürzlich erfolgreich war.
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
    -- Die 100-Artikel-Grenze gilt pro Feed; keine pauschale 10-Minuten-Löschung für ruhige Nischen-Feeds.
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
revoke all on function public.sniper_feed_search(uuid, uuid, text, text, numeric, numeric, timestamptz, uuid, integer, text, integer, text, text[], uuid, timestamptz) from public, anon;
grant execute on function public.sniper_feed_search(uuid, uuid, text, text, numeric, numeric, timestamptz, uuid, integer, text, integer, text, text[], uuid, timestamptz) to authenticated;

-- Bestehende Browser und Aufrufer behalten die bisherige Seitensignatur.
create or replace function public.sniper_feed_search(
    p_workspace_id uuid, p_watchlist_id uuid, p_brand text, p_size text, p_min_price numeric,
    p_max_price numeric, p_before_time timestamptz, p_before_id uuid, p_limit integer,
    p_title_query text, p_catalog_id integer, p_audience text, p_sizes text[],
    p_query_id uuid default null
)
returns jsonb language sql stable security invoker set search_path = '' as $function$
    select public.sniper_feed_search(p_workspace_id, p_watchlist_id, p_brand, p_size, p_min_price,
        p_max_price, p_before_time, p_before_id, p_limit, p_title_query, p_catalog_id, p_audience,
        p_sizes, p_query_id, null);
$function$;
revoke all on function public.sniper_feed_search(uuid, uuid, text, text, numeric, numeric, timestamptz, uuid, integer, text, integer, text, text[], uuid) from public, anon;
grant execute on function public.sniper_feed_search(uuid, uuid, text, text, numeric, numeric, timestamptz, uuid, integer, text, integer, text, text[], uuid) to authenticated;

create or replace function public.sniper_feed_search(p_workspace_id uuid, p_watchlist_id uuid, p_brand text, p_size text, p_min_price numeric, p_max_price numeric, p_before_time timestamptz, p_before_id uuid, p_limit integer, p_title_query text default '')
returns jsonb language sql stable security definer set search_path = '' as $function$
    select public.sniper_feed_search(p_workspace_id, p_watchlist_id, p_brand, p_size, p_min_price,
        p_max_price, p_before_time, p_before_id, p_limit, p_title_query, null, null, '{}'::text[], null);
$function$;
revoke all on function public.sniper_feed_search(uuid, uuid, text, text, numeric, numeric, timestamptz, uuid, integer, text) from public, anon;
grant execute on function public.sniper_feed_search(uuid, uuid, text, text, numeric, numeric, timestamptz, uuid, integer, text) to authenticated;

-- Nur bereits im Feed konfigurierte Markenkennungen werden beim Linkimport aufgelöst.
create or replace function public.sniper_feed_import_brand(p_workspace_id uuid, p_brand_id integer)
returns text language plpgsql stable security definer set search_path = '' as $$
begin
    if not public.sniper_can_access_workspace(p_workspace_id) then
        raise exception 'Kein Zugriff auf dieses Konto.' using errcode = '42501';
    end if;
    return (
        select min(name) from (
            select p.name from public.sniper_queries query
            cross join lateral unnest(query.brand_ids, query.brand_names) as p(id, name)
            where query.marketplace = 'vinted' and p.id = p_brand_id
            union
            select brand from public.sniper_watchlists
            where brand_id = p_brand_id and user_id = (select auth.uid()) and workspace_id = p_workspace_id
        ) as names
        where nullif(btrim(name), '') is not null
        having count(distinct lower(btrim(name))) = 1
    );
end;
$$;
revoke all on function public.sniper_feed_import_brand(uuid, integer) from public, anon;
grant execute on function public.sniper_feed_import_brand(uuid, integer) to authenticated;
