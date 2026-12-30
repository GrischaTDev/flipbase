\set on_error_stop on
begin;
-- Ablauf eines Cloud-Inserats: ein Browserlauf je Relist, begrenzte Wiederholung und eindeutige Endzustände.
delete from public.vinted_listing_categories;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values('46600000-0000-4000-8000-000000000001','authenticated','authenticated','listing-attempts@example.test','{}','{}');
insert into public.platform_operators(user_id) values('46600000-0000-4000-8000-000000000001');
insert into public.workspaces(id,name) values('46600000-0000-4000-8000-000000000011','Inserierversuche');
insert into public.workspace_members(workspace_id,user_id,role) values('46600000-0000-4000-8000-000000000011','46600000-0000-4000-8000-000000000001','owner');
insert into public.marketplace_connections(id,workspace_id,display_name,execution_mode,status,external_account_id) values('46600000-0000-4000-8000-000000000021','46600000-0000-4000-8000-000000000011','Cloud','cloud','connected','46601');
insert into public.marketplace_browser_profiles(workspace_id,connection_id,provider_profile_id) values('46600000-0000-4000-8000-000000000011','46600000-0000-4000-8000-000000000021','listing-attempts-profile');
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,body) values('46600000-0000-4000-8000-000000000011','46600000-0000-4000-8000-000000000021','publication','46610','{"title":"Original","publicationState":"active"}');
create temporary table attempt_context(draft jsonb,job_id bigint,claim jsonb,result jsonb);
grant all on attempt_context to authenticated,service_role;
select set_config('request.jwt.claim.sub','46600000-0000-4000-8000-000000000001',true);
set local role authenticated;
select public.marketplace_approve_listings('46600000-0000-4000-8000-000000000011','46600000-0000-4000-8000-000000000021','46601');
insert into attempt_context(draft) select public.marketplace_create_listing_draft('46600000-0000-4000-8000-000000000011','46600000-0000-4000-8000-000000000021','{"title":"Versuchsjacke","description":"Gebraucht","priceCents":1200,"currency":"EUR","categoryId":1223,"conditionId":2,"packageSizeId":2}');
reset role;
insert into public.marketplace_listing_images(workspace_id,draft_id,storage_path,file_name,mime_type,byte_size,state,created_by)
select '46600000-0000-4000-8000-000000000011',(draft->>'id')::bigint,'46600000-0000-4000-8000-000000000011/'||(draft->>'id')||'/46600000-0000-4000-8000-000000000041.jpg','test.jpg','image/jpeg',123,'ready','46600000-0000-4000-8000-000000000001' from attempt_context;
update public.marketplace_listing_drafts set image_ids=array(select id from public.marketplace_listing_images where created_by='46600000-0000-4000-8000-000000000001') where id=(select (draft->>'id')::bigint from attempt_context);
insert into storage.objects(bucket_id,name,metadata) select 'marketplace-listing-media',storage_path,'{"size":123,"mimetype":"image/jpeg"}' from public.marketplace_listing_images where created_by='46600000-0000-4000-8000-000000000001';
set local role service_role;
select public.marketplace_worker_claim('46600000-0000-4000-8000-000000000051');
select public.marketplace_browser_capacity_report(worker_id,worker_epoch,1) from public.marketplace_worker_runtime where id=1;
reset role;

create function pg_temp.current_job() returns public.marketplace_listing_jobs language sql volatile as $$
  select job from public.marketplace_listing_jobs job where id=(select job_id from attempt_context);
$$;
create function pg_temp.claim() returns jsonb language sql volatile as $$
  update attempt_context set claim=public.marketplace_cloud_listing_claim('46600000-0000-4000-8000-000000000051',1,'46600000-0000-4000-8000-000000000061') returning claim;
$$;
create function pg_temp.begin_write() returns boolean language sql volatile as $$
  select public.marketplace_cloud_listing_begin('46600000-0000-4000-8000-000000000011','46600000-0000-4000-8000-000000000021',job_id::text,(claim->>'claimToken')::uuid,'46600000-0000-4000-8000-000000000051',1) is not null from attempt_context;
$$;
create function pg_temp.finish(p_result jsonb,p_stage text default null,p_can_continue boolean default false,p_is_retryable boolean default false) returns jsonb language sql volatile as $$
  select public.marketplace_cloud_listing_finish('46600000-0000-4000-8000-000000000011','46600000-0000-4000-8000-000000000021',job_id::text,(claim->>'claimToken')::uuid,'46600000-0000-4000-8000-000000000051',1,
    p_result,p_stage,p_can_continue=>p_can_continue,p_is_retryable=>p_is_retryable) from attempt_context;
$$;
create function pg_temp.utc_now() returns text language sql volatile as $$
  select to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
$$;
create function pg_temp.close_browser() returns void language sql volatile as $$
  update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where worker_id='46600000-0000-4000-8000-000000000051' and state in ('active','stopping');
$$;

-- Neuanlage: Ein technischer Aussetzer vor dem Veröffentlichen wird genau einmal wiederholt.
savepoint new_listing;
set local role authenticated;
update attempt_context set job_id=(public.marketplace_enqueue_listing(draft->>'id',1,'publish','46600000-0000-4000-8000-000000000071',false)->>'id')::bigint;
reset role;
select isnt(pg_temp.claim(),null,'Der erste Versuch wird übernommen');
select is((pg_temp.current_job()).attempt_count,1::smallint,'Die Übernahme zählt den Versuch');
select is(pg_temp.finish('{"outcome":"failed","errorCode":"provider_unavailable"}','photo_upload_network',p_is_retryable=>true)->>'state','queued','Ein Aussetzer beim Hochladen stellt den Auftrag erneut an');
select is((pg_temp.current_job()).stage,'photo_upload_network','Der Schritt des ersten Aussetzers bleibt erkennbar');
select is((pg_temp.current_job()).error_code,null,'Ein wartender Auftrag trägt keinen Fehler');
select is(pg_temp.finish('{"outcome":"failed","errorCode":"provider_unavailable"}','photo_upload_network',p_is_retryable=>true)->>'state','queued','Doppelte Zustellung verbraucht keinen weiteren Versuch');
select is((pg_temp.current_job()).attempt_count,1::smallint,'Die Versuchszahl steigt nur mit einer Übernahme');
select pg_temp.close_browser();
select isnt(pg_temp.claim(),null,'Der zweite Versuch wird übernommen');
savepoint second_attempt;
select is(pg_temp.finish('{"outcome":"failed","errorCode":"provider_unavailable"}','photo_upload_network',p_is_retryable=>true)->>'state','failed','Nach zwei Versuchen endet der Auftrag als gescheitert');
rollback to savepoint second_attempt;
select is(pg_temp.finish('{"outcome":"failed","errorCode":"provider_rejected"}','save_rejected')->>'state','failed','Eine Ablehnung durch Vinted wird nicht wiederholt');
rollback to savepoint second_attempt;
-- Absturz in der Vorbereitung.
select pg_temp.close_browser();
select public.marketplace_expire_cloud_listing_attempts();
select is((pg_temp.current_job()).state,'failed','Auch wiederholte Abstürze in der Vorbereitung enden sichtbar');
select is((pg_temp.current_job()).error_code,'timeout','Der Absturz wird als Zeitüberschreitung ausgewiesen');
select isnt((pg_temp.current_job()).finished_at,null,'Ein so beendeter Auftrag hat ein Ende');
rollback to savepoint second_attempt;
-- Absturz während der Veröffentlichung.
select ok(pg_temp.begin_write(),'Die Veröffentlichung beginnt');
select pg_temp.close_browser();
select public.marketplace_expire_cloud_listing_attempts();
select is((pg_temp.current_job()).state,'outcome_unknown','Nur eine begonnene Veröffentlichung kann unklar enden');
select isnt((pg_temp.current_job()).finished_at,null,'Ein unklarer Auftrag kann später freigegeben werden');
rollback to savepoint new_listing;

-- Relist ohne Termin und Wartezeit.
update public.marketplace_listing_drafts set relist_external_id='46610' where id=(select (draft->>'id')::bigint from attempt_context);
savepoint relisting;
set local role authenticated;
update attempt_context set job_id=(public.marketplace_enqueue_relisting(draft->>'id',1,'46600000-0000-4000-8000-000000000072',false)->>'id')::bigint;
reset role;
select is(pg_temp.claim()->'snapshot'->>'relistStage','delete','Der Relist beginnt mit der Löschung');
select ok(pg_temp.begin_write(),'Die Löschung beginnt');
savepoint deleting;
select pg_temp.close_browser();
select public.marketplace_expire_cloud_listing_attempts();
select is((pg_temp.current_job()).state,'queued','Ein Absturz während der Löschung wird wiederholt');
select is((pg_temp.current_job()).started_at,null,'Der wiederholte Löschversuch beginnt von vorn');
select is(pg_temp.claim()->'snapshot'->>'relistStage','delete','Der zweite Versuch prüft die Löschung erneut');
rollback to savepoint deleting;
update attempt_context set result=jsonb_build_object('outcome','relisting_deleted','externalId','46610','externalAccountId','46601','verifiedAt',pg_temp.utc_now());
savepoint deleted;
select is(pg_temp.finish(result)->>'state','queued','Ohne Fortsetzung wartet die Veröffentlichung auf den nächsten Browserlauf') from attempt_context;
select is((pg_temp.current_job()).attempt_count,0::smallint,'Die Veröffentlichung erhält eigene Versuche');
rollback to savepoint deleted;
update public.marketplace_listing_jobs set lease_expires_at=clock_timestamp()-interval '1 second' where id=(select job_id from attempt_context);
select is(pg_temp.finish(result,p_can_continue=>true)->>'state','queued','Eine abgelaufene Reservierung wird nicht weiterverwendet') from attempt_context;
rollback to savepoint deleted;
select is(pg_temp.finish(result,p_can_continue=>true)->>'state','claimed','Nach der Löschung macht derselbe Browserlauf weiter') from attempt_context;
select is(pg_temp.finish(result,p_can_continue=>true)->>'state','claimed','Der doppelte Löschbeleg ändert nichts') from attempt_context;
select ok((select relist_deleted_at is not null and relist_deleted_account_id='46601' from public.marketplace_listing_drafts where id=(select (draft->>'id')::bigint from attempt_context)),'Der Löschbeleg ist vor der Veröffentlichung gespeichert');
select is(public.marketplace_cloud_listing_check('46600000-0000-4000-8000-000000000011','46600000-0000-4000-8000-000000000021',job_id::text,(claim->>'claimToken')::uuid,'46600000-0000-4000-8000-000000000051',1)->>'active','true','Die Freigabe gilt im selben Lauf weiter') from attempt_context;
savepoint continued;
select pg_temp.close_browser();
select public.marketplace_expire_cloud_listing_attempts();
select is((pg_temp.current_job()).state,'queued','Ein Absturz zwischen Löschung und Veröffentlichung wird wiederholt');
select is(pg_temp.claim()->'snapshot'->>'relistStage','publish','Der nächste Versuch veröffentlicht, ohne erneut zu löschen');
rollback to savepoint continued;
select is(pg_temp.finish('{"outcome":"failed","errorCode":"provider_unavailable"}','values',p_is_retryable=>true)->>'state','queued','Ein Aussetzer nach der Löschung wird wiederholt');
-- Ohne gewählten Termin darf eine lange Störung das gelöschte Inserat nicht pausieren.
select pg_temp.close_browser();
update public.marketplace_listing_jobs set relist_publish_at=clock_timestamp()-interval '3 hours' where id=(select job_id from attempt_context);
set local role authenticated;
select public.marketplace_read_listing_jobs('46600000-0000-4000-8000-000000000011');
reset role;
select is((pg_temp.current_job()).state,'queued','Ein gelöschtes Inserat ohne Termin bleibt nach einer Störung fällig');
select isnt(pg_temp.claim(),null,'Es wird nach der Störung veröffentlicht');
rollback to savepoint continued;
select ok(pg_temp.begin_write(),'Die Veröffentlichung beginnt im selben Browserlauf');
select is(pg_temp.finish(jsonb_build_object('outcome','confirmed','action','publish','externalId','46611','externalAccountId','46601','providerState','active','verifiedAt',pg_temp.utc_now()))->>'state','confirmed','Der Relist ist mit einem Browserlauf abgeschlossen');
select is((pg_temp.current_job()).attempt_count,1::smallint,'Für die Veröffentlichung genügt ein Versuch');
rollback to savepoint continued;

-- Ungeklärter Relist: Freigabe erst nach eigener Kontrolle und vollständigem Abgleich.
select ok(pg_temp.begin_write(),'Die Veröffentlichung beginnt');
select is(pg_temp.finish('{"outcome":"outcome_unknown","errorCode":"provider_unconfirmed_save_response"}','save_response')->>'state','outcome_unknown','Ohne Rückmeldung bleibt die Veröffentlichung unklar');
create function pg_temp.release() returns void language sql volatile as $$
  select public.marketplace_release_uncertain_listing_draft(job.workspace_id,job.draft_id::text,job.draft_revision,job.id::text,job.version) from public.marketplace_listing_jobs job where id=(select job_id from attempt_context);
$$;
-- Steht das neue Inserat doch im Kleiderschrank, wird es dem Relist zugeordnet.
savepoint published_after_all;
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,observed_at,body) values('46600000-0000-4000-8000-000000000011','46600000-0000-4000-8000-000000000021','publication','46612',clock_timestamp(),
  '{"title":"Versuchsjacke","text":"Gebraucht","textState":"loaded","price":12,"currency":"EUR","publicationState":"active","listingContent":{"categoryId":1223},"imageUrls":["https://images1.vinted.net/t/a/f800/1.jpeg"]}');
insert into public.marketplace_listing_statistic_items(workspace_id,connection_id,external_id,first_seen_at,last_seen_at,title)
values('46600000-0000-4000-8000-000000000011','46600000-0000-4000-8000-000000000021','46612',clock_timestamp(),clock_timestamp(),'Versuchsjacke') on conflict do nothing;
create function pg_temp.assign(p_external_id text default null) returns jsonb language sql volatile as $$
  select public.marketplace_reconcile_existing_publication(job.workspace_id,job.id::text,job.version,p_external_id) from public.marketplace_listing_jobs job where id=(select job_id from attempt_context);
$$;
-- Auch nach einer unsicheren Sofortprüfung und ohne Vinteds spätere Detailangaben.
savepoint unclear_check;
update public.marketplace_listing_jobs set error_code='provider_unconfirmed_saved_item_check',stage='save_check_unavailable',
  provider_result='{"outcome":"outcome_unknown","errorCode":"provider_unconfirmed_saved_item_check"}' where id=(select job_id from attempt_context);
-- Beim Ändern bliebe der Detailstand erhalten; eine frisch importierte Karte hat noch keinen.
with card as (delete from public.marketplace_account_entries where connection_id='46600000-0000-4000-8000-000000000021' and external_id='46612' returning *)
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,observed_at,body)
select workspace_id,connection_id,kind,external_id||'0',observed_at,body-'listingContent' from card;
update public.marketplace_account_entries set external_id='46612' where connection_id='46600000-0000-4000-8000-000000000021' and external_id='466120';
select ok((select not body ? 'listingContent' from public.marketplace_account_entries where connection_id='46600000-0000-4000-8000-000000000021' and external_id='46612'),'Die Karte hat noch keine Detailangaben');
set local role authenticated;
select is(pg_temp.assign()->>'externalId','46612','Eine unsichere Sofortprüfung verhindert die Zuordnung nicht');
select is(pg_temp.assign('46612')->'job'->>'state','confirmed','Der Relist endet mit dem vorhandenen Inserat statt mit einem zweiten');
reset role;
rollback to savepoint unclear_check;
-- Auch mit bereits bekannter neuer Artikelnummer bleibt die Zuordnung nach unsicherer Sofortprüfung möglich.
update public.marketplace_listing_jobs set external_id='46612',error_code='provider_unconfirmed_saved_item_check',stage='save_check_unavailable',
  provider_result='{"outcome":"outcome_unknown","errorCode":"provider_unconfirmed_saved_item_check","externalId":"46612","externalAccountId":"46601"}' where id=(select job_id from attempt_context);
set local role authenticated;
select is(pg_temp.assign()->>'externalId','46612','Auch mit bekannter Artikelnummer findet die Zuordnung das passende Inserat');
select is(pg_temp.assign('46612')->'job'->>'state','confirmed','Auch mit bekannter Artikelnummer schließt die Zuordnung den Relist ab');
reset role;
rollback to savepoint unclear_check;
update public.marketplace_account_entries set body=jsonb_set(body,'{listingContent,categoryId}','1224') where connection_id='46600000-0000-4000-8000-000000000021' and external_id='46612';
set local role authenticated;
select is(pg_temp.assign()->>'status','unavailable','Eine abweichende Kategorie wird weiterhin nicht zugeordnet');
reset role;
rollback to savepoint unclear_check;
set local role authenticated;
select is(pg_temp.assign()->>'externalId','46612','Das passende neue Inserat wird vorgeschlagen');
select is(pg_temp.assign('46612')->'job'->>'state','confirmed','Die bestätigte Zuordnung schließt den Relist ab');
reset role;
select is((select external_id from public.marketplace_account_entries where id=(pg_temp.current_job()).relist_entry_id),'46612','Die ursprüngliche Karte führt das neue Inserat weiter');
select is((select count(*) from public.marketplace_account_entries where connection_id='46600000-0000-4000-8000-000000000021' and kind='publication'),1::bigint,'Es bleibt genau eine Karte');
select isnt((pg_temp.current_job()).relist_imported_at,null,'Der Relist wartet nicht auf einen weiteren Import');
rollback to savepoint published_after_all;
update public.marketplace_listing_jobs set lease_expires_at=null where id=(select job_id from attempt_context);
delete from public.marketplace_operations where connection_id='46600000-0000-4000-8000-000000000021';
set local role authenticated;
select throws_ok($$select pg_temp.release()$$,'55000',null,'Ohne vollständigen Abgleich bleibt der Relist gesperrt');
reset role;
insert into public.marketplace_operations(workspace_id,connection_id,requested_by,state,observed_at,finished_at,source_results)
values('46600000-0000-4000-8000-000000000011','46600000-0000-4000-8000-000000000021','46600000-0000-4000-8000-000000000001','succeeded',clock_timestamp(),clock_timestamp(),'{"publications":{"status":"complete"}}');
update public.marketplace_account_entries set body='{"title":"Versuchsjacke","publicationState":"active"}' where connection_id='46600000-0000-4000-8000-000000000021' and external_id='46610';
-- Auch wenn Vinted bereits eine neue Kennung vergeben, das Inserat aber nicht bestätigt oder
-- direkt wieder entfernt hat (`provider_unconfirmed_saved_item_check`), bleibt ein Relist nach
-- vollständigem Kleiderschrankabgleich freigebbar – außer die Kennung steht dort noch.
savepoint saved_item_check_with_id;
update public.marketplace_listing_jobs
  set external_id='46613', error_code='provider_unconfirmed_saved_item_check', stage='save_check_unavailable',
      provider_result='{"outcome":"outcome_unknown","errorCode":"provider_unconfirmed_saved_item_check","externalId":"46613","externalAccountId":"46601"}'
  where id=(select job_id from attempt_context);
savepoint saved_item_check_other_code;
update public.marketplace_listing_jobs set error_code='provider_unconfirmed_save_navigation' where id=(select job_id from attempt_context);
set local role authenticated;
select throws_ok($$select pg_temp.release()$$,'40001',null,'Andere unklare Fehlercodes mit neuer Kennung bleiben gesperrt');
reset role;
rollback to savepoint saved_item_check_other_code;
savepoint saved_item_check_present;
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,observed_at,body)
values('46600000-0000-4000-8000-000000000011','46600000-0000-4000-8000-000000000021','publication','46613',clock_timestamp(),'{"title":"Andere Jacke","publicationState":"hidden"}');
set local role authenticated;
select throws_ok($$select pg_temp.release()$$,'55000',null,'Steht die neue Kennung noch im Kleiderschrank, bleibt die Freigabe gesperrt');
reset role;
rollback to savepoint saved_item_check_present;
set local role authenticated;
select lives_ok($$select pg_temp.release()$$,'Ohne Treffer im Kleiderschrank lässt sich ein Relist nach ungeklärter Sofortprüfung trotz neuer Kennung freigeben');
select ok((pg_temp.current_job()).state='failed' and (pg_temp.current_job()).error_code='publish_released_after_review' and (pg_temp.current_job()).external_id='46613','Die historische Kennung bleibt erhalten, während der Relist fortsetzbar wird');
select is(public.marketplace_enqueue_relisting(draft->>'id',1,'46600000-0000-4000-8000-000000000075',false)->>'state','queued','Nach Freigabe trotz neuer Kennung lässt sich der Relist wieder einreihen') from attempt_context;
reset role;
rollback to savepoint saved_item_check_with_id;
set local role authenticated;
select lives_ok($$select pg_temp.release()$$,'Die erhaltene Karte des gelöschten Originals blockiert die Freigabe nicht');
select ok((pg_temp.current_job()).state='failed' and (pg_temp.current_job()).error_code='publish_released_after_review','Der freigegebene Relist ist gescheitert und damit fortsetzbar');
select is(public.marketplace_enqueue_relisting(draft->>'id',1,'46600000-0000-4000-8000-000000000073',false)->>'state','queued','Danach lässt sich der Relist ausdrücklich neu starten') from attempt_context;
reset role;
rollback to savepoint relisting;

-- Gewählter Termin: Die Löschung darf vorher laufen, danach gilt weiter die Verspätungsregel.
set local role authenticated;
update attempt_context set job_id=(public.marketplace_enqueue_relisting(draft->>'id',1,'46600000-0000-4000-8000-000000000074',false,clock_timestamp()+interval '1 hour','Europe/Berlin')->>'id')::bigint;
reset role;
select is(public.marketplace_listing_next_step_timing(pg_temp.current_job(),clock_timestamp()),'due','Die Löschung ist vor dem Termin fällig');
select pg_temp.claim();
select pg_temp.begin_write();
update attempt_context set result=jsonb_build_object('outcome','relisting_deleted','externalId','46610','externalAccountId','46601','verifiedAt',pg_temp.utc_now());
select is(pg_temp.finish(result,p_can_continue=>true)->>'state','queued','Vor dem Termin wird nicht weiter veröffentlicht') from attempt_context;
select is(public.marketplace_listing_next_step_timing(pg_temp.current_job(),clock_timestamp()),'not_due','Die Veröffentlichung wartet auf den Termin');
select is(public.marketplace_listing_next_step_timing(pg_temp.current_job(),clock_timestamp()+interval '2 hours'),'paused','Ein deutlich verpasster Termin pausiert');

select ok(not has_function_privilege('authenticated','public.marketplace_cloud_listing_finish(uuid,uuid,text,uuid,uuid,bigint,jsonb,text,boolean,boolean)','EXECUTE'),'Clients können keine Versuche abschließen');
select ok(not has_function_privilege('authenticated','public.marketplace_listing_next_step_timing(public.marketplace_listing_jobs,timestamptz)','EXECUTE'),'Die Fälligkeit bleibt intern');
select * from finish();
rollback;
