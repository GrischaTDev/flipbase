\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data) values
  ('61000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'tryon-a@example.test', '{}', '{}'),
  ('61000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'tryon-b@example.test', '{}', '{}'),
  ('61000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'tryon-seller@example.test', '{}', '{}'),
  ('61000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'tryon-ebay@example.test', '{}', '{}');

insert into public.platform_operators(user_id) values
  ('61000000-0000-4000-8000-000000000001'),
  ('61000000-0000-4000-8000-000000000002');

insert into public.workspaces(id, name) values
  ('61000000-0000-4000-8000-000000000011', 'Tryon Workspace A'),
  ('61000000-0000-4000-8000-000000000012', 'Tryon Workspace B');

insert into public.workspace_members(workspace_id, user_id, role) values
  ('61000000-0000-4000-8000-000000000011', '61000000-0000-4000-8000-000000000001', 'owner'),
  ('61000000-0000-4000-8000-000000000012', '61000000-0000-4000-8000-000000000002', 'owner'),
  ('61000000-0000-4000-8000-000000000011', '61000000-0000-4000-8000-000000000003', 'member'),
  ('61000000-0000-4000-8000-000000000011', '61000000-0000-4000-8000-000000000004', 'member');
-- Ohne eigene Rolle gilt für Mitarbeiter Vinted; die zweite Person darf nur eBay.
with assigned as (
  insert into public.team_roles(workspace_id, name, permissions)
  values ('61000000-0000-4000-8000-000000000011', 'Nur eBay', array['ebay'])
  returning workspace_id, id
)
update public.workspace_members m set team_role_id = r.id from assigned r
where m.workspace_id = r.workspace_id and m.user_id = '61000000-0000-4000-8000-000000000004';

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

select is(
  public.reserve_listing_ai_credits(
    '61000000-0000-4000-8000-000000000022',
    '61000000-0000-4000-8000-000000000001',
    '61000000-0000-4000-8000-000000000011',
    'studio-light',
    'gpt-image-2.5-sunburst',
    10,
    1000
  ),
  'reserved',
  'studio-light lässt sich im Credit-Kontingent buchen'
);

-- RLS & Mandantentrennung für Tragebild-Vorlagen
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"61000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

insert into public.marketplace_photo_tryon_templates(
  id, workspace_id, name, garment_slot, framing, style, setting, notes, storage_path, mime_type, byte_size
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
  12345
);

select is(
  (select count(*)::integer from public.marketplace_photo_tryon_templates),
  1,
  'Eigenes Mitglied sieht angelegte Tragebild-Vorlage'
);

select throws_ok(
  $$insert into public.marketplace_photo_tryon_templates(
    workspace_id, name, garment_slot, storage_path, mime_type, byte_size
  ) values (
    '61000000-0000-4000-8000-000000000011',
    'Fremder Pfad',
    'scarf',
    '61000000-0000-4000-8000-000000000012/61000000-0000-4000-8000-000000000032.png',
    'image/png',
    500
  )$$,
  '42501',
  null,
  'Storage-Pfad aus fremdem Arbeitsbereich wird abgewiesen'
);

select set_config('request.jwt.claims', '{"sub":"61000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select is(
  (select count(*)::integer from public.marketplace_photo_tryon_templates),
  1,
  'Mitarbeiter mit Vinted-Freigabe sieht die Tragebild-Vorlagen des Kontos'
);
select lives_ok(
  $$insert into public.marketplace_photo_tryon_templates(
    id, workspace_id, name, garment_slot, storage_path, mime_type, byte_size
  ) values (
    '61000000-0000-4000-8000-000000000033',
    '61000000-0000-4000-8000-000000000011',
    'Mitarbeitervorlage',
    'top',
    '61000000-0000-4000-8000-000000000011/61000000-0000-4000-8000-000000000033.png',
    'image/png',
    700
  )$$,
  'Mitarbeiter mit Vinted-Freigabe legt eine Tragebild-Vorlage an'
);
with deleted as (
  delete from public.marketplace_photo_tryon_templates
  where id = '61000000-0000-4000-8000-000000000033'
  returning id
)
select is(
  (select count(*)::integer from deleted),
  1,
  'Mitarbeiter mit Vinted-Freigabe löscht eine Tragebild-Vorlage'
);
select ok(
  public.team_can_sell('61000000-0000-4000-8000-000000000011')
    and not public.marketplace_can_manage('61000000-0000-4000-8000-000000000011'),
  'Die Vorlagenfreigabe gibt keine Kontoverwaltung frei'
);

select set_config('request.jwt.claims', '{"sub":"61000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
select is(
  (select count(*)::integer from public.marketplace_photo_tryon_templates),
  0,
  'Mitarbeiter ohne Vinted-Freigabe sieht keine Tragebild-Vorlagen'
);
select throws_ok(
  $$insert into public.marketplace_photo_tryon_templates(
    workspace_id, name, garment_slot, storage_path, mime_type, byte_size
  ) values (
    '61000000-0000-4000-8000-000000000011',
    'Ohne Freigabe',
    'top',
    '61000000-0000-4000-8000-000000000011/61000000-0000-4000-8000-000000000034.png',
    'image/png',
    700
  )$$,
  '42501',
  null,
  'Mitarbeiter ohne Vinted-Freigabe legt keine Tragebild-Vorlage an'
);

select set_config('request.jwt.claims', '{"sub":"61000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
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
