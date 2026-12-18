\set ON_ERROR_STOP on
begin;
set local search_path=public,extensions;
select no_plan();
-- Ungeklärte Vinted-Sendungen werden durch genau eine passende eigene Nachricht im Verlauf bestätigt.
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
 ('36600000-0000-4000-8000-000000000001','authenticated','authenticated','message-confirm@example.test','{}','{}');
insert into public.workspaces(id,name) values('36600000-0000-4000-8000-000000000011','Versandbestätigung');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('36600000-0000-4000-8000-000000000011','36600000-0000-4000-8000-000000000001','owner');
insert into public.marketplace_connections(id,workspace_id,display_name,execution_mode,status,external_account_id) values
 ('36600000-0000-4000-8000-000000000021','36600000-0000-4000-8000-000000000011','Versand','local','connected','123');
insert into public.marketplace_account_entries(id,workspace_id,connection_id,kind,external_id,body,sort_at) values
 ('36600000-0000-4000-8000-000000000031','36600000-0000-4000-8000-000000000011','36600000-0000-4000-8000-000000000021','conversation','777','{"title":"Käuferin"}',clock_timestamp()),
 ('36600000-0000-4000-8000-000000000032','36600000-0000-4000-8000-000000000011','36600000-0000-4000-8000-000000000021','conversation','778','{"title":"Andere"}',clock_timestamp());
-- Versuch mit fester Start- und Endzeit in Sekunden ab 20:00:00.
create function pg_temp.attempt(p_id text,p_start numeric,p_end numeric,p_text text,p_image boolean,p_state text default 'outcome_unknown') returns void language sql as $$
  insert into public.marketplace_local_message_outbox(id,workspace_id,connection_id,conversation_id,external_conversation_id,external_account_id,grant_generation,requested_by,request_id,payload_hash,message_text,
    attachment_name,attachment_mime_type,attachment_base64,state,claim_token,error_code,started_at,created_at,updated_at)
  values(('36600000-0000-4000-8000-0000000001'||p_id)::uuid,'36600000-0000-4000-8000-000000000011','36600000-0000-4000-8000-000000000021','36600000-0000-4000-8000-000000000031','777','123',1,
    '36600000-0000-4000-8000-000000000001',gen_random_uuid(),repeat('0',64),p_text,case when p_image then 'bild.jpg' end,case when p_image then 'image/jpeg' end,case when p_image then '/9j/2Q==' end,
    p_state,gen_random_uuid(),case when p_state='outcome_unknown' then 'reply_unconfirmed' end,timestamptz '2026-12-17 20:00:00Z'+p_start*interval '1 second',
    timestamptz '2026-12-17 19:59:00Z',timestamptz '2026-12-17 20:00:00Z'+p_end*interval '1 second');
$$;
create function pg_temp.message(p_external text,p_at numeric,p_text text,p_image boolean,p_direction text default 'outbound',p_conversation text default '31') returns void language sql as $$
  insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,parent_id,body,sort_at)
  values('36600000-0000-4000-8000-000000000011','36600000-0000-4000-8000-000000000021','message',p_external,('36600000-0000-4000-8000-0000000000'||p_conversation)::uuid,
    jsonb_build_object('title','Message','text',p_text,'direction',p_direction,'messageType','message')
      ||case when p_image then '{"imageUrls":["https://images1.vinted.net/t/1.jpeg"]}'::jsonb else '{}'::jsonb end,
    timestamptz '2026-12-17 20:00:00Z'+p_at*interval '1 second');
$$;
create function pg_temp.outcome(p_id text) returns text language sql as $$
  select state||coalesce(':'||external_message_id,'') from public.marketplace_local_message_outbox where id=('36600000-0000-4000-8000-0000000001'||p_id)::uuid;
$$;

-- 1. Drei Bilder hintereinander, wie am 17.12.2026 gemessen: jedes erhält seine eigene Nachricht.
select pg_temp.attempt('01',46.54,50.58,'',true);
select pg_temp.attempt('02',55.10,60.67,'',true);
select pg_temp.attempt('03',65.73,69.91,'',true);
select pg_temp.message('9003',69,null,true);
select is(pg_temp.outcome('03'),'sent:9003','Das dritte Bild wird unabhängig von der Einlesereihenfolge zugeordnet');
select is(pg_temp.outcome('01'),'outcome_unknown','Ein späteres Bild bestätigt keinen früheren Versuch');
select pg_temp.message('9001',50,null,true);
select pg_temp.message('9002',60,null,true);
select is(pg_temp.outcome('01'),'sent:9001','Das erste Bild ist bestätigt');
select is(pg_temp.outcome('02'),'sent:9002','Das zweite Bild ist bestätigt');
select is((select error_code from public.marketplace_local_message_outbox where id='36600000-0000-4000-8000-000000000101'),null::text,'Die Fehlermeldung verschwindet');

-- 2. Nicht passende Nachrichten bestätigen nichts.
select pg_temp.attempt('10',200,205,'Hallo',false);
select pg_temp.message('9010',203,'Hallo',false,'inbound');
select pg_temp.message('9011',203,'Anderer Text',false);
select pg_temp.message('9012',203,'Hallo',true);
select pg_temp.message('9013',190,'Hallo',false);
select pg_temp.message('9014',230,'Hallo',false);
select pg_temp.message('9015',203,'Hallo',false,'outbound','32');
select is(pg_temp.outcome('10'),'outcome_unknown','Käufer, Text, Bild, Zeit und Gespräch müssen passen');
select pg_temp.message('9016',204,E'Hallo\r\n',false);
select is(pg_temp.outcome('10'),'sent:9016','Eine passende Textnachricht wird trotz anderer Zeilenenden bestätigt');

-- 3. Zwei mögliche Treffer bleiben ungeklärt. Das gilt auch beim Ende eines Versuchs.
select pg_temp.attempt('20',300,310,'',true,'sending');
select pg_temp.message('9020',303,null,true);
select pg_temp.message('9021',305,null,true);
update public.marketplace_local_message_outbox set state='outcome_unknown' where id='36600000-0000-4000-8000-000000000120';
select is(pg_temp.outcome('20'),'outcome_unknown','Mehrdeutige Treffer werden nicht geraten');

-- 4. Stand die Nachricht schon im Verlauf, klärt sich der Versuch direkt bei seinem Ende.
select pg_temp.attempt('30',400,405,'',true,'sending');
select pg_temp.message('9030',403,null,true);
select is(pg_temp.outcome('30'),'sending','Ein laufender Versuch bleibt unberührt');
update public.marketplace_local_message_outbox set state='outcome_unknown' where id='36600000-0000-4000-8000-000000000130';
select is(pg_temp.outcome('30'),'sent:9030','Der bereits gelesene Verlauf bestätigt den Versand sofort');

-- 5. Eine schon zugeordnete Nachricht bestätigt keinen zweiten Auftrag; fremde Vinted-Konten zählen nicht.
select pg_temp.attempt('40',400,405,'',true);
select is(public.marketplace_confirm_imported_messages('36600000-0000-4000-8000-000000000011','36600000-0000-4000-8000-000000000021','36600000-0000-4000-8000-000000000031'),0,'Jede Nachricht zählt nur einmal');
select pg_temp.attempt('50',500,505,'',true);
update public.marketplace_local_message_outbox set external_account_id='999' where id='36600000-0000-4000-8000-000000000150';
select pg_temp.message('9050',503,null,true);
select is(pg_temp.outcome('50'),'outcome_unknown','Ein Auftrag eines anderen Vinted-Kontos bleibt unberührt');

select ok(not has_function_privilege('authenticated','public.marketplace_confirm_imported_messages(uuid,uuid,uuid)','execute'),'Nutzer können keinen Versand selbst bestätigen');
select * from finish();
rollback;
