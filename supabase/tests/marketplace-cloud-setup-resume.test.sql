\set ON_ERROR_STOP on
begin;
set local search_path=public,extensions;
select no_plan();

insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
 ('37200000-0000-4000-8000-000000000001','authenticated','authenticated','resume-owner@example.test','{}','{}'),
 ('37200000-0000-4000-8000-000000000002','authenticated','authenticated','resume-other@example.test','{}','{}');
insert into public.platform_operators(user_id) values('37200000-0000-4000-8000-000000000001');
insert into public.workspaces(id,name) values
 ('37200000-0000-4000-8000-000000000011','Resume A'),
 ('37200000-0000-4000-8000-000000000012','Resume B');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('37200000-0000-4000-8000-000000000011','37200000-0000-4000-8000-000000000001','owner'),
 ('37200000-0000-4000-8000-000000000012','37200000-0000-4000-8000-000000000002','owner');
insert into public.marketplace_cloud_pool_members(user_id,capacity) values('37200000-0000-4000-8000-000000000001',3);
insert into public.marketplace_connections(id,workspace_id,display_name) values
 ('37200000-0000-4000-8000-000000000021','37200000-0000-4000-8000-000000000011','Completed A'),
 ('37200000-0000-4000-8000-000000000022','37200000-0000-4000-8000-000000000011','Completed B'),
 ('37200000-0000-4000-8000-000000000023','37200000-0000-4000-8000-000000000011','Completed C'),
 ('37200000-0000-4000-8000-000000000024','37200000-0000-4000-8000-000000000011','Interrupted fourth account'),
 ('37200000-0000-4000-8000-000000000025','37200000-0000-4000-8000-000000000011','Legacy');
insert into public.marketplace_cloud_ips(network_id,exit_ip_fingerprint,order_reference,country_code,expires_at,enabled,verified_at,slot_owner_id) values
 ('resume-shared',repeat('1',64),'resume-shared-order','DE',now()+interval '30 days',true,now(),'37200000-0000-4000-8000-000000000001'),
 ('resume-retained',repeat('2',64),'resume-retained-order','DE',now()+interval '30 days',true,now(),'37200000-0000-4000-8000-000000000001'),
 ('resume-replacement',repeat('3',64),'resume-replacement-order','DE',now()+interval '60 days',true,now(),null);
insert into public.marketplace_cloud_setups(workspace_id,connection_id,requested_by,request_id,is_new_connection,cloud_ip_id,state)
 select '37200000-0000-4000-8000-000000000011',c.id,'37200000-0000-4000-8000-000000000001',
   c.id,false,ip.id,'completed'
 from public.marketplace_connections c cross join public.marketplace_cloud_ips ip
 where c.id in ('37200000-0000-4000-8000-000000000021','37200000-0000-4000-8000-000000000022','37200000-0000-4000-8000-000000000023')
   and ip.network_id='resume-shared';
insert into public.marketplace_sync_schedules(workspace_id,connection_id,enabled,activated_by,next_due_at)
 values('37200000-0000-4000-8000-000000000011','37200000-0000-4000-8000-000000000024',true,
 '37200000-0000-4000-8000-000000000001',now());
insert into public.marketplace_cloud_setups(public_id,workspace_id,connection_id,requested_by,request_id,is_new_connection,cloud_ip_id,state,created_at,updated_at,expires_at)
 select '37200000-0000-4000-8000-000000000040','37200000-0000-4000-8000-000000000011',
   '37200000-0000-4000-8000-000000000024','37200000-0000-4000-8000-000000000001',
   '37200000-0000-4000-8000-000000000041',true,ip.id,'cancelled',now()-interval '5 minutes',now()-interval '2 minutes',now()+interval '25 minutes'
 from public.marketplace_cloud_ips ip where ip.network_id='resume-retained';
update public.marketplace_connections set external_account_id='123' where id='37200000-0000-4000-8000-000000000024';
insert into public.marketplace_local_extension_grants(workspace_id,connection_id,approved_by,token_hash,external_account_id,expires_at,grant_generation)
 values('37200000-0000-4000-8000-000000000011','37200000-0000-4000-8000-000000000024',
 '37200000-0000-4000-8000-000000000001',repeat('a',64),'123',now()+interval '1 day',7);

create function pg_temp.resume_setup(p_request uuid default '37200000-0000-4000-8000-000000000042',p_connection uuid default '37200000-0000-4000-8000-000000000024')
returns jsonb language sql as $$
 select public.marketplace_cloud_setup_resume('37200000-0000-4000-8000-000000000011',p_connection,p_request);
$$;

create temporary table resume_reply(value jsonb);
grant all on resume_reply to authenticated;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"37200000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select lives_ok($$insert into resume_reply select public.marketplace_cloud_setup_resume(
 '37200000-0000-4000-8000-000000000011','37200000-0000-4000-8000-000000000024','37200000-0000-4000-8000-000000000042')$$,
 'Das abgebrochene vierte Konto kann dieselbe eigene Cloud erneut reservieren');
select is((select value->>'status' from resume_reply),'ready','Der neue Versuch erhält eine verwendbare Einrichtung');
select is((select value->'setup'->>'connectionId' from resume_reply),'37200000-0000-4000-8000-000000000024','Die vorhandene Verbindung bleibt erhalten');
reset role;
select is((select count(*) from public.marketplace_cloud_setups where connection_id='37200000-0000-4000-8000-000000000024'),2::bigint,'Neue Reservation und ursprünglicher Abbruch bleiben getrennt');
select is((select ip.network_id from public.marketplace_cloud_setups s join public.marketplace_cloud_ips ip on ip.id=s.cloud_ip_id
 where s.request_id='37200000-0000-4000-8000-000000000042'),'resume-retained','Die neue Reservation nutzt ausschließlich die historische IP');
select is((select state from public.marketplace_cloud_setups where public_id='37200000-0000-4000-8000-000000000040'),'cancelled','Der historische Abbruch wird nicht umgeschrieben');
select is((select count(*) from public.marketplace_connections where workspace_id='37200000-0000-4000-8000-000000000011'),5::bigint,'Resume erstellt kein zusätzliches Konto');
select is((select count(*) from public.marketplace_cloud_ip_purchases),0::bigint,'Resume löst keinen IP-Kauf aus');
select is((select count(*) from public.marketplace_cloud_setups s join public.marketplace_cloud_ips ip on ip.id=s.cloud_ip_id where ip.network_id='resume-replacement'),0::bigint,'Freier Ersatzbestand bleibt unberührt');
select is((select expected_grant_generation from public.marketplace_cloud_setups where request_id='37200000-0000-4000-8000-000000000042'),7::bigint,'Die neue Reservation bindet die aktuelle lokale Freigabe');
select is((select expected_external_account_id from public.marketplace_cloud_setups where request_id='37200000-0000-4000-8000-000000000042'),'123','Die erwartete Kontoidentität bleibt gebunden');
select ok((select not enabled and next_due_at is null and authorization_version=2 from public.marketplace_sync_schedules where connection_id='37200000-0000-4000-8000-000000000024'),'Ein alter Cloudzeitplan wird vor der neuen Reservation gesperrt');
select ok((select grant_generation=7 and revoked_at is null from public.marketplace_local_extension_grants where connection_id='37200000-0000-4000-8000-000000000024'),'Resume widerruft oder rotiert keine lokale Freigabe');
select ok(not has_function_privilege('anon','public.marketplace_cloud_setup_resume(uuid,uuid,uuid)','execute'),'Anonyme Aufrufer erhalten keinen Resume-Zugang');
select ok(not has_table_privilege('authenticated','public.marketplace_cloud_ips','select'),'Die App erhält weiterhin keinen Zugriff auf den IP-Bestand');

set local role authenticated;
select is(pg_temp.resume_setup(),(select value from resume_reply),'Eine verlorene Antwort wird mit derselben Reservation wiederholt');
select is(pg_temp.resume_setup('37200000-0000-4000-8000-000000000043'),(select value from resume_reply),'Ein paralleler neuer Versuch verwendet die bereits offene Reservation');
select throws_ok($$select pg_temp.resume_setup('37200000-0000-4000-8000-000000000021')$$,'23505',null,'Eine Vorgangskennung eines anderen Kontos kann nicht umgebunden werden');
select is(pg_temp.resume_setup('37200000-0000-4000-8000-000000000041')->>'status','unavailable','Eine bereits abgebrochene Vorgangskennung wird nicht wiederbelebt');
select is(pg_temp.resume_setup('37200000-0000-4000-8000-000000000043','37200000-0000-4000-8000-000000000021')->>'status','normal','Ein fertiges gesundes Konto verwendet die normale Wiederanmeldung');
select is(pg_temp.resume_setup('37200000-0000-4000-8000-000000000043','37200000-0000-4000-8000-000000000025')->>'status','normal','Ein bestehendes Cloudkonto ohne Setup-Verlauf bleibt normal verwendbar');
select throws_ok($$select pg_temp.resume_setup(null)$$,'22023',null,'Jeder Resume-Versuch benötigt eine Vorgangskennung');
reset role;

-- Eine laufende SMS-Anmeldung wird zurückgegeben; ihre Fristen werden nicht verlängert.
savepoint open_login;
update public.marketplace_cloud_setups set state='login',provider_profile_id='chromium_37200000-0000-4000-8000-000000000050' where request_id='37200000-0000-4000-8000-000000000042';
insert into public.marketplace_browser_sessions(public_id,workspace_id,connection_id,started_by,provider_profile_id,expires_at,cloud_setup_id)
 select '37200000-0000-4000-8000-000000000050',workspace_id,connection_id,requested_by,
 'chromium_37200000-0000-4000-8000-000000000050',now()+interval '5 minutes',public_id
 from public.marketplace_cloud_setups where request_id='37200000-0000-4000-8000-000000000042';
set local role authenticated;
select is(pg_temp.resume_setup()->'setup'->>'sessionId','37200000-0000-4000-8000-000000000050','Die laufende SMS-Sitzung wird wiederverwendet');
reset role;
select is((select expires_at from public.marketplace_cloud_setups where request_id='37200000-0000-4000-8000-000000000042'),now()+interval '30 minutes','Resume verlängert die bestehende Einrichtung nicht');
update public.marketplace_browser_sessions set state='stopping' where public_id='37200000-0000-4000-8000-000000000050';
set local role authenticated;
select is(pg_temp.resume_setup()->>'status','pending','Ein noch unbestätigter Browserstopp wird abgewartet');
reset role;
update public.marketplace_browser_sessions set state='active',expires_at=now()-interval '1 second' where public_id='37200000-0000-4000-8000-000000000050';
set local role authenticated;
select is(pg_temp.resume_setup()->>'status','pending','Eine abgelaufene Browsersitzung wird nicht erneut ausgegeben');
reset role;
rollback to open_login;
update public.marketplace_cloud_setups set state='finalizing' where request_id='37200000-0000-4000-8000-000000000042';
set local role authenticated;
select is(pg_temp.resume_setup()->>'status','pending','Ein bereits laufender Abschluss wird nicht umgangen');
reset role;
update public.marketplace_cloud_setups set state='cleanup_pending' where request_id='37200000-0000-4000-8000-000000000042';
set local role authenticated;
select is(pg_temp.resume_setup()->>'status','pending','Die Einrichtung wartet auf abgeschlossene Profilbereinigung');
reset role;
update public.marketplace_cloud_setups set state='reserved',expires_at=now()-interval '1 second' where request_id='37200000-0000-4000-8000-000000000042';
set local role authenticated;
select is(pg_temp.resume_setup()->>'status','pending','Ein abgelaufenes offenes Setup bleibt bis zur Bereinigung gesperrt');
reset role;
rollback to open_login;
update public.marketplace_cloud_setups set move_target_id=(select id from public.marketplace_cloud_ips where network_id='resume-replacement') where request_id='37200000-0000-4000-8000-000000000042';
set local role authenticated;
select is(pg_temp.resume_setup()->>'status','pending','Eine laufende IP-Verlagerung wird nicht unterbrochen');
reset role;
rollback to open_login;
update public.marketplace_local_extension_grants set grant_generation=8 where connection_id='37200000-0000-4000-8000-000000000024';
set local role authenticated;
select is(pg_temp.resume_setup()->>'status','unavailable','Eine geänderte lokale Freigabe kann kein altes Setup fortsetzen');
reset role;
rollback to open_login;

-- Fertige Konten behalten Teamrechte; fremde unterbrochene Einrichtungen bleiben geschützt.
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"37200000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select throws_ok($$select pg_temp.resume_setup()$$,'42501',null,'Ein fremder Arbeitsplatz ist nicht zugänglich');
reset role;
insert into public.platform_operators(user_id) values('37200000-0000-4000-8000-000000000002');
insert into public.workspace_members(workspace_id,user_id,role)
 values('37200000-0000-4000-8000-000000000011','37200000-0000-4000-8000-000000000002','admin');
set local role authenticated;
select is(pg_temp.resume_setup('37200000-0000-4000-8000-000000000043','37200000-0000-4000-8000-000000000021')->>'status','normal','Ein berechtigter Teamverwalter darf ein fertiges Konto normal anmelden');
select is(pg_temp.resume_setup()->>'status','unavailable','Ein Teamverwalter übernimmt keine fremde offene Einrichtung');
select set_config('request.jwt.claims','{"sub":"37200000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":true}',true);
select throws_ok($$select pg_temp.resume_setup()$$,'42501',null,'Eine anonyme Sitzung darf keine Einrichtung fortsetzen');
select set_config('request.jwt.claims','{"sub":"37200000-0000-4000-8000-000000000001","role":"authenticated"}',true);
reset role;
update public.marketplace_connections set status='paused' where id='37200000-0000-4000-8000-000000000024';
set local role authenticated;
select throws_ok($$select pg_temp.resume_setup()$$,'42501',null,'Pausierte Konten bleiben gesperrt');
reset role;
update public.marketplace_connections set status='blocked' where id='37200000-0000-4000-8000-000000000024';
set local role authenticated;
select throws_ok($$select pg_temp.resume_setup()$$,'42501',null,'Blockierte Konten bleiben gesperrt');
reset role;
savepoint account_ban;
update public.marketplace_connections set status='needs_login',account_banned=true,account_banned_at=now() where id='37200000-0000-4000-8000-000000000024';
set local role authenticated;
select throws_ok($$select pg_temp.resume_setup()$$,'42501',null,'Von Vinted gesperrte Konten bleiben gesperrt');
reset role;
rollback to account_ban;
update public.marketplace_connections set status='needs_login' where id='37200000-0000-4000-8000-000000000024';

-- Nach einem weiteren Abbruch darf nur ein ausdrücklich neuer Versuch reservieren.
update public.marketplace_cloud_setups set state='cancelled' where request_id='37200000-0000-4000-8000-000000000042';
savepoint cancelled_login;
set local role authenticated;
select is(pg_temp.resume_setup()->>'status','unavailable','Auch eine später abgebrochene Resume-Kennung bleibt verbraucht');
reset role;
update public.marketplace_cloud_ips set enabled=false where network_id='resume-retained';
set local role authenticated;
select is(pg_temp.resume_setup('37200000-0000-4000-8000-000000000043')->>'status','unavailable','Eine deaktivierte historische IP wird nicht ersetzt');
reset role;
update public.marketplace_cloud_ips set enabled=true,expires_at=now()-interval '1 second' where network_id='resume-retained';
set local role authenticated;
select is(pg_temp.resume_setup('37200000-0000-4000-8000-000000000043')->>'status','unavailable','Eine abgelaufene historische IP wird nicht ersetzt');
reset role;
update public.marketplace_cloud_ips set expires_at=now()+interval '30 days',verified_at=null where network_id='resume-retained';
set local role authenticated;
select is(pg_temp.resume_setup('37200000-0000-4000-8000-000000000043')->>'status','unavailable','Eine ungeprüfte historische IP wird nicht verwendet');
reset role;
update public.marketplace_cloud_ips set verified_at=now(),country_code='FR' where network_id='resume-retained';
set local role authenticated;
select is(pg_temp.resume_setup('37200000-0000-4000-8000-000000000043')->>'status','unavailable','Eine nichtdeutsche historische IP wird nicht verwendet');
reset role;
update public.marketplace_cloud_ips set country_code='DE',is_dedicated_isp=false where network_id='resume-retained';
set local role authenticated;
select is(pg_temp.resume_setup('37200000-0000-4000-8000-000000000043')->>'status','unavailable','Die ursprüngliche ISP-Anforderung bleibt erhalten');
reset role;
update public.marketplace_cloud_ips set is_dedicated_isp=true,retired_after_ban_at=now() where network_id='resume-retained';
set local role authenticated;
select is(pg_temp.resume_setup('37200000-0000-4000-8000-000000000043')->>'status','unavailable','Eine stillgelegte historische IP wird nicht wieder aktiviert');
reset role;
update public.marketplace_cloud_ips set retired_after_ban_at=null,slot_owner_id='37200000-0000-4000-8000-000000000002' where network_id='resume-retained';
set local role authenticated;
select is(pg_temp.resume_setup('37200000-0000-4000-8000-000000000043')->>'status','unavailable','Eine fremde IP wird trotz eigener Historie nicht übernommen');
reset role;
update public.marketplace_cloud_ips set slot_owner_id=null where network_id='resume-retained';
set local role authenticated;
select is(pg_temp.resume_setup('37200000-0000-4000-8000-000000000043')->>'status','unavailable','Resume beansprucht keinen inzwischen freien fremden Bestand');
reset role;
rollback to cancelled_login;
select is((select count(*) from public.marketplace_cloud_setups where connection_id='37200000-0000-4000-8000-000000000024'),2::bigint,'Abgewiesene Versuche erzeugen keine Reservation');

insert into public.marketplace_cloud_ip_allowances(workspace_id,ip_limit) values('37200000-0000-4000-8000-000000000011',3);
set local role authenticated;
select is(pg_temp.resume_setup('37200000-0000-4000-8000-000000000043')->>'status','unavailable','Eine erschöpfte bestehende Kontogrenze bleibt verbindlich');
reset role;
rollback to cancelled_login;
update public.marketplace_cloud_setups set state='completed' where request_id='37200000-0000-4000-8000-000000000042';
insert into public.marketplace_operations(workspace_id,connection_id,requested_by)
 values('37200000-0000-4000-8000-000000000011','37200000-0000-4000-8000-000000000024','37200000-0000-4000-8000-000000000001');
update public.marketplace_cloud_setups set state='cancelled' where request_id='37200000-0000-4000-8000-000000000042';
set local role authenticated;
select throws_ok($$select pg_temp.resume_setup('37200000-0000-4000-8000-000000000043')$$,'55P03',null,'Ein bestehender Cloudauftrag sperrt die Profilumstellung');
reset role;
rollback to cancelled_login;
insert into public.marketplace_account_actions(workspace_id,connection_id,requested_by,request_id,request_hash,kind,payload,is_write)
 values('37200000-0000-4000-8000-000000000011','37200000-0000-4000-8000-000000000024','37200000-0000-4000-8000-000000000001',
 '37200000-0000-4000-8000-000000000060',repeat('b',64),'profile_details_read','{}',false);
set local role authenticated;
select throws_ok($$select pg_temp.resume_setup('37200000-0000-4000-8000-000000000043')$$,'55P03',null,'Ein direkter Cloudauftrag sperrt die Profilumstellung ebenfalls');
reset role;
rollback to cancelled_login;
insert into public.marketplace_cloud_ip_purchases(workspace_id,requested_by,request_id,connection_id,attempt_id,price_cents)
 values('37200000-0000-4000-8000-000000000011','37200000-0000-4000-8000-000000000001','37200000-0000-4000-8000-000000000061',
 '37200000-0000-4000-8000-000000000025','37200000-0000-4000-8000-000000000062',100);
set local role authenticated;
select is(pg_temp.resume_setup('37200000-0000-4000-8000-000000000043')->>'status','pending','Ein bereits laufender Kauf behält den reservierten Platz');
reset role;
rollback to cancelled_login;

-- Ist dieselbe IP voll, darf auch vorhandener freier Ersatzbestand nicht verwendet werden.
insert into public.marketplace_connections(id,workspace_id,display_name) values
 ('37200000-0000-4000-8000-000000000026','37200000-0000-4000-8000-000000000011','Other A'),
 ('37200000-0000-4000-8000-000000000027','37200000-0000-4000-8000-000000000011','Other B');
insert into public.marketplace_cloud_setups(workspace_id,connection_id,requested_by,request_id,is_new_connection,cloud_ip_id,state)
 select c.workspace_id,c.id,'37200000-0000-4000-8000-000000000001',c.id,false,ip.id,'completed'
 from public.marketplace_connections c cross join public.marketplace_cloud_ips ip
 where c.id in ('37200000-0000-4000-8000-000000000025','37200000-0000-4000-8000-000000000026','37200000-0000-4000-8000-000000000027')
 and ip.network_id='resume-retained';
set local role authenticated;
select is(pg_temp.resume_setup('37200000-0000-4000-8000-000000000043')->>'status','unavailable','Eine volle historische IP wird nicht überbucht oder ersetzt');
reset role;
rollback to cancelled_login;

-- Auch ein bezahltes Konto durchläuft die vorhandenen Tarif- und Slot-Prüfungen.
delete from public.platform_operators where user_id='37200000-0000-4000-8000-000000000001';
insert into public.cloud_beta_subscriptions(account_id,subscription_status,paid_from,paid_until,plan_key,seats,addon_seats)
 values('37200000-0000-4000-8000-000000000001','active',now()-interval '1 day',now()+interval '29 days','pro',3,0);
update public.marketplace_cloud_setups set cloud_subscription_id=(select id from public.cloud_beta_subscriptions where account_id='37200000-0000-4000-8000-000000000001'),subscription_slot_type='included'
 where connection_id in ('37200000-0000-4000-8000-000000000021','37200000-0000-4000-8000-000000000022','37200000-0000-4000-8000-000000000023');
set local role authenticated;
select is(pg_temp.resume_setup('37200000-0000-4000-8000-000000000043')->>'status','unavailable','Drei belegte Pro-Plätze erlauben keinen vierten Resume-Platz');
reset role;
update public.cloud_beta_subscriptions set scheduled_plan_key='standard' where account_id='37200000-0000-4000-8000-000000000001';
set local role authenticated;
select throws_ok($$select pg_temp.resume_setup('37200000-0000-4000-8000-000000000043')$$,'P5101',null,'Ein vorgemerkter kleinerer Tarif behält seine bestehende Sperre');
reset role;
update public.cloud_beta_subscriptions set scheduled_plan_key=null,plan_key='ultra',seats=6,paid_until=now()-interval '1 second'
 where account_id='37200000-0000-4000-8000-000000000001';
set local role authenticated;
select throws_ok($$select pg_temp.resume_setup('37200000-0000-4000-8000-000000000043')$$,'42501',null,'Ohne aktive Bezahlung wird keine Cloud reaktiviert');
reset role;
update public.cloud_beta_subscriptions set paid_until=now()+interval '29 days' where account_id='37200000-0000-4000-8000-000000000001';
set local role authenticated;
select is(pg_temp.resume_setup('37200000-0000-4000-8000-000000000043')->>'status','ready','Ein freier bezahlter Ultra-Platz kann dieselbe eigene IP wieder reservieren');
reset role;
select ok((select s.cloud_subscription_id=b.id and s.subscription_slot_type='included'
 from public.marketplace_cloud_setups s join public.cloud_beta_subscriptions b on b.account_id=s.requested_by
 where s.request_id='37200000-0000-4000-8000-000000000043'),'Der vorhandene Insert-Trigger ordnet die neue Reservation dem bezahlten Paketplatz zu');
rollback to cancelled_login;

set local role authenticated;
select is(pg_temp.resume_setup('37200000-0000-4000-8000-000000000043')->>'status','ready','Ein ausdrücklich neuer Versuch kann die wieder freie eigene IP reservieren');
reset role;
select is((select count(*) from public.marketplace_cloud_setups where connection_id='37200000-0000-4000-8000-000000000024' and state='cancelled'),2::bigint,'Beide historischen Abbrüche bleiben unverändert erhalten');
select is((select count(*) from public.marketplace_cloud_setups where connection_id='37200000-0000-4000-8000-000000000024' and state<>'cancelled'),1::bigint,'Genau eine neue Einrichtung ist offen');

select * from finish();
rollback;
