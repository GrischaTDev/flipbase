\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select plan(15);

insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
values ('5a000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
        'connected-sender@example.test', '{}', '{}');
insert into public.platform_operators(user_id) values ('5a000000-0000-4000-8000-000000000001');
insert into public.workspaces(id, name) values ('5a000000-0000-4000-8000-000000000011', 'Vinted Test');
insert into public.workspace_members(workspace_id, user_id, role)
values ('5a000000-0000-4000-8000-000000000011', '5a000000-0000-4000-8000-000000000001', 'owner');
insert into public.marketplace_connections(id, workspace_id, display_name, execution_mode, status, external_account_id)
values ('5a000000-0000-4000-8000-000000000021', '5a000000-0000-4000-8000-000000000011',
        'Verbundenes Konto', 'cloud', 'needs_login', '123');
insert into public.marketplace_browser_profiles(workspace_id, connection_id, provider_profile_id)
values ('5a000000-0000-4000-8000-000000000011', '5a000000-0000-4000-8000-000000000021', 'chromium_5a000000-0000-4000-8000-000000000022');
insert into public.marketplace_cloud_ips(network_id,exit_ip_fingerprint,order_reference,country_code,
  expires_at,enabled,verified_at,is_dedicated_isp)
values('connected-sender-test-network',repeat('a',64),'connected-sender-test-order','DE',now()+interval '1 day',true,now(),true);
insert into public.marketplace_cloud_setups(workspace_id,connection_id,requested_by,request_id,
  is_new_connection,cloud_ip_id,state,verified_external_account_id,verified_username,provider_profile_id)
select '5a000000-0000-4000-8000-000000000011','5a000000-0000-4000-8000-000000000021',
  '5a000000-0000-4000-8000-000000000001','5a000000-0000-4000-8000-000000000031',
  true,id,'completed','123','fixture-seller','chromium_5a000000-0000-4000-8000-000000000022'
from public.marketplace_cloud_ips where network_id='connected-sender-test-network';
update public.marketplace_connections set status='connected'
where id='5a000000-0000-4000-8000-000000000021';

create function pg_temp.save_favorite_selection(p_enabled boolean, p_version bigint, p_excluded jsonb)
returns jsonb language sql as $$
  select public.marketplace_save_vinted_automation(
    '5a000000-0000-4000-8000-000000000011','favorite_messages',p_enabled,
    '{"templates":["Danke für Dein Interesse an {article}!"],"rules":[],"delayMinutes":0,"timezone":"Europe/Berlin"}'::jsonb
      || jsonb_build_object('excludedConnectionIds', p_excluded), p_version
  )
$$;


create function pg_temp.negotiation_config() returns jsonb language sql immutable as $$
  select '{"discountType":"percentage","discountValue":10,"priceBands":[],"stages":[50,80,100],"delaySeconds":0,"sendOrder":"offer_first","purchaseEnabled":false,"messages":{"accepted":[],"counter":[],"final":[],"after_final":[],"after_acceptance":[],"buyer_accepted":[],"purchased":[{"templates":["Danke für Deinen Kauf"],"delaySeconds":0}]}}'::jsonb
$$;

select ok(not public.marketplace_automated_negotiation_authorized(
  '5a000000-0000-4000-8000-000000000011','5a000000-0000-4000-8000-000000000021',
  '5a000000-0000-4000-8000-000000000001','cloud','123',null,
  (select authorization_version from public.marketplace_cloud_message_permissions
   where connection_id='5a000000-0000-4000-8000-000000000021')
), 'Abgeleitete Verbindung erlaubt keine Verhandlungsautomatik');
select ok(public.marketplace_negotiation_authorized(
  '5a000000-0000-4000-8000-000000000011','5a000000-0000-4000-8000-000000000021',
  '5a000000-0000-4000-8000-000000000001','cloud','123',null,
  (select authorization_version from public.marketplace_cloud_message_permissions
   where connection_id='5a000000-0000-4000-8000-000000000021')
), 'Abgeleitete Verbindung erlaubt weiterhin manuelle Angebote');

select set_config('request.jwt.claim.sub', '5a000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select throws_ok($$ select public.marketplace_save_negotiation(
  '5a000000-0000-4000-8000-000000000011','5a000000-0000-4000-8000-000000000021',
  0,true,pg_temp.negotiation_config()
) $$,'42501','Nachrichtenfreigabe ungültig','Direkter RPC darf keine Cloud-Verhandlungsautomatik freigeben');
select throws_ok($$ select public.marketplace_save_negotiation(
  '5a000000-0000-4000-8000-000000000011','5a000000-0000-4000-8000-000000000021',
  0,false,pg_temp.negotiation_config() || '{"purchaseEnabled":true}'::jsonb
) $$,'42501','Nachrichtenfreigabe ungültig','Direkter RPC darf keine Cloud-Kaufautomatik freigeben');

select public.marketplace_save_vinted_automation(
  '5a000000-0000-4000-8000-000000000011', 'favorite_messages', true,
  '{"templates":["Danke für Dein Interesse an {article}!"],"rules":[],"delayMinutes":0,"timezone":"Europe/Berlin"}', 0
);
select is(public.marketplace_read_favorite_messages(
    '5a000000-0000-4000-8000-000000000011', '5a000000-0000-4000-8000-000000000021'
  )->>'active', 'true', 'Verbundenes Cloud-Konto übernimmt globale Regel ohne separate Versandfreigabe');
select is(public.marketplace_read_message_permission(
    '5a000000-0000-4000-8000-000000000011', '5a000000-0000-4000-8000-000000000021'
  )->>'allowed', 'true', 'Manueller Chat ist durch die geprüfte Verbindung verfügbar');
select pg_temp.save_favorite_selection(true, 1, '["5a000000-0000-4000-8000-000000000021"]');
select is(public.marketplace_read_favorite_messages(
    '5a000000-0000-4000-8000-000000000011', '5a000000-0000-4000-8000-000000000021'
  )->>'active', 'false', 'Ausnahme stoppt nur die Automatik');
select is(public.marketplace_read_message_permission(
    '5a000000-0000-4000-8000-000000000011', '5a000000-0000-4000-8000-000000000021'
  )->>'allowed', 'true', 'Opt-out nimmt dem manuellen Chat nicht die Verbindung');
select pg_temp.save_favorite_selection(true, 2, '[]');
select is(public.marketplace_read_favorite_messages(
    '5a000000-0000-4000-8000-000000000011', '5a000000-0000-4000-8000-000000000021'
  )->>'active', 'true', 'Wiederanschalten setzt die Automatik fort');
select pg_temp.save_favorite_selection(false, 3, '[]');
select is(public.marketplace_read_favorite_messages(
    '5a000000-0000-4000-8000-000000000011', '5a000000-0000-4000-8000-000000000021'
  )->>'active', 'false', 'Verbundene Konten bleiben bei globalem Aus inaktiv');
select is(public.marketplace_read_message_permission(
    '5a000000-0000-4000-8000-000000000011', '5a000000-0000-4000-8000-000000000021'
  )->>'allowed', 'true', 'Globales Aus schränkt manuellen Chat nicht ein');
reset role;

insert into public.marketplace_connections(id, workspace_id, display_name, execution_mode, status, external_account_id)
values ('5a000000-0000-4000-8000-000000000022','5a000000-0000-4000-8000-000000000011',
        'Bestehendes lokales Konto','local','connected','124');
insert into public.marketplace_local_extension_grants(
  workspace_id,connection_id,approved_by,token_hash,external_account_id,expires_at,messages_read,messages_send
)
values ('5a000000-0000-4000-8000-000000000011','5a000000-0000-4000-8000-000000000022',
  '5a000000-0000-4000-8000-000000000001',repeat('c',64),'124',clock_timestamp()+interval '1 hour',true,false);
select public.marketplace_refresh_connected_favorite_automations();
select is((select enabled from public.marketplace_favorite_message_settings
  where connection_id='5a000000-0000-4000-8000-000000000022'),false,
  'Migration lässt ein verbundenes Konto bei globalem Aus inaktiv');

update public.marketplace_vinted_automation_settings set enabled=true
where workspace_id='5a000000-0000-4000-8000-000000000011' and automation='favorite_messages';
select public.marketplace_refresh_connected_favorite_automations();
select ok((select enabled and activated_at is not null from public.marketplace_favorite_message_settings
  where connection_id='5a000000-0000-4000-8000-000000000022'),
  'Die Migration übernimmt ein bereits verbundenes lokales Konto ohne alte Versandfreigabe');
select is((select count(*) from public.marketplace_favorite_message_events
  where connection_id='5a000000-0000-4000-8000-000000000022'),0::bigint,
  'Die Kontoübernahme erzeugt keine rückwirkenden Versandaufträge');
select ok(not has_function_privilege('authenticated','public.marketplace_refresh_connected_favorite_automations()','execute'),
  'Die Kontoübernahme ist keine vom App-Client erreichbare Schreibaktion');

select * from finish();
rollback;
