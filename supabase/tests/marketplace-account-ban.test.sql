\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();

select has_column('public', 'marketplace_connections', 'account_banned', 'Verbindung führt Sperrstatus');
select has_column('public', 'marketplace_connections', 'account_banned_at', 'Verbindung führt Sperrzeitpunkt');
select has_column('public', 'marketplace_connections', 'account_ban_until', 'Verbindung führt optionales Sperrende');

insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
 ('60500000-0000-4000-8000-000000000001','authenticated','authenticated','ban-owner@example.test','{}','{}');
insert into public.platform_operators(user_id) values ('60500000-0000-4000-8000-000000000001');
insert into public.workspaces(id,name) values
 ('60500000-0000-4000-8000-000000000011','Sperrtest');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('60500000-0000-4000-8000-000000000011','60500000-0000-4000-8000-000000000001','owner');
insert into public.marketplace_connections(id,workspace_id,display_name,marketplace,execution_mode,status,external_account_id) values
 ('60500000-0000-4000-8000-000000000021','60500000-0000-4000-8000-000000000011','Wiehen Store','vinted','cloud','connected','93053425');
insert into public.marketplace_browser_profiles(workspace_id,connection_id,provider_profile_id) values
 ('60500000-0000-4000-8000-000000000011','60500000-0000-4000-8000-000000000021','profile-ban-1');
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

-- Entsperrung hebt Sperrmarkierung automatisch wieder auf.
set local role service_role;
select lives_ok(
  $$select public.marketplace_account_ban_apply('60500000-0000-4000-8000-000000000021','{"banned":false,"banDate":null}'::jsonb,now())$$,
  'Worker hebt Sperre nach Entsperrung automatisch auf'
);
select is((select account_banned from public.marketplace_connections where id='60500000-0000-4000-8000-000000000021'), false, 'account_banned ist wieder false');
select is((select account_banned_at from public.marketplace_connections where id='60500000-0000-4000-8000-000000000021'), null::timestamptz, 'account_banned_at ist geleert');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"60500000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select ok(
  (select public.marketplace_list_connections('60500000-0000-4000-8000-000000000011')->'connections'->0->'allowedActions') ? 'listings.publish',
  'Nach Entsperrung ist Veröffentlichung wieder in allowedActions'
);

select * from finish();
rollback;
