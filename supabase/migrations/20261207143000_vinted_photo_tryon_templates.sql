-- KI-Tragebild-Operation für Credits freigeben und wiederverwendbare Tragebild-Vorlagen pro Arbeitsbereich anlegen.
alter table public.listing_ai_usage
  drop constraint if exists listing_ai_usage_operation_check;

alter table public.listing_ai_usage
  add constraint listing_ai_usage_operation_check
  check (
    operation in (
      'details',
      'rewrite',
      'extract-foreground',
      'generate-background',
      'replace-background',
      'generate-tryon'
    )
  );

create table if not exists public.marketplace_photo_tryon_templates (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  garment_slot text not null check (
    garment_slot in ('scarf', 'top', 'jacket', 'pants', 'dress', 'bag', 'shoes', 'accessory', 'other')
  ),
  framing text not null default 'upper_body' check (
    framing in ('full_body', 'upper_body', 'closeup', 'flatlay')
  ),
  style text not null default 'unisex' check (
    style in ('headless', 'female', 'male', 'unisex')
  ),
  setting text not null default 'daylight_studio' check (
    setting in ('daylight_studio', 'minimal_outdoor', 'mirror_home', 'neutral_wall')
  ),
  notes text not null default '' check (length(notes) <= 300),
  storage_path text not null unique check (
    storage_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$'
  ),
  mime_type text not null check (mime_type in ('image/png', 'image/jpeg', 'image/webp')),
  byte_size integer not null check (byte_size between 1 and 15728640),
  created_by uuid not null default (select auth.uid()) references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.marketplace_photo_tryon_templates is
  'Gespeicherte Tragebild-Szenen pro Arbeitsbereich zur Wiederverwendung im Vinted-KI-Fotostudio.';

create index if not exists marketplace_photo_tryon_templates_workspace_idx
  on public.marketplace_photo_tryon_templates(workspace_id, created_at desc);

alter table public.marketplace_photo_tryon_templates enable row level security;

drop policy if exists "Eigene Tragebild-Vorlagen lesen" on public.marketplace_photo_tryon_templates;
create policy "Eigene Tragebild-Vorlagen lesen"
  on public.marketplace_photo_tryon_templates
  for select
  to authenticated
  using (public.marketplace_can_manage(workspace_id));

drop policy if exists "Eigene Tragebild-Vorlagen anlegen" on public.marketplace_photo_tryon_templates;
create policy "Eigene Tragebild-Vorlagen anlegen"
  on public.marketplace_photo_tryon_templates
  for insert
  to authenticated
  with check (
    public.marketplace_can_manage(workspace_id)
    and split_part(storage_path, '/', 1)::uuid = workspace_id
    and created_by = (select auth.uid())
  );

drop policy if exists "Eigene Tragebild-Vorlagen aktualisieren" on public.marketplace_photo_tryon_templates;
create policy "Eigene Tragebild-Vorlagen aktualisieren"
  on public.marketplace_photo_tryon_templates
  for update
  to authenticated
  using (public.marketplace_can_manage(workspace_id))
  with check (
    public.marketplace_can_manage(workspace_id)
    and split_part(storage_path, '/', 1)::uuid = workspace_id
  );

drop policy if exists "Eigene Tragebild-Vorlagen löschen" on public.marketplace_photo_tryon_templates;
create policy "Eigene Tragebild-Vorlagen löschen"
  on public.marketplace_photo_tryon_templates
  for delete
  to authenticated
  using (public.marketplace_can_manage(workspace_id));

revoke all on public.marketplace_photo_tryon_templates from public, anon, authenticated;
grant select, insert, update, delete on public.marketplace_photo_tryon_templates to authenticated;
grant all on public.marketplace_photo_tryon_templates to service_role;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values (
  'marketplace-listing-tryon-templates',
  'marketplace-listing-tryon-templates',
  false,
  15728640,
  array['image/png', 'image/jpeg', 'image/webp']
)
on conflict (id) do nothing;

drop policy if exists "Eigene Tragebild-Vorlagen hochladen" on storage.objects;
create policy "Eigene Tragebild-Vorlagen hochladen"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'marketplace-listing-tryon-templates'
    and public.marketplace_can_manage(
      case
        when name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$'
          then split_part(name, '/', 1)::uuid
      end
    )
  );

drop policy if exists "Eigene Tragebild-Vorlagenbilder lesen" on storage.objects;
create policy "Eigene Tragebild-Vorlagenbilder lesen"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'marketplace-listing-tryon-templates'
    and public.marketplace_can_manage(
      case
        when name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$'
          then split_part(name, '/', 1)::uuid
      end
    )
  );

drop policy if exists "Eigene Tragebild-Vorlagenbilder löschen" on storage.objects;
create policy "Eigene Tragebild-Vorlagenbilder löschen"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'marketplace-listing-tryon-templates'
    and public.marketplace_can_manage(
      case
        when name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$'
          then split_part(name, '/', 1)::uuid
      end
    )
  );
