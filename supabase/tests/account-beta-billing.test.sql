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
insert into public.marketplace_cloud_pool_members(user_id,capacity) values(:'payer',3);
select is(public.marketplace_cloud_ip_capacity(:'other'),1,'Freigabe gilt nicht für einen anderen Inhaber');
insert into public.workspaces(id,name) values (:'winter','Winter'),(:'summer','Sommer'),(:'foreign_space','Fremdes Konto');
insert into public.workspace_members(workspace_id,user_id,role) values
 (:'winter',:'payer','owner'),(:'summer',:'payer','owner'),(:'foreign_space',:'other','owner');
insert into public.workspace_licenses(workspace_id,access_source,status,granted_days,starts_at,ends_at)
 select id,'beta','active',90,now(),now()+interval '90 days' from public.workspaces where id in (:'winter',:'summer',:'foreign_space');
-- Für beide Konten zählen nur die ausdrücklich angelegten Beta-Bereiche.
update public.workspaces set archived_at=now() where id not in (:'winter',:'summer',:'foreign_space')
 and id in (select workspace_id from public.workspace_members where user_id in (:'payer',:'other') and role='owner');
-- Kein vorfinanzierter Bestand. Alle Anbieterantworten im Test bleiben in dieser Transaktion.
update public.marketplace_cloud_ips set enabled=false where enabled;
select is(public.account_beta_checkout_capacity(:'payer'),20,'Beide eigenen Bereiche bieten zusammen zwanzig nutzbare Plätze');
select ok(not has_function_privilege('authenticated','public.account_beta_checkout_claim(uuid,integer)','EXECUTE'),'Buchungen brauchen die authentifizierte Serverfunktion');
update public.workspace_licenses set starts_at=now()-interval '2 days',ends_at=now()-interval '1 day' where workspace_id=:'foreign_space';
select throws_ok(format('select public.account_beta_checkout_claim(%L,1)',:'other'),'42501','Kein buchbarer Beta-Zugang','Abgelaufene Beta sperrt den kontoweiten Checkout');
update public.workspace_licenses set starts_at=now(),ends_at=now()+interval '10 days' where workspace_id=:'foreign_space';
select is(public.account_beta_status(:'other')->>'eligible','true','Aktive Beta mit weniger als einem Monat Laufzeit kann buchen');
select is((public.account_beta_checkout_claim(:'payer',3)).seats,3,'Drei Plätze für das gesamte Konto reserviert');
select is((public.account_beta_checkout_claim(:'other',1)).seats,1,'Anderer Kunde kann ebenfalls ohne Bestand buchen');
update public.workspace_licenses set ends_at=now()+interval '90 days' where workspace_id=:'foreign_space';
select is(public.account_beta_status(:'payer')->>'paid','false','Checkout allein schaltet keine Plätze frei');
select is(public.account_beta_credit_balance(:'payer',:'winter')->>'credits','0','Unbezahlte Monate erhalten keine KI-Credits');

update public.cloud_beta_subscriptions set subscription_status='active', paid_from=now()-interval '1 day',paid_until=now()+interval '29 days' where account_id=:'payer';
-- Historischer Fremdzugang zur Prüfung der Kontotrennung, keine neue Beta-Buchung mit zwei Personen.
insert into public.workspace_members(workspace_id,user_id,role) values (:'foreign_space',:'payer','admin');
select is(public.account_beta_credit_balance(:'payer',:'foreign_space')->>'credits','0','Eigene Credits bleiben in den eigenen Bereichen');
select is(public.account_beta_credit_balance(:'other',:'winter')->>'credits','0','Anderes Konto kann Guthaben nicht übernehmen');
select is((select count(*) from public.marketplace_cloud_ip_purchases where requested_by=:'payer'),0::bigint,'Zahlung löst keine IP-Bestellung aus');
select is(public.account_beta_free_inventory(),0,'Drei bezahlte Plätze benötigen keine vorrätige IP');
create function pg_temp.add_cloud_account(p_actor uuid,p_space uuid,p_order text)
returns text[] language plpgsql as $$
declare request_id uuid:=gen_random_uuid(); attempt_id uuid:=gen_random_uuid(); name text:='Cloud '||p_order; steps text[];
begin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',p_actor::text,true);
  steps:=array[public.marketplace_cloud_setup_begin(p_space,null,request_id,name)->>'status'];
  reset role;
  if steps[1]='ready' then return steps; end if;
  set local role service_role;
  perform set_config('request.jwt.claim.sub','',true);
  steps:=array_append(steps,public.marketplace_cloud_ip_purchase('claim',p_space,request_id,null,name,p_actor,attempt_id,460,null)->>'status');
  steps:=array_append(steps,public.marketplace_cloud_ip_purchase('claim',p_space,request_id,null,name,p_actor,attempt_id,460,null)->>'status');
  perform public.marketplace_cloud_ip_purchase('ordered',p_space,request_id,null,name,p_actor,attempt_id,null,p_order);
  -- An dieser Stelle würde der Anbieter eine bezahlte und geprüfte IP liefern.
  insert into public.marketplace_cloud_ips(network_id,exit_ip_fingerprint,order_reference,country_code,expires_at,enabled,verified_at)
    values('demand-'||p_order,md5(p_order)||md5(p_order),p_order,'DE',now()+interval '30 days',true,now());
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',p_actor::text,true);
  steps:=array_append(steps,public.marketplace_cloud_setup_begin(p_space,null,gen_random_uuid(),'Parallel')->>'status');
  steps:=array_append(steps,public.marketplace_cloud_setup_begin(p_space,null,request_id,name)->>'status');
  steps:=array_append(steps,public.marketplace_cloud_setup_begin(p_space,null,request_id,name)->>'status');
  reset role;
  set local role service_role;
  perform set_config('request.jwt.claim.sub','',true);
  steps:=array_append(steps,public.marketplace_cloud_ip_purchase('complete',p_space,request_id,null,name,p_actor,null,null,null)->>'status');
  reset role;
  return steps;
end;
$$;
\set expected '{no_capacity,submit,purchase_pending,no_capacity,ready,ready,completed}'
select is(pg_temp.add_cloud_account(:'payer',:'winter','61001'),:'expected'::text[],'Erste Einrichtung bestellt genau einmal und bindet die eigene IP');
select is((select count(*) from public.marketplace_cloud_ip_purchases where requested_by=:'payer'),1::bigint,'Zwei ungenutzte Plätze kosten keine weiteren IPs');
select is(pg_temp.add_cloud_account(:'payer',:'winter','61002'),array['ready'],'Zweites Cloud-Konto nutzt den Bestand');
set local role authenticated;
select set_config('request.jwt.claim.sub',:'payer',true);
select results_eq(format('select * from public.vinted_cloud_account_capacity(%L)',:'summer'),$$values (2,1)$$,'Dritter Platz bleibt im zweiten Bereich verfügbar');
reset role;
select is(pg_temp.add_cloud_account(:'payer',:'summer','61003'),array['ready'],'Drittes Cloud-Konto nutzt denselben Bestand');
set local role authenticated;
select set_config('request.jwt.claim.sub',:'payer',true);
select results_eq(format('select * from public.vinted_cloud_account_capacity(%L)',:'winter'),$$values (3,0)$$,'Alle drei Plätze sind kontoweit belegt');
select is(public.marketplace_cloud_setup_begin(:'winter',null,gen_random_uuid(),'Viertes Konto')->>'status','limit_reached','Ein vierter Platz ist gesperrt');
reset role;
set local role service_role;
select set_config('request.jwt.claim.sub','',true);
select is(public.marketplace_cloud_ip_purchase('claim',:'winter',gen_random_uuid(),null,'Viertes Konto',:'payer',gen_random_uuid(),460,null)->>'status',
  'limit_reached','Auch der Zahlungsworker kann für ein viertes Konto keine IP kaufen');
reset role;
select is((select count(*) from public.marketplace_cloud_ip_purchases where requested_by=:'payer'),1::bigint,'Eine Bestellung für drei tatsächlich eingerichtete Konten');

savepoint extra_account;
update public.cloud_beta_subscriptions set subscription_id='sub_monthly' where account_id=:'payer';
insert into public.account_subscription_changes(account_id,booking_id,expected_revision,details,expires_at,status)
  select account_id,id,revision,jsonb_build_object('kind','addon','subscriptionId',subscription_id,'additionalSeats',1),
    now()+interval '10 minutes','processing'
  from public.cloud_beta_subscriptions where account_id=:'payer' returning id as extra_id \gset
select public.account_cloud_addon_apply(:'payer',:'extra_id','sub_monthly','sub_extra','active','in_extra',now()+interval '1 month',null,null);
set local role authenticated;
select set_config('request.jwt.claim.sub',:'payer',true);
select results_eq(format('select * from public.vinted_cloud_account_capacity(%L)',:'winter'),$$values (3,1)$$,
  'Die bezahlte Nachbuchung erweitert das verfügbare Kontingent');
reset role;
select is(pg_temp.add_cloud_account(:'payer',:'winter','61004'),:'expected'::text[],
  'Auch bei ausgeschöpftem Hauptabo erhält der nachgebuchte Platz eine eigene IP');
select is((select count(*) from public.marketplace_cloud_setups where addon_change_id=:'extra_id'),1::bigint,
  'Die neue Einrichtung gehört zur Nachbuchung');
select is(public.marketplace_cloud_ip_purchase('inspect',:'winter',gen_random_uuid(),null,'Fünftes Konto',:'payer',null,null,null)->>'status',
  'limit_reached','Ein weiterer Kauf bleibt ohne bezahlten Platz gesperrt');
select is((select count(*) from public.marketplace_cloud_ip_purchases where requested_by=:'payer'),2::bigint,'Erst der vierte Zugang benötigt Bestellung zwei');
update public.marketplace_cloud_setups set state='completed',provider_profile_id='chromium_'||public_id
  where requested_by=:'payer';
insert into public.marketplace_browser_profiles(workspace_id,connection_id,provider_profile_id)
  select workspace_id,connection_id,provider_profile_id from public.marketplace_cloud_setups where requested_by=:'payer';
update public.marketplace_connections set execution_mode='cloud' where id in
  (select connection_id from public.marketplace_cloud_setups where requested_by=:'payer');
update public.marketplace_cloud_setups set state='cancelled' where requested_name='Cloud 61001';
select ok(not has_function_privilege('authenticated','public.marketplace_cloud_move(uuid,bigint,uuid,text,text)','execute'),'Kein Umzug durch App-Nutzer');
delete from public.marketplace_cloud_pool_members where user_id=:'payer';
set local role service_role;
select public.marketplace_worker_claim('62300000-0000-4000-8000-000000000041');
select worker_id,worker_epoch from public.marketplace_worker_runtime where id=1 \gset
select ok(public.marketplace_cloud_move(:'worker_id',:worker_epoch,null,null,null) is null,'Kein Wechsel ohne Freigabe');
reset role;
insert into public.marketplace_cloud_pool_members(user_id,capacity) values(:'payer',3);
set local role service_role;
select public.marketplace_cloud_move(:'worker_id',:worker_epoch,null,null,null) as move \gset
select is(:'move'::jsonb->>'fromNetwork','demand-61004','Nur Konto vier wechselt');
select is(:'move'::jsonb->>'toNetwork','demand-61001','Der erste freie Platz wird aufgefüllt');
select is(public.marketplace_cloud_move(:'worker_id',:worker_epoch,null,null,null),:'move'::jsonb,'Neustart setzt denselben Wechsel fort');
savepoint revoked;
reset role;
delete from public.marketplace_cloud_pool_members where user_id=:'payer';
set local role service_role;
select is(public.marketplace_cloud_move(:'worker_id',:worker_epoch,null,null,null)->>'rollback','true','Entzug vor Bestätigung erzwingt die Rückkehr');
select public.marketplace_cloud_move(:'worker_id',:worker_epoch,(:'move'::jsonb->>'setupId')::uuid,:'move'::jsonb->>'profileId',:'move'::jsonb->>'fromNetwork');
select ok(public.marketplace_cloud_move(:'worker_id',:worker_epoch,null,null,null) is null,'Kein neuer Wechsel nach der Rückkehr');
rollback to revoked;
select ok(not public.marketplace_cloud_network_valid(:'winter',(:'move'::jsonb->>'connectionId')::uuid),'Keine Sitzung während der Umstellung');
select public.marketplace_cloud_move(:'worker_id',:worker_epoch,(:'move'::jsonb->>'setupId')::uuid,:'move'::jsonb->>'profileId',:'move'::jsonb->>'toNetwork');
reset role;
select is((select count(distinct cloud_ip_id) from public.marketplace_cloud_setups where state='completed'),1::bigint,'Eine gemeinsame IP nach Abschluss');
select is((select provider_profile_id from public.marketplace_cloud_setups where addon_change_id=:'extra_id'),:'move'::jsonb->>'profileId','Profil und Zusatzbuchung bleiben unverändert');
select ok(not has_function_privilege('authenticated','public.marketplace_proxy_admin(uuid,text,jsonb)','execute'),'Kein direkter Zugriff auf die IP-Verwaltung');
select throws_ok(format('select public.marketplace_proxy_admin(%L,''list'',''{}'')',:'other'),'42501','Nur Betreiber','Nichtbetreiber abgewiesen');
savepoint proxy_admin;
insert into public.platform_operators(user_id) values(:'other');
select id as source from public.marketplace_cloud_ips where order_reference='61001' \gset
select id as target from public.marketplace_cloud_ips where order_reference='61004' \gset
set local role service_role;
select ok(jsonb_array_length(public.marketplace_proxy_admin(:'other','list','{}')->'ips')>=2,'Betreiber sieht den Bestand');
select public.marketplace_proxy_admin(:'other','disable',jsonb_build_object('owner',:'payer','source',:target,'requestId',gen_random_uuid()));
select ok((select not enabled and slot_owner_id=:'payer' from public.marketplace_cloud_ips where id=:target),'Deaktivierung erhält die Kundenbindung');
select public.marketplace_proxy_admin(:'other','enable',jsonb_build_object('owner',:'payer','source',:target,'requestId',gen_random_uuid()));
insert into public.marketplace_cloud_ips(network_id,exit_ip_fingerprint,order_reference,country_code,expires_at,enabled,verified_at,slot_owner_id)
  values('other-customer',repeat('e',64),'61998','DE',now()+interval '30 days',true,now(),:'other') returning id as foreign_ip \gset
select throws_ok(format('select public.marketplace_proxy_admin(%L,''move'',%L)',:'other',
  jsonb_build_object('owner',:'payer','source',:source,'target',:foreign_ip,'setup',:'move'::jsonb->>'setupId',
    'requestId',gen_random_uuid())),'P0001','Kein freier Platz','Keine Zuordnung zwischen Kunden');
select public.marketplace_proxy_admin(:'other','retire',jsonb_build_object('owner',:'other','source',:foreign_ip,'requestId',gen_random_uuid()));
select throws_ok(format('select public.marketplace_proxy_admin(%L,''enable'',%L)',:'other',
  jsonb_build_object('owner',:'other','source',:foreign_ip,'requestId',gen_random_uuid())),'P0001','IP nicht verfügbar','Keine Reaktivierung ausgemusterter IPs');
select throws_ok(format('select public.marketplace_proxy_admin(%L,''retire'',%L)',:'other',
  jsonb_build_object('owner',:'payer','source',:source,'requestId',gen_random_uuid())),'P0001','IP noch belegt','Keine Kündigung belegter IPs');
select public.marketplace_proxy_admin(:'other','move',jsonb_build_object('owner',:'payer','source',:source,'target',:target,
  'setup',:'move'::jsonb->>'setupId','requestId',gen_random_uuid()));
select public.marketplace_cloud_move(:'worker_id',:worker_epoch,null,null,null) as manual \gset
select is(:'manual'::jsonb->>'toNetwork','demand-61004','Betreiber wählt die freie IP');
select public.marketplace_cloud_move(:'worker_id',:worker_epoch,(:'manual'::jsonb->>'setupId')::uuid,:'manual'::jsonb->>'profileId',:'manual'::jsonb->>'toNetwork');
select ok(public.marketplace_cloud_move(:'worker_id',:worker_epoch,null,null,null) is null,'Manuelle Zuordnung bleibt bestehen');
select gen_random_uuid() as booking \gset
select public.marketplace_proxy_admin(:'other','replace',jsonb_build_object('owner',:'payer','source',:target,
  'setups',jsonb_build_array(:'manual'::jsonb->>'setupId'),'requestId',:'booking','price',460));
select throws_ok(format('select public.marketplace_proxy_admin(%L,''buy'',%L)',:'other',
  jsonb_build_object('owner',:'payer','price',460,'requestId',gen_random_uuid())),'P0001','Bestellung nicht möglich','Keine Doppelbuchung bei offener Zahlung');
select public.marketplace_proxy_admin(:'other','ordered',jsonb_build_object('requestId',:'booking','orderId','61999'));
insert into public.marketplace_cloud_ips(network_id,exit_ip_fingerprint,order_reference,country_code,expires_at,enabled,verified_at)
  values('replacement',repeat('d',64),'61999','DE',now()+interval '30 days',true,now());
select is((select slot_owner_id from public.marketplace_cloud_ips where order_reference='61999'),:'payer'::uuid,'Ersatz sofort kundengebunden');
select public.marketplace_cloud_move(:'worker_id',:worker_epoch,null,null,null) as replacement \gset
select ok((select enabled from public.marketplace_cloud_ips where id=:target),'Alte IP bleibt bis zur Bestätigung aktiv');
select public.marketplace_cloud_move(:'worker_id',:worker_epoch,(:'replacement'::jsonb->>'setupId')::uuid,:'replacement'::jsonb->>'profileId',:'replacement'::jsonb->>'toNetwork');
select public.marketplace_proxy_progress();
select ok((select not enabled and admin_retired_at is not null from public.marketplace_cloud_ips where id=:target),'Alte IP nach bestätigtem Umzug ausgemustert');
rollback to proxy_admin;
update public.account_subscription_changes set addon_status='canceled' where id=:'extra_id';
select public.cloud_beta_release_expired();
select is((select subscription_slot_type from public.marketplace_cloud_setups where public_id=(:'move'::jsonb->>'setupId')::uuid and state='completed'),'included','Erst nach Ende des Zusatzpakets übernimmt der freie Inklusivplatz');
rollback to extra_account;

-- Platz zwei wird nach bestätigter Profilbereinigung mehrfach neu belegt.
-- Das Löschen der Verbindung entfernt auch das Setup, darf aber nie die IP freigeben.
create function pg_temp.release_second_slot()
returns void language plpgsql as $$
declare old_connection uuid;
begin
  update public.marketplace_cloud_setups set state='cancelled'
    where cloud_ip_id=(select id from public.marketplace_cloud_ips where order_reference='61001') and cloud_ip_slot=2
      and state='reserved' returning connection_id into strict old_connection;
  delete from public.marketplace_connections where id=old_connection;
end;
$$;
select pg_temp.release_second_slot();
select is(public.account_beta_free_inventory(),0,'Eine freie Restlaufzeit ist kein öffentlicher Vorrat');
update public.cloud_beta_subscriptions set subscription_status='active', paid_from=now()-interval '1 day',
  paid_until=now()+interval '29 days' where account_id=:'other';
set local role authenticated;
select set_config('request.jwt.claim.sub',:'other',true);
select is(public.marketplace_cloud_setup_begin(:'foreign_space',null,gen_random_uuid(),'Fremdes Konto')->>'status',
  'no_capacity','Ein anderer Kunde erhält die freie IP nicht');
reset role;
set local role service_role;
select is(public.marketplace_cloud_ip_purchase('inspect',:'foreign_space',gen_random_uuid(),null,'Fremd',:'other',null,null,null)->>'status',
  'missing','Auch die Kaufprüfung zählt nur eigene oder ungebundene IPs');
select is(public.marketplace_cloud_ip_purchase('claim',:'winter',gen_random_uuid(),null,'Ersatz',:'payer',gen_random_uuid(),460,null)->>'status',
  'available','Keine Zahlungsfreigabe bei verfügbarer eigener Restlaufzeit');
reset role;
insert into public.marketplace_cloud_ips(network_id,exit_ip_fingerprint,order_reference,country_code,expires_at,enabled,verified_at)
  values ('spare-slot-test',repeat('c',64),'61009','DE',now()+interval '60 days',true,now());
create function pg_temp.reuse_slot(p_actor uuid,p_space uuid)
returns integer language plpgsql as $$
declare request_id_new uuid;
begin
  for i in 1..30 loop
    if i>1 then perform pg_temp.release_second_slot(); end if;
    request_id_new:=gen_random_uuid();
    set local role authenticated;
    perform set_config('request.jwt.claim.sub',p_actor::text,true);
    perform public.marketplace_cloud_setup_begin(p_space,null,request_id_new,'Ersatz '||i);
    reset role;
    if not exists(select 1 from public.marketplace_cloud_setups s join public.marketplace_cloud_ips ip on ip.id=s.cloud_ip_id
      where s.request_id=request_id_new and ip.order_reference='61001' and ip.slot_owner_id=p_actor) then return i-1; end if;
  end loop;
  return 30;
end;
$$;
select is(pg_temp.reuse_slot(:'payer',:'winter'),30,'30 Wechsel nutzen dieselbe IP vor länger gültigem Fremdbestand');
select is((select count(*) from public.marketplace_cloud_ip_purchases where requested_by=:'payer'),1::bigint,'Keine weitere Bestellung nach 30 Wechseln');
select pg_temp.release_second_slot();
delete from public.marketplace_cloud_ips where network_id='spare-slot-test';
update public.marketplace_cloud_ips set retired_after_ban_at=now(),enabled=false where order_reference='61001';
set local role service_role;
select is(public.marketplace_cloud_ip_purchase('claim',:'winter',gen_random_uuid(),null,'Ersatz',:'payer',gen_random_uuid(),460,null)->>'status',
  'limit_reached','Keine automatische zusätzliche Zahlung nach einer Sperre');
reset role;
update public.marketplace_cloud_ips set expires_at=now()-interval '1 second' where order_reference='61001';
select is(pg_temp.add_cloud_account(:'payer',:'winter','61004'),:'expected'::text[],'Nach Mietende ist die nächste reguläre Bestellung möglich');

select is(public.account_beta_credit_balance(:'payer',:'winter')->>'credits','250','Bezahlter Beta-Monat enthält 250 Credits');
select is(public.reserve_listing_ai_credits(gen_random_uuid(),:'payer',:'winter','rewrite','test',120,0),'reserved','Bezahltes Kontingent ist unabhängig von persönlichen Beta-Credits');
select is(public.reserve_listing_ai_credits(gen_random_uuid(),:'payer',:'summer','rewrite','test',130,0),'reserved','Weitere 130 Credits sind kontoweit nutzbar');
select is(public.reserve_listing_ai_credits(gen_random_uuid(),:'payer',:'summer','rewrite','test',1,0),'credit_limit','Zuletzt bezahlter Monat ist ausgeschöpft');
update public.cloud_beta_subscriptions set paid_until=now()-interval '1 minute',reconciled_at=now()-interval '2 minutes' where account_id=:'payer';
select public.cloud_beta_release_expired();
select is((select count(*) from public.marketplace_cloud_setups where requested_by=:'payer' and state='cleanup_pending'),0::bigint,
  'Vor dem Stripe-Abgleich zur Verlängerung wird kein Platz freigegeben');
update public.cloud_beta_subscriptions set paid_until=now()+interval '29 days',reconciled_at=now() where account_id=:'payer';
select is(public.account_beta_credit_balance(:'payer',:'winter')->>'planUsed','250','Wiederholte Bestätigung derselben Periode erzeugt kein neues Guthaben');
select is(public.reserve_listing_ai_credits(gen_random_uuid(),:'payer',:'summer','rewrite','test',4,4),'credit_limit','Ein bezahltes Abo erhält kein zusätzliches persönliches Testbudget');
update public.cloud_beta_subscriptions set paid_from=now(),paid_until=now()+interval '1 month' where account_id=:'payer';
select is(public.account_beta_credit_balance(:'payer',:'winter')->>'planUsed','0','Nächste bezahlte Periode hat wieder 250 freie Credits');
select is(public.account_beta_credit_balance(:'payer',:'summer')->>'personalUsed','0','Abgewiesener Testverbrauch wird nicht gebucht');
update public.cloud_beta_subscriptions set subscription_status='canceled',cancels_at=now() where account_id=:'payer';
select is(public.account_beta_status(:'payer')->>'paid','false','Beendetes Abo hat keinen Cloud-Zugriff');
select is(public.account_beta_credit_balance(:'payer',:'winter')->>'credits','0','Keine weiteren Abo-Credits nach dem Ende');
insert into public.listing_ai_credit_purchases(account_id,stripe_session_id,stripe_payment_intent_id,credits,amount_cents)
  values(:'payer','cs_test_account_credits','pi_test_account_credits',500,990);
insert into public.listing_ai_credit_purchases(account_id,stripe_session_id,stripe_payment_intent_id,credits,amount_cents)
  values(:'payer','cs_test_account_credits','pi_test_account_credits',500,990)
  on conflict(stripe_session_id) do nothing;
select is(public.listing_ai_purchased_credit_balance(:'payer'),500::bigint,'Wiederholter Webhook gibt das Paket nur einmal frei');
select is(public.listing_ai_purchased_credit_balance(:'other'),0::bigint,'Gekaufte Credits gehören dem zahlenden Konto');
select is(public.reserve_listing_ai_credits(gen_random_uuid(),:'payer',:'summer','generate-tryon','test',10,4),'reserved','Kaufguthaben greift nach dem Monatskontingent');
select is(public.listing_ai_purchased_credit_balance(:'payer'),490::bigint,'Ein Tragebild bucht zehn gekaufte Credits ab');
update public.listing_ai_usage set created_at=now()-interval '2 months' where user_id=:'payer' and purchased_credits>0;
select is(public.listing_ai_purchased_credit_balance(:'payer'),490::bigint,'Verbrauch aus einem früheren Monat bleibt gebucht');
select is(public.refund_listing_ai_credit_purchase('pi_test_account_credits',99),true,'Teilerstattung wird dem Kauf zugeordnet');
select is(public.listing_ai_purchased_credit_balance(:'payer'),440::bigint,'10 Prozent Erstattung ziehen 50 Credits ab');
select is(public.refund_listing_ai_credit_purchase('pi_test_account_credits',0),true,'Älterer Erstattungsstand wird angenommen');
select is(public.listing_ai_purchased_credit_balance(:'payer'),440::bigint,'Älterer Erstattungsstand schreibt keine Credits zurück');
select is(has_table_privilege('authenticated','public.listing_ai_credit_purchases','INSERT'),false,'Käufer können keine Gutschriften buchen');
select public.cloud_beta_release_expired();
select is((select count(*) from public.marketplace_cloud_setups where requested_by=:'payer' and state='cleanup_pending'),3::bigint,'Nach Vertragsende werden alle drei belegten Plätze freigegeben');
select * from finish();
rollback;
