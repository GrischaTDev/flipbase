\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
 ('75300000-0000-4000-8000-000000000001','authenticated','authenticated','runs-operator@example.test','{}','{}'),
 ('75300000-0000-4000-8000-000000000002','authenticated','authenticated','runs-member@example.test','{}','{}');
insert into public.platform_operators(user_id) values('75300000-0000-4000-8000-000000000001');

select ok(not has_table_privilege('authenticated','public.vinted_request_runs','insert'),'Messwerte sind nicht direkt fälschbar');
select ok(not has_function_privilege('authenticated','public.vinted_request_runs_record(jsonb)','execute'),'Nur Serverdienste schreiben');
select ok(has_function_privilege('service_role','public.vinted_request_runs_record(jsonb)','execute'),'Serverdienst darf schreiben');
select ok(not has_function_privilege('anon','public.vinted_request_runs_summary(integer)','execute'),'Auswertung nicht anonym');
select ok(not has_function_privilege('anon','public.vinted_request_accounts()','execute'),'Kontostand nicht anonym');

insert into public.workspaces(id,name) values('75300000-0000-4000-8000-000000000010','Messprotokoll');
insert into public.marketplace_connections(id,workspace_id,display_name,status) values
 ('75300000-0000-4000-8000-000000000011','75300000-0000-4000-8000-000000000010','Konto A','connected'),
 ('75300000-0000-4000-8000-000000000012','75300000-0000-4000-8000-000000000010','Konto B','connected');
insert into public.marketplace_sync_schedules(workspace_id,connection_id,enabled,activated_by,next_due_at) values
 ('75300000-0000-4000-8000-000000000010','75300000-0000-4000-8000-000000000011',true,'75300000-0000-4000-8000-000000000001',now());
insert into public.marketplace_operations(workspace_id,connection_id,requested_by,state) values
 ('75300000-0000-4000-8000-000000000010','75300000-0000-4000-8000-000000000011','75300000-0000-4000-8000-000000000001','running');

delete from public.vinted_request_runs;
create temporary table runs on commit drop as
select jsonb_agg(jsonb_build_object('run_key',k,'started_at',now()-make_interval(mins => m),'account_label','Konto A','method',w,'result',r,
  'duration_ms',d,'cpu_ms',c,'memory_bytes',1000,'server_cores',4,'requests','[{"label":"konto","status":200,"ms":5}]'::jsonb)) as rows
from (values ('a',60,'direct','ok',1000,400),('b',55,'direct','blocked',300,200),('c',50,'direct','blocked',300,200),
  ('d',45,'direct','ok',3000,1200),('e',40,'direct','blocked',300,200),('f',58,'browser','ok',20000,40000)) v(k,m,w,r,d,c);
select is(public.vinted_request_runs_record((select rows from runs)),6,'Alle Läufe gespeichert');
select is(public.vinted_request_runs_record((select rows from runs)),0,'Wiederholtes Senden legt nichts doppelt an');
select is((select count(*)::int from realtime.messages where topic='platform:vinted_request_runs:all' and event='runs_changed' and private),1,'Nur neue Läufe lösen genau einen Hinweis aus');
select is((select payload - 'id' from realtime.messages where topic='platform:vinted_request_runs:all'),'{}'::jsonb,'Der Hinweis enthält keine Messwerte');
select throws_ok($$select public.vinted_request_runs_record('{}')$$,'22023',null,'Ungültige Form abgelehnt');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"75300000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select is((select count(*)::int from public.vinted_request_runs),0,'Mitglieder sehen keine Messwerte');
select set_config('realtime.topic','platform:vinted_request_runs:all',true);
select is((select count(*)::int from realtime.messages where topic='platform:vinted_request_runs:all'),0,'Mitglieder empfangen keine Hinweise');
select throws_ok('select public.vinted_request_runs_summary(24)','42501',null,'Auswertung nur für Betreiber');
select throws_ok('select public.vinted_request_accounts()','42501',null,'Kontostand nur für Betreiber');
select set_config('request.jwt.claims','{"sub":"75300000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select is((select count(*)::int from public.vinted_request_runs),6,'Betreiber liest alle Läufe');
select is((select count(*)::int from realtime.messages where topic='platform:vinted_request_runs:all'),1,'Betreiber empfängt den Hinweis');
select is(public.vinted_request_runs_summary(24)#>'{methods,direct}'->>'succeeded','2','Erfolgreiche direkte Läufe');
select is(public.vinted_request_runs_summary(24)#>'{methods,direct}'->>'durationMs','2000','Mittlere Dauer zählt nur Erfolge');
select is(public.vinted_request_runs_summary(24)#>'{methods,direct}'->>'serverLoadPercent','10.0','Serverlast bezieht alle Kerne ein');
select is(public.vinted_request_runs_summary(24)#>'{methods,browser}'->>'serverLoadPercent','50.0','Serverlast des Chrome-Laufs');
select is(public.vinted_request_runs_summary(6)->>'bucketMinutes','15','Sechs Stunden in Viertelstunden');
select is((select array[sum((b->>'direct')::int),sum((b->>'browser')::int),sum((b->>'problems')::int)] from jsonb_array_elements(public.vinted_request_runs_summary(24)->'buckets') b),array[2,1,3]::bigint[],'Der Verlauf enthält jeden Lauf genau einmal');
select ok((select bool_and(jsonb_array_length(public.vinted_request_runs_summary(h)->'buckets') between 24 and 32) from unnest(array[6,24,168,720]) h),'Jeder Zeitraum hat eine lesbare Anzahl Abschnitte');
select is(public.vinted_request_accounts()#>>'{0,label}','Konto A','Cloud-Konto mit Zeitplan erscheint');
select is(public.vinted_request_accounts()#>>'{0,activity}','running','Laufender Abgleich ist erkennbar');
select is(jsonb_array_length(public.vinted_request_accounts()),1,'Konten ohne Zeitplan fehlen');
select is(public.vinted_request_accounts()#>>'{0,runs,0,result}','blocked','Neuester Lauf zuerst');
select ok(not public.vinted_request_accounts()#>'{0,runs,0}' ? 'requests','Einzelabrufe bleiben außen vor');
select is(jsonb_array_length(public.vinted_request_runs_summary(24)->'blocks'),2,'Zwei getrennte Blockaden');
select is(public.vinted_request_runs_summary(24)#>>'{blocks,0,endedAt}',null,'Jüngste Blockade läuft noch');
select is(public.vinted_request_runs_summary(24)#>>'{blocks,1,attempts}','2','Versuche der ersten Blockade');
select ok((public.vinted_request_runs_summary(24)#>>'{blocks,1,endedAt}')::timestamptz - (public.vinted_request_runs_summary(24)#>>'{blocks,1,startedAt}')::timestamptz = interval '10 minutes','Dauer bis zum nächsten Erfolg');
reset role;
select public.vinted_request_runs_record(jsonb_build_array(jsonb_build_object('run_key','chat','started_at',now(),'account_label','Konto A',
  'method','direct','result','ok','duration_ms',9000,'detail',jsonb_build_object('anlass','Chat geöffnet'))));
set local role authenticated;
select is(public.vinted_request_runs_summary(24)#>'{methods,direct}'->>'succeeded','3','Ein geöffneter Chat zählt als Abruf');
select is(public.vinted_request_runs_summary(24)#>'{methods,direct}'->>'durationMs','2000','Ein geöffneter Chat verändert die mittlere Abgleichsdauer nicht');
select is(public.vinted_request_accounts()#>>'{0,runs,0,result}','blocked','Die Kontokarte zeigt nur Abgleiche');
select * from finish();
rollback;
