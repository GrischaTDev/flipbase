\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();
\set owner '77000000-0000-4000-8000-000000000001'
\set accountant '77000000-0000-4000-8000-000000000002'
\set outsider '77000000-0000-4000-8000-000000000003'
\set team '77000000-0000-4000-8000-000000000011'
\set other '77000000-0000-4000-8000-000000000012'

insert into auth.users(id,aud,role,email) values
  (:'owner','authenticated','authenticated','close-owner@example.test'),
  (:'accountant','authenticated','authenticated','close-accountant@example.test'),
  (:'outsider','authenticated','authenticated','close-other@example.test');
insert into public.workspaces(id,name) values (:'team','Finanzen'),(:'other','Fremdes Konto');
insert into public.workspace_members(workspace_id,user_id,role) values
  (:'team',:'owner','owner'),(:'team',:'accountant','accountant'),(:'other',:'outsider','owner');

select ok(not has_table_privilege('anon','public.financial_close_reviews','select'),'Keine anonymen Einsichten');
select ok(not has_table_privilege('authenticated','public.financial_close_reviews','delete'),'Keine vollständige Löschung');
set local role authenticated;
select set_config('request.jwt.claim.sub',:'owner',true);
insert into public.financial_close_reviews(workspace_id,revision,decisions,accounts,updated_by)
  values (:'team',1,'{"expense:1":{"basis":"v1","paid":"2026-02-20","invoiceDate":"2026-01-03","deductible":true}}',
    '{"SKR03":{"expense":"4900"},"SKR04":{"expense":"6300"}}',:'outsider');
select is((select updated_by from public.financial_close_reviews),:'owner'::uuid,'Server ermittelt den Bearbeiter');
select is((select decisions #>> '{expense:1,paid}' from public.financial_close_reviews),'2026-02-20','Zahlung gespeichert');
select is((select accounts #>> '{SKR04,expense}' from public.financial_close_reviews),'6300','Kontenrahmen getrennt');
select throws_ok($$update public.financial_close_reviews set revision=2, decisions='{"sale:1":{"basis":"v1","exclude":true}}'$$,
  '22023','invalid_financial_decision','Verkauf nicht ausschließbar');
select throws_ok($$update public.financial_close_reviews set revision=2, decisions='{"expense:1":{"basis":"v1","deductible":true}}'$$,
  '22023','invalid_financial_decision','Rechnungseingang erforderlich');
select throws_ok($$update public.financial_close_reviews set revision=2, decisions='{"expense:1":{"basis":"v1","paid":"2026-02-31"}}'$$,
  '22008',null,'Unmögliches Datum wird abgelehnt');
select throws_ok($$update public.financial_close_reviews set revision=2, accounts='{"SKR03":{"expense":"1300","input":"1300"}}'$$,
  '22023','invalid_financial_accounts','Keine doppelte Kontierung');
select throws_ok(format('update public.financial_close_reviews set workspace_id=%L, revision=2', :'other'),
  '40001','financial_review_conflict','Kein Verschieben in fremde Arbeitsbereiche');
select throws_ok(format('insert into public.financial_close_reviews(workspace_id,revision) values (%L,1)', :'other'),
  '42501',null,'Kein Anlegen in fremden Arbeitsbereichen');
select set_config('request.jwt.claim.sub',:'accountant',true);
select is((select count(*) from public.financial_close_reviews),1::bigint,'Steuerberatung darf lesen');
with changed as (update public.financial_close_reviews set revision=2 returning id)
select is(count(*),0::bigint,'Steuerberatung darf nicht ändern') from changed;
select set_config('request.jwt.claim.sub',:'outsider',true);
select is((select count(*) from public.financial_close_reviews),0::bigint,'Andere Konten sehen keine Entscheidungen');
select set_config('request.jwt.claim.sub',:'owner',true);
update public.financial_close_reviews set revision=2,decisions='{}' where revision=1;
select is((select decisions from public.financial_close_reviews),'{}'::jsonb,'Zurücksetzen entfernt den gespeicherten Wert');
select throws_ok($$update public.financial_close_reviews set revision=2$$,
  '40001','financial_review_conflict','Veralteter Stand überschreibt keine Änderungen');
select * from finish();
rollback;
