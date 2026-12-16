\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();
\set anna '68100000-0000-4000-8000-000000000001'
\set ben '68100000-0000-4000-8000-000000000002'
\set operator '68100000-0000-4000-8000-000000000003'
\set free '68100000-0000-4000-8000-000000000004'
\set team '68100000-0000-4000-8000-000000000005'
\set ben_team '68100000-0000-4000-8000-000000000006'

insert into auth.users(id,aud,role,email) values
  (:'anna','authenticated','authenticated','anna-community@example.test'),
  (:'ben','authenticated','authenticated','ben-community@example.test'),
  (:'operator','authenticated','authenticated','operator-community@example.test'),
  (:'free','authenticated','authenticated','free-community@example.test');
insert into public.workspaces(id,name) values (:'team','Erstes Team'),(:'ben_team','Zweites Team');
insert into public.workspace_members(workspace_id,user_id,role) values
  (:'team',:'anna','owner'),(:'team',:'free','admin'),(:'ben_team',:'ben','owner');
insert into public.workspace_licenses(workspace_id,access_source,status,granted_days,starts_at,ends_at)
  values(:'team','beta','active',90,now(),now()+interval '90 days'),
        (:'ben_team','beta','active',90,now(),now()+interval '90 days');
insert into public.platform_operators(user_id) values(:'operator');

create function pg_temp.pay(p_actor uuid,p_plan text default 'standard')
returns void language plpgsql as $$
declare booking public.cloud_beta_subscriptions;
begin
  select * into booking from public.account_subscription_checkout_claim(p_actor,p_plan,0);
  perform public.account_subscription_apply(p_actor,booking.revision,'sub_chat_'||p_actor,'active',null,
    p_plan,date_trunc('second',now())-interval '1 day',date_trunc('second',now())+interval '29 days',
    'in_chat_'||p_actor,null,null,0);
end;
$$;
select pg_temp.pay(:'anna','pro');
select pg_temp.pay(:'ben');

insert into public.community_profiles(user_id,display_name,handle) values
  (:'anna','Anna','AnnaChat'),(:'ben','Ben','BenChat'),(:'operator','Lina','LinaChat'),(:'free','Lisa','LisaChat');

-- Nur im Test die jeweils angemeldete Identität wechseln.
create function pg_temp.chat(p_actor uuid,p_command text,p_payload jsonb default '{}')
returns jsonb language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub',p_actor::text,true);
  return public.community_request(p_command,p_payload);
end;
$$;

select ok(not has_table_privilege('authenticated','public.community_direct_messages','select'),
  'Einzelgespräche sind auch für angemeldete Konten nicht direkt abrufbar');
select ok(not has_function_privilege('authenticated','public.community_chat_page(bigint,jsonb)','execute'),
  'Interne Seitenabfrage gibt keinen direkten Datenzugriff');
select ok(not has_function_privilege('anon','public.community_chat_request(text,jsonb)','execute'),
  'Anonyme Konten haben keinen Zugriff auf die internen Aktionen');
select is(pg_temp.chat(:'free','chat_read')->>'access','unpaid','Ein bezahlter Teambesitzer schaltet den Chat nicht für weitere Teamadmins frei');
select throws_ok(format('select pg_temp.chat(%L,''chat_reports'')',:'anna'),'P0001','Du hast keinen Zugriff auf die Moderation.',
  'Eigentümer eines Arbeitsbereichs sind keine Plattformmoderatoren');
select is(pg_temp.chat(:'operator','chat_read')->>'access','paid','Betreiber können den Raum auch ohne eigenes Abo moderieren');
select pg_temp.chat(:'operator','chat_reports')->>'count' as initial_report_count \gset

select pg_temp.chat(:'anna','chat_send',jsonb_build_object('clientId',gen_random_uuid(),'body','Hallo @BenChat')) ->> 'id' as first_id \gset
select is((select count(*) from public.community_notifications where recipient_id = :'ben'),0::bigint,'Getippte Namen allein lösen keine Glocke aus');
select jsonb_build_object('body','Danke @BenChat!', 'clientId',gen_random_uuid(),'mentionIds',jsonb_build_array(:'ben',:'ben'))::text as payload \gset
select pg_temp.chat(:'anna','chat_send',:'payload') ->> 'id' as room_id \gset
select is(pg_temp.chat(:'anna','chat_send',:'payload')->>'id',:'room_id','Erneutes Senden mit gleicher Kennung erzeugt keine zweite Nachricht');
select is((select count(*) from public.community_notifications where recipient_id = :'ben' and kind='mention' and entity=:'room_id'),
  1::bigint,'Gezielte Erwähnung wird genau einmal zugestellt');
select is(pg_temp.chat(:'ben','chat_read',jsonb_build_object('aroundId',:room_id))#>>'{messages,-1,mentions,0,id}',:'ben','Erwähnung verknüpft das Konto');
select is(pg_temp.chat(:'ben','chat_people','{"query":"annachat"}')#>>'{people,0,id}',:'anna','Die Suche findet das öffentliche Kürzel');
select pg_temp.chat(:'ben','chat_send',jsonb_build_object('clientId',gen_random_uuid(),'body','Gerne 😊','replyId',:room_id)) ->> 'id' as reply_id \gset
select is(pg_temp.chat(:'anna','chat_read')#>>'{messages,-1,reply,body}','Danke @BenChat!','Antwort enthält das serverseitige Original');

select jsonb_build_object('peerId',:'ben')::text as to_ben \gset
select jsonb_build_object('peerId',:'anna')::text as to_anna \gset
select is(pg_temp.chat(:'anna','chat_read',:'to_ben')#>>'{direct,status}','new','Neues Gespräch enthält keinen fremden Verlauf');
select pg_temp.chat(:'anna','chat_send',:'to_ben'::jsonb||jsonb_build_object('clientId',gen_random_uuid(),'body','Private Frage')) ->> 'id' as private_id \gset
select is(pg_temp.chat(:'ben','chat_read',:'to_anna')#>>'{direct,status}','incoming','Erste Nachricht ist eine Anfrage');
select is(pg_temp.chat(:'ben','inbox')#>>'{items,0,messageId}',:'private_id','Die Anfrage führt zur privaten Nachricht');
select is(pg_temp.chat(:'ben','inbox')->>'unreadDirect','1','Erwähnungen zählen nicht als Privatnachrichten');
select is(pg_temp.chat(:'anna','inbox')->>'unreadDirect','0','Eigene Nachrichten zählen nicht');
select throws_ok(format('select pg_temp.chat(%L,''chat_send'',%L::jsonb || jsonb_build_object(''clientId'',gen_random_uuid(),''body'',''Zweite Nachricht''))',
  :'anna',:'to_ben'),'P0001','Du kannst diesem Konto momentan keine Nachricht senden.','Keine weiteren Nachrichten vor Annahme');
select is(pg_temp.chat(:'operator','chat_read',:'to_anna')->'messages','[]'::jsonb,'Betreiber sehen keine fremden Direktnachrichten');
select throws_ok(format('select pg_temp.chat(%L,''chat_report'',%L)',:'operator',
  jsonb_build_object('private',true,'messageId',:private_id,'reason','Spam','body','Überprüfung')),'P0001',
  'Diese Nachricht kann nicht gemeldet werden.','Auch über eine erfundene Meldung erhalten Betreiber keinen privaten Text');

select pg_temp.chat(:'ben','chat_contact',:'to_anna'::jsonb||'{"action":"accept"}');
select pg_temp.chat(:'ben','chat_send',:'to_anna'::jsonb||jsonb_build_object('clientId',gen_random_uuid(),'body','Privater Kontext'));
select is(pg_temp.chat(:'anna','chat_read',:'to_ben')#>>'{direct,unread}','true','Ungelesene Nachricht erkennbar');
select pg_temp.chat(:'ben','chat_send',:'to_anna'::jsonb||jsonb_build_object('clientId',gen_random_uuid(),'body','Weitere Nachricht'))->>'id' as second_id \gset
select is(pg_temp.chat(:'anna','inbox')#>>'{items,0,messageId}',:'second_id','Die Glocke unterscheidet zwei Nachrichten desselben Gesprächs');
select pg_temp.chat(:'anna','read_all');
select is(pg_temp.chat(:'anna','inbox')->>'unreadDirect','2','Zwei Nachrichten bleiben nach dem Quittieren der Glocke ungelesen');
select pg_temp.chat(:'anna','clear');
select is(pg_temp.chat(:'anna','inbox')->>'unreadDirect','2','Leeren der Glocke ändert keinen Chat-Lesestand');
select pg_temp.chat(:'anna','chat_contact',:'to_ben'::jsonb||'{"action":"read"}');
select is(pg_temp.chat(:'anna','inbox')->>'unreadDirect','0','Lesen des Gesprächs setzt den Zähler zurück');
select is(pg_temp.chat(:'anna','chat_read',:'to_ben')#>>'{direct,unread}','false','Eigener Lesestand gespeichert');
insert into public.community_direct_messages(chat_id,author_id,client_id,body)
  select chat_id,:'ben',gen_random_uuid(),'Nachricht '||n
  from public.community_direct_messages cross join generate_series(1,51) n where id=:second_id;
select is(pg_temp.chat(:'anna','inbox')->>'unreadDirect','51','Der Zähler ist nicht auf die letzten 50 Glockeneinträge begrenzt');
select is(pg_temp.chat(:'operator','inbox')->>'unreadDirect','0','Fremde Unterhaltungen erscheinen auch bei Admins nicht im Zähler');
select pg_temp.chat(:'ben','chat_contact',:'to_anna'::jsonb||'{"action":"block"}');
select is(pg_temp.chat(:'anna','inbox')->>'unreadDirect','0','Blockierte Gespräche tragen nicht zum Zähler bei');
select is(pg_temp.chat(:'anna','chat_read',:'to_ben')#>>'{direct,status}','unavailable','Blockierung verhindert weiteren Privatkontakt');
select throws_ok(format('select pg_temp.chat(%L,''chat_send'',%L::jsonb || jsonb_build_object(''clientId'',gen_random_uuid(),''body'',''Test''))',
  :'ben',:'to_anna'),'P0001','Du kannst diesem Konto momentan keine Nachricht senden.','Block wirkt in beide Richtungen');
select pg_temp.chat(:'anna','chat_send',:'payload'::jsonb||jsonb_build_object('clientId',gen_random_uuid()));
select is((select count(*) from public.community_notifications where recipient_id = :'ben' and kind='mention'),
  1::bigint,'Blockiert auch neue Benachrichtigungen zu Erwähnungen');

select pg_temp.chat(:'ben','chat_report',jsonb_build_object('private',true,'messageId',:private_id,'reason','Spam','body','Private Meldung')) ->> 'id' as private_case \gset
select pg_temp.chat(:'operator','chat_review',jsonb_build_object('id',:private_case))::text as review \gset
select is(:'review'::jsonb#>>'{report,message,body}','Private Frage','Moderation erhält die gemeldete Originalnachricht auch nach Blockierung');
select ok(strpos(:'review','Privater Kontext') = 0,'Restlicher Verlauf bleibt privat');
select throws_ok(format('select pg_temp.chat(%L,''chat_review'',%L)',:'operator',
  jsonb_build_object('id',:private_case,'history',true)),'P0001','Private Chatverläufe sind nicht einsehbar.',
  'Die Verlaufsfunktion ist für Privatmeldungen gesperrt');
select pg_temp.chat(:'operator','chat_decide',jsonb_build_object('id',:private_case,'action','dismiss','reason','Kein Verstoß'));
select pg_temp.chat(:'ben','chat_contact',:'to_anna'::jsonb||'{"action":"unblock"}');
select pg_temp.chat(:'ben','chat_report',jsonb_build_object('private',false,'messageId',:room_id,'reason','Spam','body','Raummeldung')) ->> 'id' as room_case \gset
select is(pg_temp.chat(:'operator','chat_report',jsonb_build_object('messageId',:room_id,'reason','Chatprüfung','body',''))->>'id',:'room_case',
  'Mehrere Meldungen desselben Beitrags landen im selben Fall');
select is(pg_temp.chat(:'operator','chat_reports','{"status":"new","query":"Anna"}')#>>'{reports,0,reportCount}','2','Gemeinsame Warteschlange bündelt die Meldungen');
select pg_temp.chat(:'operator','chat_review',jsonb_build_object('id',:room_case))->'messages' as context_messages \gset
select is((select m->>'body' from jsonb_array_elements(:'context_messages'::jsonb) m where (m->>'id')::bigint=:room_id),
  'Danke @BenChat!','Kontext zeigt den gemeldeten Raumbeitrag');
select ok(:'context_messages'::jsonb @> jsonb_build_array(jsonb_build_object('id',:first_id),jsonb_build_object('id',:reply_id)),
  'Die Nachrichten unmittelbar vor und nach dem Beitrag sind im Kontext sichtbar');
select pg_temp.chat(:'operator','chat_review',jsonb_build_object('id',:room_case,'history',true))::text as history \gset
select ok(strpos(:'history','Private Frage') = 0 and strpos(:'history','Gerne') = 0 and strpos(:'history','Hallo @BenChat') > 0,
  'Verlauf enthält nur Beiträge der gemeldeten Person im Raum');
select is((select count(*) from public.community_chat_actions where case_id = :room_case and kind='history'),1::bigint,'Prüfung des Verlaufs wird protokolliert');

select pg_temp.chat(:'operator','chat_decide',jsonb_build_object('id',:room_case,'action','mute','hours',168,'reason','Beleidigung','hide',true));
select is((pg_temp.chat(:'anna','chat_read')#>>'{restriction,endsAt}')::timestamptz,now()+interval '168 hours','Sperre endet genau nach 168 Stunden');
select is(pg_temp.chat(:'ben','chat_read',jsonb_build_object('afterId',:room_id))#>'{messages,0,reply}','null'::jsonb,'Ausgeblendete Beiträge verschwinden auch aus Zitaten');
select throws_ok(format('select pg_temp.chat(%L,''chat_send'',%L)',:'anna',:'payload'),'P0001','Du bist derzeit stummgeschaltet.',
  'Stummschaltung sperrt das Schreiben im Raum');
select throws_ok(format('select pg_temp.chat(%L,''chat_send'',%L)',:'anna',:'to_ben'),'P0001','Du bist derzeit stummgeschaltet.',
  'Stummschaltung kann nicht über Einzelchats umgangen werden');
select ok(public.community_paid(:'anna'),'Chatsperren ändern keine Aboberechtigungen');
select pg_temp.chat(:'operator','chat_decide',jsonb_build_object('id',:room_case,'action','revoke','reason','Korrigiert'));
select is(pg_temp.chat(:'anna','chat_read')->'restriction','null'::jsonb,'Aufhebung gibt Schreibzugriff sofort frei');
select pg_temp.chat(:'operator','chat_report',jsonb_build_object('messageId',:first_id,'reason','Chatprüfung','body','')) ->> 'id' as ban_case \gset
select pg_temp.chat(:'operator','chat_decide',jsonb_build_object('id',:ban_case,'action','ban','reason','Mehrfacher Regelverstoß'));
select is(pg_temp.chat(:'anna','chat_read',:'to_ben')->>'access','banned','Chatausschluss sperrt auch den privaten Verlauf');
select is(pg_temp.chat(:'anna','chat_read')->'messages','[]'::jsonb,'Chatausschluss entfernt den allgemeinen Verlauf');
select is(pg_temp.chat(:'operator','chat_reports')->>'count',:'initial_report_count','Entscheidungen entfernen beide Fälle aus der Warteschlange');

update public.community_chat_messages set created_at=now()-interval '31 days' where author_id=:'anna';
update public.community_direct_messages set created_at=now()-interval '91 days' where author_id=:'anna';
update public.community_chat_cases set decided_at=now()-interval '91 days' where author_id=:'anna';
select public.community_chat_cleanup();
select is((select count(*) from public.community_chat_messages where author_id=:'anna'),0::bigint,'Raumbeiträge werden fristgerecht entfernt');
select is((select count(*) from public.community_direct_messages where author_id=:'anna'),0::bigint,'Direktnachrichten werden fristgerecht entfernt');
select is((select count(*) from public.community_chat_cases where author_id=:'anna' and original_body is not null),0::bigint,'Auch bei Dauersperre verfallen die Belege');
select is(pg_temp.chat(:'anna','chat_read')->>'access','banned','Dauerhafte Sperre bleibt nach Beleglöschung wirksam');
select * from finish();
rollback;
