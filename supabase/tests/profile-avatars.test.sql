\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();

select ok(
  exists(select 1 from storage.buckets where id = 'profile-avatars' and public = false),
  'Profilbilder liegen in einem privaten Bucket'
);
select is(
  (select file_size_limit from storage.buckets where id = 'profile-avatars'),
  5242880::bigint,
  'Profilbilder sind auf 5 MiB begrenzt'
);
select is(
  (select allowed_mime_types from storage.buckets where id = 'profile-avatars'),
  array['image/png', 'image/jpeg', 'image/webp'],
  'Nur PNG, JPEG und WebP werden angenommen'
);

insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
values
  ('a6520000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'avatar-owner@example.test', '{}', '{}'),
  ('a6520000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'avatar-other@example.test', '{}', '{}');

insert into storage.objects(bucket_id, name)
values
  ('profile-avatars', 'a6520000-0000-4000-8000-000000000001/a6520000-0000-4000-8000-000000000011.png'),
  ('profile-avatars', 'a6520000-0000-4000-8000-000000000002/a6520000-0000-4000-8000-000000000021.png');

update public.profiles
set avatar_url = 'a6520000-0000-4000-8000-000000000001/a6520000-0000-4000-8000-000000000011.png'
where id = 'a6520000-0000-4000-8000-000000000001';

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a6520000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);

select lives_ok(
  $$insert into storage.objects(bucket_id, name)
    values ('profile-avatars', 'a6520000-0000-4000-8000-000000000001/a6520000-0000-4000-8000-000000000012.webp')$$,
  'Eigene neue Profilbilder lassen sich hochladen'
);
select is(
  (select count(*)::int from storage.objects where bucket_id = 'profile-avatars'),
  2,
  'Ein Nutzer sieht nur seine eigenen Profilbilder'
);
select throws_ok(
  $$insert into storage.objects(bucket_id, name)
    values ('profile-avatars', 'a6520000-0000-4000-8000-000000000002/a6520000-0000-4000-8000-000000000022.jpg')$$,
  '42501',
  'new row violates row-level security policy for table "objects"',
  'Ein fremder Nutzerordner bleibt beim Upload gesperrt'
);
select throws_ok(
  $$insert into storage.objects(bucket_id, name)
    values ('profile-avatars', 'a6520000-0000-4000-8000-000000000001/../a6520000-0000-4000-8000-000000000022.jpg')$$,
  '42501',
  'new row violates row-level security policy for table "objects"',
  'Umwege im Speicherpfad sind nicht erlaubt'
);
select throws_ok(
  $$insert into storage.objects(bucket_id, name)
    values ('profile-avatars', 'a6520000-0000-4000-8000-000000000001/a6520000-0000-4000-8000-000000000013.svg')$$,
  '42501',
  'new row violates row-level security policy for table "objects"',
  'Nicht unterstuetzte Dateiendungen sind nicht erlaubt'
);

with changed as (
  update storage.objects set metadata = '{"changed":true}'
  where bucket_id = 'profile-avatars'
  returning id
)
select is((select count(*)::int from changed), 0, 'Bereits gespeicherte Bilder werden nicht ueberschrieben');

-- Wie in den bestehenden Storage-Tests: API-Loeschweg erlauben, Nutzer-RLS bleibt aktiv.
select set_config('storage.allow_delete_query', 'true', true);

with deleted as (
  delete from storage.objects
  where bucket_id = 'profile-avatars'
    and name = 'a6520000-0000-4000-8000-000000000001/a6520000-0000-4000-8000-000000000011.png'
  returning id
)
select is((select count(*)::int from deleted), 0, 'Das aktuell verwendete Profilbild bleibt geschuetzt');

with deleted as (
  delete from storage.objects
  where bucket_id = 'profile-avatars'
    and name = 'a6520000-0000-4000-8000-000000000002/a6520000-0000-4000-8000-000000000021.png'
  returning id
)
select is((select count(*)::int from deleted), 0, 'Fremde Profilbilder lassen sich nicht loeschen');

select lives_ok(
  $$update public.profiles
    set avatar_url = 'a6520000-0000-4000-8000-000000000001/a6520000-0000-4000-8000-000000000012.webp'
    where id = 'a6520000-0000-4000-8000-000000000001'$$,
  'Ein Nutzer kann sein eigenes neues Bild im Profil uebernehmen'
);
with deleted as (
  delete from storage.objects
  where bucket_id = 'profile-avatars'
    and name = 'a6520000-0000-4000-8000-000000000001/a6520000-0000-4000-8000-000000000011.png'
  returning id
)
select is((select count(*)::int from deleted), 1, 'Das zuvor verwendete Bild kann nach dem Speichern entfernt werden');

select set_config('request.jwt.claim.sub', 'a6520000-0000-4000-8000-000000000002', true);
select is(
  (select count(*)::int from storage.objects where bucket_id = 'profile-avatars'),
  1,
  'Nach Nutzerwechsel bleiben die Bilder des vorherigen Nutzers verborgen'
);

set local role anon;
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', 'anon', true);
select is(
  (select count(*)::int from storage.objects where bucket_id = 'profile-avatars'),
  0,
  'Anonyme koennen keine Profilbilder lesen'
);
select throws_ok(
  $$insert into storage.objects(bucket_id, name)
    values ('profile-avatars', 'a6520000-0000-4000-8000-000000000001/a6520000-0000-4000-8000-000000000099.png')$$,
  '42501',
  'new row violates row-level security policy for table "objects"',
  'Anonyme koennen keine Profilbilder hochladen'
);

reset role;
select * from finish();
rollback;
