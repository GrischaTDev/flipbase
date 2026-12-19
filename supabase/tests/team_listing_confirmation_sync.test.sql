\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
-- Synthetische Artikeldaten; die Katalogprüfung hat einen eigenen Test.
delete from public.vinted_listing_categories;
select no_plan();
-- Ein Inserat eines Mitarbeiters darf den Kontoabruf nicht aufhalten: Der Kontrollabruf läuft über den Inhaber,
-- und ein wartender Abruf ohne gültige Berechtigung gibt das Konto wieder frei.
\set owner '71100000-0000-4000-8000-000000000001'
\set seller '71100000-0000-4000-8000-000000000002'
\set team '71100000-0000-4000-8000-000000000011'
\set blocked '71100000-0000-4000-8000-000000000021'
\set listed '71100000-0000-4000-8000-000000000022'
\set worker '71100000-0000-4000-8000-000000000041'

insert into auth.users(id,aud,role,email) values
  (:'owner','authenticated','authenticated','sync-owner@example.test'),
  (:'seller','authenticated','authenticated','sync-seller@example.test');
insert into public.platform_operators(user_id) values (:'owner');
insert into public.workspaces(id,name) values (:'team','Verkauf');
insert into public.workspace_members(workspace_id,user_id,role) values
  (:'team',:'owner','owner'),(:'team',:'seller','member');
insert into public.marketplace_connections(id,workspace_id,display_name,status,execution_mode,external_account_id) values
  (:'blocked',:'team','Blockiert','connected','cloud','7111'),
  (:'listed',:'team','Inseriert','connected','cloud','7112');
insert into public.marketplace_browser_profiles(workspace_id,connection_id,provider_profile_id) values
  (:'team',:'blocked','team-sync-blocked'),(:'team',:'listed','team-sync-listed');

set local role authenticated;
select set_config('request.jwt.claims',jsonb_build_object('sub',:'owner','role','authenticated')::text,true);
select set_config('request.jwt.claim.sub',:'owner',true);
select public.marketplace_set_sync_schedule(:'team',:'blocked',true,15,0);
select public.marketplace_create_listing_draft(:'team',:'listed','{"title":"Kaschmirschal"}');
reset role;

create function pg_temp.claim() returns jsonb language sql as $$
  select public.marketplace_browser_work_claim('71100000-0000-4000-8000-000000000041',1,gen_random_uuid(),true)->'claim';
$$;
create function pg_temp.close_session() returns void language sql as $$
  update public.marketplace_operations set state='succeeded',finished_at=clock_timestamp(),lease_expires_at=null where state='running';
  update public.marketplace_browser_sessions set state='closed',provider_stopped_at=clock_timestamp() where state='active';
$$;
select public.marketplace_worker_claim(:'worker');
select public.marketplace_browser_capacity_report(:'worker',1,1);

-- 1. Altfall: Der Kontrollabruf wartet noch im Namen des Mitarbeiters, der Zeitplan ist fällig.
select ok(public.team_cloud_seller(:'team',:'seller') and not public.marketplace_sync_authorization_valid(:'team',:'seller'),
  'Der Mitarbeiter darf inserieren, aber keinen Kontoabruf starten');
insert into public.marketplace_operations(workspace_id,connection_id,requested_by,authorization_kind,authorization_version)
  values (:'team',:'blocked',:'seller','manual_read',1) returning id as stuck \gset
update public.marketplace_sync_schedules set next_due_at=clock_timestamp()-interval '1 minute';
create temporary table sync_context(name text primary key,body jsonb);
insert into sync_context values ('scheduled',pg_temp.claim());
select results_eq(format('select state,error_code from public.marketplace_operations where id=%L',:'stuck'),
  $$values ('failed'::text,'access'::text)$$,'Der unzulässige Abruf endet, statt das Konto zu blockieren');
select is((select body->>'connectionId' from sync_context where name='scheduled'),:'blocked','Der fällige Abruf des Kontos startet im selben Lauf');
select is((select body->>'authorizationKind' from sync_context where name='scheduled'),'scheduled_read','Er nutzt die Freigabe des Zeitplans');
select pg_temp.close_session();

-- 2. Neues Inserat des Mitarbeiters mit unbestätigter Speicherung.
insert into public.marketplace_listing_jobs(workspace_id,connection_id,draft_id,requested_by,request_id,request_hash,draft_revision,
  authorization_version,external_account_id,execution_mode,action,snapshot,state,started_at)
  select workspace_id,connection_id,id,:'seller','71100000-0000-4000-8000-000000000051',repeat('0',64),revision,1,'7112','cloud','publish',
    '{"content":{"title":"Kaschmirschal"},"images":[{"id":"1"}]}','writing',clock_timestamp()-interval '30 seconds'
  from public.marketplace_listing_drafts where workspace_id=:'team';
set local role service_role;
select public.marketplace_listing_finish_job(job,jsonb_build_object('outcome','outcome_unknown','errorCode','provider_unconfirmed_save_response',
  'externalAccountId','7112','uploadedPhotoFolders',jsonb_build_array(repeat('k',33))))
  from public.marketplace_listing_jobs job where request_id='71100000-0000-4000-8000-000000000051';
reset role;
select results_eq(format('select requested_by,authorization_kind,state from public.marketplace_operations where connection_id=%L',:'listed'),
  format('values (%L::uuid,''manual_read''::text,''queued''::text)',:'owner'),'Der Kontrollabruf läuft über den Inhaber');
set local role service_role;
select is(pg_temp.claim()->>'connectionId',:'listed','Der Worker übernimmt den Kontrollabruf des Mitarbeiterinserats');
reset role;
select pg_temp.close_session();

-- 3. Ein zulässiger wartender Abruf bleibt bestehen, auch wenn gerade kein Browser frei ist.
set local role authenticated;
select public.marketplace_sync_enqueue(:'team',:'blocked');
select public.marketplace_sync_enqueue(:'team',:'listed');
reset role;
select pg_temp.claim();
select pg_temp.claim();
select is((select array_agg(state order by state) from public.marketplace_operations where state in ('queued','running')),array['queued','running'],
  'Zulässige Abrufe warten weiter auf den Browserplatz');
select is((select count(*) from public.marketplace_operations where error_code='access'),1::bigint,'Nur der unzulässige Abruf wurde beendet');
-- 4. Automatische Prüfungen nach Aktionen des Mitarbeiters laufen ebenfalls über den Inhaber.
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,sort_at,body)
  values (:'team',:'listed','publication','71120',clock_timestamp(),'{"title":"Kaschmirschal","publicationState":"processing"}') returning id as entry \gset
insert into public.marketplace_account_actions(workspace_id,connection_id,requested_by,request_id,request_hash,kind,payload,external_account_id,
  provider_profile_id,entry_id,entry_kind,external_id,is_write,state,error_code,finished_at)
  values (:'team',:'listed',:'seller',gen_random_uuid(),repeat('0',64),'listing_edit_intent','{}','7112','team-sync-listed',:'entry','publication','71120',true,
    'outcome_unknown','provider_unconfirmed',clock_timestamp());
set local role service_role;
select public.marketplace_schedule_listing_state_read(:'entry',:'seller');
select public.marketplace_account_action_auto_reconcile(action) from public.marketplace_account_actions action
  where connection_id=:'listed' and kind='listing_edit_intent';
reset role;
select results_eq(format('select distinct kind,requested_by from public.marketplace_account_actions where connection_id=%L and kind in (''listing_state_read'',''outcome_reconcile'') order by kind',:'listed'),
  format('values (''listing_state_read''::text,%L::uuid),(''outcome_reconcile''::text,%L::uuid)',:'owner',:'owner'),
  'Statusprüfung und Klärung laufen über den Inhaber');
select is_empty(format('select 1 from public.marketplace_operations where requested_by=%L and id<>%L',:'seller',:'stuck'),
  'Kein Kontoabruf läuft im Namen des Mitarbeiters');
select * from finish();
rollback;
