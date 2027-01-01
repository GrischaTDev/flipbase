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
select n, '78100000-0000-4000-8000-000000000011', 781000, '78100000-0000-4000-8000-000000000011/781000/' || gen_random_uuid() || '.jpg',
  n || '.jpg', 'image/jpeg', 120, 'ready', '78100000-0000-4000-8000-000000000001'
from generate_series(78101, 78102) n;
insert into storage.objects(bucket_id, name, metadata)
select 'marketplace-listing-media', storage_path, '{"mimetype":"image/jpeg","size":120}'
from public.marketplace_listing_images where draft_id = 781000;
insert into public.marketplace_listing_photo_sources(workspace_id, connection_id, external_account_id, external_id, draft_id, images)
select workspace_id, connection_id, '781', n::text, id, public.marketplace_listing_draft_document(d)->'images'
from public.marketplace_listing_drafts d cross join generate_series(31, 32) n where d.id = 781000;

-- Ein Entwurf, zwei Inserate. Der unveränderliche Zuschnitt gehört nur zur bestätigten Veröffentlichung.
-- Test ausschließlich mit synthetischen Auftragsdaten, ohne die vom Import abhängigen Kategorieprüfungen.
delete from public.vinted_listing_categories;
insert into public.marketplace_listing_jobs(workspace_id, connection_id, draft_id, requested_by, request_id, request_hash,
  draft_revision, authorization_version, external_account_id, execution_mode, action, snapshot, state, external_id, provider_state, verified_at)
select workspace_id, connection_id, draft_id, '78100000-0000-4000-8000-000000000001', gen_random_uuid(), repeat('a',64),
  1, 1, '781', 'cloud', 'publish', jsonb_build_object('images', images, 'photoOptions',
    '{"resize":null,"crops":{"78101":{"x":0.1,"y":0,"width":0.8,"height":1,"rotation":90},
      "78102":{"x":0,"y":0,"width":1,"height":0.9,"rotation":0}}}'::jsonb), 'confirmed', '31', 'active', now()
from public.marketplace_listing_photo_sources where draft_id = 781000 and external_id = '31';
select is(public.marketplace_listing_job_document(j)->'coverCrop', j.snapshot#>'{photoOptions,crops,78101}',
  'Titelbild der Veröffentlichung nutzt den gesicherten Zuschnitt') from public.marketplace_listing_jobs j where draft_id=781000;
select is(public.marketplace_listing_source_options(s),null::jsonb,'Keine Übernahme beim anderen Inserat desselben Entwurfs')
  from public.marketplace_listing_photo_sources s where draft_id = 781000 and external_id = '32';
select is(public.marketplace_listing_photo_key('https://images1.vinted.net/t/' || repeat('x',33) || '/f800/123.jpeg'),
  public.marketplace_listing_photo_key('https://images2.vinted.net/tc/' || repeat('x',33) || '/f800/999.webp?s=' || repeat('a',40)),
  'Gleicher Vinted-Bildschlüssel trotz unterschiedlicher CDN-Größen, Dateinamen und Formate');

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

select ok(not has_function_privilege('anon', 'public.marketplace_reserve_listing_edit_image(uuid,uuid,uuid,text,text,bigint,jsonb,jsonb,text)', 'execute'), 'Keine anonymen Reservierungen');
select ok(not has_function_privilege('authenticated', 'public.marketplace_account_action_prepare_photos(uuid,uuid,uuid,bigint,uuid,jsonb)', 'execute'), 'Nur Worker hinterlegen Fotobelege');
select ok(not has_function_privilege('anon', 'public.marketplace_account_action_prepare_photos(uuid,uuid,uuid,bigint,uuid,jsonb)', 'execute'), 'Kein anonymer Zugriff auf Fotobelege');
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
select is(pg_temp.sources()#>>'{currentPhotoOptions,crops,78101,rotation}', '90', 'Titelbild zeigt den Zuschnitt ab Veröffentlichung');
select is(pg_temp.sources()#>'{draft,photoOptions}', pg_temp.sources()->'currentPhotoOptions', 'Ursprüngliche Fassung behält die Ausgabeoptionen');
create function pg_temp.crop(p_crop jsonb) returns jsonb language sql as $$
  select public.marketplace_reserve_listing_edit_image('78100000-0000-4000-8000-000000000011',
    '78100000-0000-4000-8000-000000000021', '78100000-0000-4000-8000-000000000031', 'neu.jpg', 'image/jpeg', 120, p_crop)
$$;
select throws_ok($$select pg_temp.crop('{"x":0.5,"y":0,"width":0.8,"height":1,"rotation":0}')$$, '22023', null, 'Kein Ausschnitt außerhalb der Bildgrenzen');
select throws_ok($$select pg_temp.crop('{"x":0,"y":0,"width":1,"height":1,"rotation":17}')$$, '22023', null, 'Keine ungültige Drehung');
insert into edits values ('new', pg_temp.crop('{"x":0,"y":0.1,"width":1,"height":0.8,"rotation":180}')),
  ('other', pg_temp.reserve('32')), ('cancelled', pg_temp.reserve());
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
select throws_ok($$select pg_temp.prepare(desired => '{78101,999}')$$, '42501', null, 'Fremde Zielkennung abgelehnt');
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

-- Bearbeiter und Inhaber sind verschiedene Personen. Nur der Dienst sieht den
-- vollständigen Beleg, und nur solange die Wirkung des Speicherns ungeklärt ist.
reset role;
insert into public.marketplace_browser_profiles(workspace_id, connection_id, provider_profile_id) values
  ('78100000-0000-4000-8000-000000000011', '78100000-0000-4000-8000-000000000021', 'photo-confirmation');
create function pg_temp.claim() returns jsonb language sql as $$
  select public.marketplace_browser_work_claim('78100000-0000-4000-8000-000000000041', 1, gen_random_uuid(), true)->'claim'
$$;
create function pg_temp.receipt(urls jsonb, token uuid default null) returns boolean language sql as $$
  select public.marketplace_account_action_prepare_photos((v->>'actionId')::uuid, coalesce(token, (v->>'claimToken')::uuid),
    (v->>'workerId')::uuid, (v->>'workerEpoch')::bigint, (v->>'runnerId')::uuid, urls) from edits where k='claim'
$$;
create function pg_temp.begin_write() returns boolean language sql as $$
  select public.marketplace_account_action_begin_write((v->>'actionId')::uuid, (v->>'claimToken')::uuid,
    (v->>'workerId')::uuid, (v->>'workerEpoch')::bigint, (v->>'runnerId')::uuid) from edits where k='claim'
$$;
set local role service_role;
select public.marketplace_worker_claim('78100000-0000-4000-8000-000000000041');
select public.marketplace_browser_capacity_report('78100000-0000-4000-8000-000000000041',1,2);
set local role authenticated;
select set_config('request.jwt.claim.sub','78100000-0000-4000-8000-000000000002',true);
insert into edits values ('admin', pg_temp.reserve());
insert into storage.objects(bucket_id, name, metadata, owner_id)
select 'marketplace-listing-media', v->>'storagePath', '{"mimetype":"image/jpeg","size":120}', '78100000-0000-4000-8000-000000000002'
from edits where k = 'admin';
insert into edits select 'action', public.marketplace_account_action_enqueue('78100000-0000-4000-8000-000000000011',
  '78100000-0000-4000-8000-000000000021',gen_random_uuid(),'listing_edit_intent',
  jsonb_build_object('entryId','78100000-0000-4000-8000-000000000031','intent',jsonb_build_object('photos',jsonb_build_object(
    'base', array['fb:78101','fb:78102'], 'desired', array['fb:78101','fb:78102'],
    'replacements',jsonb_build_object('fb:78101','fb:'||(v->>'id'))))))->'action' from edits where k='admin';
select is(v->>'coverStoragePath', (select v->>'storagePath' from edits where k='admin'), 'Laufende Aktion zeigt das ersetzte Titelbild') from edits where k='action';
select is(v->'coverCrop', 'null'::jsonb, 'Laufende Aktion schneidet die JPEG-Datei nicht doppelt zu') from edits where k='action';
set local role service_role;
insert into edits values ('claim',pg_temp.claim());
select is(public.marketplace_account_action_public(jsonb_populate_record(a,
  '{"payload":{"intent":{"photos":{"desired":["fb:78102"]}}},"state":"failed"}'))->>'canRetryPhotoEdit',
  'true', 'Eigene Umordnung vor dem Klick lässt sich wieder öffnen') from public.marketplace_account_actions a where kind='listing_edit_intent';
select is(public.marketplace_account_action_public(jsonb_populate_record(a,
  '{"payload":{"intent":{"photos":{"desired":["fb:78102"]}}}}'))#>>'{coverCrop,height}',
  '0.9', 'Umordnung zeigt den Zuschnitt des zukünftigen Titelbilds') from public.marketplace_account_actions a where kind='listing_edit_intent';
select set_config('request.jwt.claim.sub','78100000-0000-4000-8000-000000000001',true);
select is(public.marketplace_account_action_public(jsonb_populate_record(a,'{"state":"failed"}'))->>'canRetryPhotoEdit',
  'false', 'Andere Benutzer dürfen den lokalen Arbeitsstand nicht fortsetzen') from public.marketplace_account_actions a where kind='listing_edit_intent';
-- Ein zusätzliches Foto steht mit der Kennung seiner Datei direkt in der gewünschten Reihenfolge.
select is(public.marketplace_account_action_public(jsonb_populate_record(a, jsonb_build_object('payload',
  jsonb_set(a.payload, '{intent,photos}', jsonb_build_object('base', array['fb:78101','fb:78102'],
    'desired', array['fb:'||(e.v->>'id'),'fb:78101'])))))->>'coverStoragePath', e.v->>'storagePath',
  'Laufende Aktion zeigt ein zusätzliches Foto als Titelbild')
  from public.marketplace_account_actions a, edits e where a.kind='listing_edit_intent' and e.k='admin';
-- Der angenommene Auftrag ist unveränderlich; nur dieser Testfall tauscht ihn kurz aus.
reset role;
set local session_replication_role = replica;
update public.marketplace_listing_images set edit_crop='{}' where id=(select (v->>'id')::bigint from edits where k='admin');
insert into edits select 'payload', payload from public.marketplace_account_actions where kind='listing_edit_intent';
update public.marketplace_account_actions a set payload=jsonb_set(payload,'{intent,photos}',jsonb_build_object(
  'base',array['fb:78101','fb:78102'],'desired',array['fb:78102','fb:'||(e.v->>'id'),'fb:78101'])) from edits e
  where a.kind='listing_edit_intent' and e.k='admin';
set local session_replication_role = origin;
set local role service_role;
select ok(not pg_temp.receipt('["https://images1.vinted.net/b.jpg","https://images1.vinted.net/a.jpg","https://images1.vinted.net/c.jpg"]'),
  'Ein bisheriges Foto belegt kein zusätzliches');
select ok(pg_temp.receipt('["https://images1.vinted.net/b.jpg","https://images1.vinted.net/c.jpg","https://images1.vinted.net/a.jpg"]'),
  'Zusätzliches Foto ohne Ersetzung vor dem Klick sichern');
reset role;
set local session_replication_role = replica;
update public.marketplace_account_actions set payload=(select v from edits where k='payload') where kind='listing_edit_intent';
update public.marketplace_listing_images set edit_crop=null where id=(select (v->>'id')::bigint from edits where k='admin');
set local session_replication_role = origin;
set local role service_role;
insert into edits values ('proof', jsonb_build_array('id:' || repeat('x',33),'https://images1.vinted.net/b.jpg'));
select ok(not pg_temp.receipt(v, gen_random_uuid()),'Fremder Claim darf keinen Beleg hinterlegen') from edits where k='proof';
select ok(not pg_temp.receipt('["https://images1.vinted.net/c.jpg"]'),'Keine unvollständige Galerie');
select ok(not pg_temp.receipt('["https://images1.vinted.net/c.jpg?token=secret","https://images1.vinted.net/b.jpg"]'),'Keine fremden Parameter im privaten Beleg');
select ok(not pg_temp.receipt('["id:short","https://images1.vinted.net/b.jpg"]'),'Keine unvollständige Upload-ID');
select ok(not pg_temp.receipt('["https://images1.vinted.net/a.jpg","https://images1.vinted.net/b.jpg"]'),'Das unveränderte Original belegt keinen Ersatz');
select ok(not pg_temp.receipt('["https://images1.vinted.net/c.jpg","https://images1.vinted.net/d.jpg"]'),'Unberührte Position muss zur Basis passen');
select ok(pg_temp.receipt(jsonb_build_array('https://images1.vinted.net/c.jpg?s=' || repeat('a',40),
  'https://images1.vinted.net/b.jpg')),'Vollständige Galerie vor dem Klick sichern');
select is(prepared_photo_urls[1], 'https://images1.vinted.net/c.jpg','Signatur wird auch im privaten Beleg entfernt')
  from public.marketplace_account_actions where kind='listing_edit_intent';
reset role;
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
set local role service_role;
select ok(public.marketplace_account_action_retry((v->>'actionId')::uuid, (v->>'claimToken')::uuid,
  (v->>'workerId')::uuid, (v->>'workerEpoch')::bigint, (v->>'runnerId')::uuid, 'network'), 'Vor dem Klick ist ein neuer Versuch erlaubt') from edits where k='claim';
select is(prepared_photo_urls,null::text[],'Ein Folgeversuch übernimmt nie Belege aus einem früheren Browser')
  from public.marketplace_account_actions where kind='listing_edit_intent';
update edits set v=pg_temp.claim() where k='claim';
select ok(pg_temp.receipt(v),'Upload-ID und bestehende Bildadresse bilden einen privaten Beleg') from edits where k='proof';
select ok(pg_temp.begin_write(),'Speicherbeginn bestätigt');
select ok(not pg_temp.begin_write(),'Kein zweiter Speicherklick für dieselbe Bearbeitung');
select ok(not pg_temp.receipt('["https://images1.vinted.net/d.jpg","https://images1.vinted.net/b.jpg"]'),'Nach dem Klick bleibt der Beleg unverändert');
reset role;
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
set local role service_role;
select ok(public.marketplace_account_action_finish((v->>'actionId')::uuid, (v->>'claimToken')::uuid,
  (v->>'workerId')::uuid, (v->>'workerEpoch')::bigint, (v->>'runnerId')::uuid, 'outcome_unknown', '{"status":"unconfirmed"}'),
  'Fehlende Antwort nach dem Klick bleibt lesend nachprüfbar') from edits where k='claim';
set local role authenticated;
select is(position(repeat('x',33) in public.marketplace_account_action_read('78100000-0000-4000-8000-000000000011',
  '78100000-0000-4000-8000-000000000021',(v->>'id')::uuid)::text),0,'Öffentlicher Status enthält keinen privaten Beleg') from edits where k='action';
reset role;
create function pg_temp.photo_delay() returns interval language sql as $$
  select date_trunc('second', not_before-created_at+interval '0.5 seconds')
  from public.marketplace_account_actions where kind='outcome_reconcile' and state='queued'
    and reconciliation_action_id=(select (v->>'id')::uuid from edits where k='action')
$$;
create function pg_temp.unresolved_check() returns boolean language plpgsql as $$
declare v_claim jsonb;
begin
  update public.marketplace_account_actions set not_before=clock_timestamp()-interval '1 second'
    where kind='outcome_reconcile' and state='queued';
  v_claim:=pg_temp.claim();
  update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
  return public.marketplace_account_action_finish((v_claim->>'actionId')::uuid, (v_claim->>'claimToken')::uuid,
    (v_claim->>'workerId')::uuid, (v_claim->>'workerEpoch')::bigint, (v_claim->>'runnerId')::uuid, 'succeeded',
    jsonb_build_object('reconciledActionId',v_claim#>>'{reconciliationContext,actionId}','verifiedAt',clock_timestamp(),'resolution',null));
end;
$$;
select is(pg_temp.photo_delay(), interval '5 seconds','Erster Abgleich mit Beleg nach fünf Sekunden');
select is(pg_temp.claim(),null::jsonb,'Keine verfrühte Nachprüfung');
select ok(pg_temp.unresolved_check(),'Erster Abgleich noch offen');
select is(pg_temp.photo_delay(), interval '15 seconds','Zweiter Abgleich mit Beleg nach weiteren 15 Sekunden');
select ok(pg_temp.unresolved_check(),'Zweiter Abgleich noch offen');
select is(pg_temp.photo_delay(), interval '45 seconds','Letzter Abgleich mit Beleg nach weiteren 45 Sekunden');
update public.marketplace_account_actions set not_before=clock_timestamp()-interval '1 second' where kind='outcome_reconcile';
set local role service_role;
insert into edits values ('check',pg_temp.claim());
select is(v#>>'{reconciliationContext,userId}','78100000-0000-4000-8000-000000000002','Der Leseauftrag kennt den ursprünglichen Bearbeiter') from edits where k='check';
select is(v#>'{reconciliationContext,photoUrls}',(select v from edits where k='proof'),'Die Lesekontrolle kennt die vollständige Zielreihenfolge') from edits where k='check';
select is(v->>'userId','78100000-0000-4000-8000-000000000001','Die automatische Nachprüfung selbst bleibt an den Inhaber gebunden') from edits where k='check';
reset role;
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
set local role service_role;
select ok(public.marketplace_account_action_finish((v->>'actionId')::uuid, (v->>'claimToken')::uuid,
  (v->>'workerId')::uuid, (v->>'workerEpoch')::bigint, (v->>'runnerId')::uuid, 'succeeded',
  jsonb_build_object('reconciledActionId',v#>>'{reconciliationContext,actionId}','verifiedAt',clock_timestamp(),
    'resolution','failed','providerResult',jsonb_build_object('status','unchanged'))),
  'Die Nachprüfung erkennt eine unveränderte Galerie') from edits where k='check';
select is(prepared_photo_urls,null::text[],'Nach Auflösung wird der private Beleg gelöscht')
  from public.marketplace_account_actions where kind='listing_edit_intent';
select is((select current_images from public.marketplace_listing_photo_sources where draft_id=781000 and external_id='31'),
  null::jsonb, 'Fehlgeschlagene Bearbeitung überschreibt keine bestätigte Fassung');
reset role;
-- Altauftrag ohne Beleg und neu gemeldete Sperre vor der Aktualisierung der Kontopause.
insert into public.marketplace_account_actions(workspace_id, connection_id, requested_by, request_id, request_hash,
  kind, payload, external_account_id, provider_profile_id, is_write, state, prepared_photo_urls, error_code)
select a.workspace_id, a.connection_id, a.requested_by, gen_random_uuid(), a.request_hash,
  a.kind, a.payload, a.external_account_id, a.provider_profile_id, true, 'outcome_unknown',
  case when reason is not null then array['id:' || repeat('x',33)] end, reason
from public.marketplace_account_actions a cross join unnest(array[null,'rate_limited','challenge_required']) reason
where a.public_id=(select (v->>'id')::uuid from edits where k='action');
select public.marketplace_account_action_auto_reconcile(a) from public.marketplace_account_actions a
where kind='listing_edit_intent' and state='outcome_unknown';
select is(count(*)::int,3,'Ohne Beleg und bei Sperren bleibt die erste Wartezeit von einer Minute erhalten')
from public.marketplace_account_actions where kind='outcome_reconcile' and state='queued'
  and date_trunc('second', not_before-created_at+interval '0.5 seconds')=interval '1 minute';
set local role service_role;

select ok(not pg_temp.confirm(content => '{}'), 'Fehlende Inhaltsbestätigung lässt beide Stände unverändert');
select ok(not pg_temp.confirm('{https://images1.vinted.net/b.jpg,https://images1.vinted.net/c.jpg#token}'), 'Keine Fragmente in der Bestätigung');
select ok(not pg_temp.confirm('{https://images1.vinted.net/b.jpg,https://wrong.test/c.jpg}'), 'Keine fremden Hosts');
select ok(not pg_temp.confirm('{https://images1.vinted.net/b.jpg,https://images1.vinted.net/b.jpg}'), 'Keine doppelte Bildadresse');
select ok(not pg_temp.confirm('{https://images1.vinted.net/c.jpg,https://images1.vinted.net/b.jpg}'), 'Keine vertauschte Position bestätigen');
select ok(not pg_temp.confirm('{https://images1.vinted.net/b.jpg,https://images1.vinted.net/a.jpg}'), 'Das alte Foto ist kein bestätigter Ersatz');
select is((select state from public.marketplace_listing_images where id=(select (v->>'id')::bigint from edits where k='new')), 'pending', 'Upload wartet weiterhin auf die Bestätigung');
select is(public.marketplace_take_superseded_listing_images(),'{}'::text[],'Ohne Bestätigung ist kein Foto zur Löschung freigegeben');
select is((select to_jsonb(d) from public.marketplace_listing_drafts d where id=781000), (select v from edits where k='draft'), 'Ohne Bestätigung bleibt die Arbeitskopie unverändert');
select ok(pg_temp.confirm(), 'Bestätigte Fassung, Reihenfolge und Cache atomar übernehmen');
select is((select body->'imageUrls' from public.marketplace_account_entries where external_id='31' and connection_id='78100000-0000-4000-8000-000000000021'),
  '["https://images1.vinted.net/b.jpg","https://images1.vinted.net/c.jpg"]'::jsonb, 'Inhaltscache folgt der bestätigten Fassung');
select is((select image_ids[1]::text from public.marketplace_listing_drafts where id=781000), (select v->>'id' from edits where k='new'), 'Unveränderte Arbeitskopie nutzt dasselbe JPEG');
select is((select images#>>'{0,id}' from public.marketplace_listing_photo_sources where draft_id=781000 and external_id='32'),
  '78101','Das zweite Inserat desselben Entwurfs bleibt unverändert');
select is(public.marketplace_take_superseded_listing_images(),'{}'::text[],'Ein anderes Inserat schützt das gemeinsam genutzte Foto');
select throws_ok($$select pg_temp.confirm()$$, '40001', null, 'Veraltete Bestätigung überschreibt keine neuere Fassung');
select is(pg_temp.prepare('{}', array['78102',(select v->>'id' from edits where k='new')], array['78102'])->'providerUrls',
  '["https://images1.vinted.net/b.jpg","https://images1.vinted.net/c.jpg"]'::jsonb, 'Folgebearbeitung erhält die letzte bestätigte Reihenfolge');
reset role;

set local role authenticated;
select is(pg_temp.sources()#>>'{draft,images,0,id}', (select v->>'id' from edits where k='new'), 'Auch ein Relist verwendet das fertige JPEG');
select is(pg_temp.sources()#>>'{draft,images,1,id}', '78102', 'Zweites Original bleibt für Relists erhalten');
select is(pg_temp.sources()#>>'{currentImages,0,id}', '78102', 'Die Bearbeitung zeigt das richtige Titelbild');
select is(pg_temp.sources()#>>'{currentImages,1,id}', (select v->>'id' from edits where k='new'), 'Neue Fassung steht an der Zielposition');
select is(pg_temp.sources()#>>'{currentImages,1,storagePath}', (select v->>'storagePath' from edits where k='new'), 'Privater Pfad der bestätigten Fassung bleibt lesbar');
select ok(not (pg_temp.sources()#>'{currentImages,1}' ?| array['originalImageId','originalImage','originalCrop']),
  'Ein bestätigtes JPEG trägt weder eine zweite Bildreferenz noch einen erneuten Zuschnitt');
select is(pg_temp.sources()#>'{currentPhotoOptions,crops,78101}', null::jsonb, 'Kein doppelter Zuschnitt der JPEG-Fassung');
select is(pg_temp.sources()#>>'{currentPhotoOptions,crops,78102,height}', '0.9', 'Unveränderte Fotos behalten nach Umsortierung ihren Zuschnitt');
select is(pg_temp.sources()#>'{draft,photoOptions,crops,78101}',null::jsonb,'Der alte Zuschnitt wird auch beim Wiederverwenden entfernt');
select is(pg_temp.sources()#>>'{draft,photoOptions,crops,78102,height}', '0.9', 'Die übrigen Zuschnitte der Veröffentlichung bleiben erhalten');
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
select is(jsonb_array_length(pg_temp.sources()#>'{draft,images}'), 2, 'Entfernen aus der Galerie verändert die gesicherte Auswahl nicht');
insert into edits values ('again',pg_temp.crop('{"x":0,"y":0,"width":0.5,"height":1,"rotation":0}')),
  ('studio',pg_temp.reserve()), ('last',pg_temp.crop('{"x":0,"y":0,"width":1,"height":0.5,"rotation":0}'));
insert into storage.objects(bucket_id, name, metadata, owner_id)
select 'marketplace-listing-media', v->>'storagePath', '{"mimetype":"image/jpeg","size":120}', '78100000-0000-4000-8000-000000000001'
from edits where k in ('again','studio','last');
reset role;
create function pg_temp.replace_cover(previous_key text, next_key text) returns boolean language sql as $$
  select public.marketplace_confirm_listing_edit_photos('78100000-0000-4000-8000-000000000011',
    '78100000-0000-4000-8000-000000000021', '78100000-0000-4000-8000-000000000031',
    '31', '781', '78100000-0000-4000-8000-000000000001', array[a.v->>'id'], array[a.v->>'id'],
    jsonb_build_object(a.v->>'id', b.v->>'id'), array['https://images1.vinted.net/' || next_key || '.jpg'],
    (select v from edits where k='content')) from edits a, edits b where a.k=previous_key and b.k=next_key
$$;
set local role service_role;
select ok(pg_temp.replace_cover('new','again'),'Erneutes Zuschneiden ist möglich');
select is(current_images->0,images->0,'Auch der zweite Zuschnitt verwendet genau dieselbe Datei in beiden Ansichten')
  from public.marketplace_listing_photo_sources where draft_id=781000 and external_id='31';
select is(public.marketplace_take_superseded_listing_images(),array[v->>'storagePath'],'Die erste JPEG-Fassung ist jetzt entbehrlich') from edits where k='new';
select is(public.marketplace_listing_job_document(j)->>'coverStoragePath',(select v->>'storagePath' from edits where k='again'),
  'Historischer Auftrag zeigt den gespeicherten Zuschnitt') from public.marketplace_listing_jobs j where draft_id=781000;
select ok(pg_temp.replace_cover('again','studio'),'Studioeffekte ohne reinen Zuschnitt übernehmen');
select is(current_images#>'{0,originalImageId}',null::jsonb,'Studioeffekte erhalten keine Rückverknüpfung zum unbearbeiteten Original') from public.marketplace_listing_photo_sources where draft_id=781000 and external_id='31';
select is(images#>>'{0,id}',(select v->>'id' from edits where k='again'),'Reine Studioeffekte ersetzen die gesicherte Ausgangsfassung nicht')
  from public.marketplace_listing_photo_sources where draft_id=781000 and external_id='31';
select ok(pg_temp.replace_cover('studio','last'),'Die Studiofassung ist selbst wieder zuschneidbar');
set local role authenticated;
select is(pg_temp.sources()#>>'{currentImages,0,storagePath}', (select v->>'storagePath' from edits where k='last'),
  'Erneutes Öffnen zeigt das fertige JPEG mit eingebrannten Studioeffekten');
insert into edits values ('final',pg_temp.crop('{"x":0.1,"y":0,"width":0.9,"height":1,"rotation":90}'));
insert into storage.objects(bucket_id, name, metadata, owner_id)
select 'marketplace-listing-media', v->>'storagePath', '{"mimetype":"image/jpeg","size":120}', '78100000-0000-4000-8000-000000000001'
from edits where k='final';
reset role;

-- Eine frühere App-Version verknüpfte das aktuelle JPEG mit dessen Ausgangsdatei.
-- Ein neuer Zuschnitt darf eine inzwischen geänderte Arbeitskopie nicht mitschreiben.
update public.marketplace_listing_photo_sources
  set current_images=jsonb_build_array((current_images->0) || jsonb_build_object(
    'originalImageId',images#>>'{0,id}','originalImage',images->0,
    'originalCrop','{"x":0,"y":0,"width":1,"height":0.5,"rotation":0}'::jsonb))
where draft_id=781000 and external_id='31';
update public.marketplace_listing_drafts set revision=revision+1 where id=781000;
insert into edits select 'changed',to_jsonb(d) from public.marketplace_listing_drafts d where d.id=781000;
set local role service_role;
select ok(pg_temp.replace_cover('last','final'),'Erneutes Speichern ersetzt auch einen älteren reversiblen Zuschnitt');
select is((select to_jsonb(d) from public.marketplace_listing_drafts d where d.id=781000),(select v from edits where k='changed'),
  'Geänderter Entwurf bleibt samt Revision und Fotoauswahl unverändert');
select is(images#>>'{0,id}',(select v->>'id' from edits where k='final'),'Die gesicherte Fassung löst das früher verknüpfte Original ab')
  from public.marketplace_listing_photo_sources where draft_id=781000 and external_id='31';
select is(current_images#>'{0,originalImageId}',null::jsonb,'Neuer Zuschnitt übernimmt keine alte Rückverknüpfung')
  from public.marketplace_listing_photo_sources where draft_id=781000 and external_id='31';
select is((select count(*) from public.marketplace_listing_images i join edits e on i.id::text=e.v->>'id'
  where e.k in ('last','again') and i.superseded_at is not null),2::bigint,'Beide früheren Fassungen sind für die spätere Prüfung vorgemerkt');
select ok(v->>'storagePath'=any(public.marketplace_take_superseded_listing_images()),'Das ersetzte Alt-JPEG ohne Nutzer ist entbehrlich')
  from edits where k='last';
select ok(not(v->>'storagePath'=any(public.marketplace_take_superseded_listing_images())),'Der geänderte Entwurf schützt die verknüpfte Ausgangsdatei')
  from edits where k='again';
reset role;
-- Auch ein noch wartender Auftrag schützt das Bild unabhängig von der Entwurfsauswahl.
update public.marketplace_listing_drafts set image_ids=array[78102::bigint],revision=revision+1 where id=781000;
insert into public.marketplace_listing_jobs(workspace_id, connection_id, draft_id, requested_by, request_id, request_hash,
  draft_revision, authorization_version, external_account_id, execution_mode, action, snapshot)
select d.workspace_id,d.connection_id,d.id,d.created_by,gen_random_uuid(),repeat('b',64),d.revision,1,'781','cloud','publish',
  jsonb_build_object('images',jsonb_build_array(e.v))
from public.marketplace_listing_drafts d, edits e where d.id=781000 and e.k='again';
select ok(not(v->>'storagePath'=any(public.marketplace_take_superseded_listing_images())),'Aktiver Auftrag behält seine Quelle')
  from edits where k='again';
update public.marketplace_listing_jobs set state='cancelled' where draft_id=781000 and state='queued';
select ok(v->>'storagePath'=any(public.marketplace_take_superseded_listing_images()),'Nach Wegfall aller Verweise darf das Altbild entfernt werden')
  from edits where k='again';
reset role;
select * from finish();
rollback;
