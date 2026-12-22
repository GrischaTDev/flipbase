\set ON_ERROR_STOP on
begin;
set local search_path=public,extensions;
select no_plan();
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
 ('57a00000-0000-4000-8000-000000000001','authenticated','authenticated','lanes-owner@example.test','{}','{}');
insert into public.platform_operators(user_id) values('57a00000-0000-4000-8000-000000000001');
insert into public.workspaces(id,name) values('57a00000-0000-4000-8000-000000000011','Plätze');
insert into public.workspace_members(workspace_id,user_id,role) values('57a00000-0000-4000-8000-000000000011','57a00000-0000-4000-8000-000000000001','owner');
-- Konten 1 und 2 teilen sich eine IP, 3 bis 6 haben je eine eigene, Konto 7 hat keine hinterlegte.
insert into public.marketplace_connections(id,workspace_id,display_name,status,execution_mode,external_account_id)
  select ('57a00000-0000-4000-8000-00000000002'||n)::uuid,'57a00000-0000-4000-8000-000000000011','Konto '||n,'connected','cloud','57a'||n from generate_series(1,7) n;
insert into public.marketplace_browser_profiles(workspace_id,connection_id,provider_profile_id)
  select '57a00000-0000-4000-8000-000000000011',('57a00000-0000-4000-8000-00000000002'||n)::uuid,'lanes-profile-'||n from generate_series(1,7) n;
insert into public.marketplace_cloud_pool_members(user_id,capacity) values('57a00000-0000-4000-8000-000000000001',2);
insert into public.marketplace_cloud_ips(network_id,exit_ip_fingerprint,order_reference,country_code,expires_at,enabled,verified_at)
  select 'lanes-'||n,md5('lanes'||n)||md5('lanes'||n),'lanes-'||n,'DE',now()+interval '60 days',true,now() from generate_series(1,6) n;
insert into public.marketplace_cloud_setups(workspace_id,connection_id,requested_by,request_id,is_new_connection,state,cloud_ip_id,provider_profile_id)
  select '57a00000-0000-4000-8000-000000000011',('57a00000-0000-4000-8000-00000000002'||n)::uuid,'57a00000-0000-4000-8000-000000000001',gen_random_uuid(),true,'completed',
    (select id from public.marketplace_cloud_ips where network_id='lanes-'||case n when 2 then 1 else n end),'chromium_'||gen_random_uuid() from generate_series(1,6) n;

create function pg_temp.add(p_account integer,p_kind text,p_is_write boolean default false) returns void language sql as $$
  insert into public.marketplace_account_actions(workspace_id,connection_id,requested_by,request_id,request_hash,kind,payload,provider_profile_id,external_account_id,is_write)
  values('57a00000-0000-4000-8000-000000000011',('57a00000-0000-4000-8000-00000000002'||p_account)::uuid,'57a00000-0000-4000-8000-000000000001',
    gen_random_uuid(),repeat('a',64),p_kind,'{}','lanes-profile-'||p_account,'57a'||p_account,p_is_write);
$$;
create function pg_temp.sync(p_account integer) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims','{"sub":"57a00000-0000-4000-8000-000000000001","role":"authenticated"}',true);
  perform public.marketplace_sync_enqueue('57a00000-0000-4000-8000-000000000011',('57a00000-0000-4000-8000-00000000002'||p_account)::uuid);
end;
$$;
-- Nennt das Konto des nächsten begonnenen Auftrags und ob er sofort einen Chrome-Platz belegt.
create function pg_temp.claim() returns text language plpgsql as $$
declare v_last bigint:=coalesce((select max(id) from public.marketplace_browser_sessions),0);
begin
  if public.marketplace_browser_work_claim('57a00000-0000-4000-8000-000000000041',1,gen_random_uuid(),true)->'claim' is null then return null; end if;
  return (select right(connection_id::text,1)||case when uses_chrome then ' chrome' else ' direkt' end from public.marketplace_browser_sessions where id>v_last);
end;
$$;
create function pg_temp.request(p_account integer,p_epoch bigint default 1) returns text language sql as $$
  select public.marketplace_browser_session_request_chrome(public_id,'57a00000-0000-4000-8000-000000000041',p_epoch) from public.marketplace_browser_sessions
    where connection_id=('57a00000-0000-4000-8000-00000000002'||p_account)::uuid order by id desc limit 1;
$$;
create function pg_temp.close(p_account integer) returns void language sql as $$
  update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp()
    where connection_id=('57a00000-0000-4000-8000-00000000002'||p_account)::uuid and state='active';
$$;

select ok(not has_function_privilege(r,f,'execute'),r||' darf '||f||' nicht aufrufen') from unnest(array['anon','authenticated']) r,
  unnest(array['public.marketplace_connection_ip_ids(uuid,uuid)','public.marketplace_browser_job_reads_directly(text,text,uuid,uuid)',
    'public.marketplace_browser_slot_status(uuid,uuid,boolean)','public.marketplace_browser_session_request_chrome(uuid,uuid,bigint)']) f;
select public.marketplace_worker_claim('57a00000-0000-4000-8000-000000000041');
select public.marketplace_browser_capacity_report('57a00000-0000-4000-8000-000000000041',1,1);

-- Ein laufender IP-Wechsel belegt beide Adressen.
update public.marketplace_cloud_setups set move_target_id=(select id from public.marketplace_cloud_ips where network_id='lanes-2') where connection_id='57a00000-0000-4000-8000-000000000021';
select is(cardinality(public.marketplace_connection_ip_ids('57a00000-0000-4000-8000-000000000011','57a00000-0000-4000-8000-000000000021')),2,'Während eines Wechsels gelten alte und neue IP als belegt');
update public.marketplace_cloud_setups set move_target_id=null where connection_id='57a00000-0000-4000-8000-000000000021';

select pg_temp.add(6,'listing_state_read');
select is(pg_temp.claim(),'6 direkt','Die Inseratprüfung liest über die Konto-IP ohne Chrome');
select pg_temp.close(6);
update public.marketplace_account_actions set state='succeeded',finished_at=clock_timestamp() where kind='listing_state_read';

-- Versand liest und bestellt ohne Chrome, auch beim Nachprüfen einer unklaren Bestellung.
select pg_temp.add(6,'shipping_label_request',false);
select is(pg_temp.claim(),'6 direkt','Versandscheinabruf reserviert keinen Chrome-Platz');
select pg_temp.close(6);
update public.marketplace_account_actions set state='succeeded',finished_at=clock_timestamp() where kind='shipping_label_request';
select pg_temp.add(6,'shipping_label_request',true);
select is(pg_temp.claim(),'6 direkt','Auch die Anforderung belegt nur einen Direktplatz');
select pg_temp.close(6);
update public.marketplace_account_actions set state='succeeded',finished_at=clock_timestamp() where kind='shipping_label_request';
insert into public.marketplace_account_actions(workspace_id,connection_id,requested_by,request_id,request_hash,kind,payload,provider_profile_id,external_account_id,is_write,reconciliation_action_id)
  select workspace_id,connection_id,requested_by,gen_random_uuid(),repeat('a',64),'outcome_reconcile','{}',provider_profile_id,external_account_id,false,public_id
  from public.marketplace_account_actions where kind='shipping_label_request' and is_write;
select ok((select public.marketplace_browser_job_reads_directly('account_action',public_id::text,workspace_id,connection_id) from public.marketplace_account_actions where kind='outcome_reconcile'),'Nachprüfung eines Versandscheins reserviert keinen Chrome-Platz');
update public.marketplace_account_actions set state='cancelled',finished_at=clock_timestamp() where kind='outcome_reconcile';

-- Ein Chat überholt keine frühere Änderung am selben Konto.
select pg_temp.add(6,'profile_details_save',true);
select pg_temp.add(6,'conversations_read');
select is((select kind from public.marketplace_account_actions where public_id=(public.marketplace_browser_next_work()->>'jobId')::uuid),'profile_details_save','Frühere Änderung am selben Konto bleibt vor dem Chat');
update public.marketplace_account_actions set state='cancelled',finished_at=clock_timestamp() where state='queued';

select pg_temp.sync(n) from generate_series(1,5) n;
select is(pg_temp.claim(),'1 direkt','Abgleich beginnt ohne Chrome-Platz');
select is(pg_temp.claim(),'3 direkt','Konto 2 wartet auf dieselbe IP, ein Konto mit eigener IP läuft gleichzeitig');
select pg_temp.add(6,'conversations_read');
select is(pg_temp.claim(),'6 direkt','Geöffneter Chat kommt vor früher wartenden Abgleichen');
select is(pg_temp.claim(),'4 direkt','Vierter direkter Leseauftrag läuft');
select is(pg_temp.claim(),null,'Mehr als vier direkte Leseaufträge laufen nicht gleichzeitig');
select pg_temp.add(7,'conversations_read');
select is(pg_temp.claim(),'7 chrome','Chrome-Platz bleibt frei; ohne hinterlegte IP liest auch ein Chat mit Chrome');

select is(pg_temp.request(1),'waiting','Belegter Chrome-Platz lässt den Leseauftrag warten');
select is(pg_temp.request(3),'waiting','Zweiter Leseauftrag wartet ebenfalls');
select is(pg_temp.request(1,2),'ended','Fremde Laufzeit erhält keinen Chrome-Platz');
select pg_temp.close(7);
select pg_temp.add(7,'profile_details_read');
select is(pg_temp.claim(),null,'Neuer Chrome-Auftrag zieht nicht an wartenden Leseaufträgen vorbei');
select is(pg_temp.request(3),'waiting','Später angeforderte Plätze warten auf den früheren');
select is(pg_temp.request(1),'granted','Frei gewordener Platz geht an die früheste Anforderung');
select is(pg_temp.request(1),'granted','Wiederholte Anfrage bleibt ohne Folgen');
select is((select count(*)::integer from public.marketplace_browser_sessions where state='active' and uses_chrome),1,'Nie laufen zwei Chrome bei einem Platz');

update public.marketplace_operations set authorization_kind='scheduled_read' where connection_id='57a00000-0000-4000-8000-000000000025' and state='queued';
select isnt(pg_temp.claim(),'5 direkt','Planmäßiger Abgleich beginnt nicht, solange ein Leseauftrag auf Chrome wartet');
select pg_temp.close(1);
select is(pg_temp.request(1),'ended','Beendete Sitzung erhält keinen Platz');
select is(pg_temp.request(3),'granted','Danach ist der nächste wartende Leseauftrag an der Reihe');
select is(pg_temp.claim(),'2 direkt','Nach dem Ende von Konto 1 ist dessen IP für Konto 2 frei');
select pg_temp.close(3);
select is(pg_temp.claim(),'7 chrome','Danach läuft der wartende Chrome-Auftrag');
select * from finish();
rollback;
