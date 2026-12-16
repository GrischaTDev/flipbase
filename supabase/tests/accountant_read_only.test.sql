\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select plan(19);
\set owner '67000000-0000-4000-8000-000000000001'
\set member '67000000-0000-4000-8000-000000000002'
\set accountant '67000000-0000-4000-8000-000000000003'
\set team '67000000-0000-4000-8000-000000000011'

insert into auth.users(id,aud,role,email) values
  (:'owner','authenticated','authenticated','ro-owner@example.test'),
  (:'member','authenticated','authenticated','ro-member@example.test'),
  (:'accountant','authenticated','authenticated','ro-accountant@example.test');
insert into public.workspaces(id,name) values (:'team','Lesetest');
insert into public.workspace_members(workspace_id,user_id,role) values
  (:'team',:'owner','owner'),(:'team',:'member','member'),(:'team',:'accountant','accountant');

select ok((select rolconfig from pg_roles where rolname='authenticator')
  @> array['pgrst.db_pre_request=public.guard_accountant_writes'],
  'PostgREST prüft jede Anfrage vorab');
select ok(has_function_privilege('anon','public.guard_accountant_writes()','execute')
  and has_function_privilege('service_role','public.guard_accountant_writes()','execute'),
  'Die Vorabprüfung läuft auch für Gäste und Serverfunktionen');

set local role authenticated;
select set_config('request.path','/sales',true);

select set_config('request.jwt.claim.sub',:'accountant',true);
select lives_ok('select public.guard_accountant_writes()','Eine Steuerberaterrolle sperrt nicht das eigene Konto');
select throws_ok(format('insert into public.activity_logs(workspace_id) values (%L)',:'team'),
  '42501','accountant_read_only','Schreibzugriff im beratenen Konto bleibt gesperrt');
select ok(exists(select from public.workspace_members where user_id=:'accountant' and role='owner'
  and public.can_edit_workspace(workspace_id)),'Das eigene Konto bleibt beschreibbar');
select ok(public.can_access_workspace(:'team') and not public.can_edit_workspace(:'team'),
  'Der Steuerberater liest, ändert aber nicht');
select ok(not public.ebay_can_connect(:'team'), 'Der Steuerberater verbindet kein eBay-Konto');
select throws_ok(format($$insert into storage.objects(bucket_id,name,owner) values ('purchase-documents','purchases/%s/x/beleg.pdf',%L)$$,
  :'team',:'accountant'),'42501','accountant_read_only','Der Steuerberater lädt keine Belege hoch');
select set_config('request.path','/profiles',true);
select lives_ok('select public.guard_accountant_writes()','Das eigene Profil bleibt änderbar');
select set_config('request.path','/rpc/ai_connection_grant',true);
select lives_ok('select public.guard_accountant_writes()','Die eigene KI-Verbindung bleibt verwaltbar');

select set_config('request.path','/rpc/community_request',true);
select lives_ok('select public.guard_accountant_writes()','Eigener Support und persönliche Nachrichten bleiben erreichbar');
select lives_ok($$select public.community_request('inbox')$$,'Der Steuerberater kann sein Postfach öffnen');
select set_config('request.path','/rpc/privacy_request',true);
select lives_ok('select public.guard_accountant_writes()','Eigene Datenschutzanfragen bleiben möglich');
select lives_ok($$select public.privacy_request('list','{}')$$,'Der Steuerberater kann eigene Anfragen einsehen');
select throws_ok($$select public.privacy_request('list','{"admin":true}')$$,'P0001','Keine Datenschutzberechtigung.',
  'Die persönliche Freigabe erteilt keine Administrationsrechte');

select set_config('request.path','/sales',true);
select set_config('request.jwt.claim.sub',:'member',true);
select lives_ok('select public.guard_accountant_writes()','Mitarbeiter schreiben weiter');
select ok(public.can_edit_workspace(:'team') and not public.ebay_can_connect(:'team'),'Mitarbeiter dürfen ändern, aber keine eBay-Konten verbinden');
select set_config('request.jwt.claim.sub',:'owner',true);
select ok(public.can_edit_workspace(:'team'),'Der Inhaber darf ändern');

reset role;
select set_config('request.jwt.claim.sub','',true);
select lives_ok('select public.guard_accountant_writes()','Serverfunktionen ohne Nutzer bleiben unberührt');

select * from finish();
rollback;
