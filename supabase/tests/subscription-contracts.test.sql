\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();

select ok(c.relrowsecurity, c.relname || ' verwendet RLS')
from pg_class c where c.oid in ('public.subscription_withdrawals'::regclass, 'public.billing_contract_confirmations'::regclass);

select ok(not has_table_privilege(r, t, 'select, insert, update, delete'), r || ' hat keinen direkten Zugriff auf ' || t)
from unnest(array['anon', 'authenticated']) r
cross join unnest(array['public.subscription_withdrawals', 'public.billing_contract_confirmations']) t;

select ok(not has_table_privilege('service_role', t, 'delete'), 'Kein Löschen über den Versanddienst bei ' || t)
from unnest(array['public.subscription_withdrawals', 'public.billing_contract_confirmations']) t;

set local role service_role;
insert into public.subscription_withdrawals(request_id,email,full_name)
values ('5ea00000-0000-4000-8000-000000000001','contract@example.test','Test');
select ok(received_at is not null and receipt_sent_at is null and operator_notified_at is null,
  'Eingang wird unabhängig vom Versand erfasst')
from public.subscription_withdrawals where request_id = '5ea00000-0000-4000-8000-000000000001';
select throws_ok($$insert into public.subscription_withdrawals(request_id,email,full_name)
  values ('5ea00000-0000-4000-8000-000000000001','contract@example.test','Test')$$,
  '23505', null, 'Erneuter Versand erzeugt keinen zweiten Widerruf');
select throws_ok($$insert into public.subscription_cancellations(request_id,email,kind,full_name)
  values (gen_random_uuid(),'contract@example.test','ordinary',repeat('x',201))$$,
  '23514', null, 'Höchstlänge des Namens gilt auch in der Datenbank');

insert into public.billing_contract_confirmations(reference,account_id,email,legal_version,immediate_start,contract_text)
values ('test-reference',gen_random_uuid(),'contract@example.test','v1',true,'Testvertrag');
select ok(accepted_at is not null and confirmed_at is null and sent_at is null,
  'Zustimmung alleine bestätigt keinen Vertrag')
from public.billing_contract_confirmations where reference = 'test-reference';
update public.billing_contract_confirmations set confirmed_at = now() where reference = 'test-reference';
select throws_ok($$insert into public.billing_contract_confirmations(reference,account_id,email,legal_version,immediate_start,contract_text)
  values ('test-reference',gen_random_uuid(),'other@example.test','v2',true,'Anderer Vertrag')$$,
  '23505', null, 'Eine Zahlungsreferenz bleibt eindeutig');
reset role;

select * from finish();
rollback;
