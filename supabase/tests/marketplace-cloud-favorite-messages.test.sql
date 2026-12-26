\set ON_ERROR_STOP on
begin;
\ir .generated/vinted_cloud_transport.sql.inc
set local search_path=public,extensions;
select no_plan();
select has_table('public','marketplace_cloud_message_permissions','Cloud permissions are separate from read schedules');
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
 ('38500000-0000-4000-8000-000000000001','authenticated','authenticated','cloud-message-owner@example.test','{}','{}'),
 ('38500000-0000-4000-8000-000000000002','authenticated','authenticated','cloud-message-other@example.test','{}','{}');
insert into public.platform_operators(user_id) values('38500000-0000-4000-8000-000000000001');
insert into public.workspaces(id,name) values('38500000-0000-4000-8000-000000000011','Cloud messages');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000001','owner');
insert into public.marketplace_connections(id,workspace_id,display_name,execution_mode,status,external_account_id) values
 ('38500000-0000-4000-8000-000000000021','38500000-0000-4000-8000-000000000011','Cloud messages','cloud','connected','123');
insert into public.marketplace_browser_profiles(workspace_id,connection_id,provider_profile_id) values
 ('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000021','cloud-message-profile');
insert into public.marketplace_connections(id,workspace_id,display_name,execution_mode,status,external_account_id) values
 ('38500000-0000-4000-8000-000000000022','38500000-0000-4000-8000-000000000011','Neuer manueller Auftrag','cloud','connected','124');
insert into public.marketplace_browser_profiles(workspace_id,connection_id,provider_profile_id) values
 ('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000022','cloud-favorite-fairness-profile');
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,body) values
 ('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000022','profile','124','{}');
create temporary table favorite_fairness_context(body jsonb);
grant all on favorite_fairness_context to authenticated,service_role;
insert into public.marketplace_account_entries(id,workspace_id,connection_id,kind,external_id,body,sort_at) values
 ('38500000-0000-4000-8000-000000000031','38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000021','conversation','777','{"title":"Buyer"}',clock_timestamp());
create function pg_temp.config() returns jsonb language sql as $$ select '{"templates":["Danke für Dein Interesse an {article}! Du bekommst {discountPercent} Rabatt."],"delayMinutes":0,"timezone":"Europe/Berlin","rules":[],"offer":{"type":"percentage","value":10}}'::jsonb; $$;
select set_config('request.jwt.claim.sub','38500000-0000-4000-8000-000000000001',true);
set local role authenticated;
select is(public.marketplace_read_favorite_messages('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000021')->>'enabled','false','Cloud favorites disabled initially');
select throws_ok($$select public.marketplace_save_favorite_messages('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000021',true,pg_temp.config(),0)$$,'42501',null,'Activation needs cloud send permission');
select pg_temp.prepare_cloud_test_transport('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000021','123');
select lives_ok($$select public.marketplace_save_favorite_messages('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000021',true,pg_temp.config(),0)$$,'Cloud favorites activate explicitly');
select is(public.marketplace_read_favorite_messages('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000021')->>'active','true','Cloud settings bind exact send authorization');
reset role;
select has_function('public','marketplace_cloud_favorite_claim',array['uuid','bigint','uuid','uuid'],'Cloud favorite dispatch exists');
select has_function('public','marketplace_cloud_favorite_check',array['uuid','uuid','uuid','uuid','uuid','bigint','text'],'Cloud favorite lease checks exist');
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,body,sort_at) values
 ('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000021','publication','456','{"title":"Boots","price":40,"isClosed":false,"isReserved":false}',clock_timestamp());
set local role authenticated;
select lives_ok($$select public.marketplace_save_listing_favorite_discount('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000021','456',12.25)$$,'Cloud listing accepts an individual discount');
reset role;
insert into public.marketplace_sync_schedules(workspace_id,connection_id,enabled,activated_by) values('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000021',true,'38500000-0000-4000-8000-000000000001');
update public.marketplace_favorite_message_settings set activated_at=clock_timestamp()-interval '1 minute';
create temporary table favorite_context(body jsonb);
grant all on favorite_context to service_role;
create function pg_temp.claim() returns jsonb language sql as $$select public.marketplace_cloud_favorite_claim('38500000-0000-4000-8000-000000000051',1,'38500000-0000-4000-8000-000000000061');$$;
create function pg_temp.check_run(p_epoch bigint default 1,p_phase text default null) returns jsonb language sql as $$ select public.marketplace_cloud_favorite_check('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000021',(body->>'eventId')::uuid,(body->>'claimToken')::uuid,'38500000-0000-4000-8000-000000000051',p_epoch,coalesce(p_phase,body->>'phase')) from favorite_context; $$;
create function pg_temp.begin_run(p_original bigint default null,p_offered bigint default null) returns jsonb language sql as $$ select public.marketplace_cloud_favorite_begin('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000021',(body->>'eventId')::uuid,(body->>'claimToken')::uuid,'38500000-0000-4000-8000-000000000051',1,body->>'phase',p_original,p_offered) from favorite_context; $$;
create function pg_temp.finish_run(p_outcome text,p_id text default null,p_conversation text default null,p_transaction text default null,p_error text default null) returns jsonb language sql as $$ select public.marketplace_cloud_favorite_finish('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000021',(body->>'eventId')::uuid,(body->>'claimToken')::uuid,'38500000-0000-4000-8000-000000000051',1,body->>'phase',p_outcome,p_id,p_error,p_conversation,p_transaction) from favorite_context; $$;
set local role service_role;
select public.marketplace_worker_claim('38500000-0000-4000-8000-000000000051');
select public.marketplace_browser_capacity_report(worker_id,worker_epoch,1) from public.marketplace_worker_runtime where id=1;
select lives_ok($$select public.marketplace_record_favorite_events('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000021','123','cloud',jsonb_build_array(jsonb_build_object('externalId','38500000-0000-4000-8000-000000000041','actorId','789','itemId','456','eventAt',clock_timestamp())))$$,'New cloud favorite imports');
select lives_ok($$select public.marketplace_record_favorite_events('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000021','123','cloud',jsonb_build_array(jsonb_build_object('externalId','38500000-0000-4000-8000-000000000041','actorId','789','itemId','456','eventAt',clock_timestamp())))$$,'Cloud favorite replay deduplicates');
reset role;
set local role authenticated;
insert into favorite_fairness_context select public.marketplace_account_action_enqueue('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000022',gen_random_uuid(),'profile_details_read','{}')->'action';
set local role service_role;
select is(public.marketplace_browser_next_work()->>'kind','favorite_message','Älterer automatischer Schreibauftrag verhungert nicht hinter neuer manueller Arbeit eines anderen Kontos');
select is(public.marketplace_browser_next_work()->>'connectionId','38500000-0000-4000-8000-000000000021','Gemeinsame Vergabe bevorzugt das länger wartende Konto');
set local role authenticated;
select public.marketplace_account_action_cancel('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000022',(body->>'id')::uuid) from favorite_fairness_context;
set local role service_role;
savepoint expired_favorite;
select public.marketplace_expire_waiting_favorites();
select is((select state from public.marketplace_favorite_message_events where external_id='38500000-0000-4000-8000-000000000041'),'queued','Frischer Favorit wartet weiter');
update public.marketplace_favorite_message_events set event_at=clock_timestamp()-interval '25 hours';
select public.marketplace_browser_prepare_work('38500000-0000-4000-8000-000000000051',1,false);
select is((select state||':'||error_code from public.marketplace_favorite_message_events where external_id='38500000-0000-4000-8000-000000000041'),'skipped:expired','Einen Tag überfällige Nachricht wird ausgelassen');
update public.marketplace_favorite_message_events set state='sent',error_code=null,offer_state='pending',updated_at=clock_timestamp()-interval '25 hours';
select public.marketplace_expire_waiting_favorites();
select is((select offer_state||':'||offer_error_code from public.marketplace_favorite_message_events where external_id='38500000-0000-4000-8000-000000000041'),'skipped:expired','Einen Tag überfälliges Angebot wird ausgelassen');
rollback to savepoint expired_favorite;
insert into favorite_context values(pg_temp.claim());
select is((select body->>'phase' from favorite_context),'message','Message before offer');
select is((select body->'command'->>'text' from favorite_context),'Danke für Dein Interesse an Boots! Du bekommst 12,25 % Rabatt.','Cloud renders the listing override through the shared template');
select is(pg_temp.claim(),null::jsonb,'Global browser capacity excludes overlapping work');
select is(pg_temp.check_run(2)->>'active','false','Wrong worker epoch cannot dispatch');
select is(pg_temp.check_run(1,'offer')->>'active','false','Offer scope cannot use message authorization');
select is(pg_temp.check_run()->>'active','true','Exact message claim is valid');
savepoint retry_message;
select pg_temp.begin_run();
select pg_temp.finish_run('failed',p_error=>'favorite_preflight_invalid_response');
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
select is(pg_temp.claim(),null::jsonb,'Keine sofortige Wiederholung nach Lesefehler');
select is((select state||':'||offer_state from public.marketplace_favorite_message_events where id=(select (body->>'eventId')::uuid from favorite_context)),'queued:not_requested','Angebot wartet auf bestätigte Nachricht');
update public.marketplace_favorite_message_events set cloud_retry_at=now()-interval '1 second' where cloud_retry_at is not null;
update favorite_context set body=pg_temp.claim();
select is((select body->>'phase' from favorite_context),'message','Ein neuer Versuch prüft die Nachricht erneut');
select pg_temp.begin_run();
select pg_temp.finish_run('failed',p_error=>'favorite_preflight_unavailable');
select is((select state from public.marketplace_favorite_message_events where id=(select (body->>'eventId')::uuid from favorite_context)),'failed','Nach zweitem Fehler ist Schluss');
rollback to retry_message;
select lives_ok($$select pg_temp.begin_run()$$,'Message begin is durable');
select throws_ok($$select pg_temp.begin_run()$$,'42501',null,'No repeated begin');
select throws_ok($$select pg_temp.finish_run('sent')$$,'22023',null,'Sent requires concrete provider evidence');
select lives_ok($$select pg_temp.finish_run('outcome_unknown')$$,'Ambiguous message remains unknown');
select is(pg_temp.claim(),null::jsonb,'Unknown message creates no offer');
select lives_ok($$select pg_temp.finish_run('sent','888','777','666')$$,'Original claim can resolve late proof');
select lives_ok($$select pg_temp.finish_run('sent','888','777','666')$$,'Same proof is idempotent');
select throws_ok($$select pg_temp.finish_run('sent','889','777','666')$$,'23505',null,'Conflicting proof is rejected');
select is((select body->>'title' from public.marketplace_account_entries
  where connection_id='38500000-0000-4000-8000-000000000021' and kind='conversation' and external_id='777'),
  'Buyer','A receipt never replaces a previously imported chat');
select is((select count(*) from public.marketplace_account_entries
  where connection_id='38500000-0000-4000-8000-000000000021' and kind='message' and external_id='888'),
  0::bigint,'An existing conversation without matching partner and item is not supplemented');
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
update favorite_context set body=pg_temp.claim();
select is((select body->>'phase' from favorite_context),'offer','Confirmed message gets a separate offer claim');
savepoint retry_offer;
select pg_temp.finish_run('failed',p_error=>'provider_unavailable');
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
select is(pg_temp.claim(),null::jsonb,'Browserstartfehler wartet vor dem nächsten Angebot');
update public.marketplace_favorite_message_events set cloud_retry_at=now()-interval '1 second' where cloud_retry_at is not null;
select is(pg_temp.claim()->>'phase','offer','Nur das Angebot wird neu beansprucht');
rollback to retry_offer;
select throws_ok($$select pg_temp.begin_run(4000,3000)$$,'22023',null,'Server rejects mismatched discount');
select lives_ok($$select pg_temp.begin_run(4000,3510)$$,'Cloud offer uses the same listing override as the message');
select lives_ok($$select pg_temp.finish_run('sent','555')$$,'Concrete offer receipt persists');
select lives_ok($$select pg_temp.finish_run('sent','555')$$,'Offer receipt replay is idempotent');
select throws_ok($$select pg_temp.finish_run('sent','556')$$,'23505',null,'Conflicting offer receipt rejected');
select throws_ok($$select public.marketplace_local_favorite_claim('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000021',repeat('a',64),true)$$,'42501',null,'Local extension cannot claim cloud favorites');
reset role;
select is((select count(*) from public.marketplace_favorite_message_events where actor_id='789'),1::bigint,'One durable attempt per actor and item');
savepoint favorite_price_change_case;
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
set local role authenticated;
select public.marketplace_save_listing_favorite_discount('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000021','456');
select public.marketplace_save_favorite_messages('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000021',true,pg_temp.config()||'{"offer":{"type":"amount","value":5}}',1);
set local role service_role;
select public.marketplace_record_favorite_events('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000021','123','cloud',jsonb_build_array(jsonb_build_object('externalId','38500000-0000-4000-8000-000000000044','actorId','792','itemId','456','eventAt',clock_timestamp())));
update favorite_context set body=pg_temp.claim();
select is((select body->'command'->>'text' from favorite_context),'Danke für Dein Interesse an Boots! Du bekommst 12,5 % Rabatt.','Cloud text derives percentage from price at claim time');
select pg_temp.begin_run();
select pg_temp.finish_run('sent','889','778','667');
select is((select body->>'partnerId' from public.marketplace_account_entries
  where connection_id='38500000-0000-4000-8000-000000000021' and kind='conversation' and external_id='778'),
  '792','Confirmed favorite chat becomes visible before an inbox sync');
select is((select message.body->>'text' from public.marketplace_account_entries message
  join public.marketplace_account_entries chat on message.parent_id=chat.id
  where chat.connection_id='38500000-0000-4000-8000-000000000021' and chat.external_id='778'
    and message.kind='message' and message.external_id='889'),
  'Danke für Dein Interesse an Boots! Du bekommst 12,5 % Rabatt.','The already confirmed reply is cached under its real provider ID');
select is((select last_synced_at from public.marketplace_connections where id='38500000-0000-4000-8000-000000000021'),
  null::timestamptz,'The receipt does not pretend the account was synchronized');
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
update favorite_context set body=pg_temp.claim();
select is(pg_temp.begin_run(5000,4500),'{"ok":false}'::jsonb,'Cloud offer with a changed live price is refused before sending');
select lives_ok($$select public.marketplace_cloud_favorite_finish('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000021',(body->>'eventId')::uuid,(body->>'claimToken')::uuid,'38500000-0000-4000-8000-000000000051',1,'offer','outcome_unknown',null,'begin_unconfirmed') from favorite_context$$,'Cloud acknowledges the worker receipt for a server-skipped offer');
select is((select offer_error_code from public.marketplace_favorite_message_events where actor_id='792' and state='sent' and offer_state='skipped'),'price_changed','Cloud keeps the authoritative offer skip reason');
reset role;
rollback to savepoint favorite_price_change_case;
-- Beide Schreibphasen müssen dieselbe Kontopause dauerhaft setzen.
savepoint favorite_failure_case;
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
set local role service_role;
select public.marketplace_record_favorite_events('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000021','123','cloud',jsonb_build_array(jsonb_build_object('externalId','38500000-0000-4000-8000-000000000042','actorId','790','itemId','456','eventAt',clock_timestamp())));
update favorite_context set body=pg_temp.claim();
select pg_temp.begin_run();
select public.marketplace_cloud_favorite_finish('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000021',(body->>'eventId')::uuid,(body->>'claimToken')::uuid,'38500000-0000-4000-8000-000000000051',1,'message','failed',null,'challenge_required') from favorite_context;
reset role;
select is((select paused_reason from public.marketplace_sync_schedules where connection_id='38500000-0000-4000-8000-000000000021'),'challenge','Favorite message rejection pauses the account');
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
set local role service_role;
select is(pg_temp.claim(),null::jsonb,'No next favorite after a challenge');
reset role;
rollback to savepoint favorite_failure_case;
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
update public.marketplace_favorite_message_events set offer_state='pending',external_offer_id=null where actor_id='789';
set local role service_role;
update favorite_context set body=pg_temp.claim();
select pg_temp.begin_run(4000,3510);
select public.marketplace_cloud_favorite_finish('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000021',(body->>'eventId')::uuid,(body->>'claimToken')::uuid,'38500000-0000-4000-8000-000000000051',1,'offer','failed',null,'rate_limited') from favorite_context;
reset role;
select is((select paused_reason from public.marketplace_sync_schedules where connection_id='38500000-0000-4000-8000-000000000021'),'rate_limited','Favorite offer rejection retains rate limit');
select ok((select retry_after>=clock_timestamp()+interval '14 minutes' from public.marketplace_sync_schedules where connection_id='38500000-0000-4000-8000-000000000021'),'Favorite rate limit has a durable waiting period');
rollback to savepoint favorite_failure_case;
set local role authenticated;
select pg_temp.expire_cloud_test_transport('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000021',1);
select is(public.marketplace_read_favorite_messages('38500000-0000-4000-8000-000000000011','38500000-0000-4000-8000-000000000021')->>'enabled','false','Revocation explicitly disables cloud rules');
reset role;
select * from finish();
rollback;
