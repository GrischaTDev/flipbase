\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();
\set payer '62300000-0000-4000-8000-000000000001'
\set other '62300000-0000-4000-8000-000000000002'
\set winter '62300000-0000-4000-8000-000000000011'
\set summer '62300000-0000-4000-8000-000000000012'
\set foreign_space '62300000-0000-4000-8000-000000000013'

insert into auth.users(id,aud,role,email) values
 (:'payer','authenticated','authenticated','account-billing@example.test'),
 (:'other','authenticated','authenticated','account-billing-other@example.test');
insert into public.workspaces(id,name) values (:'winter','Winter'),(:'summer','Sommer'),(:'foreign_space','Fremdes Konto');
insert into public.workspace_members(workspace_id,user_id,role) values
 (:'winter',:'payer','owner'),(:'summer',:'payer','owner'),(:'foreign_space',:'other','owner'),(:'foreign_space',:'payer','admin');
insert into public.workspace_licenses(workspace_id,access_source,status,granted_days,starts_at,ends_at)
 select id,'beta','active',90,now(),now()+interval '90 days' from public.workspaces where id in (:'winter',:'summer',:'foreign_space');
-- Der bei der Anmeldung erzeugte persönliche Bereich ist in dieser Konstellation archiviert.
update public.workspaces set archived_at=now() where id not in (:'winter',:'summer')
 and id in (select workspace_id from public.workspace_members where user_id=:'payer' and role='owner');
-- Der Test kontrolliert allein den lieferbaren Bestand und wird zurückgerollt.
update public.marketplace_cloud_ips set enabled=false where enabled;
insert into public.marketplace_cloud_ips(network_id,exit_ip_fingerprint,order_reference,country_code,expires_at,enabled,verified_at)
 select 'account-test-'||n,repeat(n::text,64),'account-test-'||n,'DE',now()+interval '60 days',true,now() from generate_series(1,3) n;
insert into public.marketplace_cloud_ips(network_id,exit_ip_fingerprint,order_reference,country_code,expires_at,enabled,verified_at)
 select 'more-capacity-'||n,md5(n::text)||md5(n::text),'more-capacity-'||n,'DE',now()+interval '60 days',true,now() from generate_series(1,21) n;
select is(public.account_beta_checkout_capacity(:'payer'),20,'Nur tatsächlich nutzbare Plätze über beide eigenen Bereiche sind buchbar');
delete from public.marketplace_cloud_ips where order_reference like 'more-capacity-%';
select ok(not has_function_privilege('authenticated','public.account_beta_checkout_claim(uuid,integer)','EXECUTE'),'Buchungen brauchen die authentifizierte Serverfunktion');
select is((public.account_beta_checkout_claim(:'payer',3)).seats,3,'Drei Plätze für das gesamte Konto reserviert');
select is(public.account_beta_free_inventory(),0,'Offener Checkout reserviert den gemeinsamen Bestand');
select throws_ok(format('select public.account_beta_checkout_claim(%L,1)',:'other'),'P0002',null,'Keine Doppelbuchung der letzten IP');
select throws_ok(format('select public.cloud_beta_checkout_attempt(%L,%L)',:'foreign_space',:'other'),'P0002',null,'Auch der Pilot beachtet diese Reservierung');
select is(public.account_beta_status(:'payer')->>'paid','false','Checkout allein schaltet keine Plätze frei');
select is(public.account_beta_credit_balance(:'payer',:'winter')->>'credits','0','Unbezahlte Monate erhalten keine KI-Credits');

update public.cloud_beta_subscriptions set subscription_status='active', paid_from=now()-interval '1 day',paid_until=now()+interval '29 days' where account_id=:'payer';
select is(public.account_beta_credit_balance(:'payer',:'foreign_space')->>'credits','0','Eigene Credits bleiben in den eigenen Bereichen');
select is(public.account_beta_credit_balance(:'other',:'winter')->>'credits','0','Anderes Konto kann Guthaben nicht übernehmen');
set local role authenticated;
select set_config('request.jwt.claim.sub',:'payer',true);
select is(public.marketplace_cloud_setup_begin(:'winter',null,gen_random_uuid(),'Winter A')->>'status','ready','Ersten Platz in Winter belegen');
select is(public.marketplace_cloud_setup_begin(:'winter',null,gen_random_uuid(),'Winter B')->>'status','ready','Zweiten Platz in Winter belegen');
select results_eq(format('select * from public.vinted_cloud_account_capacity(%L)',:'summer'),$$values (2,1)$$,'Dritter Platz ist in Sommer verfügbar');
select is(public.marketplace_cloud_setup_begin(:'summer',null,gen_random_uuid(),'Sommer A')->>'status','ready','Letzten Platz in Sommer belegen');
select results_eq(format('select * from public.vinted_cloud_account_capacity(%L)',:'winter'),$$values (3,0)$$,'Winter sieht dieselbe vollständige Belegung');
select is(public.marketplace_cloud_setup_begin(:'summer',null,gen_random_uuid(),'Weiteres Konto')->>'status','limit_reached','Ein vierter Platz ist gesperrt');
reset role;

select is(public.reserve_listing_ai_credits(gen_random_uuid(),:'payer',:'winter','rewrite','test',70,0),'reserved','Bezahltes Kontingent ist unabhängig von persönlichen Beta-Credits');
select is(public.reserve_listing_ai_credits(gen_random_uuid(),:'payer',:'summer','rewrite','test',30,0),'reserved','Weitere 30 Credits sind kontoweit nutzbar');
select is(public.reserve_listing_ai_credits(gen_random_uuid(),:'payer',:'summer','rewrite','test',1,0),'credit_limit','Zuletzt bezahlter Monat ist ausgeschöpft');
update public.cloud_beta_subscriptions set reconciled_at=now() where account_id=:'payer';
select is(public.account_beta_credit_balance(:'payer',:'winter')->>'planUsed','100','Wiederholte Bestätigung derselben Periode erzeugt kein neues Guthaben');
select is(public.reserve_listing_ai_credits(gen_random_uuid(),:'payer',:'summer','rewrite','test',4,4),'reserved','Persönliche Beta-Credits bleiben zusätzlich verfügbar');
update public.cloud_beta_subscriptions set paid_from=now(),paid_until=now()+interval '1 month' where account_id=:'payer';
select is(public.account_beta_credit_balance(:'payer',:'winter')->>'planUsed','0','Nächste bezahlte Periode hat wieder 100 freie Credits');
select is(public.account_beta_credit_balance(:'payer',:'summer')->>'personalUsed','4','Erneuerung verändert das persönliche Monatskontingent nicht');
update public.cloud_beta_subscriptions set subscription_status='canceled',cancels_at=now() where account_id=:'payer';
select is(public.account_beta_status(:'payer')->>'paid','false','Beendetes Abo hat keinen Cloud-Zugriff');
select is(public.account_beta_credit_balance(:'payer',:'winter')->>'credits','0','Keine weiteren Abo-Credits nach dem Ende');
select public.cloud_beta_release_expired();
select is((select count(*) from public.marketplace_cloud_setups where requested_by=:'payer' and state='cleanup_pending'),3::bigint,'Nach Vertragsende werden alle drei belegten Plätze freigegeben');
select * from finish();
rollback;
