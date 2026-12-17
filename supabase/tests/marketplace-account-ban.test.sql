\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();

select has_column('public', 'marketplace_connections', 'account_banned', 'Verbindung führt Sperrstatus');
select has_column('public', 'marketplace_connections', 'account_banned_at', 'Verbindung führt Sperrzeitpunkt');
select has_column('public', 'marketplace_connections', 'account_ban_until', 'Verbindung führt optionales Sperrende');
select has_column('public', 'marketplace_cloud_ips', 'retired_after_ban_at', 'Cloud-IP merkt sich eine Kontosperre gegen Wiederverwendung');

insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
 ('60500000-0000-4000-8000-000000000001','authenticated','authenticated','ban-owner@example.test','{}','{}');
insert into public.platform_operators(user_id) values ('60500000-0000-4000-8000-000000000001');
insert into public.workspaces(id,name) values
 ('60500000-0000-4000-8000-000000000011','Sperrtest');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('60500000-0000-4000-8000-000000000011','60500000-0000-4000-8000-000000000001','owner');
insert into public.marketplace_connections(id,workspace_id,display_name,marketplace,execution_mode,status,external_account_id) values
 ('60500000-0000-4000-8000-000000000021','60500000-0000-4000-8000-000000000011','Wiehen Store','vinted','cloud','connected','93053425'),
 ('60500000-0000-4000-8000-000000000022','60500000-0000-4000-8000-000000000011','Zweitkonto','vinted','local','connected','93053426');
insert into public.marketplace_cloud_ips(network_id,exit_ip_fingerprint,order_reference,country_code,expires_at,enabled,verified_at) values
 ('iproyal-ban-guard',repeat('7',64),'order-ban-guard','DE',now()+interval '30 days',true,now());
insert into public.marketplace_cloud_setups(public_id,workspace_id,connection_id,requested_by,request_id,is_new_connection,cloud_ip_id,state,provider_profile_id,verified_external_account_id,verified_username)
  select '60500000-0000-4000-8000-000000000061','60500000-0000-4000-8000-000000000011','60500000-0000-4000-8000-000000000021','60500000-0000-4000-8000-000000000001','60500000-0000-4000-8000-000000000062',false,id,'completed','chromium_60500000-0000-4000-8000-000000000051','93053425','wiehenvintage'
  from public.marketplace_cloud_ips where network_id='iproyal-ban-guard';
insert into public.marketplace_browser_profiles(workspace_id,connection_id,provider_profile_id) values
 ('60500000-0000-4000-8000-000000000011','60500000-0000-4000-8000-000000000021','chromium_60500000-0000-4000-8000-000000000051');
insert into public.marketplace_account_entries(id,workspace_id,connection_id,kind,external_id,body,sort_at,observed_at) values
 ('60500000-0000-4000-8000-000000000031','60500000-0000-4000-8000-000000000011','60500000-0000-4000-8000-000000000021','publication','11095005880','{"title":"Schal"}'::jsonb,now(),now()),
 ('60500000-0000-4000-8000-000000000032','60500000-0000-4000-8000-000000000011','60500000-0000-4000-8000-000000000021','conversation','501929571660','{"title":"Käufer"}'::jsonb,now(),now());

-- Sperre setzen über den Worker-Helfer.
set local role service_role;
select lives_ok(
  $$select public.marketplace_account_ban_apply('60500000-0000-4000-8000-000000000021','{"banned":true,"banDate":null}'::jsonb,now())$$,
  'Worker markiert gesperrtes Konto'
);
select is((select account_banned from public.marketplace_connections where id='60500000-0000-4000-8000-000000000021'), true, 'account_banned ist aktiv');
select ok((select account_banned_at is not null from public.marketplace_connections where id='60500000-0000-4000-8000-000000000021'), 'account_banned_at ist gesetzt');
select is((select status from public.marketplace_connections where id='60500000-0000-4000-8000-000000000021'), 'connected', 'Verbindung bleibt für Chat und Geldbeutel aktiv');
select ok((select retired_after_ban_at is null and enabled from public.marketplace_cloud_ips where network_id='iproyal-ban-guard'), 'Kontosperre mustert die Cloud-IP nicht aus');
select ok(public.marketplace_cloud_network_valid('60500000-0000-4000-8000-000000000011','60500000-0000-4000-8000-000000000021'), 'Laufendes Cloud-Setup bleibt für Chat-, Geldbeutel- und Statusabruf gültig');

-- Geldbeutel bleibt speicherbar trotz Sperre.
select lives_ok(
  $$select public.marketplace_save_vinted_wallet_balance('60500000-0000-4000-8000-000000000011','60500000-0000-4000-8000-000000000021','93053425',now(),1500,3200,'EUR',true)$$,
  'Geldbeutel bleibt bei gesperrtem Konto abrufbar'
);

-- UI-Liste meldet Sperrstatus und entfernt Schreibaktionen aus allowedActions.
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"60500000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select is(
  (select public.marketplace_list_connections('60500000-0000-4000-8000-000000000011')->'connections'->0->>'accountBanned'),
  'true',
  'Verbindungsliste meldet accountBanned'
);
select ok(
  not ((select public.marketplace_list_connections('60500000-0000-4000-8000-000000000011')->'connections'->0->'allowedActions') ? 'listings.publish'),
  'Veröffentlichung fehlt in allowedActions bei Sperre'
);
select ok(
  (select public.marketplace_list_connections('60500000-0000-4000-8000-000000000011')->'connections'->0->'allowedActions') ? 'conversations.read',
  'Chat-Leserecht bleibt bei Sperre erhalten'
);

-- Direkte Schreibaktion wird abgelehnt, Gesprächsabruf bleibt erlaubt.
select throws_ok(
  $$select public.marketplace_account_action_enqueue('60500000-0000-4000-8000-000000000011','60500000-0000-4000-8000-000000000021','60500000-0000-4000-8000-000000000091','price_save','{"entryId":"60500000-0000-4000-8000-000000000031","expectedPriceCents":3899,"priceCents":3500}'::jsonb)$$,
  '42501',
  'Dieses Vinted-Konto ist bei Vinted gesperrt.',
  'Preisänderung wird bei Kontosperre abgelehnt'
);
select lives_ok(
  $$select public.marketplace_account_action_enqueue('60500000-0000-4000-8000-000000000011','60500000-0000-4000-8000-000000000021','60500000-0000-4000-8000-000000000092','conversations_read','{"conversationId":"60500000-0000-4000-8000-000000000032"}'::jsonb)$$,
  'Gesprächsabruf bleibt bei Kontosperre erlaubt'
);

-- Gesperrte Cloud-Konten behalten ihren Cloud-Platz: kein Wechsel auf Lokal.
select throws_ok(
  $$select public.marketplace_approve_local_extension('60500000-0000-4000-8000-000000000011','60500000-0000-4000-8000-000000000021',repeat('a',64),'93053425')$$,
  '42501',
  'Gesperrte Cloud-Konten behalten ihren Cloud-Platz',
  'Gesperrtes Cloud-Konto kann nicht auf Lokal wechseln'
);

-- Befristete Sperre aus action_restriction: Sperrende gesetzt, Rohsignal in der Codeliste.
reset role;
set local role service_role;
select lives_ok(
  $$select public.marketplace_account_ban_apply('60500000-0000-4000-8000-000000000021','{"banned":true,"banDate":"2026-12-22T00:00:00.000Z","signal":{"source":"profile","is_account_banned":false,"account_status":0,"action_restriction.action":6,"action_restriction.expiration_date":"2026-12-22"}}'::jsonb,now())$$,
  'Worker übernimmt eine befristete Sperre mit Rohsignal'
);
select lives_ok(
  $$select public.marketplace_account_ban_apply('60500000-0000-4000-8000-000000000021','{"banned":true,"banDate":"2026-12-22T00:00:00.000Z","signal":{"source":"profile","is_account_banned":false,"account_status":0,"action_restriction.action":6,"action_restriction.expiration_date":"2026-12-22"}}'::jsonb,now())$$,
  'Wiederholte Beobachtung bleibt gültig'
);
select is((select account_ban_until from public.marketplace_connections where id='60500000-0000-4000-8000-000000000021'), '2026-12-22T00:00:00Z'::timestamptz, 'Befristete Sperre speichert ihr Ende');
select is((select seen_count from public.marketplace_vinted_account_signals where connection_id='60500000-0000-4000-8000-000000000021' and source='profile'), 2, 'Codeliste zählt dieselbe Beobachtung hoch statt sie doppelt zu speichern');
select is((select signal->>'action_restriction.action' from public.marketplace_vinted_account_signals where connection_id='60500000-0000-4000-8000-000000000021' and source='profile'), '6', 'Codeliste speichert die Einschränkungsart');
select ok((select retired_after_ban_at is null and enabled from public.marketplace_cloud_ips where network_id='iproyal-ban-guard'), 'Befristete Sperre mustert die Cloud-IP nicht aus');
select throws_ok(
  $$select public.marketplace_account_ban_apply('60500000-0000-4000-8000-000000000021','{"banned":true,"banDate":null,"signal":{"source":"profile","nested":{"x":1}}}'::jsonb,now())$$,
  '22023',
  null,
  'Verschachtelte Rohsignale werden abgelehnt'
);
reset role;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"60500000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select is((select count(*)::int from public.marketplace_vinted_account_signals), 1, 'Betreiber lesen die Codeliste');
select throws_ok(
  $$insert into public.marketplace_vinted_account_signals(workspace_id,connection_id,source,signal,signature) values ('60500000-0000-4000-8000-000000000011','60500000-0000-4000-8000-000000000021','profile','{}'::jsonb,repeat('a',32))$$,
  '42501',
  null,
  'Nutzer schreiben nicht in die Codeliste'
);

-- Entsperrung hebt Sperrmarkierung automatisch wieder auf.
reset role;
set local role service_role;
select lives_ok(
  $$select public.marketplace_account_ban_apply('60500000-0000-4000-8000-000000000021','{"banned":false,"banDate":null}'::jsonb,now())$$,
  'Worker hebt Sperre nach Entsperrung automatisch auf'
);
select is((select account_banned from public.marketplace_connections where id='60500000-0000-4000-8000-000000000021'), false, 'account_banned ist wieder false');
select is((select account_banned_at from public.marketplace_connections where id='60500000-0000-4000-8000-000000000021'), null::timestamptz, 'account_banned_at ist geleert');
select is((select account_ban_until from public.marketplace_connections where id='60500000-0000-4000-8000-000000000021'), null::timestamptz, 'account_ban_until ist geleert');

reset role;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"60500000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select ok(
  (select public.marketplace_list_connections('60500000-0000-4000-8000-000000000011')->'connections'->0->'allowedActions') ? 'listings.publish',
  'Nach Entsperrung ist Veröffentlichung wieder in allowedActions'
);

-- Nach erneuter Sperre und Wechsel auf Lokal bleibt die freigegebene IP nutzbar (IP-Wechsel zurückgestellt).
reset role;
set local role service_role;
select public.marketplace_account_ban_apply('60500000-0000-4000-8000-000000000021','{"banned":true,"banDate":null}'::jsonb,now());
reset role;
update public.marketplace_connections set execution_mode='local' where id='60500000-0000-4000-8000-000000000021';
set local role service_role;
select public.marketplace_worker_claim('60500000-0000-4000-8000-000000000041');
select is(
  public.marketplace_cloud_setup_update('60500000-0000-4000-8000-000000000011','60500000-0000-4000-8000-000000000061','60500000-0000-4000-8000-000000000001','60500000-0000-4000-8000-000000000041',1,'recover')->'setup'->>'state',
  'completed',
  'Worker übernimmt das bestehende Cloud-Setup für die Freigabe'
);
select is(
  public.marketplace_cloud_setup_update('60500000-0000-4000-8000-000000000011','60500000-0000-4000-8000-000000000061','60500000-0000-4000-8000-000000000001','60500000-0000-4000-8000-000000000041',1,'release')->'setup'->>'state',
  'cleanup_pending',
  'Freigabe des gesperrten Kontos startet Bereinigung'
);
select lives_ok(
  $$select public.marketplace_cloud_setup_update('60500000-0000-4000-8000-000000000011','60500000-0000-4000-8000-000000000061','60500000-0000-4000-8000-000000000001','60500000-0000-4000-8000-000000000041',1,'detach','chromium_60500000-0000-4000-8000-000000000051')$$,
  'Profil des gesperrten Kontos lässt sich lösen'
);
select is(
  public.marketplace_cloud_setup_update('60500000-0000-4000-8000-000000000011','60500000-0000-4000-8000-000000000061','60500000-0000-4000-8000-000000000001','60500000-0000-4000-8000-000000000041',1,'cleanup')->'setup'->>'state',
  'cancelled',
  'Bereinigung schließt das alte Setup ab'
);
reset role;
select ok(
  (select enabled and retired_after_ban_at is null from public.marketplace_cloud_ips where network_id='iproyal-ban-guard'),
  'Freigegebene Cloud-IP eines gesperrten Kontos wird nicht ausgemustert'
);
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"60500000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select throws_ok(
  $$select public.marketplace_cloud_setup_begin('60500000-0000-4000-8000-000000000011','60500000-0000-4000-8000-000000000021','60500000-0000-4000-8000-000000000093',null)$$,
  '42501',
  null,
  'Gesperrtes lokales Konto darf keinen neuen Cloudwechsel starten'
);

select * from finish();
rollback;
