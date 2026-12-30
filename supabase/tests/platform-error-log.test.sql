\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();
select has_table('public','platform_error_events','Fehlerprotokoll ist dauerhaft');

insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
 ('56000000-0000-4000-8000-000000000001','authenticated','authenticated','log-operator@example.test','{}','{}'),
 ('56000000-0000-4000-8000-000000000002','authenticated','authenticated','log-member@example.test','{}','{}');
insert into public.platform_operators(user_id) values('56000000-0000-4000-8000-000000000001');
insert into public.workspaces(id,name) values('56000000-0000-4000-8000-000000000011','Protokolltest');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('56000000-0000-4000-8000-000000000011','56000000-0000-4000-8000-000000000001','owner'),
 ('56000000-0000-4000-8000-000000000011','56000000-0000-4000-8000-000000000002','admin');
insert into public.marketplace_connections(id,workspace_id,display_name,status,external_account_id) values
 ('56000000-0000-4000-8000-000000000021','56000000-0000-4000-8000-000000000011','Wiehen Test','connected','560');

-- Rechte: niemand schreibt direkt, nur Betreiber lesen.
select ok(not has_table_privilege('authenticated','public.platform_error_events','insert'),'Protokoll ist nicht direkt fälschbar');
select ok(not has_table_privilege('service_role','public.platform_error_events','insert'),'Auch Worker schreiben nur über Fehlerzustände');
select ok(not has_function_privilege('authenticated','public.platform_record_error(text,text,text,text,text,uuid,text,uuid,text,jsonb)','execute'),'Interner Schreibweg bleibt verborgen');
select ok(not has_function_privilege('anon','public.platform_report_app_error(text,text,text,text)','execute'),'Anonyme App-Meldungen gesperrt');
select ok(not has_function_privilege('authenticated','public.platform_is_user_notice(text,text,text,text)','execute'),'Interne Meldeauswahl bleibt verborgen');

select is(public.platform_is_user_notice(source,code,state,null),expected,source||' / '||code||' / '||state)
from (values
 ('marketplace_sync_schedules','challenge','challenge',true),
 ('marketplace_sync_schedules','forbidden','forbidden',false),
 ('marketplace_sync_schedules','access_revoked','access_revoked',true),
 ('marketplace_local_message_outbox','login_required','failed',true),
 ('marketplace_favorite_message_events','invalid_template','failed',true),
 ('marketplace_negotiation_jobs','identity_changed','failed',true),
 ('marketplace_listing_jobs','account_banned','failed',true),
 ('marketplace_listing_jobs','account_banned','outcome_unknown',false),
 ('kleinanzeigen_sync_runs','account_changed','failed',true),
 ('kleinanzeigen_publication_jobs','quota_exhausted','needs_user_action',true),
 ('kleinanzeigen_publication_jobs','schema_changed','needs_user_action',false),
 ('web_push_deliveries','expired','expired',true),
 ('web_push_deliveries','permission','expired',true),
 ('web_push_deliveries','attempt_limit','expired',false),
 ('web_push_deliveries','configuration_error','configuration_error',false),
 ('marketplace_browser_sessions','expired','expired',false),
 ('marketplace_operations',null,'failed',false)
) checks(source,code,state,expected);

-- Ein fehlgeschlagener Abruf wird mit Konto und Fehlercode protokolliert.
insert into public.marketplace_operations(id,workspace_id,connection_id,requested_by,authorization_kind,authorization_version)
 values('56000000-0000-4000-8000-000000000031','56000000-0000-4000-8000-000000000011','56000000-0000-4000-8000-000000000021',
  '56000000-0000-4000-8000-000000000001','scheduled_read',1);
select is((select count(*) from public.platform_error_events where reference_id='56000000-0000-4000-8000-000000000031')::int,0,'Neuer Auftrag erzeugt keinen Eintrag');
update public.marketplace_operations set state='failed',stage='cleanup',error_code='cleanup',finished_at=clock_timestamp()
 where id='56000000-0000-4000-8000-000000000031';
select is((select area||'|'||severity||'|'||code||'|'||account_label from public.platform_error_events where reference_id='56000000-0000-4000-8000-000000000031'),
 'vinted_sync|error|cleanup|Wiehen Test','Abbruch steht mit Bereich, Code und Konto im Protokoll');
select is((select detail->>'authorization_kind' from public.platform_error_events where reference_id='56000000-0000-4000-8000-000000000031'),'scheduled_read','Technische Merkmale stehen in den Details');
update public.marketplace_operations set stage='cleanup' where id='56000000-0000-4000-8000-000000000031';
select is((select count(*) from public.platform_error_events where reference_id='56000000-0000-4000-8000-000000000031')::int,1,'Unveränderter Zustand wird nicht doppelt protokolliert');

-- Der Abschluss setzt auch bei fehlender Anmeldung die Phase cleanup. Nur der Fehlercode entscheidet.
update public.marketplace_connections set account_banned=true,account_banned_at=clock_timestamp()
 where id='56000000-0000-4000-8000-000000000021';
insert into public.marketplace_operations(workspace_id,connection_id,requested_by,authorization_kind,authorization_version,state,stage,error_code,finished_at)
 select workspace_id,connection_id,requested_by,'manual_read',1,'failed','cleanup','identity',clock_timestamp()
 from public.marketplace_operations where id='56000000-0000-4000-8000-000000000031';
select is((select count(*) from public.platform_error_events where source='marketplace_operations' and code='identity'),0::bigint,
 'Manueller Abruf eines gesperrten Kontos bleibt im Kontoverlauf');

-- Pausen der Automatik: endgültige als Fehler, vorübergehende als Hinweis.
insert into public.marketplace_sync_schedules(workspace_id,connection_id,enabled,activated_by,interval_minutes)
 values('56000000-0000-4000-8000-000000000011','56000000-0000-4000-8000-000000000021',true,'56000000-0000-4000-8000-000000000001',10);
update public.marketplace_sync_schedules set paused_reason='network' where connection_id='56000000-0000-4000-8000-000000000021';
update public.marketplace_sync_schedules set paused_reason='retry_limit',enabled=false where connection_id='56000000-0000-4000-8000-000000000021';
update public.marketplace_sync_schedules set paused_reason=null where connection_id='56000000-0000-4000-8000-000000000021';
select is((select string_agg(severity||':'||code,',' order by id) from public.platform_error_events where source='marketplace_sync_schedules'),
 'warning:network,error:retry_limit','Pausen erscheinen abgestuft, das Aufheben nicht');

-- Feed-Bot: jeder neue Zyklusfehler, aber kein Wiederholen desselben Textes.
insert into public.sniper_runtime_status(id,reported_at,requests_last_minute,rejected_last_minute,request_budget,last_cycle_error)
 values(1,clock_timestamp(),0,0,10,'Vinted antwortet nicht') on conflict(id) do nothing;
update public.sniper_runtime_status set last_cycle_error='Vinted antwortet nicht';
update public.sniper_runtime_status set last_cycle_error=null;
update public.sniper_runtime_status set vinted_rate_limited_until='2099-01-01T00:00:00Z';
update public.sniper_runtime_status set vinted_rate_limited_until='2099-01-01T00:00:00Z';
update public.sniper_runtime_status set vinted_rate_limited_until=null;
update public.sniper_runtime_status set vinted_rate_limited_until='2099-01-01T00:01:00Z';
select is((select count(*)::int from public.platform_error_events where area='feed_bot'
  and code='vinted_rate_limited' and severity='warning'),1,'Bestätigte Pausen werden als eine Warnung gruppiert');
select is((select (detail->>'count')::int from public.platform_error_events
  where area='feed_bot' and code='vinted_rate_limited'),2,'Nur unterschiedliche Pausen zählen, nicht jeder Statuslauf');
select is((select count(*)::int from public.platform_error_events
  where area='feed_bot' and code='cycle_error'),1,'Die Begrenzung erzeugt keinen weiteren Zyklusfehler');
update public.sniper_runtime_status set last_cycle_error='Datenbankfehler';
select is((select count(*)::int from public.platform_error_events where area='feed_bot'
  and code='cycle_error' and message='Datenbankfehler'),1,'Echte Fehler erscheinen auch während der Pause');
update public.sniper_runtime_status set last_cycle_error='Alte Artikel konnten nicht bereinigt werden (code=57014). Der Dienst versucht es erneut.';
select is((select count(*)::int from public.platform_error_events where area='feed_bot'
  and code='listing_retention_failed'),1,'Artikelbereinigungsfehler erhalten einen eigenen Fehlercode');
update public.sniper_runtime_status set vinted_rate_limited_until=null,last_cycle_error=null;

-- App-Meldungen: nur angemeldet, gedrosselt.
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"56000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select ok(public.platform_report_app_error('forbidden','Du hast keinen Verwaltungszugriff auf diese Marktplatzkonten.','/vinted','mobile'),'App-Fehler wird angenommen');
select ok(not public.platform_report_app_error('forbidden','Du hast keinen Verwaltungszugriff auf diese Marktplatzkonten.','/vinted','mobile'),'Gleiche Meldung wird gedrosselt');
select ok(not public.platform_report_app_error('visible_error','Dieses Vinted-Konto ist bei Vinted dauerhaft gesperrt. Automatische Abrufe, Favoritennachrichten und andere Automatisierungen sind angehalten.','/marketplaces/vinted/overview','desktop'),'Dauerhafter Vinted-Sperrhinweis wird nicht protokolliert');
select ok(not public.platform_report_app_error('visible_error','Die befristete Sperre dieses Vinted-Kontos ist abgelaufen. Inserate, Chats und Automatisierungen bleiben deaktiviert, bis der nächste Abruf die Aufhebung bestätigt.','/marketplaces/vinted/overview','desktop'),'Abgelaufener Vinted-Sperrhinweis wird nicht protokolliert');
select ok(not public.platform_report_app_error('visible_error','Dieses Vinted-Konto ist bei Vinted noch 3 Tage gesperrt (bis 25.12.2026). Abrufe laufen weiter.','/marketplaces/vinted/overview','desktop'),'Befristeter Vinted-Sperrhinweis wird nicht protokolliert');
select ok(not public.platform_report_app_error('visible_error',notice,'/test','desktop'),'Nur für den Nutzer: '||notice)
 from unnest(array[
   'Das aktuelle Passwort ist nicht korrekt.',
   'Vinted hat die Zugangsdaten abgelehnt. Prüfe Mitgliedsname oder E-Mail und Passwort und melde Dich erneut an.',
   'Bitte gib einen Titel an.',
   'Vinted bestätigt Deine Anmeldung nicht mehr. Öffne die Vinted-Anmeldung und melde Dich für dieses Konto erneut an.',
   'Aktualisierung fehlgeschlagenWiehen Test',
   'Aktualisierung fehlgeschlagen Anderes Konto',
   'Im Browser ist ein anderes Kleinanzeigen-Konto angemeldet.'
 ]) notice;
select ok(public.platform_report_app_error('visible_error','Die Aktualisierung ist beim Beenden des Browsers fehlgeschlagen. Bitte versuche es später erneut.','/test','desktop'),
 'Technische Meldungen aus der Oberfläche bleiben sichtbar');
select ok(public.platform_report_app_error('exception','Das aktuelle Passwort ist nicht korrekt.','/test','desktop'),
 'Eine Ausnahme wird niemals anhand ihres Textes ausgeblendet');
select is((select count(*) from public.platform_error_events)::int,0,'Nicht-Betreiber sehen das Protokoll nicht');
select throws_ok($$select public.platform_error_events_list('app')$$,'42501',null,'Nicht-Betreiber erhalten keine Liste');

select set_config('request.jwt.claims','{"sub":"56000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select is((select e->>'userEmail' from jsonb_array_elements(public.platform_error_events_list('app')) e limit 1),'log-member@example.test','Betreiber sehen, wem die Meldung gehört');
select is((select e->>'workspaceName' from jsonb_array_elements(public.platform_error_events_list('vinted_sync')) e where e->>'code'='cleanup'),'Protokolltest','Liste nennt den Workspace');
select ok((public.platform_error_events_summary()->'vinted_sync'->>'errorsLastDay')::int>=2,'Übersicht zählt Fehler je Bereich');
select is(public.platform_system_health()#>>'{operationsLastHour,failed}','1','Die Stundenkarte zählt nur den echten Fehler beim Sitzungsabschluss');
select ok(public.platform_error_events_summary() ?& array['openTickets','openApplications'],'Übersicht enthält die offenen Aufgaben');
select ok(public.platform_error_events_list('all',null,1)->0 ? 'area','Gesamtprotokoll nennt den Bereich');
select throws_ok($$select public.platform_error_events_list('unknown')$$,'22023',null,'Unbekannter Bereich wird abgelehnt');
reset role;

-- Aufbewahrung: Alte Einträge verschwinden beim nächsten Schreiben.
insert into public.platform_error_events(area,source,code,occurred_at) values('app','app','old',clock_timestamp()-interval '31 days');
update public.marketplace_operations set state='running' where id='56000000-0000-4000-8000-000000000031';
update public.marketplace_operations set state='failed' where id='56000000-0000-4000-8000-000000000031';
select is((select count(*) from public.platform_error_events where code='old')::int,0,'Einträge älter als 30 Tage werden entfernt');

-- Getrennte Lesemarken, spätere Eingänge und rückdatierte Ereignisse.
select ok(not has_function_privilege('anon','public.platform_error_mark_seen(bigint[])','execute'),'Keine anonymen Lesemarken');
select ok(not has_table_privilege('authenticated','public.platform_error_reads','insert'),'Keine direkten Lesemarken');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"56000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select throws_ok($$select public.platform_error_mark_seen('{}')$$,'42501',null,'Keine Lesemarken ohne Betreiberrecht');
reset role;
insert into public.platform_operators(user_id) values('56000000-0000-4000-8000-000000000002');
set local role authenticated;
select public.platform_error_mark_seen('{}');
select set_config('request.jwt.claims','{"sub":"56000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select public.platform_error_mark_seen('{}');
select is(public.platform_error_events_summary()->'unseenIds','[]'::jsonb,'Keine historischen Alarme');
reset role;
insert into public.platform_error_events(area,source,code,occurred_at) values
 ('app','app','first_live',clock_timestamp()),('app','app','second_live',clock_timestamp()),
 ('app','app','older_live',clock_timestamp()-interval '3 days');
-- Alte Einträge bleiben gespeichert, haben aber keinen Einfluss auf Seiten, Verlauf und Lesemarken.
create temporary table before_notices as select public.platform_error_events_summary() as summary;
insert into public.platform_error_events(area,source,code,message,occurred_at) values
 ('app','app','visible_error','Aktualisierung fehlgeschlagenWiehen Test',clock_timestamp()+interval '1 second'),
 ('app','app','visible_error','Das aktuelle Passwort ist nicht korrekt.',clock_timestamp()+interval '1 second'),
 ('vinted_sync','marketplace_operations','identity',null,clock_timestamp()+interval '1 second');
select is(public.platform_error_events_list('all',null,1)->0->>'code','second_live','Filter greift vor dem Seitenlimit');
select is(public.platform_error_events_summary()-'checkedAt',(select summary-'checkedAt' from before_notices),
 'Alte Nutzerhinweise verändern weder Bereichszähler noch Verlauf, letzte Meldung oder ungelesene IDs');
select is(public.platform_error_events_list('app',(select id from public.platform_error_events where code='first_live'),100)->-1->>'code','older_live','Cursor berücksichtigt die Zeit vor der ID');
select ok(exists(select 1 from realtime.messages where topic='platform:errors:all' and event='errors_changed' and private and not payload ? 'code'),'Privater Hinweis ohne Diagnosedaten');
set local role authenticated;
select public.platform_error_mark_seen(array(select id from public.platform_error_events where code='first_live'));
select is(jsonb_array_length(public.platform_error_events_summary()->'unseenIds'),1,'Späterer Eingang bleibt neu');
select set_config('request.jwt.claims','{"sub":"56000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select is(jsonb_array_length(public.platform_error_events_summary()->'unseenIds'),2,'Zweiter Betreiber hat beide Meldungen ungelesen');
select is((select count(*) from public.platform_error_reads where event_id is not null),0::bigint,'RLS verbirgt fremde Lesemarken');
reset role;

-- Laufende Abo-Kennzahlen zählen bezahlte aktive Tarife und bezahlte Zusatzplätze, keine Geschenke oder abgelaufenen Abos.
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
 ('56000000-0000-4000-8000-000000000003','authenticated','authenticated','sub-pro@example.test','{}','{}'),
 ('56000000-0000-4000-8000-000000000004','authenticated','authenticated','sub-beta@example.test','{}','{}'),
 ('56000000-0000-4000-8000-000000000005','authenticated','authenticated','sub-expired@example.test','{}','{}');
with pro_booking as (
  insert into public.cloud_beta_subscriptions(account_id,plan_key,seats,addon_seats,subscription_id,subscription_status,paid_from,paid_until)
  values('56000000-0000-4000-8000-000000000003','pro',4,1,'sub_pro_live','active',now()-interval '1 day',now()+interval '20 days')
  returning id
)
insert into public.account_subscription_changes(account_id,booking_id,expected_revision,details,status,expires_at,addon_subscription_id,addon_paid_until,addon_status)
select '56000000-0000-4000-8000-000000000003'::uuid,id,0,'{"subscriptionId":"sub_pro_live","additionalSeats":1}'::jsonb,'applied',now()+interval '1 hour','sub_addon_paid',now()+interval '20 days','active' from pro_booking
union all
select '56000000-0000-4000-8000-000000000003'::uuid,id,0,'{"subscriptionId":"sub_pro_live","additionalSeats":2}'::jsonb,'applied',now()+interval '1 hour','sub_addon_gift',now()+interval '20 days','gift' from pro_booking;
insert into public.cloud_beta_subscriptions(account_id,plan_key,seats,addon_seats,subscription_id,subscription_status,paid_from,paid_until,cancels_at) values
 ('56000000-0000-4000-8000-000000000004','beta',1,0,'sub_beta_canceling','active',now()-interval '1 day',now()+interval '10 days',now()+interval '10 days'),
 ('56000000-0000-4000-8000-000000000005','ultra',6,0,'sub_ultra_expired','active',now()-interval '30 days',now()-interval '1 day',null);
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"56000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select is(public.platform_error_events_summary()->'subscriptions',
  jsonb_build_object('activeCount',2,'cancelingCount',1,'addonSeats',2,'monthlyRevenueCents',6596),
  'Übersicht zählt aktive Abos, Kündigungen und bezahlte Zusatzplätze ohne Geschenke oder abgelaufene Abos');
reset role;

select * from finish();
rollback;
