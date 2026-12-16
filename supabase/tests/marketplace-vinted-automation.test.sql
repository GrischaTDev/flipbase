\set ON_ERROR_STOP on
begin;
\ir .generated/vinted_cloud_transport.sql.inc
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data) values
  ('59000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'automation-owner@example.test', '{}', '{}'),
  ('59000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'automation-other@example.test', '{}', '{}');
insert into public.platform_operators(user_id) values ('59000000-0000-4000-8000-000000000001');
insert into public.workspaces(id, name) values
  ('59000000-0000-4000-8000-000000000011', 'Vinted-Automation'),
  ('59000000-0000-4000-8000-000000000012', 'Anderer Arbeitsbereich');
insert into public.workspace_members(workspace_id, user_id, role) values
  ('59000000-0000-4000-8000-000000000011', '59000000-0000-4000-8000-000000000001', 'owner'),
  ('59000000-0000-4000-8000-000000000012', '59000000-0000-4000-8000-000000000002', 'owner');
insert into public.marketplace_connections(id, workspace_id, display_name, execution_mode, status, external_account_id) values
  ('59000000-0000-4000-8000-000000000021', '59000000-0000-4000-8000-000000000011', 'Konto A', 'local', 'connected', '123'),
  ('59000000-0000-4000-8000-000000000022', '59000000-0000-4000-8000-000000000011', 'Konto B', 'cloud', 'connected', '124');
insert into public.marketplace_browser_profiles(workspace_id, connection_id, provider_profile_id) values
  ('59000000-0000-4000-8000-000000000011', '59000000-0000-4000-8000-000000000022', 'shared-vinted-cloud-profile');
insert into public.marketplace_local_extension_grants(
  workspace_id, connection_id, approved_by, token_hash, external_account_id, expires_at, messages_read, messages_send
) values ('59000000-0000-4000-8000-000000000011', '59000000-0000-4000-8000-000000000021',
  '59000000-0000-4000-8000-000000000001', repeat('a', 64), '123', clock_timestamp() + interval '1 hour', true, true);
insert into public.marketplace_account_entries(workspace_id, connection_id, kind, external_id, body) values
  ('59000000-0000-4000-8000-000000000011', '59000000-0000-4000-8000-000000000021', 'publication', '456', '{"title":"Schal A","price":40,"isClosed":false}'),
  ('59000000-0000-4000-8000-000000000011', '59000000-0000-4000-8000-000000000022', 'publication', '456', '{"title":"Schal B","price":40,"isClosed":false}');

create function pg_temp.workspace() returns uuid language sql as $$ select '59000000-0000-4000-8000-000000000011'::uuid $$;
create function pg_temp.local_account() returns uuid language sql as $$ select '59000000-0000-4000-8000-000000000021'::uuid $$;
create function pg_temp.cloud_account() returns uuid language sql as $$ select '59000000-0000-4000-8000-000000000022'::uuid $$;
create function pg_temp.favorite_config() returns jsonb language sql as $$
  select '{"templates":["Danke für Dein Interesse an {article}!"],"rules":[],"delayMinutes":0,"timezone":"Europe/Berlin","offer":{"type":"percentage","value":10}}'::jsonb
$$;
create function pg_temp.negotiation_config() returns jsonb language sql as $$
  select (public.marketplace_read_vinted_automation(pg_temp.workspace(), 'negotiation')->'config') || '{"purchaseEnabled":true}'
$$;

select ok(not has_table_privilege('authenticated', 'public.marketplace_vinted_automation_settings', 'insert'), 'Keine direkten App-Schreibrechte');
select ok(not has_function_privilege('anon', 'public.marketplace_save_vinted_automation(uuid,text,boolean,jsonb,bigint)', 'execute'), 'Keine anonymen Schreibrechte');
select ok(not has_function_privilege('authenticated', 'public.marketplace_apply_vinted_automation(uuid,uuid,text)', 'execute'), 'Ausführungseinstellungen sind intern');
select set_config('request.jwt.claim.sub', '59000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select is(public.marketplace_read_vinted_automation(pg_temp.workspace(), 'favorite_messages')->>'enabled', 'false', 'Favoriten starten ausgeschaltet');
select lives_ok($$ select public.marketplace_save_favorite_messages(pg_temp.workspace(), pg_temp.local_account(), true, pg_temp.favorite_config(), 0) $$, 'Frühere Kontoregel ist weiterhin gültig');
select is(public.marketplace_read_vinted_automation(pg_temp.workspace(), 'favorite_messages')->>'legacy', 'true', 'Frühere Einstellung wird zur Übernahme angeboten');
select is(public.marketplace_read_vinted_automation(pg_temp.workspace(), 'favorite_messages')->'config', pg_temp.favorite_config(), 'Der bisherige Text und Nachlass sind vorbelegt');
select is(public.marketplace_read_vinted_automation(pg_temp.workspace(), 'favorite_messages', false)->'legacyEnabledConnectionIds',
  jsonb_build_array(pg_temp.local_account()), 'Vor der Übernahme gelten nur die bestehenden Kontoregeln');
select is(public.marketplace_read_listing_favorite_discount(pg_temp.workspace(), pg_temp.cloud_account(), '456')->>'enabled', 'false', 'Lesen aktiviert kein weiteres Konto');
reset role;
\ir .generated/shared_vinted_automation.sql.inc
set local role authenticated;
select is(public.marketplace_read_vinted_automation(pg_temp.workspace(), 'favorite_messages')->'config', pg_temp.favorite_config(), 'Migration übernimmt Text und Rabatt der bisherigen aktiven Regel');
select is(public.marketplace_read_vinted_automation(pg_temp.workspace(), 'favorite_messages')->>'legacy', 'false', 'Arbeitsbereich ist maßgeblich');
select is(public.marketplace_read_vinted_automation(pg_temp.workspace(), 'favorite_messages')->>'version', '1', 'Gemeinsame Revision');
select throws_ok($$ select public.marketplace_save_vinted_automation(pg_temp.workspace(), 'favorite_messages', false, pg_temp.favorite_config(), 0) $$,
  '40001', null, 'Veraltete Version kann den Arbeitsbereich nicht ausschalten');
select throws_ok($$ select public.marketplace_save_favorite_messages(pg_temp.workspace(), pg_temp.local_account(), false, pg_temp.favorite_config(), 1) $$,
  '40001', null, 'Alter Client kann die gemeinsame Regel nicht je Konto ändern');
select is(public.marketplace_read_favorite_messages(pg_temp.workspace(), pg_temp.local_account())->>'active', 'true', 'Lokales Konto nutzt die bestehende Freigabe');
select is(public.marketplace_read_favorite_messages(pg_temp.workspace(), pg_temp.cloud_account())->>'active', 'false', 'Cloud-Konto benötigt seine eigene Versandfreigabe');
select lives_ok($$ select public.marketplace_save_listing_favorite_discount(pg_temp.workspace(), pg_temp.cloud_account(), '456', 15) $$,
  'Artikelrabatt ist unter gemeinsamer Einstellung auch vor Versandfreigabe editierbar');
select is(public.marketplace_read_listing_favorite_discount(pg_temp.workspace(), pg_temp.cloud_account(), '456')->>'discountPercent', '15', 'Rabatt gehört zum Cloud-Inserat');
select is(public.marketplace_read_listing_favorite_discount(pg_temp.workspace(), pg_temp.local_account(), '456')->>'discountPercent', null, 'Gleiche Vinted-Artikelnummer in anderem Konto bleibt getrennt');
select lives_ok($$ select public.marketplace_save_vinted_automation(pg_temp.workspace(), 'negotiation', false, pg_temp.negotiation_config(), 0) $$,
  'Kaufnachrichten lassen sich unabhängig vom Verhandeln gemeinsam aktivieren');
select lives_ok($$ select pg_temp.prepare_cloud_test_transport(pg_temp.workspace(), pg_temp.cloud_account(), '124') $$, 'Cloud-Versandfreigabe ist getrennt');
select is(public.marketplace_read_favorite_messages(pg_temp.workspace(), pg_temp.cloud_account())->>'active', 'true', 'Freigabe übernimmt bestehende gemeinsame Regeln');
select is(public.marketplace_read_negotiation(pg_temp.workspace(), pg_temp.cloud_account())->'config'->>'purchaseEnabled', 'true', 'Freigabe übernimmt auch Kaufnachrichten');
select is(public.marketplace_read_negotiation(pg_temp.workspace(), pg_temp.cloud_account())->>'enabled', 'false', 'Verhandlung bleibt unabhängig aus');
select lives_ok($$ select pg_temp.expire_cloud_test_transport(pg_temp.workspace(), pg_temp.cloud_account(), 1) $$, 'Cloud-Versand kann widerrufen werden');
select is(public.marketplace_read_favorite_messages(pg_temp.workspace(), pg_temp.cloud_account())->>'active', 'false', 'Widerruf stoppt das betroffene Konto');
select is(public.marketplace_read_favorite_messages(pg_temp.workspace(), pg_temp.local_account())->>'active', 'true', 'Widerruf stoppt kein anderes Konto');
select lives_ok($$ select pg_temp.prepare_cloud_test_transport(pg_temp.workspace(), pg_temp.cloud_account(), '124') $$, 'Erneute Freigabe übernimmt Regeln ohne erneutes Aktivieren');
select is(public.marketplace_read_favorite_messages(pg_temp.workspace(), pg_temp.cloud_account())->>'active', 'true', 'Cloud-Konto nach erneuter Freigabe aktiv');
select throws_ok($$ select public.marketplace_read_vinted_automation('59000000-0000-4000-8000-000000000012', 'favorite_messages') $$,
  '42501', null, 'Kein Lesezugriff auf fremden Arbeitsbereich');
select throws_ok($$ select public.marketplace_save_vinted_automation('59000000-0000-4000-8000-000000000012', 'favorite_messages', true, pg_temp.favorite_config(), 0) $$,
  '42501', null, 'Kein Schreibzugriff auf fremden Arbeitsbereich');
reset role;

insert into public.marketplace_connections(id, workspace_id, display_name, execution_mode, status, external_account_id) values
  ('59000000-0000-4000-8000-000000000023', pg_temp.workspace(), 'Konto C', 'local', 'connected', '125');
insert into public.marketplace_local_extension_grants(
  workspace_id, connection_id, approved_by, token_hash, external_account_id, expires_at, messages_read, messages_send
) values (pg_temp.workspace(), '59000000-0000-4000-8000-000000000023',
  '59000000-0000-4000-8000-000000000001', repeat('c', 64), '125', clock_timestamp() + interval '1 hour', true, true);

insert into public.marketplace_favorite_message_events(workspace_id, connection_id, external_id, actor_id, item_id,
  event_at, setting_version, title, external_account_id)
select workspace_id, connection_id, gen_random_uuid(), '789', '456', clock_timestamp(), version, 'Schal A', external_account_id
  from public.marketplace_favorite_message_settings where connection_id = pg_temp.local_account();

set local role authenticated;
select is(public.marketplace_read_favorite_messages(pg_temp.workspace(), '59000000-0000-4000-8000-000000000023')->>'active', 'true', 'Neu verbundenes Konto übernimmt die Regel');
select is(public.marketplace_read_vinted_automation(pg_temp.workspace(), 'favorite_messages')->'events'->0->>'accountName', 'Konto A', 'Gemeinsamer Verlauf benennt das Konto');
select lives_ok($$ select public.marketplace_save_vinted_automation(pg_temp.workspace(), 'favorite_messages', false, pg_temp.favorite_config(), 1) $$,
  'Einmaliges Ausschalten gilt für den gesamten Arbeitsbereich');
select is(public.marketplace_read_favorite_messages(pg_temp.workspace(), pg_temp.local_account())->>'active', 'false', 'Lokaler Versand ausgeschaltet');
select is(public.marketplace_read_favorite_messages(pg_temp.workspace(), pg_temp.cloud_account())->>'active', 'false', 'Cloud-Versand ausgeschaltet');
select is(public.marketplace_read_vinted_automation(pg_temp.workspace(), 'favorite_messages')->'events'->0->>'state', 'cancelled', 'Wartende Nachrichten werden beendet');
select is(public.marketplace_read_listing_favorite_discount(pg_temp.workspace(), pg_temp.cloud_account(), '456')->>'discountPercent', '15', 'Individueller Rabatt bleibt gespeichert');
reset role;

-- Ein Konto verhandelte, ein anderes verschickte nur die Kaufnachricht.
delete from public.marketplace_vinted_automation_settings where workspace_id = pg_temp.workspace() and automation = 'negotiation';
update public.marketplace_negotiation_settings set enabled = (connection_id = pg_temp.local_account()),
  config = case when connection_id = pg_temp.cloud_account()
    then jsonb_set(pg_temp.negotiation_config(), '{messages,purchased}', '[{"templates":["Vielen Dank!"],"delaySeconds":10}]')
    else public.marketplace_negotiation_default_config() end
  where workspace_id = pg_temp.workspace();
\ir .generated/shared_vinted_automation.sql.inc
\ir .generated/shared_vinted_automation.sql.inc
select is((select version from public.marketplace_vinted_automation_settings where workspace_id = pg_temp.workspace() and automation = 'favorite_messages'), 2::bigint, 'Erneute Übernahme bewahrt die gemeinsam ausgeschaltete Favoritenregel');
select is((select count(*) from public.marketplace_negotiation_settings where workspace_id = pg_temp.workspace()
  and enabled and (config->>'purchaseEnabled')::boolean and config#>>'{messages,purchased,0,templates,0}' = 'Vielen Dank!'),
  3::bigint, 'Verhandlung und bisher getrennte Kaufnachricht gelten für alle freigegebenen Konten');

select * from finish();
rollback;
