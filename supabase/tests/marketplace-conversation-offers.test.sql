\set ON_ERROR_STOP on
begin;
\ir .generated/vinted_cloud_transport.sql.inc
set local search_path=public,extensions;
select no_plan();

insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
 ('42610000-0000-4000-8000-000000000001','authenticated','authenticated','conversation-offer-owner@example.test','{}','{}'),
 ('42610000-0000-4000-8000-000000000002','authenticated','authenticated','conversation-offer-other@example.test','{}','{}');
insert into public.platform_operators(user_id) values('42610000-0000-4000-8000-000000000001');
insert into public.workspaces(id,name) values('42610000-0000-4000-8000-000000000011','Angebot im bestehenden Chat');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('42610000-0000-4000-8000-000000000011','42610000-0000-4000-8000-000000000001','owner');
insert into public.marketplace_connections(id,workspace_id,display_name,execution_mode,status,external_account_id) values
 ('42610000-0000-4000-8000-000000000021','42610000-0000-4000-8000-000000000011','Lokales Konto','local','connected','123'),
 ('42610000-0000-4000-8000-000000000022','42610000-0000-4000-8000-000000000011','Cloud-Konto','cloud','connected','124');
insert into public.marketplace_local_extension_grants(workspace_id,connection_id,approved_by,token_hash,external_account_id,expires_at,messages_read,messages_send) values
 ('42610000-0000-4000-8000-000000000011','42610000-0000-4000-8000-000000000021','42610000-0000-4000-8000-000000000001',repeat('c',64),'123',clock_timestamp()+interval '1 hour',true,true);
insert into public.marketplace_browser_profiles(workspace_id,connection_id,provider_profile_id) values
 ('42610000-0000-4000-8000-000000000011','42610000-0000-4000-8000-000000000022','conversation-offer-profile');
insert into public.marketplace_account_entries(id,workspace_id,connection_id,kind,external_id,body) values
 ('42610000-0000-4000-8000-000000000031','42610000-0000-4000-8000-000000000011','42610000-0000-4000-8000-000000000021','conversation','777','{"title":"Käufer","partnerId":"789","itemId":"456","isBundle":false}'),
 ('42610000-0000-4000-8000-000000000032','42610000-0000-4000-8000-000000000011','42610000-0000-4000-8000-000000000022','conversation','778','{"title":"Käufer Cloud","partnerId":"790","itemId":"457","isBundle":false}'),
 ('42610000-0000-4000-8000-000000000041','42610000-0000-4000-8000-000000000011','42610000-0000-4000-8000-000000000021','publication','456','{"title":"Jacke","price":20,"currency":"EUR","imageUrl":"https://images.example.test/jacket.jpg","publicationState":"active","isClosed":false,"isReserved":false}'),
 ('42610000-0000-4000-8000-000000000042','42610000-0000-4000-8000-000000000011','42610000-0000-4000-8000-000000000022','publication','457','{"title":"Mantel","price":20,"currency":"EUR","publicationState":"active","isClosed":false,"isReserved":false}');
-- Die automatische Favoritenantwort hat bereits einen normalen Chat erzeugt, aber kein Angebot.
insert into public.marketplace_favorite_message_events(id,workspace_id,connection_id,external_id,actor_id,item_id,event_at,setting_version,title,execution_mode,external_account_id,state,message_text,external_message_id,external_conversation_id)
 values('42610000-0000-4000-8000-000000000051','42610000-0000-4000-8000-000000000011','42610000-0000-4000-8000-000000000021','42610000-0000-4000-8000-000000000052','789','456',clock_timestamp(),1,'Jacke','local','123','sent','Danke für Dein Interesse','900','777');
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,parent_id,body) values
 ('42610000-0000-4000-8000-000000000011','42610000-0000-4000-8000-000000000021','message','900','42610000-0000-4000-8000-000000000031','{"direction":"outbound","messageType":"message","text":"Danke für Dein Interesse"}');

create function pg_temp.offer_state(p_cloud boolean default false) returns jsonb language sql as $$
 select public.marketplace_read_conversation_offer('42610000-0000-4000-8000-000000000011',
  case when p_cloud then '42610000-0000-4000-8000-000000000022'::uuid else '42610000-0000-4000-8000-000000000021'::uuid end,
  case when p_cloud then '42610000-0000-4000-8000-000000000032'::uuid else '42610000-0000-4000-8000-000000000031'::uuid end);
$$;
create function pg_temp.enqueue(p_request uuid default '42610000-0000-4000-8000-000000000061',p_price bigint default 1500,p_original bigint default 2000,p_item text default '456',p_cloud boolean default false) returns jsonb language sql as $$
 select public.marketplace_enqueue_conversation_offer('42610000-0000-4000-8000-000000000011',
  case when p_cloud then '42610000-0000-4000-8000-000000000022'::uuid else '42610000-0000-4000-8000-000000000021'::uuid end,
  case when p_cloud then '42610000-0000-4000-8000-000000000032'::uuid else '42610000-0000-4000-8000-000000000031'::uuid end,
  p_request,p_item,p_original,p_price);
$$;
create function pg_temp.inbound(p_id text default '901') returns uuid language sql as $$
 insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,parent_id,body,sort_at)
 values('42610000-0000-4000-8000-000000000011','42610000-0000-4000-8000-000000000021','message',p_id,'42610000-0000-4000-8000-000000000031',
  jsonb_build_object('direction','inbound','negotiationOffer',jsonb_build_object('offerId',p_id,'transactionId','666','itemId','456','buyerId','789','sellerId','123','originalPriceCents',2000,'offeredPriceCents',1600,'status','pending','currency','EUR')),clock_timestamp()) returning id;
$$;
create temporary table conversation_offer_context(body jsonb);
grant all on conversation_offer_context to authenticated,service_role;
create function pg_temp.claim() returns jsonb language sql as $$
 select public.marketplace_local_negotiation_claim('42610000-0000-4000-8000-000000000011','42610000-0000-4000-8000-000000000021',repeat('c',64));
$$;
create function pg_temp.begin_run() returns jsonb language sql as $$
 select public.marketplace_local_negotiation_begin('42610000-0000-4000-8000-000000000011','42610000-0000-4000-8000-000000000021',repeat('c',64),(body->>'jobId')::uuid,(body->>'claimToken')::uuid) from conversation_offer_context;
$$;
create function pg_temp.finish_run(p_outcome text,p_id text default null) returns jsonb language sql as $$
 select public.marketplace_local_negotiation_finish('42610000-0000-4000-8000-000000000011','42610000-0000-4000-8000-000000000021',repeat('c',64),(body->>'jobId')::uuid,(body->>'claimToken')::uuid,p_outcome,p_id) from conversation_offer_context;
$$;

select ok(not has_function_privilege('anon','public.marketplace_read_conversation_offer(uuid,uuid,uuid)','execute'),'Anonyme Nutzer lesen keine Angebotsfreigabe');
select ok(not has_function_privilege('anon','public.marketplace_enqueue_conversation_offer(uuid,uuid,uuid,uuid,text,bigint,bigint)','execute'),'Anonyme Nutzer beauftragen keine Angebote');
select ok(not has_function_privilege('authenticated','public.marketplace_conversation_offer_context(uuid,uuid,uuid)','execute'),'Die App kann den ungeprüften internen Kontext nicht lesen');
select ok(not has_function_privilege('authenticated','public.marketplace_conversation_offer_pending(uuid,uuid,uuid,text,text,uuid)','execute'),'Die App kann fremde Aufträge nicht über den internen Helper prüfen');
select set_config('request.jwt.claim.sub','42610000-0000-4000-8000-000000000002',true);
set local role authenticated;
select throws_ok($$select pg_temp.offer_state()$$,'42501',null,'Fremde Nutzer können die Freigabe nicht lesen');
select throws_ok($$select pg_temp.enqueue()$$,'42501',null,'Fremde Nutzer können kein Angebot beauftragen');
reset role;
select set_config('request.jwt.claim.sub','42610000-0000-4000-8000-000000000001',true);
set local role authenticated;
select is(pg_temp.offer_state()->>'available','true','Ein bestehender Chat nach reiner Favoritenantwort kann ein Angebot erhalten');
select is(pg_temp.offer_state()->>'canSend','true','Die vorhandene lokale Nachrichtenfreigabe wird verwendet');
select is(pg_temp.offer_state()->>'pending','false','Eine bereits gesendete automatische Nachricht sperrt das Angebot nicht');
select is(pg_temp.offer_state()->>'originalPriceCents','2000','Der Preis stammt aus der eigenen Veröffentlichung');
select is(pg_temp.offer_state()->>'currency','EUR','Nur der bestätigte EUR-Preis wird freigegeben');
select throws_ok($$select public.marketplace_read_conversation_offer('42610000-0000-4000-8000-000000000011','42610000-0000-4000-8000-000000000021','42610000-0000-4000-8000-000000000032')$$,'P0002',null,'Gespräch und Konto dürfen nicht vermischt werden');
select throws_ok($$select pg_temp.enqueue('42610000-0000-4000-8000-000000000061',999)$$,'22023',null,'Weniger als die Hälfte wird abgelehnt');
select throws_ok($$select pg_temp.enqueue('42610000-0000-4000-8000-000000000061',2000)$$,'22023',null,'Der volle Artikelpreis ist kein Rabattangebot');
select throws_ok($$select pg_temp.enqueue('42610000-0000-4000-8000-000000000061',null)$$,'22023',null,'Ein fehlender Preis wird abgelehnt');
select throws_ok($$select pg_temp.enqueue('42610000-0000-4000-8000-000000000061',1500,2200)$$,'40001',null,'Ein veralteter Originalpreis wird abgelehnt');
select throws_ok($$select pg_temp.enqueue('42610000-0000-4000-8000-000000000061',1500,2000,'457')$$,'40001',null,'Ein anderer Artikel kann nicht unter demselben Gespräch gesendet werden');
reset role;

savepoint available_chat;
set local role authenticated;
insert into conversation_offer_context select pg_temp.enqueue();
select is((select body->>'state' from conversation_offer_context),'queued','Das erste manuelle Angebot wird ohne Käuferangebot vorgemerkt');
select is(pg_temp.enqueue()->>'id',(select body->>'id' from conversation_offer_context),'Dieselbe Anfrage liefert denselben Auftrag');
select throws_ok($$select pg_temp.enqueue('42610000-0000-4000-8000-000000000061',1600)$$,'23505',null,'Dieselbe Anfragekennung darf keinen anderen Preis erhalten');
select is(pg_temp.offer_state()->>'pending','true','Ein vorgemerktes manuelles Angebot sperrt ein zweites');
select throws_ok($$select pg_temp.enqueue('42610000-0000-4000-8000-000000000062')$$,'40001',null,'Eine zweite Anfrage kann das wartende manuelle Angebot nicht ersetzen');
reset role;
select is((select count(*) from public.marketplace_negotiation_threads where workspace_id='42610000-0000-4000-8000-000000000011'),0::bigint,'Es wird keine erfundene Transaktion und kein leerer Verhandlungsthread angelegt');
select is((select command from public.marketplace_negotiation_jobs where request_id='42610000-0000-4000-8000-000000000061'),
 '{"kind":"seller_offer","externalConversationId":"777","itemId":"456","buyerId":"789","originalPriceCents":2000,"priceCents":1500,"currency":"EUR"}'::jsonb,'Der Auftrag enthält ausschließlich den gebundenen Verkäuferangebotsvertrag');
select ok((select thread_id is null and message_id is null and source_offer is null from public.marketplace_negotiation_jobs where request_id='42610000-0000-4000-8000-000000000061'),'Käuferangebot und Transaktion werden nicht vorgetäuscht');
select throws_ok($$update public.marketplace_negotiation_jobs set action='counter' where request_id='42610000-0000-4000-8000-000000000061'$$,'23514',null,'Andere Verhandlungsaktionen benötigen weiterhin einen echten Thread');
set local role authenticated;
select is(public.marketplace_read_action_overview('42610000-0000-4000-8000-000000000011','42610000-0000-4000-8000-000000000021')#>>'{actions,0,kind}','send_offer','Die Aktionsübersicht zeigt den neuen Auftragstyp');
select is(public.marketplace_read_action_overview('42610000-0000-4000-8000-000000000011','42610000-0000-4000-8000-000000000021')#>>'{actions,0,itemTitle}','Jacke','Die Aktionsübersicht findet den Artikel auch ohne Verhandlungsthread');
reset role;
set local role service_role;
update conversation_offer_context set body=pg_temp.claim();
select is((select body#>>'{command,kind}' from conversation_offer_context),'seller_offer','Der lokale Executor erhält das neue Angebot');
select is((select body->'sourceOffer' from conversation_offer_context),'null'::jsonb,'Der Claim verlangt kein erfundenes Käuferangebot');
select lives_ok($$select pg_temp.begin_run()$$,'Der lokale Versand beginnt mit derselben einmaligen Schreibfreigabe');
select throws_ok($$select pg_temp.begin_run()$$,'42501',null,'Der Schreibbeginn ist nicht wiederholbar');
select lives_ok($$select pg_temp.finish_run('outcome_unknown')$$,'Ein unklarer Ausgang wird dauerhaft gespeichert');
reset role;
set local role authenticated;
select is(pg_temp.offer_state()->>'pending','true','Ein unklarer Ausgang sperrt weitere Angebote');
select is(pg_temp.enqueue()->>'state','outcome_unknown','Die gleiche Anfrage wiederholt einen unklaren Schreibversuch nicht');
select throws_ok($$select pg_temp.enqueue('42610000-0000-4000-8000-000000000062')$$,'40001',null,'Eine neue Anfrage umgeht keinen unklaren Ausgang');
reset role;
set local role service_role;
select lives_ok($$select pg_temp.finish_run('sent','990')$$,'Ein später bestätigter Beleg kann denselben Versuch klären');
reset role;
set local role authenticated;
select is(pg_temp.offer_state()->>'pending','false','Ein bestätigtes Angebot blockiert den nächsten manuellen Wunsch nicht dauerhaft');
reset role;
rollback to savepoint available_chat;

-- Ein veralteter Lesestand darf nach dem Enqueue keinen Schreibversuch mehr beginnen.
set local role authenticated;
select pg_temp.enqueue();
reset role;
update public.marketplace_account_entries set body=jsonb_set(body,'{price}','22') where id='42610000-0000-4000-8000-000000000041';
select ok(not public.marketplace_negotiation_job_valid(job),'Preisänderung nach dem Enqueue entzieht die Ausführungsfreigabe') from public.marketplace_negotiation_jobs job where request_id='42610000-0000-4000-8000-000000000061';
set local role authenticated;
select is(pg_temp.enqueue()->>'state','queued','Idempotente Wiederholung zeigt den ursprünglichen Auftrag auch nach Preisänderung');
reset role;
set local role service_role;
select is(pg_temp.claim(),null::jsonb,'Der Worker claimt kein Angebot zu einem veralteten Preis');
reset role;
rollback to savepoint available_chat;

-- Nicht verfügbare und fremde Artikel werden bereits vor dem Dialog ausgeschlossen.
-- Der Chat kann den Abschluss vor dem nächsten Veröffentlichungs- oder Verkaufsabgleich kennen.
-- Die Veröffentlichung bleibt hier unverändert aktiv, ein Verkauf ist noch nicht gespeichert.
update public.marketplace_account_entries set body=body||'{"transactionStatus":"Verkauft"}' where id='42610000-0000-4000-8000-000000000031';
set local role authenticated;
select is(pg_temp.offer_state()->>'available','false','Ein als verkauft importierter Chat sperrt eine noch aktiv gespeicherte Veröffentlichung');
select throws_ok($$select pg_temp.enqueue()$$,'P0002',null,'Ein als verkauft importierter Chat kann kein neues Angebot beauftragen');
reset role;
rollback to savepoint available_chat;
update public.marketplace_account_entries set body=body||'{"transactionStatus":"Versendet"}' where id='42610000-0000-4000-8000-000000000031';
set local role authenticated;
select is(pg_temp.offer_state()->>'available','false','Ein als versendet importierter Chat sperrt eine noch aktiv gespeicherte Veröffentlichung');
select throws_ok($$select pg_temp.enqueue()$$,'P0002',null,'Ein als versendet importierter Chat kann kein neues Angebot beauftragen');
reset role;
rollback to savepoint available_chat;
update public.marketplace_account_entries set body=body||'{"transactionStatus":"Transaktion erfolgreich beendet."}' where id='42610000-0000-4000-8000-000000000031';
set local role authenticated;
select is(pg_temp.offer_state()->>'available','false','Ein abgeschlossen importierter Chat sperrt eine noch aktiv gespeicherte Veröffentlichung');
select throws_ok($$select pg_temp.enqueue()$$,'P0002',null,'Ein abgeschlossen importierter Chat kann kein neues Angebot beauftragen');
reset role;
rollback to savepoint available_chat;
update public.marketplace_account_entries set body=body||'{"isClosed":true}' where id='42610000-0000-4000-8000-000000000041';
set local role authenticated;
select is(pg_temp.offer_state()->>'available','false','Geschlossene Artikel haben keinen Angebotsbutton');
select throws_ok($$select pg_temp.enqueue()$$,'P0002',null,'Geschlossene Artikel können auch über die RPC nicht angeboten werden');
reset role;
rollback to savepoint available_chat;
update public.marketplace_account_entries set body=body||'{"isReserved":true}' where id='42610000-0000-4000-8000-000000000041';
set local role authenticated;
select is(pg_temp.offer_state()->>'available','false','Reservierte Artikel sind nicht verfügbar');
reset role;
rollback to savepoint available_chat;
update public.marketplace_account_entries set body=body||'{"publicationState":"hidden"}' where id='42610000-0000-4000-8000-000000000041';
set local role authenticated;
select is(pg_temp.offer_state()->>'available','false','Versteckte Artikel sind nicht verfügbar');
reset role;
rollback to savepoint available_chat;
delete from public.marketplace_account_entries where id='42610000-0000-4000-8000-000000000041';
set local role authenticated;
select is(pg_temp.offer_state()->>'available','false','Ein gelöschter Artikel ist nicht verfügbar');
reset role;
rollback to savepoint available_chat;
update public.marketplace_account_entries set body=body||'{"isBundle":true}' where id='42610000-0000-4000-8000-000000000031';
set local role authenticated;
select is(pg_temp.offer_state()->>'available','false','Ein Paket wird nicht als einzelner Artikel angeboten');
reset role;
rollback to savepoint available_chat;
update public.marketplace_account_entries set body=body||'{"partnerId":"123"}' where id='42610000-0000-4000-8000-000000000031';
set local role authenticated;
select is(pg_temp.offer_state()->>'available','false','Das eigene Konto ist kein Käufer');
reset role;
rollback to savepoint available_chat;
update public.marketplace_account_entries set body=body||'{"itemId":"457"}' where id='42610000-0000-4000-8000-000000000031';
set local role authenticated;
select is(pg_temp.offer_state()->>'available','false','Die Veröffentlichung eines anderen Kontos erteilt keine Verkäuferfreigabe');
reset role;
rollback to savepoint available_chat;
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,body,sort_at)
 values('42610000-0000-4000-8000-000000000011','42610000-0000-4000-8000-000000000021','sale','666','{"sellerId":"123","saleState":"sold","itemIds":["456"],"itemCount":1,"externalConversationId":"777"}',clock_timestamp());
set local role authenticated;
select is(pg_temp.offer_state()->>'available','false','Ein gespeicherter Verkauf sperrt auch eine noch aktiv aussehende Veröffentlichung');
reset role;
rollback to savepoint available_chat;

update public.marketplace_local_extension_grants set messages_send=false where connection_id='42610000-0000-4000-8000-000000000021';
set local role authenticated;
select is(pg_temp.offer_state()->>'available','true','Fehlende Senderechte ändern nicht die Artikelverfügbarkeit');
select is(pg_temp.offer_state()->>'canSend','false','Fehlende lokale Senderechte deaktivieren das Angebot');
select throws_ok($$select pg_temp.enqueue()$$,'42501',null,'Lokale Senderechte sind auch beim Enqueue erforderlich');
reset role;
rollback to savepoint available_chat;
update public.marketplace_connections set account_banned=true,account_banned_at=clock_timestamp() where id='42610000-0000-4000-8000-000000000021';
set local role authenticated;
select is(pg_temp.offer_state()->>'canSend','false','Ein gesperrtes Vinted-Konto kann kein Angebot senden');
select throws_ok($$select pg_temp.enqueue()$$,'42501',null,'Die RPC lehnt gesperrte Konten ab');
reset role;
rollback to savepoint available_chat;

-- Manuelle Übernahme betrifft nur Automatik vor dem Schreibbeginn.
set local role authenticated;
select public.marketplace_save_negotiation('42610000-0000-4000-8000-000000000011','42610000-0000-4000-8000-000000000021',0,true,
 '{"discountType":"percentage","discountValue":10,"priceBands":[],"stages":[50,80,100],"delaySeconds":0,"sendOrder":"offer_first","purchaseEnabled":false,"messages":{"accepted":[],"counter":[],"final":[],"after_final":[],"after_acceptance":[],"buyer_accepted":[],"purchased":[]}}');
reset role;
select pg_temp.inbound();
select is((select count(*) from public.marketplace_negotiation_jobs where automated and state='queued'),1::bigint,'Ein eingehendes Käuferangebot erzeugt den vorhandenen Automatikauftrag');
set local role authenticated;
select is(pg_temp.offer_state()->>'pending','false','Eine noch unbegonnene Automatik darf manuell übernommen werden');
select pg_temp.enqueue();
reset role;
select is((select count(*) from public.marketplace_negotiation_jobs where automated and state='cancelled' and error_code='manual_takeover'),1::bigint,'Das manuelle Angebot storniert nur den unbegonnenen Automatikauftrag');
select pg_temp.inbound('902');
select ok(not public.marketplace_negotiation_job_valid(job),'Ein späterer Import darf keine Automatik am wartenden manuellen Angebot vorbeiführen') from public.marketplace_negotiation_jobs job where automated and source_key='offer:902';
set local role authenticated;
select throws_ok($$select public.marketplace_enqueue_negotiation('42610000-0000-4000-8000-000000000011','42610000-0000-4000-8000-000000000021','42610000-0000-4000-8000-000000000031',(select id from public.marketplace_account_entries where connection_id='42610000-0000-4000-8000-000000000021' and external_id='902'),'42610000-0000-4000-8000-000000000063','counter',1800)$$,'40001',null,'Ein Gegenangebot ersetzt kein bereits beauftragtes manuelles Angebot');
reset role;
rollback to savepoint available_chat;

update public.marketplace_favorite_message_events set offer_state='pending',offer_config='{"type":"amount","value":5}',external_transaction_id='666' where id='42610000-0000-4000-8000-000000000051';
set local role authenticated;
select is(pg_temp.offer_state()->>'pending','false','Ein wartendes automatisches Favoritenangebot kann übernommen werden');
select pg_temp.enqueue();
reset role;
select is((select offer_state||':'||offer_error_code from public.marketplace_favorite_message_events where id='42610000-0000-4000-8000-000000000051'),'skipped:manual_takeover','Nur das automatische Folgeangebot wird ausgelassen');
select is((select state from public.marketplace_favorite_message_events where id='42610000-0000-4000-8000-000000000051'),'sent','Die bereits bestätigte Favoritennachricht bleibt gesendet');
rollback to savepoint available_chat;
update public.marketplace_favorite_message_events set offer_state='sending',offer_config='{"type":"amount","value":5}',external_transaction_id='666' where id='42610000-0000-4000-8000-000000000051';
set local role authenticated;
select is(pg_temp.offer_state()->>'pending','true','Ein bereits sendendes Favoritenangebot kann nicht übernommen werden');
select throws_ok($$select pg_temp.enqueue()$$,'40001',null,'Die RPC schützt den laufenden Favoritenversand');
reset role;
rollback to savepoint available_chat;
update public.marketplace_favorite_message_events set offer_state='outcome_unknown',offer_config='{"type":"amount","value":5}',external_transaction_id='666' where id='42610000-0000-4000-8000-000000000051';
set local role authenticated;
select is(pg_temp.offer_state()->>'pending','true','Auch ein unklarer Favoritenversand sperrt das manuelle Angebot');
select throws_ok($$select pg_temp.enqueue()$$,'40001',null,'Ein unklarer Favoritenversand wird nicht doppelt ausgeführt');
reset role;
rollback to savepoint available_chat;

-- Cloud: eigener Grant und Workerclaim, derselbe fachliche Angebotsauftrag.
set local role authenticated;
select is(pg_temp.offer_state(true)->>'canSend','false','Die Cloud erhält durch den Button keine implizite Sendefreigabe');
select throws_ok($$select pg_temp.enqueue('42610000-0000-4000-8000-000000000064',1500,2000,'457',true)$$,'42501',null,'Ein Cloud-Auftrag benötigt explizite Senderechte');
select pg_temp.prepare_cloud_test_transport('42610000-0000-4000-8000-000000000011','42610000-0000-4000-8000-000000000022','124');
select is(pg_temp.offer_state(true)->>'canSend','true','Die bestätigte Cloudfreigabe wird übernommen');
insert into conversation_offer_context select pg_temp.enqueue('42610000-0000-4000-8000-000000000064',1000,2000,'457',true);
reset role;
select is((select resource_key from public.marketplace_browser_queue_entries() where job_id=(select body->>'id' from conversation_offer_context)),'conversation_offer:778','Der Queuekonflikt ist an das echte Gespräch gebunden');
set local role service_role;
select public.marketplace_worker_claim('42610000-0000-4000-8000-000000000071');
select public.marketplace_browser_capacity_report(worker_id,worker_epoch,1) from public.marketplace_worker_runtime where id=1;
update conversation_offer_context set body=public.marketplace_cloud_negotiation_claim('42610000-0000-4000-8000-000000000071',1,'42610000-0000-4000-8000-000000000072');
select is((select body#>>'{command,kind}' from conversation_offer_context),'seller_offer','Der Cloudworker claimt dieselbe Angebotssorte');
select lives_ok($$select public.marketplace_cloud_negotiation_begin('42610000-0000-4000-8000-000000000011','42610000-0000-4000-8000-000000000022',(body->>'jobId')::uuid,(body->>'claimToken')::uuid,'42610000-0000-4000-8000-000000000071',1) from conversation_offer_context$$,'Der Cloud-Schreibbeginn verwendet die vorhandene Leaseprüfung');
select lives_ok($$select public.marketplace_cloud_negotiation_finish('42610000-0000-4000-8000-000000000011','42610000-0000-4000-8000-000000000022',(body->>'jobId')::uuid,(body->>'claimToken')::uuid,'42610000-0000-4000-8000-000000000071',1,'sent','991') from conversation_offer_context$$,'Ein konkreter Cloudbeleg schließt den Auftrag ab');
reset role;
set local role authenticated;
select is(pg_temp.offer_state(true)->>'pending','false','Nach bestätigtem Cloudversand ist keine offene Angebotsaktion vorhanden');
reset role;

select * from finish();
rollback;
