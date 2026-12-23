\set ON_ERROR_STOP on
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id, aud, role, email) values
  ('78100000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'editor@example.test'),
  ('78100000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'admin@example.test'),
  ('78100000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'other@example.test');
insert into public.platform_operators(user_id) values
  ('78100000-0000-4000-8000-000000000001'), ('78100000-0000-4000-8000-000000000002');
insert into public.workspaces(id, name) values ('78100000-0000-4000-8000-000000000011', 'Vinted-Fotos');
insert into public.workspace_members(workspace_id, user_id, role) values
  ('78100000-0000-4000-8000-000000000011', '78100000-0000-4000-8000-000000000001', 'owner'),
  ('78100000-0000-4000-8000-000000000011', '78100000-0000-4000-8000-000000000002', 'admin');
insert into public.marketplace_connections(id, workspace_id, display_name, external_account_id, status)
values ('78100000-0000-4000-8000-000000000021', '78100000-0000-4000-8000-000000000011', 'Vinted', '781', 'connected');
insert into public.marketplace_account_entries(id, workspace_id, connection_id, kind, external_id, body)
select ('78100000-0000-4000-8000-0000000000' || n)::uuid, '78100000-0000-4000-8000-000000000011',
  '78100000-0000-4000-8000-000000000021', 'publication', n::text,
  '{"title":"Jacke","imageUrls":["https://images1.vinted.net/a.jpg"],"publicationState":"active"}'
from generate_series(31, 33) n;
insert into public.marketplace_listing_drafts(id, workspace_id, connection_id, created_by, image_ids)
  overriding system value values (781000, '78100000-0000-4000-8000-000000000011',
    '78100000-0000-4000-8000-000000000021', '78100000-0000-4000-8000-000000000001', '{78101,78102}');
insert into public.marketplace_listing_images(id, workspace_id, draft_id, storage_path, file_name, mime_type, byte_size, state, created_by)
  overriding system value
select n, '78100000-0000-4000-8000-000000000011', 781000, '78100000-0000-4000-8000-000000000011/781000/' || n || '.jpg',
  n || '.jpg', 'image/jpeg', 120, 'ready', '78100000-0000-4000-8000-000000000001'
from generate_series(78101, 78102) n;
insert into storage.objects(bucket_id, name, metadata)
select 'marketplace-listing-media', storage_path, '{"mimetype":"image/jpeg","size":120}'
from public.marketplace_listing_images where draft_id = 781000;
insert into public.marketplace_listing_photo_sources(workspace_id, connection_id, external_account_id, external_id, draft_id, images)
select workspace_id, connection_id, '781', n::text, id, public.marketplace_listing_draft_document(d)->'images'
from public.marketplace_listing_drafts d cross join generate_series(31, 32) n where d.id = 781000;

create temporary table edits(k text primary key, v jsonb);
grant all on edits to authenticated, service_role;
insert into edits select 'draft', to_jsonb(d) from public.marketplace_listing_drafts d where d.id = 781000;
insert into edits values ('content', '{"title":"Jacke","description":"Neu","priceCents":3390,"currency":"EUR","categoryId":1841,"categoryLabel":"Jacken","brandId":40005,"brandLabel":"Silver","sizeId":207,"sizeLabel":"M","conditionId":2,"conditionLabel":"Sehr gut","colorIds":[27],"colorLabels":["Marineblau"],"materialIds":[303],"materialLabels":["Denim"],"packageSizeId":2,"attributes":{}}');

create function pg_temp.reserve(n text default '31', mime text default 'image/jpeg', bytes bigint default 120)
returns jsonb language sql as $$
  select public.marketplace_reserve_listing_edit_image('78100000-0000-4000-8000-000000000011',
    '78100000-0000-4000-8000-000000000021', ('78100000-0000-4000-8000-0000000000' || n)::uuid, 'neu.jpg', mime, bytes)
$$;
create function pg_temp.sources() returns jsonb language sql as $$
  select public.marketplace_read_listing_photo_sources('78100000-0000-4000-8000-000000000011',
    '78100000-0000-4000-8000-000000000021', array['31'])#>'{items,0}'
$$;
create function pg_temp.replacements(k_name text default 'new') returns jsonb language sql as $$
  select jsonb_build_object('78101', v->>'id') from edits where k = k_name
$$;
create function pg_temp.prepare(
  replacements jsonb default pg_temp.replacements(),
  base text[] default '{78101,78102}', desired text[] default '{78102,78101}',
  live_urls text[] default null, actor uuid default '78100000-0000-4000-8000-000000000001',
  account text default '781', external_id text default '31'
) returns jsonb language sql as $$
  select public.marketplace_listing_edit_photos('78100000-0000-4000-8000-000000000011',
    '78100000-0000-4000-8000-000000000021', '78100000-0000-4000-8000-000000000031',
    external_id, account, actor, base, desired, replacements, live_urls)
$$;
create function pg_temp.confirm(
  urls text[] default '{https://images1.vinted.net/b.jpg,https://images1.vinted.net/c.jpg}',
  content jsonb default null
) returns boolean language sql as $$
  select public.marketplace_confirm_listing_edit_photos('78100000-0000-4000-8000-000000000011',
    '78100000-0000-4000-8000-000000000021', '78100000-0000-4000-8000-000000000031',
    '31', '781', '78100000-0000-4000-8000-000000000001', '{78101,78102}', '{78102,78101}',
    pg_temp.replacements(), urls, coalesce(content, (select v from edits where k = 'content')))
$$;

select ok(not has_function_privilege('anon', 'public.marketplace_reserve_listing_edit_image(uuid,uuid,uuid,text,text,bigint)', 'execute'), 'Keine anonymen Reservierungen');
select ok(not has_function_privilege('authenticated', 'public.marketplace_listing_edit_photos(uuid,uuid,uuid,text,text,uuid,text[],text[],jsonb,text[])', 'execute'), 'Nur Worker lesen die gebundene Bildauswahl');
select ok(not has_function_privilege('authenticated', 'public.marketplace_confirm_listing_edit_photos(uuid,uuid,uuid,text,text,uuid,text[],text[],jsonb,text[],jsonb)', 'execute'), 'Nur Worker bestätigen Bilder');
set local role authenticated;
select set_config('request.jwt.claim.sub','78100000-0000-4000-8000-000000000003',true);
select throws_ok($$select pg_temp.reserve()$$, '42501', null, 'Fremder Arbeitsbereich abgelehnt');
select set_config('request.jwt.claim.sub','78100000-0000-4000-8000-000000000001',true);
select throws_ok($$select pg_temp.reserve('33')$$, '42501', null, 'Keine Bearbeitungsfassung ohne Originale');
select throws_ok($$select pg_temp.reserve(mime => 'image/png')$$, '22023', null, 'Nur JPEG erlaubt');
select throws_ok($$select pg_temp.reserve(bytes => 15728641)$$, '22023', null, 'Maximal 15 MiB');
select is(pg_temp.sources()->'currentImages', 'null'::jsonb, 'Unbearbeitete Veröffentlichung hat keine neue Fassung');
insert into edits values ('new', pg_temp.reserve()), ('other', pg_temp.reserve('32')), ('cancelled', pg_temp.reserve());
select is(public.marketplace_discard_listing_image(v->>'id'), v->>'storagePath', 'Abbruch gibt den reservierten Pfad zurück')
  from edits where k = 'cancelled';
select matches(v->>'storagePath', '^78100000-0000-4000-8000-000000000011/781000/[a-f0-9-]+\.jpg$', 'Privater Uploadpfad im ursprünglichen Entwurf')
  from edits where k = 'new';
reset role;
set local role service_role;
select throws_ok($$select pg_temp.prepare()$$, '42501', null, 'Keine Reservierung ohne passendes Objekt verwenden');
reset role;
set local role authenticated;
insert into storage.objects(bucket_id, name, metadata, owner_id)
select 'marketplace-listing-media', v->>'storagePath', '{"mimetype":"image/jpeg","size":120}', '78100000-0000-4000-8000-000000000001'
from edits where k in ('new','other');
select throws_ok($$select public.marketplace_commit_listing_image('781000',1,(select v->>'id' from edits where k='new'))$$,
  '42501', null, 'Die Bearbeitung darf nicht über den Entwurfsweg bestätigt werden');
reset role;

set local role service_role;
select throws_ok($$select pg_temp.prepare(actor => '78100000-0000-4000-8000-000000000003')$$, '42501', null, 'Auch der Dienst prüft die Berechtigung erneut');
select throws_ok($$select pg_temp.prepare(actor => '78100000-0000-4000-8000-000000000002')$$, '42501', null, 'Anderer Benutzer darf den Upload nicht übernehmen');
select throws_ok($$select pg_temp.prepare(account => '782')$$, '42501', null, 'Falsches Konto abgelehnt');
select throws_ok($$select pg_temp.prepare(external_id => '32')$$, '42501', null, 'Falscher Artikel abgelehnt');
select throws_ok($$select pg_temp.prepare(pg_temp.replacements('other'))$$, '42501', null, 'Gleicher Entwurf gibt keine fremde Veröffentlichung frei');
select throws_ok($$select pg_temp.prepare(base => '{78102,78101}')$$, '40001', null, 'Basis verlangt die tatsächliche Reihenfolge');
select throws_ok($$select pg_temp.prepare(desired => '{78101,78101}')$$, '22023', null, 'Doppelte Position abgelehnt');
select throws_ok($$select pg_temp.prepare(desired => '{78101,999}')$$, '22023', null, 'Fremde Zielkennung abgelehnt');
select throws_ok($$select pg_temp.prepare(desired => '{78102}')$$, '22023', null, 'Kein Ersatz für ein entferntes Bild');
select throws_ok($$select pg_temp.prepare('{"78101":4}')$$, '22023', null, 'Bildkennungen müssen Text bleiben');
select throws_ok($$select pg_temp.prepare('{"78101":"4","78102":"4"}')$$, '22023', null, 'Ein Upload darf nur einmal verwendet werden');
select throws_ok($$select pg_temp.prepare(live_urls => '{https://images1.vinted.net/a.jpg}')$$, '22023', null, 'Kein unvollständiger Online-Stand');
select throws_ok($$select pg_temp.prepare(live_urls => '{https://images1.vinted.net/b.jpg,https://images1.vinted.net/a.jpg}')$$, '40001', null, 'Kein Widerspruch zum bekannten Titelbild');
select throws_ok($$select pg_temp.prepare(live_urls => '{https://images1.vinted.net/a.jpg,https://images1.vinted.net/b.jpg?token=abc}')$$, '22023', null, 'Keine fremden Parameter speichern');
select is(pg_temp.prepare()->'providerUrls', '[]'::jsonb, 'Nachprüfung erfindet keine alte Zuordnung');
select ok(not pg_temp.confirm(), 'Keine Bestätigung ohne gesicherte Ausgangslage');
insert into edits values ('validated', pg_temp.prepare(live_urls => array[
  'https://images1.vinted.net/a.jpg?s=' || repeat('a',40), 'https://images1.vinted.net/b.jpg']));
select is(v#>>'{images,0,id}', '78101', 'Bisherige lokale Reihenfolge bleibt lesbar') from edits where k='validated';
select is(v#>>'{replacements,0,id}', (select v->>'id' from edits where k='new'), 'Nur angeforderte Ersatzdatei ausgegeben') from edits where k='validated';
select is(pg_temp.prepare()->'providerUrls', '["https://images1.vinted.net/a.jpg","https://images1.vinted.net/b.jpg"]'::jsonb, 'Basis überlebt ohne CDN-Signatur');
select is((select current_images from public.marketplace_listing_photo_sources where draft_id=781000 and external_id='31'),
  null::jsonb, 'Die vorbereitete Zuordnung allein ist noch keine Bearbeitung');
select throws_ok($$select pg_temp.prepare(live_urls => '{https://images1.vinted.net/a.jpg,https://images1.vinted.net/d.jpg}')$$,
  '40001', null, 'Eine abweichende Live-Liste ersetzt die gesicherte Basis nicht');
select ok(not pg_temp.confirm(content => '{}'), 'Fehlende Inhaltsbestätigung lässt beide Stände unverändert');
select ok(not pg_temp.confirm('{https://images1.vinted.net/b.jpg,https://images1.vinted.net/c.jpg#token}'), 'Keine Fragmente in der Bestätigung');
select ok(not pg_temp.confirm('{https://images1.vinted.net/b.jpg,https://wrong.test/c.jpg}'), 'Keine fremden Hosts');
select ok(not pg_temp.confirm('{https://images1.vinted.net/b.jpg,https://images1.vinted.net/b.jpg}'), 'Keine doppelte Bildadresse');
select ok(not pg_temp.confirm('{https://images1.vinted.net/c.jpg,https://images1.vinted.net/b.jpg}'), 'Keine vertauschte Position bestätigen');
select ok(not pg_temp.confirm('{https://images1.vinted.net/b.jpg,https://images1.vinted.net/a.jpg}'), 'Das alte Foto ist kein bestätigter Ersatz');
select is((select state from public.marketplace_listing_images where id=(select (v->>'id')::bigint from edits where k='new')), 'pending', 'Upload wartet weiterhin auf die Bestätigung');
select ok(pg_temp.confirm(), 'Bestätigte Fassung, Reihenfolge und Cache atomar übernehmen');
select is((select body->'imageUrls' from public.marketplace_account_entries where external_id='31' and connection_id='78100000-0000-4000-8000-000000000021'),
  '["https://images1.vinted.net/b.jpg","https://images1.vinted.net/c.jpg"]'::jsonb, 'Inhaltscache folgt der bestätigten Fassung');
select is((select to_jsonb(d) from public.marketplace_listing_drafts d where id=781000), (select v from edits where k='draft'), 'Entwurf inklusive Revision bleibt unverändert');
select throws_ok($$select pg_temp.confirm()$$, '40001', null, 'Veraltete Bestätigung überschreibt keine neuere Fassung');
select is(pg_temp.prepare('{}', array['78102',(select v->>'id' from edits where k='new')], array['78102'])->'providerUrls',
  '["https://images1.vinted.net/b.jpg","https://images1.vinted.net/c.jpg"]'::jsonb, 'Folgebearbeitung erhält die letzte bestätigte Reihenfolge');
reset role;

set local role authenticated;
select is(pg_temp.sources()#>>'{draft,images,0,id}', '78101', 'Erstes Original bleibt für Relists erhalten');
select is(pg_temp.sources()#>>'{draft,images,1,id}', '78102', 'Zweites Original bleibt für Relists erhalten');
select is(pg_temp.sources()#>>'{currentImages,0,id}', '78102', 'Die Bearbeitung zeigt das richtige Titelbild');
select is(pg_temp.sources()#>>'{currentImages,1,id}', (select v->>'id' from edits where k='new'), 'Neue Fassung steht an der Zielposition');
select is(pg_temp.sources()#>>'{currentImages,1,storagePath}', (select v->>'storagePath' from edits where k='new'), 'Privater Pfad der bestätigten Fassung bleibt lesbar');
select throws_ok($$select public.marketplace_discard_listing_image((select v->>'id' from edits where k='new'))$$, '22023', null, 'Bestätigtes Foto kann nicht mehr verworfen werden');
reset role;

set local role service_role;
select ok(public.marketplace_confirm_listing_edit_photos('78100000-0000-4000-8000-000000000011',
  '78100000-0000-4000-8000-000000000021', '78100000-0000-4000-8000-000000000031',
  '31', '781', '78100000-0000-4000-8000-000000000001',
  array['78102',(select v->>'id' from edits where k='new')], array[(select v->>'id' from edits where k='new')],
  '{}', array['https://images1.vinted.net/c.jpg'], (select v from edits where k='content')),
  'Folgebearbeitung entfernt ein Foto ohne zusätzlichen Upload');
reset role;
set local role authenticated;
select is(jsonb_array_length(pg_temp.sources()->'currentImages'), 1, 'Nur die gewünschte Fassung bleibt im Editor');
select is(jsonb_array_length(pg_temp.sources()#>'{draft,images}'), 2, 'Beide ursprünglichen Bilder sind weiterhin gesichert');
reset role;
select * from finish();
rollback;
