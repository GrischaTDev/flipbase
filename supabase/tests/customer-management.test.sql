\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();
\set payer '64400000-0000-4000-8000-000000000001'
\set admin '64400000-0000-4000-8000-000000000002'
\set workspace '64400000-0000-4000-8000-000000000003'
\set gift '64400000-0000-4000-8000-000000000004'
\set payout '64400000-0000-4000-8000-000000000005'
insert into auth.users(id,aud,role,email) values
 (:'payer','authenticated','authenticated','referral-owner@example.test'),
 (:'admin','authenticated','authenticated','referral-admin@example.test');
insert into public.platform_operators(user_id) values(:'admin');
insert into public.workspaces(id,name) values(:'workspace','Empfehlungen');
insert into public.workspace_members(workspace_id,user_id,role) values(:'workspace',:'payer','owner');
update public.workspaces set archived_at=now() where id<>:'workspace'
 and id in (select workspace_id from public.workspace_members where user_id=:'payer' and role='owner');
update public.marketplace_cloud_ips set enabled=false where enabled;
select is(public.account_beta_free_inventory(),0,'Geschenkte Plätze benötigen keine vorrätige IP');

select ok(not has_table_privilege('authenticated','public.billing_promotions','insert'),'Kein direktes Anlegen von Codes');
select ok(not has_table_privilege('anon','public.partner_commissions','select'),'Keine öffentlichen Abrechnungen');
select ok(not has_function_privilege('authenticated','public.partner_report(uuid)','execute'),'Fremde Betreiber-ID reicht nicht');
select throws_ok(format('select public.partner_report(%L)',:'payer'),'42501',null,'Keine Einsicht für Kunden');
select throws_ok(format('select public.grant_customer_extra(%L,%L,gen_random_uuid(),''credits'',-1,null,'''')',:'admin',:'payer'),'23514',null,'Kein Abzug');
select throws_ok(format('select public.grant_customer_extra(%L,%L,gen_random_uuid(),''cloud'',1,null,'''')',:'admin',:'payer'),'P0002',null,'Ohne Abo kein Cloud-Platz');
select public.grant_customer_extra(:'admin',:'payer',:'gift','credits',771,null,'Feedback');
select public.grant_customer_extra(:'admin',:'payer',:'gift','credits',771,null,'Feedback');
select is(public.listing_ai_purchased_credit_balance(:'payer'),771::bigint,'Gutschrift nur einmal');

insert into public.cloud_beta_subscriptions(account_id,subscription_id,subscription_status,plan_key,seats,addon_seats,paid_from,paid_until,first_paid_at)
 values(:'payer','sub_test','active','standard',1,0,now()-interval '2 days',now()+interval '28 days',now()-interval '32 days') returning id as booking \gset
select public.grant_customer_extra(:'admin',:'payer',gen_random_uuid(),'cloud',3,null,'Kulanz');
select is((public.account_beta_status(:'payer')->>'seats')::integer,4,'Geschenk erweitert das Kontingent ohne IP-Vorrat');
select is(public.account_beta_status(:'payer')->'cloudAccountBookings'->0->>'gift','true','Keine Zahlung für Geschenk');
select is((select seats from public.cloud_beta_subscriptions where id=:booking),1,'Tarif unverändert');
select throws_ok(format('select public.grant_customer_extra(%L,%L,gen_random_uuid(),''cloud'',7,null,''Zu viel'')',:'admin',:'payer'),'55000',null,'Arbeitsplatzkapazität begrenzt weitere Geschenke');
update public.cloud_beta_subscriptions set cancels_at=now()+interval '4 days' where id=:booking;
select is((public.account_beta_status(:'payer')->>'seats')::integer,4,'Kündigung entfernt kein laufendes Geschenk');
update public.cloud_beta_subscriptions set cancels_at=null where id=:booking;

insert into public.referral_partners(name,handle,reward_cents,recurring,created_by) values('Sarah','sarah',500,true,:'admin') returning id as partner \gset
insert into public.account_subscription_credit_grants(booking_id,stripe_invoice_id,period_start,period_end,plan_key,credits,kind)
 select :booking,'invoice_'||i,now()-interval '1 month',now(),'standard',500,'renewal' from generate_series(1,3) i;
insert into public.membership_receipts(account_id,subscription_id,invoice_id,payment_intents,paid_at,paid_cents,discount_cents,first_order,stripe_code_id,partner_id,reward_cents,recurring,hold_days)
 values(:'payer','sub_test','invoice_1',array['pi_1'],now()-interval '32 days',1799,200,true,'promo_test',:partner,500,true,14) returning id as first_id \gset
insert into public.membership_receipts(account_id,subscription_id,invoice_id,payment_intents,paid_at,paid_cents,discount_cents,first_order)
 values(:'payer','sub_test','invoice_2',array['pi_2'],now()-interval '2 days',1999,0,false),
 (:'payer','sub_other','invoice_3',array['pi_3'],now(),1999,0,false);
select is((select count(*) from public.partner_commissions where partner_id=:partner),2::bigint,'Erneuter Abschluss erzeugt keine weitere Provision');
select is((select state from public.partner_commissions where invoice_id='invoice_2'),'waiting','14 Tage Wartefrist je Rechnung');
update public.referral_partners set reward_cents=700 where id=:partner;
select is((select reward_cents from public.partner_commissions where invoice_id='invoice_1'),500,'Konditionen bleiben erhalten');
select public.confirm_partner_payout(:'admin',:partner,:'payout',500,array[:first_id]::bigint[]);
select public.confirm_partner_payout(:'admin',:partner,:'payout',500,array[:first_id]::bigint[]);
select is((select count(*) from public.partner_payouts where partner_id=:partner),1::bigint,'Wiederholung zahlt nicht doppelt');
insert into public.membership_refunds(payment_intent) values('pi_1'),('pi_2');
select is((select state from public.partner_commissions where invoice_id='invoice_1'),'correction','Abgerechnete Erstattung als Korrektur');
select is((select state from public.partner_commissions where invoice_id='invoice_2'),'refunded','Keine Auszahlung für Erstattungen');
select ok(public.partner_report(:'admin')->'customers' ? :'payer','Profil im Betreiberbericht');
select is(public.partner_report(:'admin')->'customers'->:'payer'->>'capacity','10','Betreiberbericht nennt die Cloud-Kapazität');
select * from finish();
rollback;
