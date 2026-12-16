-- Kontobezogene Rollen, persönliche Einladungen und Kontowahl.
create table public.team_roles (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check (name=btrim(name) and char_length(name) between 2 and 48
    and name !~ '[[:cntrl:]]' and lower(name) not in ('inhaber','administrator','steuerberater')),
  permissions text[] not null check (permissions <@ array['inventory','finance','vinted','ebay','kleinanzeigen']
    and cardinality(permissions) between 1 and 5),
  unique (workspace_id,id)
);
comment on table public.team_roles is 'Verkaufsrollen je Konto. Ohne eigene Definition gilt für Mitarbeiter Vinted samt Versand.';
create unique index team_roles_name on public.team_roles(workspace_id,lower(name));
alter table public.team_roles enable row level security;
revoke all on public.team_roles from public,anon,authenticated;
grant select on public.team_roles to authenticated;
grant all on public.team_roles to service_role;
create policy "Teamverwaltung liest Rollen" on public.team_roles for select to authenticated
  using (public.can_administer_workspace(workspace_id));
create policy "Rollen nur per Funktion anlegen" on public.team_roles for insert to authenticated with check(false);
create policy "Rollen nur per Funktion ändern" on public.team_roles for update to authenticated using(false) with check(false);
create policy "Zugeordnete Rollen behalten" on public.team_roles for delete to authenticated using(false);

alter table public.workspace_members add column team_role_id bigint,
  add constraint member_team_role foreign key(workspace_id,team_role_id) references public.team_roles(workspace_id,id),
  add constraint member_team_role_kind check (team_role_id is null or role='member');
create index workspace_member_team_role on public.workspace_members(workspace_id,team_role_id);
alter table public.team_invitations alter column token_hash drop not null, alter column email drop not null,
  add column invited_user_id uuid references auth.users(id) on delete cascade,
  add column declined_at timestamptz,
  add column team_role_id bigint,
  add constraint invitation_team_role foreign key(workspace_id,team_role_id) references public.team_roles(workspace_id,id),
  add constraint invitation_team_role_kind check (team_role_id is null or role='member'),
  add constraint invitation_target check ((invited_user_id is null and token_hash is not null and email is not null)
    or (invited_user_id is not null and token_hash is null and email is null)),
  add constraint invitation_declined check (declined_at is null or revoked_at is not null);
create index team_invitations_user on public.team_invitations(invited_user_id,workspace_id);
create index team_invitations_team_role on public.team_invitations(workspace_id,team_role_id);

create function public.team_permissions(p_workspace_id uuid,p_user_id uuid)
returns text[] language sql stable security definer set search_path = '' as $$
  select case when m.role in ('owner','admin') then array['inventory','finance','vinted','ebay','kleinanzeigen']
    when m.role='accountant' then array['finance']
    else coalesce(r.permissions, array['vinted']) end
  from public.workspace_members m join public.workspaces w on w.id=m.workspace_id
  left join public.team_roles r on r.workspace_id=m.workspace_id
    and (r.id=m.team_role_id or (m.team_role_id is null and r.name='Mitarbeiter'))
  where m.user_id=p_user_id and m.workspace_id=p_workspace_id and w.archived_at is null
    and public.workspace_access_is_valid(p_workspace_id);
$$;
revoke all on function public.team_permissions(uuid,uuid) from public,anon,authenticated;
grant execute on function public.team_permissions(uuid,uuid) to service_role;

create function public.team_has_permission(p_workspace_id uuid,p_area text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(p_area=any(public.team_permissions(p_workspace_id,(select auth.uid()))),false);
$$;
revoke all on function public.team_has_permission(uuid,text) from public,anon;
grant execute on function public.team_has_permission(uuid,text) to authenticated,service_role;

create function public.save_team_role(p_workspace_id uuid,p_id bigint,p_name text,p_permissions text[])
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_id bigint;
begin
  if not exists(select 1 from public.workspace_members m join public.workspaces w on w.id=m.workspace_id
    where m.user_id=(select auth.uid()) and m.workspace_id=p_workspace_id and m.role='owner'
      and w.archived_at is null and public.workspace_access_is_valid(w.id) for update of w) then
    raise exception 'team_forbidden' using errcode='42501';
  end if;
  if p_id=0 then
    insert into public.team_roles(workspace_id,name,permissions) values(p_workspace_id,btrim(p_name),p_permissions)
    returning id into v_id;
  else
    update public.team_roles set name=btrim(p_name),permissions=p_permissions
    where workspace_id=p_workspace_id and id=p_id and (name='Mitarbeiter')=(btrim(p_name)='Mitarbeiter')
    returning id into v_id;
    if not found then raise exception 'team_role_missing' using errcode='22023'; end if;
  end if;
  perform realtime.send('{}'::jsonb,'workspace_access_changed','workspace:'||p_workspace_id::text||':access',true);
  return v_id;
end;
$$;
revoke all on function public.save_team_role(uuid,bigint,text,text[]) from public,anon;
grant execute on function public.save_team_role(uuid,bigint,text,text[]) to authenticated;

alter function public.list_my_workspace_access() rename to workspace_license_access;
revoke all on function public.workspace_license_access() from public,anon,authenticated;

create function public.list_my_workspace_access()
returns table(workspace_id uuid,access_status text,ends_at timestamptz,server_time timestamptz,
  member_role text,owner_name text,workspace_name text,archived boolean,permissions text[],role_name text)
language sql stable security definer set search_path = '' as $$
  select a.*,m.role,coalesce(nullif(btrim(p.full_name),''),w.name),w.name,w.archived_at is not null,
    public.team_permissions(w.id,m.user_id),r.name
  from public.workspace_license_access() a
  join public.workspaces w on w.id=a.workspace_id
  join public.workspace_members m on m.workspace_id=w.id and m.user_id=(select auth.uid())
  left join public.team_roles r on r.id=m.team_role_id
  left join public.workspace_members o on o.workspace_id=w.id and o.role='owner'
  left join public.profiles p on p.id=o.user_id
  where w.archived_at is null or m.role='owner'
  order by m.role='owner' desc,w.created_at,w.id;
$$;
revoke all on function public.list_my_workspace_access() from public,anon;
grant execute on function public.list_my_workspace_access() to authenticated;

create function public.notify_team_access()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send('{}'::jsonb,'workspace_access_changed',
    'workspace:'||coalesce(new.workspace_id,old.workspace_id)::text||':access',true);
  return null;
end;
$$;
revoke all on function public.notify_team_access() from public,anon,authenticated;
create trigger notify_team_access after insert or update of role,team_role_id or delete on public.workspace_members
  for each row execute function public.notify_team_access();

-- Die Glocke braucht schon vor dem Beitritt ein Signal. Nur der Empfänger
-- darf den Kanal lesen. Namen, Konto und Rolle bleiben im geprüften RPC.
create policy "Eigene Teameinladungen empfangen" on realtime.messages
  for select to authenticated
  using (extension='broadcast' and topic=(select realtime.topic())
    and topic='user:'||(select auth.uid())::text||':team_invitations');

create function public.notify_team_invitation()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send('{}'::jsonb,'team_invitations_changed',
    'user:'||new.invited_user_id::text||':team_invitations',true);
  -- Beim Annehmen meldet bereits notify_team_access die neue Mitgliedschaft.
  if new.declined_at is not null then
    perform realtime.send('{}'::jsonb,'workspace_access_changed',
      'workspace:'||new.workspace_id::text||':access',true);
  end if;
  return null;
end;
$$;
revoke all on function public.notify_team_invitation() from public,anon,authenticated;
create trigger notify_team_invitation after insert or update of accepted_at,revoked_at
  on public.team_invitations for each row when (new.invited_user_id is not null)
  execute function public.notify_team_invitation();

create function public.team_role(p_workspace_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select m.role from public.workspace_members m join public.workspaces w on m.workspace_id=w.id
  where m.user_id=(select auth.uid()) and m.workspace_id=p_workspace_id
    and w.archived_at is null and public.workspace_access_is_valid(p_workspace_id);
$$;
revoke all on function public.team_role(uuid) from public,anon;
grant execute on function public.team_role(uuid) to authenticated,service_role;

-- Die Berechtigung gilt für die betroffene Zeile, auch bei mehreren Rollen derselben Person.
create function public.guard_team_changes()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_role text; v_workspace_id uuid; v_row jsonb;
begin
  if (select auth.uid()) is not null and (select auth.role()) is distinct from 'service_role' then
    foreach v_row in array array[to_jsonb(old),to_jsonb(new)] loop
      if v_row is null then continue; end if;
      if tg_nargs=1 then v_workspace_id:=(v_row->>'workspace_id')::uuid;
      else execute format('select workspace_id from public.%I where id=$1',tg_argv[1])
        into v_workspace_id using (v_row->>tg_argv[2])::uuid; end if;
      if v_workspace_id is null then continue; end if;
      select role into v_role from public.workspace_members
        where workspace_id=v_workspace_id and user_id=(select auth.uid());
      if v_role='accountant' then
        raise exception 'accountant_read_only' using errcode='42501';
      end if;
      if v_role='member' and tg_argv[0]<>'sales'
        and not public.team_has_permission(v_workspace_id,tg_argv[0]) then
        raise exception 'team_forbidden' using errcode='42501';
      end if;
    end loop;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.guard_team_changes() from public,anon,authenticated;
-- Gemeinsame Absicherung auch für Änderungen durch privilegierte Geschäftsfunktionen.
do $$
declare t text;
begin
  foreach t in array array['activity_logs','brands','catalog_product_groups',
    'listings','listing_images',
    'record_comments','sale_drafts',
    'shipping_orders','store_orders',
    'marketplace_user_settings','sniper_favorites','sniper_watchlists'] loop
    execute format('create trigger guard_team_changes before insert or update or delete on public.%I
      for each row execute function public.guard_team_changes(''sales'')',t);
  end loop;
  foreach t in array array['purchases','purchase_lines','purchase_costs','offline_purchase_entries','inventory_items','catalog_product_media','catalog_products',
    'sales','sale_lines','sale_cost_entries','sale_line_lot_allocations','stock_lots','stock_movements','stock_removals'] loop
    execute format('create trigger guard_team_changes before insert or update or delete on public.%I
      for each row execute function public.guard_team_changes(''inventory'')',t);
  end loop;
  foreach t in array array['bank_transactions','cash_wallet_sessions','expense_categories','expense_documents',
    'expense_recurring_rules','expenses','invoices'] loop
    execute format('create trigger guard_team_changes before insert or update or delete on public.%I
      for each row execute function public.guard_team_changes(''finance'')',t);
  end loop;
  foreach t in array array['app_notifications','carrier_configs','email_confirmations','market_research',
    'price_tracked_items','research_queries','returns',
    'sale_platform_settings','sources','store_settings','suppliers','tax_advisor_configs','webhook_configs',
    'workspace_company_profiles'] loop
    execute format('create trigger guard_team_changes before insert or update or delete on public.%I
      for each row execute function public.guard_team_changes(''management'')',t);
  end loop;
end;
$$;

create trigger guard_team_changes before insert or update or delete on public.item_costs
  for each row execute function public.guard_team_changes('inventory','inventory_items','inventory_item_id');
create trigger guard_team_changes before insert or update or delete on public.item_media
  for each row execute function public.guard_team_changes('sales','inventory_items','inventory_item_id');
create trigger guard_team_changes before insert or update or delete on public.research_comparables
  for each row execute function public.guard_team_changes( 'management','market_research','research_id');
create trigger guard_team_changes before insert or update or delete on public.store_order_items
  for each row execute function public.guard_team_changes('sales','store_orders','store_order_id');
create trigger guard_team_changes before insert or update or delete on public.invoice_items
  for each row execute function public.guard_team_changes('finance','invoices','invoice_id');

-- Die Vorabprüfung bleibt für reine Lesezugänge aktiv. Gemischte Rollen werden am Ziel geprüft.
create or replace function public.current_user_is_accountant()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(bool_and(role='accountant'),false) from public.workspace_members
    where user_id=(select auth.uid());
$$;

create or replace function public.block_accountant_storage_writes()
returns trigger language plpgsql security definer set search_path = '' as $$
declare f record;
begin
  for f in select * from (values (old.bucket_id,old.name),(new.bucket_id,new.name)) paths(bucket,path)
    where bucket is not null and bucket<>'profile-avatars'
  loop
    if public.current_user_is_accountant() or exists(
      select 1 from public.workspace_members where user_id=(select auth.uid())
        and workspace_id::text=any(string_to_array(lower(f.path),'/'))
        and (role='accountant' or (role='member' and f.bucket in ('company-assets','purchase-documents','expense-documents')))
    ) then raise exception 'accountant_read_only' using errcode='42501'; end if;
  end loop;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;

alter policy "Mitgliedschaften lesen" on public.workspace_members using (
  user_id=(select auth.uid()) or public.can_administer_workspace(workspace_id));
alter policy "Mitgliedsrolle aendern" on public.workspace_members using (
  (role='owner' and public.can_administer_workspace(workspace_id)) or user_id<>(select auth.uid()) and (public.team_role(workspace_id)='owner'
    or (public.team_role(workspace_id)='admin' and role in ('member','accountant'))))
  with check (public.team_role(workspace_id)='owner' or
    (public.team_role(workspace_id)='admin' and role not in ('owner','admin')));
alter policy "Mitglied entfernen" on public.workspace_members using (
  user_id=(select auth.uid()) or (role='owner' and public.can_administer_workspace(workspace_id)) or public.team_role(workspace_id)='owner'
    or (public.team_role(workspace_id)='admin' and role in ('member','accountant')));

-- Persönliche Einstellungen und geschäftliche Zugangsdaten sind getrennt.
alter policy "webhook_configs_select" on public.webhook_configs using (public.can_administer_workspace(workspace_id));
alter policy "webhook_configs_update" on public.webhook_configs using (public.can_administer_workspace(workspace_id))
  with check (public.can_administer_workspace(workspace_id));
alter policy "webhook_configs_insert" on public.webhook_configs with check (public.can_administer_workspace(workspace_id));
alter policy "webhook_configs_delete" on public.webhook_configs using (public.can_administer_workspace(workspace_id));

create or replace function public.ebay_can_connect(p_workspace_id uuid)
returns boolean language sql stable set search_path = '' as $$
  select coalesce(public.team_role(p_workspace_id) in ('owner','admin'),false);
$$;

create function public.team_candidate(p_workspace_id uuid,p_query text)
returns table(user_id uuid,display_name text,handle text)
language plpgsql security definer set search_path = '' as $$
declare q text:=lower(btrim(p_query));
begin
  if not public.can_administer_workspace(p_workspace_id) then
    raise exception 'team_forbidden' using errcode='42501';
  end if;
  perform public.community_limit('workspace_invite',20,60);
  if char_length(q) not between 3 and 254 then return; end if;
  return query
    select u.id,coalesce(c.display_name,nullif(btrim(p.full_name),''),'Flipbase-Nutzer'),c.handle
    from auth.users u join public.profiles p on p.id=u.id
    left join public.community_profiles c on c.user_id=u.id
    where (case when strpos(q,'@')>1 then lower(u.email)=q else lower(c.handle)=ltrim(q,'@') end)
      and u.id<>(select auth.uid()) and u.email_confirmed_at is not null and u.deleted_at is null
      and coalesce(u.banned_until<=now(),true)
      and not exists(select from public.workspace_members m where m.user_id=u.id and m.workspace_id=p_workspace_id)
    limit 1;
end;
$$;

create function public.invite_team_user(p_workspace_id uuid,p_query text,p_user_id uuid,p_role text,p_team_role_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.workspaces where id=p_workspace_id and archived_at is null for update;
  if not found or p_role not in ('admin','accountant','member')
    or (p_role='admin' and public.team_role(p_workspace_id) is distinct from 'owner')
    or not exists(select from public.team_candidate(p_workspace_id,p_query) where user_id=p_user_id)
  then raise exception 'team_forbidden' using errcode='42501'; end if;
  if exists(select from public.team_invitations where workspace_id=p_workspace_id and invited_user_id=p_user_id
      and accepted_at is null and revoked_at is null and expires_at>now())
  then raise exception 'team_already_invited' using errcode='23505'; end if;
  if p_role<>'accountant' and public.workspace_team_member_count(p_workspace_id)>=public.workspace_team_member_limit(p_workspace_id)
  then raise exception 'team_limit_reached' using errcode='P0001'; end if;
  insert into public.team_invitations(workspace_id,invited_user_id,role,team_role_id,invited_by,expires_at)
  values(p_workspace_id,p_user_id,p_role,nullif(p_team_role_id,0),(select auth.uid()),now()+interval '7 days');
end;
$$;

create function public.my_team_invitations()
returns table(id bigint,account_name text,inviter_name text,role text,expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select i.id,coalesce(nullif(btrim(p.full_name),''),w.name),coalesce(nullif(btrim(inv.full_name),''),w.name),
    coalesce(r.name,case i.role when 'admin' then 'Administrator' when 'accountant' then 'Steuerberater' else 'Mitarbeiter' end),i.expires_at
  from public.team_invitations i join public.workspaces w on w.id=i.workspace_id
  join public.workspace_members m on m.workspace_id=i.workspace_id and m.role='owner'
  join public.profiles p on p.id=m.user_id join public.profiles inv on inv.id=i.invited_by
  left join public.team_roles r on r.id=i.team_role_id
  where i.invited_user_id=(select auth.uid()) and i.accepted_at is null and i.revoked_at is null
    and i.expires_at>now() and w.archived_at is null and public.workspace_access_is_valid(w.id)
  order by i.created_at desc;
$$;

create function public.respond_team_invitation(p_id bigint,p_accept boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare i public.team_invitations; actor uuid:=(select auth.uid());
begin
  perform 1 from public.workspaces w join public.team_invitations t on t.workspace_id=w.id
    where t.id=p_id and t.invited_user_id=actor and w.archived_at is null for update of w;
  if not found then raise exception 'team_invitation_invalid' using errcode='42501'; end if;
  select * into i from public.team_invitations where id=p_id and invited_user_id=actor
    and accepted_at is null and revoked_at is null and expires_at>clock_timestamp() for update;
  if not found or p_accept is null then raise exception 'team_invitation_invalid' using errcode='42501'; end if;
  if not p_accept then
    update public.team_invitations set declined_at=now(),revoked_at=now() where id=i.id;
    return;
  end if;
  if not public.workspace_access_is_valid(i.workspace_id)
    or not exists(select from auth.users where id=actor and email_confirmed_at is not null
      and deleted_at is null and coalesce(banned_until<=now(),true))
    or not exists(select from public.workspace_members where workspace_id=i.workspace_id and user_id=i.invited_by
      and (role='owner' or (role='admin' and i.role<>'admin')) for share)
  then raise exception 'team_invitation_invalid' using errcode='42501'; end if;
  perform public.check_team_invitation_capacity(i);
  insert into public.workspace_members(workspace_id,user_id,role,team_role_id)
    values(i.workspace_id,actor,i.role,i.team_role_id);
  update public.team_invitations set accepted_at=now(),accepted_user_id=actor where id=i.id;
end;
$$;

revoke all on function public.team_candidate(uuid,text),public.invite_team_user(uuid,text,uuid,text,bigint),
  public.my_team_invitations(),public.respond_team_invitation(bigint,boolean) from public,anon;
grant execute on function public.team_candidate(uuid,text),public.invite_team_user(uuid,text,uuid,text,bigint),
  public.my_team_invitations(),public.respond_team_invitation(bigint,boolean) to authenticated;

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

create function public.create_team_email_invitation(p_actor uuid,p_workspace_id uuid,p_email text,p_role text,
  p_team_role_id bigint,p_token_hash text,p_expires_at timestamptz)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare invitation jsonb;
begin
  if p_role='admin' and not public.account_beta_owns_workspace(p_actor,p_workspace_id) then
    raise exception 'team_forbidden' using errcode='42501'; end if;
  invitation:=public.create_team_invitation(p_actor,p_workspace_id,p_email,p_role,p_token_hash,p_expires_at);
  if p_team_role_id>0 then
    update public.team_invitations set team_role_id=p_team_role_id where id=(invitation->>'id')::bigint;
  end if;
  return invitation;
end;
$$;
revoke all on function public.create_team_email_invitation(uuid,uuid,text,text,bigint,text,timestamptz) from public,anon,authenticated;
grant execute on function public.create_team_email_invitation(uuid,uuid,text,text,bigint,text,timestamptz) to service_role;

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

create or replace function public.guard_accountant_writes()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if current_setting('transaction_read_only', true) = 'on' then return; end if;
  -- Profil, Support und Datenschutz betreffen die eigene Person. Die RPCs prüfen
  -- Plattformrechte selbst. Die KI beschränkt Geschäftsdaten auf Lesezugriff.
  if current_setting('request.path', true) in ('/rpc/my_team_invitations','/rpc/respond_team_invitation','/profiles','/rpc/ai_connection_grant',
    '/rpc/ai_connection_update','/rpc/ai_connection_revoke','/rpc/platform_report_app_error',
    '/rpc/community_request','/rpc/privacy_request') then
    return;
  end if;
  if public.current_user_is_accountant() then
    raise exception 'accountant_read_only' using errcode='42501',
      hint='Steuerberater haben nur Lesezugriff.';
  end if;
end $$;

-- Archivierte Konten behalten ihre bisherigen Leserechte. Schreibrechte setzen weiterhin ein aktives Konto voraus.
create function public.team_can_read_settings(p_workspace_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.can_access_workspace(p_workspace_id) and not exists(select from public.workspace_members
    where workspace_id=p_workspace_id and user_id=(select auth.uid()) and role='member');
$$;
revoke all on function public.team_can_read_settings(uuid) from public,anon;
grant execute on function public.team_can_read_settings(uuid) to authenticated;

-- Bestehende Regeln bleiben notwendig. Die zusätzlichen Lesegrenzen gelten auch für Direktabfragen.
do $$
declare t text; area text;
begin
  foreach area in array array['inventory','finance','management'] loop
    foreach t in array case area
      when 'inventory' then array['purchase_documents','purchase_lines','purchase_costs','purchases','purchase_receipt_requests',
        'purchase_package_capture_requests','inventory_items','inventory_reconciliation_events','catalog_products','catalog_product_media',
        'catalog_product_groups','brands','stock_lots','stock_movements','stock_removals','sources','suppliers','offline_purchase_entries']
      when 'finance' then array['bank_transactions','cash_wallet_sessions','expense_categories','expense_documents',
        'expense_recurring_rules','expenses','invoices','tax_advisor_configs']
      else array['workspace_company_profiles','number_series','number_assignments','activity_logs',
        'market_research','research_queries','email_confirmations','carrier_configs','store_settings'] end
    loop
      execute format('create policy "Bereichsfreigabe des Teams" on public.%I as restrictive for select to authenticated
        using (public.team_can_read_settings(workspace_id) or public.team_has_permission(workspace_id,%L))',t,area);
    end loop;
  end loop;
  foreach t in array array['sales','sale_lines','sale_cost_entries','sale_corrections','sale_line_lot_allocations','returns','sale_booking_requests'] loop
    execute format('create policy "Freigabe für Verkaufsbuchungen" on public.%I as restrictive for select to authenticated
      using (public.team_can_read_settings(workspace_id) or public.team_has_permission(workspace_id,''inventory'')
        or public.team_has_permission(workspace_id,''finance''))',t);
  end loop;
end;
$$;

create policy "Unternehmensunterlagen schützen" on storage.objects as restrictive for select to authenticated
using (bucket_id not in ('company-assets','purchase-documents','expense-documents') or not exists(
  select 1 from public.workspace_members m where m.user_id=(select auth.uid()) and m.role='member'
    and m.workspace_id::text=any(string_to_array(lower(name),'/')) and not public.team_has_permission(m.workspace_id,
      case bucket_id when 'purchase-documents' then 'inventory' when 'expense-documents' then 'finance' else 'management' end)));

-- Nicht freigegebene Einstellungen auch bei direkten Funktionsaufrufen sperren.
do $$
declare routine record;
begin
  for routine in select pg_get_functiondef(oid) as body from pg_proc where pronamespace='public'::regnamespace
    and proname in ('get_number_settings','get_workspace_company_settings','ai_connection_context','ai_connection_grant','ai_connection_settings','ai_connection_update')
  loop
    execute replace(replace(routine.body,'public.can_access_workspace(','public.team_can_read_settings('),
      'if v_role is null then raise insufficient_privilege;', 'if v_role is null or v_role=''member'' then raise insufficient_privilege;');
  end loop;
end;
$$;

-- Ein späterer Rollenwechsel darf keine alte externe KI-Verbindung offen lassen.
create function public.revoke_member_ai_connections()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='DELETE' or new.role='member' then
    update public.ai_connections set revoked_at=now() where user_id=coalesce(new.user_id,old.user_id)
      and workspace_id=coalesce(new.workspace_id,old.workspace_id) and revoked_at is null;
  end if;
  return null;
end;
$$;
revoke all on function public.revoke_member_ai_connections() from public,anon,authenticated;
create trigger revoke_member_ai_connections after update of role or delete on public.workspace_members
  for each row execute function public.revoke_member_ai_connections();
