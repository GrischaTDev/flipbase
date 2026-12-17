\set ON_ERROR_STOP on
begin;
set local search_path = public,extensions;
select no_plan();
\set anna '68600000-0000-4000-8000-000000000001'
\set ben '68600000-0000-4000-8000-000000000002'
\set operator '68600000-0000-4000-8000-000000000003'
\set other '68600000-0000-4000-8000-000000000004'

insert into auth.users(id,aud,role,email) values
  (:'anna','authenticated','authenticated','anna-retention@example.test'),
  (:'ben','authenticated','authenticated','ben-retention@example.test'),
  (:'operator','authenticated','authenticated','operator-retention@example.test'),
  (:'other','authenticated','authenticated','other-retention@example.test');
insert into public.community_profiles(user_id,display_name,handle) values
  (:'anna','Anna','AnnaRetention'),(:'ben','Ben','BenRetention'),
  (:'operator','Team','TeamRetention'),(:'other','Lisa','LisaRetention');
insert into public.platform_operators(user_id) values(:'operator');

select ok(not has_function_privilege('authenticated','public.erase_community_content(uuid)','execute')
  and not has_function_privilege('authenticated','public.community_chat_cleanup()','execute')
  and not has_function_privilege('authenticated','public.community_notification_cleanup()','execute')
  and not has_function_privilege('anon','public.community_moderation_due()','execute')
  and not has_function_privilege('authenticated','public.community_moderation_checked(bigint,uuid,text)','execute'),
  'Löschung und interne Moderationsprüfung sind keine direkt aufrufbaren Clientfunktionen');

-- Uhrzeit der Einführung nur für diese Transaktion simulieren.
update public.privacy_schedule set introduced_at=now()-interval '7 days' where id=1;
insert into public.community_notifications(recipient_id,kind,target,entity,created_at,read_at) values
  (:'anna','decision','chat','report-1',now()-interval '35 days',now()-interval '31 days'),
  (:'anna','decision','chat','report-2',now()-interval '89 days',null),
  (:'anna','decision','chat','report-3',now()-interval '90 days',null),
  (:'anna','decision','chat','report-4',now()-interval '90 days',now()-interval '1 day');
insert into public.community_limits(user_id,scope,started_at,window_seconds) values
  (:'anna','chat_send',now()-interval '1 minute',60),
  (:'anna','chat_report',now()-interval '59 minutes',3600),
  (:'anna','old',now()-interval '40 days',3600);

insert into public.community_direct_chats(first_id,second_id,requester_id,status,first_read,second_read)
  values(:'anna',:'ben',:'anna','pending',123,456) returning id as request_id \gset
insert into public.community_direct_messages(author_id,chat_id,client_id,body) values
  (:'anna',:request_id,gen_random_uuid(),'Anfrage');
insert into public.community_notifications(recipient_id,kind,target,entity)
  values(:'ben','request','direct',:'anna');
update public.community_direct_chats set status='declined' where id=:request_id;
select ok(not exists(select from public.community_direct_messages where chat_id=:request_id)
  and not exists(select from public.community_notifications where recipient_id=:'ben' and entity=:'anna'),
  'Neue Ablehnung entfernt den Nachrichtentext und die zugehörige Anfrage in der Glocke');
select ok(exists(select from public.community_direct_chats where id=:request_id and status='declined' and first_read=0 and second_read=0),
  'Nach der Ablehnung bleibt der Kontaktschutz ohne Lesestand');

insert into public.community_direct_chats(first_id,second_id,requester_id,status,updated_at)
  values(:'anna',:'other',:'other','declined',now()-interval '20 days') returning id as old_id \gset
insert into public.community_direct_messages(author_id,chat_id,client_id,body,created_at) values
  (:'other',:old_id,gen_random_uuid(),'Bestandsanfrage',now()-interval '21 days');
insert into public.community_direct_chats(first_id,second_id,requester_id,status,updated_at,first_blocked,first_read,second_read)
  values(:'ben',:'other',:'other','active',now()-interval '91 days',true,1,2) returning id as block_id \gset

select public.community_chat_cleanup();
select public.community_notification_cleanup();
select is((select count(*) from public.community_notifications where recipient_id=:'anna'),2::bigint,
  'Die alte Höchstfrist gilt auch bei spätem Lesen, kürzere Fristen schützen den Bestand zunächst');
select ok(exists(select from public.community_limits where user_id=:'anna' and scope='old')
  and exists(select from public.community_limits where user_id=:'anna' and scope='chat_report')
  and not exists(select from public.community_limits where user_id=:'anna' and scope='chat_send'),
  'Zähler beachten Minuten-, Stunden- und Übergangsfrist');
select ok(exists(select from public.community_direct_messages where chat_id=:old_id),
  'Die Übergangsfrist schützt die frühere Ablehnung');

update public.privacy_schedule set introduced_at=now()-interval '32 days' where id=1;
select public.community_chat_cleanup();
select public.community_notification_cleanup();
select is((select array_agg(entity) from public.community_notifications where recipient_id=:'anna'),array['report-2'],
  'Nach dem Vorlauf bleiben ungelesene Hinweise höchstens 90, gelesene höchstens 30 Tage ab Lesen');
select ok(not exists(select from public.community_limits where user_id=:'anna' and scope='old')
  and not exists(select from public.community_direct_messages where chat_id=:old_id),
  'Nach dem Vorlauf verfallen alte Zähler und abgelehnte Anfragen');
select ok(exists(select from public.community_direct_chats where id=:block_id and first_blocked
  and requester_id is null and status='new' and first_read=0 and second_read=0),
  'Nur die Kontaktsperre überdauert das leere Gespräch');

-- Keine fallübergreifende Archivierung bei Beschwerden.
insert into public.community_chat_messages(author_id,client_id,body,created_at)
  values(:'anna',gen_random_uuid(),'Abgelaufener Raumtext',now()-interval '31 days') returning id as room_id \gset
insert into public.community_chat_cases(is_direct,message_id,author_id,original_body,sent_at,decision,decided_at)
  values(false,:room_id,:'anna','Gesicherter Auszug',now()-interval '125 days','warn',now()-interval '91 days')
  returning id as held_case \gset
insert into public.privacy_holds(kind,entity,reason,until_at,created_by)
  values('report',:'held_case','dispute',now()+interval '60 days',:'operator');
insert into public.community_chat_cases(is_direct,message_id,author_id,original_body,sent_at,decision,decided_at)
  values(false,-68601,:'anna','Private Begründung',now()-interval '400 days','ban',now()-interval '1 year')
  returning id as ban_case \gset
insert into public.community_chat_reports(case_id,reporter_id,reason,body) values
  (:ban_case,:'ben','Freitext','Beschreibung');
insert into public.community_chat_actions(case_id,operator_id,kind,reason) values
  (:ban_case,:'operator','ban','Potenziell identifizierender Freitext'),
  (:ban_case,:'operator','history','Prüfprotokoll');
insert into public.community_chat_cases(is_direct,message_id,author_id,original_body,sent_at,created_at)
  values(true,-68602,:'ben','Offener Fall',now()-interval '40 days',now()-interval '30 days')
  returning id as open_case \gset
insert into public.community_chat_reports(case_id,reporter_id,reason,body)
  values(:open_case,:'other','Belästigung','Noch nicht entschieden');
insert into public.community_chat_cases(is_direct,message_id,author_id,original_body,sent_at,decision,decided_at)
  values(true,-68603,:'ben','Abgelehnt',now()-interval '40 days','dismiss',now()-interval '31 days')
  returning id as dismissed \gset
select public.community_chat_cleanup();
select public.community_chat_cleanup();
select ok(not exists(select from public.community_chat_messages where id=:room_id)
  and exists(select from public.community_chat_cases where id=:held_case and original_body='Gesicherter Auszug'),
  'Die Beschwerde sichert nur den eigenen Beleg');
select ok(not exists(select from public.community_chat_cases where id=:dismissed),
  'Abgewiesene Meldungen enden nach 30 Tagen');
select ok(exists(select from public.community_chat_cases where id=:ban_case and original_body is null)
  and not exists(select from public.community_chat_reports where case_id=:ban_case)
  and not exists(select from public.community_chat_actions where case_id=:ban_case and kind='history')
  and public.community_chat_restriction(:'anna')->>'reason'='Verstoß gegen die Chatregeln',
  'Dauerhafte Sperre bewahrt weder ursprüngliche Texte noch freie Gründe auf');
select is((select count(*) from public.community_moderation_due() where case_id in (:ban_case,:open_case)),2::bigint,
  'Offene Fälle nach 30 Tagen und Sperren nach einem Jahr erneut prüfen');
select is((select count(*) from public.community_notifications where recipient_id=:'operator' and target='reports'
  and entity in (:'ban_case',:'open_case')),2::bigint,'Auch bei Wiederholung nur eine Erinnerung je Fälligkeit');
select throws_ok(format('select public.community_moderation_checked(%s,%L,''pending'')',:open_case,:'anna'),
  'P0001','Keine Berechtigung zur Prüfung.','Prüfung erfordert eine Betreiberrolle');
select throws_ok(format('select public.community_moderation_checked(%s,%L,''pending'')',:ban_case,:'operator'),
  'P0001','Für diesen Fall ist keine passende Prüfung fällig.','Eine aktive Sperre verlangt eine eigene Begründung');
select public.community_moderation_checked(:open_case,:'operator','pending');
select public.community_moderation_checked(:ban_case,:'operator','necessary');
select is((select count(*) from public.community_moderation_due() where case_id in (:ban_case,:open_case)),0::bigint,
  'Die begründete Überprüfung setzt die nächste Frist');
update public.community_chat_cases set checked_at=now()-interval '31 days' where id=:open_case;
select is((select review_kind from public.community_moderation_due() where case_id=:open_case),'open',
  'Nach weiteren 30 Tagen ist der ungeklärte Fall erneut fällig');

-- Frist des Forums unabhängig von der Erstellung und der letzten Antwort.
insert into public.feedback_posts(user_id,kind,title,body,created_at)
  values(:'anna','idea','Privater Name','Langer Text',now()-interval '400 days') returning id as post \gset
update public.feedback_posts set status='done' where id=:post;
select is((select retired_at from public.feedback_posts where id=:post),now(),'Frist beginnt erst beim Abschluss');
update public.feedback_posts set status='open' where id=:post;
select ok((select retired_at is null from public.feedback_posts where id=:post),'Wiedereröffnung hebt die Löschfrist auf');
insert into public.feedback_posts(user_id,kind,title,body,status)
  values(:'ben','idea','Abgeschlossen','Text','declined') returning id as retired \gset
insert into public.feedback_posts(user_id,kind,title,body,merged_into)
  values(:'other','idea','Doppelt','Text',:retired) returning id as duplicate \gset
insert into public.feedback_votes(user_id,post_id) values(:'anna',:retired);
update public.feedback_posts set retired_at=now()-interval '91 days' where id=:retired;
insert into public.feedback_posts(user_id,kind,title,body)
  values(:'other','bug','Prüfung','Bericht') returning id as restricted \gset
insert into public.privacy_holds(kind,entity,reason,until_at,created_by)
  values('post',:'restricted','restriction',now()+interval '60 days',:'operator');
select ok((select hidden from public.feedback_posts where id=:restricted),'Eingeschränkter Beitrag wird sofort ausgeblendet');
select throws_ok(format('update public.feedback_posts set hidden=false where id=%s',:restricted),
  'P0001','Dieser Beitrag ist bis zur Prüfung gesperrt.','Keine Freigabe während der Einschränkung');
update public.feedback_posts set retired_at=now()-interval '91 days' where id=:restricted;
select public.community_chat_cleanup();
select ok(not exists(select from public.feedback_posts where id=:retired)
  and not exists(select from public.feedback_votes where post_id=:retired)
  and exists(select from public.feedback_posts where id=:duplicate and hidden and merged_into is null and retired_at=now()),
  'Abgeschlossenes Ziel verfällt ohne eine neuere Dublette öffentlich zu machen');
select ok(exists(select from public.feedback_posts where id=:restricted),
  'Die Löschsperre schützt einen ausgeblendeten Beitrag');
update public.feedback_posts set retired_at=now()-interval '90 days' where id=:duplicate;
update public.privacy_holds set released_at=now() where kind='post' and entity=:'restricted';
select public.community_chat_cleanup();
select ok(not exists(select from public.feedback_posts where id in (:restricted,:duplicate)),
  'Abgelaufene Dubletten und ausgeblendete Beiträge nach Aufhebung entfernen');

insert into public.privacy_holds(kind,entity,reason,until_at,created_by)
  values('account',:'anna','dispute',now()+interval '60 days',:'operator');
select throws_ok(format('select public.erase_community_content(%L)',:'anna'),
  'P0001','Die Community-Löschung ist für dieses Konto gesperrt.','Keine Löschung bei kontoweitem Vorbehalt');
update public.privacy_holds set released_at=now() where kind='account' and entity=:'anna';

insert into public.support_tickets(user_id,title,category)
  values(:'anna','Eigenständig zu prüfen','Zahlung') returning id as ticket \gset
insert into public.community_chat_messages(author_id,client_id,body) values
  (:'anna',gen_random_uuid(),'Meine Nachricht') returning id as personal \gset
insert into public.community_chat_messages(author_id,client_id,body,reply_id) values
  (:'ben',gen_random_uuid(),'Antwort',:personal) returning id as response \gset
insert into public.community_chat_mentions(message_id,user_id) values(:response,:'anna');
insert into public.community_notifications(recipient_id,kind,target,entity) values
  (:'ben','mention','chat',:'personal'),(:'ben','direct','direct',:'anna');
insert into public.community_chat_reports(case_id,reporter_id,reason,body)
  values(:open_case,:'anna','Beleidigung','Entfernbarer Freitext');
insert into public.feedback_posts(user_id,kind,title,body) values
  (:'ben','bug','Fremder Beitrag','Inhalt') returning id as other_post \gset
insert into public.feedback_votes(user_id,post_id) values(:'anna',:other_post);
insert into public.feedback_reports(user_id,post_id,body) values(:'anna',:other_post,'Entfernen');
insert into public.feedback_events(post_id,actor_id,kind,value) values(:other_post,:'anna','status','review');
insert into public.feedback_events(post_id,actor_id,kind,body) values(:other_post,:'anna','note','Interne Notiz');
insert into public.feedback_views(post_id,user_id) values(:other_post,:'anna');
update public.feedback_posts set assigned_to=:'anna' where id=:other_post;

select public.erase_community_content(:'anna');
select ok(exists(select from auth.users where id=:'anna') and exists(select from public.support_tickets where id=:ticket),
  'Anmeldekonto und separater Support bleiben erhalten');
select ok(not exists(select from public.community_profiles where user_id=:'anna')
  and not exists(select from public.community_notifications where recipient_id=:'anna' or entity=:'anna')
  and not exists(select from public.community_limits where user_id=:'anna'),
  'Keine Profil-, Hinweis- oder Zählerreste');
select ok(not exists(select from public.community_chat_messages where author_id=:'anna')
  and not exists(select from public.community_direct_chats where first_id=:'anna' or second_id=:'anna')
  and not exists(select from public.community_chat_mentions where user_id=:'anna')
  and exists(select from public.community_chat_messages where id=:response and reply_id is null),
  'Eigene Nachrichten, Erwähnungen, Direktgespräche und Zitatverweise sind gelöscht');
select ok(not exists(select from public.feedback_posts where id=:post)
  and not exists(select from public.feedback_votes where user_id=:'anna')
  and not exists(select from public.feedback_reports where user_id=:'anna')
  and exists(select from public.feedback_posts where id=:other_post),
  'Freitexte, Stimmen und Meldungen des Kontos entfernen, fremde Beiträge erhalten');
select ok(not exists(select from public.feedback_events where actor_id=:'anna' or body='Interne Notiz')
  and exists(select from public.feedback_events where post_id=:other_post and kind='status' and actor_id is null)
  and not exists(select from public.feedback_views where user_id=:'anna')
  and exists(select from public.feedback_posts where id=:other_post and assigned_to is null),
  'Teamverlauf bleibt ohne Personenbezug, eigene Notizen, Lesestände und Zuständigkeit entfallen');
select ok(not exists(select from public.community_chat_reports where reporter_id=:'anna')
  and exists(select from public.community_chat_reports where case_id=:open_case and reporter_id=:'other')
  and exists(select from public.community_chat_cases where id=:held_case and original_body='Gesicherter Auszug'),
  'Fremde Meldung und separat gesicherter Beleg bleiben erhalten');
select is(public.community_chat_restriction(:'anna')->>'kind','ban','Die aktive Sperre bleibt wirksam');
select set_config('request.jwt.claim.sub',:'operator',true);
select is(public.community_request('chat_reports',jsonb_build_object('query','M-'||:ban_case))#>>'{reports,0,author,name}',
  'Ehemaliges Mitglied','Die Sperre bleibt auch nach Profilentfernung überprüfbar');
update public.privacy_holds set released_at=now() where kind='report' and entity=:'held_case';
select public.community_chat_cleanup();
select ok(not exists(select from public.community_chat_cases where id=:held_case),'Nach Aufhebung verfällt die überfällige Fallkopie');
select * from finish();
rollback;
