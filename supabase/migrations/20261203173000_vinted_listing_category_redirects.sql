-- Zweck: Eindeutige Vinted-ID-Wechsel beim Katalogabgleich atomar übernehmen.
-- Betroffen: Vinted-Entwürfe, Vorlagen, Inserat-Lesekopie und persönliche Feeds.
-- Keine einmalige Datenkorrektur und keine Änderung bei Vinted beim Einspielen.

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

-- Damen/Herren werden aus dem zentralen Baum gelesen, nicht aus festen IDs.
-- plpgsql löst die Katalogtabelle erst zur Laufzeit auf (Schema 540).
create function public.sniper_vinted_audience_root_ids(p_audience text)
returns integer[] language plpgsql stable security invoker set search_path = '' as $$
begin
    return array(
        select min(c.id)
        from public.vinted_listing_categories c
        where c.parent_id is null and not c.is_leaf
          and (c.title = 'Damen' and p_audience in ('women', 'both')
            or c.title = 'Herren' and p_audience in ('men', 'both'))
        group by c.title having count(*) = 1
        order by c.title
    );
end;
$$;
revoke all on function public.sniper_vinted_audience_root_ids(text) from public, anon, authenticated;
grant execute on function public.sniper_vinted_audience_root_ids(text) to service_role;

create or replace function public.sniper_watchlist_source_keys(
    p_catalog_id integer, p_audience text, p_brand_id integer
)
returns text[] language sql stable security invoker set search_path = '' as $$
    select case
        when p_catalog_id is not null and p_catalog_id <> all(public.sniper_vinted_audience_root_ids('both'))
            then array['vinted-source|category|' || p_catalog_id::text]
        when p_brand_id is not null
            then array['vinted-source|brand|' || p_brand_id::text]
        else '{}'::text[]
    end;
$$;

create or replace function public.sniper_watchlist_source_keys(p_catalog_id integer, p_audience text)
returns text[] language sql stable security invoker set search_path = '' as $$
    select public.sniper_watchlist_source_keys(p_catalog_id, p_audience, null);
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
        raise exception 'Kein Zugriff auf diesen Arbeitsbereich.' using errcode = '42501';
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
            case
                when category.id is null then null
                when category.path = '' then category.title
                else category.path || ' > ' || category.title
            end as category_path
        from matched
        join public.sniper_listings as listing on listing.id = matched.listing_id
        left join public.vinted_listing_categories as category on category.id = listing.catalog_id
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

create or replace function public.sniper_protected_feed_listing_ids()
returns table (listing_id uuid)
language plpgsql stable security invoker set search_path = '' as $$
declare
    v_feed public.sniper_watchlists;
    v_source_ids uuid[];
    v_feed_query tsquery;
    v_saved_audience integer[];
    v_window_start timestamptz := now() - interval '3 days';
begin
    for v_feed in
        select feed.*
        from public.sniper_watchlists as feed
        join public.workspace_members as member
          on member.workspace_id = feed.workspace_id and member.user_id = feed.user_id
        join public.workspaces as workspace on workspace.id = feed.workspace_id
        where feed.is_active
          and workspace.archived_at is null
          and public.workspace_access_is_valid(workspace.id)
    loop
        select array_agg(query.id) into v_source_ids
        from public.sniper_queries as query
        where query.query_key = any(public.sniper_watchlist_source_keys(v_feed.catalog_id, v_feed.audience, v_feed.brand_id))
          and query.deleted_at is null;
        if v_source_ids is null or cardinality(v_source_ids) = 0 then
            continue;
        end if;
        v_feed_query := null;
        if nullif(btrim(v_feed.search_text), '') is not null then
            select string_agg(quote_literal(lexeme) || ':*', ' & ')::tsquery
            into v_feed_query
            from unnest(tsvector_to_array(to_tsvector('simple', v_feed.search_text))) as lexeme;
        end if;
        v_saved_audience := case when v_feed.audience is not null then public.sniper_vinted_audience_root_ids(v_feed.audience) end;

        return query
        with recursive category_tree(root_id, id) as (
            select root, root from unnest(array_remove(
                array[v_feed.catalog_id] || v_saved_audience, null)) as root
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
        )
        select listing.id
        from matched
        join public.sniper_listings as listing on listing.id = matched.listing_id
        where listing.first_seen_at >= v_window_start
          and not listing.is_initial_stock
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
        order by listing.first_seen_at desc, listing.id desc
        limit 100;
    end loop;
end;
$$;

-- Übernimmt nur lokale Nutzereinstellungen, keine Veröffentlichung bei Vinted.
create function public.marketplace_apply_vinted_listing_category_redirects()
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.marketplace_listing_drafts d
  set content = d.content || jsonb_build_object('categoryId', c.id, 'categoryLabel', c.full_title),
      revision = d.revision + 1, updated_at = clock_timestamp()
  from public.vinted_listing_category_redirects r
  join public.vinted_listing_categories c on c.id = r.target_id and c.is_leaf
  where d.deleted_at is null and d.content->'categoryId' = to_jsonb(r.old_id)
    and not exists (select 1 from public.marketplace_listing_jobs j where j.draft_id = d.id
      and j.state in ('queued', 'paused', 'claimed', 'writing', 'outcome_unknown'));

  update public.marketplace_listing_templates t
  set fields = t.fields || jsonb_build_object('categoryId', c.id, 'categoryLabel', c.full_title),
      revision = t.revision + 1, updated_at = clock_timestamp()
  from public.vinted_listing_category_redirects r
  join public.vinted_listing_categories c on c.id = r.target_id and c.is_leaf
  where t.fields->'categoryId' = to_jsonb(r.old_id);

  update public.marketplace_account_entries e
  set body = jsonb_set(e.body, '{listingContent}', e.body->'listingContent'
      || jsonb_build_object('categoryId', c.id, 'categoryLabel', c.full_title))
    || jsonb_build_object('listingProviderCategoryId',
      coalesce(e.body->'listingProviderCategoryId', e.body->'listingContent'->'categoryId'))
  from public.vinted_listing_category_redirects r
  join public.vinted_listing_categories c on c.id = r.target_id and c.is_leaf
  where e.kind = 'publication' and e.body->'listingContent'->'categoryId' = to_jsonb(r.old_id)
    and exists (select 1 from public.marketplace_connections m
      where m.workspace_id = e.workspace_id and m.id = e.connection_id and m.marketplace = 'vinted');

  -- Quellwechsel und Filterwechsel werden zusammen sichtbar. Alte Treffer und ihre
  -- Herkunft bleiben unverändert. Mehrere Feeds nutzen weiterhin dieselbe Quelle.
  perform public.lock_sniper_feed_changes();
  update public.sniper_watchlists f set catalog_id = r.target_id
  from public.vinted_listing_category_redirects r
  where f.catalog_id = r.old_id and r.target_id is not null;
  -- Bei weggefallener oder geteilter Kategorie bleiben die Filterwerte sichtbar,
  -- aber die alte Quelle wird bis zur Wahl einer gültigen Kategorie nicht mehr abgefragt.
  update public.sniper_watchlists f set is_active = false, started_at = null
  from public.vinted_listing_category_redirects r
  where f.catalog_id = r.old_id and r.target_id is null and f.is_active;
  perform public.ensure_sniper_feed_sources(array(
    select needed.key from public.sniper_needed_feed_sources needed
    where needed.key in (
      select key from public.vinted_listing_category_redirects r
      join public.sniper_watchlists f on f.catalog_id = r.target_id and f.is_active
      cross join lateral unnest(public.sniper_watchlist_source_keys(f.catalog_id, f.audience, f.brand_id)) as source(key)
      where r.target_id is not null
    ) and not exists (
      select 1 from public.sniper_queries q where q.query_key = needed.key
        and q.is_active and q.deleted_at is null
    )
  ));
end;
$$;
revoke all on function public.marketplace_apply_vinted_listing_category_redirects() from public, anon, authenticated;
grant execute on function public.marketplace_apply_vinted_listing_category_redirects() to service_role;

-- Der Kontoimport kann dieselbe Kategorie noch mit der letzten Anbieter-ID liefern.
create function public.marketplace_normalize_vinted_cached_category()
returns trigger language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id jsonb := new.body->'listingContent'->'categoryId';
  v_category public.vinted_listing_categories;
begin
  if new.kind <> 'publication' or jsonb_typeof(v_id) is distinct from 'number'
    or not pg_input_is_valid(v_id #>> '{}', 'integer')
    or not exists (select 1 from public.marketplace_connections m
      where m.workspace_id = new.workspace_id and m.id = new.connection_id and m.marketplace = 'vinted')
  then return new; end if;

  select c.* into v_category
  from public.vinted_listing_category_redirects r
  join public.vinted_listing_categories c on c.id = r.target_id and c.is_leaf
  where r.old_id = (v_id #>> '{}')::integer;
  if found then
    new.body := jsonb_set(new.body, '{listingContent}', new.body->'listingContent'
        || jsonb_build_object('categoryId', v_category.id, 'categoryLabel', v_category.full_title))
      || jsonb_build_object('listingProviderCategoryId', v_id);
  elsif tg_op = 'UPDATE' then
    if row(new.workspace_id, new.connection_id, new.external_id, v_id) is not distinct from
      row(old.workspace_id, old.connection_id, old.external_id, old.body->'listingContent'->'categoryId')
      and old.body ? 'listingProviderCategoryId' and not (new.body ? 'listingProviderCategoryId')
    then
      new.body := new.body || jsonb_build_object('listingProviderCategoryId', old.body->'listingProviderCategoryId');
    elsif v_id is distinct from old.body->'listingContent'->'categoryId'
      and new.body->'listingProviderCategoryId' is not distinct from old.body->'listingProviderCategoryId'
      and not exists (
        select 1 from public.vinted_listing_category_redirects r
        where to_jsonb(r.old_id) = old.body->'listingProviderCategoryId' and to_jsonb(r.target_id) = v_id
      )
    then
      new.body := new.body - 'listingProviderCategoryId';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.marketplace_normalize_vinted_cached_category() from public, anon, authenticated;
-- Läuft nach marketplace_preserve_listing_text, damit ein alter Teilimport nicht vorgeht.
create trigger marketplace_sync_cached_category
before insert or update of body on public.marketplace_account_entries
for each row execute function public.marketplace_normalize_vinted_cached_category();

create or replace function public.marketplace_cache_listing_content(
  p_workspace_id uuid, p_connection_id uuid, p_entry_id uuid,
  p_external_id text, p_content jsonb, p_photo_urls text[] default null
)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare
  v_content jsonb := p_content;
  v_previous jsonb;
  v_keep_size boolean := false;
begin
  if p_content is null or not public.marketplace_listing_content_valid(p_content) then
    return false;
  end if;
  if p_photo_urls is not null and (
    cardinality(p_photo_urls) not between 1 and 20 or exists (
      select 1 from unnest(p_photo_urls) as photo(url)
      where url is null or length(url) > 2000 or url !~ '^https://images[0-9]*\.vinted\.net/'
    ) or (select count(distinct url) from unnest(p_photo_urls) as photo(url)) <> cardinality(p_photo_urls)
  ) then
    return false;
  end if;
  -- Liefert Vinteds Formular kein Größenfeld (etwa bei älteren kombinierten Größen), kommt der
  -- Stand ohne Größe zurück. Bei gleicher Kategorie bleibt dann die bisher gespeicherte Größe.
  select e.body->'listingContent' into v_previous
  from public.marketplace_account_entries e
  where e.workspace_id = p_workspace_id and e.connection_id = p_connection_id
    and e.id = p_entry_id and e.kind = 'publication' and e.external_id = p_external_id;
  if jsonb_typeof(p_content->'sizeId') is distinct from 'number'
    and coalesce(p_content->>'sizeLabel', '') = ''
    and jsonb_typeof(v_previous) = 'object'
    and (v_previous->'categoryId' = p_content->'categoryId' or exists (
      select 1 from public.vinted_listing_category_redirects r
      where to_jsonb(r.old_id) = p_content->'categoryId' and to_jsonb(r.target_id) = v_previous->'categoryId'
    )) then
    v_keep_size := true;
    v_content := p_content || jsonb_build_object(
      'sizeId', coalesce(v_previous->'sizeId', 'null'::jsonb),
      'sizeLabel', coalesce(v_previous->>'sizeLabel', ''));
    if not public.marketplace_listing_content_valid(v_content) then
      v_content := p_content;
    end if;
  end if;
  if coalesce(length(btrim(p_content->>'title')), 0) = 0
    or coalesce(length(btrim(p_content->>'description')), 0) = 0
    or coalesce((p_content->>'priceCents')::numeric, 0) <= 0
    or p_content->>'categoryId' is null then
    return false;
  end if;
  update public.marketplace_account_entries e
  set body = e.body || jsonb_build_object(
    'listingContent', v_content,
    'listingDetailsReadAt', clock_timestamp(),
    'listingDetailsSourceUpdatedAt', null,
    'title', p_content->>'title',
    'text', p_content->>'description', 'textState', 'loaded',
    'price', (p_content->>'priceCents')::numeric / 100,
    'brand', nullif(p_content->>'brandLabel', ''),
    'size', coalesce(nullif(v_content->>'sizeLabel', ''),
      case when v_keep_size then e.body->>'size' end),
    'status', nullif(p_content->>'conditionLabel', '')
  ) || case when p_photo_urls is null then '{}'::jsonb else jsonb_build_object(
    'imageUrl', p_photo_urls[1], 'imageUrls', p_photo_urls, 'listingPhotosEdited', true
  ) end, observed_at = clock_timestamp()
  where e.workspace_id = p_workspace_id and e.connection_id = p_connection_id
    and e.id = p_entry_id and e.kind = 'publication' and e.external_id = p_external_id
    and exists(select 1 from public.marketplace_connections c
      where c.workspace_id = e.workspace_id and c.id = e.connection_id and c.marketplace = 'vinted');
  return found;
end;
$$;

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
