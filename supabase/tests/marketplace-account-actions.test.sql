\set ON_ERROR_STOP on
begin;
set local search_path=public,extensions;
select no_plan();
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
 ('57000000-0000-4000-8000-000000000001','authenticated','authenticated','action-owner@example.test','{}','{}'),
 ('57000000-0000-4000-8000-000000000002','authenticated','authenticated','action-other@example.test','{}','{}'),
 ('57000000-0000-4000-8000-000000000003','authenticated','authenticated','action-admin@example.test','{}','{}');
insert into public.platform_operators(user_id) values('57000000-0000-4000-8000-000000000001'),('57000000-0000-4000-8000-000000000002');
insert into public.workspaces(id,name) values('57000000-0000-4000-8000-000000000011','Aktionen A'),('57000000-0000-4000-8000-000000000012','Aktionen B');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('57000000-0000-4000-8000-000000000011','57000000-0000-4000-8000-000000000001','owner'),
 ('57000000-0000-4000-8000-000000000011','57000000-0000-4000-8000-000000000003','admin'),
 ('57000000-0000-4000-8000-000000000012','57000000-0000-4000-8000-000000000002','owner');
insert into public.marketplace_connections(id,workspace_id,display_name,status,execution_mode,external_account_id) values
 ('57000000-0000-4000-8000-000000000021','57000000-0000-4000-8000-000000000011','A','connected','cloud','5701'),
 ('57000000-0000-4000-8000-000000000022','57000000-0000-4000-8000-000000000011','B','connected','cloud','5702'),
 ('57000000-0000-4000-8000-000000000023','57000000-0000-4000-8000-000000000012','C','connected','cloud','5703');
insert into public.marketplace_browser_profiles(workspace_id,connection_id,provider_profile_id) values
 ('57000000-0000-4000-8000-000000000011','57000000-0000-4000-8000-000000000021','action-profile-a'),
 ('57000000-0000-4000-8000-000000000011','57000000-0000-4000-8000-000000000022','action-profile-b'),
 ('57000000-0000-4000-8000-000000000012','57000000-0000-4000-8000-000000000023','action-profile-c');
insert into public.marketplace_account_entries(id,workspace_id,connection_id,kind,external_id,body) values
 ('57000000-0000-4000-8000-000000000031','57000000-0000-4000-8000-000000000011','57000000-0000-4000-8000-000000000021','profile','5701','{}'),
 ('57000000-0000-4000-8000-000000000032','57000000-0000-4000-8000-000000000011','57000000-0000-4000-8000-000000000022','profile','5702','{}'),
 ('57000000-0000-4000-8000-000000000033','57000000-0000-4000-8000-000000000012','57000000-0000-4000-8000-000000000023','profile','5703','{}'),
 ('57000000-0000-4000-8000-000000000034','57000000-0000-4000-8000-000000000011','57000000-0000-4000-8000-000000000021','publication','57011','{"title":"Artikel A"}'),
 ('57000000-0000-4000-8000-000000000035','57000000-0000-4000-8000-000000000011','57000000-0000-4000-8000-000000000021','publication','57012','{"title":"Artikel B"}');
-- Getrennte IPs: Konten derselben IP liefen nie gleichzeitig.
insert into public.marketplace_cloud_ips(network_id,exit_ip_fingerprint,order_reference,country_code,expires_at,enabled,verified_at)
  select 'action-'||n,md5('action'||n)||md5('action'||n),'action-'||n,'DE',now()+interval '60 days',true,now() from generate_series(1,3) n;
insert into public.marketplace_cloud_setups(workspace_id,connection_id,requested_by,request_id,is_new_connection,state,cloud_ip_id,provider_profile_id)
  select workspace_id,id,'57000000-0000-4000-8000-000000000001',gen_random_uuid(),true,'completed',
    (select ip.id from public.marketplace_cloud_ips ip where ip.network_id='action-'||right(connection.id::text,1)),'chromium_'||gen_random_uuid()
  from public.marketplace_connections connection where id::text like '57000000-%';
create temporary table action_context(name text primary key,body jsonb);
grant all on action_context to authenticated,service_role;
create function pg_temp.enqueue(p_request uuid default gen_random_uuid(),p_kind text default 'price_save',p_payload jsonb default '{"entryId":"57000000-0000-4000-8000-000000000034","expectedPriceCents":1000,"priceCents":1200}',p_connection uuid default '57000000-0000-4000-8000-000000000021')
returns jsonb language sql as $$ select public.marketplace_account_action_enqueue('57000000-0000-4000-8000-000000000011',p_connection,p_request,p_kind,p_payload)->'action'; $$;
create function pg_temp.claim() returns jsonb language sql as $$ select public.marketplace_browser_work_claim('57000000-0000-4000-8000-000000000041',1,gen_random_uuid(),true)->'claim'; $$;
create function pg_temp.finish(p_name text,p_state text default 'succeeded',p_result jsonb default '{}') returns boolean language sql as $$
  select public.marketplace_account_action_finish((body->>'actionId')::uuid,(body->>'claimToken')::uuid,(body->>'workerId')::uuid,(body->>'workerEpoch')::bigint,(body->>'runnerId')::uuid,p_state,p_result) from action_context where name=p_name;
$$;
create function pg_temp.begin_write(p_name text) returns boolean language sql as $$
  select public.marketplace_account_action_begin_write((body->>'actionId')::uuid,(body->>'claimToken')::uuid,(body->>'workerId')::uuid,(body->>'workerEpoch')::bigint,(body->>'runnerId')::uuid) from action_context where name=p_name;
$$;
select ok(not has_table_privilege('authenticated','public.marketplace_account_actions','select'),'Private Nutzdaten sind nicht direkt lesbar');
select ok(not has_table_privilege('authenticated','public.marketplace_account_actions','insert'),'Browser kann keine Aufträge fälschen');
select ok(not has_function_privilege('authenticated','public.marketplace_browser_work_claim(uuid,bigint,uuid,boolean,text[])','execute'),'Browser kann keinen Ausführer beanspruchen');
select ok(not has_function_privilege('anon','public.marketplace_account_action_enqueue(uuid,uuid,uuid,text,jsonb)','execute'),'Anonyme Annahme ist gesperrt');
select is(public.marketplace_browser_effective_capacity(),0,'Ohne bestätigten Host steht kein Browserplatz zur Verfügung');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"57000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
insert into action_context values('first',pg_temp.enqueue('57000000-0000-4000-8000-000000000051'));
select is((select body->>'state' from action_context where name='first'),'queued','Annahme ist dauerhaft wartend');
select is(pg_temp.enqueue('57000000-0000-4000-8000-000000000051')->>'id',(select body->>'id' from action_context where name='first'),'Antwortverlust erzeugt keinen zweiten Auftrag');
select throws_ok($$select pg_temp.enqueue('57000000-0000-4000-8000-000000000051','listing_delete','{"entryId":"57000000-0000-4000-8000-000000000034"}')$$,'23505',null,'Gleiche Anfragekennung darf den Inhalt nicht ändern');
select is((public.marketplace_account_action_find('57000000-0000-4000-8000-000000000011','57000000-0000-4000-8000-000000000021','57000000-0000-4000-8000-000000000051')->'action'->>'waitReason'),'pool_busy','Host fehlt: verständlicher Wartegrund');
insert into action_context values('second',pg_temp.enqueue());
insert into action_context values('other_account',pg_temp.enqueue(gen_random_uuid(),'profile_details_read','{}','57000000-0000-4000-8000-000000000022'));
select is((select jsonb_array_length(public.marketplace_account_actions_read('57000000-0000-4000-8000-000000000011','57000000-0000-4000-8000-000000000021')->'actions')),2,'Erneuter Abruf liest beide gespeicherten Aufträge');
select set_config('request.jwt.claims','{"sub":"57000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select throws_ok($$select public.marketplace_account_actions_read('57000000-0000-4000-8000-000000000011','57000000-0000-4000-8000-000000000021')$$,'42501',null,'Fremder Arbeitsbereich sieht keine Aufträge');
select set_config('request.jwt.claims','{"sub":"57000000-0000-4000-8000-000000000003","role":"authenticated"}',true);
select throws_ok($$select pg_temp.enqueue()$$,'42501',null,'Admin ohne Betreiberrolle erhält keine zusätzlichen Cloudrechte');
reset role;
select throws_ok($$update public.marketplace_account_actions set payload='{}' where request_id='57000000-0000-4000-8000-000000000051'$$,'22023',null,'Angenommene Nutzdaten sind unveränderlich');
set local role service_role;
select public.marketplace_worker_claim('57000000-0000-4000-8000-000000000041');
select public.marketplace_browser_capacity_report('57000000-0000-4000-8000-000000000041',1,3);
select is(public.marketplace_browser_effective_capacity(),2,'Voreinstellung begrenzt den Host standardmäßig auf zwei Plätze');
reset role;
update public.marketplace_browser_pool_settings set max_browsers=1 where id=1;
set local role service_role;
select public.marketplace_browser_capacity_report('57000000-0000-4000-8000-000000000041',1,2);
select is(public.marketplace_browser_effective_capacity(),1,'Poolgröße eins begrenzt den Host mit zwei Plätzen auf einen');
insert into action_context values('first_claim',pg_temp.claim());
select is((select body->>'actionId' from action_context where name='first_claim'),(select body->>'id' from action_context where name='first'),'Ältester berechtigter Auftrag läuft zuerst');
select is(pg_temp.claim(),null::jsonb,'Poolgröße eins lässt das andere Konto warten');
select is((public.marketplace_account_action_public((select a from public.marketplace_account_actions a where public_id=(select (body->>'id')::uuid from action_context where name='second')))->>'waitReason'),'account_busy','Zweite Aktion desselben Kontos wartet am Konto');
reset role;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"57000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select public.marketplace_set_browser_pool_size(2);
set local role service_role;
insert into action_context values('other_claim',pg_temp.claim());
select is((select body->>'actionId' from action_context where name='other_claim'),(select body->>'id' from action_context where name='other_account'),'Belegtes Konto wird übersprungen, anderes Konto startet');
select public.marketplace_browser_capacity_report('57000000-0000-4000-8000-000000000041',1,3);
reset role;
update public.marketplace_browser_pool_settings set max_browsers=3 where id=1;
set local role service_role;
select is(public.marketplace_browser_slot_status('57000000-0000-4000-8000-000000000011',gen_random_uuid()),'pool_busy','Ein Arbeitsbereich darf höchstens zwei Browser gleichzeitig belegen');
select is(public.marketplace_browser_slot_status('57000000-0000-4000-8000-000000000012','57000000-0000-4000-8000-000000000023'),null,'Ein anderer Arbeitsbereich darf den freien dritten Serverplatz nutzen');
select public.marketplace_browser_capacity_report('57000000-0000-4000-8000-000000000041',1,2);
reset role;
update public.marketplace_browser_pool_settings set max_browsers=2 where id=1;
set local role service_role;
select is(public.marketplace_worker_release('57000000-0000-4000-8000-000000000041',1),false,'Worker wird nicht mit zwei offenen Sitzungen freigegeben');
reset role;
update public.marketplace_browser_pool_settings set max_browsers=1 where id=1;
select is((select count(*)::integer from public.marketplace_browser_sessions where state='active'),2,'Verkleinern beendet keine laufende Sitzung');
set local role service_role;
select is(pg_temp.claim(),null::jsonb,'Verkleinerter Pool nimmt keinen weiteren Auftrag an');
select ok(pg_temp.begin_write('first_claim'),'Schreibbeginn wird vor Anbieterwirkung gespeichert');
reset role;
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
set local role service_role;
select ok(pg_temp.finish('first_claim'),'Derselbe Versuch kann nach physischem Stopp erfolgreich abschließen');
select ok(pg_temp.finish('other_claim'),'Lesender Abschluss braucht keinen Schreibmarker');
insert into action_context values('second_claim',pg_temp.claim());
select is((select body->>'actionId' from action_context where name='second_claim'),(select body->>'id' from action_context where name='second'),'Abhängige Preisänderungen behalten ihre Annahmereihenfolge');
select ok(pg_temp.begin_write('second_claim'),'Zweiter Schreibbeginn ist gespeichert');
reset role;
update public.marketplace_browser_sessions set state='stopping',expires_at=clock_timestamp()-interval '1 second' where state='active';
update public.marketplace_account_actions set lease_expires_at=clock_timestamp()-interval '1 second' where state='running';
set local role service_role;
select public.marketplace_account_actions_recover('57000000-0000-4000-8000-000000000041',1);
select is((select state from public.marketplace_account_actions where public_id=(select (body->>'id')::uuid from action_context where name='second')),'outcome_unknown','Ausfall nach Schreibbeginn ist dauerhaft unklar');
select is(pg_temp.claim(),null::jsonb,'Abgelaufene Lease gibt einen lebenden Browser nicht frei');
reset role;
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='stopping';
select is((select count(*)::integer from public.marketplace_account_actions where kind='outcome_reconcile' and state='queued'
  and reconciliation_action_id=(select (body->>'id')::uuid from action_context where name='second')),1,'Abbruch nach Schreibbeginn erhält automatisch eine lesende Nachprüfung');
-- Die folgenden Fälle prüfen Wartereihenfolge und manuelle Klärung ohne diese automatische Nachprüfung.
update public.marketplace_account_actions set state='cancelled',finished_at=clock_timestamp() where kind='outcome_reconcile' and state='queued';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"57000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
-- Eine nicht selbst abgesicherte Änderung desselben Inserats wartet; abgesicherte Preis-, Inhalts- und
-- Löschaktionen prüfen den aktuellen Stand selbst (siehe marketplace-account-action-auto-reconcile.test.sql).
insert into action_context values('dependent',pg_temp.enqueue(gen_random_uuid(),'listing_edit_intent','{"entryId":"57000000-0000-4000-8000-000000000034","intent":{}}'));
insert into action_context values('independent',pg_temp.enqueue(gen_random_uuid(),'price_save','{"entryId":"57000000-0000-4000-8000-000000000035","expectedPriceCents":1000,"priceCents":1300}'));
select is((select body->>'waitReason' from action_context where name='dependent'),'dependency_unresolved','Nur abhängige Änderung wartet auf Klärung');
set local role service_role;
select is(public.marketplace_account_action_claim('57000000-0000-4000-8000-000000000041',1,gen_random_uuid(),(select (body->>'id')::uuid from action_context where name='dependent')),null::jsonb,'Auch ein gezielt aufgerufener Claim umgeht keine unklare Artikelwirkung');
insert into action_context values('independent_claim',pg_temp.claim());
select is((select body->>'actionId' from action_context where name='independent_claim'),(select body->>'id' from action_context where name='independent'),'Anderer Artikel desselben Kontos bleibt ausführbar');
select throws_ok($$select pg_temp.finish('independent_claim')$$,'42501',null,'Schreibauftrag kann ohne bestätigten Schreibbeginn nicht erfolgreich sein');
reset role;
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
set local role service_role;
select ok((select public.marketplace_account_action_retry((body->>'actionId')::uuid,(body->>'claimToken')::uuid,(body->>'workerId')::uuid,1,(body->>'runnerId')::uuid,'network') from action_context where name='independent_claim'),'Sicherer Fehler vor Schreibbeginn darf nach physischem Stopp erneut warten');
insert into action_context values('independent_retry',pg_temp.claim());
select is((select body->>'actionId' from action_context where name='independent_retry'),(select body->>'id' from action_context where name='independent'),'Wiederholung behält die Auftragskennung');
select ok(pg_temp.begin_write('independent_retry'),'Wiederholter Versuch speichert eigenen Schreibbeginn');
reset role;
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
set local role service_role;
select ok(pg_temp.finish('independent_retry'),'Unabhängiger Artikel schließt ab');
set local role authenticated;
insert into action_context values('reconcile',public.marketplace_account_action_reconcile('57000000-0000-4000-8000-000000000011','57000000-0000-4000-8000-000000000021',(select (body->>'id')::uuid from action_context where name='second'),gen_random_uuid())->'action');
set local role service_role;
insert into action_context values('reconcile_claim',pg_temp.claim());
select is((select body->>'actionKind' from action_context where name='reconcile_claim'),'outcome_reconcile','Lesende Klärung wird von der Schreibblockade nicht blockiert');
select is((select body->'reconciliationContext'->>'actionId' from action_context where name='reconcile_claim'),(select body->>'id' from action_context where name='second'),'Prüfung ist auf den unklaren Ursprungsauftrag begrenzt');
reset role;
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
set local role service_role;
select throws_ok($$select pg_temp.finish('reconcile_claim','succeeded',jsonb_build_object('resolution','succeeded','reconciledActionId',(select body->>'id' from action_context where name='second'),'verifiedAt',clock_timestamp()))$$,'22023',null,'Reine Prüfmetadaten dürfen keinen fachlich unbelegten Erfolg herstellen');
select ok(pg_temp.finish('reconcile_claim','succeeded',jsonb_build_object('resolution','succeeded','reconciledActionId',(select body->>'id' from action_context where name='second'),'verifiedAt',clock_timestamp(),'providerResult',jsonb_build_object('status','confirmed','priceCents',1200))),'Belegter lesender Nachweis löst den unklaren Ausgang auf');
select is((select state from public.marketplace_account_actions where public_id=(select (body->>'id')::uuid from action_context where name='second')),'succeeded','Nur der nachgewiesene Ursprungsauftrag wird geklärt');
set local role authenticated;
select is(pg_temp.enqueue((select (body->>'requestId')::uuid from action_context where name='second'))->'result','{"status":"confirmed","priceCents":1200}'::jsonb,'Wiederholte Annahme liefert nach Klärung den unveränderten fachlichen Erfolgsbeleg');
select is(public.marketplace_account_action_cancel('57000000-0000-4000-8000-000000000011','57000000-0000-4000-8000-000000000021',(select (body->>'id')::uuid from action_context where name='dependent'))->'action'->>'state','cancelled','Wartender Auftrag kann vor Ausführung abgebrochen werden');
do $$ begin for i in 1..50 loop perform pg_temp.enqueue(gen_random_uuid(),'profile_details_read','{}'); end loop; end $$;
select throws_ok($$select pg_temp.enqueue(gen_random_uuid(),'profile_details_read','{}')$$,'P0001','Für dieses Konto warten bereits 50 Aktionen. Warte, bis eine ausgeführt oder abgebrochen wurde.','51. Auftrag wird klar abgelehnt');
reset role;
select is((select count(*)::integer from public.marketplace_account_actions where state='queued'),50,'51. Auftrag wird weder angelegt noch ausgeführt');
update public.marketplace_account_actions set state='cancelled',finished_at=clock_timestamp() where state='queued';
update public.marketplace_account_actions set finished_at=clock_timestamp()-interval '31 days' where public_id=(select (body->>'id')::uuid from action_context where name='first');
set local role service_role;
select is(public.marketplace_account_actions_purge_history(),1,'Nur abgeschlossene Verlaufdaten älter als 30 Tage werden bereinigt');
set local role authenticated;
select is(pg_temp.enqueue('57000000-0000-4000-8000-000000000051')->>'id',(select body->>'id' from action_context where name='first'),'Minimaler Anfragebeleg verhindert doppelte Wirkung nach Ablauf der Verlaufdaten');
select is(pg_temp.enqueue('57000000-0000-4000-8000-000000000051')->>'historyPurged','true','Alter Erfolg kennzeichnet abgelaufenes Ergebnis');
reset role;
select is((select payload from public.marketplace_account_actions where request_id='57000000-0000-4000-8000-000000000051'),null::jsonb,'Private Nutzdaten des alten Erfolgs werden gelöscht');
select is((select count(*)::integer from public.marketplace_account_entries where kind='publication'),2,'Verlaufbereinigung löscht keine Artikel');
set local role authenticated;
insert into action_context values('noop',pg_temp.enqueue(gen_random_uuid(),'price_save','{"entryId":"57000000-0000-4000-8000-000000000035","expectedPriceCents":1300,"priceCents":1300}'));
set local role service_role;
insert into action_context values('noop_claim',pg_temp.claim());
select throws_ok($$select pg_temp.finish('noop_claim','succeeded','{"noWriteNeeded":true}')$$,'42501',null,'Bloße Behauptung eines unnötigen Schreibens ersetzt keinen Anbieterbeleg');
reset role;
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
set local role service_role;
select ok(pg_temp.finish('noop_claim','succeeded','{"noWriteNeeded":true,"status":"confirmed"}'),'Bereits bestätigter Zielpreis ist ohne erneute Schreibwirkung erfolgreich');
select ok((select write_started_at is null from public.marketplace_account_actions where public_id=(select (body->>'id')::uuid from action_context where name='noop')),'Erfolgreicher belegter Vergleich erfindet keinen Schreibbeginn');
set local role authenticated;
select public.marketplace_set_sync_schedule('57000000-0000-4000-8000-000000000011','57000000-0000-4000-8000-000000000022',true,15,0);
reset role;
insert into public.marketplace_operations(workspace_id,connection_id,requested_by,authorization_kind,authorization_version,schedule_id,schedule_authorization_version)
  select workspace_id,connection_id,activated_by,'scheduled_read',1,id,authorization_version from public.marketplace_sync_schedules where connection_id='57000000-0000-4000-8000-000000000022';
set local role authenticated;
insert into action_context values('manual_priority',pg_temp.enqueue(gen_random_uuid(),'profile_details_read','{}'));
set local role service_role;
insert into action_context values('manual_priority_claim',pg_temp.claim());
select is((select body->>'actionId' from action_context where name='manual_priority_claim'),(select body->>'id' from action_context where name='manual_priority'),'Bewusste Aktion überholt einen noch nicht fünf Minuten wartenden automatischen Abgleich');
reset role;
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
update public.marketplace_operations set created_at=clock_timestamp()-interval '5 minutes' where state='queued';
set local role service_role;
select ok(pg_temp.finish('manual_priority_claim'),'Manuelle Leseaktion schließt ohne Schreibmarker ab');
set local role authenticated;
insert into action_context values('new_manual',pg_temp.enqueue(gen_random_uuid(),'profile_details_read','{}'));
set local role service_role;
insert into action_context values('aged_sync',public.marketplace_browser_work_claim('57000000-0000-4000-8000-000000000041',1,gen_random_uuid(),true));
select is((select body->>'kind' from action_context where name='aged_sync'),'sync','Nach fünf Minuten ist der ältere automatische Abgleich gleichrangig und gewinnt nach Annahmealter');
reset role;
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
set local role service_role;
select ok((select public.marketplace_sync_finish((body->'claim'->>'operationId')::uuid,(body->'claim'->>'runnerId')::uuid,1,'{"state":"failed","errorCode":"browser"}') from action_context where name='aged_sync'),'Automatischer Lauf lässt sich unabhängig abschließen');
insert into action_context values('new_manual_claim',pg_temp.claim());
select is((select body->>'actionId' from action_context where name='new_manual_claim'),(select body->>'id' from action_context where name='new_manual'),'Nach altem Abgleich läuft die wartende Nutzeraktion');
reset role;
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
set local role service_role;
select ok(pg_temp.finish('new_manual_claim'),'Nutzeraktion bleibt nach automatischem Fehler abschließbar');
set local role authenticated;
insert into action_context values('old_unknown',pg_temp.enqueue());
set local role service_role;
insert into action_context values('old_unknown_claim',pg_temp.claim());
select ok(pg_temp.begin_write('old_unknown_claim'),'Unklarer Langzeitfall besitzt einen Schreibbeginn');
reset role;
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
set local role service_role;
select ok(pg_temp.finish('old_unknown_claim','outcome_unknown',null),'Unklarer Ausgang bleibt dauerhaft gespeichert');
reset role;
-- Der Langzeitfall prüft einen dauerhaft ungeklärten Ausgang; die automatische Nachprüfung bleibt dafür außen vor.
update public.marketplace_account_actions set state='cancelled',finished_at=clock_timestamp() where kind='outcome_reconcile' and state='queued'
  and reconciliation_action_id=(select (body->>'id')::uuid from action_context where name='old_unknown');
update public.marketplace_account_actions set finished_at=clock_timestamp()-interval '91 days' where public_id=(select (body->>'id')::uuid from action_context where name='old_unknown');
set local role service_role;
select is(public.marketplace_account_actions_purge_history(),0,'Auch nach 90 Tagen werden unklare Ergebnisse nicht bereinigt');
select ok((select payload is not null from public.marketplace_account_actions where public_id=(select (body->>'id')::uuid from action_context where name='old_unknown')),'Nutzdaten für spätere Klärung bleiben erhalten');
set local role authenticated;
insert into action_context values('login',pg_temp.enqueue(gen_random_uuid(),'profile_details_read','{}'));
insert into action_context values('login_waiting',pg_temp.enqueue(gen_random_uuid(),'profile_details_read','{}'));
insert into action_context values('other_ready',pg_temp.enqueue(gen_random_uuid(),'profile_details_read','{}','57000000-0000-4000-8000-000000000022'));
set local role service_role;
insert into action_context values('login_claim',pg_temp.claim());
reset role;
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
set local role service_role;
select ok((select public.marketplace_account_action_finish((body->>'actionId')::uuid,(body->>'claimToken')::uuid,(body->>'workerId')::uuid,1,(body->>'runnerId')::uuid,'failed',null,'login_required') from action_context where name='login_claim'),'Loginfehler wird am betroffenen Konto gespeichert');
select is((public.marketplace_account_action_public((select a from public.marketplace_account_actions a where public_id=(select (body->>'id')::uuid from action_context where name='login_waiting')))->>'waitReason'),'account_paused','Weitere Aufträge desselben Kontos bleiben wartend');
insert into action_context values('other_ready_claim',pg_temp.claim());
select is((select body->>'actionId' from action_context where name='other_ready_claim'),(select body->>'id' from action_context where name='other_ready'),'Loginpause blockiert kein anderes Konto');
reset role;
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
set local role service_role;
select ok(pg_temp.finish('other_ready_claim'),'Unbetroffenes Konto schließt weiter ab');
reset role;
update public.marketplace_connections set execution_mode='local' where id='57000000-0000-4000-8000-000000000021';
update public.marketplace_connections set execution_mode='cloud' where id='57000000-0000-4000-8000-000000000021';
select is((select state from public.marketplace_account_actions where public_id=(select (body->>'id')::uuid from action_context where name='login_waiting')),'cancelled','Lokalwechsel widerruft wartende Cloudaktionen auch nach Rückkehr zur Cloud');
set local role authenticated;
insert into action_context values('banned',pg_temp.enqueue(gen_random_uuid(),'profile_details_read','{}','57000000-0000-4000-8000-000000000022'));
reset role;
update auth.users set banned_until=clock_timestamp()+interval '1 day' where id='57000000-0000-4000-8000-000000000001';
set local role service_role;
select is(pg_temp.claim(),null::jsonb,'Gesperrte Identität wird unmittelbar vor Ausführung erneut geprüft');
select is((select state from public.marketplace_account_actions where public_id=(select (body->>'id')::uuid from action_context where name='banned')),'cancelled','Sperre verwirft nur noch nicht gestartete Aufträge');
reset role;
update auth.users set banned_until=null where id='57000000-0000-4000-8000-000000000001';
set local role authenticated;
insert into action_context values('revoked',pg_temp.enqueue(gen_random_uuid(),'profile_details_read','{}','57000000-0000-4000-8000-000000000022'));
reset role;
delete from public.platform_operators where user_id='57000000-0000-4000-8000-000000000001';
set local role service_role;
select is(pg_temp.claim(),null::jsonb,'Entzogene Betreiberrechte verhindern auch einen schon angenommenen Auftrag');
select is((select state from public.marketplace_account_actions where public_id=(select (body->>'id')::uuid from action_context where name='revoked')),'cancelled','Rechteentzug wird vor Ausführung dauerhaft festgehalten');
reset role;
insert into public.platform_operators(user_id) values('57000000-0000-4000-8000-000000000001');
set local role authenticated;
insert into action_context values('profile_replaced',pg_temp.enqueue(gen_random_uuid(),'profile_details_read','{}','57000000-0000-4000-8000-000000000022'));
reset role;
update public.marketplace_browser_profiles set provider_profile_id='replacement-action-profile-b' where connection_id='57000000-0000-4000-8000-000000000022';
select is((select state from public.marketplace_account_actions where public_id=(select (body->>'id')::uuid from action_context where name='profile_replaced')),'cancelled','Profilwechsel darf angenommene Aufträge nicht einem anderen Browserprofil zuordnen');
select is((select state from public.marketplace_account_actions where public_id=(select (body->>'id')::uuid from action_context where name='old_unknown')),'outcome_unknown','Rechte- und Profilwechsel löschen keinen ungeklärten alten Ausgang');
select throws_ok($$delete from public.marketplace_connections where id='57000000-0000-4000-8000-000000000021'$$,'23503',null,'Ungeklärter Ausgang bleibt bei ausdrücklicher Kontolöschung geschützt');
set local role authenticated;
insert into action_context values('delete_waiting',pg_temp.enqueue(gen_random_uuid(),'profile_details_read','{}','57000000-0000-4000-8000-000000000022'));
reset role;
select throws_ok($$delete from public.marketplace_connections where id='57000000-0000-4000-8000-000000000022'$$,'23503',null,'Noch wartender Auftrag verhindert Kontolöschung bis zum bewussten Abbruch');
set local role authenticated;
select public.marketplace_account_action_cancel('57000000-0000-4000-8000-000000000011','57000000-0000-4000-8000-000000000022',(select (body->>'id')::uuid from action_context where name='delete_waiting'));
reset role;
update public.marketplace_cloud_setups set state='cancelled' where connection_id='57000000-0000-4000-8000-000000000022';
select lives_ok($$delete from public.marketplace_connections where id='57000000-0000-4000-8000-000000000022'$$,'Abgeschlossene und abgebrochene Belege verhindern keine ausdrückliche Kontolöschung');
select is((select count(*)::integer from public.marketplace_account_actions where connection_id='57000000-0000-4000-8000-000000000022'),0,'Explizite Kontolöschung entfernt nur Belege dieses entfernten Kontos');
select is((select count(*)::integer from public.marketplace_browser_sessions where connection_id='57000000-0000-4000-8000-000000000022'),0,'Geschlossene Sitzungen und zugehörige Belege werden ohne Fremdschlüsselrest entfernt');
set local role authenticated;
select throws_ok($$select pg_temp.enqueue((select (body->>'requestId')::uuid from action_context where name='other_account'),'profile_details_read','{}','57000000-0000-4000-8000-000000000022')$$,'42501',null,'Alte Anfragekennung kann gelöschte Verbindungskennung nicht erneut ausführen');
reset role;
update public.marketplace_worker_runtime set broker_capacity_verified_at=clock_timestamp()-interval '46 seconds' where id=1;
set local role service_role;
select is(public.marketplace_browser_effective_capacity(),0,'Veraltete Kapazitätsmeldungen geben keinen neuen Browserplatz frei');
select is(public.marketplace_browser_capacity_report('57000000-0000-4000-8000-000000000099',1,8),false,'Fremder Worker darf keine Hostkapazität setzen');
select throws_ok($$select public.marketplace_browser_capacity_report('57000000-0000-4000-8000-000000000041',1,9)$$,'22023',null,'Hostgrenze größer als acht ist ungültig');
reset role;
-- Der globale Verlauf lädt nur Statusdaten; große Fachresultate bleiben im Einzelabruf.
insert into public.marketplace_connections(id,workspace_id,display_name,status,execution_mode,external_account_id) values
 ('57000000-0000-4000-8000-000000000024','57000000-0000-4000-8000-000000000011','Kompakter Verlauf','connected','cloud','5704');
insert into public.marketplace_account_actions(workspace_id,connection_id,requested_by,request_id,request_hash,kind,payload,provider_profile_id,is_write,state,result,updated_at)
select '57000000-0000-4000-8000-000000000011','57000000-0000-4000-8000-000000000024','57000000-0000-4000-8000-000000000001',
 ('57600000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,repeat('a',64),'profile_details_read','{}','overview-profile',false,
 case when n=2 then 'failed' else 'succeeded' end,
 case when n=2 then jsonb_build_object('status','conflict','profile',repeat('x',300000)) else jsonb_build_object('profile',repeat('x',300000)) end,
 clock_timestamp()-make_interval(mins=>n)
from generate_series(1,12) n;
insert into public.marketplace_account_actions(workspace_id,connection_id,requested_by,request_id,request_hash,kind,payload,provider_profile_id,is_write,state,result)
select '57000000-0000-4000-8000-000000000011','57000000-0000-4000-8000-000000000024','57000000-0000-4000-8000-000000000001',
 ('57600000-0000-4000-8001-'||lpad(n::text,12,'0'))::uuid,repeat('b',64),'profile_details_read','{}','overview-profile',false,
 case when n<=12 then 'queued' else 'outcome_unknown' end,jsonb_build_object('profile',repeat('x',300000))
from generate_series(1,24) n;
insert into public.marketplace_account_actions(workspace_id,connection_id,requested_by,request_id,request_hash,kind,payload,provider_profile_id,is_write,state,claim_token,worker_id,worker_epoch,runner_id,browser_session_id)
select '57000000-0000-4000-8000-000000000011','57000000-0000-4000-8000-000000000024','57000000-0000-4000-8000-000000000001',
 '57600000-0000-4000-8002-000000000001',repeat('c',64),'profile_details_read','{}','overview-profile',false,'running',gen_random_uuid(),gen_random_uuid(),1,gen_random_uuid(),public_id
from public.marketplace_browser_sessions where connection_id='57000000-0000-4000-8000-000000000021' limit 1;
create temporary table action_overview_snapshot(body jsonb);
grant all on action_overview_snapshot to authenticated;
set local role authenticated;
insert into action_overview_snapshot select public.marketplace_account_actions_read('57000000-0000-4000-8000-000000000011','57000000-0000-4000-8000-000000000024');
select is((select jsonb_array_length(body->'actions') from action_overview_snapshot),35,'Verlauf enthält alle 25 offenen und genau zehn abgeschlossene Aufträge');
select is((select count(*)::integer from action_overview_snapshot,jsonb_array_elements(body->'actions') action where action->>'state'='queued'),12,'Mehr als zehn wartende Aufträge bleiben vollständig sichtbar');
select is((select count(*)::integer from action_overview_snapshot,jsonb_array_elements(body->'actions') action where action->>'state'='outcome_unknown'),12,'Mehr als zehn ungeklärte Aufträge bleiben vollständig sichtbar');
select is((select count(*)::integer from action_overview_snapshot,jsonb_array_elements(body->'actions') action where action->>'state'='running'),1,'Laufende Aufträge bleiben neben dem begrenzten Verlauf sichtbar');
select is((select count(*)::integer from action_overview_snapshot,jsonb_array_elements(body->'actions') action where action->>'state' in ('succeeded','failed','cancelled')),10,'Nur die zehn zuletzt aktualisierten abgeschlossenen Aufträge werden geladen');
select ok(not exists(select 1 from action_overview_snapshot,jsonb_array_elements(body->'actions') action where action->>'requestId' in ('57600000-0000-4000-8000-000000000011','57600000-0000-4000-8000-000000000012')),'Terminalauswahl folgt der letzten Aktualisierung statt der Annahmereihenfolge');
select is((select action->'result' from action_overview_snapshot,jsonb_array_elements(body->'actions') action where action->>'requestId'='57600000-0000-4000-8000-000000000002'),'{"status":"conflict"}'::jsonb,'Konflikthinweis bleibt ohne großes Fachresultat erhalten');
select is((select count(*)::integer from action_overview_snapshot,jsonb_array_elements(body->'actions') action where action->'result'<>'null'::jsonb),1,'Alle übrigen Listeneinträge enthalten kein Fachresultat');
select ok((select octet_length(body::text)<50000 from action_overview_snapshot),'Mehrere Megabyte Fachresultate werden nicht im globalen Verlauf übertragen');
select is(length(public.marketplace_account_action_find('57000000-0000-4000-8000-000000000011','57000000-0000-4000-8000-000000000024','57600000-0000-4000-8000-000000000001')->'action'->'result'->>'profile'),300000,'Anfragewiederherstellung liefert weiterhin das vollständige Fachresultat');
reset role;
set local role authenticated;
select is(length(public.marketplace_account_action_read('57000000-0000-4000-8000-000000000011','57000000-0000-4000-8000-000000000024',(public.marketplace_account_action_find('57000000-0000-4000-8000-000000000011','57000000-0000-4000-8000-000000000024','57600000-0000-4000-8000-000000000001')->'action'->>'id')::uuid)->'action'->'result'->>'profile'),300000,'Einzelabruf liefert weiterhin das vollständige Fachresultat');
reset role;
select is((select count(*)::integer from public.marketplace_account_actions where connection_id='57000000-0000-4000-8000-000000000024'),37,'Die Listenbegrenzung löscht keine älteren Daten');
select is((select length(result->>'profile') from public.marketplace_account_actions where request_id='57600000-0000-4000-8000-000000000012'),300000,'Auch ausgeblendete ältere Fachresultate bleiben unverändert gespeichert');
select is((select array_agg((action->>'requestId')::uuid order by ordinal) from action_overview_snapshot,jsonb_array_elements(body->'actions') with ordinality item(action,ordinal)),(select array_agg(request_id order by queue_order) from public.marketplace_account_actions where connection_id='57000000-0000-4000-8000-000000000024' and request_id not in ('57600000-0000-4000-8000-000000000011','57600000-0000-4000-8000-000000000012')),'Die gemeinsame Liste bleibt nach Annahmereihenfolge sortiert');
select * from finish();
rollback;
