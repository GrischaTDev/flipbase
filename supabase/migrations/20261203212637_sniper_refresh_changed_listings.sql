-- Neue Funktion refresh_changed_sniper_listings: Der Abrufdienst meldet bekannte Vinted-Artikel,
-- deren Feed-Merkmale (Titel, Preis, Währung, Marke, Größe, Zustand) sich seit dem letzten Abruf
-- geändert haben. Die Funktion aktualisiert sniper_listings, setzt first_seen_at neu, stellt bereits
-- bereinigte Karten aus sniper_recent_listing_keys wieder her und ergänzt sniper_query_matches.
-- Ergänzt den Kommentar zu sniper_listings.first_seen_at (kurze Sperre, die laufende Lese- und Schreibzugriffe
-- des Abrufdienstes nicht blockiert); keine neuen Spalten, bestehende Daten bleiben unverändert.

-- Ein bekannter Artikel kann erst nach dem ersten Fund zu einem Feed passen, etwa wenn
-- Verkäufer Preis oder Größe ändern. Der Dienst meldet nur solche Änderungen zwischen
-- zwei Abrufen. Der Artikel gilt dann als neuer Fund und steht wieder oben im Feed;
-- eine bereits bereinigte Karte wird aus der gemerkten Kennung wiederhergestellt.
create function public.refresh_changed_sniper_listings(p_query_id uuid, p_revision integer, p_listings jsonb)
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
    -- Dieselben Titel- und Neustartregeln wie beim Erstfund.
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

    -- Noch gespeicherte Karte: nur bei tatsächlich geänderten Feed-Merkmalen neu einreihen.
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

    -- Bereits bereinigte Karte: Kennung zuerst lösen, damit die Einfügesperre sie durchlässt.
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
        -- Ein neu eingereihter Artikel zählt für diese Quelle wie ein laufender Fund.
        insert into public.sniper_query_matches(query_id, listing_id, filter_revision, is_seed)
        select p_query_id, listing.id, p_revision, false
        from public.sniper_listings as listing
        where listing.marketplace = v_query.marketplace and listing.external_id = any(v_touched)
        on conflict (query_id, listing_id) do update set is_seed = false
        where public.sniper_query_matches.is_seed;
        if exists (select 1 from public.vinted_listing_categories where id = v_query.catalog_id and is_leaf)
           or exists (select 1 from public.vinted_categories where id = v_query.catalog_id and is_leaf) then
            perform public.record_sniper_listing_category(p_query_id, v_touched);
        end if;
    end if;
    perform set_config('flipbase.sniper_run', '', true);
    return (select count(*)::integer from public.sniper_listings
        where marketplace = v_query.marketplace and external_id = any(v_touched));
end;
$$;
revoke all on function public.refresh_changed_sniper_listings(uuid,integer,jsonb) from public, anon, authenticated;
grant execute on function public.refresh_changed_sniper_listings(uuid,integer,jsonb) to service_role;
comment on column public.sniper_listings.first_seen_at is 'Zeitpunkt, ab dem der Artikel mit seinen aktuellen Feed-Angaben bekannt ist: Erstfund oder letzte Änderung von Titel, Preis, Marke, Größe oder Zustand. Ordnet den Feed und die 15-Minuten-Bereinigung.';
