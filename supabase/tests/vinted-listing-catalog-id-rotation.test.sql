\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id,email) values ('54110000-0000-4000-8000-000000000001','rotation@example.test');
insert into public.workspaces(id,name) values ('54110000-0000-4000-8000-000000000002','Katalogwechsel');
insert into public.platform_operators(user_id) values ('54110000-0000-4000-8000-000000000001');
insert into public.workspace_members(workspace_id,user_id,role)
values ('54110000-0000-4000-8000-000000000002','54110000-0000-4000-8000-000000000001','owner');
insert into public.marketplace_connections(id,workspace_id,display_name,external_account_id,status)
values ('54110000-0000-4000-8000-000000000003','54110000-0000-4000-8000-000000000002','Vinted','77','connected');
delete from public.vinted_listing_categories;

create function pg_temp.rotation_tree(p_rotated boolean) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('id',id,'parentId',parent,'title',title,
    'fullTitle',title,'path','','position',0,'isLeaf',leaf))
  from (values
    (case when p_rotated then 900010 else 900000 end,null::integer,'Damen',false),
    (case when p_rotated then 900011 else 900001 end,case when p_rotated then 900010 else 900000 end,'Jacken',true),
    (case when p_rotated then 900012 else 900002 end,case when p_rotated then 900010 else 900000 end,'Schuhe',not p_rotated),
    (900003,case when p_rotated then 900010 else 900000 end,'Pullover',true),
    (900013,900012,'Stiefel',true),
    (900014,900012,'Sneaker',true),
    (900020,null,'Herren',false),
    (900021,900020,'Jacken',true),
    (case when p_rotated then 900016 else 900006 end,case when p_rotated then 900010 else 900000 end,'Taschen',true),
    (900017,900010,'Taschen',true)
  ) n(id,parent,title,leaf)
  where (p_rotated or id not in (900013,900014,900017))
$$;

set local role service_role;
select is(public.marketplace_save_vinted_listing_categories(now()-interval '1 minute',pg_temp.rotation_tree(false)),7,'Speichert Ausgangskatalog');
reset role;

insert into public.marketplace_listing_drafts(workspace_id,created_by,content)
select '54110000-0000-4000-8000-000000000002','54110000-0000-4000-8000-000000000001',
  jsonb_build_object('title',title,'categoryId',category,'sizeId',77)
from (values ('Eindeutig',900001),('Geteilt',900002),('Unverändert',900003),('Mehrdeutig',900006)) f(title,category);
insert into public.marketplace_listing_templates(workspace_id,created_by,name,fields)
values ('54110000-0000-4000-8000-000000000002','54110000-0000-4000-8000-000000000001','Jacken','{"categoryId":900001}');
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,body)
values ('54110000-0000-4000-8000-000000000002','54110000-0000-4000-8000-000000000003',
  'publication','123','{"listingContent":{"title":"Jacke","description":"Warm","priceCents":3000,"categoryId":900001,"sizeId":77}}');
select set_config('request.jwt.claim.sub','54110000-0000-4000-8000-000000000001',true);
set local role authenticated;
select public.save_sniper_watchlist('54110000-0000-4000-8000-000000000002',null,'Jacken',900001,
  null,null,null,null,null,null,'{}',null);
select public.set_sniper_watchlist_active('54110000-0000-4000-8000-000000000002',
  (select id from public.sniper_watchlists where title='Jacken'),true);
reset role;

set local role service_role;
select is(public.marketplace_save_vinted_listing_categories(now(),pg_temp.rotation_tree(true)),10,'Speichert neuen Katalog');
reset role;
select is((select content->>'categoryId' from public.marketplace_listing_drafts where content->>'title'='Eindeutig'),'900011','Gleicher Damen-Pfad zieht um, nicht zum gleichnamigen Herren-Eintrag');
select is((select revision from public.marketplace_listing_drafts where content->>'title'='Eindeutig'),2::bigint,'Offene Bearbeitung kann die neue Zuordnung nicht mit alter Revision überschreiben');
select is((select content->>'sizeId' from public.marketplace_listing_drafts where content->>'title'='Eindeutig'),'77','Andere Inseratwerte bleiben erhalten');
select is((select content->>'categoryId' from public.marketplace_listing_drafts where content->>'title'='Geteilt'),'900002','Eine Aufteilung wird nicht automatisch übernommen');
select is((select content->>'categoryId' from public.marketplace_listing_drafts where content->>'title'='Mehrdeutig'),'900006','Doppelte Zielpfade werden nicht geraten');
select is((select revision from public.marketplace_listing_drafts where content->>'title'='Unverändert'),1::bigint,'Weiterhin gültige Kategorie bleibt unverändert');
select is((select fields->>'categoryId' from public.marketplace_listing_templates where name='Jacken'),'900011','Inseratvorlage übernimmt neue ID');
select is((select body->'listingContent'->>'categoryId' from public.marketplace_account_entries where external_id='123'),'900011','Flipbase-Lesekopie nutzt neue ID');
select is((select body->>'listingProviderCategoryId' from public.marketplace_account_entries where external_id='123'),'900001','Vinteds ursprünglich gelesene ID bleibt nachvollziehbar');
select is((select catalog_id from public.sniper_watchlists where title='Jacken'),900011,'Gespeicherter Feed nutzt neue Kategorie');
select ok(exists(select 1 from public.sniper_queries where query_key='vinted-source|category|900011' and is_active),'Aktive Quelle zieht mit dem Feed um');
select ok(exists(select 1 from public.sniper_queries where query_key='vinted-source|category|900001' and not is_active),'Nicht mehr benötigte Quelle ist gestoppt');
set local role service_role;
select ok(public.marketplace_cache_listing_content('54110000-0000-4000-8000-000000000002',
  '54110000-0000-4000-8000-000000000003',
  (select id from public.marketplace_account_entries where external_id='123'),'123',
  '{"title":"Jacke","description":"Warm","priceCents":3000,"categoryId":900001}'),
  'Ein Anbieterabruf ohne Größe bleibt speicherbar');
reset role;
select is((select body->'listingContent'->>'sizeId' from public.marketplace_account_entries where external_id='123'),'77','Bei identischer Kategorie bleibt die Größe auch über einen ID-Wechsel erhalten');
set local role service_role;
update public.marketplace_account_entries set body = '{"listingContent":{"title":"Jacke","description":"Neu","priceCents":3000,"categoryId":900001}}'
where external_id='123';
reset role;
select is((select body->'listingContent'->>'categoryId' from public.marketplace_account_entries where external_id='123'),'900011','Späterer Kontoabgleich führt alte ID nicht wieder ein');
select is((select body->>'listingProviderCategoryId' from public.marketplace_account_entries where external_id='123'),'900001','Späterer Kontoabgleich erhält Vinteds Original-ID');
select is(public.sniper_watchlist_source_keys(900010,null,77),array['vinted-source|brand|77'],'Neue Damen-Wurzel bleibt eine reine Zielgruppe');
set local role service_role;
select is(public.marketplace_save_vinted_listing_categories(now()-interval '2 minutes',pg_temp.rotation_tree(false)),0,'Verspäteter alter Stand kann den Katalog nicht zurückdrehen');
reset role;
set local role authenticated;
select is((public.vinted_listing_catalog_status()->>'categoryIdsToReview')::integer,2,'Admin sieht ausschließlich nicht eindeutige Wechsel');
reset role;
set local role service_role;
select is(public.marketplace_save_vinted_listing_categories(now(),pg_temp.rotation_tree(true)),10,'Wiederholung ist möglich');
reset role;
select is((select revision from public.marketplace_listing_drafts where content->>'title'='Eindeutig'),2::bigint,'Wiederholung ändert die Revision nicht erneut');
select * from finish();
rollback;
