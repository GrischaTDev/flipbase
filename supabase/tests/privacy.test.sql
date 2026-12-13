\set ON_ERROR_STOP on
begin;
set local search_path = public,extensions;
select no_plan();
\set anna '68500000-0000-4000-8000-000000000001'
\set ben '68500000-0000-4000-8000-000000000002'
\set admin '68500000-0000-4000-8000-000000000003'
\set webp 'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA'
insert into auth.users(id,aud,role,email) values
  (:'anna','authenticated','authenticated','anna-privacy@example.test'),
  (:'ben','authenticated','authenticated','ben-privacy@example.test'),
  (:'admin','authenticated','authenticated','admin-privacy@example.test');
insert into public.platform_operators(user_id) values(:'admin');
insert into public.cloud_beta_subscriptions(account_id,subscription_status,paid_until)
  values(:'anna','active',now()+interval '10 days');
insert into public.billing_contract_confirmations(reference,account_id,email,legal_version,immediate_start,contract_text)
  values('privacy-test',:'anna','anna-privacy@example.test','test',true,'Annahme');
insert into public.community_profiles(user_id,display_name,handle) values(:'anna','Anni','annitest');
update public.privacy_schedule set introduced_at=now()-interval '31 days';

create function pg_temp.request(p_user uuid,p_command text,p_payload jsonb default '{}')
returns jsonb language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub',p_user::text,true);
  return public.privacy_request(p_command,p_payload);
end;
$$;
select is((select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relname like 'privacy_%' and c.relkind='r'
    and c.relrowsecurity and not has_table_privilege('authenticated',c.oid,'select, insert, update, delete')
    and not has_table_privilege('anon',c.oid,'select, insert, update, delete')
    and not has_table_privilege('service_role',c.oid,'select, insert, update, delete')),6::bigint,'Kein Tabellenzugriff auf Datenschutzdaten');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and (proname like 'privacy_%' or proname='run_privacy_cleanup')
    and (has_function_privilege('anon',p.oid,'execute')
      or (proname<>'privacy_request' and has_function_privilege('authenticated',p.oid,'execute')))),0::bigint,'Nur die geprüfte Schnittstelle ist erreichbar');

set local role authenticated;
select throws_ok($$ select public.run_privacy_cleanup() $$,'42501',null,'Keine Löschläufe aus dem Browser');
select throws_ok(format('select pg_temp.request(%L,''monitor'')',:'ben'),'P0001','Keine Datenschutzberechtigung.','Keine Administration für Mitglieder');
select throws_ok(format('select pg_temp.request(%L,''list'',''{"admin":true}'')',:'ben'),'P0001','Keine Datenschutzberechtigung.','Manipulierter Geltungsbereich wird abgewiesen');
select pg_temp.request(:'anna','create','{"kind":"erase","body":"Bitte lösche meine Community-Daten."}')->>'id' as rid \gset
select jsonb_build_object('id',:rid) as request \gset
select is(pg_temp.request(:'anna','list')#>>'{items,0,id}',:'rid','Der eigene Antrag ist unabhängig vom Workspace erreichbar');
select is(pg_temp.request(:'ben','list')->'items','[]'::jsonb,'Keine fremden Anträge');
select throws_ok(format('select pg_temp.request(%L,''get'',%L)',:'ben',:'request'),'P0001','Anfrage nicht verfügbar.','Auch mit bekannter Nummer kein Fremdzugriff');
select is(pg_temp.request(:'admin','list','{"admin":true}')#>>'{items,0,subjectId}',:'anna','Betreiber sieht den Antrag');
select is(pg_temp.request(:'admin','process',:'request')->>'ok','true','Bearbeitung beginnen');
select throws_ok(format('select pg_temp.request(%L,''erase_community'',%L)',:'admin',:'request'),'P0001','Bitte prüfe Bearbeitungsstand und Bestätigung.','Keine Löschung ohne Bestätigung');

select set_config('request.jwt.claim.sub',:'anna',true);
select public.community_request('ticket_upload',jsonb_build_object('base64',:'webp'))#>>'{}' as image \gset
select public.community_request('ticket_create',jsonb_build_object('requestId',gen_random_uuid(),'title','Rückzahlung',
  'category','Zahlung','body','Die Vereinbarung zum Vertrag','path',:'image'))#>>'{}' as tid \gset
select jsonb_build_object('ticketId',:tid) as ticket \gset
select pg_temp.request(:'admin','evidence',:'ticket') as evidence \gset
select jsonb_build_object('ticketId',:tid,'version',:'evidence'::jsonb->>'version') as classify \gset
select jsonb_build_object('id',:rid,'verified',true,'confirmation','LÖSCHEN '||:'rid') as confirmed \gset
select throws_ok(format('select pg_temp.request(%L,''erase_community'',%L)',:'admin',:'confirmed'),'P0001',
  'Bitte prüfe die Supportfälle und Löschsperren zuerst.','Ungeprüfte Inhalte stoppen die Löschung vollständig');
select is(pg_temp.request(:'admin','tickets')#>>'{items,0,id}',:'tid','Prüfwarteschlange');
select is(pg_temp.request(:'admin','classify',:'classify')->>'ok','true','Ticketprüfung erfasst');
select public.community_request('ticket_send',jsonb_build_object('admin',true,'id',:tid,'requestId',gen_random_uuid(),'body','Wir erstatten die Zahlung.'));
select is(pg_temp.request(:'admin','monitor')->>'unreviewed','1','Neue Nachricht macht bisherige Prüfung ungültig');
select throws_ok(format('select pg_temp.request(%L,''classify'',%L)',:'admin',:'classify'),'P0001',
  'Es gibt neue Nachrichten. Bitte prüfe das Ticket erneut.','Veraltete Freigabe greift nicht');
select pg_temp.request(:'admin','evidence',:'ticket') as evidence \gset
select jsonb_build_object('ticketId',:tid,'version',:'evidence'::jsonb->>'version') as refreshed \gset
select extract(year from now() at time zone 'Europe/Berlin')::integer as yr \gset
select is(pg_temp.request(:'admin','archive',:'refreshed'::jsonb||jsonb_build_object('messageId',
  (:'evidence'::jsonb#>>'{messages,0,id}')::bigint,'year',:yr,'kind','business','includeImage',false))->>'ok','true','Einzelner Geschäftsbrief ohne Bild geschützt');
select is(pg_temp.request(:'admin','archive',:'refreshed'::jsonb||jsonb_build_object('messageId',
  (:'evidence'::jsonb#>>'{messages,1,id}')::bigint,'year',:yr,'kind','receipt','includeImage',false))->>'ok','true','Separater Buchungsbeleg geschützt');
select pg_temp.request(:'admin','archives')#>>'{items,0,id}' as doc \gset
select jsonb_build_object('id',:doc) as archive \gset
select throws_ok(format('select pg_temp.request(%L,''document'',%L)',:'anna',:'archive'),'P0001','Keine Datenschutzberechtigung.','Direkte Archivansicht auch für Ticketinhaber gesperrt');
select is(pg_temp.request(:'admin','classify',:'refreshed')->>'ok','true','Aktuelle Prüfung abgeschlossen');
select is(pg_temp.request(:'admin','hold',jsonb_build_object('kind','account','entity',:'admin','reason','dispute',
  'untilAt',to_char((now() at time zone 'Europe/Berlin')::date+5,'YYYY-MM-DD')))->>'ok','true','Sperre auf beteiligtes Teamkonto');
select throws_ok(format('select pg_temp.request(%L,''erase_community'',%L)',:'admin',:'confirmed'),'P0001',
  'Bitte prüfe die Supportfälle und Löschsperren zuerst.','Eine Teamsperre schützt auch Anhänge in fremden Tickets');
select pg_temp.request(:'admin','release',jsonb_build_object('id',pg_temp.request(:'admin','holds')#>>'{items,0,id}'));
select is(pg_temp.request(:'admin','hold',jsonb_build_object('kind','ticket','entity',:'tid','reason','dispute',
  'untilAt',to_char((now() at time zone 'Europe/Berlin')::date+5,'YYYY-MM-DD')))->>'ok','true','Streitfall befristet gesperrt');
select throws_ok(format('select pg_temp.request(%L,''erase_community'',%L)',:'admin',:'confirmed'),'P0001',
  'Bitte prüfe die Supportfälle und Löschsperren zuerst.','Aktiver Vorbehalt geht vor');
select is(pg_temp.request(:'admin','release',jsonb_build_object('id',pg_temp.request(:'admin','holds')#>>'{items,0,id}'))->>'ok','true','Sperre gezielt gelöst');
reset role;
insert into public.feedback_posts(user_id,title,kind,body) values(:'anna','Mein Beitrag','bug','Löschen') returning id as post \gset
set local role authenticated;
select pg_temp.request(:'admin','hold',jsonb_build_object('kind','post','entity',:'post','reason','dispute',
  'untilAt',to_char((now() at time zone 'Europe/Berlin')::date+5,'YYYY-MM-DD')));
select throws_ok(format('select pg_temp.request(%L,''erase_community'',%L)',:'admin',:'confirmed'),'P0001',
  'Bitte prüfe die Supportfälle und Löschsperren zuerst.','Gesperrter Beitrag verhindert eine unvollständige Löschbestätigung');
select is(pg_temp.request(:'admin','get',:'request'::jsonb||'{"admin":true}'::jsonb)->>'erasedAt',null,
  'Antrag bleibt wiederholbar');
select pg_temp.request(:'admin','release',jsonb_build_object('id',pg_temp.request(:'admin','holds')#>>'{items,0,id}'));
select is(pg_temp.request(:'admin','erase_community',:'confirmed')->>'ok','true','Community separat gelöscht');
select is(pg_temp.request(:'admin','document',:'archive')->>'body','Wir erstatten die Zahlung.','Beleg bleibt nach Ticketlöschung lesbar');
select is(pg_temp.request(:'admin','close',:'request'::jsonb||'{"answer":"Deine Anfrage ist erledigt."}'::jsonb)->>'ok','true','Bearbeitung abgeschlossen');
select is(pg_temp.request(:'anna','list','{"closed":true}')#>>'{items,0,answer}','Deine Anfrage ist erledigt.','Antwort ist privat abrufbar');
reset role;
select is((select count(*) from public.support_images where id=:'image'),0::bigint,'Bild endgültig entfernt');
select is((select count(*) from public.support_tickets where id=:tid),0::bigint,'Ticket endgültig entfernt');
select is((select count(*) from public.community_profiles where user_id=:'anna'),0::bigint,'Profil endgültig entfernt');
select ok(exists(select from public.cloud_beta_subscriptions where account_id=:'anna' and subscription_status='active')
  and exists(select from public.billing_contract_confirmations where account_id=:'anna'),'Abo und Vertragsnachweis unverändert');
select is((select expires_at at time zone 'Europe/Berlin' from public.privacy_archives where ticket_id=:tid and kind='business'
  and image is null),make_date(:yr+7,1,1)::timestamp,'Sechs volle Jahre ab Jahresende ohne überflüssigen Screenshot');
select is((select expires_at at time zone 'Europe/Berlin' from public.privacy_archives where id=:doc),
  make_date(:yr+9,1,1)::timestamp,'Acht volle Jahre ab Jahresende');
select is((select due_at at time zone 'Europe/Berlin' from public.privacy_requests where id=:rid),
  (now() at time zone 'Europe/Berlin')+interval '1 month','Ein Kalendermonat zur Beantwortung');
select ok(exists(select from public.privacy_events where action='document' and operator_id=:'admin'),'Archivzugriff nachweisbar');
select ok(exists(select from public.community_notifications where recipient_id=:'anna' and target='privacy' and entity=:'rid'),'Benachrichtigung ohne Nachrichtentext');
-- Fristen auch zwischen Löschläufen, nach Wiedereröffnung und bei einer ausgefallenen Bereinigung.
insert into public.support_tickets(user_id,title,category,status,updated_at)
  values(:'ben','Screenshots','Hilfe','solved',now()-interval '31 days') returning id as tid \gset
insert into public.support_images(user_id,content) values(:'ben',decode(:'webp','base64')) returning id as image \gset
insert into public.support_messages(ticket_id,sender_id,staff,body,image_id,request_id)
  values(:tid,:'ben',false,'Beispiel',:'image',gen_random_uuid()) returning id as mid \gset
select jsonb_build_object('id',:tid) as target,jsonb_build_object('path',:'image') as download \gset
select set_config('request.jwt.claim.sub',:'ben',true);
select throws_ok(format('select public.community_request(''ticket_download'',%L)',:'download'),'P0001','Bild nicht verfügbar.','Direkter Bildabruf nach Frist gesperrt');
select is(public.community_request('ticket_get',:'target')#>>'{messages,0,path}',null,'Verlauf enthält keinen abgelaufenen Bildpfad');
select public.community_request('ticket_state',:'target'::jsonb||'{"action":"reopen"}'::jsonb);
select throws_ok(format('select public.community_request(''ticket_download'',%L)',:'download'),'P0001','Bild nicht verfügbar.','Wiedereröffnung reaktiviert kein Bild');
select is(pg_temp.request(:'admin','evidence_image',jsonb_build_object('ticketId',:tid,'messageId',:mid))->>'image',
  'data:image/webp;base64,'||:'webp','Ungeprüfte Nachweise sind separat prüfbar');
update public.support_tickets set status='solved',updated_at=now()-interval '90 days' where id=:tid;
select set_config('request.jwt.claim.sub',:'ben',true);
select throws_ok(format('select public.community_request(''ticket_state'',%L)',:'target'::jsonb||'{"action":"reopen"}'::jsonb),
  'P0001','Ticket nicht verfügbar.','Am Stichtag keine Wiedereröffnung');
select is(public.community_request('ticket_list')->'items','[]'::jsonb,'Abgelaufene Fälle sind nicht mehr regulär sichtbar');
select jsonb_build_object('ticketId',:tid,'version',:'mid','messageId',:mid,'kind','business','year',:yr,'includeImage',false) as entry \gset
select pg_temp.request(:'admin','archive',:'entry');
select is(pg_temp.request(:'admin','archive',:'entry'::jsonb||'{"includeImage":true}'::jsonb)->>'ok','true','Fehlendes Bild kann ergänzt werden');
select is(pg_temp.request(:'admin','archive',:'entry'::jsonb||'{"kind":"receipt"}'::jsonb)->>'ok','true','Geschäftsbrief kann als Beleg eingestuft werden');
select is(pg_temp.request(:'admin','evidence',jsonb_build_object('ticketId',:tid))#>>'{messages,0,archivedImage}','true','Archiviertes Bild bleibt erhalten');
select throws_ok(format('select pg_temp.request(%L,''archive'',%L)',:'admin',:'entry'),'P0001',
  'Der Nachweis ist bereits vollständig oder hat eine längere Frist.','Keine nachträgliche Fristverkürzung');
select is(pg_temp.request(:'admin','classify',jsonb_build_object('ticketId',:tid,'version',:'mid'))->>'ok','true','Nachprüfung des Altfalls');
insert into public.beta_application_attempts(origin_hash,created_at) values('privacy-test',now()-interval '25 hours');
insert into public.beta_applications(first_name,last_name,email,status,decided_at) values
  ('Test','Absage','privacy-old@example.test','rejected',now()-interval '31 days'),
  ('Test','Absage','privacy-new@example.test','rejected',now()-interval '29 days');
insert into public.support_tickets(user_id,title,category,status,updated_at)
  values(:'ben','Wartet','Hilfe','waiting',now()-interval '30 days') returning id as waiting \gset
insert into public.privacy_ticket_reviews(ticket_id,reviewed_by) values(:waiting,:'admin');
update public.privacy_requests set closed_at=now()-interval '90 days' where id=:rid;

create function pg_temp.reject_test() returns trigger language plpgsql as $$
begin
  raise exception 'Testausfall';
end;
$$;
create trigger privacy_failure before delete on public.beta_application_attempts for each row execute function pg_temp.reject_test();
set local role service_role;
select is(public.run_privacy_cleanup()->>'ok','false','Simulierter Fehler wird dem Dienst gemeldet');
reset role;
select is(pg_temp.request(:'admin','monitor')->>'error','true','Ausfall ist im Monitor sichtbar');
select ok(exists(select from public.support_tickets where id=:tid),'Vorherige Löschungen der fehlerhaften Transaktion zurückgenommen');
drop trigger privacy_failure on public.beta_application_attempts;
select set_config('request.jwt.claim.sub','',true);
set local role service_role;
select is(public.run_privacy_cleanup()->>'skipped','false','Nachholung ohne aktive App-Sitzung möglich');
select is(public.run_privacy_cleanup()->>'skipped','true','Nur ein erfolgreicher Lauf je Tag');
reset role;
select ok(not exists(select from public.support_tickets where id=:tid) and not exists(select from public.support_images where id=:'image'),'Geprüfter Altfall mit Bild entfernt');
select ok(not exists(select from public.beta_application_attempts where origin_hash='privacy-test')
  and not exists(select from public.beta_applications where email='privacy-old@example.test')
  and exists(select from public.beta_applications where email='privacy-new@example.test'),'Abgelaufene Hashes und alte Absage entfernt, frische Absage bleibt');
select ok(not exists(select from public.privacy_requests where id=:rid),'Abgeschlossene Datenschutzangelegenheit nach 90 Tagen gelöscht');
select is(pg_temp.request(:'admin','monitor')->>'error','false','Fehler nach erfolgreichem Lauf aufgehoben');
select is((select status from public.support_tickets where id=:waiting),'waiting','Altfälle erhalten zuerst eine Erinnerung');
update public.support_tickets set reminded_at=now()-interval '16 days' where id=:waiting;
select public.privacy_support_cleanup();
select is((select status from public.support_tickets where id=:waiting),'solved','Geprüfte Wartefälle nach Erinnerung und Frist gelöst');

select is(pg_temp.request(:'admin','hold',jsonb_build_object('kind','account','entity',:'ben','reason','restriction',
  'untilAt',to_char((now() at time zone 'Europe/Berlin')::date,'YYYY-MM-DD')))->>'ok','true','Kontosperre inklusive Berliner Enddatum');
select throws_ok(format('delete from auth.users where id=%L',:'ben'),'P0001','Bitte prüfe die Supportfälle und Löschsperren zuerst.',
  'Direkte Kontolöschung kann den Vorbehalt nicht umgehen');
select is(pg_temp.request(:'admin','release',jsonb_build_object('id',pg_temp.request(:'admin','holds')#>>'{items,0,id}'))->>'ok','true','Sperre aufgehoben');
delete from auth.users where id=:'ben';
select ok(not exists(select from public.support_tickets where id=:waiting),'Geprüftes Ticket kann mit dem Anmeldekonto gelöscht werden');

select * from finish();
rollback;
