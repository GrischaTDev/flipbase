\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select plan(8);

\set editor '76000000-0000-4000-8000-000000000001'
\set reader '76000000-0000-4000-8000-000000000002'
insert into auth.users(id, aud, role, email) values
    (:'editor', 'authenticated', 'authenticated', 'faq-editor@example.test'),
    (:'reader', 'authenticated', 'authenticated', 'faq-reader@example.test');
insert into public.platform_operators (user_id) values (:'editor');

select ok(not has_table_privilege('anon','public.support_faqs','select, insert, update, delete'),
    'Kein anonymer Zugriff auf die FAQ');
select ok(not has_table_privilege('authenticated','public.support_faqs','delete'),
    'Keine Löschung über die App');

set local role authenticated;
select set_config('request.jwt.claim.sub', :'editor', true);
insert into public.support_faqs(category, question, answer)
    values ('Konto', 'Wie?', 'So.') returning id as faq_id \gset
select ok(:faq_id > 0, 'Plattform-Admin kann eine Frage anlegen');
update public.support_faqs set category = 'Anmeldung', position = 3, answer = 'Aktualisiert'
    where id = :faq_id;
select is((select position from public.support_faqs where id = :faq_id), 3,
    'Plattform-Admin kann die Position ändern');
select throws_ok($$insert into public.support_faqs(category,question,answer) values ('Konto','Wie?','   ')$$,
    '23514', null, 'Leere Antworten werden abgewiesen');

select set_config('request.jwt.claim.sub', :'reader', true);
select is((select category from public.support_faqs where id = :faq_id), 'Anmeldung',
    'Nutzer sehen die neue Kategorie');
select throws_ok($$insert into public.support_faqs(category,question,answer) values ('Konto','Wie?','So.')$$,
    '42501', null, 'Nutzer können keine Fragen hinzufügen');
update public.support_faqs set answer = 'Geändert' where id = :faq_id;
select is((select answer from public.support_faqs where id = :faq_id), 'Aktualisiert',
    'Nutzer können bestehende Antworten nicht überschreiben');
reset role;
select * from finish();
rollback;
