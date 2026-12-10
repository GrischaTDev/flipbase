-- Benannte Vinted-Hintergrundvorlagen mit Stil, Muster und Beschreibung je Arbeitsbereich.
create table public.vinted_photo_background_templates (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 80),
  style text not null check (style in ('natural', 'beige', 'stone', 'concrete', 'marble', 'bedding', 'carpet', 'custom')),
  pattern text not null default 'none' check (pattern ~ '^[a-z][a-z0-9-]{0,47}$'),
  description text not null default '' check (char_length(description) <= 240),
  created_at timestamptz not null default now(),
  constraint vinted_background_templates_custom_content check (
    style <> 'custom' or pattern <> 'none' or btrim(description) <> ''
  )
);

comment on table public.vinted_photo_background_templates is
  'Wiederverwendbare Einstellungen für KI-Hintergründe im Vinted-Fotostudio.';

create unique index vinted_background_templates_workspace_name_idx
  on public.vinted_photo_background_templates (workspace_id, lower(name));

alter table public.vinted_photo_background_templates enable row level security;

create policy "Hintergrundvorlagen im Arbeitsbereich lesen"
  on public.vinted_photo_background_templates
  for select
  to authenticated
  using (public.marketplace_can_manage(workspace_id));

create policy "Hintergrundvorlagen im Arbeitsbereich anlegen"
  on public.vinted_photo_background_templates
  for insert
  to authenticated
  with check (public.marketplace_can_manage(workspace_id));

revoke all on public.vinted_photo_background_templates from public, anon, authenticated;
grant select on public.vinted_photo_background_templates to authenticated;
grant insert (workspace_id, name, style, pattern, description)
  on public.vinted_photo_background_templates to authenticated;
grant usage on sequence public.vinted_photo_background_templates_id_seq to authenticated;
grant all on public.vinted_photo_background_templates to service_role;
grant usage, select on sequence public.vinted_photo_background_templates_id_seq to service_role;

create trigger vinted_background_templates_archived_workspace_guard
  before insert on public.vinted_photo_background_templates
  for each row execute function public.protect_archived_workspace_data();
