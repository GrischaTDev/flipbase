\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();
\set payer '65300000-0000-4000-8000-000000000001'
\set other '65300000-0000-4000-8000-000000000002'
\set workspace '65300000-0000-4000-8000-000000000011'
\set foreign_workspace '65300000-0000-4000-8000-000000000012'
\set application '65300000-0000-4000-8000-000000000021'

insert into auth.users(id,aud,role,email) values
  (:'payer','authenticated','authenticated','subscription-workspace-owner@example.test'),
  (:'other','authenticated','authenticated','subscription-workspace-other@example.test');
insert into public.beta_applications(id,first_name,last_name,email,status,granted_days,auth_user_id)
  values(:'application','Workspace','Kunde','subscription-workspace-owner@example.test','accepted',90,:'payer');
insert into public.workspaces(id,name) values (:'workspace','Ursprüngliche Beta'),(:'foreign_workspace','Fremder Bereich');
insert into public.workspace_members(workspace_id,user_id,role) values
  (:'workspace',:'payer','owner'),(:'foreign_workspace',:'other','owner'),(:'foreign_workspace',:'payer','admin');
insert into public.workspace_licenses(workspace_id,access_source,status,granted_days,starts_at,ends_at,beta_application_id)
  values(:'workspace','beta','active',90,now(),now()+interval '90 days',:'application'),
    (:'foreign_workspace','manual','active',90,now(),now()+interval '90 days',null);
update public.workspaces set archived_at = now() where id not in (:'workspace',:'foreign_workspace')
  and id in (select workspace_id from public.workspace_members where user_id in (:'payer',:'other') and role = 'owner');

select is(public.account_subscription_active_workspaces(:'payer'),1,'Eine Adminrolle in einem fremden Bereich verbraucht keinen eigenen Bereich');
select set_config('request.jwt.claim.sub',:'payer',true);
set local role authenticated;
select throws_ok($$select public.create_workspace('Noch Beta')$$,'42501','Während der Beta kannst Du keinen weiteren Workspace erstellen',
  'Die bisherige Beta-Regel gilt ohne bezahlten großen Tarif unverändert');
reset role;
insert into public.cloud_beta_subscriptions(account_id,customer_id,subscription_id,subscription_status,plan_key,seats,addon_seats,
  paid_from,paid_until,first_paid_at,period_credit_granted)
  values(:'payer','cus_test_workspace','sub_test_workspace','active','pro',3,0,
    now()-interval '15 days',now()+interval '15 days',now()-interval '15 days',1500) returning id \gset

update public.workspace_licenses set starts_at = now()-interval '91 days',ends_at = now()-interval '1 day' where workspace_id = :'workspace';
select ok(public.workspace_access_is_valid(:'workspace'),'Pro hält den ursprünglichen Bereich nach dem normalen Betaablauf zugänglich');
select is(public.account_beta_status(:'payer')->>'betaEndsAt',null,'Ein Abonnent hat kein kostenloses Beta-Enddatum');
select lives_ok(format('select public.account_subscription_validate_change((select b from public.cloud_beta_subscriptions b where id=%s),%L)',:id,'beta'),
  'Die beim Kauf gültige Beta-Freigabe bleibt im laufenden Abo erhalten');
update public.workspace_licenses set ends_at = now()-interval '16 days' where workspace_id = :'workspace';
select is(public.account_beta_status(:'payer')->>'betaEligible','false','Eine bereits vor dem ersten Kauf abgelaufene Beta wird nicht neu freigeschaltet');
select throws_ok(format('select public.account_subscription_validate_change((select b from public.cloud_beta_subscriptions b where id=%s),%L)',:id,'beta'),
  '42501','Kein buchbarer Beta-Zugang','Abgelaufene Beta darf kein Downgradeziel sein');
update public.workspace_licenses set ends_at = now()+interval '10 days' where workspace_id = :'workspace';
select lives_ok(format('select public.account_subscription_validate_change((select b from public.cloud_beta_subscriptions b where id=%s),%L)',:id,'beta'),
  'Ein bezahlter Wechsel braucht keinen weiteren kostenlosen Monat');
update public.workspace_licenses set ends_at = now()+interval '90 days' where workspace_id = :'workspace';
select lives_ok(format('select public.account_subscription_validate_change((select b from public.cloud_beta_subscriptions b where id=%s),%L)',:id,'beta'),
  'Eine ausreichende reale Beta-Freigabe bleibt als Wechselziel zulässig');
update public.beta_applications set revoked_at = now() where id = :'application';
select is(public.account_beta_status(:'payer')->>'betaEligible','false','Widerrufene Beta ist auch bei bezahltem Pro nicht buchbar');
update public.beta_applications set revoked_at = null where id = :'application';

set local role authenticated;
select public.create_workspace('Zusätzlicher Pro-Bereich') as additional \gset
reset role;
select is((select account_subscription_id from public.workspace_licenses where workspace_id = :'additional'),:id::bigint,
  'Ein zusätzlich erstellter Pro-Bereich bleibt an genau seinen bezahlten Vertrag gebunden');
select is((select access_source from public.workspace_licenses where workspace_id = :'additional'),'subscription','Zusätzlicher Bereich erhält eine echte Abo-Lizenz');
select is(public.account_subscription_active_workspaces(:'payer'),2,'Die Zählung umfasst beide eigenen aktiven Bereiche');
select ok(public.workspace_access_is_valid(:'additional'),'Der bezahlte zusätzliche Bereich ist zugänglich');
select throws_ok(format('select public.account_subscription_validate_change((select b from public.cloud_beta_subscriptions b where id=%s),%L)',:id,'standard'),
  'P0002','Archiviere zuerst Deine weiteren Bereiche. Dieses Paket erlaubt einen aktiven Bereich.',
  'Vor einem Downgrade auf Standard wählt der Nutzer durch Archivieren seinen verbleibenden Bereich');
select throws_ok(format('select public.account_subscription_validate_change((select b from public.cloud_beta_subscriptions b where id=%s),%L)',:id,'beta'),
  'P0002','Archiviere zuerst Deine weiteren Bereiche. Dieses Paket erlaubt einen aktiven Bereich.','Die Bereichsgrenze gilt ebenso für Beta');

update public.cloud_beta_subscriptions set paid_until = now()-interval '1 second' where id = :id;
select is(public.account_beta_status(:'payer')->>'betaEndsAt',null,'Nach Aboende erscheint keine kostenlose Restlaufzeit');
select ok(not public.workspace_access_is_valid(:'workspace'),'Die ursprüngliche Beta lebt nach Pro-Ende nicht wieder auf');
select ok(not public.workspace_access_is_valid(:'additional'),'Eine statisch noch aktive Abo-Lizenz überlebt das Ende der bezahlten Periode nicht');
set local role authenticated;
select is((select access_status from public.list_my_workspace_access() where workspace_id = :'workspace'),'expired','Die kostenlose Restzeit erscheint nicht als aktiver Zugang');
select is((select access_status from public.list_my_workspace_access() where workspace_id = :'additional'),'expired','Die Zugangsauskunft zeigt das tatsächliche Vertragsende');
select throws_ok($$select public.create_workspace('Nach Ablauf')$$,'42501','Dein bezahlter Zugang ist abgelaufen. Verlängere zuerst Dein Abo.',
  'Ein abgelaufenes Pro-Abo erzeugt keinen weiteren lizenzlosen Bereich');
reset role;
update public.cloud_beta_subscriptions set paid_until = now()+interval '45 days' where id = :id;
update public.workspace_licenses set starts_at = now()-interval '31 days',ends_at = now()-interval '1 day' where workspace_id = :'additional';
select ok(public.workspace_access_is_valid(:'additional'),'Nach einer bezahlten Verlängerung gilt die aktuelle Abo-Laufzeit ohne separate Gratislizenz');
update public.workspace_licenses set status = 'suspended' where workspace_id = :'additional';
select ok(not public.workspace_access_is_valid(:'additional'),'Auch ein bezahlter Vertrag hebt eine ausdrückliche Bereichssperre nicht auf');
update public.workspace_licenses set status = 'active' where workspace_id = :'additional';

set local role authenticated;
select public.archive_workspace(:'additional');
reset role;
select lives_ok(format('select public.account_subscription_validate_change((select b from public.cloud_beta_subscriptions b where id=%s),%L)',:id,'standard'),
  'Nach Archivierung reicht der eine eigene Bereich trotz fremder Adminmitgliedschaft für Standard');
update public.cloud_beta_subscriptions set scheduled_plan_key = 'standard' where id = :id;
set local role authenticated;
select throws_ok($$select public.create_workspace('Während des geplanten Downgrades')$$,'P0002',
  'Dein Paket oder geplanter Paketwechsel erlaubt nur einen aktiven Bereich.','Ein vorgemerktes Downgrade verhindert eine neue Überbelegung');
select throws_ok(format('select public.restore_workspace(%L)',:'additional'),'P0002',
  'Dein Paket oder geplanter Paketwechsel erlaubt nur einen aktiven Bereich.','Wiederherstellen umgeht die vorgemerkte Bereichsgrenze nicht');
reset role;
update public.cloud_beta_subscriptions set scheduled_plan_key = null where id = :id;
set local role authenticated;
select lives_ok(format('select public.restore_workspace(%L)',:'additional'),'Nach aufgehobenem Downgrade lässt sich der Pro-Bereich wiederherstellen');
select public.archive_workspace(:'workspace');
reset role;
select is(public.account_subscription_active_workspaces(:'payer'),1,'Der Nutzer kann auch den neueren Bereich als einzigen aktiven Bereich behalten');
select lives_ok(format('select public.account_subscription_validate_change((select b from public.cloud_beta_subscriptions b where id=%s),%L)',:id,'standard'),
  'Standard verlangt keinen bestimmten alten Hauptbereich');
update public.cloud_beta_subscriptions set plan_key = 'standard',seats = 1 where id = :id;
select ok(public.workspace_access_is_valid(:'additional'),'Der selbst gewählte einzelne Bereich bleibt nach dem Standardwechsel nutzbar');
set local role authenticated;
select throws_ok(format('select public.restore_workspace(%L)',:'workspace'),'P0002',
  'Dein Paket oder geplanter Paketwechsel erlaubt nur einen aktiven Bereich.','Ein späterer Restore erzeugt keine dauerhafte Standard-Überbelegung');
select throws_ok($$select public.create_workspace('Zweiter Standard-Bereich')$$,'P0002',
  'Dein Paket oder geplanter Paketwechsel erlaubt nur einen aktiven Bereich.','Standard kann keinen zweiten aktiven Bereich erstellen');
reset role;
select is((select count(*) from public.workspaces where id in (:'workspace',:'additional')),2::bigint,'Archivierung und Downgrade löschen keine Bereichsdaten');

-- Ein außerhalb des Produktdialogs erzwungener Downgrade löscht oder wählt keine Bereiche.
update public.cloud_beta_subscriptions set plan_key = 'pro',seats = 3 where id = :id;
set local role authenticated;
select public.restore_workspace(:'workspace');
reset role;
insert into public.marketplace_connections(workspace_id,display_name) values(:'additional','Cloud im gewählten Bereich') returning id as connection \gset
insert into public.marketplace_cloud_ips(network_id,exit_ip_fingerprint,order_reference,country_code,expires_at,enabled,verified_at)
  values('workspace-bound-ip',repeat('d',64),'workspace-bound-ip','DE',now()+interval '60 days',true,now()) returning id as ip \gset
insert into public.marketplace_cloud_setups(workspace_id,connection_id,requested_by,request_id,is_new_connection,cloud_ip_id,provider_profile_id)
  values(:'additional',:'connection',:'payer',gen_random_uuid(),true,:'ip','chromium_'||gen_random_uuid()) returning id as setup \gset
update public.cloud_beta_subscriptions set plan_key = 'standard',seats = 1 where id = :id;
select ok(not public.workspace_access_is_valid(:'additional'),'Extern erzwungene Überbelegung gewährt keinen zusätzlichen gebundenen Standard-Bereich');
select is(public.account_beta_status(:'payer')->>'capacityBlocked','true','Die vorhandene Überbelegung wird ausdrücklich gemeldet');
select is((select count(*) from public.workspaces where id in (:'workspace',:'additional')),2::bigint,'Auch ein externer Tarifwechsel erhält beide Bereiche zur bewussten Auswahl');
select public.cloud_beta_release_expired();
select is((select state from public.marketplace_cloud_setups where id = :setup),'reserved','Die reine Bereichs-Überbelegung wählt keine vorhandene IP zur Bereinigung aus');
select is((select cloud_ip_id from public.marketplace_cloud_setups where id = :setup),:ip::bigint,'Die zugeordnete IP bleibt bis zur Entscheidung des Nutzers erhalten');
update public.workspace_licenses set status = 'suspended' where workspace_id = :'additional';
select public.cloud_beta_release_expired();
select is((select state from public.marketplace_cloud_setups where id = :setup),'cleanup_pending','Eine ausdrückliche Sperre bleibt trotz Überbelegung bereinigbar');
select * from finish();
rollback;
