-- Team je Konto: Personengrenze nach Tarif und echte Einladungen per E-Mail.
-- Ein Nutzer hat genau ein Konto. Eingeladene Personen erhalten kein eigenes
-- Konto, sondern treten dem Konto der einladenden Person bei. Steuerberater
-- zählen nicht zur Personengrenze.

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
returns integer language plpgsql stable security definer set search_path = '' as $$
begin
  -- null bedeutet unbegrenzt. Entscheidend ist der Kontoinhaber, auch beim Kontowechsel.
  if exists (
    select from public.workspace_members m join public.platform_owners o on o.user_id=m.user_id
    where m.workspace_id=p_workspace_id and m.role='owner'
  ) then return null; end if;

  return (
    select coalesce(max(least(
      public.account_team_member_limit(booking.plan_key),
      case when booking.scheduled_plan_key is not null then public.account_team_member_limit(booking.scheduled_plan_key) end,
      (select min(public.account_team_member_limit(c.details->>'targetPlanKey'))
        from public.account_subscription_changes c where c.booking_id=booking.id
          and c.status in ('processing','pending_payment','scheduled') and c.details ? 'targetPlanKey')
    ))
      filter (where public.account_beta_has_access(booking)), 1)
    from public.workspace_members as member
    join public.cloud_beta_subscriptions as booking on booking.account_id = member.user_id
    where member.workspace_id = p_workspace_id and member.role = 'owner'
  );
end;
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

-- Dieselben Personen und offenen Plätze für die Tarifauswahl und deren Bestätigung.
-- Nur der Abrechnungsdienst darf diese Übersicht für einen geprüften Inhaber lesen.
create or replace function public.account_subscription_team(p_actor uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with owned as (
    select w.id from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
    where m.user_id=p_actor and m.role='owner' and w.archived_at is null
      and public.workspace_team_member_limit(w.id) is not null
  ), team as (
    select 'member:'||m.id as id,coalesce(nullif(btrim(p.full_name),''),p.email,'') as name,
      coalesce(p.email,'') as email,m.role,false as invitation
    from owned o join public.workspace_members m on m.workspace_id=o.id
      join public.profiles p on p.id=m.user_id
    union all
    select 'invitation:'||i.id,coalesce(i.email,p.full_name,'Flipbase-Nutzer'),coalesce(i.email,''),i.role,true
    from owned o join public.team_invitations i on i.workspace_id=o.id left join public.profiles p on p.id=i.invited_user_id
    where i.accepted_at is null and i.revoked_at is null and i.expires_at>now()
  )
  select jsonb_build_object('members',coalesce(jsonb_agg(team order by (role='owner') desc,invitation,name,id),'[]'))
  from team where (select count(*) from owned)=1;
$$;

-- Einladungen, Rollenwechsel und Tarifbuchungen sperren dieselbe Kontozeile.
-- Eine alte Vorschau darf nach einem Teamwechsel keine andere Person entfernen.
create function public.validate_subscription_team(
  p_actor uuid, p_plan_key text, p_removals jsonb, p_downgrade boolean)
returns void language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_limit integer := public.account_team_member_limit(p_plan_key);
  v_required integer;
  v_selected integer;
  v_matched integer;
begin
  perform w.id from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
    where m.user_id=p_actor and m.role='owner' and w.archived_at is null
    order by w.id for update of w;
  if not found or not public.account_subscription_checkout_eligible(p_actor,'standard') then
    raise exception 'Kein buchbarer Zugang' using errcode='42501';
  end if;
  if jsonb_typeof(p_removals) is distinct from 'array' then
    raise exception 'team_selection_invalid' using errcode='P0001';
  end if;
  v_selected := jsonb_array_length(p_removals);
  select coalesce(max(public.workspace_team_member_count(w.id)-v_limit),0) into v_required
    from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
    where m.user_id=p_actor and m.role='owner' and w.archived_at is null
      and public.workspace_team_member_limit(w.id) is not null;
  if v_selected=0 then
    if v_required>0 then
      raise exception 'team_limit_reached' using errcode='P0001',detail=v_limit::text;
    end if;
    return;
  end if;
  if p_downgrade is not true or v_required<>v_selected then
    raise exception 'team_selection_invalid' using errcode='P0001';
  end if;
  -- IDs werden nur einmal gezählt. Sie kennzeichnen die konkrete Mitgliedschaft,
  -- nicht den Nutzer. Eine erneute Einladung erzeugt deshalb keine alte Auswahl.
  select count(*) into v_matched
    from jsonb_array_elements(public.account_subscription_team(p_actor)->'members') as person
    where person->>'role' in ('member','admin') and p_removals ? (person->>'id');
  if v_matched<>v_selected then
    raise exception 'team_selection_invalid' using errcode='P0001';
  end if;
end;
$$;

-- Eine bestätigte Zahlung aktiviert den neuen Tarif. Nur der zu genau dieser
-- Folgeperiode passende Wechsel darf die ausdrücklich gewählten Zugänge beenden.
create function public.apply_subscription_team_selection()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid;
  v_removals jsonb := new.details->'teamRemovalIds';
begin
  if not exists(
    select 1 from public.account_subscription_credit_grants g
    join public.cloud_beta_subscriptions b on b.id=g.booking_id
    where b.subscription_id=new.details->>'subscriptionId'
      and g.period_start=(new.details->>'periodEnd')::timestamptz
      and g.stripe_invoice_id=new.invoice_id and g.booking_id=new.booking_id and g.kind='renewal'
      and g.plan_key=new.details->>'targetPlanKey'
      and (public.account_subscription_plan(g.plan_key)->>'rank')::integer
        < (public.account_subscription_plan(new.details->>'sourcePlanKey')->>'rank')::integer
  ) then return new; end if;
  -- Ein mehrdeutiger Altbestand darf nie zur Entfernung im falschen Team führen.
  select w.id into v_workspace from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
    where m.user_id=new.account_id and m.role='owner' and w.archived_at is null
      and not exists(select 1 from public.workspace_members other
        join public.workspaces account on account.id=other.workspace_id
        where other.user_id=new.account_id and other.role='owner'
          and account.archived_at is null and account.id<>w.id)
    for update of w;
  if not found or public.workspace_team_member_limit(v_workspace) is null then return new; end if;

  -- Nur den Kontozugang entfernen. Auth-Konto, persönliche Daten, Belege und
  -- Plattformrollen bleiben erhalten. Ausgeschiedene Personen werden nicht ersetzt.
  delete from public.workspace_members m
    where m.workspace_id=v_workspace and m.role in ('member','admin')
      and v_removals ? ('member:'||m.id);
  update public.team_invitations i set revoked_at=now()
    where i.workspace_id=v_workspace and i.role in ('member','admin')
      and i.accepted_at is null and i.revoked_at is null and i.expires_at>now()
      and v_removals ? ('invitation:'||i.id);
  return new;
end;
$$;
revoke all on function public.apply_subscription_team_selection() from public,anon,authenticated,service_role;
create trigger apply_subscription_team_selection after update of status on public.account_subscription_changes
  for each row when (new.status='applied' and old.status in ('scheduled','processing')
    and jsonb_typeof(new.details->'teamRemovalIds')='array')
  execute function public.apply_subscription_team_selection();

-- Bei einem vorgemerkten Wechsel bleiben die ausgewählten Einladungen bis zur
-- Zahlung gespeichert, können aber nicht als neue Mitgliedschaft aktiviert werden.
create function public.check_team_invitation_capacity(p_invitation public.team_invitations)
returns void language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit integer;
  v_removals jsonb;
  v_retained integer;
begin
  if p_invitation.role='accountant' then return; end if;
  v_limit := public.workspace_team_member_limit(p_invitation.workspace_id);
  if v_limit is null then return; end if;
  select c.details->'teamRemovalIds' into v_removals from public.account_subscription_changes c
    join public.workspace_members m on m.user_id=c.account_id and m.role='owner'
    where m.workspace_id=p_invitation.workspace_id and c.status in ('processing','pending_payment','scheduled');
  v_removals := coalesce(v_removals,'[]'::jsonb);
  select count(*) into v_retained from public.workspace_members m
    where m.workspace_id=p_invitation.workspace_id and m.role<>'accountant'
      and not (v_removals ? ('member:'||m.id));
  if v_removals ? ('invitation:'||p_invitation.id) or v_retained>=v_limit then
    raise exception 'team_limit_reached' using errcode='P0001',detail=v_limit::text;
  end if;
end;
$$;

revoke all on function public.check_team_invitation_capacity(public.team_invitations)
  from public,anon,authenticated,service_role;
revoke all on function public.account_subscription_team(uuid),public.validate_subscription_team(uuid,text,jsonb,boolean)
  from public,anon,authenticated;
grant execute on function public.account_subscription_team(uuid),public.validate_subscription_team(uuid,text,jsonb,boolean)
  to service_role;

-- Ein Konto hat genau einen Inhaber. Rollenwechsel zu weiteren Personen beachten die Grenze.
-- Mitgliedschaftskennungen sind zugleich Schlüssel der persönlichen Glocke und der Abrechnung.
create function public.protect_workspace_member_changes()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id or new.created_at is distinct from old.created_at
      or new.workspace_id <> old.workspace_id or new.user_id <> old.user_id then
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
    or not public.workspace_access_is_valid(v_invitation.workspace_id)
    or public.team_email_has_account(v_invitation.email) then
    raise exception 'team_invitation_invalid' using errcode = '22023';
  end if;
  perform public.check_team_invitation_capacity(v_invitation);
  return jsonb_build_object('atomic_acceptance',true,'workspace_id',v_invitation.workspace_id,
    'email', v_invitation.email, 'role', v_invitation.role,
    'expires_at', v_invitation.expires_at, 'inviter_name', public.team_inviter_name(v_invitation.invited_by),
    'existing_user_id', (select id from auth.users where lower(email) = v_invitation.email));
end;
$$;

-- Verknüpft das bestätigte Auth-Konto mit dem Team; die Grenze wird erneut geprüft.
create or replace function public.accept_team_invitation(p_token_hash text, p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_invitation public.team_invitations; v_workspace_id uuid;
begin
  -- Auch zwei Links aus unterschiedlichen Teams dürfen nur eine Mitgliedschaft ergeben.
  perform 1 from auth.users where id=p_user_id for update;
  select workspace_id into v_workspace_id from public.team_invitations where token_hash = p_token_hash;
  perform 1 from public.workspaces where id = v_workspace_id and archived_at is null for update;
  if not found or not public.workspace_access_is_valid(v_workspace_id) then
    raise exception 'team_invitation_invalid' using errcode = '22023';
  end if;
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
  if not exists(select from public.workspace_members m where m.workspace_id=v_workspace_id
      and m.user_id=v_invitation.invited_by and (m.role='owner' or (m.role='admin' and v_invitation.role<>'admin')) for share)
  then raise exception 'team_invitation_invalid' using errcode='22023'; end if;
  perform public.check_team_invitation_capacity(v_invitation);
  insert into public.workspace_members(workspace_id, user_id, role, team_role_id)
    values (v_workspace_id, p_user_id, v_invitation.role, v_invitation.team_role_id);
  update public.team_invitations set accepted_at = now(), accepted_user_id = p_user_id
    where id = v_invitation.id;
  return jsonb_build_object('workspace_id', v_workspace_id);
end;
$$;

-- Der Auth-Dienst schreibt den Nachweis nur in die serverseitigen App-Metadaten.
-- Die abschließende Prüfung läuft nach Anlage des Profils und der Anmeldedaten,
-- aber noch in derselben Transaktion. Bei Ablehnung bleibt auch das Passwort unverändert.
create function public.finish_team_registration()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_hash text;
begin
  select raw_app_meta_data->>'team_invitation_hash' into v_hash from auth.users where id=new.id;
  if v_hash is null then return new; end if;
  perform public.accept_team_invitation(v_hash,new.id);
  update auth.users set raw_app_meta_data=raw_app_meta_data-'team_invitation_hash' where id=new.id;
  return new;
end;
$$;
revoke all on function public.finish_team_registration() from public,anon,authenticated,service_role;
create constraint trigger finish_team_registration
  after insert or update of raw_app_meta_data on auth.users
  deferrable initially deferred for each row
  when (new.raw_app_meta_data ? 'team_invitation_hash')
  execute function public.finish_team_registration();

create or replace function public.get_team_overview(p_workspace_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.can_administer_workspace(p_workspace_id) then
    if not public.can_access_workspace(p_workspace_id) then raise exception 'team_forbidden' using errcode='42501'; end if;
    return jsonb_build_object('invitations','[]'::jsonb,'members',(select jsonb_agg(m) from public.workspace_members m where m.workspace_id=p_workspace_id and m.user_id=(select auth.uid())));
  end if;
  return jsonb_build_object('limit',public.workspace_team_member_limit(p_workspace_id),
    'used',public.workspace_team_member_count(p_workspace_id),
    'members',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'user_id',m.user_id,'role',m.role,
      'workspace_id',m.workspace_id,'created_at',m.created_at,'joined_at',m.created_at,'full_name',p.full_name,
      'team_role_id',m.team_role_id,'email',p.email) order by m.created_at)
      from public.workspace_members m join public.profiles p on p.id=m.user_id
      where m.workspace_id=p_workspace_id),'[]'::jsonb),
    'commissions',coalesce((select jsonb_agg(s) from public.team_commission_summary(p_workspace_id) s),'[]'::jsonb),
    'roles',coalesce((select jsonb_agg(r order by r.name) from public.team_roles r where r.workspace_id=p_workspace_id),'[]'::jsonb),
    'invitations',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'email',coalesce(i.email,p.full_name,'Flipbase-Nutzer'),
      'role',i.role,'team_role_id',i.team_role_id,'created_at',i.created_at,'expires_at',i.expires_at) order by i.created_at desc)
      from public.team_invitations i left join public.profiles p on p.id=i.invited_user_id
      where i.workspace_id=p_workspace_id and i.accepted_at is null and i.revoked_at is null and i.expires_at>now()),'[]'::jsonb));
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
  update public.team_invitations set revoked_at = now() where id = p_invitation_id
    and accepted_at is null and revoked_at is null;
  if not found then raise exception 'team_invitation_unavailable' using errcode = '42501'; end if;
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
