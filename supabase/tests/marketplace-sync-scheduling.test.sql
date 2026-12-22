\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();
select has_table('public','marketplace_sync_schedules','Zeitpläne sind dauerhaft');
select has_table('public','marketplace_worker_runtime','Runtime ist dauerhaft exklusiv');
select has_function('public','marketplace_worker_claim',array['uuid'],'Worker beansprucht Singleton vor Recovery');
select has_function('public','marketplace_sync_dispatch_claim',array['uuid','bigint','uuid','boolean','uuid'],'Dispatcher reserviert Browser atomar');

insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
 ('31000000-0000-4000-8000-000000000001','authenticated','authenticated','schedule-owner@example.test','{}','{}'),
 ('31000000-0000-4000-8000-000000000002','authenticated','authenticated','schedule-admin@example.test','{}','{}');
insert into public.platform_operators(user_id) values('31000000-0000-4000-8000-000000000001');
insert into public.workspaces(id,name) values('31000000-0000-4000-8000-000000000011','Zeitplantest');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000001','owner'),
 ('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000002','admin');
insert into public.marketplace_connections(id,workspace_id,display_name,status,external_account_id) values
 ('31000000-0000-4000-8000-000000000021','31000000-0000-4000-8000-000000000011','Konto A','connected','310'),
 ('31000000-0000-4000-8000-000000000022','31000000-0000-4000-8000-000000000011','Konto B','connected','311');
insert into public.marketplace_browser_profiles(workspace_id,connection_id,provider_profile_id) values
 ('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000021','schedule-profile-a'),
 ('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000022','schedule-profile-b');
create temporary table schedule_context(name text primary key,value jsonb);
grant all on schedule_context to authenticated,service_role;
create function pg_temp.claim(p_auto boolean default true) returns jsonb language sql as $$
 select public.marketplace_sync_dispatch_claim('31000000-0000-4000-8000-000000000041',1,'31000000-0000-4000-8000-000000000051',p_auto);
$$;
create function pg_temp.check_run(p_renew boolean default false) returns jsonb language sql as $$
 select public.marketplace_sync_validate((value->>'operationId')::uuid,(value->>'runnerId')::uuid,(value->>'workerEpoch')::bigint,p_renew) from schedule_context where name='run';
$$;
create function pg_temp.snapshot() returns jsonb language sql as $$
 select jsonb_build_object('identity',jsonb_build_object('id','310'),'observedAt',clock_timestamp(),
 'entries','[{"kind":"profile","externalId":"310","sortAt":"2026-10-01T12:00:00Z","body":{"feedbacks":[]}}]'::jsonb,
 'areas','{"profile":{"status":"complete"},"publications":{"status":"complete"},"conversations":{"status":"complete"},"messages":{"status":"partial"},"sales":{"status":"partial"},"feedback":{"status":"complete"}}'::jsonb);
$$;
select ok(not has_table_privilege('authenticated','public.marketplace_sync_schedules','insert'),'Zeitpläne nicht direkt fälschbar');
select ok(not has_table_privilege('authenticated','public.marketplace_worker_runtime','select'),'Runtime bleibt intern');
select ok(not has_function_privilege('authenticated','public.marketplace_sync_dispatch_claim(uuid,bigint,uuid,boolean,uuid)','execute'),'Browser darf keine Serverfreigabe claimen');
select ok(not has_function_privilege('anon','public.marketplace_set_sync_schedule(uuid,uuid,boolean,integer,bigint)','execute'),'Anonyme Freigabe gesperrt');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"31000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select throws_ok($$select public.marketplace_set_sync_schedule('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000021',true,15,0)$$,'42501',null,'Admin ohne Betreiberrolle erhält keine Rechte');
select set_config('request.jwt.claims','{"sub":"31000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select is(public.marketplace_read_sync_schedule('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000021')->>'authorizationVersion','0','Fehlender Zeitplan ist ausgeschaltet Version 0');
select is(public.marketplace_set_sync_schedule('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000021',true,15,0)->>'authorizationVersion','1','Aktivierung erhöht Freigabeversion');
select throws_ok($$select public.marketplace_set_sync_schedule('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000021',false,15,0)$$,'40001',null,'Veraltete Oberfläche kann neue Freigabe nicht überschreiben');
select throws_ok($$select public.marketplace_set_sync_schedule('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000021',true,2,1)$$,'22023',null,'Nicht angebotene Zwei-Minuten-Abstände gesperrt');
insert into schedule_context values('manual',public.marketplace_sync_enqueue('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000022'));
reset role;
update public.marketplace_sync_schedules set next_due_at=clock_timestamp()-interval '1 day';
set local role service_role;
-- Kein Nutzer-JWT ist für einen bereits autorisierten Leseauftrag nötig.
select set_config('request.jwt.claims','{"role":"service_role"}',true);
select is(public.marketplace_worker_claim('31000000-0000-4000-8000-000000000041')->>'workerEpoch','1','Erster Worker besitzt Epoch 1');
select public.marketplace_browser_capacity_report(worker_id,worker_epoch,1) from public.marketplace_worker_runtime where id=1;
select is(public.marketplace_worker_claim('31000000-0000-4000-8000-000000000042'),null::jsonb,'Zweiter Prozess übernimmt kein gültiges Lebenszeichen');
select public.marketplace_browser_capacity_report(worker_id,worker_epoch,1) from public.marketplace_worker_runtime where id=1;
insert into schedule_context values('run',pg_temp.claim());
select is((select value->>'authorizationKind' from schedule_context where name='run'),'manual_read','Wartende manuelle Aktion hat Vorrang');
select is(pg_temp.check_run()->>'active','true','Autorisiertes Lesen funktioniert ohne Nutzer-JWT');
select is(pg_temp.claim(),null::jsonb,'Zweites Konto wartet auf globale Kapazität');
select is((select count(*)::int from public.marketplace_operations where state in ('queued','running')),2,'Verpasster Tag wird zu einem Hintergrundauftrag zusammengefasst');
select is((select count(*)::int from public.marketplace_browser_sessions where state='active'),1,'Genau ein Browser reserviert');
select is(public.marketplace_sync_check((select (value->>'operationId')::uuid from schedule_context where name='run'),'31000000-0000-4000-8000-000000000052',1)->>'active','false','Fremder Runner hat keinen Zugriff');
select ok(not public.marketplace_worker_release('31000000-0000-4000-8000-000000000041',1),'Runtime mit offenem Browser nicht freigebbar');
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
select ok(public.marketplace_sync_finish((select (value->>'operationId')::uuid from schedule_context where name='run'),'31000000-0000-4000-8000-000000000051',1,'{"state":"failed","errorCode":"browser","pausedReason":"network"}'),'Fehlgeschlagener manueller Abruf wird abgeschlossen');
update schedule_context set value=pg_temp.claim() where name='run';
select is((select value->>'authorizationKind' from schedule_context where name='run'),'scheduled_read','Geplanter Abruf wird dauerhaft übernommen');
select is(pg_temp.check_run(true)->>'active','true','Lebenszeichen erneuert die Auftragslease');
select ok((select (value->>'absoluteExpiresAt')::timestamptz-(value->>'expiresAt')::timestamptz > interval '8 minutes' from schedule_context where name='run'),'Absolute Pilotgrenze ist von kurzer Lease getrennt');
select throws_ok($$select public.marketplace_apply_vinted_sync_import((select (value->>'operationId')::uuid from schedule_context where name='run'),'31000000-0000-4000-8000-000000000051',1,'31000000-0000-4000-8000-000000000099',pg_temp.snapshot())$$,'42501',null,'Fremde Sitzung kann keine Daten importieren');
select is(public.marketplace_apply_vinted_sync_import((select (value->>'operationId')::uuid from schedule_context where name='run'),'31000000-0000-4000-8000-000000000051',1,(select (value->>'sessionId')::uuid from schedule_context where name='run'),
  jsonb_insert(pg_temp.snapshot(),'{entries,1}','{"kind":"sale","externalId":"31031","sortAt":"2026-10-01T12:00:00Z",
    "body":{"title":"Hintergrundverkauf","saleState":"sold","sellerId":"310","externalConversationId":"31041","itemIds":["31051"],"itemCount":1}}'))->>'sale',
  '1','Hintergrundimport prüft Rechte und speichert den bestätigten Verkauf atomar');
select throws_ok($$select public.marketplace_apply_vinted_sync_import((select (value->>'operationId')::uuid from schedule_context where name='run'),'31000000-0000-4000-8000-000000000052',1,(select (value->>'sessionId')::uuid from schedule_context where name='run'),pg_temp.snapshot())$$,'42501',null,'Alte oder fremde Besitzerkennung verhindert Import');
reset role;
select is((select title from public.sale_drafts where workspace_id='31000000-0000-4000-8000-000000000011' and draft->>'externalOrderId'='31031'),
  'Hintergrundverkauf','Der bestätigte Hintergrundverkauf steht als Verkaufsentwurf bereit');
delete from public.platform_operators where user_id='31000000-0000-4000-8000-000000000001';
set local role service_role;
select is(pg_temp.check_run()->>'active','false','Rechteentzug stoppt weitere Anbieterabrufe');
select throws_ok($$select public.marketplace_apply_vinted_sync_import((select (value->>'operationId')::uuid from schedule_context where name='run'),'31000000-0000-4000-8000-000000000051',1,(select (value->>'sessionId')::uuid from schedule_context where name='run'),pg_temp.snapshot())$$,'42501',null,'Rechteentzug wird in derselben Importtransaktion geprüft');
reset role;
insert into public.platform_operators(user_id) values('31000000-0000-4000-8000-000000000001');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"31000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select lives_ok($$select public.marketplace_set_sync_schedule('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000021',false,15,1)$$,'Freigabe wird widerrufen');
set local role service_role;
select is(pg_temp.check_run()->>'active','false','Widerrufene Freigabeversion beendet alten Auftrag');
update public.marketplace_browser_sessions set state='stopping' where state='active';
select is(pg_temp.claim(),null::jsonb,'Unklarer Browserstopp gibt Kapazität nicht frei');
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='stopping';
select ok(public.marketplace_sync_finish((select (value->>'operationId')::uuid from schedule_context where name='run'),'31000000-0000-4000-8000-000000000051',1,'{"state":"succeeded","errorCode":null}'),'Bereits bestätigter Import kann nach Widerruf abgeschlossen werden');
reset role;
select is((select authorization_version::int from public.marketplace_sync_schedules),2,'Alter Abschluss überschreibt neue Freigabe nicht');
update public.marketplace_worker_runtime set expires_at=clock_timestamp()-interval '1 second';
set local role service_role;
select is(public.marketplace_worker_claim('31000000-0000-4000-8000-000000000042')->>'workerEpoch','2','Neustart erhält neue Sperrversion');
select public.marketplace_browser_capacity_report(worker_id,worker_epoch,1) from public.marketplace_worker_runtime where id=1;
select is(public.marketplace_worker_heartbeat('31000000-0000-4000-8000-000000000041',1)->>'active','false','Alter Prozess kann sein Lebenszeichen nicht erneuern');
select is(public.marketplace_sync_recover('31000000-0000-4000-8000-000000000042',2)->>'interruptedOperations','0','Recovery lässt abgeschlossene Aufträge bestehen');
select throws_ok($$select public.marketplace_sync_recover('31000000-0000-4000-8000-000000000041',1)$$,'42501',null,'Alter Prozess darf keine Recovery starten');
select ok(public.marketplace_worker_release('31000000-0000-4000-8000-000000000042',2),'Bereinigte Runtime geordnet freigebbar');
reset role;
insert into public.marketplace_operations(workspace_id,connection_id,requested_by)
 values('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000021','31000000-0000-4000-8000-000000000001');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"31000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select lives_ok($$select public.marketplace_sync_enqueue('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000022')$$,'Neue manuelle Freigabe bleibt dauerhaft wartend');
set local role service_role;
select is(public.marketplace_worker_claim('31000000-0000-4000-8000-000000000041')->>'workerEpoch','3','Erneuter Start incrementiert Fencing');
select public.marketplace_browser_capacity_report(worker_id,worker_epoch,1) from public.marketplace_worker_runtime where id=1;
select is(public.marketplace_sync_recover('31000000-0000-4000-8000-000000000041',3)->>'interruptedOperations','1','Nur alte queued Aufträge ohne Freigabe werden unterbrochen');
select is((select count(*)::int from public.marketplace_operations where state='queued'),1,'Neue queued Leseaufträge überleben Neustart');
update schedule_context set value=public.marketplace_sync_dispatch_claim('31000000-0000-4000-8000-000000000041',3,'31000000-0000-4000-8000-000000000051',false) where name='run';
update public.marketplace_browser_sessions set absolute_expires_at=clock_timestamp()-interval '1 second' where state='active';
select is(pg_temp.check_run(true)->>'active','false','Heartbeat überschreitet absolute Laufzeitgrenze niemals');
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
select ok(public.marketplace_sync_finish((select (value->>'operationId')::uuid from schedule_context where name='run'),'31000000-0000-4000-8000-000000000051',3,'{"state":"failed","errorCode":"access","pausedReason":"interrupted"}'),'Abgelaufene Arbeit bleibt geordnet abschließbar');
set local role authenticated;
select lives_ok($$select public.marketplace_set_sync_schedule('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000021',true,15,2)$$,'Neue Freigabe nach Widerruf');
reset role;
update public.marketplace_sync_schedules set next_due_at=clock_timestamp()-interval '1 minute';
set local role service_role;
update schedule_context set value=public.marketplace_sync_dispatch_claim('31000000-0000-4000-8000-000000000041',3,'31000000-0000-4000-8000-000000000051',false) where name='run';
select is((select value from schedule_context where name='run'),null::jsonb,'Serverflag aus verhindert automatische Claims');
update schedule_context set value=public.marketplace_sync_dispatch_claim('31000000-0000-4000-8000-000000000041',3,'31000000-0000-4000-8000-000000000051',true) where name='run';
select lives_ok($$select public.marketplace_apply_vinted_sync_import((select (value->>'operationId')::uuid from schedule_context where name='run'),'31000000-0000-4000-8000-000000000051',3,(select (value->>'sessionId')::uuid from schedule_context where name='run'),jsonb_set(pg_temp.snapshot(),'{areas,feedback}','{"status":"partial","failure":"rate_limited"}'))$$,'Teilerfolg mit Quellen-429 wird atomar übernommen');
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
select ok(public.marketplace_sync_finish((select (value->>'operationId')::uuid from schedule_context where name='run'),'31000000-0000-4000-8000-000000000051',3,'{"state":"succeeded","errorCode":null}'),'Teilerfolg korrekt abgeschlossen');
select is((select paused_reason from public.marketplace_sync_schedules),'rate_limited','Quellen-429 kühlt auch einen Teilerfolg');
select ok((select retry_after>clock_timestamp()+interval '14 minutes' from public.marketplace_sync_schedules),'Anbieterwartefrist bleibt dauerhaft erhalten');
reset role;
update public.marketplace_sync_schedules set next_due_at=clock_timestamp()-interval '1 minute',retry_after=null;
set local role service_role;
update schedule_context set value=public.marketplace_sync_dispatch_claim('31000000-0000-4000-8000-000000000041',3,'31000000-0000-4000-8000-000000000051',true) where name='run';
select lives_ok($$select public.marketplace_apply_vinted_sync_import((select (value->>'operationId')::uuid from schedule_context where name='run'),'31000000-0000-4000-8000-000000000051',3,(select (value->>'sessionId')::uuid from schedule_context where name='run'),pg_temp.snapshot())$$,'Vor Absturz ist Import am Auftrag bestätigt');
reset role;
update public.marketplace_worker_runtime set expires_at=clock_timestamp()-interval '1 second';
set local role service_role;
select is(public.marketplace_worker_claim('31000000-0000-4000-8000-000000000042')->>'workerEpoch','4','Recovery erhält neue Epoch');
select public.marketplace_browser_capacity_report(worker_id,worker_epoch,1) from public.marketplace_worker_runtime where id=1;
select is(public.marketplace_sync_recover('31000000-0000-4000-8000-000000000042',4)->>'interruptedOperations','0','Ungeklärter Browser verhindert voreiligen Recoveryabschluss');
select is(pg_temp.check_run()->>'active','false','Alter Besitzer darf nach Übernahme keine Arbeit fortsetzen');
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
select is(public.marketplace_sync_recover('31000000-0000-4000-8000-000000000042',4)->>'interruptedOperations','1','Nach bestätigtem Providerstop wird verwaister Auftrag abgeschlossen');
select is((select state from public.marketplace_operations where id=(select (value->>'operationId')::uuid from schedule_context where name='run')),'succeeded','Bereits atomar übernommene Daten gelten nach Absturz als Erfolg');
select ok(not public.marketplace_sync_progress((select (value->>'operationId')::uuid from schedule_context where name='run'),'31000000-0000-4000-8000-000000000051',3,'profile'),'Alter Runner kann keinen Fortschritt überschreiben');
reset role;
create function pg_temp.crash_cycle(p_failure text default null) returns jsonb language plpgsql as $$
declare v_runtime public.marketplace_worker_runtime; v_run jsonb; v_next jsonb; v_worker uuid;
begin
  update public.marketplace_sync_schedules set next_due_at=clock_timestamp()-interval '1 minute',retry_after=null,paused_reason=null;
  select * into v_runtime from public.marketplace_worker_runtime where id=1;
  v_run:=public.marketplace_sync_dispatch_claim(v_runtime.worker_id,v_runtime.worker_epoch,gen_random_uuid(),true);
  if v_run is null then raise exception 'Testauftrag fehlt'; end if;
  if p_failure is not null then perform public.marketplace_apply_vinted_sync_import((v_run->>'operationId')::uuid,(v_run->>'runnerId')::uuid,v_runtime.worker_epoch,(v_run->>'sessionId')::uuid,
    jsonb_set(pg_temp.snapshot(),'{areas,feedback}',jsonb_build_object('status','partial','failure',p_failure))); end if;
  update public.marketplace_worker_runtime set expires_at=clock_timestamp()-interval '1 second';
  v_worker:=gen_random_uuid(); v_next:=public.marketplace_worker_claim(v_worker);
  perform public.marketplace_browser_capacity_report(v_worker,(v_next->>'workerEpoch')::bigint,1);
  update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
  perform public.marketplace_sync_recover(v_worker,(v_next->>'workerEpoch')::bigint);
  return (select jsonb_build_object('enabled',enabled,'pausedReason',paused_reason,'consecutiveFailures',consecutive_failures,'retryAfter',retry_after) from public.marketplace_sync_schedules);
end;
$$;
set local role service_role;
select is(pg_temp.crash_cycle('rate_limited')->>'pausedReason','rate_limited','Recovery bewahrt 429-Pause nach bestätigtem Teilimport');
select ok((select retry_after>clock_timestamp()+interval '14 minutes' from public.marketplace_sync_schedules),'Recovery setzt Anbieterwartefrist nach Absturz vor finish');
select is(pg_temp.crash_cycle('forbidden')->>'pausedReason','forbidden','Recovery erkennt verweigerten Zugriff im bestätigten Import');
select is((select enabled from public.marketplace_sync_schedules),false,'Recovery beendet Freigabe bei 403');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"31000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select lives_ok($$select public.marketplace_set_sync_schedule('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000021',true,15,(select authorization_version from public.marketplace_sync_schedules))$$,'Neue Freigabe nach geklärter Anbietersperre');
set local role service_role;
select is(pg_temp.crash_cycle('network')->>'consecutiveFailures','0','Recovery wertet übernommenen Import mit Netz-Teilfehler als Erfolg');
select is((select paused_reason from public.marketplace_sync_schedules),null,'Netz-Teilfehler im übernommenen Import setzt kein Warnschild');
select is(pg_temp.crash_cycle()->>'consecutiveFailures','1','Unbestätigter Absturz beginnt die begrenzte Wiederholung');
select is(pg_temp.crash_cycle()->>'consecutiveFailures','2','Unbestätigter Absturz erhöht dieselbe begrenzte Wiederholung');
select is(pg_temp.crash_cycle()->>'pausedReason','retry_limit','Dritter Absturz beendet weitere automatische Wiederholung');
select is((select enabled from public.marketplace_sync_schedules),false,'Wiederholungsgrenze deaktiviert Freigabe');
reset role;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"31000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select lives_ok($$select public.marketplace_set_sync_schedule('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000021',true,15,(select authorization_version from public.marketplace_sync_schedules))$$,'Zeitplan wird ausdrücklich neu aktiviert');
insert into schedule_context values('interactive',public.marketplace_browser_session_reserve('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000022'));
reset role;
update public.marketplace_sync_schedules set next_due_at=clock_timestamp()-interval '1 minute';
set local role service_role;
select ok(public.marketplace_browser_session_bind_worker((select (value->>'id')::uuid from schedule_context where name='interactive'),(select worker_id from public.marketplace_worker_runtime),(select worker_epoch from public.marketplace_worker_runtime)),'Interaktive Reservierung bindet aktuelle Runtime');
select ok(public.marketplace_browser_session_bind_worker((select (value->>'id')::uuid from schedule_context where name='interactive'),(select worker_id from public.marketplace_worker_runtime),(select worker_epoch from public.marketplace_worker_runtime)),'Gleicher Besitzer darf Bindung idempotent bestätigen');
select ok(not public.marketplace_browser_session_bind_worker((select (value->>'id')::uuid from schedule_context where name='interactive'),'31000000-0000-4000-8000-000000000041',1),'Alter Prozess kann Sitzung nicht übernehmen');
select is(public.marketplace_sync_dispatch_claim((select worker_id from public.marketplace_worker_runtime),(select worker_epoch from public.marketplace_worker_runtime),gen_random_uuid(),true),null::jsonb,'Interaktive Browserkapazität verhindert Hintergrundstart');
select is((select count(*)::int from public.marketplace_operations where state='queued' and authorization_kind='scheduled_read'),1,'Fälliger Hintergrundauftrag wartet dauerhaft');
set local role authenticated;
select lives_ok($$select public.marketplace_sync_enqueue('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000021')$$,'Ausdrücklicher manueller Abruf autorisiert wartenden Hintergrundauftrag einmalig');
select is((select count(*)::int from public.marketplace_operations where state='queued' and authorization_kind='manual_read'),1,'Neu signierte manuelle Freigabe umgeht den abgeschalteten Zeitplan');
set local role service_role;
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
update schedule_context set value=public.marketplace_sync_dispatch_claim((select worker_id from public.marketplace_worker_runtime),(select worker_epoch from public.marketplace_worker_runtime),gen_random_uuid(),false) where name='run';
select is((select value->>'authorizationKind' from schedule_context where name='run'),'manual_read','Serverflag aus blockiert manuell autorisierten Auftrag nicht');
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
select ok(public.marketplace_sync_finish((select (value->>'operationId')::uuid from schedule_context where name='run'),(select (value->>'runnerId')::uuid from schedule_context where name='run'),(select (value->>'workerEpoch')::bigint from schedule_context where name='run'),'{"state":"failed","errorCode":"browser"}'),'Manuellen Testauftrag abschließen');
reset role;
insert into public.marketplace_operations(workspace_id,connection_id,requested_by,authorization_kind,authorization_version,schedule_id,schedule_authorization_version)
 select workspace_id,connection_id,activated_by,'scheduled_read',1,id,authorization_version from public.marketplace_sync_schedules;
set local role authenticated;
select lives_ok($$select public.marketplace_set_sync_schedule('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000021',false,15,(select authorization_version from public.marketplace_sync_schedules))$$,'Widerruf beendet wartende Aufträge der alten Freigabeversion');
select is((select count(*)::int from public.marketplace_operations where state='queued'),0,'Veralteter Hintergrundauftrag blockiert keine manuelle Aktion');
select lives_ok($$select public.marketplace_sync_enqueue('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000021')$$,'Manueller Auftrag ist trotz pausiertem Zeitplan weiterhin verfügbar');
set local role service_role;
update schedule_context set value=public.marketplace_sync_dispatch_claim((select worker_id from public.marketplace_worker_runtime),(select worker_epoch from public.marketplace_worker_runtime),gen_random_uuid(),false) where name='run';
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
select ok(public.marketplace_sync_finish((select (value->>'operationId')::uuid from schedule_context where name='run'),(select (value->>'runnerId')::uuid from schedule_context where name='run'),(select (value->>'workerEpoch')::bigint from schedule_context where name='run'),'{"state":"failed","errorCode":"browser"}'),'Letzten manuellen Auftrag vor Intervallprüfung abschließen');
set local role authenticated;
select is(public.marketplace_set_sync_schedule('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000021',true,3,(select authorization_version from public.marketplace_sync_schedules))->>'intervalMinutes','3','Drei-Minuten-Abstand wird dauerhaft gespeichert');
reset role;
select ok((select next_due_at between clock_timestamp()+interval '2 minutes 59 seconds' and clock_timestamp()+interval '3 minutes 1 second' from public.marketplace_sync_schedules),'Aktivierung plant den gewählten kurzen Abstand');
update public.marketplace_sync_schedules set next_due_at=clock_timestamp()-interval '1 minute';
set local role service_role;
update schedule_context set value=public.marketplace_sync_dispatch_claim((select worker_id from public.marketplace_worker_runtime),(select worker_epoch from public.marketplace_worker_runtime),gen_random_uuid(),true) where name='run';
select is((select value->>'authorizationKind' from schedule_context where name='run'),'scheduled_read','Kurzer Zeitplan startet einen freigegebenen Hintergrundabruf');
select ok((select next_due_at-last_attempt_at between interval '2 minutes 59 seconds' and interval '3 minutes 1 second' from public.marketplace_sync_schedules),'Dispatcher plant ebenfalls mit drei Minuten');
select is(public.marketplace_sync_dispatch_claim((select worker_id from public.marketplace_worker_runtime),(select worker_epoch from public.marketplace_worker_runtime),gen_random_uuid(),true),null::jsonb,'Kurzer Abstand erzeugt keinen überlappenden Browser');
select lives_ok($$select public.marketplace_apply_vinted_sync_import((select (value->>'operationId')::uuid from schedule_context where name='run'),(select (value->>'runnerId')::uuid from schedule_context where name='run'),(select (value->>'workerEpoch')::bigint from schedule_context where name='run'),(select (value->>'sessionId')::uuid from schedule_context where name='run'),pg_temp.snapshot())$$,'Kurzer Abruf wird mit denselben Rechteprüfungen importiert');
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
select ok(public.marketplace_sync_finish((select (value->>'operationId')::uuid from schedule_context where name='run'),(select (value->>'runnerId')::uuid from schedule_context where name='run'),(select (value->>'workerEpoch')::bigint from schedule_context where name='run'),'{"state":"succeeded","errorCode":null}'),'Kurzer Abruf wird erfolgreich abgeschlossen');
select ok((select next_due_at-last_success_at between interval '2 minutes 59 seconds' and interval '3 minutes 1 second' from public.marketplace_sync_schedules),'Erfolgreicher Abschluss bewahrt den gewählten Abstand');
set local role authenticated;
select is(public.marketplace_set_sync_schedule('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000021',true,60,(select authorization_version from public.marketplace_sync_schedules))->>'intervalMinutes','60','Längerer Abstand lässt sich ebenfalls einstellen');
select is(public.marketplace_set_sync_schedule('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000021',false,60,(select authorization_version from public.marketplace_sync_schedules))->>'intervalMinutes','60','Pausieren bewahrt den eingestellten Abstand');
reset role;
-- Bestätigte manuelle Abrufe bereinigen ausschließlich ältere Anbieterwarnungen.
create function pg_temp.manual_recovery(p_reason text, p_failure text default null, p_newer_pause boolean default false, p_stopped boolean default true)
returns jsonb language plpgsql as $$
declare v_run jsonb; v_runtime public.marketplace_worker_runtime; v_before public.marketplace_sync_schedules;
begin
  update public.marketplace_sync_schedules set enabled=false,paused_reason=p_reason,
    retry_after=null,consecutive_failures=2,updated_at=clock_timestamp();
  select * into v_before from public.marketplace_sync_schedules;
  perform set_config('request.jwt.claims','{"sub":"31000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
  perform public.marketplace_sync_enqueue(v_before.workspace_id,v_before.connection_id);
  select * into v_runtime from public.marketplace_worker_runtime where id=1;
  v_run:=public.marketplace_sync_dispatch_claim(v_runtime.worker_id,v_runtime.worker_epoch,gen_random_uuid(),false);
  if v_run is null then raise exception 'Manueller Testauftrag fehlt'; end if;
  perform public.marketplace_apply_vinted_sync_import((v_run->>'operationId')::uuid,(v_run->>'runnerId')::uuid,v_runtime.worker_epoch,(v_run->>'sessionId')::uuid,
    case when p_failure is null then pg_temp.snapshot() else jsonb_set(pg_temp.snapshot(),'{areas,feedback}',jsonb_build_object('status','partial','failure',p_failure)) end);
  if p_newer_pause then
    update public.marketplace_sync_schedules set updated_at=clock_timestamp(),authorization_version=authorization_version+1;
  end if;
  if p_stopped then
    update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where public_id=(v_run->>'sessionId')::uuid;
  end if;
  perform public.marketplace_sync_finish((v_run->>'operationId')::uuid,(v_run->>'runnerId')::uuid,v_runtime.worker_epoch,'{"state":"succeeded","errorCode":null}');
  update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where public_id=(v_run->>'sessionId')::uuid;
  return (select jsonb_build_object('reason',paused_reason,'enabled',enabled,'failures',consecutive_failures,
    'versionChange',authorization_version-v_before.authorization_version,'interval',interval_minutes,'automaticSuccessChanged',last_success_at is distinct from v_before.last_success_at)
    from public.marketplace_sync_schedules);
end;
$$;
insert into schedule_context values('manualRecovery',pg_temp.manual_recovery('forbidden'));
select is((select value->>'reason' from schedule_context where name='manualRecovery'),null,'Manueller Erfolg entfernt alte Ablehnungswarnung');
select is((select value->>'enabled' from schedule_context where name='manualRecovery'),'false','Manueller Erfolg reaktiviert keine pausierte Automatik');
select is((select value->>'versionChange' from schedule_context where name='manualRecovery'),'0','Bereinigung erteilt keine neue Freigabe');
select is((select value->>'interval' from schedule_context where name='manualRecovery'),'60','Gewählter Abrufabstand bleibt erhalten');
select is((select value->>'failures' from schedule_context where name='manualRecovery'),'0','Alte Fehlerzählung wird bereinigt');
select is((select value->>'automaticSuccessChanged' from schedule_context where name='manualRecovery'),'false','Manueller Abruf wird nicht als automatischer Erfolg ausgegeben');
select is(pg_temp.manual_recovery('needs_login')->>'reason',null,'Bestätigter manueller Zugriff entfernt alte Anmeldewarnung');
select is(pg_temp.manual_recovery('challenge')->>'reason',null,'Bestätigter manueller Zugriff entfernt alte Prüfungswarnung');
select is(pg_temp.manual_recovery('forbidden','forbidden')->>'reason','forbidden','Quellenfehler im Teilimport verhindert Bereinigung');
select is(pg_temp.manual_recovery('forbidden',null,true)->>'reason','forbidden','Neue Freigabeänderung während Abruf wird nicht überschrieben');
select is(pg_temp.manual_recovery('forbidden',null,false,false)->>'reason','forbidden','Unbestätigter Browserstopp verhindert Bereinigung');
select is(pg_temp.manual_recovery('access_revoked')->>'reason','access_revoked','Rechtewiderruf bleibt erhalten');
select is(pg_temp.manual_recovery('cleanup')->>'reason','cleanup','Ungeklärte Bereinigung bleibt erhalten');
select is(pg_temp.manual_recovery(null)->>'enabled','false','Bewusst gesetzte Pause ohne Fehler bleibt erhalten');

select is(pg_temp.manual_recovery('network')->>'reason',null,'Bestätigter manueller Abruf entfernt alte Verbindungswarnung');
select is(pg_temp.manual_recovery('server')->>'reason',null,'Bestätigter manueller Abruf entfernt alte Anbieterwarnung');

-- Ein vorübergehender Teilfehler in einem erfolgreichen Abgleich setzt kein Warnschild und keinen Aufschub.
create function pg_temp.scheduled_partial(p_failure text) returns jsonb language plpgsql as $$
declare v_runtime public.marketplace_worker_runtime; v_run jsonb;
begin
  update public.marketplace_sync_schedules set enabled=true,paused_reason=null,retry_after=null,consecutive_failures=0,next_due_at=clock_timestamp()-interval '1 minute';
  select * into v_runtime from public.marketplace_worker_runtime where id=1;
  v_run:=public.marketplace_sync_dispatch_claim(v_runtime.worker_id,v_runtime.worker_epoch,gen_random_uuid(),true);
  if v_run is null or v_run->>'authorizationKind'<>'scheduled_read' then raise exception 'Zeitgesteuerter Testauftrag fehlt'; end if;
  perform public.marketplace_apply_vinted_sync_import((v_run->>'operationId')::uuid,(v_run->>'runnerId')::uuid,v_runtime.worker_epoch,(v_run->>'sessionId')::uuid,
    jsonb_set(pg_temp.snapshot(),'{areas,sales}',jsonb_build_object('status','partial','failure',p_failure)));
  update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where public_id=(v_run->>'sessionId')::uuid;
  perform public.marketplace_sync_finish((v_run->>'operationId')::uuid,(v_run->>'runnerId')::uuid,v_runtime.worker_epoch,'{"state":"succeeded","errorCode":null}');
  return (select jsonb_build_object('reason',paused_reason,'failures',consecutive_failures,'retryAfter',retry_after,
    'onInterval',next_due_at<=last_attempt_at+make_interval(mins=>interval_minutes)+interval '1 second')
    from public.marketplace_sync_schedules);
end;
$$;
insert into schedule_context values('partialNetwork',pg_temp.scheduled_partial('network'));
select is((select value->>'reason' from schedule_context where name='partialNetwork'),null,'Einzelner Netzwerkfehler beim Verkaufsabruf setzt kein Warnschild');
select is((select value->>'failures' from schedule_context where name='partialNetwork'),'0','Einzelner Teilfehler zählt nicht als Fehlversuch');
select is((select value->>'retryAfter' from schedule_context where name='partialNetwork'),null,'Einzelner Teilfehler setzt keine Rückfallzeit');
select is((select value->>'onInterval' from schedule_context where name='partialNetwork'),'true','Nächster Abruf bleibt im gewählten Intervall');
select is(pg_temp.scheduled_partial('provider_unavailable')->>'reason',null,'Kurz nicht verfügbarer Anbieter im Teilabruf setzt kein Warnschild');

-- Das Postfach kann auch ohne Verbindungsfehler abbrechen.
create function pg_temp.read_failure(p_reason text,p_failures integer) returns jsonb language plpgsql as $$
declare v_runtime public.marketplace_worker_runtime; v_run jsonb;
begin
  update public.marketplace_sync_schedules set enabled=true,interval_minutes=3,paused_reason=null,retry_after=null,
    consecutive_failures=p_failures,next_due_at=clock_timestamp()-interval '1 minute';
  select * into v_runtime from public.marketplace_worker_runtime where id=1;
  v_run:=public.marketplace_sync_dispatch_claim(v_runtime.worker_id,v_runtime.worker_epoch,gen_random_uuid(),true);
  if v_run is null or v_run->>'authorizationKind'<>'scheduled_read' then raise exception 'Zeitgesteuerter Testauftrag fehlt'; end if;
  update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where public_id=(v_run->>'sessionId')::uuid;
  perform public.marketplace_sync_finish((v_run->>'operationId')::uuid,(v_run->>'runnerId')::uuid,v_runtime.worker_epoch,
    jsonb_build_object('state','failed','errorCode','conversations','pausedReason',p_reason));
  return (select jsonb_build_object('reason',paused_reason,'enabled',enabled,
    'delay',round(extract(epoch from next_due_at-last_attempt_at)/60),
    'writeAllowed',public.marketplace_cloud_write_available(workspace_id,connection_id))
    from public.marketplace_sync_schedules);
end;
$$;
select is(pg_temp.read_failure('inbox_read_failed',0),'{"reason":"inbox_read_failed","enabled":true,"delay":3,"writeAllowed":true}'::jsonb,
  'Erster Postfachfehler ohne Netzwerkbeleg blockiert keine manuellen Aufträge');
select ok(exists(select 1 from public.platform_error_events where source='marketplace_sync_schedules' and code='inbox_read_failed'),
  'Die Administration zeigt die Postfachpause als solche');
select is(pg_temp.read_failure('network',0),'{"reason":"network","enabled":true,"delay":3,"writeAllowed":false}'::jsonb,
  'Echter Netzwerkfehler wartet ein Intervall');
select is(pg_temp.read_failure('timeout',1)->>'delay','6','Zweite Störung wartet zwei Intervalle');
select is(pg_temp.read_failure('browser_context',2)->>'reason','retry_limit','Dritte Störung beendet die Automatik');
select is(pg_temp.read_failure('server',0)->>'delay','30','Serverausfälle behalten die Rückfallzeit');
select is(pg_temp.read_failure('invalid_response',0)->>'reason','invalid_response','Ungültige Anbieterantwort bleibt erkennbar');
select is(pg_temp.read_failure('read_failed',0)->>'reason','read_failed','Ungeklärter Lesefehler ist kein Netzwerknachweis');

-- Eine einzelne nicht bestätigte Anmeldung hält die Automatik nicht an.
create function pg_temp.login_rejection() returns jsonb language plpgsql as $$
declare v_runtime public.marketplace_worker_runtime; v_run jsonb; v_before public.marketplace_sync_schedules;
begin
  update public.marketplace_sync_schedules set next_due_at=clock_timestamp()-interval '1 minute',retry_after=null;
  select * into v_before from public.marketplace_sync_schedules;
  select * into v_runtime from public.marketplace_worker_runtime where id=1;
  v_run:=public.marketplace_sync_dispatch_claim(v_runtime.worker_id,v_runtime.worker_epoch,gen_random_uuid(),true);
  if v_run is null or v_run->>'authorizationKind'<>'scheduled_read' then raise exception 'Zeitgesteuerter Testauftrag fehlt'; end if;
  update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where public_id=(v_run->>'sessionId')::uuid;
  perform public.marketplace_sync_finish((v_run->>'operationId')::uuid,(v_run->>'runnerId')::uuid,v_runtime.worker_epoch,'{"state":"failed","errorCode":"identity","pausedReason":"needs_login"}');
  return (select jsonb_build_object('reason',paused_reason,'enabled',enabled,'failures',consecutive_failures,
    'versionChange',authorization_version-v_before.authorization_version,'due',next_due_at>clock_timestamp())
    from public.marketplace_sync_schedules);
end;
$$;
update public.marketplace_sync_schedules set enabled=true,paused_reason=null,retry_after=null,consecutive_failures=0;
insert into schedule_context values('loginRejection',pg_temp.login_rejection());
select is((select value->>'enabled' from schedule_context where name='loginRejection'),'true','Erste nicht bestätigte Anmeldung lässt die Automatik aktiv');
select is((select value->>'reason' from schedule_context where name='loginRejection'),'needs_login','Erste nicht bestätigte Anmeldung bleibt als Warnung sichtbar');
select is((select value->>'versionChange' from schedule_context where name='loginRejection'),'0','Erste nicht bestätigte Anmeldung entzieht keine Freigabe');
select is((select value->>'due' from schedule_context where name='loginRejection'),'true','Nächster regulärer Abruf bleibt geplant');
select is(pg_temp.login_rejection()->>'enabled','true','Zweite nicht bestätigte Anmeldung lässt die Automatik aktiv');
update schedule_context set value=pg_temp.login_rejection() where name='loginRejection';
select is((select value->>'enabled' from schedule_context where name='loginRejection'),'false','Dritte Ablehnung in Folge beendet die Freigabe');
select is((select value->>'reason' from schedule_context where name='loginRejection'),'needs_login','Dritte Ablehnung verlangt eine neue Anmeldung');
select is((select value->>'versionChange' from schedule_context where name='loginRejection'),'1','Dritte Ablehnung entzieht die Freigabe');
select is((select count(*) from public.platform_error_events where area='vinted_sync' and code in ('identity','needs_login')),
  0::bigint,'Weder der abgelehnte Abgleich noch die Anmeldepause erzeugt einen Systemalarm');

-- Eine beim Abschluss noch laufende Browsersitzung pausiert nur bis zum nächsten Versuch.
create function pg_temp.unfinished_session() returns jsonb language plpgsql as $$
declare v_runtime public.marketplace_worker_runtime; v_run jsonb; v_before public.marketplace_sync_schedules; v_result jsonb;
begin
  update public.marketplace_sync_schedules set next_due_at=clock_timestamp()-interval '1 minute',retry_after=null;
  select * into v_before from public.marketplace_sync_schedules;
  select * into v_runtime from public.marketplace_worker_runtime where id=1;
  v_run:=public.marketplace_sync_dispatch_claim(v_runtime.worker_id,v_runtime.worker_epoch,gen_random_uuid(),true);
  if v_run is null or v_run->>'authorizationKind'<>'scheduled_read' then raise exception 'Zeitgesteuerter Testauftrag fehlt'; end if;
  perform public.marketplace_sync_finish((v_run->>'operationId')::uuid,(v_run->>'runnerId')::uuid,v_runtime.worker_epoch,'{"state":"failed","errorCode":"browser","pausedReason":"interrupted"}');
  v_result:=(select jsonb_build_object('reason',paused_reason,'enabled',enabled,'failures',consecutive_failures,
    'versionChange',authorization_version-v_before.authorization_version,'retryLater',retry_after>clock_timestamp()+interval '29 minutes',
    'due',next_due_at is not null,'blocked',public.marketplace_sync_dispatch_claim(v_runtime.worker_id,v_runtime.worker_epoch,gen_random_uuid(),true) is null)
    from public.marketplace_sync_schedules);
  update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where public_id=(v_run->>'sessionId')::uuid;
  return v_result;
end;
$$;
update public.marketplace_sync_schedules set enabled=true,paused_reason=null,retry_after=null,consecutive_failures=0;
insert into schedule_context values('unfinishedSession',pg_temp.unfinished_session());
select is((select value->>'enabled' from schedule_context where name='unfinishedSession'),'true','Noch laufende Browsersitzung lässt die Automatik aktiv');
select is((select value->>'reason' from schedule_context where name='unfinishedSession'),'cleanup','Noch laufende Browsersitzung bleibt als Wartegrund sichtbar');
select is((select value->>'failures' from schedule_context where name='unfinishedSession'),'1','Bereinigung zählt zur begrenzten Wiederholung');
select is((select value->>'versionChange' from schedule_context where name='unfinishedSession'),'0','Bereinigung entzieht keine Freigabe');
select is((select value->>'retryLater' from schedule_context where name='unfinishedSession'),'true','Nächster Versuch wartet die Rückfallzeit ab');
select is((select value->>'due' from schedule_context where name='unfinishedSession'),'true','Nächster Abruf bleibt geplant');
select is((select value->>'blocked' from schedule_context where name='unfinishedSession'),'true','Solange die alte Sitzung läuft, startet kein neuer Browser');
select is(pg_temp.unfinished_session()->>'failures','2','Zweite offene Sitzung zählt weiter');
select is(pg_temp.unfinished_session()->>'reason','retry_limit','Dritte offene Sitzung in Folge beendet die Wiederholung');
select is((select enabled from public.marketplace_sync_schedules),false,'Wiederholungsgrenze deaktiviert die Freigabe');

-- Das gewählte Abrufintervall gilt immer, auch für ruhende Konten und nachts.
update public.marketplace_operations set created_at=timestamptz '2026-11-14 08:00:00+01',started_at=timestamptz '2026-11-14 08:00:00+01',finished_at=timestamptz '2026-11-14 08:00:00+01';
delete from public.marketplace_account_entries where kind in ('conversation','message','sale');
select is(
  public.marketplace_next_sync_due_at('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000021',5,timestamptz '2026-11-15 12:00:00+01'),
  timestamptz '2026-11-15 12:05:00+01',
  'Ruhendes Konto behält tagsüber das gewählte Intervall von 5 Minuten'
);
select is(
  public.marketplace_next_sync_due_at('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000021',5,timestamptz '2026-11-15 03:00:00+01'),
  timestamptz '2026-11-15 03:05:00+01',
  'Ruhendes Konto behält nachts das gewählte Intervall von 5 Minuten'
);
select is(
  public.marketplace_next_sync_due_at('31000000-0000-4000-8000-000000000011','31000000-0000-4000-8000-000000000021',15,timestamptz '2026-11-15 12:00:00+01'),
  timestamptz '2026-11-15 12:15:00+01',
  'Längeres gewähltes Intervall bleibt unverändert'
);

select * from finish();
rollback;
