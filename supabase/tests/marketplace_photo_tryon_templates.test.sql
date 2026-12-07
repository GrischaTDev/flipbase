begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id, aud, role, email) values
  ('61000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'tryon-a@example.test'),
  ('61000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'tryon-b@example.test');

insert into public.platform_operators(user_id) values
  ('61000000-0000-4000-8000-000000000001'),
  ('61000000-0000-4000-8000-000000000002');

insert into public.workspaces(id, name) values
  ('61000000-0000-4000-8000-000000000011', 'Tryon Workspace A'),
  ('61000000-0000-4000-8000-000000000012', 'Tryon Workspace B');

insert into public.workspace_members(workspace_id, user_id, role) values
  ('61000000-0000-4000-8000-000000000011', '61000000-0000-4000-8000-000000000001', 'owner'),
  ('61000000-0000-4000-8000-000000000012', '61000000-0000-4000-8000-000000000002', 'owner');

-- Credit-Buchung für generate-tryon zulassen
set local role service_role;
select is(
  public.reserve_listing_ai_credits(
    '61000000-0000-4000-8000-000000000021',
    '61000000-0000-4000-8000-000000000001',
    '61000000-0000-4000-8000-000000000011',
    'generate-tryon',
    'gpt-image-2.5-sunburst',
    25,
    1000
  ),
  'reserved',
  'generate-tryon lässt sich im Credit-Kontingent buchen'
);

-- RLS & Mandantentrennung für Tragebild-Vorlagen
set local role authenticated;
select set_config('request.jwt.claim.sub', '61000000-0000-4000-8000-000000000001', true);

insert into public.marketplace_photo_tryon_templates(
  id, workspace_id, name, garment_slot, framing, style, setting, notes, storage_path, mime_type, byte_size, created_by
) values (
  '61000000-0000-4000-8000-000000000031',
  '61000000-0000-4000-8000-000000000011',
  'Regenmantel draußen – Schal',
  'scarf',
  'upper_body',
  'female',
  'minimal_outdoor',
  'Schal locker über dem Regenmantel',
  '61000000-0000-4000-8000-000000000011/61000000-0000-4000-8000-000000000031.png',
  'image/png',
  12345,
  '61000000-0000-4000-8000-000000000001'
);

select is(
  (select count(*)::integer from public.marketplace_photo_tryon_templates),
  1,
  'Eigenes Mitglied sieht angelegte Tragebild-Vorlage'
);

select throws_ok(
  $$insert into public.marketplace_photo_tryon_templates(
    workspace_id, name, garment_slot, storage_path, mime_type, byte_size, created_by
  ) values (
    '61000000-0000-4000-8000-000000000011',
    'Fremder Pfad',
    'scarf',
    '61000000-0000-4000-8000-000000000012/61000000-0000-4000-8000-000000000032.png',
    'image/png',
    500,
    '61000000-0000-4000-8000-000000000001'
  )$$,
  '42501',
  null,
  'Storage-Pfad aus fremdem Arbeitsbereich wird abgewiesen'
);

select set_config('request.jwt.claim.sub', '61000000-0000-4000-8000-000000000002', true);
select is(
  (select count(*)::integer from public.marketplace_photo_tryon_templates),
  0,
  'Anderer Arbeitsbereich sieht keine fremden Tragebild-Vorlagen'
);

reset role;
select ok(
  not has_table_privilege('anon', 'public.marketplace_photo_tryon_templates', 'select'),
  'Anonyme Nutzer haben keinen Zugriff auf Tragebild-Vorlagen'
);

select * from finish();
rollback;
