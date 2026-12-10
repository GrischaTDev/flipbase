\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();
\set payer '65200000-0000-4000-8000-000000000001'
\set other '65200000-0000-4000-8000-000000000002'
\set workspace '65200000-0000-4000-8000-000000000011'
\set extra '65200000-0000-4000-8000-000000000012'
\set foreign_workspace '65200000-0000-4000-8000-000000000013'
\set operation '65200000-0000-4000-8000-000000000021'
\set wrong_operation '65200000-0000-4000-8000-000000000022'

insert into auth.users(id,aud,role,email) values
  (:'payer','authenticated','authenticated','subscription-pilot-owner@example.test'),
  (:'other','authenticated','authenticated','subscription-pilot-other@example.test');
insert into public.workspaces(id,name) values (:'workspace','Alter Pilot'),(:'extra','Zweiter Pilot'),(:'foreign_workspace','Anderer Eigentümer');
insert into public.workspace_members(workspace_id,user_id,role) values
  (:'workspace',:'payer','owner'),(:'extra',:'payer','owner'),(:'foreign_workspace',:'other','owner');
insert into public.workspace_licenses(workspace_id,access_source,status,granted_days,starts_at,ends_at)
  select id,'beta','active',90,now(),now()+interval '90 days' from public.workspaces
    where id in (:'workspace',:'extra',:'foreign_workspace');
update public.workspaces set archived_at = now() where id not in (:'workspace',:'extra',:'foreign_workspace')
  and id in (select workspace_id from public.workspace_members where user_id in (:'payer',:'other') and role = 'owner');

insert into public.cloud_beta_subscriptions(workspace_id,customer_id,subscription_id,subscription_status,paid_until)
  values(:'workspace','cus_test_pilot','sub_test_pilot','active',date_trunc('second',now())+interval '15 days') returning id,revision \gset
insert into public.marketplace_connections(workspace_id,display_name) values(:'workspace','Bestehendes Cloud-Konto') returning id as connection \gset
insert into public.marketplace_cloud_ips(network_id,exit_ip_fingerprint,order_reference,country_code,expires_at,enabled,verified_at)
  values('adoption-pilot',repeat('c',64),'adoption-pilot','DE',now()+interval '60 days',true,now()) returning id as ip \gset
insert into public.marketplace_cloud_setups(workspace_id,connection_id,requested_by,request_id,is_new_connection,cloud_ip_id,provider_profile_id)
  values(:'workspace',:'connection',:'payer',gen_random_uuid(),true,:'ip','chromium_'||gen_random_uuid());
update public.marketplace_cloud_setups set subscription_slot_type = null where cloud_subscription_id = :id;
create temporary table original_pilot_setup as select id,cloud_subscription_id,cloud_ip_id,connection_id,provider_profile_id
  from public.marketplace_cloud_setups where cloud_subscription_id = :id;

create function pg_temp.adopt(p_actor uuid,p_booking bigint,p_revision bigint)
returns public.cloud_beta_subscriptions language sql as $$
  select public.account_subscription_adopt_pilot(p_actor,p_booking,p_revision,'sub_test_pilot','cus_test_pilot','price_test_pilot',
    date_trunc('second',now())-interval '15 days',date_trunc('second',now())+interval '15 days','in_test_pilot_paid');
$$;

select ok(not has_function_privilege('authenticated','public.account_subscription_adopt_pilot(uuid,bigint,bigint,text,text,text,timestamptz,timestamptz,text)','EXECUTE'),
  'Kunden können keine Pilotzahlung oder Übernahme selbst bestätigen');
select ok(not has_function_privilege('authenticated','public.account_subscription_pilot_mutation_release(uuid,uuid)','EXECUTE'),
  'Kunden können keine externe Pilotoperation entsperren');
select is(public.account_subscription_pilot_status(:'payer')->>'state','adoptable','Ein einzelner eigener bezahlter Pilot lässt sich übernehmen');
select throws_ok(format('select public.account_subscription_checkout_claim(%L,%L,0)',:'payer','pro'),
  'P5102','Dein bestehendes Cloud-Abo muss vor einer neuen Buchung zugeordnet werden.','Vor der Übernahme entsteht kein zweiter Vertrag');
select throws_ok(format('select pg_temp.adopt(%L,%s,%s)',:'other',:id,:revision),'P5102',null,'Ein fremder Nutzer kann den Piloten nicht übernehmen');
insert into public.workspace_members(workspace_id,user_id,role) values(:'workspace',:'other','admin');
select is(public.account_subscription_pilot_status(:'payer')->>'state','blocked','Ein gemeinsam genutzter Pilot benötigt eine ausdrückliche Zuordnung');
delete from public.workspace_members where workspace_id = :'workspace' and user_id = :'other';
insert into public.cloud_beta_subscriptions(workspace_id,subscription_status,customer_id,subscription_id,paid_until)
  values(:'extra','active','cus_test_pilot_extra','sub_test_pilot_extra',now()+interval '15 days');
select is(public.account_subscription_pilot_status(:'payer')->>'state','blocked','Mehrere alte Piloten werden nicht willkürlich zusammengeführt');
delete from public.cloud_beta_subscriptions where workspace_id = :'extra';
update public.marketplace_cloud_setups set requested_by = :'other' where cloud_subscription_id = :id;
select is(public.account_subscription_pilot_status(:'payer')->>'state','blocked','Ein fremd eingerichtetes Cloud-Konto wird nicht umgehängt');
update public.marketplace_cloud_setups set requested_by = :'payer' where cloud_subscription_id = :id;

select ok(public.account_subscription_pilot_mutation_claim(:'workspace',:revision,:'operation',
  '{"kind":"cancel","subscriptionId":"sub_test_pilot","cutoff":123}'), 'Der alte Abgleich reserviert die externe Mutation vor dem Stripe-Aufruf');
select is(public.account_subscription_pilot_status(:'payer')->>'state','blocked','Eine reservierte Pilotmutation sperrt die Übernahme');
select throws_ok(format('select pg_temp.adopt(%L,%s,%s)',:'payer',:id,:revision),'P5102',null,
  'Interleaving: Claim zuerst verhindert Adoption vor Abschluss des alten Stripe-Auftrags');
select ok(not public.account_subscription_pilot_mutation_claim(:'workspace',:revision,:'wrong_operation',
  '{"kind":"cancel","subscriptionId":"sub_test_pilot","cutoff":123}'),'Eine zweite Operation kann die Reservierung nicht verdrängen');
select ok(not public.account_subscription_pilot_mutation_claim(:'workspace',:revision,:'operation',
  '{"kind":"cancel_at_period_end","subscriptionId":"sub_test_pilot"}'),'Eine wiederholte Kennung darf ihren gespeicherten Auftrag nicht ändern');
update public.cloud_beta_subscriptions set pilot_operation_started_at = now()-interval '2 days',revision = revision+1 where id = :id;
select ok(public.account_subscription_pilot_mutation_claim(:'workspace',:revision,:'operation',
  '{"kind":"cancel","subscriptionId":"sub_test_pilot","cutoff":123}'),'Ein ungeklärter alter Auftrag bleibt über Zeitablauf und Revision hinweg sicher wiederholbar');
select public.account_subscription_pilot_mutation_release(:'workspace',:'wrong_operation');
select is((select pilot_operation_id from public.cloud_beta_subscriptions where id = :id),:'operation'::uuid,
  'Ein fremder Rückgabetoken entsperrt die externe Operation nicht');
select public.account_subscription_pilot_mutation_release(:'workspace',:'operation');
select is(public.account_subscription_pilot_status(:'payer')->>'state','adoptable','Erst der geklärte ursprüngliche Auftrag gibt die Adoption wieder frei');
select throws_ok(format('select pg_temp.adopt(%L,%s,%s)',:'payer',:id,:revision),'P5102',null,'Eine alte Stripe-Prüfung mit veralteter Revision reicht nicht');
select revision as current_revision from public.cloud_beta_subscriptions where id = :id \gset
select is((pg_temp.adopt(:'payer',:id,:current_revision)).id,:id::bigint,'Die Übernahme erhält die vorhandene Buchungskennung');
select is((select account_id from public.cloud_beta_subscriptions where id = :id),:'payer'::uuid,'Die Buchung wird genau dem bisherigen Eigentümer zugeordnet');
select is((select legacy_workspace_id from public.cloud_beta_subscriptions where id = :id),:'workspace'::uuid,'Der ursprüngliche Workspace bleibt für die Stripe-Metadaten nachvollziehbar');
select is((select subscription_id from public.cloud_beta_subscriptions where id = :id),'sub_test_pilot','Die bestehende Stripe-Subscription bleibt erhalten');
select is((select customer_id from public.cloud_beta_subscriptions where id = :id),'cus_test_pilot','Der bestehende Stripe-Kunde bleibt erhalten');
select results_eq($$select id,cloud_subscription_id,cloud_ip_id,connection_id,provider_profile_id from public.marketplace_cloud_setups
  where id in (select id from original_pilot_setup)$$,$$select * from original_pilot_setup$$,'IP, Profil und Verbindung bleiben unverändert');
select is((select subscription_slot_type from public.marketplace_cloud_setups where cloud_subscription_id = :id),'included','Der alte Paketproxy bleibt ein Inklusivplatz');
select ok(not public.account_subscription_pilot_mutation_claim(:'workspace',:current_revision,:'wrong_operation',
  '{"kind":"cancel","subscriptionId":"sub_test_pilot"}'),'Interleaving: Adoption zuerst sperrt einen verspäteten alten Cancel-Claim');
select is(public.account_beta_credit_balance(:'payer',:'workspace')->>'credits','250','Der bestätigte laufende Pilotmonat erhält genau sein Paketguthaben');
select is(public.account_beta_credit_balance(:'payer',:'workspace')->>'personalCreditsAllowed','false','Das Pilotabo erhält kein zusätzliches persönliches Testbudget');
select is(public.reserve_listing_ai_credits(gen_random_uuid(),:'payer',:'workspace','rewrite','test',100,1000),'reserved','Das übernommene Monatsbudget ist nutzbar');
select is((pg_temp.adopt(:'payer',:id,:current_revision)).id,:id::bigint,'Eine verlorene Übernahmeantwort lässt sich wiederholen');
select is((select count(*) from public.account_subscription_credit_grants where booking_id = :id),1::bigint,'Die wiederholte Übernahme gewährt kein zweites Guthaben');
select is(public.account_beta_credit_balance(:'payer',:'workspace')->>'planUsed','100','Die Wiederholung setzt bereits verbrauchte Credits nicht zurück');
update public.cloud_beta_subscriptions set plan_key = 'pro',seats = 3,period_credit_granted = 1500 where id = :id;
select is((pg_temp.adopt(:'payer',:id,:current_revision)).plan_key,'pro','Eine alte Wiederholung setzt ein späteres Upgrade nicht auf Beta zurück');
select throws_ok(format('select public.cloud_beta_checkout_attempt(%L,%L)',:'workspace',:'payer'),'P5103',null,
  'Nach der Übernahme lässt sich im alten Bereich kein zweiter Pilotvertrag anlegen');
select is(public.account_subscription_pilot_status(:'payer')->>'state','none','Ein übernommener Pilot wird künftig allein als Accountabo geführt');
select public.cloud_beta_checkout_attempt(:'foreign_workspace',:'other');
select throws_ok(format('select public.account_subscription_checkout_claim(%L,%L,0)',:'other','standard'),'P5102',null,
  'Auch ein gerade begonnener Pilotcheckout sperrt den konkurrierenden Accountcheckout');
select * from finish();
rollback;
