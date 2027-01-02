\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
 ('42500000-0000-4000-8000-000000000001','authenticated','authenticated','inbox-owner@example.test','{}','{}'),
 ('42500000-0000-4000-8000-000000000002','authenticated','authenticated','inbox-member@example.test','{}','{}');
insert into public.platform_operators(user_id) values ('42500000-0000-4000-8000-000000000001'),('42500000-0000-4000-8000-000000000002');
insert into public.workspaces(id,name) values ('42500000-0000-4000-8000-000000000011','Postfachtest'),('42500000-0000-4000-8000-000000000012','Fremder Workspace');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000001','owner'),
 ('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000002','member');
insert into public.marketplace_connections(id,workspace_id,display_name,status,external_account_id) values
 ('42500000-0000-4000-8000-000000000021','42500000-0000-4000-8000-000000000011','Postfachkonto','connected','90');
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,body,observed_at) values
 ('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021','conversation','700','{"title":"Testkontakt","itemImageUrl":"https://images1.vinted.net/offer.jpg","unread":true}','2026-09-30T12:00:00Z');
create function pg_temp.event(p_id text,p_conversation text default '700',p_at text default '2026-09-30T12:01:00.000Z') returns jsonb language sql as $$
 select jsonb_build_object('externalId',p_id,'externalConversationId',p_conversation,'occurredAt',p_at,'direction','inbound','source','conversation_snapshot');
$$;
create function pg_temp.apply(p_minute int,p_events jsonb,p_complete boolean default true,p_covered jsonb default '["700"]') returns integer language sql as $$
 select public.marketplace_record_message_event_batch('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021','90',
 jsonb_build_object('version',1,'observedAt',to_char('2026-09-30T12:00:00Z'::timestamptz+p_minute*interval '1 minute','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'events',p_events,'complete',p_complete,'coveredConversationIds',p_covered));
$$;
create function pg_temp.feed() returns jsonb language sql as $$select public.marketplace_read_message_notifications('42500000-0000-4000-8000-000000000011');$$;
set local role service_role;
select is(pg_temp.apply(0,jsonb_build_array(pg_temp.event('message:501','700','2026-09-30T11:59:00.000Z'))),0,'Historical first snapshot stays silent');
select is(pg_temp.apply(2,jsonb_build_array(pg_temp.event('message:501','700','2026-09-30T11:59:00.000Z'),pg_temp.event('message:502'),pg_temp.event('offer_request_message:503'))),2,'Text and proposal in already unread conversation create separate events');
select is(pg_temp.apply(2,jsonb_build_array(pg_temp.event('message:502'),pg_temp.event('offer_request_message:503'))),0,'Repeated snapshot stays idempotent');
select throws_ok($$select pg_temp.apply(3,jsonb_build_array(pg_temp.event('message:504') || '{"direction":"outbound"}'))$$,'22023',null,'Outbound events cannot enter the inbound feed');
select throws_ok($$select pg_temp.apply(3,jsonb_build_array(pg_temp.event('message:504') || '{"body":"private"}'))$$,'22023',null,'Private provider content is not accepted in event contract');
select throws_ok($$select pg_temp.apply(1,'[]')$$,'22023',null,'Stale snapshot cannot advance reference');
select is((select count(*)::int from public.marketplace_message_notifications where notified_at is not null),2,'Rejected snapshots leave no false event');
select is(pg_temp.apply(4,jsonb_build_array(pg_temp.event('message:505','701','2026-09-30T12:03:00.000Z')),false,'[]'),1,'Confirmed event for not yet imported conversation is retained');
reset role;
select is((select count(*)::int from realtime.messages where topic='workspace:42500000-0000-4000-8000-000000000011:marketplace_message_notifications' and event='message_notifications_changed' and private),1,'One private invalidation per visible event batch');
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,body,observed_at) values
 ('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021','publication','401','{"imageUrl":"https://images1.vinted.net/listing.jpg"}','2026-09-30T12:04:00Z'),
 ('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021','conversation','701','{"title":"Neuer Kontakt","itemId":"401"}','2026-09-30T12:04:00Z');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"42500000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select is(pg_temp.feed()->>'unreadCount','3','Resolved pending conversation appears in feed');
select is(pg_temp.feed()->'items'->0->>'itemImageUrl','https://images1.vinted.net/listing.jpg','Fehlendes Chatbild kommt aus dem Inserat');
select is((select entry->>'itemImageUrl' from jsonb_array_elements(pg_temp.feed()->'items') entry where entry->>'eventKind'='offer_request_message'),'https://images1.vinted.net/offer.jpg','Preisvorschlag erhält das zugehörige Chatbild');
select is(pg_temp.feed()->'items'->0->>'accountName','Postfachkonto','Feed keeps correct account');
select ok((pg_temp.feed()->'items'->0->>'conversationId') is not null,'Feed deep link uses imported conversation id');
select lives_ok($$select public.marketplace_mark_message_notifications('42500000-0000-4000-8000-000000000011',pg_temp.feed()->'items'->0->>'id')$$,'One bell item can be marked read');
select is(pg_temp.feed()->>'unreadCount','2','Marking bell only changes own feed count');
select is((select body->>'unread' from public.marketplace_account_entries where external_id='700'),'true','Bell marking preserves Vinted unread status');
select lives_ok($$select public.marketplace_mark_message_notifications('42500000-0000-4000-8000-000000000011',null,true)$$,'Clearing feed preserves known identifiers');
select is(jsonb_array_length(pg_temp.feed()->'items'),0,'Cleared feed is empty');
select throws_ok($$delete from public.marketplace_message_notifications$$,'42501',null,'Browser cannot delete event reference');
select throws_ok($$select public.marketplace_read_message_notifications('42500000-0000-4000-8000-000000000012')$$,'42501',null,'Foreign workspace feed is denied');
select set_config('request.jwt.claims','{"sub":"42500000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select throws_ok($$select pg_temp.feed()$$,'42501',null,'Ordinary workspace member cannot read private conversations');
reset role;
set local role service_role;
select is(pg_temp.apply(5,jsonb_build_array(pg_temp.event('message:502'))),0,'Cleared event never returns on repeated provider response');
select throws_ok($$select public.marketplace_record_message_event_batch('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021','91','{}')$$,'42501',null,'Foreign account identity is denied');
select is(pg_temp.apply(6,jsonb_build_array(pg_temp.event('message:506','702','2026-09-30T11:00:00.000Z')),false,'[]'),0,'Later historical pages stay silent after the first reference');
reset role;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"42500000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select is(public.marketplace_read_message_notification_settings('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021')->>'enabled','true','Existing accounts keep message notifications enabled by default');
select is(public.marketplace_read_message_notification_settings('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021')->>'version','0','Absent setting starts with version zero');
select is(public.marketplace_set_message_notification_settings('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021',false,0)->>'enabled','false','Owner can disable future message notifications');
select throws_ok($$select public.marketplace_set_message_notification_settings('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021',true,0)$$,'40001',null,'Stale settings cannot overwrite a newer choice');
select throws_ok($$update public.marketplace_message_notification_settings set enabled=true$$,'42501',null,'Browser cannot bypass the controlled settings write');
select throws_ok($$select public.marketplace_read_message_notification_settings('42500000-0000-4000-8000-000000000012','42500000-0000-4000-8000-000000000021')$$,'42501',null,'Foreign workspace cannot read message settings');
select set_config('request.jwt.claims','{"sub":"42500000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select throws_ok($$select public.marketplace_set_message_notification_settings('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021',true,1)$$,'42501',null,'Ordinary members cannot change private inbox notifications');
reset role;
set local role service_role;
select is(pg_temp.apply(8,jsonb_build_array(pg_temp.event('message:507','700','2026-09-30T12:07:00.000Z'))),0,'Disabled setting suppresses new inbox and push notifications');
select ok(exists(select 1 from public.marketplace_message_notifications where external_event_id='message:507' and notified_at is null),'Disabled notifications still retain their event identity');
reset role;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"42500000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select is(public.marketplace_set_message_notification_settings('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021',true,1)->>'version','2','Reactivation advances the settings revision');
select is(public.marketplace_set_message_notification_settings('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021',true,2)->>'version','2','Unchanged setting keeps its revision');
reset role;
-- Nur die Test-Zeitgrenze zurücksetzen, damit die vorhandene synthetische Historie deterministisch bleibt.
update public.marketplace_message_notification_settings set enabled_since='2026-09-30T12:09:00Z',
  category_enabled_since=(select jsonb_object_agg(key,to_jsonb(extract(epoch from '2026-09-30T12:09:00Z'::timestamptz)))
    from jsonb_each(categories) where key<>'feedback')
  where connection_id='42500000-0000-4000-8000-000000000021';
set local role service_role;
select is(pg_temp.apply(11,jsonb_build_array(pg_temp.event('message:508','700','2026-09-30T12:10:00.000Z'))),1,'New event after reactivation is notified');
select is(pg_temp.apply(12,jsonb_build_array(pg_temp.event('message:509','700','2026-09-30T12:08:00.000Z'))),0,'Delayed history from the pause is not notified after reactivation');
select is(pg_temp.apply(13,jsonb_build_array(pg_temp.event('message:507','700','2026-09-30T12:07:00.000Z'))),0,'Previously observed paused event is never replayed');
select is(pg_temp.apply(15,jsonb_build_array(
  pg_temp.event('payment_message:701','700','2026-09-30T12:14:00.000Z'),
  pg_temp.event('action_message:702','700','2026-09-30T12:14:00.000Z'),
  pg_temp.event('status_message:event:'||repeat('a',64),'700','2026-09-30T12:14:00.000Z')
)),3,'Purchase, action and status inbox events share the message notification setting');
select is(pg_temp.apply(16,jsonb_build_array(pg_temp.event('status_message:event:'||repeat('a',64),'700','2026-09-30T12:14:00.000Z'))),0,'Stable synthetic system event identifiers remain idempotent');
select throws_ok($$select pg_temp.apply(17,jsonb_build_array(pg_temp.event('payment_message:event:invalid')))$$,'22023',null,'Malformed system event references are rejected');
-- Vinted ersetzt nach dem Versandschein die Aktionsmeldung „Verkauft (vor dem …)“ durch eine Statusmeldung „Verkauft“.
select is(pg_temp.apply(18,jsonb_build_array(pg_temp.event('action_message:event:'||repeat('b',64),'700','2026-09-30T12:17:00.000Z') || '{"notificationKind":"sale_sold"}')),1,'A sale stage is notified once');
select is(pg_temp.apply(19,jsonb_build_array(
  pg_temp.event('status_message:event:'||repeat('c',64),'700','2026-09-30T12:17:00.000Z') || '{"notificationKind":"sale_sold"}',
  pg_temp.event('action_message:event:'||repeat('d',64),'700','2026-09-30T12:19:00.000Z') || '{"notificationKind":"shipping_label_ready"}'
)),1,'A replaced sale message stays silent while the new shipping label stage is notified');
select is((select count(*)::int from public.marketplace_message_notifications where notification_kind='sale_sold'),2,'The replaced sale message is still recorded');
select is(pg_temp.apply(19,jsonb_build_array(pg_temp.event('status_message:event:'||repeat('3',64),'700','2026-09-30T12:01:00.000Z') || '{"notificationKind":"order_completed"}')),0,'A stage from before the reference stays silent');
select is(pg_temp.apply(19,jsonb_build_array(pg_temp.event('action_message:event:'||repeat('4',64),'700','2026-09-30T12:18:00.000Z') || '{"notificationKind":"order_completed"}')),1,'A silently recorded earlier stage does not suppress the first notified one');
select is(pg_temp.apply(20,jsonb_build_array(
  pg_temp.event('status_message:event:'||repeat('e',64),'700','2026-09-30T12:20:00.000Z') || '{"notificationKind":"delivered"}',
  pg_temp.event('action_message:event:'||repeat('f',64),'700','2026-09-30T12:20:00.000Z') || '{"notificationKind":"delivered"}',
  pg_temp.event('status_message:event:'||repeat('1',64),'700','2026-09-30T12:20:00.000Z') || '{"notificationKind":"other_status"}',
  pg_temp.event('action_message:event:'||repeat('2',64),'700','2026-09-30T12:20:00.000Z') || '{"notificationKind":"other_status"}'
)),3,'Repeated one-time stages in one snapshot notify once while other status messages stay separate');
savepoint repeated_vinted_status;
select is(pg_temp.apply(20,jsonb_build_array(
  pg_temp.event('status_message:711','700','2026-09-30T12:19:00.000Z') || '{"notificationKind":"transaction_cancelled"}',
  pg_temp.event('action_message:712','700','2026-09-30T12:19:02.000Z') || '{"notificationKind":"order_cancelled"}'
)),1,'Stornierung und Transaktionsabbruch sind ein Schritt');
select is(pg_temp.apply(20,jsonb_build_array(
  pg_temp.event('status_message:713','700','2026-09-30T12:19:03.000Z') || '{"notificationKind":"order_cancelled"}',
  pg_temp.event('status_message:714','700','2026-09-30T12:19:04.000Z') || '{"notificationKind":"refund_accepted"}'
)),1,'Späterer Abbruch bleibt still, Erstattung wird gemeldet');
select is(pg_temp.apply(20,jsonb_build_array(
  pg_temp.event('action_message:715','700','2026-09-30T12:19:04.000Z') || '{"notificationKind":"refund_accepted"}',
  pg_temp.event('action_message:716','700','2026-09-30T12:19:05.000Z') || '{"notificationKind":"refund_accepted"}'
)),1,'Geänderte Kennung verdoppelt keine Erstattung, weitere Erstattungen bleiben sichtbar');
rollback to repeated_vinted_status;
savepoint rejected_buyer_offer;
select throws_ok($$select pg_temp.apply(21,jsonb_build_array(pg_temp.event('offer_rejected:815') || '{"notificationKind":"offer_rejected"}'))$$,'22023',null,'Die Ablehnung kann nicht über einen erfundenen Eingang gemeldet werden');
reset role;
insert into public.marketplace_browser_sessions(public_id,workspace_id,connection_id,started_by,provider_profile_id,expires_at)
 values ('42500000-0000-4000-8000-000000000031','42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021','42500000-0000-4000-8000-000000000001','test-profile',now()+interval '1 hour');
-- Eine Antwort verändert nur den Status. Die Angebotszeit bleibt vor dem ersten Postfachabgleich.
create function pg_temp.sync_offers(p_minute int,p_status text,p_second_status text default '10',p_third_status text default 'pending') returns jsonb language sql as $$
 with snapshot as (
   select to_char('2026-09-30T12:00:00Z'::timestamptz+p_minute*interval '1 minute','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as observed,
     '2026-09-30T11:50:00Z' as sent
 )
 select public.marketplace_apply_vinted_import('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021',
   '42500000-0000-4000-8000-000000000031','42500000-0000-4000-8000-000000000001',jsonb_build_object(
   'identity','{"id":"90"}'::jsonb,'observedAt',observed,
   'areas','{"profile":{"status":"complete"},"publications":{"status":"partial"},"conversations":{"status":"partial"},"messages":{"status":"partial"},"sales":{"status":"partial"},"feedback":{"status":"complete"}}'::jsonb,
   'inboxEvents',jsonb_build_object('version',1,'observedAt',observed,'events','[]'::jsonb,'complete',false,'coveredConversationIds','["711","712"]'::jsonb),
   'entries','[
     {"kind":"profile","externalId":"90","sortAt":"2026-09-30T12:00:00Z","body":{"feedbacks":[]}},
     {"kind":"conversation","externalId":"711","sortAt":"2026-09-30T11:50:00Z","body":{"title":"Verkäufer","buyerConversationId":"711","partnerId":"91","itemId":"503"}},
     {"kind":"conversation","externalId":"712","sortAt":"2026-09-30T11:50:00Z","body":{"title":"Käufer"}}
   ]'::jsonb || (select jsonb_agg(jsonb_build_object(
     'kind','message','externalId',id,'parentExternalId',chat,'sortAt',sent,
     'body',jsonb_build_object('direction',direction,'messageType',kind,'offerStatus',status)))
     from (values
       ('811','711','outbound','offer_request_message','rejected'),
       ('812','711','inbound','offer_request_message',p_status),
       ('813','712','outbound','offer_request_message',p_status),
       ('814','711','unknown','offer_request_message',p_status),
       ('815','711','outbound','offer_request_message',p_status),
       ('816','711','outbound','offer_message',p_second_status),
       ('817','711','outbound','offer_message',p_third_status)
     ) offers(id,chat,direction,kind,status)))) from snapshot;
$$;
set local role service_role;
select is(pg_temp.sync_offers(21,'pending')->>'message','7','Der Erstimport enthält historische, eigene und fremde Vorschläge');
select is((select count(*)::int from public.marketplace_message_notifications where notification_kind='offer_rejected'),0,'Keine Meldung für Historie und offene Vorschläge');
savepoint missing_baseline;
delete from public.marketplace_message_notification_baselines where connection_id='42500000-0000-4000-8000-000000000021';
select is(pg_temp.sync_offers(22,'rejected')->>'message','7','Der Import kann auch ohne bisherigen Zeitbezug starten');
select ok(not exists(select 1 from public.marketplace_message_notifications where notification_kind='offer_rejected' and notified_at is not null),'Ohne erste Kontobeobachtung bleibt die Ablehnung stumm');
rollback to missing_baseline;
select is(pg_temp.sync_offers(22,'rejected')->>'message','7','Eine Ablehnung kommt ohne zusätzliche Nachricht an');
select is((select count(*)::int from public.marketplace_message_notifications where notification_kind='offer_rejected'),1,'Nur das eigene Angebot im bestätigten Käuferchat zählt');
select ok(exists(select 1 from public.marketplace_message_notifications n
  join public.web_push_events e on e.source_key='vinted-message:'||n.id
  where n.external_event_id='offer_rejected:815' and n.external_conversation_id='711' and n.external_account_id='90'
    and n.notified_at='2026-09-30T12:22:00Z' and e.payload->>'title'='Preisvorschlag abgelehnt'
    and e.payload#>>'{target,conversationId}'=n.conversation_id::text),'Ein neutraler Push verweist zum richtigen Gespräch und nutzt die Beobachtungszeit');
select is(pg_temp.sync_offers(23,'rejected','30')->>'message','7','Auch der numerische Status des zweiten Vorschlags wird synchronisiert');
select is(pg_temp.sync_offers(24,'pending')->>'message','7','Vinted kann den offenen Zwischenstand erneut liefern');
select is(pg_temp.sync_offers(25,'declined','30')->>'message','7','Wiederholte Ablehnungen bleiben demselben Vorschlag zugeordnet');
select is((select count(*)::int from public.marketplace_message_notifications where notification_kind='offer_rejected' and notified_at is not null),2,'Pro eigenem Vorschlag im selben Chat entsteht nur eine Meldung');
set local role authenticated;
select is(pg_temp.feed()#>>'{items,0,eventKind}','offer_rejected','Der Käufer sieht die Ablehnung im Benachrichtigungsfeed');
reset role;
update public.marketplace_message_notification_settings set categories=categories || '{"offers":false}' where connection_id='42500000-0000-4000-8000-000000000021';
set local role service_role;
select is(pg_temp.sync_offers(26,'declined','30','rejected')->>'message','7','Auch bei abgeschalteter Angebotskategorie läuft der Abgleich weiter');
select ok(exists(select 1 from public.marketplace_message_notifications n where n.external_event_id='offer_rejected:817' and n.notified_at is null
  and not exists(select 1 from public.web_push_events e where e.source_key='vinted-message:'||n.id)),'Bei abgeschalteten Angeboten bleibt auch die Ablehnung stumm');
rollback to rejected_buyer_offer;
select throws_ok($$select pg_temp.apply(17,jsonb_build_array(pg_temp.event('unknown_message:703')))$$,'22023',null,'Unverified provider event types stay excluded');
create function pg_temp.capacity_batch(p_events int default 2000,p_covered int default 10) returns jsonb language sql as $$
 select jsonb_build_object('version',1,'observedAt','2026-09-30T12:20:00.000Z','complete',true,
 'coveredConversationIds',(select coalesce(jsonb_agg('9'||lpad(n::text,31,'0')),'[]'::jsonb) from generate_series(1,p_covered) n),
 'events',(select coalesce(jsonb_agg(pg_temp.event('offer_request_message:9'||lpad(n::text,31,'0'),'9'||lpad(((n-1)/200+1)::text,31,'0'),'2026-09-30T12:19:00.000Z')),'[]'::jsonb) from generate_series(1,p_events) n));
$$;
select is(octet_length(pg_temp.capacity_batch()::text),474474,'Maximum canonical batch including JSONB whitespace has a fixed bounded size');
select cmp_ok(octet_length(pg_temp.capacity_batch()::text),'<',768*1024,'Maximum legacy batch stays below the explicit 768 KiB SQL limit');
select is(public.marketplace_record_message_event_batch('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021','90',pg_temp.capacity_batch()),2000,'Ten complete conversations retain all two thousand message events');
select throws_ok($$select public.marketplace_record_message_event_batch('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021','90',pg_temp.capacity_batch(0,11))$$,'22023',null,'An eleventh covered conversation is rejected');
select throws_ok($$select public.marketplace_record_message_event_batch('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021','90',pg_temp.capacity_batch(2001))$$,'22023',null,'A two thousand first event is rejected');
select throws_ok($$select public.marketplace_record_message_event_batch('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021','90',jsonb_set(pg_temp.capacity_batch(0),'{observedAt}',to_jsonb(repeat('x',768*1024))))$$,'22023',null,'Oversized event bytes are rejected');
create function pg_temp.classified_capacity_batch() returns jsonb language sql as $$
 select jsonb_set(pg_temp.capacity_batch(),'{events}',(select jsonb_agg(
   pg_temp.event('payment_message:event:'||lpad(to_hex(n),64,'0'),'9'||lpad(((n-1)/200+1)::text,31,'0'),'2026-09-30T12:19:00.000Z')
   || jsonb_build_object('notificationKind','transaction_cancelled')) from generate_series(1,2000) n));
$$;
select cmp_ok(octet_length(pg_temp.classified_capacity_batch()::text),'>',512*1024,'Classified 2000-event batch would exceed the previous SQL limit');
select cmp_ok(octet_length(pg_temp.classified_capacity_batch()::text),'<',768*1024,'Classified 2000-event batch stays within the checked SQL limit');
select lives_ok($$select public.marketplace_record_message_event_batch('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021','90',pg_temp.classified_capacity_batch())$$,'Ten full classified conversations pass through the real SQL boundary');
select is((select count(*)::integer from public.marketplace_message_notifications where notification_kind='transaction_cancelled'),2000,'No classified source identifiers are truncated');
select is((select count(*)::int from public.marketplace_message_notifications where length(external_event_id)=54),2000,'Rejected overflows preserve the complete accepted event set');
reset role;
update public.marketplace_connections set execution_mode='local' where id='42500000-0000-4000-8000-000000000021';
insert into public.marketplace_local_extension_grants(workspace_id,connection_id,approved_by,token_hash,external_account_id,expires_at,messages_read) values
 ('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021','42500000-0000-4000-8000-000000000001',repeat('a',64),'90',clock_timestamp()+interval '1 hour',true);
create function pg_temp.local_batch() returns jsonb language sql as $$
 select jsonb_build_object('identity',jsonb_build_object('id','90'),'mode','latest','observedAt',to_char(current_timestamp at time zone 'utc','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'page',1,'nextPage',1,'conversationsComplete',false,
 'entries','[{"kind":"conversation","externalId":"703","sortAt":"2026-09-30T12:07:00Z","body":{"title":"Test","text":null,"occurredAt":"2026-09-30T12:07:00Z","sourceUpdatedAt":"2026-09-30T12:07:00Z","detailCheckedAt":null,"unread":true,"imageUrl":null}}]'::jsonb,
 'inboxEvents',jsonb_build_object('version',2,'observedAt',to_char(current_timestamp at time zone 'utc','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'events','[]'::jsonb,'complete',true,'coveredConversationIds','[]'::jsonb));
$$;
create function pg_temp.local_capacity_batch(p_events int default 2000,p_covered int default 10) returns jsonb language sql as $$
 with input as (select jsonb_set(pg_temp.local_batch(),'{observedAt}',to_jsonb(to_char((current_timestamp at time zone 'utc')+interval '1 millisecond','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))) as batch)
 select jsonb_set(batch,'{inboxEvents}',jsonb_set(pg_temp.capacity_batch(p_events,p_covered),'{observedAt}',batch->'observedAt')) from input;
$$;
set local role service_role;
select throws_ok($$select public.marketplace_import_local_inbox('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021',repeat('a',64),pg_temp.local_batch())$$,'22023',null,'Invalid event contract rolls back local import');
select ok(not exists(select 1 from public.marketplace_account_entries where external_id='703'),'Failed event import leaves no conversation writes');
select throws_ok($$select public.marketplace_import_local_inbox('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021',repeat('a',64),pg_temp.local_capacity_batch(2001))$$,'22023','Ungültige Nachrichteneingänge','Event count overflow rolls back the complete local import');
select throws_ok($$select public.marketplace_import_local_inbox('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021',repeat('a',64),pg_temp.local_capacity_batch(0,11))$$,'22023','Ungültige Nachrichteneingänge','Conversation count overflow rolls back the complete local import');
select throws_ok($$select public.marketplace_import_local_inbox('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021',repeat('a',64),jsonb_set(pg_temp.local_capacity_batch(1),'{inboxEvents,events,0,externalId}',to_jsonb(repeat('x',512*1024))))$$,'22023','Ungültiger Inboximport','Byte overflow is rejected before any local import writes');
select ok(not exists(select 1 from public.marketplace_account_entries where external_id='703'),'Every capacity failure leaves no conversation writes');
select lives_ok($$select public.marketplace_import_local_inbox('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021',repeat('a',64),jsonb_set(pg_temp.local_batch(),'{inboxEvents,version}','1'))$$,'Version one shares the existing atomic local import');
select lives_ok($$select public.marketplace_import_local_inbox('42500000-0000-4000-8000-000000000011','42500000-0000-4000-8000-000000000021',repeat('a',64),pg_temp.local_capacity_batch())$$,'The complete local import accepts ten conversations and two thousand events');
select * from finish();
rollback;
