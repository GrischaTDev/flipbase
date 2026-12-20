\set ON_ERROR_STOP on
begin;
set local search_path=public,extensions;
-- Synthetische Artikeldaten; die Katalogprüfung hat einen eigenen Test.
delete from public.vinted_listing_categories;
select no_plan();
-- Ein bestätigtes neues Vinted-Inserat erscheint sofort als Karte; "processing" wird gezielt nachgeprüft.
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
 ('59000000-0000-4000-8000-000000000001','authenticated','authenticated','instant-confirm@example.test','{}','{}');
insert into public.platform_operators(user_id) values('59000000-0000-4000-8000-000000000001');
insert into public.workspaces(id,name) values('59000000-0000-4000-8000-000000000011','Sofortbestätigung');
insert into public.workspace_members(workspace_id,user_id,role) values('59000000-0000-4000-8000-000000000011','59000000-0000-4000-8000-000000000001','owner');
insert into public.marketplace_connections(id,workspace_id,display_name,status,execution_mode,external_account_id) values
 ('59000000-0000-4000-8000-000000000021','59000000-0000-4000-8000-000000000011','Sofort','connected','cloud','5901');
insert into public.marketplace_browser_profiles(workspace_id,connection_id,provider_profile_id) values
 ('59000000-0000-4000-8000-000000000011','59000000-0000-4000-8000-000000000021','instant-confirm-profile');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"59000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select set_config('request.jwt.claim.sub','59000000-0000-4000-8000-000000000001',true);
select public.marketplace_create_listing_draft('59000000-0000-4000-8000-000000000011','59000000-0000-4000-8000-000000000021','{"title":"Strickjacke"}');
reset role;

create temporary table confirm_context(name text primary key,body jsonb);
grant all on confirm_context to authenticated,service_role;
-- Schreibt einen laufenden Cloud-Auftrag mit vollständigem Snapshot, wie ihn der Worker beim Abschluss vorfindet.
create function pg_temp.writing_job(p_request uuid,p_snapshot jsonb) returns void language sql as $$
  insert into public.marketplace_listing_jobs(workspace_id,connection_id,draft_id,requested_by,request_id,request_hash,draft_revision,authorization_version,external_account_id,execution_mode,action,snapshot,state,started_at)
  select workspace_id,connection_id,id,'59000000-0000-4000-8000-000000000001',p_request,repeat('0',64),revision,1,'5901','cloud','publish',p_snapshot,'writing',clock_timestamp()-interval '30 seconds'
  from public.marketplace_listing_drafts where content->>'title'='Strickjacke';
$$;
create function pg_temp.result(p_external text,p_state text,p_image text default null) returns jsonb language sql as $$
  select jsonb_build_object('outcome','confirmed','action','publish','externalId',p_external,'externalAccountId','5901','providerState',p_state,
    'verifiedAt',to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    || case when p_image is null then '{}'::jsonb else jsonb_build_object('imageUrl',p_image) end;
$$;
create function pg_temp.finish_job(p_request uuid,p_result jsonb) returns void language sql as $$
  select public.marketplace_listing_finish_job(job,p_result) from public.marketplace_listing_jobs job where request_id=p_request;
$$;
create function pg_temp.entry(p_external text) returns public.marketplace_account_entries language sql as $$
  select entry from public.marketplace_account_entries entry where connection_id='59000000-0000-4000-8000-000000000021' and external_id=p_external;
$$;
create function pg_temp.state_reads(p_external text) returns integer language sql as $$
  select count(*)::integer from public.marketplace_account_actions where kind='listing_state_read' and external_id=p_external;
$$;
create function pg_temp.claim() returns jsonb language sql as $$
  select public.marketplace_browser_work_claim('59000000-0000-4000-8000-000000000041',1,gen_random_uuid(),true)->'claim';
$$;
create function pg_temp.finish_read(p_state text,p_result jsonb) returns boolean language sql as $$
  select public.marketplace_account_action_finish((body->>'actionId')::uuid,(body->>'claimToken')::uuid,(body->>'workerId')::uuid,(body->>'workerEpoch')::bigint,(body->>'runnerId')::uuid,p_state,p_result)
  from confirm_context where name='read';
$$;
create function pg_temp.make_due() returns void language sql as $$
  update public.marketplace_account_actions set not_before=clock_timestamp()-interval '1 second' where kind='listing_state_read' and state='queued';
  update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
$$;
create function pg_temp.read_result(p_external text,p_state text) returns jsonb language sql as $$
  select jsonb_build_object('externalId',p_external,'publicationState',p_state,'verifiedAt',to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
$$;

select pg_temp.writing_job('59000000-0000-4000-8000-000000000051',
  '{"content":{"title":"Strickjacke","description":"Kaum getragen","priceCents":1450,"currency":"EUR","brandLabel":"Zara","sizeLabel":"M","conditionLabel":"Gut"}}');
set local role authenticated;
select is(public.marketplace_read_relisting_plans('59000000-0000-4000-8000-000000000011','59000000-0000-4000-8000-000000000021')->'publishing'->0->'draft'->'content'->>'title','Strickjacke','Laufende Veröffentlichung erscheint im Einzelkonto vor der Anbieterantwort');
select is(public.marketplace_read_vinted_relisting_plans('59000000-0000-4000-8000-000000000011')->'publishing'->0->'job'->>'state','writing','Auch alle Konten zeigen den laufenden Auftrag');
set local role service_role;
select public.marketplace_worker_claim('59000000-0000-4000-8000-000000000041');
select public.marketplace_browser_capacity_report('59000000-0000-4000-8000-000000000041',1,2);

-- 1. Ungültige Fotoadressen werden abgelehnt, statt eine fremde Quelle in den Kleiderschrank zu schreiben.
select throws_ok($$select pg_temp.finish_job('59000000-0000-4000-8000-000000000051',pg_temp.result('59011','processing','https://example.test/a.jpg'))$$,
  '22023',null,'Ein Foto außerhalb von Vinteds Bildserver wird verworfen');

-- 2. Bestätigte Veröffentlichung legt die Karte sofort an.
insert into confirm_context values('first',pg_temp.result('59011','processing','https://images1.vinted.net/t/01_abc/f800/1.jpeg?s=0123456789abcdef0123456789abcdef01234567'));
select lives_ok($$select pg_temp.finish_job('59000000-0000-4000-8000-000000000051',(select body from confirm_context where name='first'))$$,
  'Bestätigte Veröffentlichung mit erstem Vinted-Foto wird angenommen');
select is((pg_temp.entry('59011')).body->>'title','Strickjacke','Neue Karte trägt den Titel aus dem Auftrag');
select is(((pg_temp.entry('59011')).body->>'price')::numeric,14.5,'Neue Karte trägt den Preis in Euro');
select is((pg_temp.entry('59011')).body->>'publicationState','processing','Neue Karte zeigt Vinteds Prüfstatus');
select is((pg_temp.entry('59011')).sort_at,(pg_temp.entry('59011')).observed_at,'Der bestätigte Eingang sortiert die neue Karte bereits während der Prüfung');
select is((pg_temp.entry('59011')).body->>'occurredAt',null,'Noch kein aktives Veröffentlichungsdatum');
select is((pg_temp.entry('59011')).body->>'status','Gut','Die Prüfung ersetzt nicht den Artikelzustand');
select is((pg_temp.entry('59011')).body->'metrics','{"views":0,"favorites":0,"observedAt":null}'::jsonb,'Beide Zähler beginnen ohne erfundene Messzeit bei null');
select is(jsonb_array_length(public.marketplace_list_listing_drafts('59000000-0000-4000-8000-000000000011')->'items'),1,'Arbeitskopie bleibt während der Prüfung sichtbar');
select is(public.marketplace_read_vinted_relisting_plans('59000000-0000-4000-8000-000000000011')->'publishing','[]'::jsonb,'Die echte Karte ersetzt den laufenden Auftrag');
select is((pg_temp.entry('59011')).body->>'imageUrl','https://images1.vinted.net/t/01_abc/f800/1.jpeg?s=0123456789abcdef0123456789abcdef01234567','Neue Karte zeigt das erste Vinted-Foto');
select is((pg_temp.entry('59011')).observed_at,(select verified_at from public.marketplace_listing_jobs where request_id='59000000-0000-4000-8000-000000000051'),'Karte gilt ab dem Bestätigungszeitpunkt als beobachtet');
select is((select count(*)::integer from public.marketplace_operations where connection_id='59000000-0000-4000-8000-000000000021'),0,'Die sofort angelegte Karte erspart den vollständigen Kontoabgleich');
reset role;
select ok(not public.marketplace_relisting_import_allowed('59000000-0000-4000-8000-000000000011','59000000-0000-4000-8000-000000000021','59011',true),'Ein verzögerter Abgleich entfernt die frische Karte nicht');
select ok(public.marketplace_relisting_import_allowed('59000000-0000-4000-8000-000000000011','59000000-0000-4000-8000-000000000021','59011',false),'Ein Abgleich darf die frische Karte weiter aktualisieren');
select ok(not has_function_privilege('authenticated','public.marketplace_create_confirmed_listing_entry(public.marketplace_listing_jobs)','EXECUTE'),'Clients können keine Karte direkt anlegen');
select ok(not has_function_privilege('authenticated','public.marketplace_schedule_listing_state_read(uuid,uuid)','EXECUTE'),'Clients können keine Statusprüfung direkt planen');

-- 3. "processing" plant genau eine sofortige, lesende Statusprüfung dieses Eintrags.
select is(pg_temp.state_reads('59011'),1,'Vinteds Prüfstatus plant eine gezielte Nachprüfung');
select ok((select not_before is null and not is_write and entry_id=(pg_temp.entry('59011')).id
  and requested_by='59000000-0000-4000-8000-000000000001' and payload=jsonb_build_object('entryId',entry_id)
  from public.marketplace_account_actions where kind='listing_state_read'),'Erste Nachprüfung ist lesend, an den Eintrag gebunden und sofort fällig');
set local role service_role;
select pg_temp.finish_job('59000000-0000-4000-8000-000000000051',(select body from confirm_context where name='first'));
select is(pg_temp.state_reads('59011'),1,'Ein wiederholtes Ergebnis plant keine zweite Nachprüfung');

-- 4. Der erste Abruf startet ohne Wartezeit. Nur wenn nötig folgt ein zweiter.
insert into confirm_context values('read',pg_temp.claim());
select is((select body->>'actionKind' from confirm_context where name='read'),'listing_state_read','Worker erhält die Statusprüfung');
select is((select body->'target'->'body'->>'title' from confirm_context where name='read'),'Strickjacke','Worker erhält den Titel für den Aktivnachweis');
select throws_ok($$select pg_temp.finish_read('succeeded',pg_temp.read_result('99999','active'))$$,'22023',null,'Ein Nachweis für ein anderes Inserat wird verworfen');
select ok(pg_temp.finish_read('succeeded',pg_temp.read_result('59011','processing')),'Weiter laufende Prüfung wird angenommen');
select is((pg_temp.entry('59011')).body->>'publicationState','processing','Ohne Aktivnachweis bleibt die Karte in Prüfung');
select ok((select not_before between created_at+interval '4 seconds' and created_at+interval '6 seconds' from public.marketplace_account_actions
  where kind='listing_state_read' and state='queued'),'Zweiter Versuch wartet fünf Sekunden');

-- 5. Aktivnachweis aktualisiert nur diese Karte und plant nichts weiter.
reset role;
select pg_temp.make_due();
delete from confirm_context where name='read';
set local role service_role;
insert into confirm_context values('read',pg_temp.claim());
select ok(pg_temp.finish_read('succeeded',pg_temp.read_result('59011','active')),'Aktivnachweis wird angenommen');
select is((pg_temp.entry('59011')).body->>'publicationState','active','Karte wechselt ohne Vollabgleich auf aktiv');
select is((pg_temp.entry('59011')).body->>'status','Gut','Die direkte Bestätigung erhält den Zustand');
select is(jsonb_array_length(public.marketplace_list_listing_drafts('59000000-0000-4000-8000-000000000011')->'items'),0,'Erst nach der Veröffentlichung verschwindet die Arbeitskopie');
select is((select provider_state from public.marketplace_listing_jobs where request_id='59000000-0000-4000-8000-000000000051'),'active','Der Auftrag zeigt nicht länger Vinteds Prüfung');
select is((pg_temp.entry('59011')).body->>'title','Strickjacke','Übrige Kartenangaben bleiben erhalten');
select is((select count(*)::integer from public.marketplace_account_actions where kind='listing_state_read' and state='queued'),0,'Nach dem Aktivnachweis folgt keine weitere Prüfung');
select is((select count(*)::integer from public.marketplace_operations where connection_id='59000000-0000-4000-8000-000000000021'),0,'Auch die Nachprüfung startet keinen Vollabgleich');

-- 6. Höchstens drei Versuche; danach übernimmt der reguläre Abgleich.
reset role;
update public.marketplace_account_entries set body=body||'{"publicationState":"processing","status":"processing"}' where id=(pg_temp.entry('59011')).id;
select public.marketplace_schedule_listing_state_read((pg_temp.entry('59011')).id,'59000000-0000-4000-8000-000000000001');
select ok((select not_before between created_at+interval '14 seconds' and created_at+interval '16 seconds' from public.marketplace_account_actions where kind='listing_state_read' and state='queued'),'Dritter Versuch wartet 15 Sekunden');
select pg_temp.make_due();
delete from confirm_context where name='read';
set local role service_role;
insert into confirm_context values('read',pg_temp.claim());
select pg_temp.finish_read('failed',null);
select is(pg_temp.state_reads('59011'),3,'Nach drei Versuchen endet die gezielte Nachprüfung');

-- Bei einer Drosselung darf keine weitere kurzfristige Anfrage folgen.
reset role;
select pg_temp.make_due();
delete from confirm_context where name='read';
select pg_temp.writing_job('59000000-0000-4000-8000-000000000056','{"content":{"title":"Strickjacke","priceCents":900,"currency":"EUR"}}');
set local role service_role;
select pg_temp.finish_job('59000000-0000-4000-8000-000000000056',pg_temp.result('59016','processing'));
insert into confirm_context values('read',pg_temp.claim());
select ok(public.marketplace_account_action_finish((body->>'actionId')::uuid,(body->>'claimToken')::uuid,(body->>'workerId')::uuid,
  (body->>'workerEpoch')::bigint,(body->>'runnerId')::uuid,'failed',null,'rate_limited'),'Drosselung wird erfasst') from confirm_context where name='read';
select is(pg_temp.state_reads('59016'),1,'Keine schnelle Wiederholung nach einer Drosselung');

-- 7. Aktive Veröffentlichung ohne Foto: Karte sofort, keine Nachprüfung.
reset role;
select pg_temp.writing_job('59000000-0000-4000-8000-000000000052',
  '{"content":{"title":"Strickjacke","description":"Kaum getragen","priceCents":900,"currency":"EUR"}}');
set local role service_role;
select pg_temp.finish_job('59000000-0000-4000-8000-000000000052',pg_temp.result('59012','active'));
select is((pg_temp.entry('59012')).body->>'publicationState','active','Aktive Veröffentlichung erscheint sofort als aktive Karte');
select is((pg_temp.entry('59012')).body->'imageUrls','[]'::jsonb,'Ohne Foto bleibt die Bildliste leer');
select is(pg_temp.state_reads('59012'),0,'Aktive Veröffentlichung braucht keine Nachprüfung');

-- 8. Vorhandene Karte wird nicht durch den Auftragsinhalt überschrieben.
reset role;
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,body,observed_at) values
 ('59000000-0000-4000-8000-000000000011','59000000-0000-4000-8000-000000000021','publication','59013','{"title":"Vom Abgleich","publicationState":"active"}',clock_timestamp());
select pg_temp.writing_job('59000000-0000-4000-8000-000000000053','{"content":{"title":"Strickjacke","priceCents":900,"currency":"EUR"}}');
set local role service_role;
select pg_temp.finish_job('59000000-0000-4000-8000-000000000053',pg_temp.result('59013','active'));
select is((pg_temp.entry('59013')).body->>'title','Vom Abgleich','Eine bereits gelesene Karte bleibt unverändert');

-- 9. Ein Auftrag ohne Titel legt keine leere Karte an.
reset role;
select pg_temp.writing_job('59000000-0000-4000-8000-000000000054','{}');
set local role service_role;
select pg_temp.finish_job('59000000-0000-4000-8000-000000000054',pg_temp.result('59014','active'));
select is((pg_temp.entry('59014')).id,null::uuid,'Ohne Titel entsteht keine künstliche Karte');

-- 9b. Auch der normale Kontoabgleich beendet Vinteds Prüfung im Auftrag, aber erst mit einem neueren Veröffentlichungsstand.
reset role;
select pg_temp.writing_job('59000000-0000-4000-8000-000000000055','{"content":{"title":"Strickjacke","priceCents":900,"currency":"EUR"}}');
set local role service_role;
insert into confirm_context values('import',pg_temp.result('59015','processing'));
select pg_temp.finish_job('59000000-0000-4000-8000-000000000055',(select body from confirm_context where name='import'));
create function pg_temp.import_state(p_state text) returns text language plpgsql as $$
declare v_at timestamptz:=clock_timestamp();
begin
  update public.marketplace_account_entries set body=body||jsonb_build_object('publicationState',p_state),observed_at=v_at
    where connection_id='59000000-0000-4000-8000-000000000021' and external_id='59015';
  perform public.marketplace_accept_relisting_import('59000000-0000-4000-8000-000000000011','59000000-0000-4000-8000-000000000021','59015',v_at);
  return (select provider_state from public.marketplace_listing_jobs where request_id='59000000-0000-4000-8000-000000000055');
end;
$$;
select is(pg_temp.import_state('processing'),'processing','Solange Vinted prüft, bleibt der Auftrag in Prüfung');
select is(pg_temp.import_state('hidden'),'processing','Ein verborgenes Inserat gilt nicht als veröffentlicht');
select is(pg_temp.import_state('active'),'active','Der Kontoabgleich beendet die Prüfung im Auftrag');
select ok((select verified_at=(provider_result->>'verifiedAt')::timestamptz and provider_result->>'providerState'='processing' from public.marketplace_listing_jobs
  where request_id='59000000-0000-4000-8000-000000000055'),'Bestätigungszeit und ursprünglicher Vinted-Beleg bleiben erhalten');
select lives_ok($$select pg_temp.finish_job('59000000-0000-4000-8000-000000000055',(select body from confirm_context where name='import'))$$,'Ein wiederholtes Ergebnis wird weiter angenommen');
select is((select provider_state from public.marketplace_listing_jobs where request_id='59000000-0000-4000-8000-000000000055'),'active','Ein wiederholtes Ergebnis setzt die Prüfung nicht zurück');

-- 10. Nutzer können die Statusprüfung nicht selbst beauftragen.
set local role authenticated;
select throws_ok($$select public.marketplace_account_action_enqueue('59000000-0000-4000-8000-000000000011','59000000-0000-4000-8000-000000000021',gen_random_uuid(),'listing_state_read',
  jsonb_build_object('entryId',(select id from public.marketplace_account_entries limit 1)))$$,'22023',null,'Die Statusprüfung bleibt ein Systemauftrag');
reset role;
select * from finish();
rollback;
