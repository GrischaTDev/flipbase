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

-- Mandantentrennung
select set_config('request.jwt.claims', '{"sub":"61100000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select is(
  (select count(*)::integer from public.vinted_media_library),
  0,
  'Anderer Arbeitsbereich sieht keine fremden Mediathekbilder'
);

reset role;
select ok(
  not has_table_privilege('anon', 'public.vinted_media_library', 'select'),
  'Anonyme Nutzer haben keinen Zugriff auf die Vinted-Mediathek'
);

select * from finish();
rollback;
