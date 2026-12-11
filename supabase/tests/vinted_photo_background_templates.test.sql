\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select plan(11);

insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
values
  ('61200000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'background-a@example.test', '{}', '{}'),
  ('61200000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'background-b@example.test', '{}', '{}');

insert into public.workspaces(id, name)
values
  ('61200000-0000-4000-8000-000000000011', 'Vorlagen A'),
  ('61200000-0000-4000-8000-000000000012', 'Vorlagen B');

insert into public.workspace_members(workspace_id, user_id, role)
values
  ('61200000-0000-4000-8000-000000000011', '61200000-0000-4000-8000-000000000001', 'owner'),
  ('61200000-0000-4000-8000-000000000012', '61200000-0000-4000-8000-000000000002', 'owner');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"61200000-0000-4000-8000-000000000001","role":"authenticated"}', true);

select lives_ok(
  $$insert into public.vinted_photo_background_templates (workspace_id, name, style, pattern, description)
    values ('61200000-0000-4000-8000-000000000011', 'Helle Bettwäsche', 'bedding', 'flowers', 'Matte Oberfläche')$$,
  'Berechtigte Personen können Stil, Muster und Beschreibung speichern'
);
select results_eq(
  $$select name, style, pattern, description from public.vinted_photo_background_templates
    where workspace_id = '61200000-0000-4000-8000-000000000011'$$,
  $$values ('Helle Bettwäsche'::text, 'bedding'::text, 'flowers'::text, 'Matte Oberfläche'::text)$$,
  'Die Vorlage ist im eigenen Arbeitsbereich wieder abrufbar'
);
select lives_ok(
  $$insert into public.vinted_photo_background_templates (workspace_id, name, style)
    values ('61200000-0000-4000-8000-000000000011', 'Fugenloser Beton', 'concrete')$$,
  'Betonboden kann als eigene Hintergrundvorlage gespeichert werden'
);
select throws_ok(
  $$insert into public.vinted_photo_background_templates (workspace_id, name, style)
    values ('61200000-0000-4000-8000-000000000011', 'HELLE BETTWÄSCHE', 'natural')$$,
  '23505', null, 'Vorlagennamen sind im Arbeitsbereich unabhängig von der Großschreibung eindeutig'
);
select throws_ok(
  $$insert into public.vinted_photo_background_templates (workspace_id, name, style)
    values ('61200000-0000-4000-8000-000000000011', 'Leere Beschreibung', 'custom')$$,
  '23514', null, 'Eine eigene Vorlage braucht ein Muster oder eine Beschreibung'
);
select throws_ok(
  $$insert into public.vinted_photo_background_templates (workspace_id, name, style)
    values ('61200000-0000-4000-8000-000000000011', 'Titelbild', 'title')$$,
  '23514', null, 'Eine bildbezogene Titelbildreferenz ist kein wiederverwendbarer Stil'
);
select throws_ok(
  $$insert into public.vinted_photo_background_templates (workspace_id, name, style)
    values ('61200000-0000-4000-8000-000000000012', 'Fremder Arbeitsbereich', 'natural')$$,
  '42501', null, 'Vorlagen können nicht in fremden Arbeitsbereichen gespeichert werden'
);

select set_config('request.jwt.claims', '{"sub":"61200000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select is(
  (select count(*) from public.vinted_photo_background_templates),
  0::bigint,
  'Vorlagen aus fremden Arbeitsbereichen sind unsichtbar'
);
select lives_ok(
  $$insert into public.vinted_photo_background_templates (workspace_id, name, style)
    values ('61200000-0000-4000-8000-000000000012', 'Helle Bettwäsche', 'bedding')$$,
  'Der gleiche Name darf in einem anderen Arbeitsbereich vorkommen'
);

reset role;
select ok(
  not has_table_privilege('anon', 'public.vinted_photo_background_templates', 'select'),
  'Anonyme Nutzer können Vorlagen nicht lesen'
);
select ok(
  not has_table_privilege('authenticated', 'public.vinted_photo_background_templates', 'update')
  and not has_table_privilege('authenticated', 'public.vinted_photo_background_templates', 'delete'),
  'Die Data API gestattet weder das Überschreiben noch das Löschen'
);

select * from finish();
rollback;
