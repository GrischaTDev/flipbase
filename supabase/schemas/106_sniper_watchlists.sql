-- Nutzerfilter laufen ausschliesslich auf dem gemeinsamen Artikelbestand.
create table public.sniper_watchlists (
    id uuid primary key default gen_random_uuid(),
    workspace_id uuid not null references public.workspaces(id) on delete cascade,
    title text not null check (length(btrim(title)) between 1 and 100),
    catalog_id integer,
    brand text,
    search_text text,
    price_from numeric(12, 2),
    price_to numeric(12, 2),
    condition text,
    created_at timestamptz not null default now(),
    legacy_brand_id integer,
    audience text check (audience in ('women', 'men', 'girls', 'boys', 'both')),
    sizes text[] not null default '{}' check (
        cardinality(sizes) <= 7
        and sizes <@ array['xs', 's', 'm', 'l', 'xl', 'xxl', '3xl']
    ),
    constraint sniper_watchlists_price_range check (
        (price_from is null or (price_from >= 0 and price_from < 'Infinity'::numeric))
        and (price_to is null or (price_to >= 0 and price_to < 'Infinity'::numeric))
        and (price_from is null or price_to is null or price_from <= price_to)
    )
);
comment on table public.sniper_watchlists is 'Persoenliche Suchkriterien eines Arbeitsbereichs; erzeugen keine Marktplatzanfragen.';
create index idx_sniper_watchlists_workspace on public.sniper_watchlists(workspace_id);
alter table public.sniper_watchlists enable row level security;
revoke all on public.sniper_watchlists from public, anon, authenticated;
grant select on public.sniper_watchlists to authenticated;
grant all on public.sniper_watchlists to service_role;
create policy "Mitglieder lesen Merkzettel" on public.sniper_watchlists
    for select to authenticated using (public.is_workspace_member(workspace_id));

-- Feste technische Kontingente begrenzen die Filter je Arbeitsbereich; keine Lizenzstufen.
create or replace function public.enforce_sniper_watchlist_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    if tg_op = 'INSERT' and (select count(*) from public.sniper_watchlists
        where workspace_id = new.workspace_id and user_id = new.user_id) >= 100 then
        raise exception 'Du kannst höchstens 100 Feeds speichern.' using errcode = '54000';
    end if;
    return new;
end;
$$;
revoke all on function public.enforce_sniper_watchlist_limit() from public, anon, authenticated;
create trigger enforce_sniper_watchlist_limit before insert or update on public.sniper_watchlists
    for each row execute function public.enforce_sniper_watchlist_limit();

create index idx_sniper_listings_catalog on public.sniper_listings(catalog_id, first_seen_at desc, id desc);
create index idx_sniper_listings_feed on public.sniper_listings(first_seen_at desc, id desc);
create index idx_sniper_listings_category_source on public.sniper_listings(catalog_source_query_id);
comment on column public.sniper_listings.catalog_id is 'Erste bekannte Blattkategorie, bei spaeterer Entdeckung aus Kategorieauftrag ergaenzt.';
comment on column public.sniper_listings.catalog_source_query_id is 'Auftrag, der die erste bekannte Kategorie geliefert hat; dessen Preislimit gilt fuer den Vergleich.';

create or replace function public.save_sniper_watchlist(
    p_workspace_id uuid, p_id uuid, p_title text, p_catalog_id integer,
    p_brand text, p_search_text text, p_price_from numeric, p_price_to numeric, p_condition text
)
returns uuid language sql security invoker set search_path = '' as $$
    select public.save_sniper_watchlist(p_workspace_id, p_id, p_title, p_catalog_id, p_brand,
        p_search_text, p_price_from, p_price_to, p_condition, null, '{}', null);
$$;
revoke all on function public.save_sniper_watchlist(uuid,uuid,text,integer,text,text,numeric,numeric,text) from public, anon;
grant execute on function public.save_sniper_watchlist(uuid,uuid,text,integer,text,text,numeric,numeric,text) to authenticated;

create or replace function public.delete_sniper_watchlist(p_workspace_id uuid, p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_user uuid := (select auth.uid());
begin
    if v_user is null or not public.sniper_can_access_workspace(p_workspace_id) then
        raise exception 'Kein Zugriff auf dieses Konto.' using errcode = '42501';
    end if;
    perform public.lock_sniper_feed_changes();
    delete from public.sniper_watchlists where id = p_id and workspace_id = p_workspace_id and user_id = v_user;
    if not found then raise exception 'Feed nicht gefunden.' using errcode = '42501'; end if;
end;
$$;
revoke all on function public.delete_sniper_watchlist(uuid,uuid) from public, anon;
grant execute on function public.delete_sniper_watchlist(uuid,uuid) to authenticated;

-- Zugeordnete Artikel zählen für jeden passenden Filter; ältere Herkunft bleibt gültig.
create or replace function public.record_sniper_listing_category(p_query_id uuid, p_external_ids text[])
returns void language plpgsql security invoker set search_path = '' as $$
begin
    if cardinality(p_external_ids) > 288 then
        raise exception 'Zu viele Artikel in einem Paket.' using errcode = '22023';
    end if;
    update public.sniper_listings as listing
    set catalog_id = query.catalog_id, catalog_source_query_id = query.id
    from public.sniper_queries as query
    where query.id = p_query_id and query.catalog_id is not null
      and listing.catalog_id is null and listing.marketplace = query.marketplace
      and listing.external_id = any(p_external_ids);
end;
$$;
revoke all on function public.record_sniper_listing_category(uuid, text[]) from public, anon, authenticated, service_role;
grant execute on function public.record_sniper_listing_category(uuid, text[]) to service_role;

create or replace function public.sniper_watchlist_matches(p_watchlist public.sniper_watchlists, p_listing public.sniper_listings)
returns boolean language sql stable security invoker set search_path = '' as $$
    select (p_watchlist.catalog_id is null or p_watchlist.catalog_id = p_listing.catalog_id)
       and public.sniper_watchlist_matches_criteria(p_watchlist, p_listing);
$$;
revoke all on function public.sniper_watchlist_matches(public.sniper_watchlists, public.sniper_listings) from public, anon, authenticated, service_role;
grant execute on function public.sniper_watchlist_matches(public.sniper_watchlists, public.sniper_listings) to service_role;
