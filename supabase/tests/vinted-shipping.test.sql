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
  jsonb_build_object('sellerId','468','itemIds','["123"]'::jsonb,'itemCount',1,'imageUrl','https://images1.vinted.net/'||n||'.jpg','saleState','sold','shipmentId',(n+100)::text,
  'externalConversationId',(n+200)::text,'shippingLabelAction',case when n=1 then 'order' else 'available' end)
from generate_series(1,2) n;
select is((select count(*)::int from public.vinted_shipments where seller_id='468'),2,'Nur bestätigte Verkäufer');
select is((select count(*)::int from public.marketplace_account_actions where external_account_id='468'),1,'Nur vorhandene Datei abrufen');
select is((select is_write from public.marketplace_account_actions where external_account_id='468'),false,'Standard ist lesend');
update public.marketplace_account_entries set observed_at=now() where kind='sale' and connection_id='46800000-0000-4000-8000-000000000021';
select is((select count(*)::int from public.marketplace_account_actions where external_account_id='468'),1,'Wiederholter Import bleibt idempotent');
savepoint muted_completion;
insert into public.marketplace_message_notification_settings(workspace_id,connection_id,categories)
values ('46800000-0000-4000-8000-000000000011','46800000-0000-4000-8000-000000000021','{"order_completed":false}');
update public.marketplace_account_entries set body=body||'{"saleState":"completed"}'::jsonb
  where connection_id='46800000-0000-4000-8000-000000000021' and kind='sale';
select count(*) as muted_closures from public.team_notifications where title='Verkauf abgeschlossen' \gset
rollback to muted_completion;
select is(:muted_closures,0,'Ein stummer Abschluss erscheint auch nicht als Ersatzmeldung');
-- Zwei Verkäufe derselben Minute, aber nur ein Versandereignis aus dem Chat.
savepoint shipping_bell;
update public.marketplace_account_entries set body=body||'{"saleState":"shipped"}'::jsonb
  where connection_id='46800000-0000-4000-8000-000000000021' and kind='sale';
select id as shipped_id from public.team_notifications
  where event_key='vinted_sale_draft_sources:'||(select id from public.vinted_sale_draft_sources
    where seller_account_id='468' and transaction_id='1')||':shipped'
  and member_id=(select id from public.workspace_members where workspace_id='46800000-0000-4000-8000-000000000011'
    and user_id='46800000-0000-4000-8000-000000000001') \gset
set local role authenticated;
select set_config('request.jwt.claim.sub','46800000-0000-4000-8000-000000000001',true);
select is((select item_image_url from public.list_team_notifications() where id=:shipped_id),'https://images1.vinted.net/1.jpg','Ersatzmeldung übernimmt das Bild genau dieses Verkaufs');
select is((select count(*)::int from public.list_team_notifications() where title='Artikel verschickt'),2,'Ohne Chatmeldung bleiben beide Versandmeldungen erhalten');
reset role;
insert into public.marketplace_account_entries(id,workspace_id,connection_id,kind,external_id,body) values
 ('46800000-0000-4000-8000-000000000099','46800000-0000-4000-8000-000000000011','46800000-0000-4000-8000-000000000021','conversation','201','{"title":"Käufer","partnerId":"555"}');
insert into public.marketplace_message_notifications(workspace_id,connection_id,external_account_id,external_conversation_id,external_event_id,notification_kind,conversation_id,occurred_at,observed_at,notified_at)
  values ('46800000-0000-4000-8000-000000000011','46800000-0000-4000-8000-000000000021','468','201','status_message:1','shipment_sent','46800000-0000-4000-8000-000000000099',now(),now(),null);
set local role authenticated;
select ok(exists(select from public.list_team_notifications() where id=:shipped_id),'Stiller Import verdrängt keine Verkaufsmeldung');
reset role;
update public.marketplace_message_notifications set notified_at=now() where connection_id='46800000-0000-4000-8000-000000000021';
set local role authenticated;
select is((select count(*)::int from public.list_team_notifications() where title='Artikel verschickt'),1,'Nur der andere Verkauf behält seine allgemeine Versandmeldung');
select ok(not exists(select from public.list_team_notifications() where id=:shipped_id),'Passende Chatmeldung verdrängt den doppelten Eintrag');
select is((select count(*)::int from public.list_team_notifications() where title='Sendung verschickt' and not read),1,'Die Chatmeldung selbst bleibt erhalten');
select is(public.marketplace_read_message_notifications('46800000-0000-4000-8000-000000000011')->'items'->0->>'accountName','Versandkonto','Die Kontozuordnung der Chatmeldung bleibt erhalten');
select ok(not has_function_privilege('anon','public.vinted_shipment_has_chat_alert(bigint)','execute'),'Keine anonyme Zuordnung von Versandmeldungen');
select set_config('request.jwt.claim.sub','46800000-0000-4000-8000-000000000003',true);
select is((select count(*)::int from public.vinted_team_notification_target(:shipped_id)),0,'Keine Artikeldaten einer fremden Glockenmeldung');
select ok(not public.vinted_shipment_has_chat_alert(:shipped_id),'Fremde Mitglieder erfahren nichts über die Zuordnung');
select set_config('request.jwt.claim.sub','46800000-0000-4000-8000-000000000002',true);
select ok(not public.vinted_shipment_has_chat_alert(:shipped_id),'Auch im Team ist die Zuordnung eines anderen Empfängers privat');
select is((select count(*)::int from public.list_team_notifications() where title='Artikel verschickt'),1,'Auch in der persönlichen Teamglocke bleibt nur der andere Verkauf');
select set_config('request.jwt.claim.sub','46800000-0000-4000-8000-000000000001',true);
savepoint more_stages;
reset role;
update public.marketplace_account_entries set body=body||'{"saleState":"completed","shipmentStatus":"Problem gemeldet"}'::jsonb
  where connection_id='46800000-0000-4000-8000-000000000021' and kind='sale' and external_id='1';
set local role authenticated;
select is((select count(*)::int from public.list_team_notifications() where title='Neuer Verkauf'),2,'Versand verdrängt keinen Verkauf');
select is((select item_image_url from public.list_team_notifications() where category='shipping' and title='Problem gemeldet'),'https://images1.vinted.net/1.jpg','Versandproblem zeigt den betreffenden Artikel');
select is((select count(*)::int from public.list_team_notifications() where title='Verkauf abgeschlossen'),1,'Abschluss ohne Chat bleibt sichtbar');
select is((select count(*)::int from public.list_team_notifications() where category='shipping' and title='Problem gemeldet'),1,'Problem ohne Chat bleibt sichtbar');
reset role;
insert into public.marketplace_message_notifications(workspace_id,connection_id,external_account_id,external_conversation_id,external_event_id,notification_kind,conversation_id,occurred_at,observed_at,notified_at)
  select '46800000-0000-4000-8000-000000000011','46800000-0000-4000-8000-000000000021','468','201','action_message:'||n,kind,'46800000-0000-4000-8000-000000000099',now(),now(),now()
    from unnest(array['sale_sold','order_completed','issue_reported']) with ordinality as event(kind,n);
set local role authenticated;
select is((select count(*)::int from public.list_team_notifications() where title='Neuer Verkauf'),1,'Nur der andere Verkauf behält seine Meldung');
select is((select count(*)::int from public.list_team_notifications() where title='Verkauf abgeschlossen'),0,'Abschluss mit Chat erscheint einmal');
select is((select count(*)::int from public.list_team_notifications() where category='shipping' and title='Problem gemeldet'),0,'Problem mit Chat erzeugt keine zweite Warnung');
rollback to more_stages;
select public.marketplace_mark_message_notifications('46800000-0000-4000-8000-000000000011',null,true);
select ok(not exists(select from public.list_team_notifications() where id=:shipped_id),'Weggeklickte Chatmeldung lässt die Dublette nicht wieder erscheinen');
reset role;
update public.marketplace_account_entries set body=body||jsonb_build_object('occurredAt',to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'))
  where kind='sale' and external_id='1' and connection_id='46800000-0000-4000-8000-000000000021';
update public.marketplace_message_notifications set occurred_at=now()-interval '2 days'
  where connection_id='46800000-0000-4000-8000-000000000021';
set local role authenticated;
select ok(exists(select from public.list_team_notifications() where id=:shipped_id),'Ein alter Versand im selben Chat verdrängt keine spätere Bestellung');
rollback to shipping_bell;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"46800000-0000-4000-8000-000000000001","role":"authenticated"}',true);
insert into public.vinted_workspace_shipping_settings(workspace_id,auto_request)
values('46800000-0000-4000-8000-000000000011',true);
select is((select count(*)::int from public.vinted_shipments),2,'Eigene Einträge sind sichtbar');
reset role;
select is((select count(*)::int from public.marketplace_account_actions where external_account_id='468' and is_write),1,'Aktivierung plant offene Bestellung ein');

insert into public.marketplace_browser_sessions(workspace_id,connection_id,started_by,provider_profile_id,expires_at)
values('46800000-0000-4000-8000-000000000011','46800000-0000-4000-8000-000000000021','46800000-0000-4000-8000-000000000001','ship_test',now()+interval '1 minute');
update public.marketplace_account_actions set state='running',claim_token=gen_random_uuid(),worker_id=gen_random_uuid(),worker_epoch=1,runner_id=gen_random_uuid(),
 browser_session_id=(select public_id from public.marketplace_browser_sessions where provider_profile_id='ship_test') where external_account_id='468';
select is((select public.vinted_shipping_plan(public_id)->>'mode' from public.marketplace_account_actions where external_account_id='468' and external_id='1'),'print','Druck ist eine Präferenz mit QR-Ersatz');
select is((select public.vinted_shipping_plan(public_id)->>'mode' from public.marketplace_account_actions where external_account_id='468' and external_id='2'),'read','Abholung darf keinen Schein bestellen');
set local role authenticated;
update public.vinted_workspace_shipping_settings set auto_request=false where workspace_id='46800000-0000-4000-8000-000000000011';
reset role;
select is((select public.vinted_shipping_plan(public_id) from public.marketplace_account_actions where external_account_id='468' and external_id='1'),null::jsonb,'Widerruf stoppt den laufenden Auftrag vor dem Schreiben');
update public.marketplace_account_actions set state='succeeded',result='{"outcome":"pending","requested":false}' where external_account_id='468' and external_id='2';
select is((select count(*)::int from public.marketplace_account_actions where external_account_id='468' and payload->>'automation'='retry' and not is_write and not_before>now()),1,'Erstellung wird verzögert nur lesend nachgeprüft');
update public.marketplace_account_entries set body=body||'{"saleState":"shipped"}' where connection_id='46800000-0000-4000-8000-000000000021' and external_id='2';
select is((select count(*)::int from public.vinted_shipments where seller_id='468' and sale_state='sold'),1,'Versandstatus wird ohne Einstellung automatisch übernommen');
set local role authenticated;
select public.vinted_refresh_shipments('46800000-0000-4000-8000-000000000011','46800000-0000-4000-8000-000000000021');
select is((select count(*)::int from public.vinted_shipments where sale_state='shipped'),1,'Manuell Abgleich nachholen');
select set_config('request.jwt.claims','{"sub":"46800000-0000-4000-8000-000000000003","role":"authenticated"}',true);
select is((select count(*)::int from public.vinted_shipments),0,'Fremde Sendungen sind verborgen');
select is((select count(*)::int from public.vinted_workspace_shipping_settings),0,'Fremde Versandoptionen sind verborgen');
reset role;

-- Bestandsverkäufe mit unverändertem Chat werden beim Kontoabgleich nicht erneut geschrieben.
update public.vinted_workspace_shipping_settings set auto_fetch=false where workspace_id='46800000-0000-4000-8000-000000000011';
insert into public.marketplace_account_entries (workspace_id,connection_id,kind,external_id,body,observed_at)
select workspace_id,connection_id,'sale',n::text,
  body || jsonb_build_object('shipmentId',(n+100)::text,'shippingLabelAction',case when n=5 then 'order' else 'available' end,
    'saleState',case when n=6 then 'cancelled' else 'sold' end), now()-interval '1 day'
from public.marketplace_account_entries cross join generate_series(3,6) n
where connection_id='46800000-0000-4000-8000-000000000021' and kind='sale' and external_id='1';
insert into public.marketplace_shipping_labels(workspace_id,connection_id,external_transaction_id,external_shipment_id,title,storage_path,mime_type,byte_size)
values ('46800000-0000-4000-8000-000000000011','46800000-0000-4000-8000-000000000021','4','104','Vorhanden',
  '46800000-0000-4000-8000-000000000011/46800000-0000-4000-8000-000000000021/4.pdf','application/pdf',1234);
update public.marketplace_connections set last_synced_at=now()-interval '5 minutes' where external_account_id='468';
select is((select count(*) from public.marketplace_account_actions where external_account_id='468' and external_id in ('3','4','5','6')),0::bigint,'Abgeschalteter Abruf bleibt aus');
-- Ohne Einstellungszeile gilt wie bei der Migration der Standardabruf.
delete from public.vinted_workspace_shipping_settings where workspace_id='46800000-0000-4000-8000-000000000011';
set local role service_role;
update public.marketplace_connections set last_synced_at=now() where external_account_id='468';
update public.marketplace_connections set last_synced_at=now()+interval '5 minutes' where external_account_id='468';
reset role;
select results_eq($$select external_id,is_write,payload->>'automation' from public.marketplace_account_actions
  where external_account_id='468' and external_id in ('3','4','5','6')$$,
  $$values ('3'::text,false,'fetch'::text)$$,'Zwei Kontoabgleiche holen nur den fehlenden verfügbaren Schein einmal lesend nach');
-- Ein weiteres Konto übernimmt die Arbeitsbereichsvorgabe auch bei späterer Verbindung.
insert into public.vinted_workspace_shipping_settings(workspace_id,auto_fetch,auto_request,prefer_print)
values ('46800000-0000-4000-8000-000000000011',false,true,false);
insert into public.marketplace_connections(id,workspace_id,display_name,status,external_account_id,execution_mode)
values ('46800000-0000-4000-8000-000000000022','46800000-0000-4000-8000-000000000011','Weiteres Versandkonto','connected','469','cloud');
insert into public.marketplace_browser_profiles(workspace_id,connection_id,provider_profile_id)
values('46800000-0000-4000-8000-000000000011','46800000-0000-4000-8000-000000000022','ship_second');
insert into public.marketplace_account_entries (workspace_id,connection_id,kind,external_id,body)
select workspace_id,'46800000-0000-4000-8000-000000000022','sale',n::text,
  body || jsonb_build_object('sellerId','469','shipmentId',(n+100)::text,'shippingLabelAction',case when n=7 then 'order' else 'available' end)
from public.marketplace_account_entries cross join generate_series(7,8) n
where connection_id='46800000-0000-4000-8000-000000000021' and kind='sale' and external_id='1';
select results_eq($$select external_id,is_write from public.marketplace_account_actions where external_account_id='469'$$,
  $$values ('7'::text,true)$$,'Auch ein neues Konto übernimmt Anforderung und abgeschalteten Download');
update public.vinted_workspace_shipping_settings set auto_fetch=true where workspace_id='46800000-0000-4000-8000-000000000011';
select is((select count(*)::int from public.marketplace_account_actions where external_account_id='469' and external_id='8' and not is_write),1,'Aktivierung erfasst auch offene Verkäufe des zweiten Kontos');
-- Versandfehler müssen auch bei stummgeschalteten Verkaufsnachrichten sichtbar sein.
insert into public.team_notification_preferences(member_id,muted)
select id,array['sales'] from public.workspace_members where workspace_id='46800000-0000-4000-8000-000000000011';
update public.vinted_shipments set issue='address_missing' where seller_id='469';
update public.vinted_shipments set issue=null where seller_id='469';
update public.vinted_shipments set issue='address_missing' where seller_id='469';
select is((select count(*)::int from public.team_notifications n join public.workspace_members m on n.member_id=m.id
  where n.category='shipping' and m.user_id='46800000-0000-4000-8000-000000000001' and n.title='Absenderadresse fehlt'),2,'Eine Warnung je betroffener Sendung trotz stummer Verkäufe und Wiederholung');
update public.vinted_shipments set shipment_status='Problem gemeldet' where seller_id='468' and sale_state='shipped';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"46800000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select is((select count(*)::int from public.list_team_notifications() where category='shipping' and title='Problem gemeldet'),1,'Auch gemeldete Versandprobleme erreichen die Glocke');
select set_config('request.jwt.claims','{"sub":"46800000-0000-4000-8000-000000000003","role":"authenticated"}',true);
select is((select count(*)::int from public.list_team_notifications() where category='shipping'),0,'Keine Meldung in fremdem Arbeitsbereich');
reset role;
select * from finish();
rollback;
