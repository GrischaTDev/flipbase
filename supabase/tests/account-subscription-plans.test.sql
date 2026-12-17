\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();
\set payer '65000000-0000-4000-8000-000000000001'
\set other '65000000-0000-4000-8000-000000000002'
\set workspace '65000000-0000-4000-8000-000000000011'
\set foreign_workspace '65000000-0000-4000-8000-000000000012'

insert into auth.users(id,aud,role,email) values
  (:'payer','authenticated','authenticated','subscription-plan-owner@example.test'),
  (:'other','authenticated','authenticated','subscription-plan-other@example.test');
insert into public.workspaces(id,name) values (:'workspace','Tarifwechsel'),(:'foreign_workspace','Anderer Kunde');
insert into public.workspace_members(workspace_id,user_id,role) values
  (:'workspace',:'payer','owner'),(:'foreign_workspace',:'other','owner'),(:'foreign_workspace',:'payer','admin');
insert into public.workspace_licenses(workspace_id,access_source,status,granted_days,starts_at,ends_at)
  values(:'workspace','beta','active',90,now(),now()+interval '90 days'),
    (:'foreign_workspace','beta','active',90,now(),now()+interval '90 days');
update public.workspaces set archived_at = now() where id not in (:'workspace',:'foreign_workspace')
  and id in (select workspace_id from public.workspace_members where user_id in (:'payer',:'other') and role = 'owner');

create function pg_temp.pay(
  p_actor uuid,p_plan text,p_invoice text,p_from timestamptz,p_until timestamptz,
  p_addons integer default 0,p_change uuid default null,p_at timestamptz default null,p_status text default 'active'
) returns public.cloud_beta_subscriptions language plpgsql as $$
declare booking public.cloud_beta_subscriptions;
begin
  select * into strict booking from public.cloud_beta_subscriptions where account_id = p_actor;
  return public.account_subscription_apply(p_actor,booking.revision,'sub_test_'||p_actor,p_status,null,
    p_plan,p_from,p_until,p_invoice,p_change,p_at,p_addons);
end;
$$;

create function pg_temp.quote(p_actor uuid,p_target text,p_at timestamptz default date_trunc('second',now()))
returns public.account_subscription_changes language plpgsql as $$
declare booking public.cloud_beta_subscriptions;
begin
  select * into strict booking from public.cloud_beta_subscriptions where account_id = p_actor;
  return public.account_subscription_change_create(p_actor,booking.id,booking.revision,jsonb_build_object(
    'sourcePlanKey',booking.plan_key,'targetPlanKey',p_target,'subscriptionId',booking.subscription_id,
    'periodStart',booking.paid_from,'periodEnd',booking.paid_until,'expiresAt',now()+interval '10 minutes',
    'prorationDate',extract(epoch from p_at)::bigint));
end;
$$;

create function pg_temp.add_setup(p_actor uuid,p_workspace uuid,p_label text)
returns bigint language plpgsql as $$
declare connection uuid; ip bigint; setup bigint;
begin
  insert into public.marketplace_connections(workspace_id,display_name) values(p_workspace,p_label) returning id into connection;
  insert into public.marketplace_cloud_ips(network_id,exit_ip_fingerprint,order_reference,country_code,expires_at,enabled,verified_at)
    values('plan-'||p_label,md5(p_label)||md5(p_label),'plan-'||p_label,'DE',now()+interval '60 days',true,now()) returning id into ip;
  insert into public.marketplace_cloud_setups(workspace_id,connection_id,requested_by,request_id,is_new_connection,cloud_ip_id,provider_profile_id)
    values(p_workspace,connection,p_actor,gen_random_uuid(),true,ip,'chromium_'||gen_random_uuid()) returning id into setup;
  return setup;
end;
$$;

select results_eq($$ select plan->>'amountCents',plan->>'includedSeats',plan->>'credits'
  from (select public.account_subscription_plan(key) as plan from unnest(array['beta','standard','pro','ultra']) key) plans $$,
  $$ values ('999','1','250'),('1999','1','500'),('3599','3','1500'),('5999','6','3000') $$,
  'Alle vier Pakete verwenden die freigegebenen Preise, Plätze und KI-Kontingente');
select ok(not has_function_privilege('authenticated','public.account_subscription_checkout_claim(uuid,text,integer)','EXECUTE'),
  'Checkoutansprüche können nur serverseitig reserviert werden');
select ok(not has_function_privilege('authenticated','public.account_subscription_apply(uuid,bigint,text,text,timestamptz,text,timestamptz,timestamptz,text,uuid,timestamptz,integer)','EXECUTE'),
  'Kunden können keine bezahlten Paketwechsel bestätigen');
select ok(not has_table_privilege('authenticated','public.account_subscription_changes','SELECT'),
  'Stripe-Preisvorschauen bleiben privat');
select ok(not has_table_privilege('authenticated','public.account_subscription_credit_grants','INSERT'),
  'Gutschriften lassen sich nicht vom Browser erfinden');

select is((public.account_beta_checkout_claim(:'payer',3)).seats,3,'Alte Beta-Buchung mit drei Plätzen bleibt buchbar');
select is((pg_temp.pay(:'payer','beta','in_test_beta',date_trunc('second',now())-interval '15 days',
  date_trunc('second',now())+interval '15 days',2)).addon_seats,2,'Drei alte Beta-Plätze werden als ein Paketplatz und zwei Zusätze übernommen');
select throws_ok(format($sql$
  select public.account_subscription_apply(account_id, revision - 1, subscription_id, 'active',
    null, plan_key, paid_from, paid_until, 'in_stale_new_invoice', null, null, addon_seats)
  from public.cloud_beta_subscriptions where account_id = %L
$sql$, :'payer'), 'PT409', 'Buchungsstand erneut abrufen',
  'Eine veraltete Abo-Buchung endet als Konflikt statt als Serialization-Retry');
select is((select count(*) from public.account_subscription_credit_grants
  where stripe_invoice_id = 'in_stale_new_invoice'), 0::bigint,
  'Bei einem Versionskonflikt werden keine Credits gebucht');
select ok((select (public.account_subscription_apply(account_id, revision - 1,
  subscription_id, 'active', null, plan_key, paid_from, paid_until, 'in_test_beta', null, null, addon_seats)).revision
  = revision from public.cloud_beta_subscriptions where account_id = :'payer'),
  'Die Wiederholung einer bereits verbuchten Rechnung bleibt ohne Änderung erfolgreich');
select is((select count(*) from public.account_subscription_credit_grants
  where stripe_invoice_id = 'in_test_beta'), 1::bigint,
  'Die Wiederholung bucht eine bereits verbuchte Rechnung nicht doppelt');

update public.workspace_licenses set starts_at = now()-interval '91 days',ends_at = now()-interval '1 day' where workspace_id = :'workspace';
select ok(public.workspace_access_is_valid(:'workspace'),'Das bezahlte Beta-Abo überlebt das Ende der kostenlosen Beta');
select is(public.account_subscription_workspace_paid_until(:'workspace'),date_trunc('second',now())+interval '15 days',
  'Der bezahlte Monat bestimmt das Zugangsende');
delete from public.workspace_licenses where workspace_id = :'workspace';
select is(public.account_subscription_workspace_paid_until(:'workspace'),date_trunc('second',now())+interval '15 days',
  'Die bezahlte Vertragslaufzeit ist unabhängig vom früheren Testeintrag');
select is(public.account_beta_status(:'payer')->>'betaEligible','true','Ein laufendes Beta-Paket bleibt ohne Testeintrag verfügbar');
select lives_ok(format('select public.account_subscription_validate_change((select b from public.cloud_beta_subscriptions b where account_id=%L),%L)',:'payer','pro'),
  'Ein Upgrade aus dem bezahlten Beta-Tarif braucht keine kostenlose Testlizenz');
insert into public.workspace_licenses(workspace_id,access_source,status,granted_days,starts_at,ends_at,ended_at)
  values(:'workspace','subscription','expired',90,now()-interval '91 days',now()-interval '1 day',now()-interval '1 day');
select ok(public.workspace_access_is_valid(:'workspace'),'Ein als Abonnent geführter Bereich benötigt keine aktive Testlizenz');
update public.cloud_beta_subscriptions set cancels_at = now()+interval '2 days' where account_id = :'payer';
select is(public.account_subscription_workspace_paid_until(:'workspace'),now()+interval '2 days','Eine echte Kündigung begrenzt die Laufzeit');
update public.cloud_beta_subscriptions set cancels_at = null where account_id = :'payer';
select is(public.account_beta_credit_balance(:'payer',:'workspace')->>'credits','250','Die erste bestätigte Periode hat 250 Credits');
select is(public.account_beta_credit_balance(:'payer',:'workspace')->>'personalCreditsAllowed','false','Ein bezahlter Kunde erhält kein zusätzliches Testbudget');
select is(public.account_beta_credit_balance(:'payer',:'foreign_workspace')->>'credits','0','Adminrolle in fremdem Bereich überträgt das eigene Guthaben nicht');
select is(pg_temp.add_setup(:'payer',:'workspace','included') > 0,true,'Vorhandener Paketproxy wird eingerichtet');
select is(pg_temp.add_setup(:'payer',:'workspace','addon-a') > 0,true,'Erster separat bezahlter Proxy wird eingerichtet');
select is(pg_temp.add_setup(:'payer',:'workspace','addon-b') > 0,true,'Zweiter separat bezahlter Proxy wird eingerichtet');
savepoint before_addons;
create function pg_temp.addon_quote(p_actor uuid,p_count integer)
returns public.account_subscription_changes language plpgsql as $$
declare booking public.cloud_beta_subscriptions;
begin
  select * into strict booking from public.cloud_beta_subscriptions where account_id = p_actor;
  return public.account_subscription_change_create(p_actor,booking.id,booking.revision,jsonb_build_object(
    'kind','addon','sourcePlanKey',booking.plan_key,'targetPlanKey',booking.plan_key,'subscriptionId',booking.subscription_id,
    'additionalSeats',p_count,'addonSeats',booking.addon_seats+p_count+public.account_cloud_addon_seats(booking),
    'amountDueCents',999*p_count,'nextAmountCents',999*p_count,
    'periodStart',booking.paid_from,'periodEnd',booking.paid_until,'expiresAt',now()+interval '10 minutes',
    'prorationDate',extract(epoch from date_trunc('second',now()))::bigint));
end;
$$;
select ok(not has_function_privilege('authenticated','public.account_subscription_validate_quote(public.cloud_beta_subscriptions,jsonb)','EXECUTE'),
  'Die Nachbuchungsprüfung ist nur serverseitig verfügbar');
select throws_ok(format('select pg_temp.addon_quote(%L,8)',:'payer'),'55000',null,'Keine Buchung über dem Bereichslimit');
select throws_ok(format('select pg_temp.addon_quote(%L,0)',:'payer'),'55000',null,'Keine leere Nachbuchung');
select (pg_temp.addon_quote(:'payer',2)).id as addon \gset
update public.cloud_beta_subscriptions set subscription_status = 'past_due' where account_id = :'payer';
select throws_ok(format('select public.account_subscription_change_claim(%L,%L)',:'payer',:'addon'),'55000',null,
  'Zahlungsrückstand sperrt auch eine bestehende Vorschau');
update public.cloud_beta_subscriptions set subscription_status = 'active' where account_id = :'payer';
select public.account_subscription_change_claim(:'payer',:'addon');
select public.account_subscription_change_update(:'addon','pending_payment','in_test_addon');
select is(public.account_beta_status(:'payer')->>'seats','3','Offene Zahlung gibt keinen Platz frei');
select throws_ok(format('select pg_temp.quote(%L,%L)',:'payer','pro'),'55000',null,'Eine Nachbuchung blockiert parallelen Paketwechsel');
select throws_ok(format('select pg_temp.pay(%L,%L,%L,%L,%L,5,%L,%L)',:'payer','beta','in_other',
  date_trunc('second',now())-interval '15 days',date_trunc('second',now())+interval '15 days',:'addon',date_trunc('second',now())),
  '22023',null,'Die Rechnung muss zur Nachbuchung passen');
create function pg_temp.pay_addon(p_id uuid,p_end timestamptz,p_status text default 'active')
returns text language sql as $$
  select public.account_cloud_addon_apply(c.account_id,c.id,c.details->>'subscriptionId','sub_extra',p_status,
    'in_test_addon',p_end,null,c.addon_reconciled_at)
  from public.account_subscription_changes c where c.id=p_id;
$$;
select is(pg_temp.pay_addon(:'addon',now()+interval '1 month'),'applied','Separat bezahlte Nachbuchung wird übernommen');
select is(public.account_beta_status(:'payer')->>'seats','5','Zwei neue Plätze nach Zahlung');
select is(pg_temp.pay_addon(:'addon',now()+interval '1 month'),'applied','Erneuter Abgleich bleibt einmalig');
select is(public.account_beta_status(:'payer')->>'addonSeats','4','Doppelte Bestätigung erhöht die Menge nicht');
select is((select seats from public.cloud_beta_subscriptions where account_id=:'payer'),3,'Hauptabo bleibt unverändert');
select throws_ok(format('select pg_temp.addon_quote(%L,6)',:'payer'),'55000',null,'Nachbuchungen zählen gegen das Limit');
select is(public.account_beta_credit_balance(:'payer',:'workspace')->>'credits','250','Nachbuchung vergibt keine KI-Credits');
select ok(pg_temp.add_setup(:'payer',:'workspace','new-addon') > 0,'Bezahlter Platz ist für Vinted nutzbar');
select is((select count(*) from public.marketplace_cloud_setups where addon_change_id=:'addon'),1::bigint,'Nachbuchung hat eine eigene Zuordnung');
update public.cloud_beta_subscriptions set cancels_at = now()+interval '15 days' where account_id=:'payer';
select is(public.account_beta_status(:'payer')->>'seats','5','Vorgemerkte Kündigung beendet keine Nachbuchung');
update public.cloud_beta_subscriptions set cancels_at = null where account_id=:'payer';
select is(public.account_beta_status(:'payer')->>'seats','5','Nach Rücknahme bleiben alle Plätze erhalten');
select (pg_temp.quote(:'payer','pro')).id as addon_upgrade \gset
select public.account_subscription_change_claim(:'payer',:'addon_upgrade');
select pg_temp.pay(:'payer','pro','in_extra_upgrade',date_trunc('second',now())-interval '15 days',
  date_trunc('second',now())+interval '15 days',2,:'addon_upgrade',date_trunc('second',now()));
select is(public.account_beta_status(:'payer')->>'seats','7','Beim Upgrade bleiben die zwei separat bezahlten Plätze zusätzlich zu drei Paketplätzen und zwei Altplätzen');
select (pg_temp.quote(:'payer','standard')).id as addon_downgrade \gset
select public.account_subscription_change_claim(:'payer',:'addon_downgrade');
select public.account_subscription_change_update(:'addon_downgrade','scheduled',null,'sched_extra');
select is(public.account_beta_status(:'payer')->>'addonSeats','4','Geplanter Tarifwechsel lässt alle Zusatzplätze bestehen');
select is((public.account_beta_status(:'payer')->'cloudAccountBookings'->0->>'paidUntil')::timestamptz,
  now()+interval '1 month','Monatstermin bleibt von den Tarifwechseln unabhängig');
update public.cloud_beta_subscriptions set subscription_status='canceled' where account_id=:'payer';
select is(public.account_beta_status(:'payer')->'cloudAccountBookings','[]'::jsonb,'Keine Extras ohne Mitgliedschaft');
update public.cloud_beta_subscriptions set subscription_status='active' where account_id=:'payer';
select is(pg_temp.pay_addon(:'addon',null,'canceled'),'canceled','Ein einzelner Zusatz kann auslaufen');
select public.cloud_beta_release_expired();
select is((select state::text from public.marketplace_cloud_setups where addon_change_id=:'addon'),'cleanup_pending','Zugeordnete IP wird freigegeben');
select is((select count(*) from public.marketplace_cloud_setups where addon_change_id is null and workspace_id=:'workspace' and state='cleanup_pending'),0::bigint,'Alle bisherigen Plätze bleiben erhalten');
rollback to before_addons;

create temporary table original_setups as select id,cloud_ip_id,connection_id,provider_profile_id,cloud_subscription_id
  from public.marketplace_cloud_setups where requested_by = :'payer';
-- So sahen die vorhandenen Datensätze vor Einführung der ausdrücklichen Zuordnung aus.
update public.cloud_beta_subscriptions set addon_seats = null where account_id = :'payer';
update public.marketplace_cloud_setups set subscription_slot_type = null where requested_by = :'payer';
select is(public.reserve_listing_ai_credits(gen_random_uuid(),:'payer',:'workspace','rewrite','test',100,1000),
  'reserved','Verbrauch der alten Periode bleibt vor dem Wechsel bestehen');
insert into public.listing_ai_credit_purchases(account_id,stripe_session_id,stripe_payment_intent_id,credits,amount_cents)
  values(:'payer','cs_test_plan_credits','pi_test_plan_credits',500,990);

select (pg_temp.quote(:'payer','pro')).id as upgrade \gset
select (pg_temp.quote(:'payer','ultra')).id as competing_upgrade \gset
select is((public.account_subscription_change_claim(:'payer',:'upgrade')).status,'processing','Der erste Wechsel wird exklusiv beansprucht');
select throws_ok(format('select public.account_subscription_change_claim(%L,%L)',:'payer',:'competing_upgrade'),
  '55000','Ein Paketwechsel ist bereits in Bearbeitung','Zwei Checkout-Tabs lösen keine zwei Upgrades aus');
select is((public.account_subscription_change_claim(:'payer',:'upgrade')).id,:'upgrade'::uuid,'Wiederholung desselben Claims bleibt idempotent');
select is((pg_temp.pay(:'payer','pro',null,date_trunc('second',now())-interval '15 days',
  date_trunc('second',now())+interval '15 days',2,:'upgrade',date_trunc('second',now()))).plan_key,'beta',
  'Eine noch offene Zahlung ändert weder Paket noch Kontingente');
select is((pg_temp.pay(:'payer','pro','in_test_upgrade',date_trunc('second',now())-interval '15 days',
  date_trunc('second',now())+interval '15 days',2,:'upgrade',date_trunc('second',now()))).plan_key,'pro',
  'Bezahlter und angewandter Wechsel aktiviert Pro');
select is(public.account_beta_credit_balance(:'payer',:'workspace')->>'credits','875','Halbe Restperiode gibt nur 625 zusätzliche Credits');
select is(public.account_beta_credit_balance(:'payer',:'workspace')->>'planUsed','100','Die bereits verbrauchten 100 Credits werden nicht zurückgesetzt');
select is(public.listing_ai_purchased_credit_balance(:'payer'),500::bigint,'Gekauftes Guthaben bleibt beim Upgrade unverändert');
select is(public.account_beta_status(:'payer')->>'includedSeats','3','Pro enthält drei Paketplätze');
select is(public.account_beta_status(:'payer')->>'addonSeats','2','Zwei separat gebuchte Proxys bleiben zusätzlich bestehen');
select is(public.account_beta_status(:'payer')->>'includedUsed','1','Nur der vorhandene Paketproxy belegt das neue Inklusivkontingent');
select is(public.account_beta_status(:'payer')->>'addonUsed','2','Gekaufte Proxys werden nicht in Inklusivplätze umgewandelt');
select is(public.account_beta_status(:'payer')->>'seats','5','Drei neue Inklusivplätze und zwei alte Zusätze ergeben fünf Plätze');
select results_eq($$ select id,cloud_ip_id,connection_id,provider_profile_id,cloud_subscription_id from public.marketplace_cloud_setups
  where id in (select id from original_setups) order by id $$,
  $$ select * from original_setups order by id $$,'Upgrade erhält jede bestehende IP, Verbindung und Profilzuordnung');
select is((pg_temp.pay(:'payer','pro','in_test_upgrade',date_trunc('second',now())-interval '15 days',
  date_trunc('second',now())+interval '15 days',2,:'upgrade',date_trunc('second',now()))).period_credit_granted,875,
  'Wiederholte Rechnung erzeugt keine zweite Gutschrift');
select is((public.account_subscription_change_update(:'upgrade','pending_payment','in_test_upgrade')).status,'applied',
  'Eine verspätete HTTP-Antwort setzt den bereits bestätigten Webhook nicht zurück');
select is((select count(*) from public.account_subscription_credit_grants where stripe_invoice_id = 'in_test_upgrade'),1::bigint,
  'Für eine Upgrade-Rechnung existiert genau eine Guthabenbuchung');
select throws_ok(format('select pg_temp.pay(%L,%L,%L,%L::timestamptz,%L::timestamptz,2,%L::uuid,%L::timestamptz)',
  :'payer','pro','in_test_upgrade_duplicate',date_trunc('second',now())-interval '15 days',
  date_trunc('second',now())+interval '15 days',:'upgrade',date_trunc('second',now())),
  '22023','Bezahlter Paketwechsel passt nicht zur Preisvorschau','Eine zweite Rechnung kann denselben Wechsel nicht noch einmal gutschreiben');

select pg_temp.add_setup(:'payer',:'workspace','included-second') as second_included \gset
select throws_ok(format('select pg_temp.quote(%L,%L)',:'payer','standard'),
  'P0002','Reduziere zuerst Deine im Paket enthaltenen Cloud-Konten auf 1.','Downgrade verlangt die ausdrückliche Reduzierung belegter Paketplätze');
update public.marketplace_cloud_setups set state = 'cancelled' where id = :'second_included';
select (pg_temp.quote(:'payer','standard')).id as downgrade \gset
select is((public.account_subscription_change_claim(:'payer',:'downgrade')).status,'processing','Ein passender Downgrade lässt sich vormerken');
select throws_ok(format('select public.marketplace_cloud_actor_limit_reached(%L,%L)',:'workspace',:'payer'),
  'P5101','Der geplante Paketwechsel erlaubt keine weiteren Cloud-Konten. Hebe den Wechsel zuerst auf.',
  'Schon während der Stripe-Anfrage kann keine neue Einrichtung die Downgradegrenze überbuchen');
select is((public.account_subscription_change_update(:'downgrade','scheduled',null,'sub_sched_test')).status,'scheduled','Stripe bestätigt den Wechsel zum Periodenende');
select is(public.account_beta_status(:'payer')->>'planKey','pro','Das bisher bezahlte Paket bleibt bis Periodenende aktiv');
select is(public.account_beta_status(:'payer')->>'includedSeats','3','Vorgemerkter Downgrade entzieht die bezahlte Kapazität nicht vorzeitig');
select is(public.account_beta_credit_balance(:'payer',:'workspace')->>'credits','875','Auch Credits bleiben bis zur regulären Erneuerung erhalten');
select is((public.account_subscription_change_update(:'downgrade','canceled')).status,'canceled','Vorgemerkter Wechsel lässt sich aufheben');
select is(public.account_beta_status(:'payer')->>'scheduledPlanKey',null,'Aufheben entfernt die Vormerkung');
select is(public.marketplace_cloud_actor_limit_reached(:'workspace',:'payer'),false,'Nach Aufhebung sind die übrigen Pro-Plätze wieder belegbar');

select (pg_temp.quote(:'payer','standard')).id as next_downgrade \gset
select public.account_subscription_change_claim(:'payer',:'next_downgrade');
select public.account_subscription_change_update(:'next_downgrade','scheduled',null,'sub_sched_next');
-- Der Test setzt ausschließlich die simulierte Periodengrenze auf jetzt.
update public.cloud_beta_subscriptions set paid_until = date_trunc('second',now()) where account_id = :'payer';
update public.account_subscription_changes set details = jsonb_set(details,'{periodEnd}',to_jsonb(date_trunc('second',now())))
  where id = :'next_downgrade';
select is((pg_temp.pay(:'payer','standard','in_test_renewal',date_trunc('second',now()),
  date_trunc('second',now())+interval '30 days',2)).plan_key,'standard','Erst die bezahlte Folgeperiode aktiviert Standard');
select is(public.account_beta_credit_balance(:'payer',:'workspace')->>'credits','500','Erneuerung ersetzt den alten Rest durch genau 500 Credits');
select is(public.account_beta_credit_balance(:'payer',:'workspace')->>'planUsed','0','Verbrauch der früheren Periode verbraucht das neue Monatsbudget nicht');
select is(public.listing_ai_purchased_credit_balance(:'payer'),500::bigint,'Dauerhaft gekaufte Credits überstehen die Erneuerung');
select is(public.account_beta_status(:'payer')->>'scheduledPlanKey',null,'Wirksamer Downgrade entfernt die Vormerkung');
select is((select status from public.account_subscription_changes where id = :'next_downgrade'),'applied','Geplanter Wechsel wird einmalig als angewandt markiert');
select is((pg_temp.pay(:'payer','beta','in_test_beta',date_trunc('second',now())-interval '15 days',
  date_trunc('second',now())+interval '15 days',2)).plan_key,'standard','Alte Rechnung setzt den neueren Tarif nicht zurück');
select is(public.reserve_listing_ai_credits(gen_random_uuid(),:'payer',:'workspace','rewrite','test',500,1000),'reserved','Das neue volle Monatsbudget ist verfügbar');
select is(public.reserve_listing_ai_credits(gen_random_uuid(),:'payer',:'workspace','generate-tryon','test',10,1000),'reserved','Nach Monatsende greift nur tatsächlich gekauftes Zusatzguthaben');
select is(public.listing_ai_purchased_credit_balance(:'payer'),490::bigint,'Kein verstecktes persönliches 1000-Credit-Budget vor dem Kaufguthaben');

update public.workspace_licenses set starts_at = now()-interval '90 days',ends_at = now()-interval '1 day' where workspace_id = :'workspace';
select ok(public.workspace_access_is_valid(:'workspace'),'Regulär bezahlter Tarif bleibt nach Ablauf der Beta zugänglich');
update public.workspace_licenses set status = 'suspended' where workspace_id = :'workspace';
select ok(not public.workspace_access_is_valid(:'workspace'),'Bezahltes Abo übergeht keine ausdrückliche Sperre');
update public.workspace_licenses set status = 'active' where workspace_id = :'workspace';
select is((pg_temp.pay(:'payer','standard','in_test_renewal',date_trunc('second',now()),
  date_trunc('second',now())+interval '30 days',2,null,null,'canceled')).subscription_status,'canceled',
  'Eine schon gebuchte Rechnung verhindert die spätere Statusbestätigung nicht');
select is(public.account_beta_credit_balance(:'payer',:'workspace')->>'personalCreditsAllowed','false','Kündigung schenkt keine weiteren Beta-Testcredits');
select is(public.listing_ai_purchased_credit_balance(:'payer'),490::bigint,'Kündigung lässt gekauftes Guthaben bestehen');

update public.workspace_licenses set starts_at = now()-interval '90 days',ends_at = now()-interval '1 day' where workspace_id = :'foreign_workspace';
select is(public.workspace_access_is_valid(:'foreign_workspace'),false,'Abgelaufener Zugang ohne bezahlten Tarif liefert ausdrücklich false statt null');
select throws_ok(format('select public.account_subscription_checkout_claim(%L,''standard'',0)',:'other'),
  'P0001','team_limit_reached','Auch nach Beta-Ende darf Standard keinen zweiten Teamplatz belegen');
delete from public.workspace_members where workspace_id=:'foreign_workspace' and user_id=:'payer';
select is((public.account_subscription_checkout_claim(:'other','standard',0)).seats,1,'Abgelaufene Beta darf einen regulären Tarif buchen');
select is((pg_temp.pay(:'other','standard','in_test_other',date_trunc('second',now())-interval '1 day',
  date_trunc('second',now())+interval '29 days')).period_credit_granted,500,'Standard erhält 500 Credits ohne Beta-Testguthaben');
select is(public.account_beta_credit_balance(:'other',null)->>'credits','500','Kontoweite Budgetanzeige funktioniert ohne Workspacewechsel');
select throws_ok(format('select public.account_subscription_change_claim(%L,%L)',:'other',:'upgrade'),'P0002',null,
  'Fremde Konten können keine Preisvorschau übernehmen');
select (pg_temp.quote(:'other','ultra')).id as other_upgrade \gset
select public.account_subscription_change_claim(:'other',:'other_upgrade');
select pg_temp.pay(:'other','ultra','in_test_other_upgrade',date_trunc('second',now())-interval '1 day',
  date_trunc('second',now())+interval '29 days',0,:'other_upgrade',date_trunc('second',now()));
select pg_temp.add_setup(:'other',:'foreign_workspace','external-'||number) from generate_series(1,6) number;
create temporary table other_setups as select id,cloud_ip_id,connection_id,provider_profile_id,state
  from public.marketplace_cloud_setups where requested_by = :'other';
-- Ein außerhalb der App bestätigter kleinerer Tarif erhält Daten, blockiert aber weitere Belegung.
update public.cloud_beta_subscriptions set paid_until = date_trunc('second',now()) where account_id = :'other';
select pg_temp.pay(:'other','standard','in_test_external_downgrade',date_trunc('second',now()),date_trunc('second',now())+interval '30 days');
select is(public.account_beta_status(:'other')->>'capacityBlocked','true','Unerwartete Überbelegung wird ausdrücklich gemeldet');
select is(public.marketplace_cloud_actor_limit_reached(:'foreign_workspace',:'other'),true,'Überbelegung gibt keine weiteren Plätze frei');
select throws_ok(format('select pg_temp.add_setup(%L,%L,%L)',:'other',:'foreign_workspace','external-overflow'),
  '42501','Kein freier Cloud-Platz','Auch der direkte Einrichtungsweg kann die Überbelegung nicht vergrößern');
select public.cloud_beta_release_expired();
select results_eq($$ select id,cloud_ip_id,connection_id,provider_profile_id,state from public.marketplace_cloud_setups
  where id in (select id from other_setups) order by id $$,$$ select * from other_setups order by id $$,
  'Unerwarteter Downgrade löscht, stoppt oder ersetzt keine bestehenden IP-Zuordnungen');
select * from finish();
rollback;
