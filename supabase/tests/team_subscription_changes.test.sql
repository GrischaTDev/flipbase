\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();
\set owner '66200000-0000-4000-8000-000000000001'
\set admin '66200000-0000-4000-8000-000000000002'
\set member '66200000-0000-4000-8000-000000000003'
\set advisor '66200000-0000-4000-8000-000000000004'
\set team '66200000-0000-4000-8000-000000000010'
insert into auth.users(id,aud,role,email) values
  (:'owner','authenticated','authenticated','plan-owner@example.test'),
  (:'admin','authenticated','authenticated','plan-admin@example.test'),
  (:'member','authenticated','authenticated','plan-member@example.test'),
  (:'advisor','authenticated','authenticated','plan-advisor@example.test');
update public.workspaces set archived_at=now() where id in
  (select workspace_id from public.workspace_members where user_id=:'owner');
insert into public.workspaces(id,name) values (:'team','Tarifwahl');
insert into public.workspace_members(workspace_id,user_id,role) values
  (:'team',:'owner','owner'),(:'team',:'admin','admin'),(:'team',:'member','member'),(:'team',:'advisor','accountant');
insert into public.workspace_licenses(workspace_id,access_source,status,granted_days,starts_at,ends_at)
  values(:'team','beta','active',90,now(),now()+interval '90 days');

create function pg_temp.quote(p_owner uuid,p_plan text,p_removals jsonb default '[]')
returns uuid language plpgsql as $$
declare booking public.cloud_beta_subscriptions;
begin
  select * into strict booking from public.cloud_beta_subscriptions where account_id=p_owner;
  return (public.account_subscription_change_create(p_owner,booking.id,booking.revision,jsonb_build_object(
    'sourcePlanKey',booking.plan_key,'targetPlanKey',p_plan,'subscriptionId',booking.subscription_id,
    'periodStart',booking.paid_from,'periodEnd',booking.paid_until,'expiresAt',now()+interval '10 minutes',
    'prorationDate',extract(epoch from date_trunc('second',now()))::bigint,'teamRemovalIds',p_removals))).id;
end;
$$;
create function pg_temp.renew(p_owner uuid,p_plan text,p_invoice text)
returns void language plpgsql as $$
declare booking public.cloud_beta_subscriptions;
begin
  update public.cloud_beta_subscriptions set paid_until=date_trunc('second',now())
    where account_id=p_owner returning * into booking;
  update public.account_subscription_changes set details=jsonb_set(details,'{periodEnd}',to_jsonb(booking.paid_until))
    where booking_id=booking.id and status='scheduled';
  perform public.account_subscription_apply(p_owner,booking.revision,booking.subscription_id,'active',null,
    p_plan,booking.paid_until,booking.paid_until+interval '30 days',p_invoice);
end;
$$;

select throws_ok(format('select public.account_subscription_checkout_claim(%L,''standard'',0)',:'owner'),
  'P0001','team_limit_reached','Ein neuer Checkout darf ein vorhandenes Team nicht überbuchen');
select (public.account_subscription_checkout_claim(:'owner','ultra',0)).revision as revision \gset
select public.account_subscription_apply(:'owner',:revision,'sub_team_selection','active',null,
  'ultra',date_trunc('second',now())-interval '1 day',date_trunc('second',now())+interval '29 days','in_team_selection');
select pg_temp.quote(:'owner','pro') as initial_quote \gset
select (public.create_team_invitation(:'owner',:'team','future@example.test','member',repeat('1',64),now()+interval '1 day'))->>'id' as invited \gset
select (public.create_team_invitation(:'owner',:'team','keep@example.test','admin',repeat('2',64),now()+interval '1 day'))->>'id' as keep \gset
select throws_ok(format('select public.account_subscription_change_claim(%L,%L)',:'owner',:'initial_quote'),
  'P0001','team_limit_reached','Die Bestätigung prüft nachträglich reservierte Plätze erneut');
select throws_ok(format('select pg_temp.quote(%L,''pro'')',:'owner'),
  'P0001','team_limit_reached','Bei fünf belegten Plätzen erfordert Pro eine Auswahl');
select ok(not has_function_privilege('authenticated','public.account_subscription_team(uuid)','execute'),
  'Nur die Serverfunktion fragt die Auswahl eines Kontos ab');
select is(jsonb_array_length(public.account_subscription_team(:'owner')->'members'),6,
  'Die Auswahl enthält vier Mitglieder einschließlich Steuerberatung und zwei offene Einladungen');
select is(jsonb_array_length(public.account_subscription_team(:'member')->'members'),1,
  'Eine fremde Mitgliedschaft gewährt keinen Einblick in das Team des Inhabers');
select 'member:'||id as member_key from public.workspace_members where workspace_id=:'team' and user_id=:'member' \gset
select 'member:'||id as admin_key from public.workspace_members where workspace_id=:'team' and user_id=:'admin' \gset
select 'member:'||id as owner_key from public.workspace_members where workspace_id=:'team' and user_id=:'owner' \gset
select 'member:'||id as advisor_key from public.workspace_members where workspace_id=:'team' and user_id=:'advisor' \gset
select 'invitation:'||:'invited' as invite_key \gset
select jsonb_build_array(:'member_key',:'invite_key') as selection \gset
select throws_ok(format('select pg_temp.quote(%L,''pro'',%L)',:'owner',jsonb_build_array(:'member_key',bad)),
  'P0001','team_selection_invalid','Keine fremde, geschützte oder doppelte Auswahl: '||bad)
from unnest(array[:'member_key',:'owner_key',:'advisor_key','invitation:0','member:00000000-0000-0000-0000-000000000000']) bad;
select throws_ok(format('select pg_temp.quote(%L,''pro'',%L)',:'owner',jsonb_build_array(:'member_key')),
  'P0001','team_selection_invalid','Ein einzelner Platz genügt nicht');
select throws_ok(format('select pg_temp.quote(%L,''pro'',%L)',:'owner',jsonb_build_array(:'member_key',:'invite_key',:'admin_key')),
  'P0001','team_selection_invalid','Keine überzähligen Entfernungen');

select pg_temp.quote(:'owner','pro',:'selection') as quoted \gset
update public.workspace_members set role='accountant' where user_id=:'member' and workspace_id=:'team';
select throws_ok(format('select public.account_subscription_change_claim(%L,%L)',:'owner',:'quoted'),
  'P0001','team_selection_invalid','Eine inzwischen geänderte Auswahl muss neu bestätigt werden');
update public.workspace_members set role='member' where user_id=:'member' and workspace_id=:'team';
update public.workspace_licenses set status='suspended' where workspace_id=:'team';
select throws_ok(format('select public.account_subscription_change_claim(%L,%L)',:'owner',:'quoted'),
  '42501','Kein buchbarer Zugang','Eine Sperre nach der Vorschau verhindert die Buchung');
update public.workspace_licenses set status='active' where workspace_id=:'team';
select public.account_subscription_change_claim(:'owner',:'quoted');
select is(public.workspace_team_member_limit(:'team'),3,'Schon während der Bestätigung gilt die neue Grenze für zusätzliche Plätze');
select public.account_subscription_change_update(:'quoted','scheduled',null,'sched_team_cancel');
select is(public.workspace_team_member_count(:'team'),5,'Die Vormerkung entfernt niemanden');
select throws_ok($$select public.inspect_team_invitation(repeat('1',64))$$,
  'P0001','team_limit_reached','Eine zur Entfernung gewählte Einladung kann nicht angenommen werden');
select lives_ok($$select public.inspect_team_invitation(repeat('2',64))$$,
  'Eine zum Behalten gewählte Einladung bleibt nutzbar');
select public.account_subscription_change_update(:'quoted','canceled');
select is(public.workspace_team_member_limit(:'team'),5,'Abbruch stellt das alte Limit wieder her');
select lives_ok($$select public.inspect_team_invitation(repeat('1',64))$$,'Abbruch gibt die Einladung wieder frei');

select pg_temp.quote(:'owner','pro',:'selection') as final_quote \gset
select public.account_subscription_change_claim(:'owner',:'final_quote');
select public.account_subscription_change_update(:'final_quote','scheduled',null,'sched_team_apply');
savepoint promoted_owner;
insert into public.platform_operators(user_id) values(:'owner');
insert into public.platform_owners(user_id) values(:'owner');
select lives_ok($$select public.inspect_team_invitation(repeat('1',64))$$,
  'Die alte Tarifauswahl blockiert beim Super-Admin keine Einladung');
select pg_temp.renew(:'owner','pro','in_team_owner_renew');
select is(public.workspace_team_member_count(:'team'),5,'Ein vorgemerkter Tarifwechsel entfernt beim Super-Admin niemanden');
rollback to promoted_owner;
savepoint later_period;
update public.cloud_beta_subscriptions set paid_until=date_trunc('second',now()) where account_id=:'owner';
update public.account_subscription_changes set details=jsonb_set(details,'{periodEnd}',to_jsonb(now()-interval '1 day'))
  where id=:'final_quote';
select public.account_subscription_apply(:'owner',revision,subscription_id,'active',null,'pro',
  paid_until,paid_until+interval '30 days','in_team_later') from public.cloud_beta_subscriptions where account_id=:'owner';
select is(public.workspace_team_member_count(:'team'),5,'Eine andere Periode übernimmt keine frühere Auswahl');
rollback to later_period;
select pg_temp.renew(:'owner','pro','in_team_pro_renew');
select is(public.workspace_team_member_count(:'team'),3,'Erst der bezahlte Tarifwechsel gibt die ausgewählten Plätze frei');
select ok(not exists(select from public.workspace_members where user_id=:'member' and workspace_id=:'team')
  and exists(select from auth.users where id=:'member'),'Entfernt wird nur die ausgewählte Mitgliedschaft');
select ok((select revoked_at is not null from public.team_invitations where id=:'invited')
  and (select revoked_at is null from public.team_invitations where id=:'keep'),'Nur die ausgewählte Einladung wird zurückgezogen');
select is((select count(*) from public.workspace_members where workspace_id=:'team' and user_id in (:'admin',:'owner',:'advisor')),
  3::bigint,'Inhaber, gewählter Administrator und Steuerberatung bleiben');
select throws_ok(format('select public.create_team_invitation(%L,%L,''over@example.test'',''member'',repeat(''3'',64),now()+interval ''1 day'')',:'owner',:'team'),
  'P0001','team_limit_reached','Eine reservierte Einladung zählt gegen die neue Grenze');
savepoint choose_standard;
select pg_temp.quote(:'owner','standard',jsonb_build_array(:'admin_key','invitation:'||:'keep')) as standard_quote \gset
select public.account_subscription_change_claim(:'owner',:'standard_quote');
select public.account_subscription_change_update(:'standard_quote','scheduled',null,'sched_team_standard');
select throws_ok(format('update public.workspace_members set role=''member'' where workspace_id=%L and user_id=%L',:'team',:'advisor'),
  'P0001','team_limit_reached','Eine Rolle darf vor dem Wechsel keinen weiteren Platz belegen');
select pg_temp.renew(:'owner','standard','in_selected_standard');
select is(public.workspace_team_member_count(:'team'),1,'Bei Standard bleibt genau der Inhaber auf dem einzigen Teamplatz');
select ok(exists(select from public.workspace_members where workspace_id=:'team' and user_id=:'advisor' and role='accountant'),
  'Die Steuerberatung bleibt bei Standard bestehen');
rollback to choose_standard;
select pg_temp.renew(:'owner','standard','in_external_standard');
select is(public.workspace_team_member_count(:'team'),3,'Ein externer Wechsel ohne Auswahl entfernt niemanden');
select throws_ok($$select public.inspect_team_invitation(repeat('2',64))$$,
  'P0001','team_limit_reached','Bei externer Überbelegung wird keine neue Person zugelassen');
select * from finish();
rollback;
