\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();
\set owner '66300000-0000-4000-8000-000000000001'
\set invited '66300000-0000-4000-8000-000000000002'
\set newcomer '66300000-0000-4000-8000-000000000003'

insert into auth.users(id,aud,role,email)
  values (:'owner','authenticated','authenticated','registration-owner@example.test');
select workspace_id as team from public.workspace_members where user_id=:'owner' and role='owner' \gset
select (public.account_subscription_checkout_claim(:'owner','pro',0)).revision as revision \gset
select public.account_subscription_apply(:'owner',:revision,'sub_team_registration','active',null,
  'pro',date_trunc('second',now())-interval '1 day',date_trunc('second',now())+interval '29 days',
  'in_team_registration');

-- Auth kann die Zugangsdaten erst nach der Anlage der Nutzerzeile vervollständigen.
-- Der erzwungene Transaktionsabschluss im Test prüft den echten verzögerten Trigger.
create function pg_temp.register_team_user(p_id uuid,p_email text,p_hash text)
returns void language plpgsql as $$
begin
  insert into auth.users(id,aud,role,email,raw_user_meta_data,raw_app_meta_data)
  values (p_id,'authenticated','authenticated',p_email,
    '{"team_invitation":"true","beta_registration_completed":true}',
    jsonb_build_object('provider','email','beta_terms_version','2026-12-12',
      'beta_terms_accepted_at','2026-12-13T10:00:00.000Z','team_invitation_hash',p_hash));
  update auth.users set email_confirmed_at=now(),encrypted_password='original-hash' where id=p_id;
  set constraints all immediate;
  set constraints all deferred;
end;
$$;

create function pg_temp.rejoin_team(p_id uuid,p_hash text,p_password text)
returns void language plpgsql as $$
begin
  update auth.users set encrypted_password=p_password,
    raw_app_meta_data=raw_app_meta_data || jsonb_build_object(
      'team_invitation_hash',p_hash,'beta_terms_accepted_at','2026-12-14T10:00:00.000Z')
    where id=p_id;
  set constraints all immediate;
  set constraints all deferred;
end;
$$;

select public.create_team_invitation(:'owner',:'team','registration-invited@example.test','member',
  repeat('a',64),now()+interval '1 day');
select ok(public.inspect_team_invitation(repeat('a',64)) @>
  jsonb_build_object('atomic_acceptance',true,'workspace_id',:'team'::uuid),
  'Die Vorprüfung bestätigt die atomare Registrierung für das einladende Konto');
select lives_ok(format('select pg_temp.register_team_user(%L,%L,%L)',:'invited',
  'registration-invited@example.test',repeat('a',64)),
  'Das neue Konto tritt erst nach Vervollständigung der Zugangsdaten bei');
select is((select role from public.workspace_members where user_id=:'invited'),'member',
  'Die eingeladene Person erhält genau eine Mitgliedschaft und kein eigenes Konto');
select ok(exists(select 1 from public.team_invitations where token_hash=repeat('a',64)
    and accepted_at is not null and accepted_user_id=:'invited' and workspace_id=:'team'),
  'Die Annahme wird genau dem passenden Link und Nutzer zugeordnet');
select is((select raw_app_meta_data from auth.users where id=:'invited'),
  '{"provider":"email","beta_terms_version":"2026-12-12","beta_terms_accepted_at":"2026-12-13T10:00:00.000Z"}'::jsonb,
  'Nur der Einladungsnachweis verschwindet, Anbieter und Vertragsnachweis bleiben erhalten');

-- Zwei Annahmen desselben Links dürfen nicht nacheinander das Passwort überschreiben.
select throws_ok(format('select pg_temp.rejoin_team(%L,%L,%L)',:'invited',repeat('a',64),'second-hash'),
  '22023','team_invitation_invalid','Die wiederholte Annahme desselben Links scheitert');
select is((select encrypted_password from auth.users where id=:'invited'),'original-hash',
  'Der zweite Versuch überschreibt das Passwort der erfolgreichen Annahme nicht');

delete from public.workspace_members where user_id=:'invited' and workspace_id=:'team';
select public.create_team_invitation(:'owner',:'team','registration-invited@example.test','admin',
  repeat('b',64),now()+interval '1 day');
select public.create_team_invitation(:'owner',:'team','registration-new@example.test','member',
  repeat('c',64),now()+interval '1 day');
update auth.users set raw_user_meta_data=raw_user_meta_data ||
  jsonb_build_object('team_invitation_hash',repeat('b',64),'role','owner') where id=:'invited';
set constraints all immediate;
set constraints all deferred;
select ok(not exists(select 1 from public.workspace_members where user_id=:'invited')
  and exists(select 1 from public.team_invitations where token_hash=repeat('b',64) and accepted_at is null),
  'Ein gültiger Hash in selbst änderbaren Nutzerdaten gewährt keinen Beitritt');
select is(public.inspect_team_invitation(repeat('b',64))->>'existing_user_id',:'invited',
  'Die Vorprüfung erkennt das frühere Teammitglied');
select lives_ok($$select public.inspect_team_invitation(repeat('c',64))$$,
  'Vor dem Tarifwechsel ist auch die zweite Einladung gültig');

-- Der Tarif kann sich nach der Vorprüfung, aber vor der Auth-Transaktion ändern.
update public.cloud_beta_subscriptions set scheduled_plan_key='standard' where account_id=:'owner';
select throws_ok($$select public.inspect_team_invitation(repeat('c',64))$$,
  'P0001','team_limit_reached','Die neue Grenze greift bereits bei der Vorprüfung');
select throws_ok(format('select pg_temp.register_team_user(%L,%L,%L)',:'newcomer',
  'registration-new@example.test',repeat('c',64)),
  'P0001','team_limit_reached','Der Trigger lehnt auch die zuvor geprüfte Neuanlage ab');
select ok(not exists(select 1 from auth.users where id=:'newcomer')
  and not exists(select 1 from public.profiles where id=:'newcomer')
  and not exists(select 1 from public.workspace_members where user_id=:'newcomer'),
  'Nach der Ablehnung bleiben weder Auth-Konto noch Profil oder Mitgliedschaft zurück');
select throws_ok(format('select pg_temp.rejoin_team(%L,%L,%L)',:'invited',repeat('b',64),'over-limit'),
  'P0001','team_limit_reached','Die neue Grenze gilt ebenso für den Wiedereintritt');
select ok((select encrypted_password='original-hash'
    and raw_app_meta_data->>'beta_terms_accepted_at'='2026-12-13T10:00:00.000Z'
    and not (raw_app_meta_data ? 'team_invitation_hash') from auth.users where id=:'invited'),
  'Die abgelehnte Änderung lässt Passwort und Vertragsnachweis vollständig unverändert');
select is((select count(*) from public.team_invitations where workspace_id=:'team'
  and accepted_at is null and revoked_at is null),2::bigint,'Beide abgelehnten Links bleiben offen');

update public.cloud_beta_subscriptions set scheduled_plan_key=null where account_id=:'owner';
update public.workspaces set archived_at=now() where id=:'team';
select throws_ok($$select public.inspect_team_invitation(repeat('b',64))$$,
  '22023','team_invitation_invalid','Archivierte Konten bestehen die Vorprüfung nicht');
select throws_ok(format('select pg_temp.rejoin_team(%L,%L,%L)',:'invited',repeat('b',64),'archived'),
  '22023','team_invitation_invalid','Eine zwischenzeitliche Archivierung verhindert den Beitritt');
select is((select encrypted_password from auth.users where id=:'invited'),'original-hash',
  'Beim archivierten Konto bleibt das bisherige Passwort erhalten');
update public.workspaces set archived_at=null where id=:'team';
select throws_ok(format('select pg_temp.rejoin_team(%L,%L,%L)',:'invited',repeat('c',64),'wrong-email'),
  '22023','team_invitation_invalid','Der Link einer anderen E-Mail-Adresse ist nicht übertragbar');
select lives_ok(format('select pg_temp.rejoin_team(%L,%L,%L)',:'invited',repeat('b',64),'new-hash'),
  'Das bestehende Konto kann der richtigen Einladung nach der Freigabe folgen');
select is((select role from public.workspace_members where user_id=:'invited'),'admin',
  'Die Einladung bestimmt die neue Rolle unabhängig von manipulierten Nutzerdaten');
select ok((select encrypted_password='new-hash' and raw_app_meta_data->>'provider'='email'
    and raw_app_meta_data->>'beta_terms_accepted_at'='2026-12-14T10:00:00.000Z'
    and not (raw_app_meta_data ? 'team_invitation_hash') from auth.users where id=:'invited'),
  'Passwort und neuer Nachweis werden beim Beitritt gemeinsam ohne Hash gespeichert');

select * from finish();
rollback;
