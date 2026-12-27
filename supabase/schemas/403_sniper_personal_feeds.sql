-- Persönliche Feeds melden Bedarf an, gemeinsame Quellen erfüllen ihn.
-- Jeder Feed benötigt mindestens eine konkrete Unterkategorie oder eine Marke:
-- Ein Feed mit Unterkategorie liest aus der gemeinsamen Kategoriequelle; ein Feed
-- ohne Unterkategorie (oder mit Wurzelkategorie Damen/Herren) liest bei gesetzter
-- Marken-ID aus der gemeinsamen Markenquelle. Pauschale Hauptquellen entfallen.
-- Marke, Suchtext, Größe, Zustand und Preis filtert die Datenbank. Die Zahl der
-- Vinted-Abfragen hängt so von der Zahl der Quellen ab, nicht von der Zahl der
-- Nutzer oder Filter.
alter table public.sniper_watchlists
    add column user_id uuid references auth.users(id) on delete cascade,
    add column brand_id integer check (brand_id > 0),
    add column is_active boolean not null default false,
    add column started_at timestamptz,
    add constraint sniper_watchlist_active_valid check (
        (is_active and user_id is not null and started_at is not null)
        or (not is_active and started_at is null)
    ),
    add constraint sniper_watchlist_brand_named check (brand_id is null or brand is not null);

comment on table public.sniper_watchlists is 'Persönliche Vinted-Feeds je Benutzer und Arbeitsbereich. Aktive Feeds lesen aus gemeinsamen Kategorie- oder Markenquellen.';
create index sniper_watchlists_personal_idx on public.sniper_watchlists(user_id, workspace_id, created_at);
create index sniper_watchlists_active_source_idx on public.sniper_watchlists(catalog_id, audience, brand_id)
    where is_active;

-- Einstellungen des Feed-Betriebs. Genau eine Zeile; nur Plattform-Admins ändern sie.
create table public.sniper_feed_settings (
    id integer primary key default 1 check (id = 1),
    max_category_sources integer not null default 10 check (max_category_sources between 0 and 500),
    category_poll_interval_seconds integer not null default 5
        check (category_poll_interval_seconds between 5 and 3600),
    updated_at timestamptz not null default now(),
    updated_by uuid references auth.users(id) on delete set null
);
comment on table public.sniper_feed_settings is 'Systemweite Grenze und Takt der Vinted-Kategoriequellen. Eine Senkung beendet keine laufenden Quellen.';
insert into public.sniper_feed_settings(id) values (1) on conflict (id) do nothing;
alter table public.sniper_feed_settings enable row level security;
revoke all on public.sniper_feed_settings from public, anon, authenticated;
grant select on public.sniper_feed_settings to authenticated;
grant select on public.sniper_feed_settings to service_role;
create policy "Administration liest Feed-Einstellungen" on public.sniper_feed_settings
    for select to authenticated using ((select public.is_platform_operator()));

create function public.sniper_can_access_workspace(p_workspace_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
    select public.can_access_workspace(p_workspace_id) and exists (
        select 1 from public.workspaces where id = p_workspace_id and archived_at is null
    );
$$;
revoke all on function public.sniper_can_access_workspace(uuid) from public, anon, authenticated;
grant execute on function public.sniper_can_access_workspace(uuid) to authenticated;

drop policy "Mitglieder lesen Merkzettel" on public.sniper_watchlists;
create policy "Nutzer lesen eigene Feeds" on public.sniper_watchlists for select to authenticated
    using (user_id = (select auth.uid()) and public.sniper_can_access_workspace(workspace_id));

-- Nur der berechtigte Feed-Leseweg darf Karten bereitstellen.
drop policy "Angemeldete duerfen Angebote lesen" on public.sniper_listings;
revoke select on public.sniper_listings from authenticated;
revoke execute on function public.sniper_feed_bots(uuid), public.sniper_feed_categories(uuid),
    public.sniper_supported_brands(uuid), public.sniper_search_feed_brands(uuid,text)
    from authenticated;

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

-- Vinteds Verkaufsbaum führt Modeaccessoires (5496 ff.) sowie einzelne Gruppen wie Röcke (5523)
-- unter eigenen IDs, die im öffentlichen Suchkatalog (/catalog?catalog_ids=...) 0 Treffer liefern.
-- Diese Zuordnung übersetzt sie je gewählter Zielgruppe auf die funktionierenden Suchkatalog-IDs.
create table public.sniper_vinted_search_category_mappings (
    listing_catalog_id integer not null check (listing_catalog_id > 0),
    audience text check (audience in ('women', 'men', 'girls', 'boys')),
    search_catalog_id integer not null check (search_catalog_id > 0),
    search_category_path text not null,
    is_leaf boolean not null default true,
    unique nulls not distinct (listing_catalog_id, audience)
);
comment on table public.sniper_vinted_search_category_mappings is 'Übersetzt Vinted-Verkaufskategorien, die der öffentliche Suchkatalog nicht kennt (z. B. Modeaccessoires), je Zielgruppe auf die funktionierenden Suchkatalog-IDs.';
create index sniper_vinted_search_category_mappings_search_idx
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
    (5570, 'boys', 5622, 'Kinder > Jungs > Accessoires > Uhren', true);

-- Damen und Herren sind reine Zielgruppen und öffnen ohne Marke keine Quelle.
create function public.sniper_watchlist_source_keys(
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
revoke all on function public.sniper_watchlist_source_keys(integer, text, integer) from public, anon, authenticated;
grant execute on function public.sniper_watchlist_source_keys(integer, text, integer) to service_role;

create function public.sniper_watchlist_source_keys(p_catalog_id integer, p_audience text)
returns text[] language sql stable security invoker set search_path = '' as $$
    select public.sniper_watchlist_source_keys(p_catalog_id, p_audience, null);
$$;
revoke all on function public.sniper_watchlist_source_keys(integer, text) from public, anon, authenticated;
grant execute on function public.sniper_watchlist_source_keys(integer, text) to service_role;

-- Bedarf aller aktiven Feeds mit gültigem Zugang. Grundlage für Dienst, Grenze und Aufräumen.
create view public.sniper_needed_feed_sources with (security_invoker = true) as
select source.key, count(*)::integer as feed_count
from public.sniper_watchlists as feed
join public.workspace_members as member
  on member.workspace_id = feed.workspace_id and member.user_id = feed.user_id
join public.workspaces as workspace on workspace.id = feed.workspace_id
cross join lateral unnest(
    public.sniper_watchlist_source_keys(feed.catalog_id, feed.audience, feed.brand_id)
) as source(key)
where feed.is_active and workspace.archived_at is null
  and public.workspace_access_is_valid(workspace.id)
group by source.key;
comment on view public.sniper_needed_feed_sources is 'Quellschlüssel, die mindestens ein aktiver und zugangsberechtigter Feed braucht.';
revoke all on public.sniper_needed_feed_sources from public, anon, authenticated, service_role;
grant select on public.sniper_needed_feed_sources to service_role;

-- Mutationen sind selten. Ein gemeinsamer Transaktions-Lock hält Aktivieren,
-- Wechsel und letzte Abmeldung über Arbeitsbereiche hinweg zusammen.
create function public.lock_sniper_feed_changes()
returns void language sql volatile security invoker set search_path = '' as $$
    select pg_catalog.pg_advisory_xact_lock(403, 1);
$$;
revoke all on function public.lock_sniper_feed_changes() from public, anon, authenticated;
grant execute on function public.lock_sniper_feed_changes() to service_role;

-- Beendet Quellen, die kein aktiver Feed mehr braucht. Der Abrufzustand bleibt
-- erhalten, damit eine Wartezeit nach einer Vinted-Sperre nicht durch Neustart verfällt.
create function public.stop_unused_sniper_feed_sources()
returns void language sql volatile security definer set search_path = '' as $$
    update public.sniper_queries as query set is_active = false, updated_at = now()
    where query.is_active and query.query_key like 'vinted-source|%'
      and not exists (
          select 1 from public.sniper_needed_feed_sources as needed where needed.key = query.query_key
      );
$$;
revoke all on function public.stop_unused_sniper_feed_sources() from public, anon, authenticated;

create function public.stop_unused_sniper_feed_sources_after_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    perform public.stop_unused_sniper_feed_sources();
    return null;
end;
$$;
revoke all on function public.stop_unused_sniper_feed_sources_after_change() from public, anon, authenticated;
create trigger stop_unused_sniper_feed_sources after update of is_active, catalog_id, audience, brand_id or delete
    on public.sniper_watchlists for each statement
    execute function public.stop_unused_sniper_feed_sources_after_change();

create function public.stop_inaccessible_sniper_feeds()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    perform public.lock_sniper_feed_changes();
    if tg_table_name = 'workspace_members' then
        update public.sniper_watchlists set is_active = false, started_at = null
        where workspace_id = old.workspace_id and user_id = old.user_id and is_active;
    else
        update public.sniper_watchlists set is_active = false, started_at = null
        where workspace_id = new.id and is_active;
    end if;
    return null;
end;
$$;
revoke all on function public.stop_inaccessible_sniper_feeds() from public, anon, authenticated;
create trigger stop_removed_member_sniper_feeds after delete on public.workspace_members
    for each row execute function public.stop_inaccessible_sniper_feeds();
create trigger stop_archived_workspace_sniper_feeds after update of archived_at on public.workspaces
    for each row when (new.archived_at is not null and old.archived_at is null)
    execute function public.stop_inaccessible_sniper_feeds();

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

-- Legt fehlende Quellen an oder nimmt ruhende wieder auf. Neue Quellen sind sofort
-- fällig, reihen sich aber hinter bereits überfällige Quellen ein.
create function public.ensure_sniper_feed_sources(p_keys text[])
returns void language plpgsql volatile security definer set search_path = '' as $$
declare
    v_key text;
    v_kind text;
    v_target_id integer;
    v_brand_name text;
    v_interval integer;
    v_invalid_id uuid;
    v_invalid_revision integer;
begin
    select category_poll_interval_seconds * 1000 into v_interval
    from public.sniper_feed_settings where id = 1;
    foreach v_key in array p_keys loop
        v_kind := split_part(v_key, '|', 2);
        v_target_id := split_part(v_key, '|', 3)::integer;
        if v_kind = 'brand' then
            select min(btrim(brand)) into v_brand_name
            from public.sniper_watchlists
            where brand_id = v_target_id and nullif(btrim(brand), '') is not null;
            v_brand_name := coalesce(v_brand_name, 'Marke #' || v_target_id::text);
        else
            v_brand_name := null;
        end if;
        insert into public.sniper_queries (
            query_key, title, catalog_id, brand_id, brand_ids, brand_names,
            filter_format_version, poll_interval_ms, is_active, next_attempt_at
        ) values (
            v_key,
            case
                when v_kind = 'brand' then 'Vinted-Markenquelle'
                else 'Vinted-Kategoriequelle'
            end,
            case when v_kind = 'brand' then null else v_target_id end,
            case when v_kind = 'brand' then v_target_id end,
            case when v_kind = 'brand' then array[v_target_id] else '{}'::integer[] end,
            case when v_kind = 'brand' then array[v_brand_name] else '{}'::text[] end,
            1,
            coalesce(v_interval, 5000),
            true, now()
        ) on conflict (query_key) do nothing;
        -- Reaktivierung und Rücksetzung aus run_state = 'invalid' in einem Zug, damit
        -- stamp_sniper_filter_revision die Formularänderung (is_active/deleted_at) sieht.
        update public.sniper_queries
        set is_active = true,
            deleted_at = null,
            run_state = case when run_state = 'invalid' then 'ready' else run_state end,
            next_attempt_at = case
                when run_state = 'invalid' then now()
                else coalesce(next_attempt_at, now())
            end,
            last_error_kind = case when run_state = 'invalid' then null else last_error_kind end,
            last_error_message = case when run_state = 'invalid' then null else last_error_message end,
            poll_interval_ms = coalesce(v_interval, 5000),
            brand_names = case
                when v_kind = 'brand' and cardinality(brand_ids) = 1 then array[v_brand_name]
                else brand_names
            end,
            updated_at = now()
        where query_key = v_key and (not is_active or deleted_at is not null);
        -- Falls eine Quelle bereits aktiv war und dennoch auf invalid stand, gezielt freigeben.
        select id, filter_revision into v_invalid_id, v_invalid_revision
        from public.sniper_queries
        where query_key = v_key and run_state = 'invalid';
        if found then
            perform set_config('flipbase.sniper_run', v_invalid_id::text || ':' || v_invalid_revision::text, true);
            update public.sniper_queries
            set run_state = 'ready',
                next_attempt_at = now(),
                last_error_kind = null,
                last_error_message = null,
                updated_at = now()
            where id = v_invalid_id;
        end if;
    end loop;
end;
$$;
revoke all on function public.ensure_sniper_feed_sources(text[]) from public, anon, authenticated;

create function public.set_sniper_watchlist_active(p_workspace_id uuid, p_id uuid, p_active boolean)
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
revoke all on function public.set_sniper_watchlist_active(uuid,uuid,boolean) from public, anon, authenticated;
grant execute on function public.set_sniper_watchlist_active(uuid,uuid,boolean) to authenticated;

create function public.save_sniper_watchlist(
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
    -- Umstellen und neuer Beginn passieren im selben Commit. Fehler lassen den alten Feed laufen.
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
revoke all on function public.save_sniper_watchlist(uuid,uuid,text,integer,text,text,numeric,numeric,text,text,text[],integer)
    from public, anon, authenticated;
grant execute on function public.save_sniper_watchlist(uuid,uuid,text,integer,text,text,numeric,numeric,text,text,text[],integer)
    to authenticated;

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

create or replace function public.save_sniper_watchlist(
    p_workspace_id uuid, p_id uuid, p_title text, p_catalog_id integer,
    p_brand text, p_search_text text, p_price_from numeric, p_price_to numeric, p_condition text
)
returns uuid language sql security invoker set search_path = '' as $$
    select public.save_sniper_watchlist(p_workspace_id, p_id, p_title, p_catalog_id, p_brand,
        p_search_text, p_price_from, p_price_to, p_condition, null, '{}', null);
$$;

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

-- Nach Ablauf bleiben nur Kennungen zur Wiedererkennung im Katalog.
create table public.sniper_recent_listing_keys (
    marketplace text not null,
    external_id text not null,
    first_seen_at timestamptz not null,
    primary key (marketplace, external_id)
);
comment on table public.sniper_recent_listing_keys is 'Kompakte Kennungen abgelaufener Feed-Karten für die Wiedererkennung älterer Katalogtreffer.';
create index sniper_recent_listing_keys_expiry_idx on public.sniper_recent_listing_keys(first_seen_at);
alter table public.sniper_recent_listing_keys enable row level security;
revoke all on public.sniper_recent_listing_keys from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.sniper_recent_listing_keys to service_role;

create function public.ignore_expired_sniper_listing()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
    if exists (select 1 from public.sniper_recent_listing_keys
        where marketplace = new.marketplace and external_id = new.external_id
            and first_seen_at >= now() - interval '3 days') then
        return null;
    end if;
    return new;
end;
$$;
revoke all on function public.ignore_expired_sniper_listing() from public, anon, authenticated;
create trigger ignore_expired_sniper_listing before insert on public.sniper_listings
    for each row execute function public.ignore_expired_sniper_listing();

-- Schützt pro aktivem, zugangsberechtigtem Feed die bis zu 100 neuesten passenden Treffer
-- (bis maximal 3 Tage alt), damit kleine Nischen-Feeds nicht nach 15 Minuten geleert werden.
create function public.sniper_protected_feed_listing_ids()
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
revoke all on function public.sniper_protected_feed_listing_ids() from public, anon, authenticated;
grant execute on function public.sniper_protected_feed_listing_ids() to service_role;

create or replace function public.sniper_purge_expired_listings(p_batch_size integer default 1000)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
    v_deleted integer;
    v_protected uuid[];
begin
    if p_batch_size is null or p_batch_size not between 1 and 5000 then
        raise exception 'Die Paketgroesse muss zwischen 1 und 5000 liegen.' using errcode = '22023';
    end if;
    -- Zeitlich befristete Zugänge können auch ohne Änderung an einem Feed auslaufen.
    -- Die Feed-Sperre wird nur geholt, wenn tatsächlich ein Zugang abgelaufen ist.
    if exists (
        select 1 from (select distinct workspace_id from public.sniper_watchlists where is_active) as active
        where not public.workspace_access_is_valid(active.workspace_id)
    ) and pg_catalog.pg_try_advisory_xact_lock(403, 1) then
        update public.sniper_watchlists as feed
        set is_active = false, started_at = null
        from (
            select workspace_id from (
                select distinct workspace_id from public.sniper_watchlists where is_active
            ) as active_workspaces
            where not public.workspace_access_is_valid(workspace_id)
        ) as expired_workspaces
        where feed.workspace_id = expired_workspaces.workspace_id and feed.is_active;
    end if;
    -- Ruhende Quellen ohne Bedarf verschwinden nach einem Tag samt Zuordnungen.
    delete from public.sniper_queries
    where id in (
        select id from public.sniper_queries
        where query_key like 'vinted-source|%'
          and not is_active
          and updated_at < now() - interval '1 day'
        limit 100
    );
    select coalesce(array_agg(distinct listing_id), '{}') into v_protected
    from public.sniper_protected_feed_listing_ids();
    with expired as (
        select id from public.sniper_listings
        where first_seen_at < now() - interval '3 days'
           or (first_seen_at < now() - interval '15 minutes' and not (id = any(v_protected)))
        order by first_seen_at, id
        limit p_batch_size
        for update skip locked
    ), deleted as (
        delete from public.sniper_listings as listing using expired
        where listing.id = expired.id
        returning listing.marketplace, listing.external_id, listing.first_seen_at
    ), remembered as (
        insert into public.sniper_recent_listing_keys(marketplace, external_id, first_seen_at)
        select marketplace, external_id, first_seen_at from deleted
        where first_seen_at >= now() - interval '3 days'
        on conflict (marketplace, external_id) do nothing
    )
    select count(*)::integer into v_deleted from deleted;
    delete from public.sniper_recent_listing_keys as retained
    using (
        select marketplace, external_id from public.sniper_recent_listing_keys
        where first_seen_at < now() - interval '3 days'
        order by first_seen_at limit p_batch_size for update skip locked
    ) as expired_keys
    where retained.marketplace = expired_keys.marketplace and retained.external_id = expired_keys.external_id;
    return v_deleted;
end;
$$;
comment on function public.sniper_purge_expired_listings(integer) is
    'Entfernt nicht geschützte Feed-Karten nach 15 Minuten (und alle Karten nach 3 Tagen), behält pro aktivem Feed bis zu 100 Treffer sowie kompakte Kennungen drei Tage.';

-- Nur Arbeitsbereiche, deren aktive Feeds an der Quelle mit neuen Treffern hängen,
-- bekommen den Hinweis. Die frühere Fassung ohne Quelle benachrichtigte alle.
drop function public.sniper_notify_feed_updates();
create function public.sniper_notify_feed_updates(p_query_id uuid)
returns void language plpgsql volatile security invoker set search_path = '' as $$
declare
    v_key text;
    v_workspace_id uuid;
begin
    select query_key into v_key from public.sniper_queries where id = p_query_id;
    if v_key is null then return; end if;
    for v_workspace_id in
        select distinct feed.workspace_id from public.sniper_watchlists feed
        join public.workspaces workspace on workspace.id = feed.workspace_id
        where feed.is_active and workspace.archived_at is null
            and v_key = any(public.sniper_watchlist_source_keys(feed.catalog_id, feed.audience, feed.brand_id))
            and public.workspace_access_is_valid(workspace.id)
    loop
        perform realtime.send(jsonb_build_object('refresh', true), 'feed_updated',
            'workspace:' || v_workspace_id::text || ':sniper_feed', true);
    end loop;
end;
$$;
revoke all on function public.sniper_notify_feed_updates(uuid) from public, anon, authenticated;
grant execute on function public.sniper_notify_feed_updates(uuid) to service_role;

-- Eine gespeicherte Kennung existiert schon vor der späteren Kartenbereinigung.
-- Gleichzeitige Katalogabrufe können einen gerade entfernten Fund so nicht erneut anzeigen.
create function public.remember_sniper_listing_key()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
    insert into public.sniper_recent_listing_keys(marketplace, external_id, first_seen_at)
    values (new.marketplace, new.external_id, new.first_seen_at)
    on conflict (marketplace, external_id) do update set first_seen_at = excluded.first_seen_at
    where public.sniper_recent_listing_keys.first_seen_at < now() - interval '3 days';
    return null;
end;
$$;
revoke all on function public.remember_sniper_listing_key() from public, anon, authenticated;
create trigger remember_sniper_listing_key after insert on public.sniper_listings
    for each row execute function public.remember_sniper_listing_key();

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
revoke all on function public.refresh_changed_sniper_listings(uuid,integer,jsonb) from public, anon, authenticated;
grant execute on function public.refresh_changed_sniper_listings(uuid,integer,jsonb) to service_role;
comment on column public.sniper_listings.first_seen_at is 'Zeitpunkt, ab dem der Artikel mit seinen aktuellen Feed-Angaben bekannt ist: Erstfund oder letzte Änderung von Titel, Preis, Marke, Größe oder Zustand. Ordnet den Feed und die 15-Minuten-Bereinigung.';

create function public.lock_sniper_feed_deletion()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
    perform public.lock_sniper_feed_changes();
    return null;
end;
$$;
revoke all on function public.lock_sniper_feed_deletion() from public, anon, authenticated;
create trigger lock_sniper_feed_deletion before delete on public.sniper_watchlists
    for each statement execute function public.lock_sniper_feed_deletion();

-- Die Funktionen bleiben für alte Sammler-Fixtures verfügbar. Browser können
-- seit dem Wechsel keine administrativen Sammelaktionen auslösen.
revoke execute on function
    public.upsert_sniper_query(uuid,text,integer,integer,text),
    public.upsert_sniper_query(uuid,text,integer,integer,numeric,numeric,integer,text),
    public.save_sniper_search_filter(uuid,text,integer,jsonb,text[],text,integer,text,integer,text,numeric,numeric,text[]),
    public.set_sniper_query_active(uuid,boolean),
    public.reset_sniper_search_filter_results(uuid,integer),
    public.delete_sniper_query(uuid),
    public.sniper_query_listing_counts()
    from authenticated;

-- Quellen, die der Sammeldienst abrufen soll.
create view public.sniper_active_feed_sources with (security_invoker = true) as
select query.*
from public.sniper_queries as query
join public.sniper_needed_feed_sources as needed on needed.key = query.query_key
where query.marketplace = 'vinted' and query.is_active and query.deleted_at is null;
comment on view public.sniper_active_feed_sources is 'Kategorie- und Markenquellen mit mindestens einem aktiven und zugangsberechtigten Feed. Nur der Sammeldienst darf sie lesen.';
revoke all on public.sniper_active_feed_sources from public, anon, authenticated, service_role;
grant select on public.sniper_active_feed_sources to service_role;

-- Auslastung und Grenze für den Systemzustand.
create function public.sniper_feed_capacity()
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
revoke all on function public.sniper_feed_capacity() from public, anon, authenticated;
grant execute on function public.sniper_feed_capacity() to authenticated;

create function public.set_sniper_feed_settings(
    p_max_category_sources integer, p_category_poll_interval_seconds integer
)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
    if not (select public.is_platform_operator()) then
        raise exception 'Nur für die Plattform-Administration.' using errcode = '42501';
    end if;
    if p_max_category_sources is null or p_max_category_sources not between 0 and 500
        or p_category_poll_interval_seconds is null
        or p_category_poll_interval_seconds not between 5 and 3600 then
        raise exception 'Ungültige Feed-Einstellungen.' using errcode = '22023';
    end if;
    perform public.lock_sniper_feed_changes();
    update public.sniper_feed_settings
    set max_category_sources = p_max_category_sources,
        category_poll_interval_seconds = p_category_poll_interval_seconds,
        updated_at = now(), updated_by = (select auth.uid())
    where id = 1;
    update public.sniper_queries set poll_interval_ms = p_category_poll_interval_seconds * 1000, updated_at = now()
    where query_key like 'vinted-source|category|%' or query_key like 'vinted-source|brand|%';
end;
$$;
revoke all on function public.set_sniper_feed_settings(integer, integer) from public, anon, authenticated;
grant execute on function public.set_sniper_feed_settings(integer, integer) to authenticated;
