-- Ordner-Gruppierungen für die Vinted-Mediathek (eigene Ordner sowie automatische KI-Inseratsordner).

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

alter table public.vinted_media_folders enable row level security;

create policy "Eigene Vinted-Mediathek-Ordner lesen"
  on public.vinted_media_folders
  for select
  to authenticated
  using (public.team_can_sell(workspace_id));

create policy "Eigene Vinted-Mediathek-Ordner anlegen"
  on public.vinted_media_folders
  for insert
  to authenticated
  with check (
    public.team_can_sell(workspace_id)
    and created_by = (select auth.uid())
  );

create policy "Eigene Vinted-Mediathek-Ordner aktualisieren"
  on public.vinted_media_folders
  for update
  to authenticated
  using (public.team_can_sell(workspace_id))
  with check (public.team_can_sell(workspace_id));

create policy "Eigene Vinted-Mediathek-Ordner löschen"
  on public.vinted_media_folders
  for delete
  to authenticated
  using (public.team_can_sell(workspace_id));

revoke all on public.vinted_media_folders from public, anon, authenticated;
grant select, insert, update, delete on public.vinted_media_folders to authenticated;
grant all on public.vinted_media_folders to service_role;

alter table public.vinted_media_library
  add column folder_id uuid,
  add constraint vinted_media_library_folder_fkey
    foreign key (workspace_id, folder_id)
    references public.vinted_media_folders(workspace_id, id)
    on delete set null (folder_id);

create index vinted_media_library_folder_idx
  on public.vinted_media_library(workspace_id, folder_id, created_at desc);

create policy "Eigene Vinted-Mediathek aktualisieren"
  on public.vinted_media_library
  for update
  to authenticated
  using (public.team_can_sell(workspace_id))
  with check (public.team_can_sell(workspace_id));

grant update (folder_id) on public.vinted_media_library to authenticated;
