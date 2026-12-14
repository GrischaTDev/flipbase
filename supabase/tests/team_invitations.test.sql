\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();
\set owner '66000000-0000-4000-8000-000000000001'
\set admin '66000000-0000-4000-8000-000000000002'
\set standard_owner '66000000-0000-4000-8000-000000000004'
\set existing '66000000-0000-4000-8000-000000000005'
\set invited '66000000-0000-4000-8000-000000000006'
\set stray '66000000-0000-4000-8000-000000000007'
\set leaving '66000000-0000-4000-8000-000000000008'
\set team '66000000-0000-4000-8000-000000000011'
\set standard_team '66000000-0000-4000-8000-000000000012'

insert into auth.users(id,aud,role,email) values
  (:'owner','authenticated','authenticated','team-owner@example.test'),
  (:'admin','authenticated','authenticated','team-admin@example.test'),
  (:'standard_owner','authenticated','authenticated','team-standard@example.test'),
  (:'existing','authenticated','authenticated','team-existing@example.test'),
  (:'leaving','authenticated','authenticated','team-leaving@example.test');
insert into public.workspaces(id,name) values (:'team','Pro-Team'),(:'standard_team','Standard-Team');
insert into public.workspace_members(workspace_id,user_id,role) values
  (:'team',:'owner','owner'),(:'team',:'admin','admin'),(:'standard_team',:'standard_owner','owner');

create function pg_temp.pay(p_actor uuid,p_plan text,p_invoice text)
returns void language plpgsql as $$
declare booking public.cloud_beta_subscriptions;
begin
  select * into booking from public.account_subscription_checkout_claim(p_actor,p_plan,0);
  perform public.account_subscription_apply(p_actor,booking.revision,'sub_team_'||p_actor,'active',null,
    p_plan,date_trunc('second',now())-interval '1 day',date_trunc('second',now())+interval '29 days',
    p_invoice,null,null,0);
end;
$$;
create function pg_temp.hash(p_value text) returns text language sql as $$
  select encode(extensions.digest(p_value,'sha256'),'hex');
$$;
select pg_temp.pay(:'owner','pro','in_team_pro');
select pg_temp.pay(:'standard_owner','standard','in_team_standard');

select is(array[public.account_team_member_limit('beta'),public.account_team_member_limit('standard'),
    public.account_team_member_limit('pro'),public.account_team_member_limit('ultra')],array[1,1,3,5],
  'Tarife erlauben Beta 1, Standard 1, Pro 3 und Ultra 5 Personen');
select is(public.workspace_team_member_limit(:'team'),3,'Bezahltes Pro des Inhabers erlaubt drei Personen');
select is(public.workspace_team_member_limit(:'standard_team'),1,'Standard erlaubt nur den Inhaber');
select is(public.workspace_team_member_count(:'team'),2,'Inhaber und Administrator belegen zwei Plätze');

select lives_ok(format('select public.create_team_invitation(%L,%L,%L,%L,%L,now()+interval ''7 days'')',
  :'admin',:'team',' Neu@Example.test ','member',pg_temp.hash('neu')),'Administratoren laden Mitarbeiter ein');
select is((select email from public.team_invitations where token_hash=pg_temp.hash('neu')),'neu@example.test',
  'Die Adresse wird einheitlich klein gespeichert');
select is(public.workspace_team_member_count(:'team'),3,'Offene Einladungen reservieren einen Platz');
select throws_ok(format('select public.create_team_invitation(%L,%L,%L,%L,%L,now()+interval ''7 days'')',
  :'owner',:'team','voll@example.test','admin',pg_temp.hash('voll')),'P0001','team_limit_reached',
  'Ein volles Pro-Team lädt keine vierte Person ein');
select lives_ok(format('select public.create_team_invitation(%L,%L,%L,%L,%L,now()+interval ''7 days'')',
  :'owner',:'team','steuer@example.test','accountant',pg_temp.hash('steuer')),
  'Steuerberater bleiben auch bei vollem Team einladbar');
select is(public.workspace_team_member_count(:'team'),3,'Steuerberater zählen nicht zur Grenze');
select throws_ok(format('select public.create_team_invitation(%L,%L,%L,%L,%L,now()+interval ''7 days'')',
  :'standard_owner',:'standard_team','mitarbeiter@example.test','member',pg_temp.hash('standard')),
  'P0001','team_limit_reached','Standard kann keine weitere Person einladen');
select throws_ok(format('select public.create_team_invitation(%L,%L,%L,%L,%L,now()+interval ''7 days'')',
  :'owner',:'team','team-existing@example.test','accountant',pg_temp.hash('bestehend')),
  '23505','team_existing_account','Wer schon ein eigenes Flipbase-Konto hat, wird nicht eingeladen');
select throws_ok(format('select public.create_team_invitation(%L,%L,%L,%L,%L,now()+interval ''7 days'')',
  :'existing',:'team','fremd@example.test','accountant',pg_temp.hash('fremd')),
  '42501','team_forbidden','Nur Inhaber und Administratoren des Kontos laden ein');
select throws_ok(format('select public.create_team_invitation(%L,%L,%L,%L,%L,now()+interval ''7 days'')',
  :'owner',:'team','inhaber@example.test','owner',pg_temp.hash('inhaber')),
  '22023','team_invalid_role','Die Inhaberrolle wird nie vergeben');
select ok(not has_function_privilege('authenticated','public.create_team_invitation(uuid,uuid,text,text,text,timestamptz)','EXECUTE'),
  'Einladungen entstehen nur über die Serverfunktion mit geprüfter Identität');

-- Fremde Auth-Konten ohne gültige Einladung bekommen kein Team.
select throws_ok(format($sql$insert into auth.users(id,aud,role,email,raw_user_meta_data)
  values (%L,'authenticated','authenticated','fremd@example.test','{"team_invitation":"true"}')$sql$,:'stray'),
  '42501','Team-Einladung ist ungültig oder abgelaufen','Ohne offene Einladung entsteht kein Teamkonto');

insert into auth.users(id,aud,role,email,raw_user_meta_data,email_confirmed_at,encrypted_password)
  values (:'invited','authenticated','authenticated','neu@example.test','{"team_invitation":"true"}',now(),'gehasht');
select is((select count(*) from public.workspace_members where user_id=:'invited'),0::bigint,
  'Eingeladene Personen erhalten kein eigenes Konto');
select ok(exists(select 1 from public.profiles where id=:'invited'),'Das Profil für die Teamliste entsteht');
select is(public.accept_team_invitation(pg_temp.hash('neu'),:'invited')->>'workspace_id',:'team',
  'Die Annahme verbindet die Person mit dem einladenden Konto');
select is((select role from public.workspace_members where user_id=:'invited'),'member','Die Rolle aus der Einladung gilt');
select is(public.workspace_team_member_count(:'team'),3,'Angenommene Einladungen belegen keinen doppelten Platz');
select throws_ok(format('select public.accept_team_invitation(%L,%L)',pg_temp.hash('neu'),:'invited'),
  '22023','team_invitation_invalid','Ein Einladungslink gilt nur einmal');

select id as steuer_id from public.team_invitations where token_hash=pg_temp.hash('steuer') \gset
set local role authenticated;
select set_config('request.jwt.claim.sub',:'admin',true);
select throws_ok(format('insert into public.workspace_members(workspace_id,user_id,role) values (%L,%L,''member'')',
  :'team',:'existing'),'42501',null,'Administratoren können niemanden an der Einladung vorbei hinzufügen');
select throws_ok(format('update public.workspace_members set role=''admin'' where workspace_id=%L and user_id=%L',
  :'team',:'owner'),'42501','Die Inhaberrolle kann nicht geändert werden','Der Inhaber bleibt Inhaber');
select throws_ok(format('update public.workspace_members set role=''owner'' where workspace_id=%L and user_id=%L',
  :'team',:'invited'),'42501','Die Inhaberrolle kann nicht geändert werden','Niemand wird zum zweiten Inhaber');
select throws_ok(format('delete from public.workspace_members where workspace_id=%L and user_id=%L',
  :'team',:'owner'),'42501','Der Inhaber kann nicht entfernt werden','Der Inhaber kann nicht entfernt werden');
select throws_ok(format('update public.workspace_members set role=''fulfillment'' where workspace_id=%L and user_id=%L',
  :'team',:'invited'),'23514',null,'Rollen ohne eigene Rechte gibt es nicht mehr');
select is(jsonb_array_length(public.get_team_overview(:'team')->'invitations'),1,
  'Administratoren sehen die offene Steuerberater-Einladung');
select is((public.get_team_overview(:'team')->>'limit')::integer,3,'Die Übersicht nennt die Tarifgrenze');

select set_config('request.jwt.claim.sub',:'invited',true);
select is(public.get_team_overview(:'team')->'invitations','[]'::jsonb,'Mitarbeiter sehen keine Einladungen');
select throws_ok(format('select public.revoke_team_invitation(%L)',
  :'steuer_id'),
  '42501','team_invitation_unavailable','Mitarbeiter ziehen keine Einladungen zurück');

select set_config('request.jwt.claim.sub',:'owner',true);
select lives_ok(format('select public.revoke_team_invitation(%L)',
  :'steuer_id'),'Inhaber ziehen Einladungen zurück');
select lives_ok(format('delete from public.workspace_members where workspace_id=%L and user_id=%L',:'team',:'invited'),
  'Inhaber entfernen Mitarbeiter');
reset role;

select throws_ok(format('select public.inspect_team_invitation(%L)',pg_temp.hash('steuer')),
  '22023','team_invitation_invalid','Zurückgezogene Links sind ungültig');

-- Ein entferntes Mitglied ohne Konto kann erneut eingeladen werden.
select lives_ok(format('select public.create_team_invitation(%L,%L,%L,%L,%L,now()+interval ''7 days'')',
  :'owner',:'team','neu@example.test','accountant',pg_temp.hash('wieder')),
  'Entfernte Mitglieder ohne eigenes Konto sind wieder einladbar');
select is((public.inspect_team_invitation(pg_temp.hash('wieder'))->>'existing_user_id')::uuid,:'invited'::uuid,
  'Die Annahme erkennt das vorhandene Auth-Konto');
update public.workspace_members set role='member' where workspace_id=:'team' and user_id=:'admin';
select lives_ok(format('select public.accept_team_invitation(%L,%L)',pg_temp.hash('wieder'),:'invited'),
  'Steuerberater treten auch einem vollen Team bei');
select lives_ok(format('select public.create_team_invitation(%L,%L,%L,%L,%L,now()+interval ''7 days'')',
  :'owner',:'team','dritte@example.test','member',pg_temp.hash('dritte')),'Der dritte Platz wird reserviert');
select throws_ok(format('update public.workspace_members set role=''member'' where workspace_id=%L and user_id=%L',
  :'team',:'invited'),'P0001','team_limit_reached','Ein Steuerberater wird bei vollem Team nicht zum Mitarbeiter');

-- Beim Löschen eines Nutzers bleibt die Kaskade auf seine Inhaberschaft erlaubt.
select lives_ok(format('delete from auth.users where id=%L',:'leaving'),'Gelöschte Nutzer verlieren ihr eigenes Konto');

select * from finish();
rollback;
