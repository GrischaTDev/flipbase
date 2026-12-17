\set ON_ERROR_STOP on
begin;
set local search_path = public,extensions;
select no_plan();
\set subject '68900000-0000-4000-8000-000000000001'
\set admin '68900000-0000-4000-8000-000000000002'
insert into auth.users(id,aud,role,email) values
  (:'subject','authenticated','authenticated','restore-subject@example.test'),
  (:'admin','authenticated','authenticated','restore-admin@example.test');
insert into public.platform_operators(user_id) values(:'admin');
insert into public.community_profiles(user_id,display_name,handle) values(:'subject','Test','RestoreTest');
insert into public.community_chat_messages(author_id,client_id,body) values
  (:'subject',gen_random_uuid(),'Noch innerhalb der normalen Frist') returning id as recent \gset
insert into public.community_chat_messages(author_id,client_id,body,created_at) values
  (:'admin',gen_random_uuid(),'Veralteter Text',now()-interval '31 days') returning id as old \gset
insert into public.support_tickets(user_id,title,category)
  values(:'subject','Gutschrift','Rechnung') returning id as ticket \gset
insert into public.support_messages(ticket_id,sender_id,staff,body,request_id)
  values(:ticket,:'admin',true,'Beleg zur Erstattung',gen_random_uuid()) returning id as message \gset
update public.privacy_schedule set last_success=now() where id=1;
set local request.jwt.claim.sub=:'admin';
select jsonb_build_object('ticketId',:ticket,'version',public.privacy_ticket_version(:ticket)) as review \gset
select :'review'::jsonb||jsonb_build_object('messageId',:message,'kind','business',
  'year',extract(year from now() at time zone 'Europe/Berlin')::integer,'includeImage',false) as evidence \gset

-- Der geprüfte Löschvorgang erfolgt erst nach dem gesicherten Stand.
-- Die psql-Variablen überdauern das simulierte Rückspielen dieses Stands.
savepoint snapshot;
select public.privacy_request('archive',:'evidence');
select public.privacy_request('classify',:'review');
select public.privacy_erase_community(:'subject');
select not exists(select from public.community_chat_messages where id=:recent)
  and not exists(select from public.support_tickets where id=:ticket)
  and exists(select from public.privacy_archives where message_id=:message) as erased_after_snapshot \gset
rollback to savepoint snapshot;
select ok(:'erased_after_snapshot'::boolean,'Zwischen Sicherung und Ausfall wurde die Löschung samt Archivierung ausgeführt');
select ok(exists(select from public.community_chat_messages where id=:recent)
  and exists(select from public.support_tickets where id=:ticket)
  and not exists(select from public.privacy_archives where message_id=:message),
  'Das Rückspielen stellt Text und Ticket wieder her, der jüngere Nachweis fehlt');
select is(public.run_privacy_cleanup()->>'skipped','true','Die vorhandene Tagesmarkierung überspringt den normalen Lauf');
select throws_ok(format('select public.privacy_erase_community(%L)',:'subject'),'P0001',
  'Bitte prüfe die Supportfälle und Löschsperren zuerst.','Ungeprüfte Akte stoppt die nachgeholte Löschung');

-- Die externe Bestätigung ersetzt weder einen Nachweis noch die erneute Fachprüfung.
select public.privacy_request('archive',:'evidence');
select public.privacy_request('classify',:'review');
insert into public.privacy_holds(kind,entity,reason,until_at,created_by)
  values('ticket',:'ticket','dispute',now()+interval '60 days',:'admin') returning id as hold_id \gset
select throws_ok(format('select public.privacy_erase_community(%L)',:'subject'),'P0001',
  'Bitte prüfe die Supportfälle und Löschsperren zuerst.','Zwischenzeitlich eingelegte Sperre verhindert eine Freigabe');
select ok(exists(select from public.community_chat_messages where id=:recent),
  'Bei einer Sperre wird die Löschung nicht teilweise ausgeführt');
-- Zweites Szenario mit nachgewiesener Aufhebung.
select public.privacy_request('release',jsonb_build_object('id',:hold_id));
select pg_advisory_xact_lock(685,1);
select public.privacy_erase_community(:'subject');
update public.privacy_schedule set last_success=null where id=1;
select is(public.run_privacy_cleanup(),'{"ok":true,"skipped":false}'::jsonb,
  'Vor Wiederfreigabe wird auch am selben Tag vollständig bereinigt');
select ok(not exists(select from public.community_chat_messages where id in (:recent,:old))
  and not exists(select from public.community_profiles where user_id=:'subject')
  and not exists(select from public.support_tickets where id=:ticket),
  'Sowohl die bestätigte Einzellöschung als auch die abgelaufene reguläre Frist sind umgesetzt');
select ok(exists(select from public.privacy_archives where message_id=:message and body='Beleg zur Erstattung')
  and exists(select from auth.users where id=:'subject'),'Archivnachweis und Anmeldekonto bleiben unabhängig bestehen');
select * from finish();
rollback;
