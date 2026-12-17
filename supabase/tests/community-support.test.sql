\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();
\set anna '68300000-0000-4000-8000-000000000001'
\set ben '68300000-0000-4000-8000-000000000002'
\set lina '68300000-0000-4000-8000-000000000003'
\set max '68300000-0000-4000-8000-000000000004'
\set shared '68300000-0000-4000-8000-000000000005'
\set webp 'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA'
-- JPEG eines 1×1-Pixel-Canvas aus WebKit. Der SOF0-Marker beginnt bei Byte 632.
\set jpeg '/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AJVAA//Z'

insert into auth.users(id,aud,role,email) values
  (:'anna','authenticated','authenticated','anna-ticket@example.test'),
  (:'ben','authenticated','authenticated','ben-ticket@example.test'),
  (:'lina','authenticated','authenticated','lina-ticket@example.test'),
  (:'max','authenticated','authenticated','max-ticket@example.test');
insert into public.workspaces(id,name) values (:'shared','Gemeinsamer Bereich');
insert into public.workspace_members(workspace_id,user_id,role) values
  (:'shared',:'anna','owner'),(:'shared',:'ben','admin');
insert into public.platform_operators(user_id) values(:'lina'),(:'max');

create function pg_temp.community(p_user uuid,p_command text,p_payload jsonb default '{}')
returns jsonb language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub',p_user::text,true);
  return public.community_request(p_command,p_payload);
end;
$$;

select is((select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relname in ('community_profiles','community_limits','community_notifications','community_cleanup_runs',
    'support_tickets','support_messages','support_images','feedback_posts','feedback_votes','feedback_reports',
    'feedback_events','feedback_views')
    and c.relrowsecurity and not has_table_privilege('authenticated',c.oid,'select, insert, update, delete')
    and not has_table_privilege('anon',c.oid,'select, insert, update, delete')),12::bigint,
    'Alle Konto-, Ticket- und Forumstabellen verwenden RLS und sperren direkten Clientzugriff');
select is((select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relkind='S' and c.relname in (
    'community_notifications_id_seq','community_limits_id_seq','community_chat_messages_id_seq',
    'community_chat_mentions_id_seq','community_direct_chats_id_seq','community_direct_messages_id_seq',
    'community_chat_cases_id_seq','community_chat_reports_id_seq','community_chat_actions_id_seq',
    'support_tickets_id_seq','support_messages_id_seq','feedback_posts_id_seq','feedback_votes_id_seq',
    'feedback_reports_id_seq','community_cleanup_runs_id_seq','feedback_events_id_seq','feedback_views_id_seq')
  and not has_sequence_privilege('authenticated',c.oid,'usage, select, update')
  and not has_sequence_privilege('anon',c.oid,'usage, select, update')),17::bigint,
  'Nummernfolgen lassen sich durch Clients weder lesen noch verändern');
select ok(not has_function_privilege('anon','public.community_request(text,jsonb)','execute'),'Kein anonymer Zugriff auf die API');
select ok(not has_function_privilege('authenticated','public.community_ticket_request(text,jsonb)','execute')
  and not has_function_privilege('authenticated','public.community_feedback_request(text,jsonb)','execute')
  and not has_function_privilege('authenticated','public.community_notify(uuid,text,text,text)','execute')
  and not has_function_privilege('authenticated','public.community_notify_message(uuid,text,text,text,bigint)','execute')
  and not has_function_privilege('anon','public.community_notify_message(uuid,text,text,text,bigint)','execute')
  and not has_function_privilege('authenticated','public.community_jpeg_dimensions(bytea)','execute')
  and not has_function_privilege('authenticated','public.community_cleanup()','execute'),
  'Interne Operationen sind nicht direkt abrufbar');

set local role authenticated;
select throws_ok($$ select public.community_request('overview') $$,'P0001','Bitte melde dich erneut an.',
  'Auch bei gültiger Datenbankrolle ist die Identität erforderlich');
select is(pg_temp.community(:'anna','overview')->>'paid','false','Support bleibt ohne Abo erreichbar');
select throws_ok('select * from public.support_messages','42501',null,'Kein direktes Lesen privater Nachrichten');
select throws_ok('select * from public.support_images','42501',null,'Kein direktes Lesen privater Bilder');
select throws_ok('select * from public.community_notifications','42501',null,'Kein direktes Lesen fremder Benachrichtigungen');
select throws_ok(format('select pg_temp.community(%L,''ticket_list'',''{"admin":true}'')',:'ben'),
  'P0001','Keine Supportberechtigung.','Arbeitsbereichsadmins erhalten keinen Teameingang');

-- Der Anhang ist vor dem Absenden weder öffentlich noch für andere Fälle verwendbar.
select throws_ok(format('select pg_temp.community(%L,''ticket_upload'',''{"base64":"YWJj"}'')',:'anna'),
  'P0001','Ungültiges Supportbild.','Beliebige Dateiinhalte werden verworfen');
select throws_ok(format('select pg_temp.community(%L,''ticket_upload'',%L)',:'anna',jsonb_build_object('base64',
  encode(set_byte(decode(:'webp','base64'),27,14),'base64'))),'P0001','Ungültige Bildabmessungen.','Breite des tatsächlichen Bildes begrenzt');
select throws_ok(format('select pg_temp.community(%L,''ticket_upload'',%L)',:'anna',jsonb_build_object('base64',
  encode(set_byte(decode(:'jpeg','base64'),639,14),'base64'))),'P0001','Ungültige Bildabmessungen.','Breite des JPEG-Bildes begrenzt');
select throws_ok(format('select pg_temp.community(%L,''ticket_upload'',%L)',:'anna',jsonb_build_object('base64',
  encode(decode('ffd8ff'||repeat('00',40)||'ffd9','hex'),'base64'))),'P0001','Ungültiges Supportbild.','JPEG-Kennung alleine genügt nicht');
select throws_ok(format('select pg_temp.community(%L,''ticket_upload'',%L)',:'anna',jsonb_build_object('base64',
  encode(set_byte(decode(:'jpeg','base64'),758,0),'base64'))),'P0001','Ungültiges Supportbild.','JPEG-Abschluss ist erforderlich');
select pg_temp.community(:'anna','ticket_upload',jsonb_build_object('base64',:'jpeg'))#>>'{}' as jpeg_id \gset
select ok(:'jpeg_id'::uuid is not null,'JPEG aus dem Canvas wird angenommen');
select pg_temp.community(:'anna','ticket_discard',jsonb_build_object('path',:'jpeg_id'));
select pg_temp.community(:'anna','ticket_upload',jsonb_build_object('base64',:'webp'))#>>'{}' as image_id \gset
select jsonb_build_object('path',:'image_id')::text as image \gset
select throws_ok(format('select pg_temp.community(%L,''ticket_download'',%L)',:'lina',:'image'),
  'P0001','Bild nicht verfügbar.','Team hat keinen Zugriff auf ungesendete Bilder');
select jsonb_build_object('title','Private Zahlungsfrage','category','Zahlung','body','Vertraulicher Testtext',
  'requestId',gen_random_uuid(),'path',:'image_id')::text as draft \gset
select throws_ok(format('select pg_temp.community(%L,''ticket_create'',%L)',:'ben',:'draft'),
  'P0001','Bild nicht verfügbar.','Fremdes Bild kann nicht an einen neuen Fall gebunden werden');
select pg_temp.community(:'ben','ticket_discard',:'image');
select pg_temp.community(:'anna','ticket_create',:'draft')#>>'{}' as ticket_id \gset
select is(pg_temp.community(:'anna','ticket_create',:'draft')#>>'{}',:'ticket_id','Erneuter Klick erstellt kein zweites Ticket');
select throws_ok(format('select pg_temp.community(%L,''ticket_create'',%L)',:'anna',
  :'draft'::jsonb||jsonb_build_object('requestId',gen_random_uuid())),'P0001','Bild nicht verfügbar.','Nur eine Bindung pro Bild');
select jsonb_build_object('id',:ticket_id)::text as ticket \gset
select jsonb_build_object('id',:ticket_id,'admin',true)::text as team \gset
select is(pg_temp.community(:'anna','ticket_list')#>>'{items,0,id}',:'ticket_id','Fallnummer erscheint in der eigenen Liste');
select is(pg_temp.community(:'ben','ticket_list')->'items','[]'::jsonb,'Teamkollege sieht keine Ticketüberschriften');
select throws_ok(format('select pg_temp.community(%L,''ticket_get'',%L)',:'ben',:'ticket'),
  'P0001','Ticket nicht verfügbar.','Die Fallnummer gewährt keinen Zugriff');
select throws_ok(format('select pg_temp.community(%L,''ticket_send'',%L)',:'ben',:'ticket'::jsonb||jsonb_build_object('body','Test','requestId',gen_random_uuid())),
  'P0001','Ticket nicht verfügbar.','Teamkollege kann nicht antworten');
select throws_ok(format('select pg_temp.community(%L,''ticket_download'',%L)',:'ben',:'image'),
  'P0001','Bild nicht verfügbar.','Teamkollege sieht auch zugewiesene Bilder nicht');
select pg_temp.community(:'anna','ticket_discard',:'image');
select is(pg_temp.community(:'anna','ticket_download',:'image')#>>'{}',:'webp','Verknüpftes Bild bleibt nach Verwerfen erhalten');
select is(pg_temp.community(:'lina','ticket_download',:'image')#>>'{}',:'webp','Support kann das gesendete Bild öffnen');
select is(pg_temp.community(:'lina','ticket_get',:'team')#>>'{messages,0,body}','Vertraulicher Testtext','Team erhält Eröffnungsnachricht');

-- Persönliche Glocke und gemeinsame Zuständigkeit sind unabhängig.
select pg_temp.community(:'lina','inbox')::text as inbox \gset
select is(:'inbox'::jsonb->>'unread','1','Erstellung löst genau eine Benachrichtigung je Teammitglied aus');
select is(:'inbox'::jsonb#>>'{items,0,entity}',:'ticket_id','Der Hinweis führt direkt zum Fall');
select is(:'inbox'::jsonb#>>'{items,0,messageId}',pg_temp.community(:'lina','ticket_get',:'team')#>>'{messages,0,id}',
  'Beim neuen Ticket führt der Hinweis zur ersten Nachricht');
select ok(strpos(:'inbox','Private Zahlungsfrage')=0 and strpos(:'inbox','Vertraulicher')=0 and strpos(:'inbox',:'image_id')=0,
  'Glocke enthält weder Titel, Nachricht noch Anhang');
select pg_temp.community(:'ben','read',jsonb_build_object('id',:'inbox'::jsonb#>>'{items,0,id}'));
select is(pg_temp.community(:'lina','inbox')->>'unread','1','Benachrichtigungen sind nur vom eigenen Konto quittierbar');
select pg_temp.community(:'lina','read',jsonb_build_object('target','team','entity',:'ticket_id'));
select is(pg_temp.community(:'lina','inbox')->>'unread','0','Eigenes Öffnen quittiert den Hinweis');
select is(pg_temp.community(:'max','inbox')->>'unread','1','Anderes Teammitglied behält seinen Lesestand');
select is(pg_temp.community(:'lina','ticket_get',:'team')#>>'{ticket,status}','new','Lesen ändert die Fallbearbeitung nicht');
select pg_temp.community(:'lina','ticket_state',:'team'::jsonb||'{"action":"take"}');
select throws_ok(format('select pg_temp.community(%L,''ticket_state'',%L)',:'max',:'team'::jsonb||'{"action":"take"}'),
  'P0001','Das Ticket hat sich geändert. Bitte öffne es erneut.','Dasselbe Ticket wird nur einmal übernommen');
select is(pg_temp.community(:'lina','ticket_list','{"admin":true,"filter":"mine"}')#>>'{items,0,mine}','true','Zuständigkeit ist sichtbar');
select pg_temp.community(:'lina','ticket_send',:'team'::jsonb||jsonb_build_object('body','Rückfrage','requestId',gen_random_uuid()));
select is(pg_temp.community(:'anna','ticket_get',:'ticket')#>>'{ticket,status}','waiting','Support fragt nach');
select is(pg_temp.community(:'anna','inbox')#>>'{items,0,target}','tickets','Antwort führt zum privaten Ticket');
select is(pg_temp.community(:'anna','inbox')#>>'{items,0,messageId}',pg_temp.community(:'anna','ticket_get',:'ticket')#>>'{messages,-1,id}',
  'Der private Hinweis verlinkt die konkrete Antwort des Supports');
select pg_temp.community(:'anna','ticket_send',:'ticket'::jsonb||jsonb_build_object('body','Meine Antwort','requestId',gen_random_uuid()));
select is(pg_temp.community(:'lina','ticket_get',:'team')#>>'{ticket,status}','open','Nutzerantwort setzt den Fall auf offen');
select is(pg_temp.community(:'lina','inbox')#>>'{items,0,messageId}',pg_temp.community(:'lina','ticket_get',:'team')#>>'{messages,-1,id}',
  'Die zuständige Person erhält den Link zur konkreten Rückmeldung');
select is(pg_temp.community(:'lina','inbox')->>'unread','1','Antwort geht an die zuständige Person');
select is(pg_temp.community(:'max','inbox')->>'unread','1','Unzuständige Person erhält kein zusätzliches Ereignis');
select pg_temp.community(:'anna','ticket_state',:'ticket'::jsonb||'{"action":"solve"}');
select is(pg_temp.community(:'lina','ticket_get',:'team')#>>'{ticket,status}','solved','Nutzer kann als gelöst markieren');
select pg_temp.community(:'lina','ticket_state',:'team'::jsonb||'{"action":"reopen"}');
select is(pg_temp.community(:'anna','ticket_get',:'ticket')#>>'{ticket,status}','open','Team kann denselben Fall wieder öffnen');
select pg_temp.community(:'lina','ticket_state',:'team'::jsonb||'{"action":"solve"}');
select pg_temp.community(:'anna','ticket_state',:'ticket'::jsonb||'{"action":"reopen"}');
select is(jsonb_array_length(pg_temp.community(:'anna','ticket_get',:'ticket')->'messages'),3,'Wiederöffnen erhält den Verlauf');
select pg_temp.community(:'anna','ticket_state',:'ticket'::jsonb||'{"action":"solve"}');

-- Beiträge sind innerhalb von Flipbase sichtbar, Meldungen und Stimmenlisten bleiben intern.
select throws_ok(format('select pg_temp.community(%L,''feedback_create'',''{}'')',:'anna'),
  'P0001','Bitte wähle zuerst deinen Community-Namen.','Vor der Veröffentlichung ist ein Community-Name erforderlich');
select throws_ok(format('select pg_temp.community(%L,''profile'',''{"name":"Anna","handle":"Admin"}'')',:'anna'),
  'P0001','Bitte wähle einen anderen Namen oder ein anderes Kürzel.','Reservierte Teamkürzel sind gesperrt');
select pg_temp.community(:'anna','profile','{"name":"Anna","handle":"SupportTestA"}');
select throws_ok(format('select pg_temp.community(%L,''profile'',''{"name":"Ben","handle":"supporttesta"}'')',:'ben'),
  'P0001','Dieses Kürzel ist schon vergeben.','Kürzel sind über Groß- und Kleinschreibung hinweg eindeutig');
select pg_temp.community(:'ben','profile','{"name":"Ben","handle":"SupportTestB"}');
select pg_temp.community(:'anna','feedback_create','{"title":"Meine Filter","body":"Suche speichern","kind":"idea"}')#>>'{}' as main_id \gset
select pg_temp.community(:'ben','feedback_create','{"title":"Auch Filter","body":"Wunsch nach Suchvorlagen","kind":"idea"}')#>>'{}' as duplicate_id \gset
select pg_temp.community(:'ben','feedback_create','{"title":"Fehler","body":"Etikett fehlt","kind":"bug"}')#>>'{}' as bug_id \gset
select jsonb_build_object('id',:main_id)::text as main \gset
select jsonb_build_object('id',:duplicate_id)::text as duplicate \gset
select jsonb_build_object('id',:main_id,'admin',true)::text as team_main \gset
select jsonb_build_object('id',:duplicate_id,'admin',true,'into',:main_id)::text as merge \gset
select is(pg_temp.community(:'ben','feedback_get',:'main')->>'author','Anna','Der öffentliche Name ersetzt die E-Mail-Adresse');
select is(pg_temp.community(:'ben','feedback_list','{"query":"Vertraulicher"}')->'items','[]'::jsonb,
  'Die öffentliche Suche durchsucht keine privaten Tickets');
select throws_ok(format('select pg_temp.community(%L,''feedback_list'',''{"admin":true}'')',:'ben'),
  'P0001','Keine Berechtigung.','Teamadmin kann die Plattformrolle nicht über Nutzdaten setzen');
select throws_ok(format('select pg_temp.community(%L,''feedback_update'',%L)',:'anna',:'main'),
  'P0001','Unzulässige Beitragsaktion.','Auch eigene Beiträge erhalten keine eigene Teamantwort');
select pg_temp.community(:'anna','feedback_vote',:'main'::jsonb||'{"voted":true}');
select is(pg_temp.community(:'anna','feedback_vote',:'main'::jsonb||'{"voted":true}')->>'votes','1','Wiederholung zählt nur eine Stimme');
select is(pg_temp.community(:'ben','feedback_get',:'main')->>'voted','false','Stimmenstatus gehört zum jeweiligen Konto');
select is(pg_temp.community(:'anna','feedback_vote',:'main'::jsonb||'{"voted":false}')->>'votes','0','Stimmen können zurückgenommen werden');
select pg_temp.community(:'anna','feedback_vote',:'main'::jsonb||'{"voted":true}');
select pg_temp.community(:'anna','feedback_vote',:'duplicate'::jsonb||'{"voted":true}');
select pg_temp.community(:'ben','feedback_vote',:'duplicate'::jsonb||'{"voted":true}');
select throws_ok(format('select pg_temp.community(%L,''feedback_merge'',%L)',:'lina',:'merge'::jsonb||jsonb_build_object('into',:bug_id)),
  'P0001','Wähle einen anderen sichtbaren Beitrag derselben Art.','Ideen und Bugs können nicht zusammengeführt werden');
select pg_temp.community(:'lina','feedback_merge',:'merge');
select is(pg_temp.community(:'ben','feedback_get',:'duplicate')->>'id',:'main_id','Alter Link zeigt den Hauptbeitrag');
select is(pg_temp.community(:'anna','feedback_get',:'main')->>'votes','2','Zusammenführung zählt jedes Konto genau einmal');
select is(pg_temp.community(:'ben','feedback_get',:'main')->>'voted','true','Stimme am Nebenbeitrag wird übernommen');
select is(pg_temp.community(:'ben','overview')#>>'{popular,0,id}',:'main_id','Beliebte Ideen berücksichtigen zusammengeführte Stimmen');
select throws_ok(format('select pg_temp.community(%L,''feedback_vote'',%L)',:'anna',:'duplicate'::jsonb||'{"voted":true}'),
  'P0001','Dieser Beitrag wurde zusammengeführt. Öffne ihn erneut.','Alte Links erlauben keine zweite Abstimmung');
select pg_temp.community(:'ben','feedback_report',:'main'::jsonb||'{"body":"Nur für die Moderation"}');
select is(pg_temp.community(:'anna','feedback_get',:'main')->'reports','[]'::jsonb,'Beitragsautor sieht keine vertraulichen Meldungen');
select is(pg_temp.community(:'lina','feedback_list','{"admin":true,"kind":"reported"}')#>>'{items,0,reports,0}',
  'Nur für die Moderation','Meldung erscheint in der Teamauswahl');
select pg_temp.community(:'ben','read_all');
select pg_temp.community(:'anna','clear');
select is(pg_temp.community(:'anna','inbox')->'items','[]'::jsonb,'Ausblenden betrifft nur eigene Meldungen');
select pg_temp.community(:'lina','feedback_update',:'team_main'::jsonb||'{"status":"planned","answer":"In Vorbereitung","hidden":false}');
select is(pg_temp.community(:'anna','inbox')->>'unread','1','Autor mit eigener Stimme wird einmal benachrichtigt');
select is(pg_temp.community(:'ben','inbox')->>'unread','1','Übernommene Stimme erhält ebenfalls den neuen Status');
select is(pg_temp.community(:'ben','feedback_get',:'main')->>'answer','In Vorbereitung','Teamantwort sichtbar');
select is(pg_temp.community(:'lina','feedback_get',:'team_main')->'reports','[]'::jsonb,'Geprüfte Meldung verlässt die Warteschlange');
select pg_temp.community(:'lina','feedback_update',:'team_main'::jsonb||'{"status":"planned","answer":"In Vorbereitung","hidden":true}');
select throws_ok(format('select pg_temp.community(%L,''feedback_get'',%L)',:'anna',:'duplicate'),
  'P0001','Beitrag nicht verfügbar.','Der alte Link gibt auch nach dem Zusammenführen keine versteckten Inhalte frei');
select is(pg_temp.community(:'ben','feedback_list','{"kind":"idea","query":"Meine Filter"}')->'items','[]'::jsonb,'Ausgeblendete Beiträge verschwinden aus der Suche');
select is(pg_temp.community(:'lina','feedback_list','{"admin":true,"kind":"hidden"}')#>>'{items,0,id}',:'main_id','Ausgeblendete Beiträge bleiben bearbeitbar');

-- Arbeitsplatz: Lesestand je Teammitglied, Zuständigkeit, Verlauf und interne Notizen.
select jsonb_build_object('id',:bug_id,'admin',true)::text as team_bug \gset
select jsonb_build_object('id',:bug_id)::text as bug \gset
select ok(pg_temp.community(:'lina','feedback_list','{"admin":true,"view":"unseen"}')->'items'
  @> jsonb_build_array(jsonb_build_object('id',:bug_id)),'Ungeöffneter Bug ist neu für das Teammitglied');
select pg_temp.community(:'lina','feedback_get',:'team_bug'::jsonb||'{"view":true}');
select is((pg_temp.community(:'lina','feedback_counts','{"admin":true}')->>'unseen')::int,0,'Geöffneter Bug gilt als gesehen');
select ok(pg_temp.community(:'max','feedback_list','{"admin":true,"view":"unseen"}')->'items'
  @> jsonb_build_array(jsonb_build_object('id',:bug_id)),'Der Lesestand gilt nur für das eigene Konto');
select throws_ok(format('select pg_temp.community(%L,''feedback_counts'',''{}'')',:'ben'),
  'P0001','Keine Berechtigung.','Zähler des Arbeitsplatzes sind nur für das Team');
select pg_temp.community(:'lina','feedback_seen',:'team_bug'::jsonb||'{"seen":false}');
select is((pg_temp.community(:'lina','feedback_counts','{"admin":true}')->>'unseen')::int,1,'Beitrag lässt sich wieder als ungelesen markieren');
select pg_temp.community(:'lina','feedback_assign',:'team_bug'::jsonb||'{"assigned":true}');
select is(pg_temp.community(:'lina','feedback_get',:'team_bug')#>>'{assignee,me}','true','Teammitglied übernimmt den Beitrag');
select is(pg_temp.community(:'max','feedback_get',:'team_bug')#>>'{assignee,me}','false','Andere sehen die fremde Zuständigkeit');
select is((pg_temp.community(:'lina','feedback_counts','{"admin":true}')->>'mine')::int,1,'Übernommene Beiträge stehen unter „Mir zugewiesen“');
select pg_temp.community(:'lina','feedback_note',:'team_bug'::jsonb||'{"body":"Nur bei Cloud-Konten"}');
select throws_ok(format('select pg_temp.community(%L,''feedback_set'',%L)',:'lina',:'team_bug'::jsonb||'{"status":"declined"}'),
  'P0001','Für eine Ablehnung braucht es eine öffentliche Antwort.','Eine Ablehnung braucht eine Begründung');
select pg_temp.community(:'lina','feedback_set',:'team_bug'::jsonb||'{"status":"working"}');
select is(pg_temp.community(:'lina','feedback_get',:'team_bug')->>'answer',null,'Gezielte Statusänderung lässt die Antwort unberührt');
select is(pg_temp.community(:'ben','feedback_get',:'bug')#>>'{history,0,status}','working','Statusverlauf ist für alle sichtbar');
select ok(pg_temp.community(:'ben','feedback_get',:'bug')::text not like '%Cloud-Konten%'
  and pg_temp.community(:'ben','feedback_get',:'bug')->'activity' is null,'Interne Notizen und Teamverlauf bleiben im Team');
select ok(pg_temp.community(:'max','feedback_get',:'team_bug')->'activity'
  @> '[{"kind":"note","body":"Nur bei Cloud-Konten","mine":false}]','Das Team sieht interne Notizen im Verlauf');
select throws_ok(format('select pg_temp.community(%L,''feedback_note'',%L)',:'ben',:'bug'::jsonb||'{"body":"Hallo"}'),
  'P0001','Unzulässige Beitragsaktion.','Nutzer schreiben keine internen Notizen');
select is(pg_temp.community(:'ben','feedback_list','{"kind":"mine"}')#>>'{items,0,id}',:'bug_id','Nutzer filtern ihre eigenen Beiträge');
select is(pg_temp.community(:'ben','feedback_list','{"kind":"mine"}')#>>'{items,0,updated}','true','Statusänderung markiert den eigenen Beitrag als aktualisiert');
select is(pg_temp.community(:'ben','feedback_list','{"status":"open"}')->'items','[]'::jsonb,'Statusfilter blendet andere Status aus');

reset role;
delete from public.platform_operators where user_id=:'lina';
set local role authenticated;
select throws_ok(format('select pg_temp.community(%L,''ticket_get'',%L)',:'lina',:'team'),
  'P0001','Keine Supportberechtigung.','Nach Rollenentzug ist die Ticketansicht gesperrt');
select throws_ok(format('select pg_temp.community(%L,''ticket_download'',%L)',:'lina',:'image'),
  'P0001','Bild nicht verfügbar.','Nach Rollenentzug sind auch frühere Bildziele gesperrt');
select is(pg_temp.community(:'lina','inbox')->'items','[]'::jsonb,'Nach Rollenentzug verschwinden alte Teammeldungen aus der Glocke');

select pg_temp.community(:'ben','ticket_upload',jsonb_build_object('base64',:'webp'))#>>'{}' as abandoned \gset
reset role;
update public.support_images set created_at=now()-interval '25 hours' where id in (:'abandoned',:'image_id');
select pg_temp.community(:'max','inbox');
select is((select count(*) from public.support_images where id=:'abandoned'),1::bigint,'Die Glocke führt keine Löschungen aus');
select public.run_privacy_cleanup();
select is((select count(*) from public.community_cleanup_runs where run_day=(now() at time zone 'UTC')::date),1::bigint,
  'Der unabhängige Dienst protokolliert den Lauf');
select is((select count(*) from public.support_images where id=:'abandoned'),0::bigint,'Abgebrochene Anhänge werden aufgeräumt');
select is((select count(*) from public.support_images where id=:'image_id'),1::bigint,'Verknüpfte neue Bilder bleiben erhalten');
update public.support_tickets set updated_at=now()-interval '31 days' where id=:ticket_id;
select public.community_cleanup();
select is((select count(*) from public.support_images where id=:'image_id'),1::bigint,'Die Prüfung schützt abgelaufene Bilder bis zur Entscheidung');
insert into public.privacy_ticket_reviews(ticket_id,reviewed_by) values(:ticket_id,:'max');
select public.community_cleanup();
select is((select count(*) from public.support_images where id=:'image_id'),0::bigint,'Geschlossene Fallbilder verfallen vor dem Text');
select is((select count(*) from public.support_messages where ticket_id=:ticket_id),3::bigint,'Text bleibt nach Bildlöschung verfügbar');
update public.support_tickets set updated_at=now()-interval '181 days' where id=:ticket_id;
select public.community_cleanup();
select is((select count(*) from public.support_messages where ticket_id=:ticket_id),0::bigint,'Der Text verfällt mit dem endgültig gelöschten Fall');
select * from finish();
rollback;
