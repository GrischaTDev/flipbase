\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();
insert into auth.users(id,aud,role,email) values
 ('62100000-0000-4000-8000-000000000001','authenticated','authenticated','cloud-seat-owner@example.test'),
 ('62100000-0000-4000-8000-000000000002','authenticated','authenticated','cloud-seat-member@example.test');
insert into public.workspaces(id,name) values
 ('62100000-0000-4000-8000-000000000011','Cloud-Test'),
 ('62100000-0000-4000-8000-000000000012','Zweiter Arbeitsplatz');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('62100000-0000-4000-8000-000000000011','62100000-0000-4000-8000-000000000001','owner'),
 ('62100000-0000-4000-8000-000000000011','62100000-0000-4000-8000-000000000002','member'),
 ('62100000-0000-4000-8000-000000000012','62100000-0000-4000-8000-000000000001','owner');
insert into public.workspace_licenses(workspace_id,access_source,status,granted_days,starts_at,ends_at)
values ('62100000-0000-4000-8000-000000000011','beta','active',60,now(),now()+interval '60 days');

-- Zwei freie Test-IPs unterscheiden die Abo-Grenze von einem leeren Bestand.
insert into public.marketplace_cloud_ips(network_id,exit_ip_fingerprint,order_reference,country_code,expires_at,enabled,verified_at)
values ('beta-seat-a',repeat('a',64),'beta-seat-test-a','DE',now()+interval '40 days',true,now()),
       ('beta-seat-b',repeat('b',64),'beta-seat-test-b','DE',now()+interval '40 days',true,now());
select ok(not has_table_privilege('authenticated','public.cloud_beta_subscriptions','SELECT'),'Private Stripe-Daten sind für Mitglieder gesperrt');
select ok(not has_function_privilege('authenticated','public.cloud_beta_checkout_attempt(uuid,uuid)','EXECUTE'),'Buchung nur über den Server');
select throws_ok($$ select public.cloud_beta_checkout_attempt('62100000-0000-4000-8000-000000000011','62100000-0000-4000-8000-000000000002') $$,'42501',null,'Mitglied kann keine Buchung auslösen');
select is((public.cloud_beta_checkout_attempt('62100000-0000-4000-8000-000000000011','62100000-0000-4000-8000-000000000001')).checkout_attempt,
 (public.cloud_beta_checkout_attempt('62100000-0000-4000-8000-000000000011','62100000-0000-4000-8000-000000000001')).checkout_attempt,'Parallele Klicks teilen eine Buchungskennung');
select ok(not public.cloud_beta_is_paid('62100000-0000-4000-8000-000000000011'),'Checkout allein gibt keine Cloud frei');
update public.cloud_beta_subscriptions set paid_until=now()+interval '1 month',subscription_status='active'
 where workspace_id='62100000-0000-4000-8000-000000000011';
update public.workspace_licenses set starts_at=now()-interval '61 days',ends_at=now()-interval '1 day'
 where workspace_id='62100000-0000-4000-8000-000000000011';
select ok(public.cloud_beta_is_paid('62100000-0000-4000-8000-000000000011'),'Ein bezahlter Pilot bleibt nach Ende der Testzeit aktiv');
select ok(public.marketplace_sync_authorization_valid('62100000-0000-4000-8000-000000000011','62100000-0000-4000-8000-000000000001'),'Bezahlter Arbeitsplatz kann Cloud-Aufträge nutzen');
select ok(not public.marketplace_sync_authorization_valid('62100000-0000-4000-8000-000000000012','62100000-0000-4000-8000-000000000001'),'Zweiter Arbeitsplatz desselben Inhabers bleibt getrennt');
select ok(not public.marketplace_sync_authorization_valid('62100000-0000-4000-8000-000000000011','62100000-0000-4000-8000-000000000002'),'Mitglied erhält keine administrative Cloud-Berechtigung');
set local role authenticated;
select set_config('request.jwt.claim.sub','62100000-0000-4000-8000-000000000001',true);
select results_eq($$ select * from public.vinted_cloud_account_capacity('62100000-0000-4000-8000-000000000011') $$,
  $$ values (0,1) $$,'Zwei verfügbare IPs ergeben beim Einzelabo einen freien Platz');
select throws_ok($$ select * from public.vinted_cloud_account_capacity('62100000-0000-4000-8000-000000000099') $$,
  '42501',null,'Keine Kapazitätsauskunft für fremde Arbeitsplätze');
select ok(not has_function_privilege('anon','public.vinted_cloud_account_capacity(uuid)','EXECUTE'),'Keine anonyme Kapazitätsauskunft');
select is(public.marketplace_cloud_setup_begin('62100000-0000-4000-8000-000000000011',null,'62100000-0000-4000-8000-000000000031','Testkonto')->>'status',
 'ready','Der bezahlte Arbeitsplatz kann einen Platz einrichten');
select is(public.marketplace_cloud_setup_begin('62100000-0000-4000-8000-000000000011',null,'62100000-0000-4000-8000-000000000031','Testkonto')->>'status',
 'ready','Die Wiederholung derselben Einrichtung ist möglich');
select is(public.marketplace_cloud_setup_begin('62100000-0000-4000-8000-000000000011',null,'62100000-0000-4000-8000-000000000032','Zweites Testkonto')->>'status',
 'limit_reached','Ein zweites Konto belegt trotz freier IP keinen weiteren Platz');
select throws_ok($$ select public.marketplace_cloud_setup_begin('62100000-0000-4000-8000-000000000012',null,gen_random_uuid(),'Anderer Arbeitsplatz') $$,
 '42501',null,'Der berechtigte Inhaber kann den Platz nicht auf einen anderen Arbeitsplatz übertragen');
select results_eq($$ select * from public.vinted_cloud_account_capacity('62100000-0000-4000-8000-000000000011') $$,
  $$ values (1,0) $$,'Eine laufende Reservierung belegt den Platz bereits');
reset role;
select is((select count(*) from public.marketplace_cloud_setups c join public.cloud_beta_subscriptions s
 on s.id=c.cloud_subscription_id and s.workspace_id=c.workspace_id where s.workspace_id='62100000-0000-4000-8000-000000000011'),1::bigint,
 'Genau eine Einrichtung ist dem bezahlten Abo zugeordnet');
update public.cloud_beta_subscriptions set paid_until=now()-interval '1 second' where workspace_id='62100000-0000-4000-8000-000000000011';
select ok(not public.cloud_beta_is_paid('62100000-0000-4000-8000-000000000011'),'Nach Fristende erlischt der Zugriff auch ohne Webhook');
select * from finish();
rollback;
