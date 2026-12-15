\set on_error_stop on
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

insert into auth.users(id,aud,role,email) values
 ('45900000-0000-4000-8000-000000000001','authenticated','authenticated','mask-owner@example.test'),
 ('45900000-0000-4000-8000-000000000002','authenticated','authenticated','mask-member@example.test'),
 ('45900000-0000-4000-8000-000000000003','authenticated','authenticated','mask-other@example.test');
insert into public.platform_operators(user_id) values
 ('45900000-0000-4000-8000-000000000001'),
 ('45900000-0000-4000-8000-000000000003');
insert into public.workspaces(id,name) values
 ('45900000-0000-4000-8000-000000000011','Masken-Shop-A'),
 ('45900000-0000-4000-8000-000000000012','Masken-Shop-B');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('45900000-0000-4000-8000-000000000011','45900000-0000-4000-8000-000000000001','owner'),
 ('45900000-0000-4000-8000-000000000011','45900000-0000-4000-8000-000000000002','member'),
 ('45900000-0000-4000-8000-000000000012','45900000-0000-4000-8000-000000000003','owner');

with assigned as (
  insert into public.team_roles(workspace_id,name,permissions)
  values ('45900000-0000-4000-8000-000000000011','Nur eBay',array['ebay']) returning workspace_id,id
)
update public.workspace_members m set team_role_id=r.id from assigned r where m.workspace_id=r.workspace_id and m.role='member';

create temporary table mask_ctx(kind text,body jsonb);
grant all on mask_ctx to authenticated;

select is((select public from storage.buckets where id='marketplace-listing-masks'),false,'Masken-Bucket ist privat');
select is((select public from storage.buckets where id='marketplace-listing-backgrounds'),false,'Bearbeitete Ausgaben liegen privat');

with legacy as (
  insert into public.vinted_photo_background_masks
    (workspace_id,user_id,input_hash,provider,model,status,byte_size,estimated_cost_usd,finished_at,storage_path)
  values ('45900000-0000-4000-8000-000000000011','45900000-0000-4000-8000-000000000001',
    repeat('a',64),'fal','fal-ai/birefnet','completed',512,0.001,now(),
    '45900000-0000-4000-8000-000000000011/legacy-mask.png')
  returning id, storage_path
)
insert into mask_ctx select 'first',jsonb_build_object('id',id,'storagePath',storage_path) from legacy;
insert into storage.objects(bucket_id,name,metadata)
 select 'marketplace-listing-masks',body->>'storagePath','{"mimetype":"image/png","size":512}' from mask_ctx where kind='first';

select throws_ok($$select public.reserve_vinted_photo_background_mask('45900000-0000-4000-8000-000000000002','45900000-0000-4000-8000-000000000011',repeat('b',64),'openai','gpt-image-2.5-sunburst')$$,
 '42501',null,'Ein Mitglied ohne Vinted-Freigabe darf keine Masken reservieren');
select throws_ok($$select public.reserve_vinted_photo_background_mask('45900000-0000-4000-8000-000000000001','45900000-0000-4000-8000-000000000012',repeat('b',64),'openai','gpt-image-2.5-sunburst')$$,
 '42501',null,'Fremder Workspace wird abgewiesen');
select throws_ok($$select public.reserve_vinted_photo_background_mask('45900000-0000-4000-8000-000000000001','45900000-0000-4000-8000-000000000011','kurz','openai','gpt-image-2.5-sunburst')$$,
 '22023',null,'Ungueltiger Hash wird abgewiesen');

set local role authenticated;
select set_config('request.jwt.claim.sub','45900000-0000-4000-8000-000000000001',true);
select is((select count(*) from storage.objects where bucket_id='marketplace-listing-masks'),1::bigint,'Berechtigter Workspace darf fertige Maske im Storage lesen');
select is((public.vinted_photo_background_mask_usage('45900000-0000-4000-8000-000000000011')->0->>'completed_requests')::integer,1,'Nutzungsuebersicht zaehlt abgeschlossene Masken');
select throws_ok($$insert into storage.objects(bucket_id,name,metadata) values('marketplace-listing-masks','45900000-0000-4000-8000-000000000011/fake.png','{"mimetype":"image/png","size":10}')$$,
 '42501',null,'Client darf nicht direkt in den Masken-Bucket schreiben');

insert into mask_ctx values('draftA',public.marketplace_create_listing_draft('45900000-0000-4000-8000-000000000011',null,'{}'));
insert into mask_ctx values('img1',public.marketplace_reserve_listing_image((select body->>'id' from mask_ctx where kind='draftA'),'a.jpg','image/jpeg',120));
insert into storage.objects(bucket_id,name,metadata) select 'marketplace-listing-media',body->>'storagePath','{"mimetype":"image/jpeg","size":120}' from mask_ctx where kind='img1';
select lives_ok($$select public.marketplace_commit_listing_image((select body->>'id' from mask_ctx where kind='draftA'),1,(select body->>'id' from mask_ctx where kind='img1'))$$,'Erstes Foto bestaetigt');

select lives_ok($$select public.marketplace_set_listing_photo_options(
  (select body->>'id' from mask_ctx where kind='draftA'),2,
  jsonb_build_object('resize',null,'crops','{}'::jsonb,'backgroundCalm',
    jsonb_build_object((select body->>'id' from mask_ctx where kind='img1'),jsonb_build_object('maskId',(select body->>'id' from mask_ctx where kind='first'),'strength',75))))$$,
 'Gueltige backgroundCalm-Option mit eigener Maske wird akzeptiert');

select throws_ok($$select public.marketplace_set_listing_photo_options(
  (select body->>'id' from mask_ctx where kind='draftA'),3,
  jsonb_build_object('resize',null,'crops','{}'::jsonb,'backgroundCalm',
    jsonb_build_object((select body->>'id' from mask_ctx where kind='img1'),jsonb_build_object('maskId',(select body->>'id' from mask_ctx where kind='first'),'strength',101))))$$,
 '22023',null,'Ungueltige Staerke > 100 wird abgelehnt');

select lives_ok($$insert into storage.objects(bucket_id,name,metadata) values(
  'marketplace-listing-backgrounds','45900000-0000-4000-8000-000000000011/45900000-0000-4000-8000-000000000021.png',
  '{"mimetype":"image/png","size":512}')$$,'Berechtigter Workspace darf seine PNG-Ausgabe hochladen');
select throws_ok($$insert into storage.objects(bucket_id,name,metadata) values(
  'marketplace-listing-backgrounds','45900000-0000-4000-8000-000000000012/45900000-0000-4000-8000-000000000021.png',
  '{"mimetype":"image/png","size":512}')$$,'42501',null,'Upload in fremden Workspace wird abgewiesen');
with changed as (
  update storage.objects set metadata='{}' where bucket_id='marketplace-listing-backgrounds' returning 1
)
select is((select count(*) from changed),0::bigint,'Eingebundene Ausgabe kann nicht clientseitig geändert werden');

insert into mask_ctx values('outputOptions',jsonb_build_object(
  'resize',null,'crops','{}'::jsonb,
  'backgroundCalm',jsonb_build_object((select body->>'id' from mask_ctx where kind='img1'),
    jsonb_build_object('maskId',(select body->>'id' from mask_ctx where kind='first'),'strength',75)),
  'backgroundReplacements',jsonb_build_object((select body->>'id' from mask_ctx where kind='img1'),
    '45900000-0000-4000-8000-000000000021')));
insert into mask_ctx values('savedOutput',public.marketplace_set_listing_photo_options(
  (select body->>'id' from mask_ctx where kind='draftA'),3,
  (select body from mask_ctx where kind='outputOptions')));
select is((select body->'photoOptions' from mask_ctx where kind='savedOutput'),
  (select body from mask_ctx where kind='outputOptions'),'Eine getrennte Ausgabe wird derselben Original-ID zugeordnet');
select is((select body->'images'->0->>'storagePath' from mask_ctx where kind='savedOutput'),
  (select body->>'storagePath' from mask_ctx where kind='img1'),'Die gespeicherte Originaldatei wird nicht ausgetauscht');
select throws_ok($$select public.marketplace_set_listing_photo_options(
  (select body->>'id' from mask_ctx where kind='draftA'),4,
  jsonb_build_object('resize',null,'crops','{}'::jsonb,'backgroundReplacements',
    jsonb_build_object((select body->>'id' from mask_ctx where kind='img1'),
      '45900000-0000-4000-8000-000000000022')))$$,
  '22023',null,'Unvollständiger Upload darf nicht gespeichert werden');
insert into mask_ctx values('removedPhoto',public.marketplace_set_listing_image_order(
  (select body->>'id' from mask_ctx where kind='draftA'),4,'{}'::text[]));
select is((select body->'photoOptions'->'backgroundCalm' from mask_ctx where kind='removedPhoto'),
  '{}'::jsonb,'Entfernen des Fotos bereinigt dessen backgroundCalm-Eintrag');
select is((select body->'photoOptions'->'backgroundReplacements' from mask_ctx where kind='removedPhoto'),
  '{}'::jsonb,'Entfernen des Fotos bereinigt dessen backgroundReplacements-Eintrag');

select set_config('request.jwt.claim.sub','45900000-0000-4000-8000-000000000003',true);
select is((select count(*) from public.vinted_photo_background_masks),0::bigint,'Fremder Workspace sieht keine fremden Fotomasken');
select is((select count(*) from storage.objects where bucket_id='marketplace-listing-masks'),0::bigint,'Fremder Workspace sieht keine fremden Storage-Masken');
select is((select count(*) from storage.objects where bucket_id='marketplace-listing-backgrounds'),0::bigint,'Fremder Workspace sieht keine fremden Ausgaben');
insert into mask_ctx values('draftB',public.marketplace_create_listing_draft('45900000-0000-4000-8000-000000000012',null,'{}'));
insert into mask_ctx values('imgB',public.marketplace_reserve_listing_image((select body->>'id' from mask_ctx where kind='draftB'),'b.jpg','image/jpeg',120));
insert into storage.objects(bucket_id,name,metadata) select 'marketplace-listing-media',body->>'storagePath','{"mimetype":"image/jpeg","size":120}' from mask_ctx where kind='imgB';
select lives_ok($$select public.marketplace_commit_listing_image((select body->>'id' from mask_ctx where kind='draftB'),1,(select body->>'id' from mask_ctx where kind='imgB'))$$,'Eigenes Foto B bestaetigt');
select throws_ok($$select public.marketplace_set_listing_photo_options(
  (select body->>'id' from mask_ctx where kind='draftB'),2,
  jsonb_build_object('resize',null,'crops','{}'::jsonb,'backgroundCalm',
    jsonb_build_object((select body->>'id' from mask_ctx where kind='imgB'),jsonb_build_object('maskId',(select body->>'id' from mask_ctx where kind='first'),'strength',60))))$$,
 '22023',null,'Maske eines fremden Workspaces darf nicht uebernommen werden');
select throws_ok($$select public.marketplace_set_listing_photo_options(
  (select body->>'id' from mask_ctx where kind='draftB'),2,
  jsonb_build_object('resize',null,'crops','{}'::jsonb,'backgroundReplacements',
    jsonb_build_object((select body->>'id' from mask_ctx where kind='imgB'),
      '45900000-0000-4000-8000-000000000021')))$$,
  '22023',null,'Ausgabe eines fremden Workspaces darf nicht übernommen werden');

reset role;
select throws_ok($$select public.reserve_vinted_photo_background_mask(
 '45900000-0000-4000-8000-000000000001','45900000-0000-4000-8000-000000000011',repeat('d',64),'fal','fal-ai/birefnet')$$,
 '22023',null,'Alte Glättungsaufträge können auch serverseitig nicht reserviert werden');

insert into mask_ctx values('edit',public.reserve_vinted_photo_background_mask(
 '45900000-0000-4000-8000-000000000001','45900000-0000-4000-8000-000000000011',repeat('a',64),'openai','gpt-image-2.5-sunburst'));
select is((select body->>'cached' from mask_ctx where kind='edit'),'false','OpenAI nutzt keine gespeicherte Fal-Maske');

insert into public.workspace_members(workspace_id,user_id,role) values
 ('45900000-0000-4000-8000-000000000011','45900000-0000-4000-8000-000000000003','admin');
select is(public.reserve_vinted_photo_background_mask(
 '45900000-0000-4000-8000-000000000003','45900000-0000-4000-8000-000000000011',repeat('b',64),'openai','gpt-image-2.5-sunburst')->>'error',
 'mask_busy','Auch andere Admins desselben Workspaces warten auf den aktiven Bildauftrag');

update public.vinted_photo_background_masks set status='completed',byte_size=512,finished_at=now()
 where id=(select (body->>'id')::uuid from mask_ctx where kind='edit');
insert into storage.objects(bucket_id,name,metadata)
 select 'marketplace-listing-masks',body->>'storagePath','{"mimetype":"image/png","size":512}' from mask_ctx where kind='edit';
select is(public.reserve_vinted_photo_background_mask(
 '45900000-0000-4000-8000-000000000003','45900000-0000-4000-8000-000000000011',repeat('a',64),'openai','gpt-image-2.5-sunburst')->>'id',
 (select body->>'id' from mask_ctx where kind='edit'),'Identische Bearbeitung wird im Workspace wiederverwendet');
select is(public.reserve_vinted_photo_background_mask(
 '45900000-0000-4000-8000-000000000003','45900000-0000-4000-8000-000000000012',repeat('a',64),'openai','gpt-image-2.5-sunburst')->>'cached',
 'false','Fertige Bearbeitung bleibt innerhalb des Workspaces');

insert into public.vinted_photo_background_masks(workspace_id,user_id,input_hash,provider,model,status,created_at)
 select '45900000-0000-4000-8000-000000000011','45900000-0000-4000-8000-000000000001',repeat('c',64),'openai','gpt-image-2.5-sunburst','failed',now() - interval '2 hours'
 from generate_series(1,48);
insert into mask_ctx values('after-daily-limit',public.reserve_vinted_photo_background_mask(
 '45900000-0000-4000-8000-000000000003','45900000-0000-4000-8000-000000000011',repeat('d',64),'openai','gpt-image-2.5-sunburst'));
select is((select body->>'cached' from mask_ctx where kind='after-daily-limit'),
 'false','48 ältere OpenAI-Anfragen blockieren keinen neuen creditbasierten Auftrag');
update public.vinted_photo_background_masks set status='completed',finished_at=now()
 where id=(select (body->>'id')::uuid from mask_ctx where kind='after-daily-limit');
delete from public.vinted_photo_background_masks
 where workspace_id='45900000-0000-4000-8000-000000000011' and provider='openai' and status='failed';
insert into public.vinted_photo_background_masks(workspace_id,user_id,input_hash,provider,model,status)
 select '45900000-0000-4000-8000-000000000011','45900000-0000-4000-8000-000000000001',repeat('c',64),'openai','gpt-image-2.5-sunburst','failed'
 from generate_series(1,24);
select is(public.reserve_vinted_photo_background_mask(
 '45900000-0000-4000-8000-000000000003','45900000-0000-4000-8000-000000000011',repeat('e',64),'openai','gpt-image-2.5-sunburst')->>'cached',
 'false','Auch 24 kurz zuvor gestellte Anfragen blockieren keinen neuen creditbasierten Auftrag');
select is(public.reserve_vinted_photo_background_mask(
 '45900000-0000-4000-8000-000000000003','45900000-0000-4000-8000-000000000011',repeat('a',64),'openai','gpt-image-2.5-sunburst')->>'cached',
 'true','Fertige Bearbeitung wird auch während eines anderen aktiven Auftrags wiederverwendet');

select * from finish();
rollback;
