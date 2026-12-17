-- Die vorhandene Betreiberliste bleibt ausschließlich Volladministratoren vorbehalten.
create table public.platform_owners (
  id bigint generated always as identity primary key,
  user_id uuid not null unique references public.platform_operators(user_id) on delete restrict,
  singleton boolean not null default true unique check (singleton)
);
comment on table public.platform_owners is 'Geschütztes Hauptkonto. Zuordnung nur bei eindeutigem Bestand oder durch gesonderte Betriebsfreigabe.';

-- Bei mehreren Betreibern niemals die Reihenfolge oder die E-Mail als Eigentumsnachweis verwenden.
insert into public.platform_owners(user_id)
select user_id from public.platform_operators where (select count(*) from public.platform_operators)=1;

create table public.platform_roles (
  id bigint generated always as identity primary key,
  code text unique check (code in ('admin','support','moderation')),
  name text not null check (char_length(name) between 2 and 40 and name !~ '[[:cntrl:]]'),
  permissions text[] not null check (
    cardinality(permissions) between 1 and 4 and
    permissions <@ array['moderate','private_reports','tickets','feedback']::text[]
  )
);
comment on table public.platform_roles is 'Systemrollen und auf explizite Community-Aufgaben begrenzte eigene Teamrollen.';
create unique index platform_roles_name on public.platform_roles(lower(name));
insert into public.platform_roles(code,name,permissions) values
 ('admin','Admin',array['moderate','private_reports','tickets','feedback']),
 ('support','Support',array['moderate','private_reports','tickets','feedback']),
 ('moderation','Moderation',array['moderate']);

create table public.platform_memberships (
  id bigint generated always as identity primary key,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  role_id bigint not null references public.platform_roles(id) on delete restrict,
  invited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  expires_at timestamptz not null default now()+interval '7 days'
);
comment on table public.platform_memberships is 'Kontogebundene Einladungen und aktive Fachrollen. Angenommene Admins stehen nur in platform_operators.';
create index platform_memberships_role_idx on public.platform_memberships(role_id);
create index platform_memberships_inviter_idx on public.platform_memberships(invited_by);
create index platform_memberships_expiry_idx on public.platform_memberships(expires_at) where accepted_at is null;

create table public.platform_team_events (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users(id) on delete set null,
  subject_id uuid references auth.users(id) on delete set null,
  action text not null,
  before_role text,
  after_role text,
  created_at timestamptz not null default now()
);
comment on table public.platform_team_events is 'Änderungen an Teamzugängen und Rollen. Keine Nachrichten oder kopierten E-Mail-Adressen.';
create index platform_team_events_actor_idx on public.platform_team_events(actor_id);
create index platform_team_events_subject_idx on public.platform_team_events(subject_id);
create index platform_team_events_time_idx on public.platform_team_events(created_at);

alter table public.platform_owners enable row level security;
revoke all on public.platform_owners from public, anon, authenticated;
revoke all on sequence public.platform_owners_id_seq from public, anon, authenticated;
create policy "Block select for anon" on public.platform_owners for select to anon using (false);
create policy "Block select for authenticated" on public.platform_owners for select to authenticated using (false);
create policy "Block insert for anon" on public.platform_owners for insert to anon with check (false);
create policy "Block insert for authenticated" on public.platform_owners for insert to authenticated with check (false);
create policy "Block update for anon" on public.platform_owners for update to anon using (false) with check (false);
create policy "Block update for authenticated" on public.platform_owners for update to authenticated using (false) with check (false);
create policy "Block delete for anon" on public.platform_owners for delete to anon using (false);
create policy "Block delete for authenticated" on public.platform_owners for delete to authenticated using (false);

alter table public.platform_roles enable row level security;
revoke all on public.platform_roles from public, anon, authenticated;
revoke all on sequence public.platform_roles_id_seq from public, anon, authenticated;
create policy "Block select for anon" on public.platform_roles for select to anon using (false);
create policy "Block select for authenticated" on public.platform_roles for select to authenticated using (false);
create policy "Block insert for anon" on public.platform_roles for insert to anon with check (false);
create policy "Block insert for authenticated" on public.platform_roles for insert to authenticated with check (false);
create policy "Block update for anon" on public.platform_roles for update to anon using (false) with check (false);
create policy "Block update for authenticated" on public.platform_roles for update to authenticated using (false) with check (false);
create policy "Block delete for anon" on public.platform_roles for delete to anon using (false);
create policy "Block delete for authenticated" on public.platform_roles for delete to authenticated using (false);

alter table public.platform_memberships enable row level security;
revoke all on public.platform_memberships from public, anon, authenticated;
revoke all on sequence public.platform_memberships_id_seq from public, anon, authenticated;
create policy "Block select for anon" on public.platform_memberships for select to anon using (false);
create policy "Block select for authenticated" on public.platform_memberships for select to authenticated using (false);
create policy "Block insert for anon" on public.platform_memberships for insert to anon with check (false);
create policy "Block insert for authenticated" on public.platform_memberships for insert to authenticated with check (false);
create policy "Block update for anon" on public.platform_memberships for update to anon using (false) with check (false);
create policy "Block update for authenticated" on public.platform_memberships for update to authenticated using (false) with check (false);
create policy "Block delete for anon" on public.platform_memberships for delete to anon using (false);
create policy "Block delete for authenticated" on public.platform_memberships for delete to authenticated using (false);

alter table public.platform_team_events enable row level security;
revoke all on public.platform_team_events from public, anon, authenticated;
revoke all on sequence public.platform_team_events_id_seq from public, anon, authenticated;
create policy "Block select for anon" on public.platform_team_events for select to anon using (false);
create policy "Block select for authenticated" on public.platform_team_events for select to authenticated using (false);
create policy "Block insert for anon" on public.platform_team_events for insert to anon with check (false);
create policy "Block insert for authenticated" on public.platform_team_events for insert to authenticated with check (false);
create policy "Block update for anon" on public.platform_team_events for update to anon using (false) with check (false);
create policy "Block update for authenticated" on public.platform_team_events for update to authenticated using (false) with check (false);
create policy "Block delete for anon" on public.platform_team_events for delete to anon using (false);
create policy "Block delete for authenticated" on public.platform_team_events for delete to authenticated using (false);

-- Die Auth-Verwaltung kann Konten auch per Sperre oder Soft-Delete deaktivieren.
create function public.protect_platform_owner()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists(select from public.platform_owners where user_id=old.id)
    and (new.deleted_at is not null or new.banned_until>now()) then
    raise exception 'Das Hauptkonto ist geschützt.';
  end if;
  return new;
end;
$$;
revoke all on function public.protect_platform_owner() from public,anon,authenticated;
create trigger protect_platform_owner before update of banned_until,deleted_at on auth.users
  for each row execute function public.protect_platform_owner();

create function public.platform_permissions(p_user uuid)
returns text[] language sql stable security invoker set search_path = '' as $$
  select case when exists(select from public.platform_operators where user_id=p_user)
    then array['admin','moderate','private_reports','tickets','feedback']::text[]
    else coalesce((select r.permissions from public.platform_memberships m
      join public.platform_roles r on r.id=m.role_id
      where m.user_id=p_user and m.accepted_at is not null and r.code is distinct from 'admin'),'{}'::text[]) end;
$$;

create function public.platform_chat_badge(p_user uuid)
returns text language sql stable security invoker set search_path = '' as $$
  select case when 'admin'=any(rights) then 'admin'
    when 'tickets'=any(rights) then 'support'
    when 'moderate'=any(rights) then 'moderation' end
  from public.platform_permissions(p_user) as rights;
$$;
revoke all on function public.platform_permissions(uuid),public.platform_chat_badge(uuid) from public,anon,authenticated;
