\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data) values
  ('61100000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'media-a@example.test', '{}', '{}'),
  ('61100000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'media-b@example.test', '{}', '{}');

insert into public.workspaces(id, name) values
  ('61100000-0000-4000-8000-000000000011', 'Media Workspace A'),
  ('61100000-0000-4000-8000-000000000012', 'Media Workspace B');

insert into public.workspace_members(workspace_id, user_id, role) values
  ('61100000-0000-4000-8000-000000000011', '61100000-0000-4000-8000-000000000001', 'owner'),
  ('61100000-0000-4000-8000-000000000012', '61100000-0000-4000-8000-000000000002', 'owner');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"61100000-0000-4000-8000-000000000001","role":"authenticated"}', true);

insert into public.vinted_media_library(
  id, workspace_id, source, label, storage_path, mime_type, byte_size, width, height
) values (
  '61100000-0000-4000-8000-000000000031',
  '61100000-0000-4000-8000-000000000011',
  'ai_background',
  'Hoodie auf Bettwäsche',
  '61100000-0000-4000-8000-000000000011/61100000-0000-4000-8000-000000000031.webp',
  'image/webp',
  250000,
  1024,
  1536
);

insert into public.vinted_media_library(
  id, workspace_id, source, label, storage_path, mime_type, byte_size, width, height
) values (
  '61100000-0000-4000-8000-000000000032',
  '61100000-0000-4000-8000-000000000011',
  'upload',
  'pullover.webp',
  '61100000-0000-4000-8000-000000000011/61100000-0000-4000-8000-000000000032.webp',
  'image/webp',
  150000,
  1200,
  1600
);

select is(
  (public.vinted_media_library_usage('61100000-0000-4000-8000-000000000011')->>'usedBytes')::bigint,
  400000::bigint,
  'Mediathek-Verbrauch summiert eigene Uploads und KI-Bilder'
);

select is(
  (public.vinted_media_library_usage('61100000-0000-4000-8000-000000000011')->>'aiCount')::integer,
  1,
  'KI-Bilder werden getrennt gezählt'
);

-- Fremder Storage-Pfad wird durch RLS abgewiesen
select throws_ok(
  $$insert into public.vinted_media_library(
    workspace_id, source, label, storage_path, mime_type, byte_size
  ) values (
    '61100000-0000-4000-8000-000000000011',
    'upload',
    'Fremder Pfad',
    '61100000-0000-4000-8000-000000000012/61100000-0000-4000-8000-000000000039.webp',
    'image/webp',
    1000
  )$$,
  '42501',
  null,
  'Storage-Pfad eines fremden Arbeitsbereichs wird abgewiesen'
);

-- 500-MiB-Kontingent-Sperre prüfen (35 x 15 MiB = 525 MiB -> schlägt ab Grenze fehl)
reset role;
insert into public.vinted_media_library(
  workspace_id, source, label, storage_path, mime_type, byte_size, created_by
)
select
  '61100000-0000-4000-8000-000000000011',
  'upload',
  'fill-' || g,
  '61100000-0000-4000-8000-000000000011/61100000-0000-4000-8000-0000000001' || lpad(g::text, 2, '0') || '.webp',
  'image/webp',
  15728640,
  '61100000-0000-4000-8000-000000000001'
from generate_series(1, 33) as g;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"61100000-0000-4000-8000-000000000001","role":"authenticated"}', true);

select throws_ok(
  $$insert into public.vinted_media_library(
    workspace_id, source, label, storage_path, mime_type, byte_size
  ) values (
    '61100000-0000-4000-8000-000000000011',
    'ai_tryon',
    'Über Limit',
    '61100000-0000-4000-8000-000000000011/61100000-0000-4000-8000-000000000099.webp',
    'image/webp',
    6000000
  )$$,
  '53100',
  null,
  'Speicherlimit von 500 MiB wird serverseitig durchgesetzt'
);

-- Alle KI-Quellen zählen als KI-Bild.
reset role;
update public.vinted_media_library set source='ai_studio_light' where label='fill-1';
select is(
  (public.vinted_media_library_usage('61100000-0000-4000-8000-000000000011')->>'aiCount')::integer,
  (select count(*)::integer from public.vinted_media_library
    where workspace_id='61100000-0000-4000-8000-000000000011' and source<>'upload'),
  'KI-Studiolicht zählt zu den KI-Bildern'
);
set local role authenticated;

-- Mandantentrennung
select set_config('request.jwt.claims', '{"sub":"61100000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select is(
  (select count(*)::integer from public.vinted_media_library),
  0,
  'Anderer Arbeitsbereich sieht keine fremden Mediathekbilder'
);

-- Ordner-Verwaltung, Zuordnung, Fremdschlüssel-Schutz & Spaltensperre
insert into public.vinted_media_folders(id, workspace_id, kind, name)
values ('61100000-0000-4000-8000-000000000202', '61100000-0000-4000-8000-000000000012', 'custom', 'Fremder Ordner');

select set_config('request.jwt.claims', '{"sub":"61100000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is(
  (select count(*)::integer from public.vinted_media_folders),
  0,
  'Anderer Arbeitsbereich sieht keine fremden Mediathek-Ordner'
);

insert into public.vinted_media_folders(id, workspace_id, kind, name) values
  ('61100000-0000-4000-8000-000000000201', '61100000-0000-4000-8000-000000000011', 'custom', 'Flohmarkt'),
  ('61100000-0000-4000-8000-000000000203', '61100000-0000-4000-8000-000000000011', 'ai_listing', 'Hoodie M');

update public.vinted_media_library
set folder_id = '61100000-0000-4000-8000-000000000201'
where id = '61100000-0000-4000-8000-000000000032';

select is(
  (select folder_id::text from public.vinted_media_library where id = '61100000-0000-4000-8000-000000000032'),
  '61100000-0000-4000-8000-000000000201',
  'Bild lässt sich in eigenen Ordner verschieben'
);

select throws_ok(
  $$update public.vinted_media_library
    set folder_id = '61100000-0000-4000-8000-000000000202'
    where id = '61100000-0000-4000-8000-000000000032'$$,
  '23503',
  null,
  'Fremder Ordner aus anderem Arbeitsbereich wird per FK abgewiesen'
);

select throws_ok(
  $$update public.vinted_media_library
    set byte_size = 1
    where id = '61100000-0000-4000-8000-000000000032'$$,
  '42501',
  null,
  'Nicht freigegebene Spalten wie byte_size sind vor Updates geschützt'
);

delete from public.vinted_media_folders where id = '61100000-0000-4000-8000-000000000201';
select is(
  (select folder_id from public.vinted_media_library where id = '61100000-0000-4000-8000-000000000032'),
  null::uuid,
  'Beim Löschen eines Ordners bleiben die enthaltenen Bilder lose erhalten'
);

reset role;
select ok(
  not has_table_privilege('anon', 'public.vinted_media_library', 'select'),
  'Anonyme Nutzer haben keinen Zugriff auf die Vinted-Mediathek'
);
select ok(
  not has_table_privilege('anon', 'public.vinted_media_folders', 'select'),
  'Anonyme Nutzer haben keinen Zugriff auf Mediathek-Ordner'
);

select * from finish();
rollback;
