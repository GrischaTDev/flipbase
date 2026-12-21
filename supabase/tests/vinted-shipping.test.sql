\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
 ('46800000-0000-4000-8000-000000000001','authenticated','authenticated','label-owner@example.test','{}','{}'),
 ('46800000-0000-4000-8000-000000000002','authenticated','authenticated','label-member@example.test','{}','{}'),
 ('46800000-0000-4000-8000-000000000003','authenticated','authenticated','label-stranger@example.test','{}','{}');
insert into public.platform_operators(user_id) values ('46800000-0000-4000-8000-000000000001'),('46800000-0000-4000-8000-000000000002'),('46800000-0000-4000-8000-000000000003');
insert into public.workspaces(id,name) values ('46800000-0000-4000-8000-000000000011','Versandscheine'),('46800000-0000-4000-8000-000000000012','Fremder Workspace');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('46800000-0000-4000-8000-000000000011','46800000-0000-4000-8000-000000000001','owner'),
 ('46800000-0000-4000-8000-000000000011','46800000-0000-4000-8000-000000000002','member'),
 ('46800000-0000-4000-8000-000000000012','46800000-0000-4000-8000-000000000003','owner');
insert into public.marketplace_connections(id,workspace_id,display_name,status,external_account_id,execution_mode) values
 ('46800000-0000-4000-8000-000000000021','46800000-0000-4000-8000-000000000011','Versandkonto','connected','468','cloud');

select ok(not has_function_privilege('authenticated','public.vinted_shipping_plan(uuid)','execute'),'Kein Zugriff auf die Worker-Freigabe');
select ok(not has_table_privilege('authenticated','public.vinted_shipments','update'),'Kein manuelles Überschreiben des Versandstatus');
insert into public.marketplace_browser_profiles(workspace_id,connection_id,provider_profile_id)
values('46800000-0000-4000-8000-000000000011','46800000-0000-4000-8000-000000000021','ship_test');
insert into public.marketplace_account_entries (workspace_id,connection_id,kind,external_id,body)
select '46800000-0000-4000-8000-000000000011','46800000-0000-4000-8000-000000000021','sale',n::text,
  jsonb_build_object('sellerId','468','itemIds','["123"]'::jsonb,'itemCount',1,'saleState','sold','shipmentId',(n+100)::text,
  'externalConversationId',(n+200)::text,'shippingLabelAction',case when n=1 then 'order' else 'available' end)
from generate_series(1,2) n;
select is((select count(*)::int from public.vinted_shipments where seller_id='468'),2,'Nur bestätigte Verkäufer');
select is((select count(*)::int from public.marketplace_account_actions where external_account_id='468'),1,'Nur vorhandene Datei abrufen');
select is((select is_write from public.marketplace_account_actions where external_account_id='468'),false,'Standard ist lesend');
update public.marketplace_account_entries set observed_at=now() where kind='sale' and connection_id='46800000-0000-4000-8000-000000000021';
select is((select count(*)::int from public.marketplace_account_actions where external_account_id='468'),1,'Wiederholter Import bleibt idempotent');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"46800000-0000-4000-8000-000000000001","role":"authenticated"}',true);
insert into public.vinted_shipping_settings(workspace_id,connection_id,seller_id,auto_request,allow_qr,sync_status)
values('46800000-0000-4000-8000-000000000011','46800000-0000-4000-8000-000000000021','468',true,false,false);
select is((select count(*)::int from public.vinted_shipments),2,'Eigene Einträge sind sichtbar');
reset role;
select is((select count(*)::int from public.marketplace_account_actions where external_account_id='468' and is_write),1,'Aktivierung plant offene Bestellung ein');

insert into public.marketplace_browser_sessions(workspace_id,connection_id,started_by,provider_profile_id,expires_at)
values('46800000-0000-4000-8000-000000000011','46800000-0000-4000-8000-000000000021','46800000-0000-4000-8000-000000000001','ship_test',now()+interval '1 minute');
update public.marketplace_account_actions set state='running',claim_token=gen_random_uuid(),worker_id=gen_random_uuid(),worker_epoch=1,runner_id=gen_random_uuid(),
 browser_session_id=(select public_id from public.marketplace_browser_sessions where provider_profile_id='ship_test') where external_account_id='468';
select is((select public.vinted_shipping_plan(public_id)->>'mode' from public.marketplace_account_actions where external_account_id='468' and external_id='1'),'printOnly','Druckvorgabe für diese Sendung');
select is((select public.vinted_shipping_plan(public_id)->>'mode' from public.marketplace_account_actions where external_account_id='468' and external_id='2'),'read','Abholung darf keinen Schein bestellen');
set local role authenticated;
update public.vinted_shipping_settings set auto_request=false where seller_id='468';
reset role;
select is((select public.vinted_shipping_plan(public_id) from public.marketplace_account_actions where external_account_id='468' and external_id='1'),null::jsonb,'Widerruf stoppt den laufenden Auftrag vor dem Schreiben');
update public.marketplace_account_actions set state='succeeded',result='{"outcome":"pending","requested":false}' where external_account_id='468' and external_id='2';
select is((select count(*)::int from public.marketplace_account_actions where external_account_id='468' and payload->>'automation'='retry' and not is_write and not_before>now()),1,'Erstellung wird verzögert nur lesend nachgeprüft');
update public.marketplace_account_entries set body=body||'{"saleState":"shipped"}' where connection_id='46800000-0000-4000-8000-000000000021' and external_id='2';
select is((select count(*)::int from public.vinted_shipments where seller_id='468' and sale_state='sold'),2,'Pausierte Statusübernahme');
set local role authenticated;
select public.vinted_refresh_shipments('46800000-0000-4000-8000-000000000011','46800000-0000-4000-8000-000000000021');
select is((select count(*)::int from public.vinted_shipments where sale_state='shipped'),1,'Manuell Abgleich nachholen');
select set_config('request.jwt.claims','{"sub":"46800000-0000-4000-8000-000000000003","role":"authenticated"}',true);
select is((select count(*)::int from public.vinted_shipments),0,'Fremde Sendungen sind verborgen');
select is((select count(*)::int from public.vinted_shipping_settings),0,'Fremde Versandoptionen sind verborgen');
reset role;
select * from finish();
rollback;
