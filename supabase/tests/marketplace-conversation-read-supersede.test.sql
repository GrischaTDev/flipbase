\set ON_ERROR_STOP on
begin;
set local search_path=public,extensions;
select no_plan();
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
 ('57900000-0000-4000-8000-000000000001','authenticated','authenticated','read-owner@example.test','{}','{}'),
 ('57900000-0000-4000-8000-000000000002','authenticated','authenticated','read-other@example.test','{}','{}');
insert into public.workspaces(id,name) values('57900000-0000-4000-8000-000000000011','Chats');
insert into public.marketplace_connections(id,workspace_id,display_name,status,execution_mode,external_account_id) values
 ('57900000-0000-4000-8000-000000000021','57900000-0000-4000-8000-000000000011','A','connected','cloud','5791'),
 ('57900000-0000-4000-8000-000000000022','57900000-0000-4000-8000-000000000011','B','connected','cloud','5792');
insert into public.marketplace_browser_profiles(workspace_id,connection_id,provider_profile_id) values
 ('57900000-0000-4000-8000-000000000011','57900000-0000-4000-8000-000000000021','read-profile-a'),
 ('57900000-0000-4000-8000-000000000011','57900000-0000-4000-8000-000000000022','read-profile-b');
create function pg_temp.add(p_number integer,p_user integer,p_account integer,p_kind text default 'conversations_read') returns void language sql as $$
  insert into public.marketplace_account_actions(workspace_id,connection_id,requested_by,request_id,request_hash,kind,payload,provider_profile_id,is_write)
  values('57900000-0000-4000-8000-000000000011',('57900000-0000-4000-8000-0000000000'||p_account)::uuid,
    ('57900000-0000-4000-8000-00000000000'||p_user)::uuid,('57900000-0000-4000-8001-'||lpad(p_number::text,12,'0'))::uuid,repeat('a',64),p_kind,'{}',
    case p_account when 21 then 'read-profile-a' else 'read-profile-b' end,false);
$$;
create function pg_temp.state(p_number integer) returns text language sql as $$
  select state||coalesce(':'||error_code,'') from public.marketplace_account_actions where request_id=('57900000-0000-4000-8001-'||lpad(p_number::text,12,'0'))::uuid;
$$;
select pg_temp.add(1,2,21);
select pg_temp.add(2,1,21,'profile_details_read');
select pg_temp.add(n,1,21) from generate_series(3,40) n;
select is(pg_temp.state(40),'queued','Der zuletzt geöffnete Chat wartet');
select is((select count(*)::integer from public.marketplace_account_actions where requested_by='57900000-0000-4000-8000-000000000001' and kind='conversations_read' and state='queued'),1,'Schnelles Wechseln hinterlässt genau einen wartenden Abruf');
select is(pg_temp.state(39),'cancelled:superseded','Ältere wartende Abrufe sind ersetzt');
select is(pg_temp.state(1),'queued','Der Abruf einer anderen Person bleibt erhalten');
select is(pg_temp.state(2),'queued','Andere Aufträge bleiben erhalten');
select pg_temp.add(41,1,22);
select is(pg_temp.state(40),'cancelled:superseded','Auch der Wechsel zu einem anderen Konto ersetzt den Abruf');
select pg_temp.add(42,1,22,'profile_details_read');
select is(pg_temp.state(41),'queued','Ein anderer Auftrag ersetzt keinen Chatabruf');
select ok(not has_function_privilege('authenticated','public.marketplace_supersede_conversation_reads()','execute'),'Die Funktion ist nicht direkt aufrufbar');
select * from finish();
rollback;
