\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();

select has_table('public', 'marketplace_wallet_balances', 'Geldbeutelstände haben eine eigene Tabelle');
select ok((select relrowsecurity from pg_class where oid = 'public.marketplace_wallet_balances'::regclass), 'RLS ist aktiv');

insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
 ('60000000-0000-4000-8000-000000000001','authenticated','authenticated','wallet-owner@example.test','{}','{}'),
 ('60000000-0000-4000-8000-000000000002','authenticated','authenticated','wallet-stranger@example.test','{}','{}');
insert into public.workspaces(id,name) values
 ('60000000-0000-4000-8000-000000000011','Geldbeuteltest'),
 ('60000000-0000-4000-8000-000000000012','Fremder Arbeitsbereich');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('60000000-0000-4000-8000-000000000011','60000000-0000-4000-8000-000000000001','owner'),
 ('60000000-0000-4000-8000-000000000012','60000000-0000-4000-8000-000000000002','owner');
insert into public.marketplace_connections(id,workspace_id,display_name,marketplace,status,external_account_id) values
 ('60000000-0000-4000-8000-000000000021','60000000-0000-4000-8000-000000000011','Konto A','vinted','connected','600');

create function pg_temp.save(p_account text, p_age interval, p_available bigint, p_pending bigint) returns void language sql as $$
 select public.marketplace_save_vinted_wallet_balance('60000000-0000-4000-8000-000000000011','60000000-0000-4000-8000-000000000021',
  p_account, now() - p_age, p_available, p_pending, 'EUR', true);
$$;

set local role service_role;
select lives_ok($$select pg_temp.save('600', interval '2 hours', 1250, 11500)$$, 'Worker speichert den Stand');
select lives_ok($$select pg_temp.save('600', interval '3 hours', 1, 1)$$, 'Älterer Abruf wird still übergangen');
select is((select available_cents from public.marketplace_wallet_balances), 1250::bigint, 'Älterer Abruf überschreibt keinen neueren');
select lives_ok($$select pg_temp.save('600', interval '1 hour', 0, 4999)$$, 'Neuerer Abruf wird übernommen');
select is((select pending_cents from public.marketplace_wallet_balances), 4999::bigint, 'Neuerer Stand ist gespeichert');
select throws_ok($$select pg_temp.save('601', interval '1 minute', 0, 0)$$, 'P0001', 'Vinted account binding changed', 'Fremde Kontokennung abgelehnt');
select throws_ok($$select pg_temp.save('600', interval '-1 hour', 0, 0)$$, 'P0001', 'Invalid wallet balance', 'Zukünftiger Abruf abgelehnt');
select throws_ok($$select pg_temp.save('600', interval '1 minute', -1, 0)$$, '23514', null, 'Negativer Betrag abgelehnt');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select is((select count(*)::int from public.marketplace_wallet_balances), 1, 'Inhaber sieht den Stand');
select throws_ok($$select pg_temp.save('600', interval '1 minute', 0, 0)$$, '42501', null, 'Frontend darf nicht speichern');
select throws_ok($$update public.marketplace_wallet_balances set available_cents = 1$$, '42501', null, 'Frontend darf nicht ändern');
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select is((select count(*)::int from public.marketplace_wallet_balances), 0, 'Fremder Arbeitsbereich sieht nichts');

reset role;
update public.marketplace_connections set external_account_id = '601' where id = '60000000-0000-4000-8000-000000000021';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select is((select count(*)::int from public.marketplace_wallet_balances), 0, 'Stand eines früher gebundenen Kontos bleibt verborgen');
select is_empty($$select 1 from public.marketplace_read_wallet_balances(
  array['60000000-0000-4000-8000-000000000011'::uuid],array['60000000-0000-4000-8000-000000000021'::uuid])$$,
  'Die Kontoübersicht zeigt keine Beträge eines früher gebundenen Vinted-Kontos');
select ok(not has_function_privilege('anon','public.marketplace_read_wallet_balances(uuid[],uuid[])','execute'),
  'Anonyme Anfragen dürfen die Beträge nicht abrufen');

select * from finish();
rollback;
