\set ON_ERROR_STOP on
begin;
\ir .generated/vinted_cloud_transport.sql.inc
set local search_path=public,extensions;
select no_plan();

insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
 ('38800000-0000-4000-8000-000000000001','authenticated','authenticated','favorite-draft-owner@example.test','{}','{}'),
 ('38800000-0000-4000-8000-000000000002','authenticated','authenticated','favorite-draft-other@example.test','{}','{}');
insert into public.platform_operators(user_id) values('38800000-0000-4000-8000-000000000001');
insert into public.workspaces(id,name) values('38800000-0000-4000-8000-000000000011','Favoriten-Entwurf');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('38800000-0000-4000-8000-000000000011','38800000-0000-4000-8000-000000000001','owner');
insert into public.marketplace_connections(id,workspace_id,display_name,execution_mode,status,external_account_id) values
 ('38800000-0000-4000-8000-000000000021','38800000-0000-4000-8000-000000000011','Lokales Konto','local','connected','123'),
 ('38800000-0000-4000-8000-000000000022','38800000-0000-4000-8000-000000000011','Cloud-Konto','cloud','connected','124');
insert into public.marketplace_local_extension_grants(workspace_id,connection_id,approved_by,token_hash,external_account_id,expires_at,messages_read,messages_send) values
 ('38800000-0000-4000-8000-000000000011','38800000-0000-4000-8000-000000000021','38800000-0000-4000-8000-000000000001',repeat('d',64),'123',clock_timestamp()+interval '1 hour',true,true);
insert into public.marketplace_browser_profiles(workspace_id,connection_id,provider_profile_id) values
 ('38800000-0000-4000-8000-000000000011','38800000-0000-4000-8000-000000000022','favorite-draft-profile');
insert into public.marketplace_account_entries(id,workspace_id,connection_id,kind,external_id,body,sort_at) values
 ('38800000-0000-4000-8000-000000000031','38800000-0000-4000-8000-000000000011','38800000-0000-4000-8000-000000000021','publication','456','{"title":"Boots","price":20,"currency":"EUR","imageUrl":"https://images.example.test/boots.jpg","isClosed":false,"isReserved":false}',clock_timestamp()),
 ('38800000-0000-4000-8000-000000000032','38800000-0000-4000-8000-000000000011','38800000-0000-4000-8000-000000000022','publication','457','{"title":"Mantel","price":40,"currency":"EUR","isClosed":false,"isReserved":false}',clock_timestamp());
insert into public.marketplace_native_favorite_notifications(id,workspace_id,connection_id,external_event_id,owner_account_id,entry_id,item_id,actor_id,actor_name,actor_avatar_url,actor_feedback_count,actor_feedback_reputation,title,event_at) values
 ('38800000-0000-4000-8000-000000000041','38800000-0000-4000-8000-000000000011','38800000-0000-4000-8000-000000000021','38800000-0000-4000-8000-000000000051','123','38800000-0000-4000-8000-000000000031','456','789','anna_vintage','https://images.example.test/anna.jpg',15,0.98,'Boots',clock_timestamp()-interval '5 minutes'),
 ('38800000-0000-4000-8000-000000000042','38800000-0000-4000-8000-000000000011','38800000-0000-4000-8000-000000000022','38800000-0000-4000-8000-000000000052','124','38800000-0000-4000-8000-000000000032','457','790',null,null,null,null,'Mantel',clock_timestamp()-interval '5 minutes');

create function pg_temp.draft(p_id uuid default '38800000-0000-4000-8000-000000000041') returns jsonb language sql as $$
  select public.marketplace_read_favorite_chat_draft('38800000-0000-4000-8000-000000000011',p_id);
$$;
create function pg_temp.start(p_request uuid,p_text text,p_offer bigint default null,p_id uuid default '38800000-0000-4000-8000-000000000041') returns jsonb language sql as $$
  select public.marketplace_start_favorite_chat('38800000-0000-4000-8000-000000000011',p_id,p_request,p_text,p_offer);
$$;
create function pg_temp.local_claim() returns jsonb language sql as $$
  select public.marketplace_local_favorite_claim('38800000-0000-4000-8000-000000000011','38800000-0000-4000-8000-000000000021',repeat('d',64),true);
$$;
create temporary table draft_context(body jsonb);
grant all on draft_context to authenticated,service_role;

select ok(not has_function_privilege('anon','public.marketplace_start_favorite_chat(uuid,uuid,uuid,text,bigint)','execute'),'Anonyme Nutzer können keinen Favoriten-Chat starten');
select ok(not has_function_privilege('anon','public.marketplace_read_favorite_chat_draft(uuid,uuid)','execute'),'Anonyme Nutzer können keinen Entwurf lesen');

select set_config('request.jwt.claim.sub','38800000-0000-4000-8000-000000000002',true);
set local role authenticated;
select throws_ok($$select pg_temp.draft()$$,'42501',null,'Fremde Personen lesen keinen Entwurf');
reset role;

select set_config('request.jwt.claim.sub','38800000-0000-4000-8000-000000000001',true);
set local role authenticated;
select is(pg_temp.draft()->>'canStart','true','Ein Favorit ohne Gespräch kann mit lokaler Freigabe starten');
select is(pg_temp.draft()->>'actorName','anna_vintage','Der Entwurf liefert den Benutzernamen des Interessenten direkt mit');
select is(pg_temp.draft()->>'actorAvatarUrl','https://images.example.test/anna.jpg','Der Entwurf liefert das Profilbild des Interessenten direkt mit');
select is(pg_temp.draft()->>'imageUrl','https://images.example.test/boots.jpg','Der Entwurf zeigt das Artikelbild');
select is(pg_temp.draft()->'request','null'::jsonb,'Noch kein Auftrag vorhanden');
select throws_ok($$select pg_temp.start('38800000-0000-4000-8000-000000000061','Hallo',999)$$,'22023',null,'Angebot unter dem halben Preis wird abgelehnt');
select throws_ok($$select pg_temp.start('38800000-0000-4000-8000-000000000061','Hallo',2000)$$,'22023',null,'Angebot zum vollen Preis wird abgelehnt');
select throws_ok($$select pg_temp.start('38800000-0000-4000-8000-000000000061','   ')$$,'22023',null,'Leere Nachricht wird abgelehnt');
select is(pg_temp.start('38800000-0000-4000-8000-000000000061','Hallo, ich habe dir ein Angebot gemacht.',1500)#>>'{request,state}','queued','Erste Nachricht mit Angebot wird vorgemerkt');
select is(pg_temp.draft()#>>'{request,offerPriceCents}','1500','Der gewünschte Angebotspreis bleibt sichtbar');
select is(pg_temp.draft()->>'canStart','false','Ein wartender Auftrag sperrt einen zweiten Start');
select is(pg_temp.start('38800000-0000-4000-8000-000000000061','Hallo, ich habe dir ein Angebot gemacht.',1500)#>>'{request,state}','queued','Wiederholte gleiche Anfrage ist idempotent');
select throws_ok($$select pg_temp.start('38800000-0000-4000-8000-000000000061','Anderer Text',1500)$$,'23505',null,'Gleiche Anfragekennung mit anderem Inhalt wird abgelehnt');
select throws_ok($$select pg_temp.start('38800000-0000-4000-8000-000000000062','Noch einmal')$$,'23505',null,'Eine zweite Nachricht an denselben Favoriten wird abgelehnt');
reset role;

select is((select origin||':'||(offer_config->>'type')||':'||(offer_config->>'value')||':'||message_offer_base_price_cents from public.marketplace_favorite_message_events where actor_id='789'),'manual:amount:5:2000','Angebot wird als fester Nachlass zum gesehenen Preis gespeichert');
select is(public.marketplace_local_favorites_state('38800000-0000-4000-8000-000000000011','38800000-0000-4000-8000-000000000021',repeat('d',64))->>'enabled','true','Der wartende Entwurf weckt die Erweiterung trotz ausgeschalteter Automatik');
insert into draft_context select pg_temp.local_claim()->'command';
select is((select body->>'stage'||':'||(body->>'actorId')||':'||(body->>'text') from draft_context),'message:789:Hallo, ich habe dir ein Angebot gemacht.','Die Erweiterung erhält den Text aus dem Entwurf');
select lives_ok($$select public.marketplace_local_favorite_start('38800000-0000-4000-8000-000000000011','38800000-0000-4000-8000-000000000021',repeat('d',64),(body->>'id')::uuid,(body->>'claimToken')::uuid) from draft_context$$,'Manueller Auftrag startet ohne Automatik');
select lives_ok($$select public.marketplace_local_favorite_message_sent('38800000-0000-4000-8000-000000000011','38800000-0000-4000-8000-000000000021',repeat('d',64),(body->>'id')::uuid,(body->>'claimToken')::uuid,'901','902','903') from draft_context$$,'Nachrichtenbeleg wird gespeichert');
select is((select body->>'title' from public.marketplace_account_entries where workspace_id='38800000-0000-4000-8000-000000000011' and kind='conversation' and external_id='902'),'anna_vintage','Sofort angelegter Favoritenchat übernimmt den gespeicherten Benutzernamen statt Gespräch');
select is((select offer_state from public.marketplace_favorite_message_events where actor_id='789'),'pending','Das Angebot folgt nach dem bestätigten Text');
delete from draft_context;
insert into draft_context select pg_temp.local_claim()->'command';
select is((select body->>'stage' from draft_context),'offer','Die Erweiterung erhält danach den Angebotsauftrag');
select lives_ok($$select public.marketplace_local_favorite_offer_start('38800000-0000-4000-8000-000000000011','38800000-0000-4000-8000-000000000021',repeat('d',64),(body->>'id')::uuid,(body->>'claimToken')::uuid,2000,1500) from draft_context$$,'Angebot startet zum gesehenen Preis');

set local role authenticated;
select is(pg_temp.draft()#>>'{request,offerState}','sending','Der Entwurf zeigt den laufenden Angebotsversand');
select is(jsonb_array_length(public.marketplace_read_favorite_messages('38800000-0000-4000-8000-000000000011','38800000-0000-4000-8000-000000000021')->'events'),0,'Manuelle Aufträge erscheinen nicht im Automatik-Verlauf');
reset role;

-- Cloud: Der Entwurf läuft ohne eingeschaltete Automatik über die Nachrichtenfreigabe.
set local role authenticated;
select is(pg_temp.draft('38800000-0000-4000-8000-000000000042')->>'canSend','false','Ohne Cloud-Nachrichtenfreigabe ist kein Versand möglich');
select throws_ok($$select pg_temp.start('38800000-0000-4000-8000-000000000071','Hallo',null,'38800000-0000-4000-8000-000000000042')$$,'42501',null,'Cloud-Start verlangt die Nachrichtenfreigabe');
select pg_temp.prepare_cloud_test_transport('38800000-0000-4000-8000-000000000011','38800000-0000-4000-8000-000000000022','124');
select is(pg_temp.start('38800000-0000-4000-8000-000000000071','Hallo aus der Cloud',null,'38800000-0000-4000-8000-000000000042')#>>'{request,state}','queued','Cloud-Entwurf wird vorgemerkt');
reset role;
set local role service_role;
select public.marketplace_worker_claim('38800000-0000-4000-8000-000000000081');
select public.marketplace_browser_capacity_report(worker_id,worker_epoch,1) from public.marketplace_worker_runtime where id=1;
-- Ein manueller Chat kann einen wartenden automatischen Auftrag für denselben Favoriten übernehmen.
update public.marketplace_favorite_message_events set cloud_retry_at=now()+interval '2 minutes'
  where origin='manual' and connection_id='38800000-0000-4000-8000-000000000022';
select is(public.marketplace_browser_next_work()->>'kind','favorite_message','Manueller Entwurf wartet nicht auf eine frühere Automatik oder den Abgleichsplan');
delete from draft_context;
insert into draft_context select public.marketplace_cloud_favorite_claim('38800000-0000-4000-8000-000000000081',1,'38800000-0000-4000-8000-000000000082');
select is((select body->>'userId' from draft_context),'38800000-0000-4000-8000-000000000001','Cloud-Sitzung läuft im Namen der anfragenden Person');
select is((select body#>>'{command,text}' from draft_context),'Hallo aus der Cloud','Cloud-Auftrag trägt den Entwurfstext');
select is((select (body->>'settingsVersion')::int from draft_context),1,'Worker erhält eine gültige Versionsangabe');
select is(public.marketplace_cloud_favorite_check('38800000-0000-4000-8000-000000000011','38800000-0000-4000-8000-000000000022',(body->>'eventId')::uuid,(body->>'claimToken')::uuid,'38800000-0000-4000-8000-000000000081',1,'message')->>'active','true','Leasecheck akzeptiert den manuellen Auftrag') from draft_context;
reset role;
delete from draft_context;
insert into draft_context select to_jsonb(authorization_version) from public.marketplace_cloud_message_permissions where connection_id='38800000-0000-4000-8000-000000000022';
set local role authenticated;
select pg_temp.expire_cloud_test_transport('38800000-0000-4000-8000-000000000011','38800000-0000-4000-8000-000000000022',body::text::bigint) from draft_context;
reset role;
select is((select state||':'||error_code from public.marketplace_favorite_message_events where actor_id='790'),'cancelled:authorization_expired','Widerruf der Nachrichtenfreigabe verwirft den nicht begonnenen Cloud-Auftrag');

select * from finish();
rollback;
