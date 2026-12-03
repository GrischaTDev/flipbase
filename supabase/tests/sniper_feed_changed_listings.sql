\set ON_ERROR_STOP on
begin;
select no_plan();

-- Ein Artikel, der beim ersten Fund nicht passte, erscheint nach einer Änderung von
-- Größe oder Preis im Feed – auch wenn seine Karte schon bereinigt wurde.
insert into auth.users(id,email) values
 ('c4070000-0000-4000-8000-000000000001','changed-listing-feed@example.test');
insert into public.workspaces(id,name) values ('c4070000-0000-4000-8000-000000000002','Geänderte Artikel');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('c4070000-0000-4000-8000-000000000002','c4070000-0000-4000-8000-000000000001','owner');
insert into public.vinted_listing_categories(id,parent_id,title,full_title,path,position,is_leaf,tree_observed_at) values
 (904070001,null,'Fleecejacken','Fleecejacken','',907,true,now());

create function pg_temp.workspace() returns uuid language sql immutable as $$
 select 'c4070000-0000-4000-8000-000000000002'::uuid
$$;
create function pg_temp.source() returns public.sniper_queries language sql stable as $$
 select * from public.sniper_queries where query_key = 'vinted-source|category|904070001'
$$;
create function pg_temp.item(p_id text, p_size text, p_price numeric, p_title text default 'Veste polaire The North Face')
returns jsonb language sql immutable as $$
 select jsonb_build_object('external_id',p_id,'title',p_title,'url','https://www.vinted.de/items/'||p_id,
   'image_urls',array['https://images.example.test/'||p_id||'.webp'],'item_price',p_price,'total_price',p_price+2,
   'currency','EUR','brand','The North Face','size',p_size,'condition','Sehr gut','is_hidden',false)
$$;
create function pg_temp.collect(p_items jsonb) returns jsonb language sql as $$
 select public.complete_sniper_search_filter_run((pg_temp.source()).id,(pg_temp.source()).filter_revision,
   (pg_temp.source()).request_cursor,p_items)
$$;
create function pg_temp.refresh(p_items jsonb, p_revision integer default null) returns integer language sql as $$
 select public.refresh_changed_sniper_listings((pg_temp.source()).id,
   coalesce(p_revision,(pg_temp.source()).filter_revision),p_items)
$$;
grant execute on function pg_temp.workspace(), pg_temp.source(), pg_temp.item(text,text,numeric,text),
  pg_temp.collect(jsonb), pg_temp.refresh(jsonb,integer) to service_role, authenticated;

select set_config('request.jwt.claim.sub','c4070000-0000-4000-8000-000000000001',true);
set local role authenticated;
select lives_ok($$select public.save_sniper_watchlist(pg_temp.workspace(),null,'Fleecejacke TNF',
  904070001,'The North Face',null,null,30,null,null,array['xxl'],2319)$$,'XXL-Feed bis 30 € gespeichert');
select lives_ok($$select public.set_sniper_watchlist_active(pg_temp.workspace(),
  (select id from public.sniper_watchlists where title='Fleecejacke TNF'),true)$$,'Feed gestartet');
reset role;
update public.sniper_watchlists set started_at = now() - interval '1 hour' where workspace_id = pg_temp.workspace();

create function pg_temp.feed_titles() returns text[] language sql stable as $$
 select coalesce(array_agg(regexp_replace(entry.item->>'url', '^.*/', '') order by entry.position), '{}')
 from jsonb_array_elements(public.sniper_feed_search(pg_temp.workspace(),
   (select id from public.sniper_watchlists where title='Fleecejacke TNF'),null,null,null,null,
   null,null,100,'',null,null,'{}',null,null)->'items') with ordinality as entry(item, position)
$$;
grant execute on function pg_temp.feed_titles() to authenticated;

set local role service_role;
select is((pg_temp.collect('[]')->>'seeded')::boolean,true,'Erster Abruf legt nur den Ausgangsstand fest');
select is((pg_temp.collect(jsonb_build_array(pg_temp.item('11076577840','L',35),pg_temp.item('11076577841','XXL',20)))->>'created')::integer,2,
 'Laufender Abruf speichert beide Artikel');
reset role;

update public.sniper_listings set first_seen_at = now() - interval '10 minutes' where external_id = '11076577841';
set local role authenticated;
select is(pg_temp.feed_titles(),array['11076577841'],'Zunächst passt nur der XXL-Artikel bis 30 €');
reset role;

-- Gespeicherte Karte: Größe und Preis werden geändert.
update public.sniper_listings set first_seen_at = now() - interval '5 minutes' where external_id = '11076577840';
set local role service_role;
select is(pg_temp.refresh(jsonb_build_array(pg_temp.item('11076577840','XXL',28.90))),1,'Geänderter Artikel wird neu eingereiht');
select is(pg_temp.refresh(jsonb_build_array(pg_temp.item('11076577840','XXL',28.90))),0,'Dieselbe Meldung reiht nicht erneut ein');
select is(pg_temp.refresh(jsonb_build_array(pg_temp.item('11076577840','XXL',28.90)),999),0,'Veraltete Filterrevision bleibt wirkungslos');
reset role;
select ok((select first_seen_at = now() and size = 'XXL' and item_price = 28.90
   from public.sniper_listings where external_id = '11076577840'),'Neue Angaben und neuer Fundzeitpunkt gespeichert');
set local role authenticated;
select is(pg_temp.feed_titles(),array['11076577840','11076577841'],'Geänderter Artikel steht oben im Feed');
reset role;

-- Bereits bereinigte Karte: Erst nach der 15-Minuten-Bereinigung passt der Preis.
update public.sniper_listings set first_seen_at = now() - interval '1 minute' where external_id = '11076577840';
set local role service_role;
select is((pg_temp.collect(jsonb_build_array(pg_temp.item('11076600000','XXL',45)))->>'created')::integer,1,'Zu teurer Artikel gespeichert');
reset role;
update public.sniper_listings set first_seen_at = now() - interval '30 minutes' where external_id = '11076600000';
select lives_ok('select public.sniper_purge_expired_listings()','Bereinigung entfernt die unpassende Karte');
select ok(not exists(select 1 from public.sniper_listings where external_id='11076600000')
   and exists(select 1 from public.sniper_recent_listing_keys where external_id='11076600000'),
 'Nur die Kennung des Artikels bleibt gemerkt');
set local role service_role;
select is((pg_temp.collect(jsonb_build_array(pg_temp.item('11076600000','XXL',25)))->>'created')::integer,0,
 'Der normale Abruf nimmt eine gemerkte Kennung weiterhin nicht neu auf');
select is(pg_temp.refresh(jsonb_build_array(pg_temp.item('11076600000','XXL',25))),1,'Preissenkung stellt die Karte wieder her');
reset role;
select ok(exists(select 1 from public.sniper_listings l join public.sniper_query_matches m on m.listing_id = l.id
   where l.external_id='11076600000' and l.catalog_id=904070001 and not l.is_initial_stock and not m.is_seed
     and m.query_id=(pg_temp.source()).id),'Wiederhergestellte Karte hat Kategorie und Quellzuordnung');
set local role authenticated;
select is(pg_temp.feed_titles(),array['11076600000','11076577840','11076577841'],'Wiederhergestellter Artikel erscheint oben im Feed');
reset role;

-- Titelregeln, unbekannte Artikel und Eingabegrenzen.
set local role service_role;
select is(pg_temp.refresh(jsonb_build_array(pg_temp.item('11099999999','XXL',10))),0,'Nie gesehener Artikel wird nicht angelegt');
select is(pg_temp.refresh('[]'),0,'Leere Meldung ändert nichts');
select throws_ok($$select pg_temp.refresh('{}')$$,'22023',null,'Kein Artikelpaket wird abgelehnt');
select throws_ok($$select pg_temp.refresh((select jsonb_agg(pg_temp.item(i::text,'M',10)) from generate_series(1,289) i))$$,
 '22023',null,'Mehr als 288 Artikel werden abgelehnt');
reset role;

set local role authenticated;
select throws_ok($$select public.refresh_changed_sniper_listings((pg_temp.source()).id,1,'[]')$$,'42501',null,
 'Nur der Abrufdienst darf Artikel neu einreihen');
reset role;

select * from finish();
rollback;
