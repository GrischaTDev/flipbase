\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();
create function pg_temp.person(n int) returns uuid language sql immutable as $$
  select ('67900000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.team(n int, act text, payload jsonb default '{}') returns jsonb language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub',pg_temp.person(n)::text,true);
  return public.community_request(act,payload);
end;
$$;
create function pg_temp.member(n int, role_code text) returns jsonb language sql as $$
  select jsonb_build_object('userId',pg_temp.person(n),'roleId',id) from platform_roles where code=role_code
$$;
insert into auth.users(id,aud,role,email,email_confirmed_at)
select pg_temp.person(i),'authenticated','authenticated','team'||i||'@example.test',now() from generate_series(1,6) i;
insert into platform_operators(user_id) values(pg_temp.person(1));
select throws_ok($$select pg_temp.team(1,'team_invite',pg_temp.member(2,'admin'))$$,'P0001','Das Hauptkonto ist noch nicht eingerichtet.','Keine Zuweisung ohne Hauptkonto');
insert into platform_owners(user_id) values(pg_temp.person(1));
select ok(not has_table_privilege('authenticated','public.platform_memberships','select,insert,update,delete')
 and not has_function_privilege('authenticated','public.platform_team_request(text,jsonb)','execute'),'Kein direkter Clientzugriff');
select throws_ok($$delete from auth.users where id=pg_temp.person(1)$$,'23503',null,'Keine Kontolöschung');
select throws_ok($$delete from platform_operators where user_id=pg_temp.person(1)$$,'23503',null,'Keine Herabstufung');
select throws_ok($$update auth.users set banned_until=now()+interval '1 day' where id=pg_temp.person(1)$$,'P0001','Das Hauptkonto ist geschützt.','Keine Sperre');
select is(pg_temp.team(1,'team_search','{"query":"team2@example.test"}')#>>'{0,userId}',pg_temp.person(2)::text,'Registriertes Konto gefunden');
select throws_ok($$select pg_temp.team(5,'team_search')$$,'P0001','Keine Berechtigung zur Teamverwaltung.','Keine Nutzerliste ohne Administration');
update public.profiles set full_name='Zora Winter' where id=pg_temp.person(2);
select is(pg_temp.team(1,'team_search','{"query":"WI"}')#>>'{0,name}','Zora Winter','Kurzer Teil des Nachnamens reicht ohne Community-Profil');
select is(pg_temp.team(1,'team_search','{"query":"M2@EX"}')#>>'{0,userId}',pg_temp.person(2)::text,'Teil der E-Mail ohne Beachtung der Großschreibung');
select is(pg_temp.team(1,'team_search','{"query":"team1@example.test"}'),'[]'::jsonb,'Betreiber sind nicht einladbar');
select pg_temp.team(1,'team_search','{"limit":2}') as candidates \gset
select is(jsonb_array_length(:'candidates'::jsonb),2,'Die erste Seite erscheint auch ohne Suche');
select is(pg_temp.team(1,'team_search','{"query":"@example.test","limit":2}')#>>'{0,total}','5','Gesamtzahl vor der Seitenauswahl');
select is(pg_temp.team(1,'team_search','{"limit":1,"offset":1}')#>>'{0,userId}',:'candidates'::jsonb#>>'{1,userId}','Stabile Reihenfolge beim Blättern');
update auth.users set banned_until=now()+interval '1 day' where id=pg_temp.person(5);
update auth.users set email_confirmed_at=null where id=pg_temp.person(6);
select is(pg_temp.team(1,'team_search','{"query":"team5@"}'),'[]'::jsonb,'Gesperrte Konten fehlen');
select is(pg_temp.team(1,'team_search','{"query":"team6@"}'),'[]'::jsonb,'Unbestätigte Konten fehlen');
update auth.users set banned_until=null,email_confirmed_at=now() where id in (pg_temp.person(5),pg_temp.person(6));
select pg_temp.team(1,'team_invite',pg_temp.member(2,'admin'));
select is(pg_temp.team(1,'team_search','{"query":"team2@"}'),'[]'::jsonb,'Offene Einladung kann nicht nochmals ausgewählt werden');
select is(pg_temp.team(2,'inbox')#>>'{items,0,target}','team_invite','Einladung in der Glocke');
select is(pg_temp.team(2,'overview')->>'staff','false','Einladung allein gibt keine Rechte');
select throws_ok($$select pg_temp.team(3,'team_accept',jsonb_build_object('id',(select id from platform_memberships where user_id=pg_temp.person(2))))$$,'P0001','Diese Einladung ist nicht mehr gültig.','Kontobindung');
select pg_temp.team(2,'team_accept',pg_temp.team(2,'team_invitation'));
select is(pg_temp.team(2,'team_directory')->>'ownerId',pg_temp.person(1)::text,'Admin kann Team einsehen');
select throws_ok($$select pg_temp.team(2,'team_remove',pg_temp.member(1,'admin'))$$,'P0001','Dieses Konto ist geschützt.','Admin kann Hauptkonto nicht entfernen');
select throws_ok($$select pg_temp.team(2,'team_invite',pg_temp.member(3,'admin'))$$,'P0001','Nur das Hauptkonto darf Adminrechte ändern.','Keine Weitergabe von Adminrechten');
select pg_temp.team(2,'team_invite',pg_temp.member(3,'moderation'));
select pg_temp.team(3,'team_accept',pg_temp.team(3,'team_invitation'));
select is(pg_temp.team(2,'team_search','{"query":"team3@"}'),'[]'::jsonb,'Mitglieder fehlen auch für weitere Admins');
select throws_ok($$select pg_temp.team(3,'team_search')$$,'P0001','Keine Berechtigung zur Teamverwaltung.','Auch die Moderation sieht keine Kontenliste');
select is(pg_temp.team(3,'profile','{"name":"Marie","handle":"marie_679"}')->>'badge','moderation','Server liefert Abzeichen');
select is(pg_temp.team(3,'overview')->>'paid','true','Moderation kann ohne Abo chatten');
select throws_ok($$select pg_temp.team(3,'team_directory')$$,'P0001','Keine Berechtigung zur Teamverwaltung.','Kein Zugriff auf die Teamliste');
select throws_ok($$select pg_temp.team(3,'ticket_list','{"admin":true}')$$,'P0001','Keine Supportberechtigung.','Keine Tickets für Moderation');
select pg_temp.team(1,'team_invite',pg_temp.member(4,'support'));
select pg_temp.team(4,'team_accept',pg_temp.team(4,'team_invitation'));
insert into community_chat_cases(is_direct,message_id,author_id,original_body,sent_at)
values(true,10,pg_temp.person(5),'Privat',now()),(false,11,pg_temp.person(5),'Öffentlich',now());
select is(pg_temp.team(3,'overview')->>'reports','1','Nur öffentliche Fälle zählen');
select is(jsonb_array_length(pg_temp.team(3,'chat_reports')->'reports'),1,'Nur öffentliche Meldungen für Moderation');
select throws_ok($$select pg_temp.team(3,'chat_review',jsonb_build_object('id',(select id from community_chat_cases where is_direct and message_id=10)))$$,'P0001','Du hast keinen Zugriff auf die Moderation.','Privater Kontext gesperrt');
select is(pg_temp.team(4,'overview')->>'reports','2','Support sieht beide Meldungen');
select pg_temp.team(5,'ticket_create',jsonb_build_object('title','Private Zahlungsfrage','category','Zahlung','body','Wo ist die Rechnung?','requestId',gen_random_uuid()))#>>'{}' as ticket \gset
select is(pg_temp.team(4,'ticket_list','{"admin":true}')#>>'{items,0,id}',:'ticket','Support sieht Ticket');
select is(pg_temp.team(4,'inbox')#>>'{items,0,target}','team','Ticketbenachrichtigung für Support');
select is(pg_temp.team(3,'inbox')->>'unread','0','Keine Ticketbenachrichtigung für Moderation');
update support_tickets set assigned_id=pg_temp.person(4) where id=:'ticket';
select pg_temp.team(2,'team_change',pg_temp.member(4,'moderation')||jsonb_build_object('previousId',(select id from platform_roles where code='support')));
select is((select assigned_id from support_tickets where id=:'ticket'),null::uuid,'Ticket wieder frei');
select is(pg_temp.team(4,'inbox')->>'unread','0','Alte Hinweise entzogen');
select throws_ok($$select pg_temp.team(4,'ticket_list','{"admin":true}')$$,'P0001','Keine Supportberechtigung.','Rollenwechsel greift sofort');
select throws_ok($$select pg_temp.team(1,'team_save_role','{"name":"Eigene Rolle","permissions":["admin"]}')$$,'P0001','Ungültige Berechtigungen.','Keine Adminrechte über eigene Rollen');
select pg_temp.team(1,'team_save_role','{"name":"Redaktion","permissions":["feedback"]}');
select pg_temp.team(1,'team_invite',jsonb_build_object('userId',pg_temp.person(6),'roleId',(select id from platform_roles where name='Redaktion')));
select pg_temp.team(1,'team_save_role',jsonb_build_object('id',(select id from platform_roles where name='Redaktion'),'name','Redaktion','permissions',array['tickets']));
select is(pg_temp.team(6,'team_invitation'),null::jsonb,'Änderung widerruft offene Einladungen');
select pg_temp.team(2,'team_invite',pg_temp.member(6,'support'));
select pg_temp.team(1,'team_remove',pg_temp.member(2,'admin')||jsonb_build_object('previousId',(select id from platform_roles where code='admin')));
select is(pg_temp.team(6,'team_invitation'),null::jsonb,'Entzug widerruft ausstehende Einladungen');
select is(pg_temp.team(2,'overview')->>'staff','false','Admin entfernt');
select pg_temp.team(1,'team_invite',pg_temp.member(6,'support'));
update platform_memberships set expires_at=now() where user_id=pg_temp.person(6);
select is(pg_temp.team(6,'team_invitation'),null::jsonb,'Abgelaufene Einladung sofort ungültig');
update platform_team_events set created_at=now()-interval '180 days' where subject_id=pg_temp.person(6);
select public.community_cleanup();
select ok(not exists(select from platform_team_events where subject_id=pg_temp.person(6)) and exists(select from platform_team_events),'Nur alte Ereignisse gelöscht');
select ok(not exists(select from platform_memberships where user_id=pg_temp.person(6)),'Einladung gelöscht');
select * from finish();
rollback;
