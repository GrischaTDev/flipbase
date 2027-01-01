\set ON_ERROR_STOP on
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id, aud, role, email) values
  ('78200000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'look@example.test');
insert into public.platform_operators(user_id) values ('78200000-0000-4000-8000-000000000001');
insert into public.workspaces(id, name) values ('78200000-0000-4000-8000-000000000011', 'Vinted-Optik');
insert into public.workspace_members(workspace_id, user_id, role) values
  ('78200000-0000-4000-8000-000000000011', '78200000-0000-4000-8000-000000000001', 'owner');
insert into public.marketplace_connections(id, workspace_id, display_name, external_account_id, status)
values ('78200000-0000-4000-8000-000000000021', '78200000-0000-4000-8000-000000000011', 'Vinted', '782', 'connected');
insert into public.marketplace_account_entries(id, workspace_id, connection_id, kind, external_id, body)
values ('78200000-0000-4000-8000-000000000031', '78200000-0000-4000-8000-000000000011',
  '78200000-0000-4000-8000-000000000021', 'publication', '31',
  '{"title":"Jacke","imageUrls":["https://images1.vinted.net/a.jpg"],"publicationState":"active"}');
insert into public.marketplace_listing_drafts(id, workspace_id, connection_id, created_by, image_ids)
  overriding system value values (782000, '78200000-0000-4000-8000-000000000011',
    '78200000-0000-4000-8000-000000000021', '78200000-0000-4000-8000-000000000001', '{78201,78202,78203}');
insert into public.marketplace_listing_images(id, workspace_id, draft_id, storage_path, file_name, mime_type, byte_size, state, created_by)
  overriding system value
select n, '78200000-0000-4000-8000-000000000011', 782000, '78200000-0000-4000-8000-000000000011/782000/' || gen_random_uuid() || '.jpg',
  n || '.jpg', 'image/jpeg', 120, 'ready', '78200000-0000-4000-8000-000000000001'
from generate_series(78201, 78203) n;
insert into storage.objects(bucket_id, name, metadata)
select 'marketplace-listing-media', storage_path, '{"mimetype":"image/jpeg","size":120}'
from public.marketplace_listing_images where draft_id = 782000;
insert into public.marketplace_listing_photo_sources(workspace_id, connection_id, external_account_id, external_id, draft_id, images,
  current_provider_urls, saved_photo_options)
select workspace_id, connection_id, '782', '31', id, public.marketplace_listing_draft_document(d)->'images',
  array['https://images1.vinted.net/a.jpg','https://images1.vinted.net/b.jpg','https://images1.vinted.net/c.jpg'],
  '{"resize":1600,"filter":"lighter","crops":{"78202":{"x":0,"y":0,"width":1,"height":0.9,"rotation":0}}}'
from public.marketplace_listing_drafts d where d.id = 782000;

create temporary table staged(k text primary key, v jsonb);
grant all on staged to authenticated, service_role;
create function pg_temp.adjust(exposure int, tint int default null) returns jsonb language sql as $$
  select jsonb_build_object('exposure',exposure,'contrast',0,'warmth',-4,'saturation',0,'sharpness',0,'denoise',0,'straighten',0,'flipX',false)
    || case when tint is null then '{}'::jsonb else jsonb_build_object('tint',tint) end
$$;
create function pg_temp.reserve(p_look jsonb default null, p_crop jsonb default null, p_original text default null)
returns jsonb language sql as $$
  select public.marketplace_reserve_listing_edit_image('78200000-0000-4000-8000-000000000011',
    '78200000-0000-4000-8000-000000000021', '78200000-0000-4000-8000-000000000031', 'neu.jpg', 'image/jpeg', 120,
    p_crop, p_look, p_original)
$$;
create function pg_temp.upload(p_key text) returns void language sql as $$
  insert into storage.objects(bucket_id, name, metadata, owner_id)
  select 'marketplace-listing-media', v->>'storagePath', '{"mimetype":"image/jpeg","size":120}', '78200000-0000-4000-8000-000000000001'
  from staged where k = p_key
$$;
create function pg_temp.confirm(base text[], desired text[], replacements jsonb, urls text[]) returns boolean language sql as $$
  select public.marketplace_confirm_listing_edit_photos('78200000-0000-4000-8000-000000000011',
    '78200000-0000-4000-8000-000000000021', '78200000-0000-4000-8000-000000000031', '31', '782',
    '78200000-0000-4000-8000-000000000001', base, desired, replacements, urls,
    '{"title":"Jacke","description":"Neu","priceCents":3390,"currency":"EUR","categoryId":1841,"categoryLabel":"Jacken","brandId":40005,"brandLabel":"Silver","sizeId":207,"sizeLabel":"M","conditionId":2,"conditionLabel":"Sehr gut","colorIds":[27],"colorLabels":["Marineblau"],"materialIds":[303],"materialLabels":["Denim"],"packageSizeId":2,"attributes":{}}')
$$;
create function pg_temp.source() returns jsonb language sql as $$
  select public.marketplace_read_listing_photo_sources('78200000-0000-4000-8000-000000000011',
    '78200000-0000-4000-8000-000000000021', array['31'])#>'{items,0}'
$$;

-- Die Tönung ist freiwillig, damit bereits gespeicherte Einstellungen gültig bleiben.
select ok(public.marketplace_listing_photo_adjustment_valid(pg_temp.adjust(5)), 'Einstellungen ohne Tönung bleiben gültig');
select ok(public.marketplace_listing_photo_adjustment_valid(pg_temp.adjust(5,-50)), 'Tönung bis zur Reglergrenze');
select ok(not public.marketplace_listing_photo_adjustment_valid(pg_temp.adjust(5,51)), 'Keine Tönung außerhalb des Reglers');
select ok(not public.marketplace_listing_photo_adjustment_valid(pg_temp.adjust(5) || '{"tint":"5"}'), 'Tönung muss eine Zahl sein');
select ok(not public.marketplace_listing_photo_adjustment_valid(pg_temp.adjust(5) || '{"tint":null}'), 'Keine leere Tönung');
select ok(not public.marketplace_listing_photo_adjustment_valid(pg_temp.adjust(5) || '{"tint":1.5}'), 'Nur ganze Reglerschritte');
select ok(not public.marketplace_listing_photo_adjustment_valid(pg_temp.adjust(5) || '{"hue":5}'), 'Keine unbekannten Regler');
select ok(not public.marketplace_listing_photo_adjustment_valid(pg_temp.adjust(5) - 'warmth'), 'Die übrigen Regler bleiben Pflicht');
select ok(not public.marketplace_listing_photo_adjustment_valid(null), 'Fehlende Einstellungen sind ungültig');
select ok(not has_function_privilege('anon', 'public.marketplace_listing_photo_adjustment_valid(jsonb)', 'execute'), 'Keine anonyme Prüfung');
select ok(not has_function_privilege('service_role', 'public.marketplace_apply_listing_look(public.marketplace_listing_photo_sources,text[],jsonb)', 'execute'), 'Einstellungen nur innerhalb der Bestätigung übernehmen');

set local role authenticated;
select set_config('request.jwt.claim.sub','78200000-0000-4000-8000-000000000001',true);
select throws_ok($$select pg_temp.reserve('{"resize":null,"crops":{}}')$$, '22023', null, 'Zuschnitte gehören nicht in die Optik');
select throws_ok($$select pg_temp.reserve(jsonb_build_object('resize',null,'photoAdjustments',jsonb_build_object('999',pg_temp.adjust(5))))$$,
  '22023', null, 'Keine Einstellungen für fremde Fotos');
select throws_ok($$select pg_temp.reserve('{"resize":null}','{"x":0,"y":0,"width":1,"height":0.5,"rotation":0}')$$, '22023', null,
  'Eine Farbausgabe darf nie selbst zum zugeschnittenen Original werden');
select throws_ok($$select pg_temp.reserve('{"resize":null}', p_original => '78201')$$, '42501', null, 'Kein fertiges Original als neuer Ausschnitt');

-- Foto 1: nur Farbe. Foto 2: neuer Ausschnitt und Farbe. Foto 3 entfällt.
insert into staged values ('crop', pg_temp.reserve(p_crop => '{"x":0,"y":0,"width":1,"height":0.5,"rotation":0}'));
insert into staged select 'look', jsonb_build_object('resize',null,'border','small','adjustments',pg_temp.adjust(3),
  'photoAdjustments',jsonb_build_object('78201',pg_temp.adjust(7,-6),'78202',pg_temp.adjust(9)));
insert into staged select 'color', pg_temp.reserve(v) from staged where k='look';
insert into staged select 'both', pg_temp.reserve(look.v, p_original => crop.v->>'id') from staged look, staged crop where look.k='look' and crop.k='crop';
select pg_temp.upload('color');
select pg_temp.upload('both');
insert into staged select 'replacements', jsonb_build_object('78201',color.v->>'id','78202',mixed.v->>'id')
  from staged color, staged mixed where color.k='color' and mixed.k='both';
reset role;
set local role service_role;
select throws_ok($$select pg_temp.confirm('{78201,78202,78203}','{78202,78201}',(select v from staged where k='replacements'),
  '{https://images1.vinted.net/d.jpg,https://images1.vinted.net/e.jpg}')$$, '42501', null, 'Ohne hochgeladenen Ausschnitt keine Bestätigung');
reset role;
set local role authenticated;
select pg_temp.upload('crop');
reset role;
set local role service_role;
select ok(pg_temp.confirm('{78201,78202,78203}','{78202,78201}',(select v from staged where k='replacements'),
  '{https://images1.vinted.net/d.jpg,https://images1.vinted.net/e.jpg}'), 'Farbe, Ausschnitt und Reihenfolge gemeinsam bestätigen');
reset role;

set local role authenticated;
select is(pg_temp.source()#>>'{currentImages,0,id}', (select v->>'id' from staged where k='crop'), 'Der Ausschnitt ohne Farbänderung wird zum Original');
select is(pg_temp.source()#>>'{currentImages,1,id}', '78201', 'Eine reine Farbänderung ersetzt das Original nicht');
select is(pg_temp.source()#>>'{draft,images,0,id}', '78201', 'Ein Relist beginnt beim unveränderten Original');
select is(pg_temp.source()#>>'{draft,images,1,id}', (select v->>'id' from staged where k='crop'), 'Ein Relist verwendet den neuen Ausschnitt');
select is(pg_temp.source()#>'{draft,photoOptions}', jsonb_build_object('resize',null,'crops','{}'::jsonb,'border','small',
  'adjustments',pg_temp.adjust(3),'photoAdjustments',jsonb_build_object('78201',pg_temp.adjust(7,-6),
    (select v->>'id' from staged where k='crop'),pg_temp.adjust(9))), 'Die Optik gilt für spätere Relists, auch am neuen Ausschnitt');
select is(pg_temp.source()->'currentPhotoOptions', pg_temp.source()#>'{draft,photoOptions}', 'Erneutes Bearbeiten zeigt dieselben Einstellungen');
reset role;
select ok(public.marketplace_listing_photo_options_valid(saved_photo_options, array(select (img->>'id')::bigint from jsonb_array_elements(images) img)),
  'Gesicherte Einstellungen passen zu den gesicherten Fotos') from public.marketplace_listing_photo_sources where draft_id=782000;
set local role service_role;
select is((select array_agg(path order by path) from unnest(public.marketplace_take_superseded_listing_images()) path
    where path in (select v->>'storagePath' from staged where k in ('color','both','crop'))),
  (select array_agg(v->>'storagePath' order by v->>'storagePath') from staged where k in ('color','both')),
  'Nur die Ausgabedateien werden aufgeräumt');
reset role;

-- Zurücksetzen entfernt die Einstellung, auch wenn das Original danach wieder ungefärbt ausgegeben wird.
set local role authenticated;
insert into staged values ('reset', pg_temp.reserve('{"resize":null}'));
select pg_temp.upload('reset');
reset role;
set local role service_role;
select ok(pg_temp.confirm(array[(select v->>'id' from staged where k='crop'),'78201'], array['78201'],
  jsonb_build_object('78201',(select v->>'id' from staged where k='reset')), '{https://images1.vinted.net/f.jpg}'), 'Optik zurücksetzen');
reset role;
set local role authenticated;
select is(pg_temp.source()#>'{draft,photoOptions}', '{"resize":null,"crops":{}}'::jsonb, 'Nach dem Zurücksetzen bleibt keine alte Farbe übrig');
reset role;
select * from finish();
rollback;
