\set on_error_stop on
begin;
-- Diese Ablauf-Fixtures verwenden synthetische Artikeldaten. Die Katalogprüfung hat einen eigenen Test.
delete from public.vinted_listing_categories;
set local search_path=public,extensions;
select no_plan();

insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values('46900000-0000-4000-8000-000000000001','authenticated','authenticated','relisting-lifecycle@example.test','{}','{}');
insert into public.platform_operators(user_id) values('46900000-0000-4000-8000-000000000001');
insert into public.workspaces(id,name) values('46900000-0000-4000-8000-000000000011','Relist-Lebenszyklus');
insert into public.workspace_members(workspace_id,user_id,role) values('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000001','owner');
insert into public.marketplace_connections(id,workspace_id,display_name,status,external_account_id) values('46900000-0000-4000-8000-000000000021','46900000-0000-4000-8000-000000000011','Relist','connected','46901');
insert into public.marketplace_browser_profiles(workspace_id,connection_id,provider_profile_id) values('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021','relist-profile');
insert into public.marketplace_browser_sessions(public_id,workspace_id,connection_id,started_by,provider_profile_id,expires_at)
values('46900000-0000-4000-8000-000000000031','46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021','46900000-0000-4000-8000-000000000001','relist-profile',clock_timestamp()+interval '1 hour');
insert into public.marketplace_account_entries(id,workspace_id,connection_id,kind,external_id,body,observed_at)
values('46900000-0000-4000-8000-000000000041','46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021','publication','46910',
  jsonb_build_object('title','Original','text','Alte Beschreibung','textState','loaded','price',20,'currency','EUR','publicationState','active','createdAt',clock_timestamp()-interval '1 day','metrics',jsonb_build_object('views',200,'favorites',9)),clock_timestamp()-interval '1 minute');
create temporary table relist_context(draft jsonb,job jsonb,source_body jsonb,source_sort timestamptz,foreign_job_id bigint,previous_job_id text,verified_at timestamptz,operation_count bigint);
grant all on relist_context to authenticated,service_role;
insert into relist_context(source_body,source_sort) select body,sort_at from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041';
set local role authenticated;
select set_config('request.jwt.claim.sub','46900000-0000-4000-8000-000000000001',true);
select public.marketplace_approve_listings('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021','46901');
update relist_context set draft=public.marketplace_create_relisting_draft('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021',
  '{"title":"Neu angeboten","description":"Originalbeschreibung","priceCents":2200,"currency":"EUR","categoryId":1223,"conditionId":2,"packageSizeId":2,"brandLabel":"Neue Marke","sizeLabel":"M"}','46900000-0000-4000-8000-000000000051','46910');
reset role;
insert into public.marketplace_listing_images(workspace_id,draft_id,storage_path,file_name,mime_type,byte_size,state,created_by)
select '46900000-0000-4000-8000-000000000011',(draft->>'id')::bigint,'46900000-0000-4000-8000-000000000011/'||(draft->>'id')||'/'||image.name||'.jpg','original.jpg','image/jpeg',123,'ready','46900000-0000-4000-8000-000000000001'
from relist_context cross join (values('46900000-0000-4000-8000-000000000061'),('46900000-0000-4000-8000-000000000062')) image(name);
update public.marketplace_listing_drafts set image_ids=array(select id from public.marketplace_listing_images where draft_id=(select (draft->>'id')::bigint from relist_context) order by id) where id=(select (draft->>'id')::bigint from relist_context);
insert into storage.objects(bucket_id,name,metadata) select 'marketplace-listing-media',storage_path,'{"size":123,"mimetype":"image/jpeg"}' from public.marketplace_listing_images where created_by='46900000-0000-4000-8000-000000000001';
set local role authenticated;
update relist_context set job=public.marketplace_enqueue_relisting(draft->>'id',1,'46900000-0000-4000-8000-000000000071',false,null,null,300);
select is((select job->>'relistEntryId' from relist_context),'46900000-0000-4000-8000-000000000041','Annahme bindet dieselbe Flipbase-UUID');
select is(public.marketplace_read_relisting_plans('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021')->'items'->0->'job'->>'relistEntryId','46900000-0000-4000-8000-000000000041','Plan ist schon vor Löschbeleg an der ursprünglichen Karte sichtbar');
select is(jsonb_array_length(public.marketplace_list_listing_drafts('46900000-0000-4000-8000-000000000011')->'items'),0,'Relist-Arbeitsstand erscheint nicht in der normalen Entwurfsliste');
reset role;

create function pg_temp.relist_import(p_entries jsonb,p_publication_status text default 'complete') returns jsonb language sql as $$
  select public.marketplace_apply_vinted_import('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021','46900000-0000-4000-8000-000000000031','46900000-0000-4000-8000-000000000001',
    -- Der Anbieterstand liegt bereits zu Beginn der Importanweisung vor.
    jsonb_build_object('identity',jsonb_build_object('id','46901'),'observedAt',statement_timestamp(),
      'entries',jsonb_build_array(jsonb_build_object('kind','profile','externalId','46901','sortAt',clock_timestamp(),'body',jsonb_build_object('feedbacks','[]'::jsonb)))||p_entries,
      'areas',jsonb_set('{"profile":{"status":"complete"},"publications":{},"conversations":{"status":"complete"},"messages":{"status":"complete"},"sales":{"status":"complete"},"feedback":{"status":"complete"}}'::jsonb,
        '{publications,status}',to_jsonb(p_publication_status))));
$$;
set local role service_role;
select lives_ok($$select pg_temp.relist_import(jsonb_build_array(jsonb_build_object('kind','publication','externalId','46910','sortAt',clock_timestamp(),'body',jsonb_build_object('title','Veralteter Import','price',1))))$$,'Import während Vorbereitung bleibt erfolgreich');
select is((select body from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),(select source_body from relist_context),'Vorbereitung schützt den vollständigen Originalinhalt');
select lives_ok($$select pg_temp.relist_import('[]')$$,'Vollständiger Import darf während Relist ohne alte Anzeige ankommen');
select is((select sort_at from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),(select source_sort from relist_context),'Fehlende Quelle wird weder geprunt noch umsortiert');

reset role;
update public.marketplace_listing_jobs set relist_entry_id=null where id=(select (job->>'id')::bigint from relist_context);
set local role authenticated;
select public.marketplace_read_relisting_plans('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021');
select is((select relist_entry_id::text from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'46900000-0000-4000-8000-000000000041','Alter Auftrag wird beim Planlesen ohne Migrations-Backfill sicher gebunden');
reset role;
-- Der folgende Zustand entspricht dem separat geprüften bestätigten Löschbeleg.
update public.marketplace_listing_drafts set relist_deleted_at=clock_timestamp(),relist_deleted_account_id='46901' where id=(select (draft->>'id')::bigint from relist_context);
update public.marketplace_listing_jobs set relist_publish_at=clock_timestamp()+interval '5 minutes' where id=(select (job->>'id')::bigint from relist_context);
set local role service_role;
select lives_ok($$select pg_temp.relist_import('[]')$$,'Import in der Löschlücke lässt die Karte bestehen');
select is((select body from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),(select source_body from relist_context),'Wartezeit verändert den Originalinhalt nicht');
reset role;
update public.marketplace_listing_jobs set state='failed',error_code='listing_read_failed' where id=(select (job->>'id')::bigint from relist_context);
set local role authenticated;
select throws_ok(
  $statement$select public.marketplace_cancel_listing_job((select job->>'id' from relist_context),(select version from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)))$statement$,
  '22023',null,'Fehlgeschlagener Relist nach bestätigter Löschung kann nicht freigegeben werden');
reset role;
set local role service_role;
select lives_ok($$select pg_temp.relist_import('[]')$$,'Fehlgeschlagener Relist bleibt gegen Prune geschützt');
select is((select count(*) from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),1::bigint,'Fehler löscht die ursprüngliche Karte nicht');
set local role authenticated;
update relist_context set job=public.marketplace_enqueue_relisting(draft->>'id',1,'46900000-0000-4000-8000-000000000072',false);
select is((select job->>'relistEntryId' from relist_context),'46900000-0000-4000-8000-000000000041','Wiederaufnahme verwendet dieselbe Karte');
reset role;
update public.marketplace_listing_jobs set state='writing',started_at=clock_timestamp() where id=(select (job->>'id')::bigint from relist_context);
set local role service_role;
select lives_ok($$select pg_temp.relist_import(jsonb_build_array(jsonb_build_object('kind','publication','externalId','46911','sortAt',clock_timestamp(),'body',jsonb_build_object('title','Alter neuer Entwurf','price',1,'currency','EUR','brand','Entwurfsmarke','size','XS','publicationState','active','imageUrl','https://images.example.test/new.jpg','metrics',jsonb_build_object('views',3,'favorites',1)))))$$,'Neue Anzeige darf vor ihrem verspäteten Bestätigungsbeleg schon importiert sein');
reset role;
with foreign_draft as (
  insert into public.marketplace_listing_drafts(workspace_id,connection_id,content,created_by,relist_external_id)
    select workspace_id,connection_id,snapshot->'content',requested_by,'46911' from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context) returning id
), foreign_job as (
  insert into public.marketplace_listing_jobs(workspace_id,connection_id,draft_id,permission_id,requested_by,request_id,request_hash,draft_revision,authorization_version,external_account_id,execution_mode,action,snapshot,state,relist_entry_id)
    select job.workspace_id,job.connection_id,foreign_draft.id,job.permission_id,job.requested_by,'46900000-0000-4000-8000-000000000073',job.request_hash,1,job.authorization_version,job.external_account_id,job.execution_mode,job.action,jsonb_set(job.snapshot,'{relistExternalId}','"46911"'),'failed',entry.id
    from public.marketplace_listing_jobs job cross join foreign_draft join public.marketplace_account_entries entry on entry.connection_id=job.connection_id and entry.external_id='46911'
    where job.id=(select (relist_context.job->>'id')::bigint from relist_context) returning id
) update relist_context set foreign_job_id=(select id from foreign_job);
set local role service_role;
select throws_ok($$select public.marketplace_listing_finish_job((select listing_job from public.marketplace_listing_jobs listing_job where listing_job.id=(select (relist_context.job->>'id')::bigint from relist_context)),
  jsonb_build_object('outcome','confirmed','action','publish','externalId','46911','externalAccountId','46901','providerState','active','verifiedAt',to_char(statement_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))$$,'23505',null,'Neue Cachezeile mit eigenem anderem Relist wird nicht blind gelöscht');
select is((select state from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'writing','Zuordnungskollision rollt auch die Jobbestätigung zurück');
select is((select external_id from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),'46910','Zuordnungskollision erhält die alte Karte unverändert');
reset role;
delete from public.marketplace_listing_jobs where id=(select foreign_job_id from relist_context);
-- Eine abgerissene Speichern-Antwort darf nur durch genau die neu hochgeladenen Fotos aufgelöst werden.
savepoint missing_save_response;
set local role service_role;
create function pg_temp.finish_photo_receipt(p_folders jsonb,p_account text default '46901') returns jsonb language sql as $$
  select public.marketplace_listing_finish_job(j,jsonb_build_object('outcome','outcome_unknown','errorCode','provider_unconfirmed_save_response',
    'externalAccountId',p_account,'uploadedPhotoFolders',p_folders))
  from public.marketplace_listing_jobs j where j.id=(select (job->>'id')::bigint from relist_context);
$$;
create function pg_temp.photo_candidate(p_id text,p_folder text,p_changes jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('kind','publication','externalId',p_id,'sortAt',clock_timestamp(),'body',jsonb_build_object(
    'title','Neu angeboten','text','Originalbeschreibung','textState','loaded','price',22,'currency','EUR','size','M',
    'brand','Neue Marke','publicationState','active','imageUrls',jsonb_build_array('https://images2.vinted.net/t/'||p_folder||'/f800/abcd0123.jpeg',
      'https://images2.vinted.net/t/'||repeat('c',33)||'/f800/deaf0123.jpeg'))||p_changes);
$$;
select throws_ok($$select pg_temp.finish_photo_receipt('[]')$$,'22023',null,'Leere Fotofolge belegt keinen Relist');
select throws_ok($$select pg_temp.finish_photo_receipt(jsonb_build_array(repeat('a',33)))$$,'22023',null,'Alle Fotos müssen zu genau diesem Auftrag gehören');
select throws_ok($$select pg_temp.finish_photo_receipt(jsonb_build_array(repeat('a',33),repeat('c',33)),'46902')$$,'22023',null,'Fremdes Konto kann keinen Fotobeleg liefern');
select lives_ok($$select pg_temp.finish_photo_receipt(jsonb_build_array(repeat('a',33),repeat('c',33)))$$,'Der Schreibversuch sichert die Kennungen der angenommenen Fotos');
select lives_ok($$select pg_temp.finish_photo_receipt(jsonb_build_array(repeat('a',33),repeat('c',33)))$$,'Doppelte Zustellung desselben Fotobelegs ist idempotent');
select throws_ok($$select pg_temp.finish_photo_receipt(jsonb_build_array(repeat('b',33),repeat('c',33)))$$,'23505',null,'Ein anderer Beleg kann angenommene Fotos nicht ersetzen');
select ok(exists(select 1 from public.marketplace_operations where connection_id='46900000-0000-4000-8000-000000000021' and state='queued'),'Fehlende Erstellungsnummer mit Fotobeleg fordert einen Kontoabruf an');
create function pg_temp.confirmation_pending() returns boolean language sql as $$
  select (public.marketplace_listing_job_document(j)->>'confirmationPending')::boolean from public.marketplace_listing_jobs j
    where j.id=(select (job->>'id')::bigint from relist_context);
$$;
select is(pg_temp.confirmation_pending(),true,'Der wartende eigene Kontoabruf prüft den Relist ohne Erstellungsnummer');
savepoint check_import_status;
reset role;
update public.marketplace_operations set state='running',started_at=clock_timestamp() where connection_id='46900000-0000-4000-8000-000000000021' and state='queued';
select is(pg_temp.confirmation_pending(),true,'Die Anzeige bleibt während des laufenden Kontoabrufs aktiv');
update public.marketplace_operations set state='failed',finished_at=clock_timestamp(),error_code='access' where connection_id='46900000-0000-4000-8000-000000000021' and state='running';
insert into public.marketplace_connections(id,workspace_id,display_name,status,external_account_id)
  values('46900000-0000-4000-8000-000000000024','46900000-0000-4000-8000-000000000011','Weiteres Konto','connected','46902');
insert into public.marketplace_operations(workspace_id,connection_id,requested_by,authorization_kind,authorization_version)
  values('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000024','46900000-0000-4000-8000-000000000001','manual_read',1);
select is(pg_temp.confirmation_pending(),false,'Nach dem eigenen Abruffehler zählt kein fremder Kontoabruf als Nachprüfung');
rollback to savepoint check_import_status;
select throws_ok($$select pg_temp.finish_photo_receipt(jsonb_build_array(repeat('a',33),repeat('a',33)))$$,'22023',null,'Doppelte Fotoordner sind kein eindeutiger Beleg');
select pg_temp.relist_import(jsonb_build_array(pg_temp.photo_candidate('46913',repeat('b',33))));
select pg_temp.relist_import(jsonb_build_array(pg_temp.photo_candidate('46913',repeat('a',33),jsonb_build_object('imageUrls',jsonb_build_array(
  'https://images2.vinted.net/t/'||repeat('c',33)||'/f800/deaf0123.jpeg','https://images2.vinted.net/t/'||repeat('a',33)||'/f800/abcd0123.jpeg')))));
select is((select state from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'outcome_unknown','Dieselben Fotos in falscher Reihenfolge bestätigen keinen Relist');
select pg_temp.relist_import(jsonb_build_array(pg_temp.photo_candidate('46913',repeat('a',33),'{"price":21}')));
select pg_temp.relist_import(jsonb_build_array(pg_temp.photo_candidate('46913',repeat('a',33),'{"publicationState":"draft"}')));
select pg_temp.relist_import(jsonb_build_array(pg_temp.photo_candidate('46913',repeat('a',33))),'partial');
select is((select state from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'outcome_unknown','Abweichende Fotos, Preis, Entwurf und unvollständiger Kontoabruf bleiben offen');
select is((select external_id from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),'46910','Ein unklarer Vergleich verändert die ursprüngliche Karte nicht');
savepoint ambiguous_photo_receipt;
select pg_temp.relist_import(jsonb_build_array(pg_temp.photo_candidate('46913',repeat('a',33)),pg_temp.photo_candidate('46914',repeat('a',33))));
select pg_temp.relist_import(jsonb_build_array(pg_temp.photo_candidate('46913',repeat('a',33))));
select ok((select state='outcome_unknown' and external_id is null and error_code='provider_ambiguous_relist_photos' from public.marketplace_listing_jobs
  where id=(select (job->>'id')::bigint from relist_context)),'Zwei passende Galerien sperren die automatische Zuordnung dauerhaft');
select is(pg_temp.confirmation_pending(),false,'Zwei passende Galerien beenden den Prüfstatus trotz offenem Kontoabruf');
rollback to savepoint ambiguous_photo_receipt;
select pg_temp.relist_import(jsonb_build_array(pg_temp.photo_candidate('46913',repeat('a',33))));
select ok((select state='confirmed' and external_id='46913' and error_code is null and relist_imported_at is not null from public.marketplace_listing_jobs
  where id=(select (job->>'id')::bigint from relist_context)),'Eindeutige aktive Galerie bestätigt die fehlende Erstellungsnummer');
select is((select external_id from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),'46913','Die bestätigte Anbieterkennung übernimmt die ursprüngliche Flipbase-Karte');
select is((select count(*) from public.marketplace_account_entries where connection_id='46900000-0000-4000-8000-000000000021' and kind='publication'),1::bigint,'Nach dem eigenen Abruf bleibt genau eine Karte');
select is(pg_temp.confirmation_pending(),false,'Nach der Bestätigung endet die Prüfanzeige');
rollback to savepoint missing_save_response;

-- Native Erstellungskennung bleibt trotz nicht verfügbarer Nachprüfung erhalten.
savepoint creation_receipt;
delete from public.marketplace_account_entries where connection_id='46900000-0000-4000-8000-000000000021' and external_id='46911';
set local role service_role;
select public.marketplace_listing_finish_job((select listing_job from public.marketplace_listing_jobs listing_job where listing_job.id=(select (job->>'id')::bigint from relist_context)),
  '{"outcome":"outcome_unknown","errorCode":"provider_unconfirmed_saved_form","externalId":"46911","externalAccountId":"46901"}');
select is((select external_id from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'46911','Unklare Nachprüfung behält die echte neue Vinted-ID');
select is((select state from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'outcome_unknown','Erstellungskennung allein bestätigt keinen Erfolg');
select ok(exists(select 1 from public.marketplace_operations where connection_id='46900000-0000-4000-8000-000000000021' and state='queued'),'Erstellungsbeleg fordert einen lesenden Kontoabgleich an');
select is((select external_id from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),'46910','Ohne eigenen Neuimport bleibt die ursprüngliche Karte erhalten');
select throws_ok($$select public.marketplace_listing_finish_job((select listing_job from public.marketplace_listing_jobs listing_job where listing_job.id=(select (job->>'id')::bigint from relist_context)),
  '{"outcome":"outcome_unknown","errorCode":"provider_unconfirmed_saved_form","externalId":"46912","externalAccountId":"46901"}')$$,'23505',null,'Eine andere neue ID darf den Erstellungsbeleg nicht ersetzen');
select throws_ok($$select public.marketplace_listing_finish_job((select listing_job from public.marketplace_listing_jobs listing_job where listing_job.id=(select (job->>'id')::bigint from relist_context)),
  '{"outcome":"outcome_unknown","errorCode":"provider_unconfirmed_saved_form","externalId":"46911","externalAccountId":"46902"}')$$,'22023',null,'Fremdes Konto liefert keinen Erstellungsbeleg');
select throws_ok($$select public.marketplace_listing_finish_job((select listing_job from public.marketplace_listing_jobs listing_job where listing_job.id=(select (job->>'id')::bigint from relist_context)),
  '{"outcome":"outcome_unknown","errorCode":"provider_unconfirmed_saved_form","externalId":"46910","externalAccountId":"46901"}')$$,'22023',null,'Alte Quellkennung ist keine Neuanlage');
select public.marketplace_listing_finish_job((select listing_job from public.marketplace_listing_jobs listing_job where listing_job.id=(select (job->>'id')::bigint from relist_context)),
  '{"outcome":"outcome_unknown","errorCode":"provider_unconfirmed_saved_navigation"}');
select is((select external_id from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'46911','Späterer Lesefehler ohne eigene Kennung verwirft den belegten Erstellungsbeleg nicht');
select lives_ok($$select pg_temp.relist_import(jsonb_build_array(jsonb_build_object('kind','publication','externalId','46911','sortAt',clock_timestamp(),'body',jsonb_build_object('title','Neu angeboten','price',69.90,'publicationState','active'))))$$,'Eigener aktiver Neuimport löst den unklaren Auftrag atomar auf');
select is((select state from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'confirmed','Eigener Aktivbeleg bestätigt die bekannte Neuanlage automatisch');
select is((select external_id from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),'46911','Automatischer Abgleich verknüpft die ursprüngliche Flipbase-UUID');
select is((select count(*) from public.marketplace_account_entries where connection_id='46900000-0000-4000-8000-000000000021' and kind='publication'),1::bigint,'Automatischer Abgleich hinterlässt genau eine Karte');
select is((select (body->>'price')::numeric from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),69.90::numeric,'Nachträglich geänderter Anbieterpreis bleibt bei der Verknüpfung erhalten');
select ok((select relist_imported_at is not null and error_code is null from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'Auftrag endet ohne Warnung und ohne weiteren Importbedarf');
rollback to savepoint creation_receipt;

savepoint receipt_mismatch;
set local role service_role;
select public.marketplace_listing_finish_job((select listing_job from public.marketplace_listing_jobs listing_job where listing_job.id=(select (job->>'id')::bigint from relist_context)),
  '{"outcome":"outcome_unknown","errorCode":"provider_unconfirmed_saved_photos_match","externalId":"46911","externalAccountId":"46901"}');
select pg_temp.relist_import(jsonb_build_array(jsonb_build_object('kind','publication','externalId','46911','sortAt',clock_timestamp(),'body',jsonb_build_object('title','Neu angeboten','publicationState','active'))));
select is((select state from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'outcome_unknown','Echter Fotowiderspruch wird durch eine aktive Anzeige nicht zum Erfolg');
select is((select count(*) from public.marketplace_account_entries where connection_id='46900000-0000-4000-8000-000000000021' and kind='publication'),1::bigint,'Bekannte Neuanlage erzeugt auch bei Fotowiderspruch keine zweite Karte');
rollback to savepoint receipt_mismatch;

savepoint receipt_draft;
set local role service_role;
select public.marketplace_listing_finish_job((select listing_job from public.marketplace_listing_jobs listing_job where listing_job.id=(select (job->>'id')::bigint from relist_context)),
  '{"outcome":"outcome_unknown","errorCode":"provider_unconfirmed_saved_form","externalId":"46911","externalAccountId":"46901"}');
select pg_temp.relist_import(jsonb_build_array(jsonb_build_object('kind','publication','externalId','46911','sortAt',clock_timestamp(),'body',jsonb_build_object('title','Neu angeboten','publicationState','draft'))));
select is((select state from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'outcome_unknown','Ein Anbieterentwurf beweist keine aktive Veröffentlichung');
select is((select count(*) from public.marketplace_account_entries where connection_id='46900000-0000-4000-8000-000000000021' and kind='publication'),1::bigint,'Bekannter Anbieterentwurf bleibt derselben Karte zugeordnet');
select ok((select relist_imported_at is null from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'Entwurf beendet den ausstehenden Aktivabgleich nicht');
rollback to savepoint receipt_draft;

savepoint missing_receipt;
set local role service_role;
select public.marketplace_listing_finish_job((select listing_job from public.marketplace_listing_jobs listing_job where listing_job.id=(select (job->>'id')::bigint from relist_context)),
  '{"outcome":"outcome_unknown","errorCode":"provider_unconfirmed_save_response"}');
select pg_temp.relist_import(jsonb_build_array(jsonb_build_object('kind','publication','externalId','46911','sortAt',clock_timestamp(),'body',jsonb_build_object('title','Neu angeboten','publicationState','active'))));
select is((select state from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'outcome_unknown','Ohne Erstellungskennung wird keine Anzeige anhand ihres Titels erraten');
select is((select external_id from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),'46910','Ohne Beleg bleibt die ursprüngliche Zuordnung unberührt');
rollback to savepoint missing_receipt;
reset role;

-- Ein unbekanntes Ergebnis kann erst nach Import und manueller Preisänderung bestätigt werden.
savepoint late_confirmation;
update public.marketplace_listing_jobs set state='outcome_unknown' where id=(select (job->>'id')::bigint from relist_context);
update public.marketplace_account_entries set body=jsonb_set(body,'{price}','69.90')
where connection_id='46900000-0000-4000-8000-000000000021' and external_id='46911';
set local role service_role;
update relist_context set job=public.marketplace_listing_finish_job((select listing_job from public.marketplace_listing_jobs listing_job where listing_job.id=(relist_context.job->>'id')::bigint),
  jsonb_build_object('outcome','confirmed','action','publish','externalId','46911','externalAccountId','46901','providerState','active','verifiedAt',to_char(statement_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
select body->>'price' as price, external_id as external_id
from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041' \gset late_
select count(*) as cards from public.marketplace_account_entries where kind='publication' and connection_id='46900000-0000-4000-8000-000000000021' \gset late_
rollback to savepoint late_confirmation;
select is(:'late_price'::numeric,69.90::numeric,'Verspätete Bestätigung erhält den nachträglich geänderten Preis der aktiven Anzeige');
select is(:'late_external_id'::text,'46911'::text,'Nachträgliche Bestätigung behält die ursprüngliche Flipbase-UUID');
select is(:'late_cards'::integer,1,'Nachträgliche Bestätigung führt beide Karten zusammen');
-- Die neue ID kann vor der Publishbestätigung bereits als Anbieterentwurf im Cache liegen.
update public.marketplace_account_entries set body=jsonb_set(body,'{publicationState}','"draft"')
where connection_id='46900000-0000-4000-8000-000000000021' and external_id='46911';
set local role service_role;
update relist_context set job=public.marketplace_listing_finish_job((select listing_job from public.marketplace_listing_jobs listing_job where listing_job.id=(relist_context.job->>'id')::bigint),
  jsonb_build_object('outcome','confirmed','action','publish','externalId','46911','externalAccountId','46901','providerState','active','verifiedAt',to_char(statement_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
select is((select external_id from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),'46911','Bestätigung verknüpft dieselbe UUID atomar mit der neuen Vinted-ID');
select is((select count(*) from public.marketplace_account_entries where kind='publication' and connection_id='46900000-0000-4000-8000-000000000021'),1::bigint,'Neue und alte Cachezeile werden zu genau einer Karte');
select is((select body->>'title' from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),'Neu angeboten','Spätere Bestätigung überstimmt den vorher importierten Entwurfstitel');
select is((select (body->>'price')::numeric from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),22::numeric,'Bestätigter Preis ersetzt den veralteten Entwurfspreis');
select is((select body->>'brand' from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),'Neue Marke','Bestätigte Marke ersetzt die frühere Entwurfsmarke');
select is((select body->>'size' from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),'M','Bestätigte Größe ersetzt die frühere Entwurfsgröße');
select is((select body->>'imageUrl' from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),'https://images.example.test/new.jpg','Echter neuer Fotobeleg bleibt beim Kernwertabgleich erhalten');
select is((select body->>'text' from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),'Originalbeschreibung','Unvollständiger Neuimport erhält die bestätigte Snapshotbeschreibung statt der alten Beschreibung');
select is((select body->>'publicationState' from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),'active','Spätere aktive Publishbestätigung überstimmt einen vorher importierten Anbieterentwurf');
select is((select body->'metrics'->>'views' from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),'3','Neue Anzeige übernimmt ihre echten Aufrufe statt der alten 200');
select ok(not exists(select 1 from public.marketplace_listing_metric_observations observation join public.marketplace_listing_statistic_items item on item.id=observation.statistic_item_id where item.connection_id='46900000-0000-4000-8000-000000000021' and item.external_id='46911' and observation.views=200),'Neue Statistikserie enthält keinen alten Metrikbeleg');
select ok(exists(select 1 from public.marketplace_listing_metric_observations observation join public.marketplace_listing_statistic_items item on item.id=observation.statistic_item_id where item.connection_id='46900000-0000-4000-8000-000000000021' and item.external_id='46910' and observation.views=200),'Alte Statistikserie bleibt erhalten');
select ok((select body->>'occurredAt' is not null and body->'publicationAge'='null'::jsonb from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),'Neue Veröffentlichung verwendet ihren bestätigten Zeitpunkt statt alten Alters');
select lives_ok($$select pg_temp.relist_import(jsonb_build_array(jsonb_build_object('kind','publication','externalId','46910','sortAt',clock_timestamp(),'body',jsonb_build_object('title','Verspätete alte Anzeige'))))$$,'Verspäteter Import der alten Anbieterkennung ist unschädlich');
select is((select count(*) from public.marketplace_account_entries where connection_id='46900000-0000-4000-8000-000000000021' and external_id='46910'),0::bigint,'Alte Anbieterkennung wird nicht wiederbelebt');
select is((select external_id from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),'46911','Verspätete alte Komplettliste prunt die neue Karte nicht vor dem tatsächlichen Neuimport');
select lives_ok($$select pg_temp.relist_import(jsonb_build_array(jsonb_build_object('kind','publication','externalId','46911','sortAt',clock_timestamp(),'body',jsonb_build_object('title','Frischer neuer Cache','publicationState','active','metrics',jsonb_build_object('views',4,'favorites',2)))))$$,'Frischer Neuimport beendet den Übergang');
select ok((select relist_imported_at is not null from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'Nur der akzeptierte Neuimport markiert den Auftrag als übernommen');
set local role authenticated;
select is(jsonb_array_length(public.marketplace_read_relisting_plans('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021')->'items'),0,'Abgeschlossener neuer Auftrag lässt keinen älteren Fehlerplan wieder erscheinen');
select is(public.marketplace_read_listing_metric_changes('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021')->'items'->0->>'views','1','Differenz vergleicht nur die neue Inseratserie');
update relist_context set draft=public.marketplace_create_relisting_draft('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021',
  '{"title":"Erneut anbieten","description":"Originalbeschreibung","priceCents":2400,"currency":"EUR","categoryId":1223,"conditionId":2,"packageSizeId":2}','46900000-0000-4000-8000-000000000081','46911');
reset role;
insert into public.marketplace_listing_images(workspace_id,draft_id,storage_path,file_name,mime_type,byte_size,state,created_by)
select '46900000-0000-4000-8000-000000000011',(draft->>'id')::bigint,'46900000-0000-4000-8000-000000000011/'||(draft->>'id')||'/46900000-0000-4000-8000-000000000082.jpg','original.jpg','image/jpeg',123,'ready','46900000-0000-4000-8000-000000000001' from relist_context;
update public.marketplace_listing_drafts set image_ids=array(select id from public.marketplace_listing_images where draft_id=(select (draft->>'id')::bigint from relist_context)) where id=(select (draft->>'id')::bigint from relist_context);
insert into storage.objects(bucket_id,name,metadata) select 'marketplace-listing-media',storage_path,'{"size":123,"mimetype":"image/jpeg"}' from public.marketplace_listing_images where draft_id=(select (draft->>'id')::bigint from relist_context);
set local role authenticated;
update relist_context set job=public.marketplace_enqueue_relisting(draft->>'id',1,'46900000-0000-4000-8000-000000000083',false);
reset role;
update public.marketplace_listing_jobs set state='failed',error_code='listing_read_failed' where id=(select (job->>'id')::bigint from relist_context);
-- Der neue Freigabeweg muss die echte Anzeige wieder zugänglich machen, ohne
-- den fehlgeschlagenen Auftrag oder seine Diagnose aus der Historie zu löschen.
savepoint failed_relisting_cancellation;
set local role authenticated;
update relist_context set job=public.marketplace_cancel_listing_job(job->>'id',(select version from public.marketplace_listing_jobs where id=(relist_context.job->>'id')::bigint));
select is((select job->>'state' from relist_context),'cancelled','Vor-Delete-Fehler kann ausdrücklich verworfen werden');
select is(jsonb_array_length(public.marketplace_read_relisting_plans('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021')->'items'),0,'Verworfener Vor-Delete-Relist blockiert den Kleiderschrank nicht mehr');
select is((select error_code from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'listing_read_failed','Verwerfen erhält den ursprünglichen Diagnosecode');
rollback to savepoint failed_relisting_cancellation;
set local role authenticated;
update relist_context set job=public.marketplace_edit_relisting_plan(job->>'id',(select version from public.marketplace_listing_jobs where id=(relist_context.job->>'id')::bigint),true);
select is((select editing_previous_state from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'failed','Fehler vor dem Löschen öffnet den bestehenden Editor ohne Terminzwang');
update relist_context set job=public.marketplace_edit_relisting_plan(job->>'id',(job->>'version')::bigint,false);
select is((select job->>'state' from relist_context),'failed','Editor schließen stellt den Vor-Delete-Fehler ohne Neustart wieder her');
update relist_context set job=public.marketplace_edit_relisting_plan(job->>'id',(job->>'version')::bigint,true),previous_job_id=job->>'id';
update relist_context set job=public.marketplace_enqueue_relisting(draft->>'id',1,'46900000-0000-4000-8000-000000000084',false,null,null,0,job->>'id',(job->>'version')::bigint);
select is((select job->>'replacesJobId' from relist_context),(select previous_job_id from relist_context),'Vor-Delete-Retry ohne Termin behält seine Auftragshistorie');
select is((select job->>'relistEntryId' from relist_context),'46900000-0000-4000-8000-000000000041','Auch ein zweiter Relist bleibt derselbe Flipbase-Artikel');
update relist_context set job=public.marketplace_cancel_listing_job(job->>'id',(job->>'version')::bigint);
select is(jsonb_array_length(public.marketplace_read_relisting_plans('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021')->'items'),0,'Cancel vor dem Löschen belebt keinen älteren Fehlerplan wieder');
reset role;
select ok(public.marketplace_relisting_import_allowed('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021','46911'),'Cancel vor dem Löschen hebt den älteren Importschutz auf');
update public.marketplace_listing_drafts set relist_deleted_at=clock_timestamp(),relist_deleted_account_id='46901' where id=(select (draft->>'id')::bigint from relist_context);
set local role authenticated;
select is(public.marketplace_read_relisting_plans('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021')->'items'->0->'job'->>'state','cancelled','Cancel nach belegtem Löschen bleibt an derselben Karte sichtbar');
update relist_context set job=public.marketplace_edit_relisting_plan(job->>'id',(job->>'version')::bigint,true);
update relist_context set job=public.marketplace_edit_relisting_plan(job->>'id',(job->>'version')::bigint,false);
select is((select job->>'state' from relist_context),'cancelled','Schließen des abgebrochenen Plans löst keine Anbieteraktion aus');
reset role;
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where workspace_id='46900000-0000-4000-8000-000000000011' and state in ('active','stopping');
update public.marketplace_operations set state='failed',finished_at=clock_timestamp() where connection_id='46900000-0000-4000-8000-000000000021' and state in ('queued','running','outcome_unknown');
update public.marketplace_connections set execution_mode='local' where id='46900000-0000-4000-8000-000000000021';
set local role authenticated;
select public.marketplace_approve_local_extension('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021',repeat('a',64),'46901');
set local role service_role;
select lives_ok($$select public.marketplace_ingest_local_extension('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021',repeat('a',64),
  jsonb_build_object('identity',jsonb_build_object('id','46901','username','relist'),'observedAt',clock_timestamp(),'publicationsComplete',true,'entries',jsonb_build_array(
    jsonb_build_object('kind','profile','externalId','46901','sortAt',clock_timestamp(),'body',jsonb_build_object('username','relist')),
    jsonb_build_object('kind','publication','externalId','46911','sortAt',clock_timestamp(),'body',jsonb_build_object('title','Lokaler Altstand','publicationState','active')))))$$,'Lokaler Import hält denselben Relist-Schutz auch nach Ausführerwechsel ein');
select is((select body->>'title' from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),'Frischer neuer Cache','Lokaler Import überschreibt die nach Löschung geschützte Karte nicht');
set local role authenticated;
select public.marketplace_revoke_local_extension('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021');
reset role;
update public.marketplace_connections set execution_mode='cloud',status='connected' where id='46900000-0000-4000-8000-000000000021';
update public.marketplace_browser_sessions set state='active',provider_stopped_at=null,expires_at=clock_timestamp()+interval '1 hour' where public_id='46900000-0000-4000-8000-000000000031';
-- Ein älterer bestätigter Auftrag kann vor der Übernahme seines Neuimports weitergelaufen sein.
update public.marketplace_listing_jobs set relist_imported_at=null,relist_entry_id=null where connection_id='46900000-0000-4000-8000-000000000021' and state='confirmed' and external_id='46911';
set local role authenticated;
select public.marketplace_approve_listings('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021','46901');
update relist_context set job=public.marketplace_enqueue_relisting(draft->>'id',1,'46900000-0000-4000-8000-000000000085',false);
reset role;
update public.marketplace_listing_jobs set state='writing',started_at=clock_timestamp() where id=(select (job->>'id')::bigint from relist_context);
update relist_context set verified_at=statement_timestamp();
set local role service_role;
select lives_ok($$select pg_temp.relist_import(jsonb_build_array(jsonb_build_object('kind','publication','externalId','46912','sortAt',clock_timestamp(),'body',
  jsonb_build_object('title','Späterer Anbieterstand','price',31,'currency','EUR','brand','Spätere Marke','size','L','text','Spätere Anbieterbeschreibung','textState','loaded','publicationState','active','metrics',jsonb_build_object('views',7,'favorites',2)))))$$,'Nach dem Publishbeleg gelesener Zielcache darf vor dem Finish eintreffen');
update relist_context set job=public.marketplace_listing_finish_job((select listing_job from public.marketplace_listing_jobs listing_job where listing_job.id=(relist_context.job->>'id')::bigint),
  jsonb_build_object('outcome','confirmed','action','publish','externalId','46912','externalAccountId','46901','providerState','active','verifiedAt',to_char(verified_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
select is((select external_id from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),'46912','Aufeinanderfolgende Relists behalten dieselbe Flipbase-UUID');
select is((select body->>'title' from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),'Späterer Anbieterstand','Tatsächlich nach der Bestätigung gelesener Titel bleibt erhalten');
select is((select (body->>'price')::numeric from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),31::numeric,'Tatsächlich neuerer Anbieterpreis wird nicht durch den Snapshot ersetzt');
select is((select body->>'brand' from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),'Spätere Marke','Tatsächlich neuere Marke bleibt erhalten');
select is((select body->>'size' from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),'L','Tatsächlich neuere Größe bleibt erhalten');
select is((select body->>'text' from public.marketplace_account_entries where id='46900000-0000-4000-8000-000000000041'),'Spätere Anbieterbeschreibung','Tatsächlich neuere geladene Beschreibung bleibt erhalten');
set local role authenticated;
select public.marketplace_read_relisting_plans('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021');
select is((select count(*) from public.marketplace_account_entries where connection_id='46900000-0000-4000-8000-000000000021' and kind='publication'),1::bigint,'Wartung eines früher bestätigten Altjobs stellt keine überholte Anbieter-ID wieder her');
reset role;
update public.marketplace_operations set state='failed',finished_at=clock_timestamp()-interval '2 minutes' where connection_id='46900000-0000-4000-8000-000000000021';
update relist_context set operation_count=(select count(*) from public.marketplace_operations where connection_id='46900000-0000-4000-8000-000000000021');
set local role service_role;
select public.marketplace_request_relisting_import((select listing_job from public.marketplace_listing_jobs listing_job where connection_id='46900000-0000-4000-8000-000000000021' and state='confirmed' and external_id='46911'));
select is((select count(*) from public.marketplace_operations where connection_id='46900000-0000-4000-8000-000000000021'),(select operation_count from relist_context),'Überholter bestätigter Altjob erzeugt keine zusätzlichen Kontoabrufe');
select ok(not has_function_privilege('authenticated','public.marketplace_relink_relisting_entry(public.marketplace_listing_jobs)','execute'),'Client darf keine freie Artikelumverknüpfung aufrufen');
-- Normale Neuveröffentlichung (ohne relistExternalId) mit Erstellungsbeleg und Aktiv-Timeout:
-- muss beim späteren Aktiv-Import bestätigt werden, damit Preisänderungen nicht dauerhaft warten.
reset role;
update public.marketplace_operations set state='failed',finished_at=clock_timestamp()-interval '2 minutes' where connection_id='46900000-0000-4000-8000-000000000021';
set local role authenticated;
update relist_context set draft=public.marketplace_create_listing_draft('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021',
  '{"title":"Cloudmonster Schuh","description":"Neu und ungetragen","priceCents":9890,"currency":"EUR","categoryId":1453,"conditionId":2,"packageSizeId":2,"brandId":331974,"brandLabel":"On Running","sizeId":784,"sizeLabel":"45"}',null,'46900000-0000-4000-8000-000000000091');
reset role;
insert into public.marketplace_listing_images(workspace_id,draft_id,storage_path,file_name,mime_type,byte_size,state,created_by)
select '46900000-0000-4000-8000-000000000011',(draft->>'id')::bigint,'46900000-0000-4000-8000-000000000011/'||(draft->>'id')||'/46900000-0000-4000-8000-000000000092.jpg','shoe.jpg','image/jpeg',123,'ready','46900000-0000-4000-8000-000000000001' from relist_context;
update public.marketplace_listing_drafts set image_ids=array(select id from public.marketplace_listing_images where draft_id=(select (draft->>'id')::bigint from relist_context)) where id=(select (draft->>'id')::bigint from relist_context);
insert into storage.objects(bucket_id,name,metadata) select 'marketplace-listing-media',storage_path,'{"size":123,"mimetype":"image/jpeg"}' from public.marketplace_listing_images where draft_id=(select (draft->>'id')::bigint from relist_context);
set local role authenticated;
update relist_context set job=public.marketplace_enqueue_listing(draft->>'id',1,'publish','46900000-0000-4000-8000-000000000093',false);
reset role;
update public.marketplace_listing_jobs set state='writing',started_at=clock_timestamp() where id=(select (job->>'id')::bigint from relist_context);
set local role service_role;
savepoint release_unconfirmed_publication;
reset role;
update public.marketplace_listing_jobs set state='outcome_unknown',finished_at=clock_timestamp(),
  error_code='provider_unavailable',stage='photo_preview',provider_result='{"outcome":"outcome_unknown","errorCode":"provider_unavailable"}'
where id=(select (job->>'id')::bigint from relist_context);
select is((select public.marketplace_listing_job_document(j)->>'stage' from public.marketplace_listing_jobs j
  where j.id=(select (job->>'id')::bigint from relist_context)),'photo_preview','Die Auftragsdaten nennen den Fehler nach Beginn des Uploads');
create function pg_temp.release_unconfirmed(p_version_offset integer default 0)
returns void language sql as $$
  select public.marketplace_release_uncertain_listing_draft(j.workspace_id,j.draft_id::text,j.draft_revision,j.id::text,j.version+p_version_offset)
  from public.marketplace_listing_jobs j where j.id=(select (job->>'id')::bigint from relist_context);
$$;
set local role authenticated;
select throws_ok($$select pg_temp.release_unconfirmed(-1)$$,'40001',null,'Veralteter Auftrag bleibt gesperrt');
select throws_ok($$select pg_temp.release_unconfirmed()$$,'55000',null,'Entwurf bleibt ohne vollständigen Abgleich gesperrt');
reset role;
insert into public.marketplace_operations(workspace_id,connection_id,requested_by,state,observed_at,finished_at,source_results)
values('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021','46900000-0000-4000-8000-000000000001',
  'succeeded',clock_timestamp(),clock_timestamp(),'{"publications":{"status":"complete"}}');
savepoint release_with_matching_publication;
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,body,observed_at)
values('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021','publication','46998',
  '{"title":" cloudmonster  schuh ","publicationState":"hidden"}',clock_timestamp());
set local role authenticated;
select throws_ok($$select pg_temp.release_unconfirmed()$$,'55000',null,'Ein gleichnamiges verborgenes Inserat blockiert die Freigabe');
rollback to savepoint release_with_matching_publication;
set local role authenticated;
select lives_ok($$select pg_temp.release_unconfirmed()$$,'Nach Abgleich ohne Treffer kann der Nutzer den Entwurf freigeben');
select ok((select state='cancelled' and error_code='publish_released_after_review' and stage='photo_preview'
  from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'Der alte Auftrag behält den dokumentierten Abbruch');
select ok(exists(select 1 from public.marketplace_listing_images where draft_id=(select (draft->>'id')::bigint from relist_context) and state='ready'),
  'Das Originalfoto bleibt am Entwurf gespeichert');
select lives_ok($$select public.marketplace_enqueue_listing((select draft->>'id' from relist_context),1,'publish','46900000-0000-4000-8000-000000000098',false)$$,
  'Erst eine neue ausdrückliche Aktion kann den erhaltenen Entwurf wieder inserieren');
rollback to savepoint release_unconfirmed_publication;
-- Dieselbe normale Neuanlage ohne Erstellungs-ID, aber mit belegter Upload-Galerie.
savepoint normal_publication_photo_receipt;
select lives_ok($$select public.marketplace_listing_finish_job(j,jsonb_build_object('outcome','outcome_unknown',
  'errorCode','provider_unconfirmed_save_response','externalAccountId','46901','uploadedPhotoFolders',jsonb_build_array(repeat('z',33))))
  from public.marketplace_listing_jobs j where j.id=(select (job->>'id')::bigint from relist_context)$$,'Normale Neuveröffentlichung akzeptiert einen eindeutigen Fotobeleg');
select ok((select (public.marketplace_listing_job_document(j)->>'confirmationPending')::boolean from public.marketplace_listing_jobs j
  where j.id=(select (job->>'id')::bigint from relist_context)),'Der Fotobeleg startet einen lesenden Kontoabgleich');
savepoint confirmation_between_syncs;
update public.marketplace_operations set state='succeeded', observed_at=clock_timestamp(), finished_at=clock_timestamp(),
  source_results='{"publications":{"status":"complete"}}'
where connection_id='46900000-0000-4000-8000-000000000021' and state='queued';
insert into public.marketplace_sync_schedules(workspace_id,connection_id,activated_by,enabled,interval_minutes,next_due_at)
values('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021','46900000-0000-4000-8000-000000000001',
  true,3,clock_timestamp()+interval '3 minutes');
select ok((select (public.marketplace_listing_job_document(j)->>'confirmationPending')::boolean from public.marketplace_listing_jobs j
  where j.id=(select (job->>'id')::bigint from relist_context)),'Die Bestätigung bleibt zwischen dem ersten und nächsten geplanten Abgleich offen');
update public.marketplace_sync_schedules set enabled=false where connection_id='46900000-0000-4000-8000-000000000021';
select ok(not (select (public.marketplace_listing_job_document(j)->>'confirmationPending')::boolean from public.marketplace_listing_jobs j
  where j.id=(select (job->>'id')::bigint from relist_context)),'Ohne weiteren geplanten Abgleich endet die aktive Prüfung');
update public.marketplace_sync_schedules set enabled=true where connection_id='46900000-0000-4000-8000-000000000021';
insert into public.marketplace_operations(workspace_id,connection_id,requested_by,state,observed_at,finished_at,source_results)
values('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021','46900000-0000-4000-8000-000000000001',
  'succeeded',clock_timestamp(),clock_timestamp(),'{"publications":{"status":"partial"}}');
select ok((select (public.marketplace_listing_job_document(j)->>'confirmationPending')::boolean from public.marketplace_listing_jobs j
  where j.id=(select (job->>'id')::bigint from relist_context)),'Ein Teilabruf zählt nicht als zweiter vollständiger Abgleich');
insert into public.marketplace_operations(workspace_id,connection_id,requested_by,state,observed_at,finished_at,source_results)
values('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021','46900000-0000-4000-8000-000000000001',
  'succeeded',clock_timestamp(),clock_timestamp(),'{"publications":{"status":"complete"}}');
select ok(not (select (public.marketplace_listing_job_document(j)->>'confirmationPending')::boolean from public.marketplace_listing_jobs j
  where j.id=(select (job->>'id')::bigint from relist_context)),'Nach zwei vollständigen Abgleichen ohne Treffer endet die aktive Prüfung');
rollback to savepoint confirmation_between_syncs;
create function pg_temp.normal_photo_candidate(p_folder text) returns jsonb language sql as $$
  select jsonb_build_object('kind','publication','externalId','46996','sortAt',clock_timestamp(),'body',jsonb_build_object(
    'title','Cloudmonster Schuh','text','Neu und ungetragen','textState','loaded','price',98.9,'currency','EUR','size','45',
    'brand','On Running','publicationState','active','imageUrls',jsonb_build_array('https://images2.vinted.net/t/'||p_folder||'/f800/abcd0123.jpeg')));
$$;
select pg_temp.relist_import(jsonb_build_array(pg_temp.normal_photo_candidate(repeat('z',33))),'partial');
select pg_temp.relist_import(jsonb_build_array(pg_temp.normal_photo_candidate(repeat('y',33))));
select is((select state from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),
  'outcome_unknown','Teilabruf und eine gleichnamige Anzeige mit anderem Foto bestätigen nichts');
-- Dieselbe kompakte Karte kann trotz unterschiedlicher Detail-ID gleich aussehen.
select pg_temp.relist_import(jsonb_build_array(jsonb_set(pg_temp.normal_photo_candidate(repeat('z',33)), '{body,listingContent}', '{"sizeId":785}')));
select is((select state from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),
  'outcome_unknown','Abweichende Detail-Größen-ID schlägt einen zufällig gleichen Anzeigetext');
select pg_temp.relist_import(jsonb_build_array(jsonb_set(pg_temp.normal_photo_candidate(repeat('z',33)), '{body}',
  (pg_temp.normal_photo_candidate(repeat('z',33))->'body')||'{"size":"45 / 11 / 10","listingContent":{"sizeId":784}}'::jsonb)));
select ok((select state='confirmed' and external_id='46996' and error_code is null and relist_imported_at is null
  from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),
  'Vollständiger aktiver Treffer mit Fotobeleg bestätigt die Neuanlage, ohne sie als Relist zu markieren');
rollback to savepoint normal_publication_photo_receipt;
-- Historische Neuanlage: kein Uploadbeleg und keine Anbieter-ID im Job.
savepoint normal_publication_manual_confirmation;
select public.marketplace_listing_finish_job(j,'{"outcome":"outcome_unknown","errorCode":"provider_unconfirmed_save_response"}')
  from public.marketplace_listing_jobs j where j.id=(select (job->>'id')::bigint from relist_context);
create function pg_temp.manual_publication_candidate(p_id text) returns jsonb language sql as $$
  select jsonb_build_object('kind','publication','externalId',p_id,'sortAt',clock_timestamp(),'body',jsonb_build_object(
    'title','Cloudmonster Schuh','text','Neu und ungetragen','textState','loaded','price',98.9,'currency','EUR',
    'publicationState','active','listingContent',jsonb_build_object('categoryId',1453,'brandId',331974,'sizeId',784),
    'imageUrls',jsonb_build_array('https://images2.vinted.net/t/'||repeat('z',33)||'/f800/abcd0123.jpeg')));
$$;
select pg_temp.relist_import(jsonb_build_array(pg_temp.manual_publication_candidate('46995')));
create function pg_temp.resolve_normal_publication(p_external_id text default null, p_version_offset integer default 0)
returns jsonb language sql as $$
  select public.marketplace_reconcile_existing_publication(j.workspace_id,j.id::text,j.version+p_version_offset,p_external_id)
  from public.marketplace_listing_jobs j where j.id=(select (job->>'id')::bigint from relist_context);
$$;
set local role authenticated;
select is(pg_temp.resolve_normal_publication()->>'externalId','46995','Eindeutiger eigener Kandidat wird im Vorschlag zurückgegeben');
select is((select state from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),
  'outcome_unknown','Vorschlag allein ändert den Auftrag nicht');
select is(pg_temp.resolve_normal_publication('46994')->>'status','unavailable','Eine andere Anbieter-ID lässt sich nicht bestätigen');
select is(pg_temp.resolve_normal_publication('46995',-1)->>'status','unavailable','Eine veraltete Auftragsversion kann nicht bestätigt werden');
savepoint ambiguous_manual_candidate;
set local role service_role;
select pg_temp.relist_import(jsonb_build_array(pg_temp.manual_publication_candidate('46995'),pg_temp.manual_publication_candidate('46994')));
set local role authenticated;
select is(pg_temp.resolve_normal_publication('46995')->>'status','unavailable','Ein zweiter gleich passender Treffer verhindert die Zuordnung');
rollback to savepoint ambiguous_manual_candidate;
-- Ohne Detailangaben entscheiden Marke und Größe der Kleiderschrankkarte.
create function pg_temp.manual_candidate_card(p_brand text,p_size text) returns text language plpgsql as $$
begin
  update public.marketplace_account_entries set body=body||jsonb_build_object('listingContent',null,'brand',p_brand,'size',p_size)
    where connection_id='46900000-0000-4000-8000-000000000021' and external_id='46995';
  return coalesce(pg_temp.resolve_normal_publication()->>'externalId','unavailable');
end;
$$;
reset role;
select is(pg_temp.manual_candidate_card('On Running','45 / 11 / 10'),'46995','Passende Marke und Ländergröße der Karte genügen ohne Detailangaben');
select is(pg_temp.manual_candidate_card('On Running','44 / 10 / 9'),'unavailable','Eine andere Größe der Karte verhindert die Zuordnung');
select is(pg_temp.manual_candidate_card('Andere Marke','45'),'unavailable','Eine andere Marke der Karte verhindert die Zuordnung');
rollback to savepoint ambiguous_manual_candidate;
savepoint discard_unknown;
create function pg_temp.discard_unknown(p_revision bigint default 1, p_version_offset integer default 0)
returns void language sql as $$
  select public.marketplace_discard_uncertain_listing_draft(j.workspace_id,j.draft_id::text,p_revision,j.id::text,j.version+p_version_offset)
  from public.marketplace_listing_jobs j where j.id=(select (job->>'id')::bigint from relist_context);
$$;
select throws_ok($$select pg_temp.discard_unknown(1,-1)$$,'40001',null,'Veralteter Auftrag darf nicht geschlossen werden');
select throws_ok($$select pg_temp.discard_unknown(999)$$,'40001',null,'Veralteter Entwurfsstand darf nicht gelöscht werden');
select lives_ok($$select pg_temp.discard_unknown()$$,'Explizites Verwerfen beendet den ungeklärten Versuch und entfernt nur den Entwurf');
select ok((select state='cancelled' and error_code='draft_discarded_after_unconfirmed_publish' from public.marketplace_listing_jobs
  where id=(select (job->>'id')::bigint from relist_context)),'Der ursprüngliche unbekannte Ausgang bleibt im Verlauf unterscheidbar');
select ok(exists(select 1 from public.marketplace_account_entries
  where connection_id='46900000-0000-4000-8000-000000000021' and external_id='46995' and body->>'publicationState'='active'),
  'Die bereits aktive Anbieterveröffentlichung bleibt unberührt');
select ok(not exists(select 1 from jsonb_array_elements(public.marketplace_list_listing_drafts('46900000-0000-4000-8000-000000000011')->'items') row
  where row->>'id'=(select draft->>'id' from relist_context)),'Der verworfene Entwurf erscheint nicht mehr in der Liste');
rollback to savepoint discard_unknown;
select is(pg_temp.resolve_normal_publication('46995')->>'status','confirmed','Explizite Bestätigung verbindet das bereits aktive Inserat mit dem Auftrag');
select is((select external_id from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'46995','Die verifizierte Anbieter-ID steht am bestehenden Auftrag');
select is(pg_temp.resolve_normal_publication('46995')->>'status','unavailable','Wiederholung erstellt oder verändert keinen weiteren Auftrag');
rollback to savepoint normal_publication_manual_confirmation;
update relist_context set job=public.marketplace_listing_finish_job((select listing_job from public.marketplace_listing_jobs listing_job where listing_job.id=(relist_context.job->>'id')::bigint),
  jsonb_build_object('outcome','outcome_unknown','errorCode','provider_unconfirmed_active_evidence','externalId','46999','externalAccountId','46901'));
select is((select state from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'outcome_unknown','Normale Neuveröffentlichung ohne Aktivnachweis bleibt zunächst unklar');
select ok(exists(select 1 from public.marketplace_operations where connection_id='46900000-0000-4000-8000-000000000021' and state='queued' and authorization_kind='manual_read'),'Normale Neuveröffentlichung mit Erstellungsbeleg fordert einen lesenden Kontoabgleich an');
select lives_ok($$select pg_temp.relist_import(jsonb_build_array(
  jsonb_build_object('kind','publication','externalId','46912','sortAt',clock_timestamp(),'body',jsonb_build_object('title','Späterer Anbieterstand','publicationState','active')),
  jsonb_build_object('kind','publication','externalId','46999','sortAt',clock_timestamp(),'body',jsonb_build_object('title','Cloudmonster Schuh','price',98.9,'publicationState','draft'))))$$,'Entwurfsimport bestätigt die normale Neuveröffentlichung noch nicht');
select is((select state from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'outcome_unknown','Anbieterentwurf beendet outcome_unknown einer normalen Neuveröffentlichung nicht');
set local role authenticated;
select is(public.marketplace_account_action_enqueue('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021','46900000-0000-4000-8000-000000000094','price_save',
  jsonb_build_object('entryId',(select id from public.marketplace_account_entries where connection_id='46900000-0000-4000-8000-000000000021' and external_id='46999'),'expectedPriceCents',9890,'priceCents',9400))->'action'->>'waitReason','dependency_unresolved','Unbestätigte Neuveröffentlichung blockiert eine spätere Preisänderung desselben Artikels');
reset role;
update public.marketplace_operations set state='failed',finished_at=clock_timestamp()-interval '2 minutes' where connection_id='46900000-0000-4000-8000-000000000021';
update relist_context set operation_count=(select count(*) from public.marketplace_operations where connection_id='46900000-0000-4000-8000-000000000021');
set local role service_role;
select lives_ok($$select pg_temp.relist_import(jsonb_build_array(
  jsonb_build_object('kind','publication','externalId','46912','sortAt',clock_timestamp(),'body',jsonb_build_object('title','Späterer Anbieterstand','publicationState','active')),
  jsonb_build_object('kind','publication','externalId','46999','sortAt',clock_timestamp(),'body',jsonb_build_object('title','Cloudmonster Schuh','price',98.9,'publicationState','active'))))$$,'Aktiv-Import bestätigt die normale Neuveröffentlichung');
select is((select state from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'confirmed','Aktiv-Import auf demselben Konto schließt die normale Neuveröffentlichung als bestätigt ab');
select is((select provider_state from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'active','Bestätigte normale Neuveröffentlichung erhält den Zustand active');
select is((select count(*) from public.marketplace_operations where connection_id='46900000-0000-4000-8000-000000000021'),(select operation_count from relist_context),'Bestätigte normale Neuveröffentlichung löst keinen zusätzlichen Kontoabruf aus');
select ok(exists(select 1 from public.marketplace_listing_photo_sources where connection_id='46900000-0000-4000-8000-000000000021' and external_id='46999'),'Bestätigte normale Neuveröffentlichung merkt sich die Originalfotoquelle');
set local role authenticated;
select ok((select public.marketplace_account_action_find('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021','46900000-0000-4000-8000-000000000094')->'action'->>'waitReason') is distinct from 'dependency_unresolved','Nach dem bestätigenden Aktiv-Import blockiert die Neuveröffentlichung die Preisänderung nicht mehr');
-- Negativfall: Ein unklarer Fehler ohne bestätigten Nachprüfcode (z. B. timeout) wird durch Import nicht bestätigt.
update relist_context set draft=public.marketplace_create_listing_draft('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021',
  '{"title":"Ungeklärtes Timeout","description":"Beschreibung","priceCents":3500,"currency":"EUR","categoryId":1453,"conditionId":2,"packageSizeId":2,"brandId":331974,"brandLabel":"On Running","sizeId":784,"sizeLabel":"45"}',null,'46900000-0000-4000-8000-000000000095');
reset role;
insert into public.marketplace_listing_images(workspace_id,draft_id,storage_path,file_name,mime_type,byte_size,state,created_by)
select '46900000-0000-4000-8000-000000000011',(draft->>'id')::bigint,'46900000-0000-4000-8000-000000000011/'||(draft->>'id')||'/46900000-0000-4000-8000-000000000096.jpg','timeout.jpg','image/jpeg',123,'ready','46900000-0000-4000-8000-000000000001' from relist_context;
update public.marketplace_listing_drafts set image_ids=array(select id from public.marketplace_listing_images where draft_id=(select (draft->>'id')::bigint from relist_context)) where id=(select (draft->>'id')::bigint from relist_context);
insert into storage.objects(bucket_id,name,metadata) select 'marketplace-listing-media',storage_path,'{"size":123,"mimetype":"image/jpeg"}' from public.marketplace_listing_images where draft_id=(select (draft->>'id')::bigint from relist_context);
set local role authenticated;
update relist_context set job=public.marketplace_enqueue_listing(draft->>'id',1,'publish','46900000-0000-4000-8000-000000000097',false);
reset role;
update public.marketplace_listing_jobs set state='writing',started_at=clock_timestamp() where id=(select (job->>'id')::bigint from relist_context);
set local role service_role;
update relist_context set job=public.marketplace_listing_finish_job((select listing_job from public.marketplace_listing_jobs listing_job where listing_job.id=(relist_context.job->>'id')::bigint),
  jsonb_build_object('outcome','outcome_unknown','errorCode','provider_unconfirmed','externalId','46998','externalAccountId','46901'));
select lives_ok($$select pg_temp.relist_import(jsonb_build_array(
  jsonb_build_object('kind','publication','externalId','46912','sortAt',clock_timestamp(),'body',jsonb_build_object('title','Späterer Anbieterstand','publicationState','active')),
  jsonb_build_object('kind','publication','externalId','46999','sortAt',clock_timestamp(),'body',jsonb_build_object('title','Cloudmonster Schuh','price',98.9,'publicationState','active')),
  jsonb_build_object('kind','publication','externalId','46998','sortAt',clock_timestamp(),'body',jsonb_build_object('title','Ungeklärtes Timeout','price',35,'publicationState','active'))))$$,'Aktiv-Import mit allgemeinem provider_unconfirmed bleibt unschädlich');
select is((select state from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'outcome_unknown','Allgemeiner unklarer Fehlercode wird ohne Nachprüfcode nicht automatisch bestätigt');

-- Vinted-Prüfstatus (delayed_publication -> processing): Fotobeleg bestätigt die Neuanlage direkt als processing,
-- und ein späterer Aktiv-Import überführt den Artikel ohne Fehler in active.
set local role authenticated;
update relist_context set draft=public.marketplace_create_listing_draft('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021',
  '{"title":"Bluse in Prüfung","description":"Cremefarbene Bluse","priceCents":3000,"currency":"EUR","categoryId":1043,"conditionId":2,"packageSizeId":1,"brandId":11425,"brandLabel":"C&A","sizeId":1738,"sizeLabel":"S"}',null,'46900000-0000-4000-8000-000000000098');
reset role;
insert into public.marketplace_listing_images(workspace_id,draft_id,storage_path,file_name,mime_type,byte_size,state,created_by)
select '46900000-0000-4000-8000-000000000011',(draft->>'id')::bigint,'46900000-0000-4000-8000-000000000011/'||(draft->>'id')||'/46900000-0000-4000-8000-000000000099.jpg','bluse.jpg','image/jpeg',123,'ready','46900000-0000-4000-8000-000000000001' from relist_context;
update public.marketplace_listing_drafts set image_ids=array(select id from public.marketplace_listing_images where draft_id=(select (draft->>'id')::bigint from relist_context)) where id=(select (draft->>'id')::bigint from relist_context);
insert into storage.objects(bucket_id,name,metadata) select 'marketplace-listing-media',storage_path,'{"size":123,"mimetype":"image/jpeg"}' from public.marketplace_listing_images where draft_id=(select (draft->>'id')::bigint from relist_context);
set local role authenticated;
update relist_context set job=public.marketplace_enqueue_listing(draft->>'id',1,'publish','46900000-0000-4000-8000-00000000009a',false);
reset role;
update public.marketplace_listing_jobs set state='writing',started_at=clock_timestamp()-interval '1 second' where id=(select (job->>'id')::bigint from relist_context);
set local role service_role;
update relist_context set job=public.marketplace_listing_finish_job((select listing_job from public.marketplace_listing_jobs listing_job where listing_job.id=(relist_context.job->>'id')::bigint),
  jsonb_build_object('outcome','outcome_unknown','errorCode','provider_unconfirmed_save_response','externalAccountId','46901','uploadedPhotoFolders',jsonb_build_array(repeat('p',33))));
-- Ohne gespeicherte Größen-ID zeigt der Kontoabruf nur Vinteds Ländergrößen.
savepoint country_sizes;
create function pg_temp.import_blouse_size(p_size text) returns jsonb language sql as $$
  select pg_temp.relist_import(jsonb_build_array(
    jsonb_build_object('kind','publication','externalId','46912','sortAt',clock_timestamp(),'body',jsonb_build_object('title','Späterer Anbieterstand','publicationState','active')),
    jsonb_build_object('kind','publication','externalId','46997','sortAt',clock_timestamp(),'body',jsonb_build_object(
      'title','Bluse in Prüfung','text','Cremefarbene Bluse','textState','loaded','price',30,'currency','EUR','brand','C&A','size',p_size,
      'imageUrls',jsonb_build_array('https://images1.vinted.net/t/'||repeat('p',33)||'/f800/a1b2c3d4.jpeg'),'publicationState','active'))));
$$;
select lives_ok($$select pg_temp.import_blouse_size('XS / 34 / 6')$$,'Import mit anderer Ländergröße bleibt unschädlich');
select is((select state from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'outcome_unknown','Eine andere Größe bestätigt den Auftrag nicht, auch wenn sie den Buchstaben enthält');
select lives_ok($$select pg_temp.import_blouse_size('S / 36 / 8')$$,'Import mit passender Ländergröße gelingt');
select is((select state from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'confirmed','Die gewählte Größe innerhalb der Ländergrößen bestätigt den Auftrag');
rollback to savepoint country_sizes;
select lives_ok($$select pg_temp.relist_import(jsonb_build_array(
  jsonb_build_object('kind','publication','externalId','46912','sortAt',clock_timestamp(),'body',jsonb_build_object('title','Späterer Anbieterstand','publicationState','active')),
  jsonb_build_object('kind','publication','externalId','46997','sortAt',clock_timestamp(),'body',jsonb_build_object(
    'title','Bluse in Prüfung','text','Cremefarbene Bluse','textState','loaded','price',30,'currency','EUR','brand','C&A','size','S / 36 / 8',
    'listingContent',jsonb_build_object('sizeId',1738),
    'imageUrls',jsonb_build_array('https://images1.vinted.net/t/'||repeat('p',33)||'/f800/a1b2c3d4.jpeg'),
    'publicationState','processing'))))$$,'Import im Prüfstatus processing bestätigt die Neuanlage über den Fotobeleg');
select is((select body->>'publicationState' from public.marketplace_account_entries where connection_id='46900000-0000-4000-8000-000000000021' and kind='publication' and external_id='46997'),'processing','Normalisierungstrigger erhält den Zustand processing');
select is((select state from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'confirmed','Fotobeleg-Import bestätigt den Auftrag auch während der Vinted-Prüfung');
select is((select provider_state from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'processing','Bestätigter Auftrag speichert den Anbieterzustand processing');
select is((select external_id from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'46997','Bestätigter Auftrag übernimmt die neue Vinted-ID');
select lives_ok($$select pg_temp.relist_import(jsonb_build_array(
  jsonb_build_object('kind','publication','externalId','46912','sortAt',clock_timestamp(),'body',jsonb_build_object('title','Späterer Anbieterstand','publicationState','active')),
  jsonb_build_object('kind','publication','externalId','46997','sortAt',clock_timestamp(),'body',jsonb_build_object(
    'title','Bluse in Prüfung','text','Cremefarbene Bluse','textState','loaded','price',30,'currency','EUR','brand','C&A','size','S / 36 / 8',
    'imageUrls',jsonb_build_array('https://images1.vinted.net/t/'||repeat('p',33)||'/f800/a1b2c3d4.jpeg'),
    'publicationState','active'))))$$,'Späterer Aktiv-Import überführt das geprüfte Inserat nach active');
select is((select body->>'publicationState' from public.marketplace_account_entries where connection_id='46900000-0000-4000-8000-000000000021' and kind='publication' and external_id='46997'),'active','Freigegebenes Inserat wechselt sauber von processing auf active');

-- Bekannte Artikelnummer nach unsicherer Sofortprüfung (provider_unconfirmed_saved_item_check):
-- Der Kontoabgleich bestätigt bei passendem Titel, Preis, Währung und Text automatisch (auch wenn relist_imported_at schon gesetzt war)
-- und setzt dadurch sort_at weg von 1970-01-01 auf den Bestätigungszeitpunkt.
set local role authenticated;
update relist_context set draft=public.marketplace_create_listing_draft('46900000-0000-4000-8000-000000000011','46900000-0000-4000-8000-000000000021',
  '{"title":"Adidas T-Shirt M","description":"Rot und Marineblau","priceCents":1699,"currency":"EUR","categoryId":1453,"conditionId":1,"packageSizeId":1,"brandId":14,"brandLabel":"adidas","sizeId":208,"sizeLabel":"M"}',null,'46900000-0000-4000-8000-00000000009b');
reset role;
insert into public.marketplace_listing_images(workspace_id,draft_id,storage_path,file_name,mime_type,byte_size,state,created_by)
select '46900000-0000-4000-8000-000000000011',(draft->>'id')::bigint,'46900000-0000-4000-8000-000000000011/'||(draft->>'id')||'/46900000-0000-4000-8000-00000000009c.jpg','shirt.jpg','image/jpeg',123,'ready','46900000-0000-4000-8000-000000000001' from relist_context;
update public.marketplace_listing_drafts set image_ids=array(select id from public.marketplace_listing_images where draft_id=(select (draft->>'id')::bigint from relist_context)) where id=(select (draft->>'id')::bigint from relist_context);
insert into storage.objects(bucket_id,name,metadata) select 'marketplace-listing-media',storage_path,'{"size":123,"mimetype":"image/jpeg"}' from public.marketplace_listing_images where draft_id=(select (draft->>'id')::bigint from relist_context);
set local role authenticated;
update relist_context set job=public.marketplace_enqueue_listing(draft->>'id',1,'publish','46900000-0000-4000-8000-00000000009d',false);
reset role;
update public.marketplace_listing_jobs set state='writing',started_at=clock_timestamp()-interval '2 seconds' where id=(select (job->>'id')::bigint from relist_context);
set local role service_role;
update relist_context set job=public.marketplace_listing_finish_job((select listing_job from public.marketplace_listing_jobs listing_job where listing_job.id=(relist_context.job->>'id')::bigint),
  jsonb_build_object('outcome','outcome_unknown','errorCode','provider_unconfirmed_saved_item_check','externalId','46996','externalAccountId','46901'));
select lives_ok($$select pg_temp.relist_import(jsonb_build_array(
  jsonb_build_object('kind','publication','externalId','46912','sortAt',clock_timestamp(),'body',jsonb_build_object('title','Späterer Anbieterstand','publicationState','active')),
  jsonb_build_object('kind','publication','externalId','46996','sortAt','1970-01-01T00:00:00Z','body',jsonb_build_object(
    'title','Abweichender Titel','text','Rot und Marineblau','textState','loaded','price',16.99,'currency','EUR','publicationState','active'))))$$,'Import mit abweichendem Titel bleibt unschädlich');
select is((select state from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'outcome_unknown','Abweichender Titel bestätigt provider_unconfirmed_saved_item_check nicht');
select lives_ok($$select pg_temp.relist_import(jsonb_build_array(
  jsonb_build_object('kind','publication','externalId','46912','sortAt',clock_timestamp(),'body',jsonb_build_object('title','Späterer Anbieterstand','publicationState','active')),
  jsonb_build_object('kind','publication','externalId','46996','sortAt','1970-01-01T00:00:00Z','body',jsonb_build_object(
    'title','Adidas T-Shirt M','text','Rot und Marineblau','textState','loaded','price',16.99,'currency','EUR','publicationState','active'))))$$,'Import mit passendem Inhalt bestätigt provider_unconfirmed_saved_item_check');
select is((select state from public.marketplace_listing_jobs where id=(select (job->>'id')::bigint from relist_context)),'confirmed','Passender Aktiv-Import bestätigt bekannten Auftrag nach unsicherer Sofortprüfung');
select ok((select sort_at>'1970-01-01T00:00:00Z'::timestamptz from public.marketplace_account_entries where connection_id='46900000-0000-4000-8000-000000000021' and kind='publication' and external_id='46996'),'Bestätigte Veröffentlichung hebt sort_at über das Ersatzdatum 1970-01-01 hinaus');
select * from finish();
rollback;
