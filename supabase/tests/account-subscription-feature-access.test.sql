\set ON_ERROR_STOP on
begin;
-- Die Fixtures entziehen dem Inhaber Rollen; Inhaberschutz prüft team_invitations.test.sql.
alter table public.workspace_members disable trigger protect_workspace_member_changes;
set local search_path = public, extensions;
select no_plan();
\set beta '65100000-0000-4000-8000-000000000001'
\set standard '65100000-0000-4000-8000-000000000002'
\set pro '65100000-0000-4000-8000-000000000003'
\set operator '65100000-0000-4000-8000-000000000004'
\set beta_workspace '65100000-0000-4000-8000-000000000011'
\set standard_workspace '65100000-0000-4000-8000-000000000012'
\set pro_workspace '65100000-0000-4000-8000-000000000013'
\set legacy_workspace '65100000-0000-4000-8000-000000000014'
\set standard_feed '65100000-0000-4000-8000-000000000022'

insert into auth.users(id,aud,role,email) values
  (:'beta','authenticated','authenticated','feed-beta@example.test'),
  (:'standard','authenticated','authenticated','feed-standard@example.test'),
  (:'pro','authenticated','authenticated','feed-pro@example.test'),
  (:'operator','authenticated','authenticated','feed-operator@example.test');
insert into public.workspaces(id,name) values
  (:'beta_workspace','Kostenlose Beta'),(:'standard_workspace','Standard'),
  (:'pro_workspace','Pro'),(:'legacy_workspace','Bisheriger Bereich');
insert into public.workspace_members(workspace_id,user_id,role) values
  (:'beta_workspace',:'beta','owner'),(:'standard_workspace',:'standard','owner'),
  (:'pro_workspace',:'pro','owner'),(:'legacy_workspace',:'beta','owner');
insert into public.platform_operators(user_id) values(:'operator');
insert into public.workspace_licenses(workspace_id,access_source,status,granted_days,starts_at,ends_at)
  values(:'beta_workspace','beta','active',90,now(),now()+interval '90 days'),
    (:'standard_workspace','beta','active',90,now(),now()+interval '90 days'),
    (:'pro_workspace','beta','active',90,now(),now()+interval '90 days');

create function pg_temp.pay(p_actor uuid,p_plan text,p_invoice text)
returns void language plpgsql as $$
declare booking public.cloud_beta_subscriptions;
begin
  select * into booking from public.account_subscription_checkout_claim(p_actor,p_plan,0);
  perform public.account_subscription_apply(p_actor,booking.revision,'sub_feed_'||p_actor,'active',null,
    p_plan,date_trunc('second',now())-interval '1 day',date_trunc('second',now())+interval '29 days',
    p_invoice,null,null,0);
end;
$$;
select pg_temp.pay(:'standard','standard','in_feed_standard');
select pg_temp.pay(:'pro','pro','in_feed_pro');

-- Historische Fremdrollen bleiben für die Rechteprüfung erhalten. Eine neue
-- Standard-Buchung wäre mit diesen beiden zusätzlichen Mitgliedern unzulässig.
insert into public.workspace_members(workspace_id,user_id,role) values
  (:'standard_workspace',:'pro','admin'),(:'standard_workspace',:'operator','member');

insert into public.sniper_watchlists(id,workspace_id,user_id,title,brand,brand_id,is_active,started_at) values
  ('65100000-0000-4000-8000-000000000021',:'beta_workspace',:'beta','Beta-Marke','Feed Beta',651001,true,now()),
  (:'standard_feed',:'standard_workspace',:'standard','Gespeicherte Marke','Feed Standard',651002,true,now());

select is(public.sniper_user_workspace_access_status(:'beta_workspace',:'beta'),'allowed',
  'Bisher kostenlos berechtigte Beta-Nutzer behalten ihren Feed');
select is(public.sniper_user_workspace_access_status(:'legacy_workspace',:'beta'),'allowed',
  'Bisherige Bereiche ohne Accountabo verlieren ihren bestehenden Feedzugang nicht');
select is(public.sniper_user_workspace_access_status(:'standard_workspace',:'standard'),'plan_required',
  'Bezahltes Standard erhält trotz bestehender Beta-Lizenz keinen Feed');
select is(public.sniper_user_workspace_access_status(:'pro_workspace',:'pro'),'allowed',
  'Gültiges bezahltes Pro erlaubt den Feed im eigenen Bereich');
select is(public.sniper_user_workspace_access_status(:'standard_workspace',:'pro'),'plan_required',
  'Ein Pro-Admin überträgt seinen Tarif nicht auf den fremden Standardbereich');
select is(public.sniper_user_workspace_access_status(:'standard_workspace',:'operator'),'allowed',
  'Bestehender Betreiberzugang bleibt innerhalb eines zugänglichen Bereichs bestehen');
select is(public.sniper_user_workspace_access_status(:'pro_workspace',:'operator'),'workspace_denied',
  'Betreiber erhalten keinen Feedzugriff ohne Mitgliedschaft');
select ok(not has_function_privilege('authenticated','public.sniper_user_workspace_access_status(uuid,uuid)','EXECUTE'),
  'Der Client kann keine fremde Identität für die interne Anspruchsprüfung vorgeben');

select set_config('request.jwt.claim.sub',:'standard',true);
set local role authenticated;
select is(public.sniper_feed_access_status(:'standard_workspace'),'plan_required',
  'Die Oberfläche erhält einen Tarifgrund statt eines technischen Berechtigungsfehlers');
select ok(not public.sniper_can_access_workspace(:'standard_workspace'),'Der zentrale RPC-Anspruch sperrt Standard');
select is((select count(*) from public.sniper_watchlists),0::bigint,'RLS gibt dem Standardkonto keine Feedzeilen frei');
select ok(not public.sniper_can_access_feed_topic('workspace:'||:'standard_workspace'||':sniper_feed'),
  'Standard kann auch dem privaten Feedkanal nicht beitreten');
select throws_ok(format('select public.set_sniper_watchlist_active(%L,%L,true)',:'standard_workspace',:'standard_feed'),
  '42501','Kein Zugriff auf diesen Arbeitsbereich.','Standard kann gespeicherte Feeds nicht starten');
select is(public.sniper_feed_access_status(:'pro_workspace'),'workspace_denied',
  'Fremder Arbeitsbereich wird nicht als bloß fehlender Tarif dargestellt');
reset role;
set local role service_role;
select is((select feed_count from public.sniper_needed_feed_sources where key = 'vinted-source|brand|651001'),1,
  'Kostenlose Beta bleibt im Sammlerbedarf');
select is((select count(*) from public.sniper_needed_feed_sources where key = 'vinted-source|brand|651002'),0::bigint,
  'Standard verursacht keine weiteren Vinted-Sammlerabfragen');
reset role;

update public.workspace_members set role = 'owner' where workspace_id = :'standard_workspace' and user_id = :'pro';
select is(public.sniper_user_workspace_access_status(:'standard_workspace',:'standard'),'allowed',
  'Ein gültiger Pro-Tarif eines Miteigentümers berechtigt den gemeinsamen Bereich');
update public.workspace_members set role = 'admin' where workspace_id = :'standard_workspace' and user_id = :'pro';

update public.cloud_beta_subscriptions set subscription_status = 'canceled',paid_until = now()-interval '1 second'
  where account_id = :'standard';
select is(public.sniper_user_workspace_access_status(:'standard_workspace',:'standard'),'workspace_denied',
  'Nach Standard-Aboende wird trotz weiterlaufender Beta-Lizenz kein kostenloser Feed freigeschaltet');
select public.account_subscription_checkout_claim(:'standard','pro',0);
select is(public.sniper_user_workspace_access_status(:'standard_workspace',:'standard'),'workspace_denied',
  'Ein noch unbezahlter Wiederbuchungsversuch setzt den historischen Standard-Anspruch nicht zurück');
select pg_temp.pay(:'standard','pro','in_feed_reactivated_pro');
select is(public.sniper_user_workspace_access_status(:'standard_workspace',:'standard'),'allowed',
  'Erst die bezahlte Pro-Reaktivierung gibt den Feed wieder frei');
select is((select count(*) from public.sniper_watchlists where id = :'standard_feed'),1::bigint,
  'Aboende und Reaktivierung löschen keine gespeicherten Filter');
select is((select feed_count from public.sniper_needed_feed_sources where key = 'vinted-source|brand|651002'),1,
  'Nach bezahlter Reaktivierung folgt der Sammler demselben Anspruch');

update public.cloud_beta_subscriptions set plan_key = 'ultra',scheduled_plan_key = 'standard' where account_id = :'standard';
select is(public.sniper_user_workspace_access_status(:'standard_workspace',:'standard'),'allowed',
  'Ein vorgemerkter Standard-Downgrade entzieht den noch bezahlten Ultra-Feed nicht vorzeitig');
update public.cloud_beta_subscriptions set plan_key = 'standard',scheduled_plan_key = null where account_id = :'standard';
select is(public.sniper_user_workspace_access_status(:'standard_workspace',:'standard'),'plan_required',
  'Erst der tatsächlich wirksame Standard-Tarif sperrt den Feed');
update public.cloud_beta_subscriptions set plan_key = 'beta' where account_id = :'standard';
select is(public.sniper_user_workspace_access_status(:'standard_workspace',:'standard'),'allowed',
  'Ein ausdrücklich gültiges bezahltes Beta-Abo berechtigt auch nach einem regulären Tarif');
update public.cloud_beta_subscriptions set subscription_status = 'canceled',paid_until = now()-interval '1 second'
  where account_id = :'standard';
select is(public.sniper_user_workspace_access_status(:'standard_workspace',:'standard'),'workspace_denied',
  'Nach dem späteren Beta-Aboende verhindert die bestätigte reguläre Historie den kostenlosen Rückfall');

select pg_temp.pay(:'beta','beta','in_feed_beta');
update public.cloud_beta_subscriptions set subscription_status = 'canceled',paid_until = now()-interval '1 second'
  where account_id = :'beta';
select public.account_subscription_checkout_claim(:'beta','pro',0);
select is(public.sniper_user_workspace_access_status(:'beta_workspace',:'beta'),'workspace_denied',
  'Nach Ende des bezahlten Beta-Abos schaltet ein unbezahlter Pro-Checkout keine Gratiszeit frei');

select * from finish();
rollback;
