-- Ordner zur Gruppierung von Mediathek-Bildern (eigene Upload-Ordner sowie automatische KI-Inseratsordner).
create table public.vinted_media_folders (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  kind text not null default 'custom' check (kind in ('custom', 'ai_listing')),
  name text not null check (length(btrim(name)) between 1 and 80),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id)
);

comment on table public.vinted_media_folders is
  'Ordner zur Gruppierung von Vinted-Mediathek-Bildern (eigene Ordner sowie automatische KI-Inseratsordner).';

create index vinted_media_folders_workspace_idx
  on public.vinted_media_folders(workspace_id, created_at desc);

-- Vinted-Mediathek pro Arbeitsbereich (explizit hochgeladene Fotos & automatisch gesicherte KI-Bilder)
-- mit hartem 500-MiB-Kontingent je Arbeitsbereich.
create table public.vinted_media_library (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  folder_id uuid,
  source text not null check (source in ('upload', 'ai_background', 'ai_tryon', 'ai_studio_light')),
  label text not null default '' check (length(label) <= 120),
  storage_path text not null unique check (
    storage_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|png)$'
  ),
  mime_type text not null check (mime_type in ('image/webp', 'image/jpeg', 'image/png')),
  byte_size integer not null check (byte_size between 1 and 15728640),
  width integer check (width is null or width between 1 and 10000),
  height integer check (height is null or height between 1 and 10000),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  constraint vinted_media_library_folder_fkey
    foreign key (workspace_id, folder_id)
    references public.vinted_media_folders(workspace_id, id)
    on delete set null (folder_id)
);

comment on table public.vinted_media_library is
  'Gespeicherte Vinted-Mediathek-Bilder (eigene Uploads sowie KI-Hintergründe, KI-Tragebilder und KI-Studiolicht) mit 500-MiB-Limit pro Arbeitsbereich.';

create index vinted_media_library_workspace_idx
  on public.vinted_media_library(workspace_id, created_at desc);

create index vinted_media_library_folder_idx
  on public.vinted_media_library(workspace_id, folder_id, created_at desc);

create or replace function public.enforce_vinted_media_library_quota()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit_bytes constant bigint := 524288000; -- 500 MiB
  v_used_bytes bigint;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.workspace_id::text, 611));
  select coalesce(sum(byte_size), 0)
    into v_used_bytes
  from public.vinted_media_library
  where workspace_id = new.workspace_id;

  if v_used_bytes + new.byte_size > v_limit_bytes then
    raise exception using
      errcode = '53100',
      message = 'Das Speicherlimit deiner Vinted-Mediathek (500 MB) ist erreicht. Lösche nicht mehr benötigte Bilder, um Platz freizugeben.';
  end if;

  return new;
end;
$$;

create trigger vinted_media_library_quota_guard
  before insert on public.vinted_media_library
  for each row
  execute function public.enforce_vinted_media_library_quota();

create or replace function public.vinted_media_library_usage(p_workspace_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'usedBytes', coalesce(sum(byte_size), 0),
    'limitBytes', 524288000,
    'totalCount', count(*)::integer,
    'aiCount', count(*) filter (where source <> 'upload')::integer,
    'uploadCount', count(*) filter (where source = 'upload')::integer
  )
  from public.vinted_media_library
  where workspace_id = p_workspace_id;
$$;

revoke all on function public.vinted_media_library_usage(uuid) from public, anon;
grant execute on function public.vinted_media_library_usage(uuid) to authenticated;

alter table public.vinted_media_folders enable row level security;

create policy "Eigene Vinted-Mediathek-Ordner lesen"
  on public.vinted_media_folders
  for select
  to authenticated
  using (public.marketplace_can_manage(workspace_id));

create policy "Eigene Vinted-Mediathek-Ordner anlegen"
  on public.vinted_media_folders
  for insert
  to authenticated
  with check (
    public.marketplace_can_manage(workspace_id)
    and created_by = (select auth.uid())
  );

create policy "Eigene Vinted-Mediathek-Ordner aktualisieren"
  on public.vinted_media_folders
  for update
  to authenticated
  using (public.marketplace_can_manage(workspace_id))
  with check (public.marketplace_can_manage(workspace_id));

create policy "Eigene Vinted-Mediathek-Ordner löschen"
  on public.vinted_media_folders
  for delete
  to authenticated
  using (public.marketplace_can_manage(workspace_id));

revoke all on public.vinted_media_folders from public, anon, authenticated;
grant select, insert, update, delete on public.vinted_media_folders to authenticated;
grant all on public.vinted_media_folders to service_role;

alter table public.vinted_media_library enable row level security;

create policy "Eigene Vinted-Mediathek lesen"
  on public.vinted_media_library
  for select
  to authenticated
  using (public.marketplace_can_manage(workspace_id));

create policy "Eigene Vinted-Mediathek anlegen"
  on public.vinted_media_library
  for insert
  to authenticated
  with check (
    public.marketplace_can_manage(workspace_id)
    and split_part(storage_path, '/', 1)::uuid = workspace_id
    and created_by = (select auth.uid())
  );

create policy "Eigene Vinted-Mediathek aktualisieren"
  on public.vinted_media_library
  for update
  to authenticated
  using (public.marketplace_can_manage(workspace_id))
  with check (public.marketplace_can_manage(workspace_id));

create policy "Eigene Vinted-Mediathek löschen"
  on public.vinted_media_library
  for delete
  to authenticated
  using (public.marketplace_can_manage(workspace_id));

revoke all on public.vinted_media_library from public, anon, authenticated;
grant select, insert, delete on public.vinted_media_library to authenticated;
grant update (folder_id) on public.vinted_media_library to authenticated;
grant all on public.vinted_media_library to service_role;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values (
  'vinted-media-library',
  'vinted-media-library',
  false,
  15728640,
  array['image/webp', 'image/jpeg', 'image/png']
)
on conflict (id) do nothing;

create policy "Eigene Vinted-Mediathekbilder hochladen"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'vinted-media-library'
    and public.marketplace_can_manage(
      case
        when name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|png)$'
          then split_part(name, '/', 1)::uuid
      end
    )
  );

create policy "Eigene Vinted-Mediathekbilder lesen"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'vinted-media-library'
    and public.marketplace_can_manage(
      case
        when name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|png)$'
          then split_part(name, '/', 1)::uuid
      end
    )
  );

create policy "Eigene Vinted-Mediathekbilder löschen"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'vinted-media-library'
    and public.marketplace_can_manage(
      case
        when name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|png)$'
          then split_part(name, '/', 1)::uuid
      end
    )
  );
