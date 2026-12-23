\set on_error_stop on
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
insert into auth.users(id,aud,role,email) values ('46100000-0000-4000-8000-000000000001','authenticated','authenticated','draft-images@example.test');
insert into public.platform_operators(user_id) values ('46100000-0000-4000-8000-000000000001');
insert into public.workspaces(id,name) values ('46100000-0000-4000-8000-000000000011','Fotos');
insert into public.workspace_members(workspace_id,user_id,role) values ('46100000-0000-4000-8000-000000000011','46100000-0000-4000-8000-000000000001','owner');
create temporary table image_test_context(kind text,body jsonb);
grant all on image_test_context to authenticated;
grant select on image_test_context to service_role;
set local role authenticated;
select set_config('request.jwt.claim.sub','46100000-0000-4000-8000-000000000001',true);
insert into image_test_context values('draft',public.marketplace_create_listing_draft('46100000-0000-4000-8000-000000000011',null,'{}'));
insert into image_test_context values('other',public.marketplace_create_listing_draft('46100000-0000-4000-8000-000000000011',null,'{}'));
insert into image_test_context values('asset',public.marketplace_reserve_listing_image((select body->>'id' from image_test_context where kind='draft'),'jacke.jpg','image/jpeg',120));
select ok((select body->>'storagePath' from image_test_context where kind='asset') like '46100000-0000-4000-8000-000000000011/%','Server bestimmt den Workspace-Pfad');
select is((public.marketplace_read_listing_draft((select body->>'id' from image_test_context where kind='draft'))->>'revision'),'1','Reservieren ändert keine Bildauswahl');
select throws_ok($$select public.marketplace_commit_listing_image((select body->>'id' from image_test_context where kind='draft'),1,(select body->>'id' from image_test_context where kind='asset'))$$,'22023',null,'Nicht hochgeladene Bilder sind nicht auswählbar');
select lives_ok($$insert into storage.objects(bucket_id,name,metadata) select 'marketplace-listing-media',body->>'storagePath','{"mimetype":"image/jpeg","size":120}' from image_test_context where kind='asset'$$,'Eigener reservierter Pfad darf hochgeladen werden');
select throws_ok($$insert into storage.objects(bucket_id,name,metadata) values('marketplace-listing-media','46100000-0000-4000-8000-000000000011/geraten/a.jpg','{"mimetype":"image/jpeg","size":120}')$$,'42501',null,'Ein erratener Pfad hat keine Uploadfreigabe');
select throws_ok($$select public.marketplace_commit_listing_image((select body->>'id' from image_test_context where kind='other'),1,(select body->>'id' from image_test_context where kind='asset'))$$,'42501',null,'Bildreservierungen gehören zu genau einem Entwurf');
select is((public.marketplace_commit_listing_image((select body->>'id' from image_test_context where kind='draft'),1,(select body->>'id' from image_test_context where kind='asset'))->>'revision'),'2','Ein vollständiger Upload erhöht die Revision');
select is(jsonb_array_length(public.marketplace_read_listing_draft((select body->>'id' from image_test_context where kind='draft'))->'images'),1,'Entwurf enthält das bestätigte Foto');
select throws_ok($$select public.marketplace_set_listing_image_order((select body->>'id' from image_test_context where kind='draft'),1,'{}'::text[])$$,'40001',null,'Ein älterer Tab kann Fotos nicht entfernen');
select throws_ok($$select public.marketplace_discard_listing_image((select body->>'id' from image_test_context where kind='asset'))$$,'22023',null,'Bestätigte Bilder bleiben nach Antwortverlust erhalten');
select throws_ok($$select public.marketplace_set_listing_image_order((select body->>'id' from image_test_context where kind='draft'),2,array[(select body->>'id' from image_test_context where kind='asset'),(select '0'||(body->>'id') from image_test_context where kind='asset')])$$,'22023',null,'Zwei Textformen derselben Bild-ID dürfen keine Duplikate erzeugen');
select throws_ok($$select public.marketplace_set_listing_image_order((select body->>'id' from image_test_context where kind='other'),1,array[(select body->>'id' from image_test_context where kind='asset')])$$,'42501',null,'Keine fremde Bildzuordnung');
select is((public.marketplace_set_listing_image_order((select body->>'id' from image_test_context where kind='draft'),2,'{}'::text[])->>'revision'),'3','Entfernen ändert die Auswahl atomar');
select is(jsonb_array_length(public.marketplace_read_listing_draft((select body->>'id' from image_test_context where kind='draft'))->'images'),0,'Entferntes Bild gehört nicht mehr zur Auswahl');
select is((select count(*) from public.marketplace_listing_images),1::bigint,'Original bleibt für Sicherungen erhalten');
reset role;
select is((select public from storage.buckets where id='marketplace-listing-media'),false,'Inseratfotos sind privat');
insert into public.marketplace_listing_images(workspace_id,draft_id,storage_path,file_name,mime_type,byte_size,state,created_by)
select '46100000-0000-4000-8000-000000000011',(select (body->>'id')::bigint from image_test_context where kind='draft'),
  'fixture/full/'||position::text||'.jpg','foto.jpg','image/jpeg',120,'ready','46100000-0000-4000-8000-000000000001' from generate_series(1,99) position;
update public.marketplace_listing_drafts set image_ids=(select array_agg(id order by id) from public.marketplace_listing_images) where id=(select (body->>'id')::bigint from image_test_context where kind='draft');
set local role authenticated;
insert into image_test_context values('replacement',public.marketplace_reserve_listing_image((select body->>'id' from image_test_context where kind='draft'),'neu.jpg','image/jpeg',120));
select lives_ok($$insert into storage.objects(bucket_id,name,metadata) select 'marketplace-listing-media',body->>'storagePath','{"mimetype":"image/jpeg","size":120}' from image_test_context where kind='replacement'$$,'Neues Original vor Ersetzung hochladen');
select throws_ok($$select public.marketplace_commit_listing_image((select body->>'id' from image_test_context where kind='draft'),2,(select body->>'id' from image_test_context where kind='replacement'),(select body->>'id' from image_test_context where kind='asset'))$$,'40001',null,'Auch Ersetzung verlangt die aktuelle Revision');
select throws_ok($$select public.marketplace_commit_listing_image((select body->>'id' from image_test_context where kind='draft'),3,(select body->>'id' from image_test_context where kind='replacement'),'999999999')$$,'42501',null,'Fremde oder nicht ausgewählte Originale werden nicht ersetzt');
select lives_ok($$select public.marketplace_commit_listing_image((select body->>'id' from image_test_context where kind='draft'),3,(select body->>'id' from image_test_context where kind='replacement'),(select body->>'id' from image_test_context where kind='asset'))$$,'Bei 100 Fotos ist bestätigte atomare Ersetzung erlaubt');
select is(jsonb_array_length(public.marketplace_read_listing_draft((select body->>'id' from image_test_context where kind='draft'))->'images'),100,'Ersetzen benötigt keinen zusätzlichen Auswahlplatz');
select is(public.marketplace_read_listing_draft((select body->>'id' from image_test_context where kind='draft'))->'images'->0->>'fileName','neu.jpg','Ersetzung behält die Titelbildposition');
select is((select state from public.marketplace_listing_images where id=(select (body->>'id')::bigint from image_test_context where kind='asset')),'ready','Ersetztes Original bleibt für Sicherungen erhalten');
insert into image_test_context values('pending',public.marketplace_reserve_listing_image((select body->>'id' from image_test_context where kind='draft'),'later.jpg','image/jpeg',120));
insert into storage.objects(bucket_id,name,metadata) select 'marketplace-listing-media',body->>'storagePath','{"mimetype":"image/jpeg","size":120}' from image_test_context where kind='pending';
select lives_ok($$select public.marketplace_delete_listing_draft('46100000-0000-4000-8000-000000000011',(select body->>'id' from image_test_context where kind='draft'),4)$$,
 'Eine Arbeitskopie mit Fotos kann gelöscht werden');
select throws_ok($$select public.marketplace_commit_listing_image((select body->>'id' from image_test_context where kind='draft'),4,(select body->>'id' from image_test_context where kind='pending'))$$,
 '42501','Kein Zugriff auf diesen Entwurf.','Ein laufender Upload kann einen gelöschten Entwurf nicht mehr verändern');
select throws_ok($$select public.marketplace_commit_listing_image((select body->>'id' from image_test_context where kind='draft'),4,(select body->>'id' from image_test_context where kind='replacement'))$$,
 '42501','Kein Zugriff auf diesen Entwurf.','Auch eine wiederholte Uploadbestätigung kann gelöschte Entwürfe nicht öffnen');
select is(public.marketplace_discard_listing_image((select body->>'id' from image_test_context where kind='pending')),
 (select body->>'storagePath' from image_test_context where kind='pending'),'Ein abgewiesener Upload bleibt nach Entwurfslöschung gezielt bereinigbar');
-- Der Storage-API-Kontext erlaubt Metadatenlöschung; Nutzerrolle und RLS bleiben aktiv.
select set_config('storage.allow_delete_query','true',true);
select lives_ok($$delete from storage.objects where bucket_id='marketplace-listing-media' and name=(select body->>'storagePath' from image_test_context where kind='pending')$$,
 'Der eigene unbestätigte Upload kann weiter über die Storage-Policy entfernt werden');
select set_config('storage.allow_delete_query','false',true);
select is((select state from public.marketplace_listing_images where id=(select (body->>'id')::bigint from image_test_context where kind='replacement')),
 'ready','Löschen der Arbeitskopie bewahrt die bestätigten Originaldaten');
select is((select count(*) from storage.objects where bucket_id='marketplace-listing-media' and name=(select body->>'storagePath' from image_test_context where kind='replacement')),
 1::bigint,'Löschen der Arbeitskopie entfernt keine Storage-Datei');
set local role authenticated;
insert into image_test_context values('crop-draft',public.marketplace_create_listing_draft('46100000-0000-4000-8000-000000000011',null,'{}'));
insert into image_test_context values('crop-a',public.marketplace_reserve_listing_image((select body->>'id' from image_test_context where kind='crop-draft'),'a.jpg','image/jpeg',120));
insert into image_test_context values('crop-b',public.marketplace_reserve_listing_image((select body->>'id' from image_test_context where kind='crop-draft'),'b.jpg','image/jpeg',120));
insert into storage.objects(bucket_id,name,metadata) select 'marketplace-listing-media',body->>'storagePath','{"mimetype":"image/jpeg","size":120}' from image_test_context where kind in ('crop-a','crop-b');
update image_test_context set body=public.marketplace_commit_listing_image(body->>'id',1,(select body->>'id' from image_test_context where kind='crop-a')) where kind='crop-draft';
update image_test_context set body=public.marketplace_commit_listing_image(body->>'id',2,(select body->>'id' from image_test_context where kind='crop-b')) where kind='crop-draft';
update image_test_context set body=public.marketplace_set_listing_photo_options(body->>'id',3,jsonb_build_object('resize',1600,'filter','lighter','border','medium',
  'adjustments','{"exposure":10,"contrast":5,"warmth":-5,"saturation":8,"sharpness":25,"denoise":10,"straighten":1.5,"flipX":false}'::jsonb,
  'photoAdjustments',jsonb_build_object(
    (select body->>'id' from image_test_context where kind='crop-a'),'{"exposure":-10,"contrast":0,"warmth":0,"saturation":0,"sharpness":0,"denoise":0,"straighten":0,"flipX":true}'::jsonb,
    (select body->>'id' from image_test_context where kind='crop-b'),'{"exposure":15,"contrast":10,"warmth":4,"saturation":0,"sharpness":20,"denoise":0,"straighten":-2,"flipX":false}'::jsonb),
  'crops',jsonb_build_object(
  (select body->>'id' from image_test_context where kind='crop-a'),'{"x":0,"y":0,"width":0.5,"height":1,"rotation":0}'::jsonb,
  (select body->>'id' from image_test_context where kind='crop-b'),'{"x":0,"y":0,"width":1,"height":0.5,"rotation":0}'::jsonb))) where kind='crop-draft';
update image_test_context set body=public.marketplace_set_listing_image_order(body->>'id',4,array[(select body->>'id' from image_test_context where kind='crop-b')]) where kind='crop-draft';
select ok(not (select body->'photoOptions'->'crops' ? (select body->>'id' from image_test_context where kind='crop-a') from image_test_context where kind='crop-draft'),'Entferntes Foto hinterlässt keinen ungültigen Ausschnitt');
select ok(not (select body->'photoOptions'->'photoAdjustments' ? (select body->>'id' from image_test_context where kind='crop-a') from image_test_context where kind='crop-draft'),'Entferntes Foto hinterlässt keine ungültigen Einzelfoto-Parameter');
select ok((select body->'photoOptions'->'crops' ? (select body->>'id' from image_test_context where kind='crop-b') from image_test_context where kind='crop-draft'),'Ausschnitt des beibehaltenen Originals bleibt erhalten');
select ok((select body->'photoOptions'->'photoAdjustments' ? (select body->>'id' from image_test_context where kind='crop-b') from image_test_context where kind='crop-draft'),'Einzelfoto-Parameter des beibehaltenen Originals bleiben erhalten');
select is((select state from public.marketplace_listing_images where id=(select (body->>'id')::bigint from image_test_context where kind='crop-a')),'ready','Entfernen aus der Auswahl löscht die Originaldatei nicht');
insert into image_test_context values('crop-c',public.marketplace_reserve_listing_image((select body->>'id' from image_test_context where kind='crop-draft'),'c.jpg','image/jpeg',120));
insert into storage.objects(bucket_id,name,metadata) select 'marketplace-listing-media',body->>'storagePath','{"mimetype":"image/jpeg","size":120}' from image_test_context where kind='crop-c';
update image_test_context set body=public.marketplace_commit_listing_image(body->>'id',5,(select body->>'id' from image_test_context where kind='crop-c'),(select body->>'id' from image_test_context where kind='crop-b')) where kind='crop-draft';
select is((select body->'photoOptions'->'crops' from image_test_context where kind='crop-draft'),'{}'::jsonb,'Neue Originaldatei erbt keinen Ausschnitt ihrer Vorgängerdatei');
select is((select body->'photoOptions'->'photoAdjustments' from image_test_context where kind='crop-draft'),'{}'::jsonb,'Neue Originaldatei erbt keine Einzelfoto-Parameter ihrer Vorgängerdatei');
select is((select body->'photoOptions'->>'resize' from image_test_context where kind='crop-draft'),'1600','Eine Größenoption bleibt beim Ersetzen erhalten');
select is((select state from public.marketplace_listing_images where id=(select (body->>'id')::bigint from image_test_context where kind='crop-b')),'ready','Ersetzen bewahrt auch das vorherige Original');
select ok((select public.marketplace_listing_photo_options_valid(body->'photoOptions',array(select (item->>'id')::bigint from jsonb_array_elements(body->'images') item)) from image_test_context where kind='crop-draft'),'Auswahl und Ausgabeparameter bleiben nach Entfernen und Ersetzen konsistent');
select is((select body->'photoOptions'->>'filter' from image_test_context where kind='crop-draft'),'lighter','Filter bleibt beim Entfernen und Ersetzen der Originalauswahl erhalten');
select is((select body->'photoOptions'->>'border' from image_test_context where kind='crop-draft'),'medium','Rahmen bleibt ausschließlich als Ausgabeparameter erhalten');
select ok(public.marketplace_listing_photo_options_valid('{"resize":null,"crops":{}}','{}'::bigint[]),'Alte Aufträge ohne neue Ausgabeparameter bleiben gültig');
select ok(public.marketplace_listing_photo_options_valid('{"resize":null,"crops":{},"filter":"natural","adjustments":{"exposure":12,"contrast":-8,"warmth":10,"saturation":5,"sharpness":30,"denoise":15,"straighten":-2.5,"flipX":true}}','{}'::bigint[]),'Neue Presets und Feinanpassungen werden akzeptiert');
select ok(not public.marketplace_listing_photo_options_valid('{"resize":null,"crops":{},"adjustments":{"exposure":60,"contrast":0,"warmth":0,"saturation":0,"sharpness":0,"denoise":0,"straighten":0,"flipX":false}}','{}'::bigint[]),'Reglerwerte außerhalb des erlaubten Bereichs werden abgelehnt');
select ok(not public.marketplace_listing_photo_options_valid('{"resize":null,"crops":{},"photoAdjustments":{"99":{"exposure":0,"contrast":0,"warmth":0,"saturation":0,"sharpness":0,"denoise":0,"straighten":0,"flipX":true}}}',array[1::bigint]),'Einzelfoto-Parameter für fremde Foto-IDs werden abgelehnt');
select ok(not public.marketplace_listing_photo_options_valid('{"resize":null,"crops":{},"filter":"unknown"}','{}'::bigint[]),'Unbekannte Filter werden abgelehnt');
select ok(not public.marketplace_listing_photo_options_valid('{"resize":null,"crops":{},"border":null}','{}'::bigint[]),'Ungültige Rahmen werden abgelehnt');
select ok(not public.marketplace_listing_photo_options_valid('{"resize":null,"crops":{},"other":true}','{}'::bigint[]),'Unbekannte Bildparameter werden abgelehnt');
-- Ein neuer Zuschnitt ersetzt das alte Bild erst nach vollständiger Übertragung.
select ok(not has_function_privilege('authenticated','public.marketplace_take_superseded_listing_images(integer)','execute'),
  'Nutzer können keine Pfade zur Bereinigung anfordern');
select ok(not has_function_privilege('anon','public.marketplace_take_superseded_listing_images(integer)','execute'),
  'Kein anonymer Zugriff auf abgelöste Bildpfade');
insert into image_test_context select 'saved',public.marketplace_reserve_listing_image(body->>'id','saved.jpg','image/jpeg',120)
  from image_test_context where kind='crop-draft';
update image_test_context set body=public.marketplace_set_listing_photo_options(body->>'id',6,
  jsonb_build_object('resize',null,'crops',jsonb_build_object(body#>>'{images,0,id}','{"x":0,"y":0,"width":0.8,"height":1,"rotation":0}'::jsonb)))
  where kind='crop-draft';
select throws_ok($$select public.marketplace_commit_listing_image(d.body->>'id',7,n.body->>'id',d.body#>>'{images,0,id}',true)
  from image_test_context d,image_test_context n where d.kind='crop-draft' and n.kind='saved'$$,'22023',null,
  'Ohne vollständiges JPEG bleibt der bisherige Zuschnitt erhalten');
insert into storage.objects(bucket_id,name,metadata) select 'marketplace-listing-media',body->>'storagePath','{"mimetype":"image/jpeg","size":120}'
  from image_test_context where kind='saved';
select throws_ok($$select public.marketplace_commit_listing_image(d.body->>'id',6,n.body->>'id',d.body#>>'{images,0,id}',true)
  from image_test_context d,image_test_context n where d.kind='crop-draft' and n.kind='saved'$$,'40001',null,
  'Eine veraltete Revision darf das bisherige Bild nicht ersetzen');
reset role;
set local role service_role;
select is(public.marketplace_take_superseded_listing_images(),'{}'::text[],'Weder fehlgeschlagene noch gewöhnliche Ersetzungen geben Speicher frei');
select throws_ok($$select public.marketplace_take_superseded_listing_images(21)$$,'22023',null,'Bereinigung bleibt auf 20 Dateien begrenzt');
set local role authenticated;
update image_test_context d set body=public.marketplace_commit_listing_image(d.body->>'id',7,n.body->>'id',d.body#>>'{images,0,id}',true)
  from image_test_context n where d.kind='crop-draft' and n.kind='saved';
select is(body#>>'{images,0,id}',(select body->>'id' from image_test_context where kind='saved'),'Das fertige JPEG ersetzt die alte ID')
  from image_test_context where kind='crop-draft';
select is(body#>'{photoOptions,crops}','{}'::jsonb,'Der alte Zuschnitt wird nicht nochmals angewandt') from image_test_context where kind='crop-draft';
set local role service_role;
select is(public.marketplace_take_superseded_listing_images(),array[body->>'storagePath'],'Nur der exakt ersetzte Pfad wird freigegeben')
  from image_test_context where kind='crop-c';
select is(public.marketplace_take_superseded_listing_images(1),array[body->>'storagePath'],'Nach fehlgeschlagener Storage-Löschung bleibt der Pfad abrufbar')
  from image_test_context where kind='crop-c';
set local role authenticated;
select throws_ok($$select public.marketplace_set_listing_image_order(d.body->>'id',8,array[n.body->>'id'])
  from image_test_context d,image_test_context n where d.kind='crop-draft' and n.kind='crop-c'$$,'42501',null,
  'Ein bereits zur Entfernung freigegebener Pfad kann nicht erneut ausgewählt werden');
reset role;
select * from finish();
rollback;
