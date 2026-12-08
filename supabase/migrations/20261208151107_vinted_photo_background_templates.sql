-- Speichert benannte Vinted-Hintergrundvorlagen im Arbeitsbereich.
-- Migration unit 1: schema_changes
-- Transaction mode: transactional
-- Boundary reason: default

create table public.vinted_photo_background_templates (
  id           bigint                   generated always as identity not null,
  workspace_id uuid                     not null,
  name         text                     not null,
  style        text                     not null,
  pattern      text                     default 'none'::text not null,
  description  text                     default ''::text not null,
  created_at   timestamp with time zone default now() not null
);

comment on table public.vinted_photo_background_templates is 'Wiederverwendbare Einstellungen für KI-Hintergründe im Vinted-Fotostudio.';

alter table public.vinted_photo_background_templates
  enable row level security;

alter table public.vinted_photo_background_templates
  add constraint vinted_background_templates_custom_content check (style <> 'custom'::text or pattern <> 'none'::text or btrim(description) <> ''::text);

alter table public.vinted_photo_background_templates
  add constraint vinted_photo_background_templates_description_check check (char_length(description) <= 240);

alter table public.vinted_photo_background_templates
  add constraint vinted_photo_background_templates_name_check check (name = btrim(name) and char_length(name) >= 1 and char_length(name) <= 80);

alter table public.vinted_photo_background_templates
  add constraint vinted_photo_background_templates_pattern_check check (pattern ~ '^[a-z][a-z0-9-]{0,47}$'::text);

alter table public.vinted_photo_background_templates
  add constraint vinted_photo_background_templates_pkey primary key (id);

alter table public.vinted_photo_background_templates
  add constraint vinted_photo_background_templates_style_check
    check (style = any (array['natural'::text, 'beige'::text, 'stone'::text, 'marble'::text, 'bedding'::text, 'carpet'::text, 'custom'::text]));

alter table public.vinted_photo_background_templates
  add constraint vinted_photo_background_templates_workspace_id_fkey foreign key (workspace_id) references public.workspaces(id) on delete cascade;

revoke all on public.vinted_photo_background_templates from public, anon, authenticated;

grant insert (description, name, pattern, style, workspace_id) on public.vinted_photo_background_templates to authenticated;

grant select on public.vinted_photo_background_templates to authenticated;

grant all on public.vinted_photo_background_templates to service_role;

create unique index vinted_background_templates_workspace_name_idx on public.vinted_photo_background_templates (workspace_id, lower(name));

create trigger vinted_background_templates_archived_workspace_guard
  before insert on public.vinted_photo_background_templates
  for each row
  execute function public.protect_archived_workspace_data();

create policy "Hintergrundvorlagen im Arbeitsbereich anlegen" on public.vinted_photo_background_templates
  for insert
  to authenticated
  with check (public.marketplace_can_manage(workspace_id));

create policy "Hintergrundvorlagen im Arbeitsbereich lesen" on public.vinted_photo_background_templates
  for select
  to authenticated
  using (public.marketplace_can_manage(workspace_id));

grant usage on sequence public.vinted_photo_background_templates_id_seq to authenticated;
grant usage, select on sequence public.vinted_photo_background_templates_id_seq to service_role;
