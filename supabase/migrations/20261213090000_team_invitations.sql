-- Team je Konto: Personengrenze nach Tarif und echte Einladungen per E-Mail.
-- Betroffen: workspace_members (Rollenprüfung, Inhaberschutz, keine direkte Anlage
-- mehr durch Administratoren), neue Tabelle team_invitations, handle_new_user.
--
-- Die Rollen "fulfillment" und "readonly" hatten in der App keine eigenen Rechte und
-- verhielten sich wie "member". Sie werden deshalb zu "member" zusammengeführt,
-- bevor die neue Rollenprüfung greift.
update public.workspace_members set role = 'member' where role in ('fulfillment', 'readonly');

-- Administratoren konnten bisher beliebige Nutzer direkt hinzufügen und so
-- Einladung und Personengrenze umgehen. Mitglieder entstehen jetzt nur noch
-- über angenommene Einladungen oder die Kontoanlage.
drop policy if exists "Mitglied hinzufuegen" on public.workspace_members;

-- Nur noch Rollen mit tatsächlich unterschiedlichen Rechten.
alter table public.workspace_members add constraint workspace_members_role_check
  check (role in ('owner', 'admin', 'member', 'accountant'));

create function public.account_team_member_limit(p_plan_key text)
returns integer language sql immutable security invoker set search_path = '' as $$
  select case p_plan_key when 'pro' then 3 when 'ultra' then 5 else 1 end;
$$;
comment on function public.account_team_member_limit(text) is
  'Personen je Konto einschließlich Inhaber; Steuerberater zählen nicht mit.';

create function public.workspace_team_member_limit(p_workspace_id uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select coalesce(max(public.account_team_member_limit(booking.plan_key))
    filter (where public.account_beta_has_access(booking)), 1)
  from public.workspace_members as member
  join public.cloud_beta_subscriptions as booking on booking.account_id = member.user_id
  where member.workspace_id = p_workspace_id and member.role = 'owner';
$$;

create table public.team_invitations (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  email text not null check (
    email = lower(btrim(email)) and char_length(email) <= 254
    and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  role text not null check (role in ('admin', 'member', 'accountant')),
  invited_by uuid references auth.users(id) on delete set null,
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  accepted_user_id uuid references auth.users(id) on delete set null,
  revoked_at timestamptz,
  constraint team_invitations_single_outcome check (accepted_at is null or revoked_at is null)
);
comment on table public.team_invitations is
  'Einladungen in das Team eines Kontos; gespeichert wird nur der Hash des Einladungslinks.';
create index team_invitations_open_workspace_idx on public.team_invitations(workspace_id)
  where accepted_at is null and revoked_at is null;
create index team_invitations_open_email_idx on public.team_invitations(email)
  where accepted_at is null and revoked_at is null;
create index team_invitations_invited_by_idx on public.team_invitations(invited_by);
create index team_invitations_accepted_user_idx on public.team_invitations(accepted_user_id);
alter table public.team_invitations enable row level security;
revoke all on public.team_invitations from public, anon, authenticated;
grant select, insert, update, delete on public.team_invitations to service_role;
revoke all on sequence public.team_invitations_id_seq from public, anon, authenticated;
grant usage, select on sequence public.team_invitations_id_seq to service_role;
create policy "Dienst liest Teameinladungen" on public.team_invitations
  for select to service_role using (true);
create policy "Dienst erstellt Teameinladungen" on public.team_invitations
  for insert to service_role with check (true);
create policy "Dienst ändert Teameinladungen" on public.team_invitations
  for update to service_role using (true) with check (true);
create policy "Dienst löscht Teameinladungen" on public.team_invitations
  for delete to service_role using (true);

-- Belegte Plätze: Mitglieder und offene Einladungen, jeweils ohne Steuerberater.
create function public.workspace_team_member_count(p_workspace_id uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select (select count(*) from public.workspace_members
      where workspace_id = p_workspace_id and role <> 'accountant')::integer
    + (select count(*) from public.team_invitations
      where workspace_id = p_workspace_id and role <> 'accountant'
        and accepted_at is null and revoked_at is null and expires_at > now())::integer;
$$;

-- Ein Konto hat genau einen Inhaber. Rollenwechsel zu weiteren Personen beachten die Grenze.
create function public.protect_workspace_member_changes()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.workspace_id <> old.workspace_id or new.user_id <> old.user_id then
      raise exception 'Mitgliedschaften können nicht verschoben werden' using errcode = '42501';
    end if;
    if new.role is distinct from old.role then
      if old.role = 'owner' or new.role = 'owner' then
        raise exception 'Die Inhaberrolle kann nicht geändert werden' using errcode = '42501';
      end if;
      if old.role = 'accountant' then
        perform 1 from public.workspaces where id = new.workspace_id for update;
        if public.workspace_team_member_count(new.workspace_id)
          >= public.workspace_team_member_limit(new.workspace_id) then
          raise exception 'team_limit_reached' using errcode = 'P0001';
        end if;
      end if;
    end if;
    return new;
  end if;
  -- Kaskaden beim Löschen des Nutzers oder des Kontos bleiben erlaubt.
  if old.role = 'owner'
    and exists(select 1 from auth.users where id = old.user_id)
    and exists(select 1 from public.workspaces where id = old.workspace_id) then
    raise exception 'Der Inhaber kann nicht entfernt werden' using errcode = '42501';
  end if;
  return old;
end;
$$;
revoke all on function public.protect_workspace_member_changes() from public, anon, authenticated, service_role;
create trigger protect_workspace_member_changes before update or delete on public.workspace_members
  for each row execute function public.protect_workspace_member_changes();

create function public.team_inviter_name(p_user_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(btrim(full_name), ''), email) from public.profiles where id = p_user_id;
$$;

-- Ein Nutzer gehört schon zu einem Konto, sobald er Mitglied ist oder Flipbase betreibt.
create function public.team_email_has_account(p_email text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from auth.users as auth_user
    where lower(auth_user.email) = lower(btrim(p_email))
      and (exists(select 1 from public.workspace_members where user_id = auth_user.id)
        or exists(select 1 from public.platform_operators where user_id = auth_user.id)));
$$;

create function public.create_team_invitation(
  p_actor uuid, p_workspace_id uuid, p_email text, p_role text,
  p_token_hash text, p_expires_at timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_invitation public.team_invitations;
  v_limit integer;
begin
  -- Gleichzeitige Einladungen desselben Kontos werden nacheinander gezählt.
  perform 1 from public.workspaces where id = p_workspace_id and archived_at is null for update;
  if not found or not public.user_can_access_workspace(p_workspace_id, p_actor)
    or not exists(select 1 from public.workspace_members where workspace_id = p_workspace_id
      and user_id = p_actor and role in ('owner', 'admin')) then
    raise exception 'team_forbidden' using errcode = '42501';
  end if;
  if p_role is null or p_role not in ('admin', 'member', 'accountant') then
    raise exception 'team_invalid_role' using errcode = '22023';
  end if;
  if char_length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'team_invalid_email' using errcode = '22023';
  end if;
  if p_expires_at is null or p_expires_at <= now() or p_expires_at > now() + interval '30 days' then
    raise exception 'team_invalid_expiry' using errcode = '22023';
  end if;
  if public.team_email_has_account(v_email) then
    raise exception 'team_existing_account' using errcode = '23505';
  end if;
  -- Eine neue Einladung ersetzt die offene ältere für dieselbe Adresse.
  update public.team_invitations set revoked_at = now()
    where workspace_id = p_workspace_id and email = v_email and accepted_at is null and revoked_at is null;
  v_limit := public.workspace_team_member_limit(p_workspace_id);
  if p_role <> 'accountant' and public.workspace_team_member_count(p_workspace_id) >= v_limit then
    raise exception 'team_limit_reached' using errcode = 'P0001', detail = v_limit::text;
  end if;
  insert into public.team_invitations(workspace_id, email, role, invited_by, token_hash, expires_at)
    values (p_workspace_id, v_email, p_role, p_actor, p_token_hash, p_expires_at)
    returning * into v_invitation;
  return jsonb_build_object('id', v_invitation.id, 'email', v_invitation.email,
    'role', v_invitation.role, 'expires_at', v_invitation.expires_at,
    'inviter_name', public.team_inviter_name(p_actor));
end;
$$;

-- Nicht zugestellte Einladungen belegen keinen Platz.
create function public.discard_team_invitation(p_invitation_id bigint)
returns void language sql security definer set search_path = '' as $$
  delete from public.team_invitations where id = p_invitation_id and accepted_at is null;
$$;

create function public.inspect_team_invitation(p_token_hash text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_invitation public.team_invitations;
begin
  select * into v_invitation from public.team_invitations
    where token_hash = p_token_hash and accepted_at is null and revoked_at is null and expires_at > now();
  if v_invitation.id is null
    or not exists(select 1 from public.workspaces where id = v_invitation.workspace_id and archived_at is null)
    or public.team_email_has_account(v_invitation.email) then
    raise exception 'team_invitation_invalid' using errcode = '22023';
  end if;
  return jsonb_build_object('email', v_invitation.email, 'role', v_invitation.role,
    'expires_at', v_invitation.expires_at, 'inviter_name', public.team_inviter_name(v_invitation.invited_by),
    'existing_user_id', (select id from auth.users where lower(email) = v_invitation.email));
end;
$$;

-- Verknüpft das bestätigte Auth-Konto mit dem Team; die Grenze wird erneut geprüft.
create function public.accept_team_invitation(p_token_hash text, p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_invitation public.team_invitations; v_workspace_id uuid;
begin
  select workspace_id into v_workspace_id from public.team_invitations where token_hash = p_token_hash;
  perform 1 from public.workspaces where id = v_workspace_id and archived_at is null for update;
  select * into v_invitation from public.team_invitations
    where token_hash = p_token_hash and accepted_at is null and revoked_at is null and expires_at > now()
    for update;
  if v_invitation.id is null or v_workspace_id is null
    or not exists(select 1 from auth.users where id = p_user_id and lower(email) = v_invitation.email
      and email_confirmed_at is not null and nullif(encrypted_password, '') is not null)
    or exists(select 1 from public.workspace_members where user_id = p_user_id)
    or exists(select 1 from public.platform_operators where user_id = p_user_id) then
    raise exception 'team_invitation_invalid' using errcode = '22023';
  end if;
  if v_invitation.role <> 'accountant' and (select count(*) from public.workspace_members
      where workspace_id = v_workspace_id and role <> 'accountant')
    >= public.workspace_team_member_limit(v_workspace_id) then
    raise exception 'team_limit_reached' using errcode = 'P0001';
  end if;
  insert into public.workspace_members(workspace_id, user_id, role)
    values (v_workspace_id, p_user_id, v_invitation.role);
  update public.team_invitations set accepted_at = now(), accepted_user_id = p_user_id
    where id = v_invitation.id;
  return jsonb_build_object('workspace_id', v_workspace_id);
end;
$$;

create function public.get_team_overview(p_workspace_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.can_access_workspace(p_workspace_id) then
    raise exception 'team_forbidden' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'limit', public.workspace_team_member_limit(p_workspace_id),
    'used', public.workspace_team_member_count(p_workspace_id),
    'invitations', case when public.can_administer_workspace(p_workspace_id) then coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'email', email, 'role', role,
          'created_at', created_at, 'expires_at', expires_at) order by created_at desc)
      from public.team_invitations
      where workspace_id = p_workspace_id and accepted_at is null and revoked_at is null
        and expires_at > now()), '[]'::jsonb) else '[]'::jsonb end);
end;
$$;

create function public.revoke_team_invitation(p_invitation_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare v_workspace_id uuid;
begin
  select workspace_id into v_workspace_id from public.team_invitations
    where id = p_invitation_id and accepted_at is null and revoked_at is null;
  if v_workspace_id is null or not public.can_administer_workspace(v_workspace_id) then
    raise exception 'team_invitation_unavailable' using errcode = '42501';
  end if;
  update public.team_invitations set revoked_at = now() where id = p_invitation_id;
end;
$$;

revoke all on function public.account_team_member_limit(text),
  public.workspace_team_member_limit(uuid), public.workspace_team_member_count(uuid),
  public.team_inviter_name(uuid), public.team_email_has_account(text),
  public.create_team_invitation(uuid, uuid, text, text, text, timestamptz),
  public.discard_team_invitation(bigint), public.inspect_team_invitation(text),
  public.accept_team_invitation(text, uuid), public.get_team_overview(uuid),
  public.revoke_team_invitation(bigint) from public, anon, authenticated;
grant execute on function public.account_team_member_limit(text),
  public.workspace_team_member_limit(uuid), public.workspace_team_member_count(uuid),
  public.create_team_invitation(uuid, uuid, text, text, text, timestamptz),
  public.discard_team_invitation(bigint), public.inspect_team_invitation(text),
  public.accept_team_invitation(text, uuid) to service_role;
grant execute on function public.get_team_overview(uuid), public.revoke_team_invitation(bigint)
  to authenticated;

-- Neue Nutzer aus einer Team-Einladung erhalten kein eigenes Konto.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  new_ws_id uuid;
  v_beta_application_id uuid;
  v_granted_days integer;
  v_application_id_text text := new.raw_user_meta_data->>'beta_application_id';
begin
  if v_application_id_text is not null then
    if v_application_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
      raise exception 'Ungültige Beta-Bewerbung' using errcode='42501'; end if;
    perform 1 from public.beta_applications as application where application.id=v_application_id_text::uuid
      and application.status='accepted' and application.revoked_at is null
      and application.auth_user_id is null and lower(application.email)=lower(new.email)
      and (application.registration_link_kind='legacy' or exists(select 1 from public.beta_lifecycle_operations
        where application_id=application.id and action='invite' and status='processing' and lease_expires_at>now())) for update;
    if not found then raise exception 'Beta-Freigabe ist nicht mehr gültig' using errcode='42501'; end if;
  end if;
  -- Eingeladene Teammitglieder treten einem bestehenden Konto bei und erhalten kein eigenes.
  if new.raw_user_meta_data->>'team_invitation' = 'true' then
    if v_application_id_text is not null or not exists(select 1 from public.team_invitations
      where email=lower(new.email) and accepted_at is null and revoked_at is null and expires_at>now()) then
      raise exception 'Team-Einladung ist ungültig oder abgelaufen' using errcode='42501'; end if;
    insert into public.profiles (id, email, full_name)
    values (new.id, new.email, coalesce(nullif(btrim(new.raw_user_meta_data->>'full_name'), ''), split_part(new.email, '@', 1)));
    return new;
  end if;
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', 'Reseller'));

  insert into public.workspaces (name, min_roi_percent, min_profit_amount)
  values ('Mein Workspace', 30.0, 15.0)
  returning id into new_ws_id;

  insert into public.workspace_members (workspace_id, user_id, role)
  values (new_ws_id, new.id, 'owner');

  insert into public.workspace_company_profiles(workspace_id)
  values (new_ws_id);

  insert into public.sources (workspace_id, name, is_default)
  values
    (new_ws_id, 'Kleinanzeigen', true),
    (new_ws_id, 'eBay', false),
    (new_ws_id, 'Vinted', false),
    (new_ws_id, 'Flohmarkt', false),
    (new_ws_id, 'meinePacks', false),
    (new_ws_id, 'B-Stock / Retouren', false),
    (new_ws_id, 'Grosshaendler / Palette', false);

  if v_application_id_text is not null
     and v_application_id_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    v_beta_application_id := v_application_id_text::uuid;

    update public.beta_applications
    set auth_user_id = new.id
    where id = v_beta_application_id
      and status = 'accepted'
      and lower(email) = lower(new.email)
      and (auth_user_id is null or auth_user_id = new.id)
    returning id, granted_days
    into v_beta_application_id, v_granted_days;

    if found then
      insert into public.workspace_licenses (
        workspace_id,
        beta_application_id,
        access_source,
        status,
        granted_days
      ) values (
        new_ws_id,
        v_beta_application_id,
        'beta',
        'pending',
        v_granted_days
      )
      on conflict (workspace_id) do nothing;
    end if;
  end if;

  return new;
end;
$function$;
