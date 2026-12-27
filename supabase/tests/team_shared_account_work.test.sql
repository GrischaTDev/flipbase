\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
-- Synthetische Artikeldaten; die Katalogprüfung hat einen eigenen Test.
delete from public.vinted_listing_categories;
select no_plan();
-- Vinted-Konten gehören dem Arbeitsbereich: Wer etwas auslöst, ist nur ein Vermerk und begrenzt niemand anderen.
\set owner '75400000-0000-4000-8000-000000000001'
\set seller '75400000-0000-4000-8000-000000000002'
\set admin '75400000-0000-4000-8000-000000000003'
\set accountant '75400000-0000-4000-8000-000000000004'
\set stranger '75400000-0000-4000-8000-000000000005'
\set team '75400000-0000-4000-8000-000000000011'
\set account '75400000-0000-4000-8000-000000000021'
\set chat '75400000-0000-4000-8000-000000000032'
\set worker '75400000-0000-4000-8000-000000000041'

insert into auth.users(id,aud,role,email) values
  (:'owner','authenticated','authenticated','shared-owner@example.test'),
  (:'seller','authenticated','authenticated','shared-seller@example.test'),
  (:'admin','authenticated','authenticated','shared-admin@example.test'),
  (:'accountant','authenticated','authenticated','shared-accountant@example.test'),
  (:'stranger','authenticated','authenticated','shared-stranger@example.test');
insert into public.platform_operators(user_id) values (:'owner'),(:'admin');
insert into public.workspaces(id,name) values (:'team','Verkauf');
insert into public.workspace_members(workspace_id,user_id,role) values
  (:'team',:'owner','owner'),(:'team',:'seller','member'),(:'team',:'admin','admin'),(:'team',:'accountant','accountant');
insert into public.marketplace_connections(id,workspace_id,display_name,status,execution_mode,external_account_id) values
  (:'account',:'team','Kleiderschrank','connected','cloud','7541');
insert into public.marketplace_browser_profiles(workspace_id,connection_id,provider_profile_id) values (:'team',:'account','shared-profile');
insert into public.marketplace_account_entries(id,workspace_id,connection_id,kind,external_id,body,sort_at,observed_at) values
  ('75400000-0000-4000-8000-000000000031',:'team',:'account','profile','7541','{}','2026-11-01T10:00:00Z','2026-11-01T10:00:00Z'),
  (:'chat',:'team',:'account','conversation','75411','{"title":"Anfrage"}','2026-11-01T10:00:00Z','2026-11-01T10:00:00Z');
create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims',jsonb_build_object('sub',p_user,'role','authenticated')::text,true),
    set_config('request.jwt.claim.sub',p_user::text,true);
$$;
insert into public.marketplace_cloud_message_permissions(workspace_id,connection_id,approved_by,external_account_id,browser_profile_id,provider_profile_id)
  select :'team',:'account',:'owner','7541',id,provider_profile_id from public.marketplace_browser_profiles where connection_id=:'account'
  on conflict do nothing;
select public.marketplace_worker_claim(:'worker');
select public.marketplace_browser_capacity_report(:'worker',1,1);

-- 1. Freigaben gelten für alle Berechtigten und werden nicht von Person zu Person weitergereicht.
select pg_temp.act_as(:'owner');
set local role authenticated;
select public.marketplace_approve_listings(:'team',:'account','7541');
select pg_temp.act_as(:'admin');
select is(public.marketplace_read_listing_permission(:'team',:'account')->'allowed','true'::jsonb,'Ein Verwalter nutzt die Inseratfreigabe des Inhabers');
reset role;
select ok(public.team_message_permission_valid(:'team',:'account',:'admin',1),'Ein Verwalter nutzt die Nachrichtenfreigabe des Inhabers');
select ok(not public.team_message_permission_valid(:'team',:'account',:'stranger') and not public.team_message_permission_valid(:'team',:'account',:'accountant'),
  'Fremde und die Buchhaltung erhalten keine Nachrichtenfreigabe');

-- 2. Den Abgleich darf jeder starten, der das Konto bedient. Er läuft über den Inhaber.
select pg_temp.act_as(:'seller');
set local role authenticated;
select public.marketplace_sync_enqueue(:'team',:'account')->>'id' as operation \gset
select results_eq(format('select requested_by,authorization_kind from public.marketplace_operations where id=%L',:'operation'),
  format('values (%L::uuid,''manual_read''::text)',:'owner'),'Der Mitarbeiter startet den Abgleich des Inhabers und sieht seinen Stand');
select pg_temp.act_as(:'admin');
select is(public.marketplace_sync_enqueue(:'team',:'account')->>'id',:'operation','Ein zweiter Klick nutzt denselben Abgleich');
select pg_temp.act_as(:'accountant');
select throws_ok(format('select public.marketplace_sync_enqueue(%L,%L)',:'team',:'account'),'42501',null,'Die Buchhaltung startet keinen Abgleich');
select pg_temp.act_as(:'stranger');
select throws_ok(format('select public.marketplace_sync_enqueue(%L,%L)',:'team',:'account'),'42501',null,'Fremde starten keinen Abgleich');
select is_empty($$select 1 from public.marketplace_operations$$,'Fremde sehen keinen Abgleich');
reset role;
update public.marketplace_operations set state='succeeded',finished_at=clock_timestamp()-interval '5 minutes',
  created_at=clock_timestamp()-interval '6 minutes' where id=:'operation';
select pg_temp.act_as(:'admin');
set local role authenticated;
select public.marketplace_set_sync_schedule(:'team',:'account',true,15,0);
reset role;
select is((select activated_by from public.marketplace_sync_schedules where connection_id=:'account'),:'owner'::uuid,
  'Der Zeitplan hängt am Inhaber, auch wenn ein Verwalter ihn einschaltet');

-- 3. Ein vom Mitarbeiter geöffneter Chat wird gespeichert.
select pg_temp.act_as(:'seller');
set local role authenticated;
select public.marketplace_account_action_enqueue(:'team',:'account',gen_random_uuid(),'conversations_read',jsonb_build_object('conversationId',:'chat'));
reset role;
select public.marketplace_browser_work_claim(:'worker',1,gen_random_uuid(),true)->'claim'->>'sessionId' as session \gset
select lives_ok(format($$select public.marketplace_apply_vinted_import(%L,%L,%L,%L,jsonb_build_object('identity','{"id":"7541"}'::jsonb,'observedAt',statement_timestamp(),
  'entries',jsonb_build_array('{"kind":"profile","externalId":"7541","sortAt":"2026-11-16T00:00:00Z","body":{"feedbacks":[]}}'::jsonb,
    jsonb_build_object('kind','conversation','externalId','75411','sortAt','2026-11-16T00:00:00Z','body',jsonb_build_object('title','Anfrage','detailCheckedAt',statement_timestamp())),
    '{"kind":"message","externalId":"754111","parentExternalId":"75411","sortAt":"2026-11-16T00:00:00Z","body":{"text":"Hallo"}}'::jsonb),
  'areas','{"profile":{"status":"complete"},"publications":{"status":"partial"},"conversations":{"status":"partial"},"messages":{"status":"partial"},"sales":{"status":"partial"},"feedback":{"status":"partial"}}'::jsonb))$$,
  :'team',:'account',:'session',:'seller'),'Der Chatabruf des Mitarbeiters wird übernommen');
select is((select body->>'text' from public.marketplace_account_entries where external_id='754111'),'Hallo','Die Nachricht steht für alle im Postfach');
update public.marketplace_account_actions set state='succeeded',result='{}',finished_at=clock_timestamp(),lease_expires_at=null where state='running';
update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';

-- 4. Eine fehlgeschlagene Nachricht des Mitarbeiters sendet der Inhaber erneut.
select pg_temp.act_as(:'seller');
set local role authenticated;
select public.marketplace_enqueue_message(:'team',:'account',:'chat','75400000-0000-4000-8000-000000000061','Ist noch da');
reset role;
select ok(public.marketplace_browser_job_ready('message',id::text),'Die Nachricht des Mitarbeiters ist zum Versand bereit')
  from public.marketplace_local_message_outbox where request_id='75400000-0000-4000-8000-000000000061';
update public.marketplace_local_message_outbox set state='failed',error_code='send_failed',claim_token=gen_random_uuid() where request_id='75400000-0000-4000-8000-000000000061' returning id as message \gset
select pg_temp.act_as(:'owner');
set local role authenticated;
select lives_ok(format('select public.marketplace_retry_message(%L,%L,%L,%L)',:'team',:'account',:'chat',:'message'),
  'Der Inhaber wiederholt die Nachricht des Mitarbeiters');
reset role;
select is((select requested_by from public.marketplace_local_message_outbox where state='queued'),:'owner'::uuid,'Der neue Versand vermerkt den Inhaber');
select pg_temp.act_as(:'stranger');
set local role authenticated;
select throws_ok(format('select public.marketplace_retry_message(%L,%L,%L,%L)',:'team',:'account',:'chat',:'message'),'42501',null,
  'Fremde wiederholen keine Nachricht');

-- 5. Entwurf und offene Foto-Uploads des Mitarbeiters kann der Inhaber weiterbearbeiten und umgekehrt.
select pg_temp.act_as(:'seller');
select public.marketplace_create_listing_draft(:'team',:'account','{"title":"Kaschmirschal","description":"Weich","priceCents":3750,"currency":"EUR"}')->>'id' as draft \gset
reset role;
insert into public.marketplace_listing_images(workspace_id,draft_id,storage_path,file_name,mime_type,byte_size,state,created_by)
  values (:'team',:draft,:'team'||'/offen.png','Schal.png','image/png',100,'pending',:'seller') returning id as image \gset
select pg_temp.act_as(:'stranger');
set local role authenticated;
select throws_ok(format('select public.marketplace_discard_listing_image(%L)',:'image'),'42501',null,'Fremde verwerfen kein Foto');
select pg_temp.act_as(:'owner');
select is(public.marketplace_discard_listing_image(:'image'),:'team'||'/offen.png','Der Inhaber verwirft den offenen Upload des Mitarbeiters');
reset role;

-- 6. Das Inserat wird anhand seiner Fotos bestätigt, auch wenn der Mitarbeiter das Team inzwischen verlassen hat.
insert into public.marketplace_listing_jobs(workspace_id,connection_id,draft_id,requested_by,request_id,request_hash,draft_revision,
  authorization_version,external_account_id,execution_mode,action,snapshot,state,started_at)
  select workspace_id,connection_id,id,:'seller','75400000-0000-4000-8000-000000000051',repeat('0',64),revision,1,'7541','cloud','publish',
    '{"content":{"title":"Kaschmirschal","description":"Weich","priceCents":3750,"currency":"EUR"},"images":[{"id":"1"}]}','writing',clock_timestamp()-interval '30 seconds'
  from public.marketplace_listing_drafts where id=:draft;
delete from public.workspace_members where workspace_id=:'team' and user_id=:'seller';
select public.marketplace_listing_finish_job(job,jsonb_build_object('outcome','outcome_unknown','errorCode','provider_unconfirmed_save_response',
  'externalAccountId','7541','uploadedPhotoFolders',jsonb_build_array(repeat('k',33))))
  from public.marketplace_listing_jobs job where request_id='75400000-0000-4000-8000-000000000051';
select results_eq($$select requested_by,state from public.marketplace_operations where state='queued'$$,
  format('values (%L::uuid,''queued''::text)',:'owner'),'Der Kontrollabruf entsteht unabhängig vom Mitarbeiter');
select clock_timestamp() as seen \gset
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,sort_at,observed_at,body)
  values (:'team',:'account','publication','75420',:'seen',:'seen',jsonb_build_object('title','Kaschmirschal','text','Weich','textState','loaded',
    'price',37.5,'currency','EUR','publicationState','active','imageUrls',jsonb_build_array('https://images1.vinted.net/t/'||repeat('k',33)||'/f800/abcd0123.jpeg')));
insert into public.marketplace_listing_statistic_items(workspace_id,connection_id,external_id,title,first_seen_at,last_seen_at)
  values (:'team',:'account','75420','Kaschmirschal',:'seen',:'seen') on conflict do nothing;
insert into public.marketplace_account_sync_sources(workspace_id,connection_id,area,status,observed_at)
  values (:'team',:'account','publications','complete',:'seen')
  on conflict (workspace_id,connection_id,area) do update set status=excluded.status,observed_at=excluded.observed_at;
select results_eq($$select state,external_id from public.marketplace_listing_jobs where request_id='75400000-0000-4000-8000-000000000051'$$,
  $$values ('confirmed'::text,'75420'::text)$$,'Das Inserat ist bestätigt');
select is((select requested_by from public.marketplace_listing_jobs where request_id='75400000-0000-4000-8000-000000000051'),:'seller'::uuid,
  'Wer das Inserat erstellt hat, bleibt vermerkt');
select * from finish();
rollback;
