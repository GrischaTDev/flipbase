\set ON_ERROR_STOP on
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id, aud, role, email) values
  ('78300000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'added@example.test');
insert into public.platform_operators(user_id) values ('78300000-0000-4000-8000-000000000001');
insert into public.workspaces(id, name) values ('78300000-0000-4000-8000-000000000011', 'Zusatzfotos');
insert into public.workspace_members(workspace_id, user_id, role) values
  ('78300000-0000-4000-8000-000000000011', '78300000-0000-4000-8000-000000000001', 'owner');
insert into public.marketplace_connections(id, workspace_id, display_name, external_account_id, status)
values ('78300000-0000-4000-8000-000000000021', '78300000-0000-4000-8000-000000000011', 'Vinted', '783', 'connected');
insert into public.marketplace_account_entries(id, workspace_id, connection_id, kind, external_id, body)
values ('78300000-0000-4000-8000-000000000031', '78300000-0000-4000-8000-000000000011',
  '78300000-0000-4000-8000-000000000021', 'publication', '31',
  '{"title":"Jacke","imageUrls":["https://images1.vinted.net/a.jpg"],"publicationState":"active"}');
insert into public.marketplace_listing_drafts(id, workspace_id, connection_id, created_by, image_ids)
  overriding system value values (783000, '78300000-0000-4000-8000-000000000011',
    '78300000-0000-4000-8000-000000000021', '78300000-0000-4000-8000-000000000001', '{78301,78302,78303}');
insert into public.marketplace_listing_images(id, workspace_id, draft_id, storage_path, file_name, mime_type, byte_size, state, created_by)
  overriding system value
select n, '78300000-0000-4000-8000-000000000011', 783000, '78300000-0000-4000-8000-000000000011/783000/' || gen_random_uuid() || '.jpg',
  n || '.jpg', 'image/jpeg', 120, 'ready', '78300000-0000-4000-8000-000000000001'
from generate_series(78301, 78303) n;
insert into storage.objects(bucket_id, name, metadata)
select 'marketplace-listing-media', storage_path, '{"mimetype":"image/jpeg","size":120}'
from public.marketplace_listing_images where draft_id = 783000;
insert into public.marketplace_listing_photo_sources(workspace_id, connection_id, external_account_id, external_id, draft_id, images,
  current_provider_urls, saved_photo_options)
select workspace_id, connection_id, '783', '31', id, public.marketplace_listing_draft_document(d)->'images',
  array['https://images1.vinted.net/a.jpg','https://images1.vinted.net/b.jpg','https://images1.vinted.net/c.jpg'],
  '{"resize":1600,"filter":"lighter","crops":{"78302":{"x":0,"y":0,"width":1,"height":0.9,"rotation":0}}}'
from public.marketplace_listing_drafts d where d.id = 783000;
-- Der Entwurf ist seit der Veröffentlichung unverändert.
update public.marketplace_listing_photo_sources s set saved_draft_revision = d.revision
from public.marketplace_listing_drafts d where d.id = s.draft_id and d.id = 783000;

create temporary table staged(k text primary key, v jsonb);
grant all on staged to authenticated, service_role;
create function pg_temp.adjust(exposure int, tint int default null) returns jsonb language sql as $$
  select jsonb_build_object('exposure',exposure,'contrast',0,'warmth',-4,'saturation',0,'sharpness',0,'denoise',0,'straighten',0,'flipX',false)
    || case when tint is null then '{}'::jsonb else jsonb_build_object('tint',tint) end
$$;
create function pg_temp.reserve(p_look jsonb default null, p_crop jsonb default null, p_original text default null)
returns jsonb language sql as $$
  select public.marketplace_reserve_listing_edit_image('78300000-0000-4000-8000-000000000011',
    '78300000-0000-4000-8000-000000000021', '78300000-0000-4000-8000-000000000031', 'neu.jpg', 'image/jpeg', 120,
    p_crop, p_look, p_original)
$$;
create function pg_temp.upload(p_key text) returns void language sql as $$
  insert into storage.objects(bucket_id, name, metadata, owner_id)
  select 'marketplace-listing-media', v->>'storagePath', '{"mimetype":"image/jpeg","size":120}', '78300000-0000-4000-8000-000000000001'
  from staged where k = p_key
$$;
create function pg_temp.confirm(base text[], desired text[], replacements jsonb, urls text[]) returns boolean language sql as $$
  select public.marketplace_confirm_listing_edit_photos('78300000-0000-4000-8000-000000000011',
    '78300000-0000-4000-8000-000000000021', '78300000-0000-4000-8000-000000000031', '31', '783',
    '78300000-0000-4000-8000-000000000001', base, desired, replacements, urls,
    '{"title":"Jacke","description":"Neu","priceCents":3390,"currency":"EUR","categoryId":1841,"categoryLabel":"Jacken","brandId":40005,"brandLabel":"Silver","sizeId":207,"sizeLabel":"M","conditionId":2,"conditionLabel":"Sehr gut","colorIds":[27],"colorLabels":["Marineblau"],"materialIds":[303],"materialLabels":["Denim"],"packageSizeId":2,"attributes":{}}')
$$;
create function pg_temp.source() returns jsonb language sql as $$
  select public.marketplace_read_listing_photo_sources('78300000-0000-4000-8000-000000000011',
    '78300000-0000-4000-8000-000000000021', array['31'])#>'{items,0}'
$$;

select ok(not has_function_privilege('service_role', 'public.marketplace_listing_edit_files(text[],text[],jsonb)', 'execute'), 'Dateizuordnung nur innerhalb der Fotofunktionen');

set local role authenticated;
select set_config('request.jwt.claim.sub','78300000-0000-4000-8000-000000000001',true);
insert into staged values ('plain', pg_temp.reserve(p_crop => '{"x":0,"y":0,"width":1,"height":1,"rotation":0}'));
insert into staged values ('nooriginal', pg_temp.reserve('{"resize":null,"border":"small"}'));
select pg_temp.upload('plain');
select pg_temp.upload('nooriginal');
reset role;

set local role service_role;
select throws_ok($$select pg_temp.confirm('{78301,78302,78303}','{78301,78302,78303,999}','{}',
  '{https://images1.vinted.net/a.jpg,https://images1.vinted.net/b.jpg,https://images1.vinted.net/c.jpg,https://images1.vinted.net/d.jpg}')$$,
  '42501', null, 'Kein fremdes zusätzliches Foto');
select throws_ok($$select pg_temp.confirm('{78301,78302,78303}',array['78301',(select v->>'id' from staged where k='nooriginal')],'{}',
  '{https://images1.vinted.net/a.jpg,https://images1.vinted.net/d.jpg}')$$, '22023', null, 'Eine Farbausgabe allein ist kein Original');
select throws_ok($$select pg_temp.confirm('{78301,78302,78303}',array['78301',(select v->>'id' from staged where k='plain')],
  jsonb_build_object('78301',(select v->>'id' from staged where k='plain')),
  '{https://images1.vinted.net/d.jpg,https://images1.vinted.net/e.jpg}')$$, '22023', null, 'Eine Datei darf nicht zweimal verwendet werden');
select ok(not pg_temp.confirm('{78301,78302,78303}',array['78301',(select v->>'id' from staged where k='plain')],'{}',
  '{https://images1.vinted.net/a.jpg,https://images1.vinted.net/b.jpg}'), 'Ein altes Foto belegt kein zusätzliches');
select ok(pg_temp.confirm('{78301,78302,78303}',array['78303',(select v->>'id' from staged where k='plain'),'78301','78302'],'{}',
  '{https://images1.vinted.net/c.jpg,https://images1.vinted.net/d.jpg,https://images1.vinted.net/a.jpg,https://images1.vinted.net/b.jpg}'),
  'Zusätzliches Foto samt Reihenfolge bestätigen');
reset role;

set local role authenticated;
select is(pg_temp.source()#>>'{currentImages,1,id}', (select v->>'id' from staged where k='plain'), 'Zusätzliches Foto steht an der gewählten Stelle');
select is(pg_temp.source()#>>'{draft,images,3,id}', (select v->>'id' from staged where k='plain'), 'Ein Relist enthält das zusätzliche Foto');
select is(pg_temp.source()#>>'{draft,photoOptions,filter}', 'lighter', 'Die Optik der übrigen Fotos bleibt erhalten');
reset role;
select is((select image_ids[4] from public.marketplace_listing_drafts where id=783000),
  (select (v->>'id')::bigint from staged where k='plain'), 'Der unveränderte Entwurf übernimmt das zusätzliche Foto');
select is((select to_jsonb(i)->>'edit_entry_id' from public.marketplace_listing_images i where id=(select (v->>'id')::bigint from staged where k='plain')),
  null, 'Das Foto gehört danach regulär zum Entwurf');

-- Zusatzfoto mit eigener Farbe und gleichzeitig ein ersetztes Foto.
set local role authenticated;
insert into staged values ('original', pg_temp.reserve(p_crop => '{"x":0,"y":0,"width":1,"height":1,"rotation":0}'));
insert into staged select 'colored', pg_temp.reserve(jsonb_build_object('resize',null,'border','small',
  'photoAdjustments',jsonb_build_object(v->>'id',pg_temp.adjust(8))), p_original => v->>'id') from staged where k='original';
insert into staged values ('light', pg_temp.reserve(p_crop => '{"x":0,"y":0,"width":1,"height":1,"rotation":0}'));
insert into staged select 'lightcolored', pg_temp.reserve('{"resize":null,"border":"small"}', p_original => v->>'id') from staged where k='light';
select pg_temp.upload(k) from unnest(array['original','colored','light','lightcolored']) k;
reset role;
set local role service_role;
select ok(pg_temp.confirm(array['78303',(select v->>'id' from staged where k='plain'),'78301','78302'],
  array[(select v->>'id' from staged where k='colored'),'78301'],
  jsonb_build_object('78301',(select v->>'id' from staged where k='lightcolored')),
  '{https://images1.vinted.net/e.jpg,https://images1.vinted.net/f.jpg}'), 'Zusatz und Ersatz gemeinsam bestätigen');
reset role;
set local role authenticated;
select is(pg_temp.source()#>>'{currentImages,0,id}', (select v->>'id' from staged where k='original'), 'Flipbase behält das Original ohne Farbe');
select is(pg_temp.source()#>>'{currentImages,1,id}', (select v->>'id' from staged where k='light'), 'Das Studiolicht ersetzt das bisherige Original');
select is(pg_temp.source()#>'{currentPhotoOptions,photoAdjustments}', jsonb_build_object((select v->>'id' from staged where k='original'),pg_temp.adjust(8)),
  'Die eigene Farbe des Zusatzfotos bleibt gespeichert');
reset role;
select * from finish();
rollback;
