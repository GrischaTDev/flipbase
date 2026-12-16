-- Teamrollen, interne Einladungen, persönliche Glocke, KI-Kostenträger und Provisionen nach bestätigtem Inserat.
-- list_my_workspace_access erhält weitere Rückgabespalten. Die alte Signatur und die ersetzten
-- Richtlinien werden im selben Transaktionsschritt neu angelegt. Bestehende Datensätze bleiben erhalten.
-- Migration unit 1: schema_changes
-- Transaction mode: transactional
-- Boundary reason: default

SET check_function_bodies = false;

DROP FUNCTION public.list_my_workspace_access();

DROP POLICY "Eigene Inseratentwürfe lesen" ON public.marketplace_listing_drafts;

DROP POLICY "Eigene Inseratbilder lesen" ON public.marketplace_listing_images;

DROP POLICY "Eigene Inserataufträge lesen" ON public.marketplace_listing_jobs;

DROP POLICY "Administrators read listing statistics" ON public.marketplace_listing_metric_observations;

DROP POLICY "Inseratoriginale lesen" ON public.marketplace_listing_photo_sources;

DROP POLICY "Administrators read statistic items" ON public.marketplace_listing_statistic_items;

DROP POLICY "Eigene Inseratvorlagen lesen" ON public.marketplace_listing_templates;

DROP POLICY "Administrators read their Vinted category fields" ON public.vinted_category_field_snapshots;

DROP POLICY "Eigene Vinted-Mediathek anlegen" ON public.vinted_media_library;

DROP POLICY "Eigene Vinted-Mediathek lesen" ON public.vinted_media_library;

DROP POLICY "Eigene Vinted-Mediathek löschen" ON public.vinted_media_library;

DROP POLICY "Eigene Fotomasken lesen" ON public.vinted_photo_background_masks;

DROP POLICY "Hintergrundvorlagen im Arbeitsbereich anlegen" ON public.vinted_photo_background_templates;

DROP POLICY "Hintergrundvorlagen im Arbeitsbereich lesen" ON public.vinted_photo_background_templates;

DROP POLICY "Administrators read their Vinted selling tree" ON public.vinted_selling_category_snapshots;

DROP POLICY webhook_configs_delete ON public.webhook_configs;

DROP POLICY webhook_configs_insert ON public.webhook_configs;

DROP POLICY webhook_configs_select ON public.webhook_configs;

DROP POLICY webhook_configs_update ON public.webhook_configs;

DROP POLICY "Mitglied entfernen" ON public.workspace_members;

DROP POLICY "Mitgliedschaften lesen" ON public.workspace_members;

DROP POLICY "Mitgliedsrolle aendern" ON public.workspace_members;

CREATE OR REPLACE FUNCTION public.accept_team_invitation (
  p_token_hash text,
  p_user_id    uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.account_subscription_team (
  p_actor uuid
)
  RETURNS jsonb
  LANGUAGE sql
  STABLE
  SET search_path TO ''
  AS $function$
  with owned as (
    select w.id from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
    where m.user_id=p_actor and m.role='owner' and w.archived_at is null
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
$function$;

CREATE OR REPLACE FUNCTION public.ai_connection_context()
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare g public.ai_connections; v_role text;
begin
  select * into g from public.ai_connections where id=auth.uid() and client_id::text=auth.jwt()->>'client_id' and revoked_at is null;
  if auth.role()<>'anon' or g.id is null or not exists(select 1 from auth.sessions where id=(auth.jwt()->>'session_id')::uuid and user_id=g.user_id and oauth_client_id=g.client_id and created_at>=g.created_at and (not_after is null or not_after>now()))
    or not exists(select 1 from auth.users where id=g.user_id and deleted_at is null and not coalesce(is_anonymous,false) and (banned_until is null or banned_until<now()))
    or not public.workspace_access_is_valid(g.workspace_id)
    or not exists(select 1 from public.workspaces where id=g.workspace_id and archived_at is null) then
    raise exception 'Die KI-Freigabe ist nicht mehr gültig.' using errcode='42501';
  end if;
  select role::text into v_role from public.workspace_members where workspace_id=g.workspace_id and user_id=g.user_id;
  if v_role is null or v_role='member' then raise insufficient_privilege; end if;
  return jsonb_build_object('id',g.id,'user_id',g.user_id,'session_id',auth.jwt()->>'session_id','workspace_id',g.workspace_id,
    'workspace_name',(select name from public.workspaces where id=g.workspace_id),'role',v_role,
    'access_mode',case when v_role in ('owner','admin','member') then g.access_mode else 'read' end,
    'connection_ids',case when v_role in ('owner','admin') then coalesce((select jsonb_agg(connection_id) from public.ai_connection_accounts where ai_connection_id=g.id),'[]'::jsonb) else '[]'::jsonb end,
    'accounts',case when v_role in ('owner','admin') then coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'display_name',c.display_name,'status',c.status,'execution_mode',c.execution_mode,'account_banned',c.account_banned))
      from public.ai_connection_accounts a join public.marketplace_connections c on c.id=a.connection_id where a.ai_connection_id=g.id and c.workspace_id=g.workspace_id and c.marketplace='vinted'),'[]'::jsonb) else '[]'::jsonb end);
end $function$;

CREATE OR REPLACE FUNCTION public.ai_connection_grant (
  p_authorization_id text,
  p_workspace_id     uuid,
  p_access_mode      text,
  p_connection_ids   uuid[] DEFAULT '{}'::uuid[]
)
  RETURNS uuid
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_client_id uuid; v_id uuid; g public.ai_connections;
begin
  if auth.role() <> 'authenticated' or auth.jwt() ? 'client_id' or auth.uid() is null
    or not public.team_can_read_settings(p_workspace_id) or p_access_mode not in ('read','edit')
    or cardinality(p_connection_ids) > 50 then
    raise exception 'Diese KI-Verbindung kann nicht freigegeben werden.' using errcode='42501';
  end if;
  select client_id into v_client_id from auth.oauth_authorizations
    where authorization_id=p_authorization_id and status='pending' and expires_at>clock_timestamp() and (user_id is null or user_id=auth.uid());
  if not found then raise exception 'Die Anmeldung ist abgelaufen.' using errcode='22023'; end if;
  if p_access_mode='edit' and not exists(select 1 from public.workspace_members where workspace_id=p_workspace_id and user_id=auth.uid() and role in ('owner','admin','member')) then
    raise exception 'Deine Rolle erlaubt keine Bearbeitung.' using errcode='42501';
  end if;
  if exists(select 1 from unnest(p_connection_ids) selected(id) where not exists(
    select 1 from public.marketplace_connections c where c.id=selected.id and c.workspace_id=p_workspace_id
    and c.marketplace='vinted' and public.marketplace_can_manage(p_workspace_id))) then
    raise exception 'Ein Vinted-Konto ist nicht zugänglich.' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||v_client_id::text,0));
  select * into g from public.ai_connections where authorization_id=p_authorization_id;
  if found then
    if g.revoked_at is not null or g.user_id<>auth.uid() or g.workspace_id<>p_workspace_id or g.access_mode<>p_access_mode
      or (select coalesce(array_agg(connection_id order by connection_id),'{}'::uuid[]) from public.ai_connection_accounts where ai_connection_id=g.id)
        is distinct from (select coalesce(array_agg(distinct id order by id),'{}'::uuid[]) from unnest(p_connection_ids) selected(id)) then
      raise exception 'Die Zustimmung wurde bereits mit einer anderen Freigabe verwendet.' using errcode='22023';
    end if;
    return g.id;
  end if;
  update public.ai_connections set revoked_at=clock_timestamp() where user_id=auth.uid() and client_id=v_client_id and revoked_at is null;
  update auth.oauth_authorizations set status='expired',expires_at=clock_timestamp()
    where user_id=auth.uid() and client_id=v_client_id and authorization_id<>p_authorization_id and status='approved';
  insert into public.ai_connections(user_id,client_id,workspace_id,access_mode,authorization_id)
    values(auth.uid(),v_client_id,p_workspace_id,p_access_mode,p_authorization_id) returning id into v_id;
  insert into public.ai_connection_accounts(ai_connection_id,connection_id) select v_id,id from unnest(p_connection_ids) selected(id) group by id;
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION public.ai_connection_settings (
  p_workspace_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
begin
  if auth.role()<>'authenticated' or auth.jwt() ? 'client_id' or not public.team_can_read_settings(p_workspace_id) then raise insufficient_privilege; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'client_id',g.client_id,'client_name',coalesce(c.client_name,'KI-Client'),
    'access_mode',g.access_mode,'created_at',g.created_at,'revoked_at',g.revoked_at,'connected',g.connected_at is not null and exists(select 1 from auth.sessions s where s.user_id=g.user_id and s.oauth_client_id=g.client_id and s.created_at>=g.created_at and (s.not_after is null or s.not_after>now())),
    'accounts',coalesce((select jsonb_agg(jsonb_build_object('id',a.connection_id,'display_name',account.display_name))
      from public.ai_connection_accounts a join public.marketplace_connections account on account.id=a.connection_id where a.ai_connection_id=g.id),'[]'::jsonb)))
    from (select distinct on (client_id) * from public.ai_connections where user_id=auth.uid() and workspace_id=p_workspace_id order by client_id,created_at desc) g
    join auth.oauth_clients c on c.id=g.client_id),'[]'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION public.ai_connection_update (
  p_id                      uuid,
  p_workspace_id            uuid,
  p_access_mode             text,
  p_connection_ids          uuid[],
  p_expected_access_mode    text,
  p_expected_connection_ids uuid[]
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare g public.ai_connections; current_accounts uuid[]; expected_accounts uuid[];
begin
  if auth.role()<>'authenticated' or auth.jwt() ? 'client_id' or auth.uid() is null
    or not public.team_can_read_settings(p_workspace_id) then raise insufficient_privilege; end if;
  if p_access_mode is null or p_access_mode not in ('read','edit') or p_connection_ids is null
    or cardinality(p_connection_ids)>50 or p_expected_access_mode is null or p_expected_connection_ids is null then
    raise exception 'Die KI-Freigabe ist unvollständig.' using errcode='22023';
  end if;
  select * into g from public.ai_connections
    where id=p_id and user_id=auth.uid() and workspace_id=p_workspace_id and revoked_at is null for update;
  if not found then raise insufficient_privilege; end if;
  select coalesce(array_agg(connection_id order by connection_id),'{}'::uuid[]) into current_accounts
    from public.ai_connection_accounts where ai_connection_id=g.id;
  select coalesce(array_agg(distinct id order by id),'{}'::uuid[]) into expected_accounts from unnest(p_expected_connection_ids) selected(id);
  if g.access_mode<>p_expected_access_mode or current_accounts is distinct from expected_accounts then
    raise exception 'Die Freigabe wurde inzwischen geändert. Lade die Verbindungen neu.' using errcode='40001';
  end if;
  if p_access_mode='edit' and not exists(select 1 from public.workspace_members
    where workspace_id=g.workspace_id and user_id=g.user_id and role in ('owner','admin','member')) then
    raise exception 'Deine Rolle erlaubt keine Bearbeitung.' using errcode='42501';
  end if;
  if exists(select 1 from unnest(p_connection_ids) selected(id) where not exists(
    select 1 from public.marketplace_connections c where c.id=selected.id and c.workspace_id=g.workspace_id
      and c.marketplace='vinted' and public.marketplace_can_manage(g.workspace_id))) then
    raise exception 'Ein Vinted-Konto ist nicht zugänglich.' using errcode='42501';
  end if;
  update public.ai_connections set access_mode=p_access_mode,
    accounts_changed_at=case when current_accounts is distinct from
      (select coalesce(array_agg(distinct id order by id),'{}'::uuid[]) from unnest(p_connection_ids) selected(id))
      then clock_timestamp() else accounts_changed_at end where id=g.id;
  delete from public.ai_connection_accounts where ai_connection_id=g.id and not (connection_id=any(p_connection_ids));
  insert into public.ai_connection_accounts(ai_connection_id,connection_id)
    select g.id,id from unnest(p_connection_ids) selected(id) group by id on conflict(ai_connection_id,connection_id) do nothing;
end $function$;

CREATE OR REPLACE FUNCTION public.block_accountant_storage_writes()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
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
$function$;

CREATE FUNCTION public.capture_ebay_team_publication (
  p_actor         uuid,
  p_connection_id uuid,
  p_listing_id    text
)
  RETURNS void
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
declare account public.ebay_connections; member uuid; label text; rate integer;
begin
  select * into strict account from public.ebay_connections where id=p_connection_id and status='connected'
    and environment='production' and external_account_id is not null for share;
  if p_listing_id is null or p_listing_id !~ '^[0-9]{1,20}$' then raise invalid_parameter_value; end if;
  select m.id,coalesce(nullif(p.full_name,''),p.email,'Teammitglied') into member,label
    from public.workspace_members m join public.profiles p on p.id=m.user_id
    where m.workspace_id=account.workspace_id and m.user_id=p_actor and m.role='member'
      and 'ebay'=any(public.team_permissions(m.workspace_id,m.user_id))
      and exists(select from public.workspace_members where workspace_id=m.workspace_id and user_id=account.user_id and role='owner')
    for share of m;
  if member is null then raise insufficient_privilege; end if;
  insert into public.team_commission_rates(workspace_id,member_id,member_name)
    values(account.workspace_id,member,label)
    on conflict(workspace_id,member_id) do update set member_name=excluded.member_name returning rate_bps into rate;
  insert into public.team_publications(workspace_id,member_id,marketplace,seller_id,listing_id,verified_at,rate_bps)
    values(account.workspace_id,member,'ebay',account.external_account_id,p_listing_id,clock_timestamp(),rate)
    on conflict do nothing;
end;
$function$;

REVOKE ALL ON FUNCTION public.capture_ebay_team_publication(uuid, uuid, text) FROM PUBLIC;

GRANT ALL ON FUNCTION public.capture_ebay_team_publication(uuid, uuid, text) TO service_role;

CREATE FUNCTION public.capture_team_publication()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare market text; stock text; member uuid; label text; rate integer;
begin
  if new.state<>'confirmed' or new.provider_state is distinct from 'active' or new.verified_at is null
    or (tg_op='UPDATE' and old.state='confirmed') then return new; end if;
  if tg_table_name='marketplace_listing_jobs' then
    if new.action<>'publish' then return new; end if;
    market:='vinted';
    stock:=new.snapshot->>'inventoryItemId';
  else
    market:='kleinanzeigen';
    stock:=new.immutable_snapshot->>'inventoryItemId';
  end if;
  select m.id,coalesce(nullif(p.full_name,''),p.email,'Teammitglied') into member,label
    from public.workspace_members m join public.profiles p on p.id=m.user_id
    where m.workspace_id=new.workspace_id and m.user_id=new.requested_by and m.role='member'
      and m.created_at<=new.created_at and market=any(public.team_permissions(m.workspace_id,m.user_id))
    for share of m;
  if member is null then return new; end if;
  insert into public.team_commission_rates(workspace_id,member_id,member_name)
    values(new.workspace_id,member,label)
    on conflict(workspace_id,member_id) do update set member_name=excluded.member_name returning rate_bps into rate;
  insert into public.team_publications(workspace_id,member_id,marketplace,seller_id,listing_id,verified_at,inventory_id,rate_bps)
    values(new.workspace_id,member,market,new.external_account_id,new.external_id,new.verified_at,
      case when pg_input_is_valid(stock,'uuid') then stock::uuid end,rate)
    on conflict do nothing;
  return new;
end;
$function$;

REVOKE ALL ON FUNCTION public.capture_team_publication() FROM PUBLIC;

GRANT ALL ON FUNCTION public.capture_team_publication() TO service_role;

CREATE FUNCTION public.create_team_email_invitation (
  p_actor        uuid,
  p_workspace_id uuid,
  p_email        text,
  p_role         text,
  p_team_role_id bigint,
  p_token_hash   text,
  p_expires_at   timestamp with time zone
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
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
$function$;

REVOKE ALL ON FUNCTION public.create_team_email_invitation(uuid, uuid, text, text, bigint, text, timestamp WITH time zone) FROM PUBLIC;

GRANT ALL ON FUNCTION public.create_team_email_invitation(uuid, uuid, text, text, bigint, text, timestamp WITH time zone) TO service_role;

CREATE OR REPLACE FUNCTION public.current_user_is_accountant()
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
  select coalesce(bool_and(role='accountant'),false) from public.workspace_members
    where user_id=(select auth.uid());
$function$;

CREATE OR REPLACE FUNCTION public.ebay_begin_authorization (
  p_workspace_id uuid,
  p_user_id      uuid,
  p_environment  text,
  p_state_hash   text
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
declare v_connection public.ebay_connections;
begin
  if not exists (select 1 from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
    where m.workspace_id = p_workspace_id and m.user_id = p_user_id and m.role in ('owner','admin') and w.archived_at is null)
  then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  if p_environment not in ('production','sandbox') or p_state_hash !~ '^[0-9a-f]{64}$' or p_state_hash is null
  then raise exception 'Ungültige Anmeldung' using errcode = '22023'; end if;
  insert into public.ebay_connections (workspace_id,user_id,environment)
    values (p_workspace_id,p_user_id,p_environment)
    on conflict (workspace_id,user_id,environment) do nothing;
  update public.ebay_connections set authorization_version = authorization_version + 1,
    status = 'needs_login', external_account_id = null, username = null, last_read_at = null,
    operation_id = null, operation_expires_at = null, updated_at = now()
    where workspace_id = p_workspace_id and user_id = p_user_id and environment = p_environment
    returning * into v_connection;
  delete from public.ebay_credentials where id = v_connection.id;
  delete from public.ebay_authorization_states where connection_id = v_connection.id or expires_at <= now();
  insert into public.ebay_authorization_states (connection_id,state_hash,authorization_version)
    values (v_connection.id,p_state_hash,v_connection.authorization_version);
  return to_jsonb(v_connection);
end;
$function$;

CREATE OR REPLACE FUNCTION public.ebay_cache_can_read (
  p_workspace_id uuid,
  p_environment  text,
  p_account_id   text
)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
  select exists(select 1 from public.ebay_connections c join public.workspaces w on w.id=c.workspace_id
    where c.workspace_id=p_workspace_id and c.environment=p_environment and c.external_account_id=p_account_id
      and (c.user_id=public.team_ebay_seller(p_workspace_id)
        or (c.user_id=(select auth.uid()) and public.team_has_permission(p_workspace_id,'ebay'))) and c.status='connected' and w.archived_at is null
      and public.user_can_access_workspace(c.workspace_id,(select auth.uid())));
$function$;

CREATE OR REPLACE FUNCTION public.ebay_cache_read (
  p_workspace_id  uuid,
  p_connection_id uuid,
  p_environment   text,
  p_kind          text,
  p_page          integer DEFAULT 1
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_connection public.ebay_connections; v_scan public.ebay_cache_scans; v_items jsonb; v_total integer;
begin
  select * into v_connection from public.ebay_connections where id=p_connection_id and workspace_id=p_workspace_id
    and environment=p_environment and user_id=public.team_ebay_seller(p_workspace_id) and status='connected';
  if not found or not public.ebay_cache_can_read(p_workspace_id,p_environment,v_connection.external_account_id)
    then raise exception 'Privater Kontozugriff verweigert' using errcode='42501'; end if;
  if p_kind is null or p_kind not in ('orders','listings') or p_page is null or p_page<1 or p_page>100000
    then raise exception 'Ungültige Cacheseite' using errcode='22023'; end if;
  select * into v_scan from public.ebay_cache_scans where workspace_id=p_workspace_id and environment=p_environment and external_account_id=v_connection.external_account_id and kind=p_kind;
  if p_kind='listings' then
    select count(*) into v_total from public.ebay_cached_listings where workspace_id=p_workspace_id and environment=p_environment and external_account_id=v_connection.external_account_id and active;
    select coalesce(jsonb_agg(t.listing order by t.listing_id),'[]'::jsonb) into v_items from (
      select listing,listing_id from public.ebay_cached_listings where workspace_id=p_workspace_id and environment=p_environment and external_account_id=v_connection.external_account_id and active order by listing_id limit 200 offset (p_page-1)*200
    ) t;
  else
    select count(*) into v_total from public.ebay_cached_orders where workspace_id=p_workspace_id and environment=p_environment and external_account_id=v_connection.external_account_id;
    select coalesce(jsonb_agg(jsonb_build_object('id',t.order_id,'createdAt',t.source->'createdAt',
      'paymentStatus',t.source->'paymentStatus','fulfillmentStatus',t.source->'fulfillmentStatus',
      'cancelStatus',t.source->'cancelStatus','total',(t.source->>'totalCents')::numeric/100,'currency',t.source->'currency',
      'items',(select coalesce(jsonb_agg(jsonb_build_object('title',l->'title','quantity',l->'quantity','imageUrl',l->'imageUrl')),'[]'::jsonb) from jsonb_array_elements(t.enriched->'lines') l),
      'importSource',t.enriched) order by t.created_at desc,t.order_id),'[]'::jsonb) into v_items from (
      select o.*,jsonb_set(o.source,'{lines}',coalesce((select jsonb_agg(case when nullif(l->>'imageUrl','') is not null then l else l||jsonb_build_object('imageUrl',i.listing->'imageUrl') end order by n)
        from jsonb_array_elements(o.source->'lines') with ordinality line(l,n)
        left join public.ebay_cached_listings i on i.workspace_id=o.workspace_id and i.environment=o.environment and i.external_account_id=o.external_account_id and i.listing_id=l->>'listingId'), '[]'::jsonb)) enriched
      from public.ebay_cached_orders o where workspace_id=p_workspace_id and environment=p_environment and external_account_id=v_connection.external_account_id order by created_at desc,order_id limit 50 offset (p_page-1)*50
    ) t;
  end if;
  return jsonb_build_object('workspaceId',p_workspace_id,'connectionId',p_connection_id,'items',v_items,'total',v_total,
    'nextPage',case when p_page*(case when p_kind='orders' then 50 else 200 end)<v_total then p_page+1 else null end,
    'sync',jsonb_build_object('status',case when v_scan.last_error is not null then 'error' when v_scan.window_to is not null then 'syncing' when v_scan.completed_at is null then 'pending' else 'ready' end,
      'lastCompletedAt',v_scan.completed_at,'lastError',v_scan.last_error));
end;
$function$;

CREATE OR REPLACE FUNCTION public.ebay_cache_refresh (
  p_workspace_id  uuid,
  p_connection_id uuid,
  p_environment   text,
  p_kind          text
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_account text;
begin
  select c.external_account_id into v_account from public.ebay_connections c
    where c.id=p_connection_id and c.workspace_id=p_workspace_id and c.environment=p_environment and c.user_id=public.team_ebay_seller(p_workspace_id) and c.status='connected';
  if not found or not public.ebay_cache_can_read(p_workspace_id,p_environment,v_account)
    then raise exception 'Privater Kontozugriff verweigert' using errcode='42501'; end if;
  if p_kind is null or p_kind not in ('orders','listings') then raise exception 'Ungültige Cachequelle' using errcode='22023'; end if;
  -- Nur den Zeitplan vorziehen; Daten, Cursor und vorhandene Wartezeiten eines Fehlers bleiben erhalten.
  update public.ebay_cache_scans set next_due_at=least(next_due_at,clock_timestamp())
    where workspace_id=p_workspace_id and environment=p_environment and external_account_id=v_account and kind=p_kind and last_error is null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.ebay_can_connect (
  p_workspace_id uuid
)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SET search_path TO ''
  AS $function$
  select coalesce(public.team_role(p_workspace_id) in ('owner','admin'),false);
$function$;

CREATE OR REPLACE FUNCTION public.ebay_complete_authorization (
  p_connection_id       uuid,
  p_version             bigint,
  p_external_account_id text,
  p_username            text,
  p_encrypted_tokens    text
)
  RETURNS boolean
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
declare v_connection public.ebay_connections;
begin
  select * into v_connection from public.ebay_connections where id = p_connection_id
    and authorization_version = p_version and status = 'needs_login' for update;
  if not found or not exists (select 1 from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
    where m.workspace_id = v_connection.workspace_id and m.user_id = v_connection.user_id and m.role in ('owner','admin') and w.archived_at is null)
  then return false; end if;
  if p_external_account_id is null or char_length(p_external_account_id) not between 1 and 256
    or p_encrypted_tokens is null or p_encrypted_tokens = '' then raise exception 'Ungültige Kontoverbindung' using errcode = '22023'; end if;
  insert into public.ebay_credentials (id,encrypted_tokens) values (p_connection_id,p_encrypted_tokens)
    on conflict (id) do update set encrypted_tokens = excluded.encrypted_tokens, updated_at = now();
  update public.ebay_connections set status = 'connected', external_account_id = p_external_account_id,
    username = left(p_username,120), updated_at = now() where id = p_connection_id;
  return true;
end;
$function$;

CREATE OR REPLACE FUNCTION public.ebay_consume_authorization (
  p_state_hash text
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
declare v_state public.ebay_authorization_states; v_connection public.ebay_connections;
begin
  select * into v_state from public.ebay_authorization_states where state_hash = p_state_hash;
  if not found or v_state.expires_at <= now() then return null; end if;
  select * into v_connection from public.ebay_connections where id = v_state.connection_id
    and authorization_version = v_state.authorization_version for update;
  if not found or not exists (select 1 from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
    where m.workspace_id = v_connection.workspace_id and m.user_id = v_connection.user_id and m.role in ('owner','admin') and w.archived_at is null)
  then return null; end if;
  delete from public.ebay_authorization_states where id = v_state.id returning * into v_state;
  if not found then return null; end if;
  return to_jsonb(v_connection);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_number_settings (
  p_workspace_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
begin
  if (select auth.uid()) is null or not (select public.team_can_read_settings(p_workspace_id)) then
    raise exception using errcode='42501',message='Kein Zugriff auf dieses Konto.';
  end if;
  return jsonb_build_object('can_edit',(select public.can_administer_workspace(p_workspace_id)),
    'timezone',(select numbering_timezone from public.workspaces where id=p_workspace_id),
    'series',coalesce((select jsonb_agg(to_jsonb(s) order by s.entity_type) from public.number_series s where s.workspace_id=p_workspace_id),'[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_team_overview (
  p_workspace_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.get_workspace_company_settings (
  p_workspace_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare
  v_profile public.workspace_company_profiles;
  v_tax_mode text;
begin
  if (select auth.uid()) is null
    or p_workspace_id is null
    or not (select public.team_can_read_settings(p_workspace_id)) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;

  select * into v_profile
  from public.workspace_company_profiles
  where workspace_id = p_workspace_id;

  if not found then
    raise exception using errcode = '55000', message = 'Unternehmensprofil fehlt.';
  end if;

  select tax_mode into v_tax_mode
  from public.workspaces
  where id = p_workspace_id;

  return pg_catalog.jsonb_build_object(
    'profile', to_jsonb(v_profile),
    'tax_mode', v_tax_mode,
    'can_edit', (select public.can_administer_workspace(p_workspace_id))
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.guard_accountant_writes()
  RETURNS void
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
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
end $function$;

CREATE FUNCTION public.guard_team_changes()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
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
$function$;

REVOKE ALL ON FUNCTION public.guard_team_changes() FROM PUBLIC;

GRANT ALL ON FUNCTION public.guard_team_changes() TO service_role;

CREATE FUNCTION public.invite_team_user (
  p_workspace_id uuid,
  p_query        text,
  p_user_id      uuid,
  p_role         text,
  p_team_role_id bigint
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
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
$function$;

REVOKE ALL ON FUNCTION public.invite_team_user(uuid, text, uuid, text, bigint) FROM PUBLIC;

GRANT ALL ON FUNCTION public.invite_team_user(uuid, text, uuid, text, bigint) TO authenticated;

GRANT ALL ON FUNCTION public.invite_team_user(uuid, text, uuid, text, bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.kleinanzeigen_read_accounts (
  p_workspace_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_accounts jsonb; v_now timestamptz;
begin
 if not public.team_has_permission(p_workspace_id,'kleinanzeigen') then return jsonb_build_object('workspaceId',p_workspace_id,'canManage',false,'accounts','[]'::jsonb); end if;
 if not (public.marketplace_sync_authorization_valid(p_workspace_id,(select auth.uid())) or public.team_role(p_workspace_id)='member') or not public.marketplace_local_extension_user_valid((select auth.uid())) then raise exception 'Kein Zugriff auf diese Konten.' using errcode='42501'; end if;
 v_now:=clock_timestamp();
 select coalesce(jsonb_agg(jsonb_build_object(
  'workspaceId',c.workspace_id,'connectionId',c.id::text,'externalAccountId',c.external_account_id,'displayName',c.display_name,'accountType',c.account_type,'status',c.status,'lastSyncedAt',c.last_synced_at,
  'listingCount',case when c.last_synced_at is null then null else s.listing_count end,
  'activeCount',case when c.last_synced_at is null or s.unknown_count>0 then null else s.active_count end,
  'quota',case when c.quota_used is null then null else jsonb_build_object('used',c.quota_used,'observedAt',c.quota_observed_at,'source','account_settings') end,
  'localGrant',case when g.id is null then null else jsonb_build_object('active',g.revoked_at is null and g.expires_at>v_now and c.status<>'disconnected' and public.marketplace_sync_authorization_valid(c.workspace_id,g.approved_by) and public.marketplace_local_extension_user_valid(g.approved_by),'canPublish',g.can_publish,'generation',g.grant_generation,'expiresAt',g.expires_at) end,
  'sync',case when r.id is null then null else jsonb_build_object('runId',r.id::text,'state',case when r.state in ('queued','reading') and r.lease_until<=v_now then 'failed' else r.state end,'errorCode',case when r.state in ('queued','reading') and r.lease_until<=v_now then 'interrupted' else r.error_code end,'pageCount',(select count(*) from jsonb_object_keys(r.accepted_pages)),'requestedAt',r.requested_at,'completedAt',r.completed_at) end
 ) order by c.created_at,c.id),'[]'::jsonb) into v_accounts
 from public.kleinanzeigen_connections c
 left join public.kleinanzeigen_local_grants g on g.workspace_id=c.workspace_id and g.connection_id=c.id
 left join lateral (select count(*) filter(where p.available)::integer as listing_count,count(*) filter(where p.available and p.state='active')::integer as active_count,count(*) filter(where p.available and p.state='unknown')::integer as unknown_count from public.kleinanzeigen_publications p where p.workspace_id=c.workspace_id and p.connection_id=c.id) s on true
 left join lateral (select * from public.kleinanzeigen_sync_runs sr where sr.workspace_id=c.workspace_id and sr.connection_id=c.id order by sr.id desc limit 1) r on true
 where c.workspace_id=p_workspace_id;
 return jsonb_build_object('workspaceId',p_workspace_id,'canManage',true,'accounts',v_accounts);
end;
$function$;

CREATE OR REPLACE FUNCTION public.kleinanzeigen_read_publications (
  p_workspace_id  uuid,
  p_connection_id bigint,
  p_limit         integer                  DEFAULT 25,
  p_state         text                     DEFAULT 'all'::text,
  p_search        text                     DEFAULT ''::text,
  p_after_id      bigint                   DEFAULT NULL::bigint,
  p_snapshot_at   timestamp with time zone DEFAULT NULL::timestamp WITH time zone
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SET search_path TO ''
  AS $function$
declare v_connection public.kleinanzeigen_connections; v_snapshot timestamptz; v_rows jsonb; v_next text; v_count integer;
begin
 if not public.team_has_permission(p_workspace_id,'kleinanzeigen') then raise exception 'Kein Zugriff auf diese Inserate.' using errcode='42501'; end if;
 if p_limit is null or p_limit not between 1 and 100 or p_state is null or p_state not in ('all','active','ended') or p_search is null or char_length(p_search)>200 or (p_after_id is not null and (p_after_id<=0 or p_snapshot_at is null)) then raise exception 'Ungültige Inseratauswahl.' using errcode='22023'; end if;
 select * into v_connection from public.kleinanzeigen_connections where workspace_id=p_workspace_id and id=p_connection_id;
 if not found then raise exception 'Kein Zugriff auf dieses Konto.' using errcode='42501'; end if;
 select greatest(v_connection.last_synced_at,max(observed_at)) into v_snapshot from public.kleinanzeigen_publications where workspace_id=p_workspace_id and connection_id=p_connection_id;
 if p_snapshot_at is not null and p_snapshot_at is distinct from v_snapshot then raise exception 'Inseratbestand inzwischen geändert. Lade die erste Seite erneut.' using errcode='40001'; end if;
 if p_after_id is not null and not exists(select 1 from public.kleinanzeigen_publications where workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_after_id) then raise exception 'Cursor gehört nicht zu diesem Konto.' using errcode='22023'; end if;
 select count(*)::integer into v_count from public.kleinanzeigen_publications p where p.workspace_id=p_workspace_id and p.connection_id=p_connection_id
  and ((p_state='ended' and not p.available) or (p_state<>'ended' and p.available and (p_state='all' or p.state='active')))
  and position(lower(btrim(p_search)) in lower(p.title))>0;
 select coalesce(jsonb_agg(jsonb_build_object('publicationId',p.id::text,'externalId',p.external_id,'title',p.title,'url',p.url,'state',p.state,'available',p.available,'publishedAt',p.published_at,'publishedOn',p.published_on,'priceCents',p.price_cents,'currency',p.currency,'imageUrl',p.image_url,'observedAt',p.observed_at) order by p.id desc),'[]'::jsonb) into v_rows
 from (select * from public.kleinanzeigen_publications p where p.workspace_id=p_workspace_id and p.connection_id=p_connection_id
  and ((p_state='ended' and not p.available) or (p_state<>'ended' and p.available and (p_state='all' or p.state='active')))
  and position(lower(btrim(p_search)) in lower(p.title))>0 and (p_after_id is null or p.id<p_after_id) order by p.id desc limit p_limit+1) p;
 if jsonb_array_length(v_rows)>p_limit then v_next:=(v_rows->(p_limit-1))->>'publicationId';v_rows:=v_rows-p_limit; end if;
 return jsonb_build_object('workspaceId',p_workspace_id,'connectionId',p_connection_id::text,'snapshotAt',v_snapshot,'items',v_rows,'total',case when v_connection.last_synced_at is null then null else v_count end,'nextId',v_next,'completeness',case when v_connection.last_synced_at is not null then 'complete' when jsonb_array_length(v_rows)>0 then 'partial' else 'unknown' end);
end;
$function$;

CREATE FUNCTION public.list_my_workspace_access()
  RETURNS TABLE (
    workspace_id   uuid,
    access_status  text,
    ends_at        timestamp with time zone,
    server_time    timestamp with time zone,
    member_role    text,
    owner_name     text,
    workspace_name text,
    archived       boolean,
    permissions    text[],
    role_name      text
  )
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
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
$function$;

REVOKE ALL ON FUNCTION public.list_my_workspace_access() FROM PUBLIC;

GRANT ALL ON FUNCTION public.list_my_workspace_access() TO authenticated;

GRANT ALL ON FUNCTION public.list_my_workspace_access() TO service_role;

CREATE FUNCTION public.list_team_notifications()
  RETURNS TABLE (
    id           bigint,
    workspace_id uuid,
    marketplace  text,
    category     text,
    title        text,
    created_at   timestamp with time zone,
    read         boolean
  )
  LANGUAGE sql
  STABLE
  SET search_path TO ''
  AS $function$
  select n.id,m.workspace_id,n.marketplace,n.category,n.title,n.created_at,n.read
    from public.workspace_members m cross join lateral (
      select * from public.team_notifications where member_id=m.id order by created_at desc,id desc limit 50
    ) n where m.user_id=(select auth.uid()) order by n.created_at desc,n.id desc;
$function$;

REVOKE ALL ON FUNCTION public.list_team_notifications() FROM PUBLIC;

GRANT ALL ON FUNCTION public.list_team_notifications() TO authenticated;

GRANT ALL ON FUNCTION public.list_team_notifications() TO service_role;

CREATE OR REPLACE FUNCTION public.marketplace_account_action_authorized (
  p_action public.marketplace_account_actions
)
  RETURNS boolean
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
declare v_connection public.marketplace_connections;
begin
  if p_action.ai_connection_id is not null and (p_action.kind<>'price_save' or not public.ai_connection_execution_valid(
    p_action.ai_connection_id,p_action.requested_by,p_action.workspace_id,p_action.connection_id)) then return false; end if;
  if not (public.marketplace_account_action_user_authorized(p_action.workspace_id,p_action.requested_by)
           or public.team_action_allowed(p_action.workspace_id,p_action.requested_by,p_action.kind)) then return false; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_action.workspace_id and id=p_action.connection_id and marketplace='vinted' for share;
  if not found then return false; end if;
  if p_action.kind='cloud_session_open' then
    return v_connection.execution_mode='cloud' and v_connection.status not in ('paused','blocked')
      and v_connection.browser_dialog_id=(p_action.payload->>'dialogId')::uuid and v_connection.browser_dialog_user_id=p_action.requested_by
      and v_connection.browser_presence_expires_at>clock_timestamp() and exists(select 1 from public.marketplace_browser_profiles
        where workspace_id=p_action.workspace_id and connection_id=p_action.connection_id and provider_profile_id=p_action.provider_profile_id);
  end if;
  if p_action.kind='cloud_setup_open' then
    return exists(select 1 from public.marketplace_cloud_setups setup where setup.public_id=(p_action.payload->>'setupId')::uuid
      and setup.workspace_id=p_action.workspace_id and setup.connection_id=p_action.connection_id and setup.requested_by=p_action.requested_by
      and setup.state in ('login','verified') and setup.expires_at>clock_timestamp() and setup.provider_profile_id=p_action.provider_profile_id
      and setup.browser_dialog_id=(p_action.payload->>'dialogId')::uuid and setup.browser_presence_expires_at>clock_timestamp());
  end if;
  if v_connection.account_banned and p_action.kind not in ('conversations_read','outcome_reconcile') then
    return false;
  end if;
  if v_connection.execution_mode<>'cloud' or v_connection.status not in ('connected','needs_login','paused') or v_connection.external_account_id is distinct from p_action.external_account_id
    or not public.marketplace_cloud_network_valid(p_action.workspace_id,p_action.connection_id)
    or not exists(select 1 from public.marketplace_browser_profiles where workspace_id=p_action.workspace_id and connection_id=p_action.connection_id and provider_profile_id=p_action.provider_profile_id) then return false; end if;
  if p_action.entry_id is not null and not exists(select 1 from public.marketplace_account_entries where workspace_id=p_action.workspace_id and connection_id=p_action.connection_id
      and id=p_action.entry_id and kind=p_action.entry_kind and external_id=p_action.external_id) then return false; end if;
  if p_action.kind='listing_content_read' and p_action.payload ? 'saleItemId' and not exists(
    select 1 from public.marketplace_account_entries where workspace_id=p_action.workspace_id and connection_id=p_action.connection_id
      and id=p_action.entry_id and kind='sale' and external_id=p_action.external_id
      and body->'itemIds' ? (p_action.payload->>'saleItemId') and coalesce(body->>'saleState','')<>'relisted'
      and (not body ? 'sellerId' or body->>'sellerId'=p_action.external_account_id)
  ) then return false; end if;
  return true;
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_account_action_enqueue (
  p_workspace_id  uuid,
  p_connection_id uuid,
  p_request_id    uuid,
  p_kind          text,
  p_payload       jsonb
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_action public.marketplace_account_actions; v_connection public.marketplace_connections; v_entry public.marketplace_account_entries;
  v_setup public.marketplace_cloud_setups; v_parent public.marketplace_account_actions; v_profile text; v_hash text; v_entry_kind text; v_entry_id uuid; v_write boolean; v_resource text; v_allowed text[];
begin
  if not (public.marketplace_can_manage_cloud(p_workspace_id) or public.team_action_allowed(p_workspace_id,(select auth.uid()),p_kind)) or not public.workspace_access_is_valid(p_workspace_id)
    or not exists(select 1 from auth.users where id=(select auth.uid()) and not is_anonymous) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_request_id is null or p_kind is null or p_kind not in ('profile_details_read','profile_details_save','profile_cities_read','profile_edit_read','profile_edit_save','listing_category_read','listing_content_read','listing_content_save','listing_edit_read','listing_edit_save','listing_edit_intent','listing_delete','price_save','conversations_read','shipping_label_request','outcome_reconcile','cloud_setup_open','cloud_session_open')
    or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>1048576
    or p_payload ?| array['workspaceId','connectionId','requestId','userId','userAccessToken','accessToken','authorization','cookie','cookies'] then raise exception 'Ungültiger Cloudauftrag' using errcode='22023'; end if;
  v_allowed:=case p_kind
    when 'price_save' then array['entryId','expectedPriceCents','priceCents']
    when 'listing_delete' then array['entryId']
    when 'listing_edit_read' then array['entryId']
    when 'listing_content_read' then array['entryId','saleItemId']
    when 'listing_edit_save' then array['entryId','fields']
    when 'listing_edit_intent' then array['entryId','intent']
    when 'listing_content_save' then array['entryId','base','content','photos']
    when 'listing_category_read' then array['categoryId','categoryLabel']
    when 'conversations_read' then array['conversationId']
    when 'shipping_label_request' then array['saleId']
    when 'profile_details_save' then array['changes','expected']
    when 'profile_edit_save' then array['about','expectedAbout']
    when 'profile_cities_read' then array['query']
    when 'outcome_reconcile' then array['actionId']
    when 'cloud_setup_open' then array['setupId','dialogId']
    when 'cloud_session_open' then array['dialogId']
    else array[]::text[] end;
  if exists(select 1 from jsonb_object_keys(p_payload) field where not field=any(v_allowed)) then raise exception 'Ungültige Auftragsfelder' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(91731,1);
  v_hash:=encode(extensions.digest(convert_to(jsonb_build_array(p_kind,p_payload)::text,'utf8'),'sha256'),'hex');
  select * into v_action from public.marketplace_account_actions where workspace_id=p_workspace_id and connection_id=p_connection_id and request_id=p_request_id;
  if found then
    if v_action.requested_by<>(select auth.uid()) or v_action.kind<>p_kind or v_action.request_hash<>v_hash then raise exception 'Anfragekennung bereits mit anderem Inhalt verwendet' using errcode='23505'; end if;
    return jsonb_build_object('action',public.marketplace_account_action_public(v_action));
  end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if (select count(*) from public.marketplace_account_actions where workspace_id=p_workspace_id and connection_id=p_connection_id and state='queued')>=50 then
    raise exception 'Für dieses Konto warten bereits 50 Aktionen. Warte, bis eine ausgeführt oder abgebrochen wurde.' using errcode='P0001',detail='account_action_queue_full';
  end if;
  v_write:=p_kind in ('profile_details_save','profile_edit_save','listing_content_save','listing_edit_save','listing_edit_intent','listing_delete','price_save','shipping_label_request');
  if p_kind='cloud_setup_open' then
    if (select count(*) from jsonb_object_keys(p_payload))<>2 or not (p_payload ?& array['setupId','dialogId']) then raise exception 'Ungültiger Einrichtungsauftrag' using errcode='22023'; end if;
    select * into v_setup from public.marketplace_cloud_setups where public_id=(p_payload->>'setupId')::uuid and workspace_id=p_workspace_id and connection_id=p_connection_id and requested_by=(select auth.uid());
    if not found or v_setup.state not in ('login','verified') or v_setup.browser_dialog_id is distinct from (p_payload->>'dialogId')::uuid or v_setup.browser_presence_expires_at is null or v_setup.browser_presence_expires_at<=clock_timestamp() then raise exception 'Einrichtungsdialog ist nicht verbunden' using errcode='22023'; end if;
    v_profile:=v_setup.provider_profile_id;
  elsif p_kind='cloud_session_open' then
    if v_connection.execution_mode<>'cloud' or v_connection.status in ('paused','blocked') or v_connection.browser_dialog_id is distinct from (p_payload->>'dialogId')::uuid
      or v_connection.browser_dialog_user_id is distinct from (select auth.uid()) or v_connection.browser_presence_expires_at is null or v_connection.browser_presence_expires_at<=clock_timestamp() then
      raise exception 'Anmeldedialog ist nicht verbunden' using errcode='22023'; end if;
    select provider_profile_id into v_profile from public.marketplace_browser_profiles where workspace_id=p_workspace_id and connection_id=p_connection_id;
  else
    if v_connection.execution_mode<>'cloud' or v_connection.status<>'connected' or v_connection.external_account_id is null then raise exception 'Konto ist nicht verbunden' using errcode='22023'; end if;
    if v_connection.account_banned and p_kind not in ('conversations_read','outcome_reconcile') then
      raise exception 'Dieses Vinted-Konto ist bei Vinted gesperrt.' using errcode='42501';
    end if;
    select provider_profile_id into v_profile from public.marketplace_browser_profiles where workspace_id=p_workspace_id and connection_id=p_connection_id;
    if p_kind like 'listing_%' and p_kind<>'listing_category_read' or p_kind='price_save' then
      v_entry_kind:=case when p_kind='listing_content_read' and p_payload ? 'saleItemId' then 'sale' else 'publication' end; v_entry_id:=(p_payload->>'entryId')::uuid;
    elsif p_kind='conversations_read' then v_entry_kind:='conversation'; v_entry_id:=(p_payload->>'conversationId')::uuid;
    elsif p_kind='shipping_label_request' then v_entry_kind:='sale'; v_entry_id:=(p_payload->>'saleId')::uuid;
    elsif p_kind like 'profile_%' or p_kind='listing_category_read' then v_entry_kind:='profile';
    elsif p_kind='outcome_reconcile' then
      select * into v_parent from public.marketplace_account_actions where public_id=(p_payload->>'actionId')::uuid and workspace_id=p_workspace_id and connection_id=p_connection_id;
      if not found or v_parent.state<>'outcome_unknown' or v_parent.external_account_id is distinct from v_connection.external_account_id then raise exception 'Kein passendes ungeklärtes Ergebnis' using errcode='22023'; end if;
      update public.marketplace_account_actions set state='cancelled',error_code='superseded',finished_at=clock_timestamp(),updated_at=clock_timestamp()
        where reconciliation_action_id=v_parent.public_id and state='queued' and not_before>clock_timestamp();
    end if;
    if v_entry_kind is not null then
      select * into v_entry from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id and kind=v_entry_kind
        and ((v_entry_id is not null and id=v_entry_id) or (v_entry_id is null and v_entry_kind='profile' and external_id=v_connection.external_account_id));
      if not found or v_entry.external_id !~ '^[1-9][0-9]{0,31}$' then raise exception 'Kontoeintrag ist nicht verfügbar' using errcode='22023'; end if;
    end if;
    if p_kind='listing_content_read' and p_payload ? 'saleItemId' and (
      jsonb_typeof(p_payload->'saleItemId') is distinct from 'string' or p_payload->>'saleItemId' !~ '^[1-9][0-9]{0,31}$'
      or not coalesce(v_entry.body->'itemIds' ? (p_payload->>'saleItemId'),false)
      or v_entry.body->>'saleState'='relisted'
      or (v_entry.body ? 'sellerId' and v_entry.body->>'sellerId' is distinct from v_connection.external_account_id)
    ) then raise exception 'Artikel gehört nicht zum Verkauf' using errcode='22023'; end if;
    if p_kind='price_save' and (jsonb_typeof(p_payload->'priceCents') is distinct from 'number' or (p_payload->>'priceCents')::numeric not between 1 and 100000000 or (p_payload->>'priceCents')::numeric<>trunc((p_payload->>'priceCents')::numeric)
      or jsonb_typeof(p_payload->'expectedPriceCents') is distinct from 'number') then raise exception 'Ungültiger Preisauftrag' using errcode='22023'; end if;
    if p_kind='listing_category_read' and (jsonb_typeof(p_payload->'categoryId') is distinct from 'number' or (p_payload->>'categoryId')::numeric not between 1 and 2147483647) then raise exception 'Ungültige Kategorie' using errcode='22023'; end if;
    if p_kind='profile_cities_read' and (jsonb_typeof(p_payload->'query') is distinct from 'string' or char_length(btrim(p_payload->>'query')) not between 2 and 80) then raise exception 'Ungültige Stadtsuche' using errcode='22023'; end if;
    if p_kind='profile_edit_save' and (jsonb_typeof(p_payload->'about') is distinct from 'string' or char_length(p_payload->>'about')>2000) then raise exception 'Ungültiger Profiltext' using errcode='22023'; end if;
    if p_kind='profile_details_save' and (jsonb_typeof(p_payload->'changes') is distinct from 'object' or jsonb_typeof(p_payload->'expected') is distinct from 'object') then raise exception 'Ungültige Profiländerung' using errcode='22023'; end if;
    if p_kind='listing_edit_save' and jsonb_typeof(p_payload->'fields') is distinct from 'object' then raise exception 'Ungültige Inseratänderung' using errcode='22023'; end if;
    if p_kind='listing_edit_intent' and jsonb_typeof(p_payload->'intent') is distinct from 'object' then raise exception 'Ungültige Inseratänderung' using errcode='22023'; end if;
    if p_kind='listing_content_save' and (not public.marketplace_listing_content_valid(p_payload->'base') or not public.marketplace_listing_content_valid(p_payload->'content')) then raise exception 'Ungültige Inseratangaben' using errcode='22023'; end if;
    if v_write then v_resource:=case v_entry_kind when 'publication' then 'listing:'||v_entry.external_id when 'sale' then 'shipping_label:'||v_entry.external_id else 'profile:'||v_connection.external_account_id end; end if;
  end if;
  if v_profile is null then raise exception 'Browserprofil fehlt' using errcode='22023'; end if;
  insert into public.marketplace_account_actions(workspace_id,connection_id,requested_by,request_id,request_hash,kind,payload,external_account_id,provider_profile_id,entry_id,entry_kind,external_id,resource_key,title,is_write,reconciliation_action_id)
    values(p_workspace_id,p_connection_id,(select auth.uid()),p_request_id,v_hash,p_kind,p_payload,v_connection.external_account_id,v_profile,v_entry.id,v_entry_kind,v_entry.external_id,v_resource,left(v_entry.body->>'title',500),v_write,v_parent.public_id) returning * into v_action;
  return jsonb_build_object('action',public.marketplace_account_action_public(v_action));
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_account_action_find (
  p_workspace_id  uuid,
  p_connection_id uuid,
  p_request_id    uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_action public.marketplace_account_actions;
begin
  if not (public.marketplace_can_manage_cloud(p_workspace_id) or public.team_cloud_seller(p_workspace_id,(select auth.uid()))) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_action from public.marketplace_account_actions where workspace_id=p_workspace_id and connection_id=p_connection_id and request_id=p_request_id and requested_by=(select auth.uid());
  return jsonb_build_object('action',case when found then public.marketplace_account_action_public(v_action) else null end);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_account_action_read (
  p_workspace_id  uuid,
  p_connection_id uuid,
  p_action_id     uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_action public.marketplace_account_actions;
begin
  if not (public.marketplace_can_manage_cloud(p_workspace_id) or public.team_cloud_seller(p_workspace_id,(select auth.uid()))) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_action from public.marketplace_account_actions where workspace_id=p_workspace_id and connection_id=p_connection_id and public_id=p_action_id;
  if not found or not (public.marketplace_can_manage_cloud(p_workspace_id) or public.team_action_allowed(p_workspace_id,(select auth.uid()),v_action.kind)) then raise exception 'Auftrag nicht gefunden' using errcode='22023'; end if;
  return jsonb_build_object('action',public.marketplace_account_action_public(v_action));
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_account_actions_read (
  p_workspace_id  uuid,
  p_connection_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_actions jsonb;
begin
  if not (public.marketplace_can_manage_cloud(p_workspace_id) or public.team_cloud_seller(p_workspace_id,(select auth.uid()))) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  with selected as (
    select action from public.marketplace_account_actions action
      where action.workspace_id=p_workspace_id and action.connection_id=p_connection_id and action.history_purged_at is null
        and (public.marketplace_can_manage_cloud(p_workspace_id) or public.team_action_allowed(p_workspace_id,(select auth.uid()),action.kind))
        and action.state in ('queued','running','outcome_unknown')
    union all
    (select action from public.marketplace_account_actions action
      where action.workspace_id=p_workspace_id and action.connection_id=p_connection_id and action.history_purged_at is null
        and (public.marketplace_can_manage_cloud(p_workspace_id) or public.team_action_allowed(p_workspace_id,(select auth.uid()),action.kind))
        and action.state in ('succeeded','failed','cancelled')
      order by action.updated_at desc,action.id desc limit 10)
  )
  -- Fachresultate vor dem JSON-Aufbau ersetzen; der Einzelabruf bleibt vollständig.
  select coalesce(jsonb_agg(public.marketplace_account_action_public(jsonb_populate_record(selected.action,
      jsonb_build_object('result',case when (selected.action).state='failed' and (selected.action).result->>'status'='conflict'
        then jsonb_build_object('status','conflict') else null end))) order by (selected.action).queue_order),'[]'::jsonb) into v_actions
    from selected;
  return jsonb_build_object('actions',v_actions);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_browser_job_ready (
  p_kind   text,
  p_job_id text
)
  RETURNS boolean
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
begin
  case p_kind
  when 'account_action' then return exists(select 1 from public.marketplace_account_actions a where public_id=p_job_id::uuid and state='queued'
    and (a.not_before is null or a.not_before<=clock_timestamp()) and public.marketplace_account_action_authorized(a) and (kind in ('cloud_setup_open','cloud_session_open') or exists(select 1 from public.marketplace_connections c where c.workspace_id=a.workspace_id and c.id=a.connection_id and c.status='connected'))
    and (kind in ('outcome_reconcile','cloud_setup_open','cloud_session_open') or public.marketplace_cloud_write_available(workspace_id,connection_id)));
  when 'sync' then return exists(select 1 from public.marketplace_operations o join public.marketplace_connections c on c.workspace_id=o.workspace_id and c.id=o.connection_id
    left join public.marketplace_sync_schedules s on s.id=o.schedule_id
    where o.id=p_job_id::uuid and o.state='queued' and o.authorization_version=1 and c.execution_mode='cloud' and c.status='connected'
      and public.marketplace_sync_authorization_valid(o.workspace_id,o.requested_by) and public.marketplace_cloud_network_valid(o.workspace_id,o.connection_id)
      and (o.authorization_kind='manual_read' or (o.authorization_kind='scheduled_read' and s.enabled and s.authorization_version=o.schedule_authorization_version and s.activated_by=o.requested_by)));
  when 'message' then return exists(select 1 from public.marketplace_local_message_outbox m where id=p_job_id::uuid and execution_mode='cloud' and state='queued'
    and public.marketplace_cloud_write_available(workspace_id,connection_id) and public.team_message_permission_valid(workspace_id,connection_id,requested_by,cloud_authorization_version));
  when 'negotiation' then return exists(select 1 from public.marketplace_negotiation_jobs j where id=p_job_id::uuid and execution_mode='cloud' and state='queued' and due_at<=clock_timestamp()
    and public.marketplace_cloud_write_available(workspace_id,connection_id) and public.marketplace_negotiation_job_valid(j));
  when 'listing' then return exists(select 1 from public.marketplace_listing_jobs j where id=p_job_id::bigint and execution_mode='cloud' and state='queued' and public.marketplace_listing_job_valid(j)
    and public.marketplace_cloud_write_available(workspace_id,connection_id) and ((j.snapshot ? 'relistExternalId' and j.relist_publish_at is null)
      or public.marketplace_listing_job_timing(coalesce(j.relist_publish_at,j.scheduled_at),j.late_policy,clock_timestamp())='due'));
  -- Manuelle Aufträge aus dem Chat-Entwurf warten weder auf die Automatik-Verzögerung noch auf den Abgleichsplan.
  when 'favorite_message','favorite_offer' then return exists(select 1 from public.marketplace_favorite_message_events e left join public.marketplace_favorite_message_settings settings using(workspace_id,connection_id)
    left join public.marketplace_sync_schedules schedule using(workspace_id,connection_id)
    where e.id=p_job_id::uuid and e.execution_mode='cloud'
      and (e.origin='manual' or (schedule.enabled and schedule.paused_reason is null and (schedule.retry_after is null or schedule.retry_after<=clock_timestamp())))
      and public.marketplace_cloud_write_available(e.workspace_id,e.connection_id) and public.marketplace_cloud_favorite_event_authorized(e)
      and ((p_kind='favorite_offer' and e.state='sent' and e.offer_state='pending') or (p_kind='favorite_message' and e.state='queued'
        and (e.origin='manual' or e.event_at+make_interval(mins=>(settings.config->>'delayMinutes')::integer)<=clock_timestamp()))));
  else return false;
  end case;
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_browser_prepare_work (
  p_worker_id         uuid,
  p_worker_epoch      bigint,
  p_include_scheduled boolean
)
  RETURNS void
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
begin
  perform public.marketplace_account_actions_recover(p_worker_id,p_worker_epoch);
  perform public.marketplace_account_actions_purge_history();
  if p_include_scheduled then perform public.marketplace_sync_prepare_scheduled(); end if;
  perform public.marketplace_expire_cloud_listing_attempts();
  update public.marketplace_local_message_outbox m set state='outcome_unknown',error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='cloud' and state='sending' and (lease_expires_at<=clock_timestamp() or exists(select 1 from public.marketplace_browser_sessions where public_id=m.cloud_browser_session_id and state='closed'));
  update public.marketplace_local_message_outbox m set state='queued',claim_token=null,lease_expires_at=null,cloud_browser_session_id=null,cloud_worker_id=null,cloud_worker_epoch=null,cloud_runner_id=null,updated_at=clock_timestamp()
    where execution_mode='cloud' and state='claimed' and exists(select 1 from public.marketplace_browser_sessions where public_id=m.cloud_browser_session_id and state='closed');
  update public.marketplace_local_message_outbox m set state='cancelled',error_code='authorization_expired',updated_at=clock_timestamp()
    where execution_mode='cloud' and state in ('queued','claimed') and not public.team_message_permission_valid(workspace_id,connection_id,requested_by,cloud_authorization_version);
  update public.marketplace_negotiation_jobs j set state='outcome_unknown',error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='cloud' and state='sending' and (lease_expires_at<=clock_timestamp() or exists(select 1 from public.marketplace_browser_sessions where public_id=j.cloud_browser_session_id and state='closed'));
  update public.marketplace_negotiation_jobs j set state='queued',claim_token=null,lease_expires_at=null,cloud_browser_session_id=null,cloud_worker_id=null,cloud_worker_epoch=null,cloud_runner_id=null,updated_at=clock_timestamp()
    where execution_mode='cloud' and state='claimed' and exists(select 1 from public.marketplace_browser_sessions where public_id=j.cloud_browser_session_id and state='closed');
  update public.marketplace_favorite_message_events e set state='outcome_unknown',error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='cloud' and state='sending' and (lease_expires_at<=clock_timestamp() or exists(select 1 from public.marketplace_browser_sessions where public_id=e.cloud_browser_session_id and state='closed'));
  update public.marketplace_favorite_message_events e set offer_state='outcome_unknown',offer_error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='cloud' and offer_state='sending' and (lease_expires_at<=clock_timestamp() or exists(select 1 from public.marketplace_browser_sessions where public_id=e.cloud_browser_session_id and state='closed'));
  update public.marketplace_favorite_message_events e set state=case when state='claimed' then 'queued' else state end,offer_state=case when offer_state='claimed' then 'pending' else offer_state end,
    claim_token=null,lease_expires_at=null,cloud_browser_session_id=null,cloud_worker_id=null,cloud_worker_epoch=null,cloud_runner_id=null,updated_at=clock_timestamp()
    where execution_mode='cloud' and (state='claimed' or offer_state='claimed') and exists(select 1 from public.marketplace_browser_sessions where public_id=e.cloud_browser_session_id and state='closed');
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_cancel_invalid_cloud_messages()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
begin
  perform pg_advisory_xact_lock(91731,1);
  update public.marketplace_local_message_outbox message set state='cancelled',error_code='authorization_expired',updated_at=clock_timestamp()
    where message.workspace_id=old.workspace_id and message.connection_id=old.connection_id and message.execution_mode='cloud' and message.state in ('queued','claimed')
      and not public.team_message_permission_valid(message.workspace_id,message.connection_id,message.requested_by,message.cloud_authorization_version);
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_cancel_listing_job (
  p_job_id           text,
  p_expected_version bigint
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_job public.marketplace_listing_jobs;
begin
  perform pg_advisory_xact_lock(91731,1);
  select * into v_job from public.marketplace_listing_jobs where id=p_job_id::bigint;
  if not found then raise exception 'Kein Zugriff auf diesen Inseratauftrag.' using errcode='42501'; end if;
  perform public.team_lock_listing_workspace(v_job.workspace_id);
  select * into v_job from public.marketplace_listing_jobs where id=p_job_id::bigint for update;
  if p_expected_version is null or v_job.version<>p_expected_version then raise exception 'Der Auftrag wurde inzwischen geändert.' using errcode='40001'; end if;
  -- Vor bestätigter Löschung beendete Fehlversuche dürfen die echte Anzeige freigeben.
  if v_job.state not in ('queued','paused') and not (
    v_job.state='failed' and v_job.action='publish' and v_job.execution_mode='cloud'
    and v_job.snapshot ? 'relistExternalId' and v_job.external_id is null
    and not exists(select 1 from public.marketplace_listing_drafts draft
      where draft.id=v_job.draft_id and draft.relist_deleted_at is not null)
  ) then raise exception 'Dieser Auftrag kann nicht mehr sicher abgebrochen werden.' using errcode='22023'; end if;
  update public.marketplace_listing_jobs set state='cancelled',version=version+1,updated_at=clock_timestamp() where id=v_job.id returning * into v_job;
  return public.marketplace_listing_job_document(v_job);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_cloud_message_check (
  p_workspace_id  uuid,
  p_connection_id uuid,
  p_message_id    uuid,
  p_claim_token   uuid,
  p_worker_id     uuid,
  p_worker_epoch  bigint
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
declare v_message public.marketplace_local_message_outbox; v_session public.marketplace_browser_sessions;
  v_inactive jsonb:='{"active":false,"sessionId":null,"expiresAt":null,"absoluteExpiresAt":null}';
begin
  perform pg_advisory_xact_lock(91731,1);
  perform 1 from public.marketplace_worker_runtime where id=1 and worker_id=p_worker_id and worker_epoch=p_worker_epoch and expires_at>clock_timestamp() for update;
  if not found then return v_inactive; end if;
  select * into v_message from public.marketplace_local_message_outbox where workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_message_id
    and execution_mode='cloud' and claim_token=p_claim_token and cloud_worker_id=p_worker_id and cloud_worker_epoch=p_worker_epoch and state in ('claimed','sending') and lease_expires_at>clock_timestamp() for update;
  if not found or not public.team_message_permission_valid(p_workspace_id,p_connection_id,v_message.requested_by,v_message.cloud_authorization_version)
    or not public.marketplace_cloud_write_available(p_workspace_id,p_connection_id) then return v_inactive; end if;
  select * into v_session from public.marketplace_browser_sessions where public_id=v_message.cloud_browser_session_id and workspace_id=p_workspace_id and connection_id=p_connection_id
    and started_by=v_message.requested_by and worker_id=p_worker_id and worker_epoch=p_worker_epoch and state='active' and expires_at>clock_timestamp() and absolute_expires_at>clock_timestamp()
    and provider_profile_id=(select provider_profile_id from public.marketplace_cloud_message_permissions where workspace_id=p_workspace_id and connection_id=p_connection_id) for update;
  if not found then return v_inactive; end if;
  update public.marketplace_browser_sessions set heartbeat_at=clock_timestamp(),expires_at=least(clock_timestamp()+interval '90 seconds',absolute_expires_at) where id=v_session.id returning * into v_session;
  update public.marketplace_local_message_outbox set lease_expires_at=v_session.expires_at where id=v_message.id;
  return jsonb_build_object('active',true,'sessionId',v_session.public_id,'expiresAt',v_session.expires_at,'absoluteExpiresAt',v_session.absolute_expires_at);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_cloud_message_claim (
  p_worker_id    uuid,
  p_worker_epoch bigint,
  p_runner_id    uuid,
  p_target_id    uuid   DEFAULT NULL::uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
declare v_message public.marketplace_local_message_outbox; v_permission public.marketplace_cloud_message_permissions; v_session public.marketplace_browser_sessions; v_next jsonb;
begin
  perform pg_advisory_xact_lock(91731,1);
  if p_runner_id is null then raise exception 'Auftragskennung fehlt' using errcode='22023'; end if;
  perform 1 from public.marketplace_worker_runtime where id=1 and worker_id=p_worker_id and worker_epoch=p_worker_epoch and expires_at>clock_timestamp() for update;
  if not found then return null; end if;
  update public.marketplace_local_message_outbox set state='outcome_unknown',error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='cloud' and state='sending' and (lease_expires_at<=clock_timestamp()
      or exists(select 1 from public.marketplace_browser_sessions session where session.public_id=cloud_browser_session_id and session.state='closed'));
  -- Ein Ablauf ist keine Freigabe des physischen Profils; erst nach bestätigtem Stopp neu claimen.
  update public.marketplace_local_message_outbox message set state='queued',claim_token=null,lease_expires_at=null,cloud_browser_session_id=null,cloud_worker_id=null,cloud_worker_epoch=null,cloud_runner_id=null,updated_at=clock_timestamp()
    where message.execution_mode='cloud' and message.state='claimed'
      and exists(select 1 from public.marketplace_browser_sessions session where session.public_id=message.cloud_browser_session_id and session.state='closed');
  update public.marketplace_local_message_outbox message set state='cancelled',error_code='authorization_expired',updated_at=clock_timestamp()
    where message.execution_mode='cloud' and message.state in ('queued','claimed')
      and not public.team_message_permission_valid(message.workspace_id,message.connection_id,message.requested_by,message.cloud_authorization_version);
  if p_target_id is null then
    v_next:=public.marketplace_browser_next_work();
    if v_next is null or v_next->>'kind'<>'message' then return null; end if;
    p_target_id:=(v_next->>'jobId')::uuid;
  end if;
  if not public.marketplace_browser_job_eligible('message',p_target_id::text) then return null; end if;
  select * into v_message from public.marketplace_local_message_outbox where execution_mode='cloud' and state='queued'
    and id=p_target_id and public.marketplace_browser_slot_status(workspace_id,connection_id) is null
    and public.marketplace_cloud_write_available(workspace_id,connection_id)
    order by created_at,id limit 1 for update skip locked;
  if not found then return null; end if;
  select * into v_permission from public.marketplace_cloud_message_permissions where workspace_id=v_message.workspace_id and connection_id=v_message.connection_id for update;
  insert into public.marketplace_browser_sessions(workspace_id,connection_id,started_by,provider_profile_id,expires_at,worker_id,worker_epoch,heartbeat_at,absolute_expires_at)
    values(v_message.workspace_id,v_message.connection_id,v_message.requested_by,v_permission.provider_profile_id,clock_timestamp()+interval '90 seconds',p_worker_id,p_worker_epoch,clock_timestamp(),clock_timestamp()+interval '10 minutes') returning * into v_session;
  update public.marketplace_local_message_outbox set state='claimed',claim_token=gen_random_uuid(),lease_expires_at=v_session.expires_at,
    cloud_browser_session_id=v_session.public_id,cloud_worker_id=p_worker_id,cloud_worker_epoch=p_worker_epoch,cloud_runner_id=p_runner_id,updated_at=clock_timestamp()
    where id=v_message.id returning * into v_message;
  return jsonb_build_object('messageId',v_message.id,'claimToken',v_message.claim_token,'workspaceId',v_message.workspace_id,'connectionId',v_message.connection_id,'userId',v_message.requested_by,
    'workerId',p_worker_id,'workerEpoch',p_worker_epoch,'runnerId',p_runner_id,'authorizationVersion',v_message.cloud_authorization_version,
    'externalAccountId',v_message.external_account_id,'sessionId',v_session.public_id,'expiresAt',v_session.expires_at,'absoluteExpiresAt',v_session.absolute_expires_at,
    'command',jsonb_build_object('externalConversationId',v_message.external_conversation_id,'text',v_message.message_text,'attachment',case when v_message.attachment_name is null then null else jsonb_build_object('name',v_message.attachment_name,'mimeType',v_message.attachment_mime_type,'base64',v_message.attachment_base64) end));
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_conversation_read_version (
  p_workspace_id    uuid,
  p_connection_id   uuid,
  p_conversation_id uuid
)
  RETURNS text
  LANGUAGE sql
  STABLE
  SET search_path TO ''
  AS $function$
  -- Nachrichtenkennungen statt Abrufzeit verwenden: wiederholte Importe bleiben gelesen, neue Eingänge ändern die Version.
  select md5(jsonb_build_array(c.external_account_id,e.external_id,
    coalesce(jsonb_agg(m.external_id order by m.external_id) filter (where m.id is not null),'[]'::jsonb),
    case when count(m.id)=0 then e.body->>'sourceUpdatedAt' else null end)::text)
  from public.marketplace_account_entries e
  join public.marketplace_connections c on c.workspace_id=e.workspace_id and c.id=e.connection_id and c.marketplace='vinted'
  left join public.marketplace_account_entries m on m.workspace_id=e.workspace_id and m.connection_id=e.connection_id and m.parent_id=e.id and m.kind='message' and m.body->>'direction'='inbound'
  where e.workspace_id=p_workspace_id and e.connection_id=p_connection_id and e.id=p_conversation_id and e.kind='conversation' and public.team_can_sell(p_workspace_id)
  group by c.external_account_id,e.id;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_create_listing_draft (
  p_workspace_id      uuid,
  p_connection_id     uuid,
  p_content           jsonb,
  p_inventory_item_id uuid  DEFAULT NULL::uuid,
  p_request_id        uuid  DEFAULT gen_random_uuid()
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_draft public.marketplace_listing_drafts;
begin
  perform public.team_lock_listing_workspace(p_workspace_id);
  if not public.marketplace_listing_content_valid(p_content) then raise exception 'Ungültige Inseratangaben.' using errcode = '22023'; end if;
  if p_request_id is null then raise exception 'Die Anfragekennung fehlt.' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id::text||':'||(select auth.uid())::text||':'||p_request_id::text,460));
  select * into v_draft from public.marketplace_listing_drafts where workspace_id=p_workspace_id and created_by=(select auth.uid()) and request_id=p_request_id;
  if found then
    if v_draft.deleted_at is not null then raise exception 'Kein Zugriff auf diesen Entwurf.' using errcode='42501'; end if;
    return public.marketplace_listing_draft_document(v_draft);
  end if;
  if p_connection_id is not null and not exists (select 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted') then raise exception 'Kein Zugriff auf dieses Konto.' using errcode='42501'; end if;
  if p_inventory_item_id is not null and not exists (select 1 from public.inventory_items where workspace_id=p_workspace_id and id=p_inventory_item_id and archived_at is null) then raise exception 'Kein Zugriff auf diesen Artikel.' using errcode='42501'; end if;
  insert into public.marketplace_listing_drafts(workspace_id, connection_id, content, created_by, inventory_item_id, request_id)
  values(p_workspace_id, p_connection_id, p_content, (select auth.uid()), p_inventory_item_id,p_request_id) returning * into v_draft;
  return public.marketplace_listing_draft_document(v_draft);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_create_relisting_draft (
  p_workspace_id  uuid,
  p_connection_id uuid,
  p_content       jsonb,
  p_request_id    uuid,
  p_external_id   text
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_draft public.marketplace_listing_drafts; v_result jsonb;
begin
  perform public.team_lock_listing_workspace(p_workspace_id);
  if p_external_id is null or p_external_id !~ '^[1-9][0-9]{0,31}$' then
    raise exception 'Ungültige Relist-Quelle.' using errcode='22023';
  end if;
  if not exists(select 1 from public.marketplace_connections c where c.id=p_connection_id and c.workspace_id=p_workspace_id
    and c.marketplace='vinted' and c.execution_mode='cloud' and c.status='connected')
    or not exists(select 1 from public.marketplace_account_entries e where e.workspace_id=p_workspace_id and e.connection_id=p_connection_id
      and e.kind='publication' and e.external_id=p_external_id and e.body->>'publicationState'='active') then
    raise exception 'Wähle ein aktives eigenes Vinted-Inserat.' using errcode='42501';
  end if;
  select * into v_draft from public.marketplace_listing_drafts where workspace_id=p_workspace_id and created_by=(select auth.uid()) and request_id=p_request_id;
  if found then
    if v_draft.relist_external_id is distinct from p_external_id or v_draft.connection_id is distinct from p_connection_id then
      raise exception 'Diese Auftragskennung wurde bereits verwendet.' using errcode='23505';
    end if;
    return public.marketplace_listing_draft_document(v_draft);
  end if;
  v_result := public.marketplace_create_listing_draft(p_workspace_id,p_connection_id,p_content,null,p_request_id);
  update public.marketplace_listing_drafts set relist_external_id=p_external_id where id=(v_result->>'id')::bigint returning * into v_draft;
  return public.marketplace_listing_draft_document(v_draft);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_delete_listing_template (
  p_workspace_id      uuid,
  p_id                text,
  p_expected_revision bigint
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_template public.marketplace_listing_templates;
begin
  perform public.team_lock_listing_workspace(p_workspace_id);
  select * into v_template from public.marketplace_listing_templates where id=p_id::bigint and workspace_id=p_workspace_id for update;
  if not found then raise exception 'Kein Zugriff auf diese Vorlage.' using errcode='42501'; end if;
  if p_expected_revision is null or v_template.revision <> p_expected_revision then raise exception 'Die Vorlage wurde inzwischen geändert.' using errcode='40001'; end if;
  delete from public.marketplace_listing_templates where id=p_id::bigint;
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_discard_listing_image (
  p_image_id text
)
  RETURNS text
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_image public.marketplace_listing_images;
begin
  select * into v_image from public.marketplace_listing_images where id=p_image_id::bigint;
  if not found or v_image.created_by<>(select auth.uid()) then raise exception 'Kein Zugriff auf diesen Upload.' using errcode='42501'; end if;
  perform public.team_lock_listing_workspace(v_image.workspace_id);
  -- Gleiche Sperrreihenfolge wie Commit: erst Entwurf, dann Bild.
  perform 1 from public.marketplace_listing_drafts where id=v_image.draft_id for update;
  select * into v_image from public.marketplace_listing_images where id=p_image_id::bigint for update;
  if v_image.state='ready' then raise exception 'Bestätigte Originalfotos dürfen nicht gelöscht werden.' using errcode='22023'; end if;
  update public.marketplace_listing_images set state='abandoned' where id=p_image_id::bigint;
  return v_image.storage_path;
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_edit_relisting_plan (
  p_job_id           text,
  p_expected_version bigint,
  p_editing          boolean
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_job public.marketplace_listing_jobs;
begin
  perform pg_advisory_xact_lock(91731,1);
  select * into v_job from public.marketplace_listing_jobs where id=p_job_id::bigint;
  if not found then raise exception 'Kein Zugriff auf diesen Inseratauftrag.' using errcode='42501'; end if;
  perform public.team_lock_listing_workspace(v_job.workspace_id);
  select * into v_job from public.marketplace_listing_jobs where id=p_job_id::bigint for update;
  if v_job.version is distinct from p_expected_version then raise exception 'Der Auftrag wurde inzwischen geändert.' using errcode='40001'; end if;
  if p_editing is null or not (v_job.snapshot ? 'relistExternalId') or v_job.state not in ('queued','paused','failed','cancelled')
    or (v_job.state='cancelled' and not exists(select 1 from public.marketplace_listing_drafts where id=v_job.draft_id and relist_deleted_at is not null))
    or (v_job.relist_publish_at is null and v_job.state not in ('failed','cancelled') and v_job.error_code is distinct from 'editing') then raise exception 'Die Veröffentlichung hat bereits begonnen.' using errcode='22023'; end if;
  if not p_editing and (v_job.error_code is distinct from 'editing' or (v_job.editing_previous_state='queued' and not public.marketplace_listing_job_valid(v_job))) then raise exception 'Die ursprüngliche Planung kann nicht fortgesetzt werden.' using errcode='22023'; end if;
  if p_editing then
    if v_job.state='paused' and v_job.error_code='editing' then return public.marketplace_listing_job_document(v_job); end if;
    update public.marketplace_listing_jobs set editing_previous_state=state,editing_previous_error_code=error_code,state='paused',error_code='editing' where id=v_job.id returning * into v_job;
  else
    -- Ältere unterbrochene Bearbeitungen ohne gesicherten Zustand bleiben angehalten.
    update public.marketplace_listing_jobs set state=coalesce(editing_previous_state,'paused'),error_code=editing_previous_error_code,
      editing_previous_state=null,editing_previous_error_code=null where id=v_job.id returning * into v_job;
  end if;
  return public.marketplace_listing_job_document(v_job);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_enqueue_conversation_offer (
  p_workspace_id         uuid,
  p_connection_id        uuid,
  p_conversation_id      uuid,
  p_request_id           uuid,
  p_item_id              text,
  p_original_price_cents bigint,
  p_price_cents          bigint
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_connection public.marketplace_connections; v_grant public.marketplace_local_extension_grants; v_permission public.marketplace_cloud_message_permissions;
  v_job public.marketplace_negotiation_jobs; v_context jsonb; v_user uuid:=(select auth.uid());
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.team_can_sell(p_workspace_id) or not public.marketplace_local_extension_user_valid(v_user) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_request_id is null or p_item_id is null or p_item_id !~ '^[1-9][0-9]{0,31}$'
    or p_original_price_cents is null or p_original_price_cents not between 2 and 100000000
    or p_price_cents is null or p_price_cents<ceil(p_original_price_cents::numeric/2) or p_price_cents>=p_original_price_cents then
    raise exception 'Ungültiger Angebotspreis' using errcode='22023'; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found or v_connection.account_banned then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id;
  select * into v_permission from public.marketplace_cloud_message_permissions where workspace_id=p_workspace_id and connection_id=p_connection_id;
  if not public.marketplace_negotiation_authorized(p_workspace_id,p_connection_id,v_user,v_connection.execution_mode,v_connection.external_account_id,v_grant.grant_generation,v_permission.authorization_version) then
    raise exception 'Nachrichtenfreigabe ungültig' using errcode='42501'; end if;
  -- Dieselbe Anfrage darf auch nach einer Preis- oder Statusänderung ihren bereits angelegten Beleg lesen.
  select * into v_job from public.marketplace_negotiation_jobs where workspace_id=p_workspace_id and connection_id=p_connection_id and request_id=p_request_id;
  if found then
    if v_job.requested_by is distinct from v_user or v_job.conversation_id is distinct from p_conversation_id
      or v_job.action is distinct from 'send_offer' or v_job.command->>'itemId' is distinct from p_item_id
      or (v_job.command->>'originalPriceCents')::bigint is distinct from p_original_price_cents
      or (v_job.command->>'priceCents')::bigint is distinct from p_price_cents then raise exception 'Auftragskennung bereits verwendet' using errcode='23505'; end if;
    return jsonb_build_object('ok',true,'id',v_job.id,'state',v_job.state);
  end if;
  v_context:=public.marketplace_conversation_offer_context(p_workspace_id,p_connection_id,p_conversation_id);
  if v_context is null then raise exception 'Artikel nicht verfügbar' using errcode='P0002'; end if;
  if v_context->>'itemId' is distinct from p_item_id or (v_context->>'originalPriceCents')::bigint is distinct from p_original_price_cents then
    raise exception 'Artikel oder Preis inzwischen geändert' using errcode='40001'; end if;
  if public.marketplace_conversation_offer_pending(p_workspace_id,p_connection_id,p_conversation_id,p_item_id,v_context->>'buyerId') then
    raise exception 'Angebotsausgang zuerst prüfen' using errcode='40001'; end if;
  -- Die manuelle Aktion übernimmt nur Automatik, die noch keinen Schreibversuch begonnen hat.
  update public.marketplace_negotiation_jobs set state='cancelled',error_code='manual_takeover',updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=p_connection_id and conversation_id=p_conversation_id and automated and state in ('queued','claimed');
  update public.marketplace_favorite_message_events set state='cancelled',error_code='manual_takeover',updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=p_connection_id and actor_id=v_context->>'buyerId' and item_id=p_item_id and origin='automation' and state in ('queued','claimed');
  update public.marketplace_favorite_message_events set offer_state='skipped',offer_error_code='manual_takeover',updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=p_connection_id and actor_id=v_context->>'buyerId' and item_id=p_item_id and origin='automation' and state='sent' and offer_state in ('pending','claimed');
  insert into public.marketplace_negotiation_jobs(workspace_id,connection_id,conversation_id,source_key,step_index,request_id,automated,event_name,requested_by,
    execution_mode,external_account_id,grant_generation,cloud_authorization_version,action,command,due_at)
    values(p_workspace_id,p_connection_id,p_conversation_id,'manual:'||p_request_id,0,p_request_id,false,'manual',v_user,
      v_connection.execution_mode,v_connection.external_account_id,case when v_connection.execution_mode='local' then v_grant.grant_generation end,
      case when v_connection.execution_mode='cloud' then v_permission.authorization_version end,'send_offer',v_context||jsonb_build_object('kind','seller_offer','priceCents',p_price_cents),clock_timestamp()) returning * into v_job;
  return jsonb_build_object('ok',true,'id',v_job.id,'state',v_job.state);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_enqueue_listing_internal (
  p_draft_id             text,
  p_expected_revision    bigint,
  p_action               text,
  p_request_id           uuid,
  p_ai_photo             boolean,
  p_scheduled_at         timestamp with time zone DEFAULT NULL::timestamp WITH time zone,
  p_time_zone            text                     DEFAULT NULL::text,
  p_late_policy          text                     DEFAULT 'pause_after_30_minutes'::text,
  p_replaces_job_id      bigint                   DEFAULT NULL::bigint,
  p_replaces_version     bigint                   DEFAULT NULL::bigint,
  p_relist_delay_seconds integer                  DEFAULT 0
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_draft public.marketplace_listing_drafts; v_permission public.marketplace_listing_permissions; v_job public.marketplace_listing_jobs; v_previous public.marketplace_listing_jobs; v_images jsonb; v_hash text; v_request jsonb; v_relist_entry_id uuid;
begin
  perform pg_advisory_xact_lock(91731,1);
  select * into v_draft from public.marketplace_listing_drafts where id=p_draft_id::bigint and deleted_at is null;
  if not found then raise exception 'Kein Zugriff auf diesen Entwurf.' using errcode='42501'; end if;
  perform public.team_lock_listing_workspace(v_draft.workspace_id);
  if p_expected_revision is null or p_expected_revision not between 1 and 9007199254740991 or p_request_id is null or p_action is null or p_action not in ('publish','vinted_draft') or p_ai_photo is null
    or p_late_policy is null or p_late_policy not in ('pause_after_30_minutes','publish_when_available')
    or (p_scheduled_at is null and p_time_zone is not null) or (p_scheduled_at is not null and (not isfinite(p_scheduled_at) or p_time_zone is null
      or not exists(select 1 from pg_catalog.pg_timezone_names where name=p_time_zone))) then raise exception 'Ungültiger Inseratauftrag.' using errcode='22023'; end if;
  if p_relist_delay_seconds is null or p_relist_delay_seconds not in (0,60,120,180,300,600) or (p_relist_delay_seconds>0 and (v_draft.relist_external_id is null or p_scheduled_at is not null)) then raise exception 'Ungültige Relist-Verzögerung.' using errcode='22023'; end if;
  if (p_replaces_job_id is null)<>(p_replaces_version is null) or (p_replaces_job_id is not null and (p_replaces_job_id<=0 or p_replaces_version not between 1 and 9007199254740991 )) then
    raise exception 'Ungültiger Planungsersatz.' using errcode='22023';
  end if;
  -- Normale Auftragskennungen behalten ihren bisherigen Hash auch nach dieser Erweiterung.
  v_request:=jsonb_build_array(p_draft_id,p_expected_revision,p_action,p_ai_photo,
    to_char(p_scheduled_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),p_time_zone,p_late_policy);
  if p_replaces_job_id is not null then v_request:=v_request||jsonb_build_array(p_replaces_job_id::text,p_replaces_version); end if;
  if p_relist_delay_seconds>0 then v_request:=v_request||jsonb_build_array(p_relist_delay_seconds); end if;
  v_hash:=encode(extensions.digest(convert_to(v_request::text,'utf8'),'sha256'),'hex');
  select * into v_job from public.marketplace_listing_jobs where workspace_id=v_draft.workspace_id and requested_by=(select auth.uid()) and request_id=p_request_id;
  if found then
    if v_job.request_hash<>v_hash then raise exception 'Diese Auftragskennung wurde bereits verwendet.' using errcode='23505'; end if;
    return public.marketplace_listing_job_document(v_job);
  end if;
  select * into v_permission from public.marketplace_listing_permissions where workspace_id=v_draft.workspace_id and connection_id=v_draft.connection_id for share;
  if not public.team_listing_permission_valid(v_permission.id,(select auth.uid())) then raise exception 'Inserataktionen sind für dieses Konto nicht freigegeben.' using errcode='42501'; end if;
  if p_scheduled_at is not null and p_scheduled_at<=clock_timestamp() then raise exception 'Der Veröffentlichungstermin muss in der Zukunft liegen.' using errcode='22023'; end if;
  v_draft:=public.marketplace_lock_listing_draft(p_draft_id);
  if v_draft.revision<>p_expected_revision then raise exception 'Der Entwurf wurde inzwischen geändert.' using errcode='40001'; end if;
  if v_draft.connection_id is distinct from v_permission.connection_id then raise exception 'Das Zielkonto wurde inzwischen geändert.' using errcode='40001'; end if;
  if v_draft.relist_external_id is not null and (p_action<>'publish' or v_permission.execution_mode<>'cloud'
    or (v_draft.relist_deleted_at is not null and v_draft.relist_deleted_account_id<>v_permission.external_account_id)
    or (v_draft.relist_deleted_at is null and not exists(select 1 from public.marketplace_account_entries e where e.workspace_id=v_draft.workspace_id and e.connection_id=v_draft.connection_id
      and e.kind='publication' and e.external_id=v_draft.relist_external_id and e.body->>'publicationState'='active'))) then
    raise exception 'Die Relist-Quelle ist nicht mehr verfügbar.' using errcode='22023';
  end if;
  if v_draft.relist_external_id is not null then
    select id into v_relist_entry_id from public.marketplace_account_entries where workspace_id=v_draft.workspace_id and connection_id=v_draft.connection_id
      and kind='publication' and external_id=v_draft.relist_external_id for update;
    -- Alte gelöschte Quellen ohne erhaltene Cachezeile bleiben wiederaufnehmbar; ihre frühere UUID wird nicht erfunden.
    if v_relist_entry_id is null and v_draft.relist_deleted_at is null then raise exception 'Die Relist-Quelle ist nicht mehr verfügbar.' using errcode='22023'; end if;
  end if;
  if p_replaces_job_id is not null then
    select * into v_previous from public.marketplace_listing_jobs where id=p_replaces_job_id and workspace_id=v_draft.workspace_id and draft_id=v_draft.id for update;
    if not found then raise exception 'Kein Zugriff auf diesen Inseratauftrag.' using errcode='42501'; end if;
    if v_previous.version<>p_replaces_version then raise exception 'Der Auftrag wurde inzwischen geändert.' using errcode='40001'; end if;
    if v_previous.state not in ('queued','paused') or (v_previous.scheduled_at is null and v_previous.relist_publish_at is null
      and not (v_previous.state='paused' and v_previous.error_code='editing' and v_previous.editing_previous_state in ('failed','cancelled'))) then raise exception 'Dieser Auftrag kann nicht mehr ersetzt werden.' using errcode='22023'; end if;
    if not public.team_listing_permission_valid(v_previous.permission_id,v_previous.requested_by,v_previous.authorization_version)
      or v_previous.connection_id is distinct from v_draft.connection_id or v_previous.execution_mode<>v_permission.execution_mode or v_previous.external_account_id<>v_permission.external_account_id then
      raise exception 'Die bisherige Planung gehört nicht zur aktuellen Kontofreigabe.' using errcode='42501';
    end if;
    -- Bei jedem späteren Fehler wird auch dieser Abbruch vollständig zurückgerollt.
    update public.marketplace_listing_jobs set state='cancelled',error_code='planning_replaced' where id=v_previous.id;
  end if;
  if exists(select 1 from public.marketplace_listing_jobs where draft_id=v_draft.id and state in ('queued','paused','claimed','writing','outcome_unknown','confirmed')) then raise exception 'Für diesen Entwurf gibt es bereits einen offenen oder bestätigten Auftrag.' using errcode='23505'; end if;
  if v_draft.inventory_item_id is not null then
    perform 1 from public.inventory_items where id=v_draft.inventory_item_id and workspace_id=v_draft.workspace_id and archived_at is null and status in ('ready','listed') for share;
    if not found or not exists(select 1 from public.inventory_item_sale_states where inventory_item_id=v_draft.inventory_item_id and workspace_id=v_draft.workspace_id and sale_state='no_active_sale') then raise exception 'Dieser Artikel kann momentan nicht angeboten werden.' using errcode='22023'; end if;
  end if;
  if not public.marketplace_listing_photo_options_valid(v_draft.photo_options,v_draft.image_ids)
    or not public.marketplace_listing_photo_masks_accessible(v_draft.workspace_id,v_draft.photo_options) then
    raise exception 'Die Bildbearbeitung passt nicht mehr zur Fotoauswahl.' using errcode='22023';
  end if;
  if not public.marketplace_listing_content_valid(v_draft.content) or coalesce(length(btrim(v_draft.content->>'title')),0)=0 or coalesce(length(btrim(v_draft.content->>'description')),0)=0
    or coalesce(v_draft.content->>'currency','')<>'EUR' or coalesce((v_draft.content->>'priceCents')::bigint,0)<=0 or coalesce((v_draft.content->>'categoryId')::bigint,0)<=0
    or coalesce((v_draft.content->>'conditionId')::bigint,0)<=0 or coalesce((v_draft.content->>'packageSizeId')::bigint,0)<=0 or cardinality(v_draft.image_ids) not between 1 and 20 then raise exception 'Bitte Angaben und Fotos vor der Anbieteraktion vervollständigen.' using errcode='22023'; end if;
  select jsonb_agg(jsonb_build_object('id',image.id::text,'storagePath',image.storage_path,'fileName',image.file_name,'mimeType',image.mime_type,'byteSize',image.byte_size) order by chosen.position) into v_images
    from unnest(v_draft.image_ids) with ordinality chosen(id,position) join public.marketplace_listing_images image on image.id=chosen.id and image.workspace_id=v_draft.workspace_id and image.draft_id=v_draft.id and image.state='ready'
    where exists(select 1 from storage.objects object where object.bucket_id='marketplace-listing-media' and object.name=image.storage_path and object.metadata->>'size'=image.byte_size::text and object.metadata->>'mimetype'=image.mime_type);
  if coalesce(jsonb_array_length(v_images),0)<>cardinality(v_draft.image_ids) then raise exception 'Die Originalfotos sind noch nicht vollständig gespeichert.' using errcode='22023'; end if;
  insert into public.marketplace_listing_jobs(workspace_id,connection_id,draft_id,permission_id,requested_by,request_id,request_hash,draft_revision,authorization_version,
    external_account_id,execution_mode,action,snapshot,scheduled_at,time_zone,late_policy,replaces_job_id,relist_delay_seconds,relist_publish_at,relist_entry_id)
    values(v_draft.workspace_id,v_draft.connection_id,v_draft.id,v_permission.id,(select auth.uid()),p_request_id,v_hash,v_draft.revision,v_permission.authorization_version,
      v_permission.external_account_id,v_permission.execution_mode,p_action,jsonb_build_object('content',v_draft.content-array['aiPhoto','favoriteDiscountPercent'],'images',v_images,'aiPhoto',p_ai_photo,'bump',false,
      'connectionId',v_draft.connection_id,'inventoryItemId',v_draft.inventory_item_id,'photoOptions',v_draft.photo_options)
      || case when v_draft.relist_external_id is null then '{}'::jsonb else jsonb_build_object('relistExternalId',v_draft.relist_external_id) end
      || case when v_draft.content ? 'favoriteDiscountPercent' then jsonb_build_object('favoriteDiscountPercent',v_draft.content->'favoriteDiscountPercent')
        when v_draft.relist_external_id is not null then coalesce((
          select jsonb_build_object('favoriteDiscountPercent',d.discount_percent)
          from public.marketplace_listing_favorite_discounts d
          where d.workspace_id=v_draft.workspace_id and d.connection_id=v_draft.connection_id
            and d.external_account_id=v_permission.external_account_id and d.item_id=v_draft.relist_external_id
        ),'{}'::jsonb)
        else '{}'::jsonb end,
      p_scheduled_at,p_time_zone,p_late_policy,p_replaces_job_id,p_relist_delay_seconds,case when v_draft.relist_deleted_at is not null then coalesce(p_scheduled_at,clock_timestamp()+make_interval(secs=>p_relist_delay_seconds)) else null end,v_relist_entry_id) returning * into v_job;
  if v_draft.relist_external_id is not null then perform public.marketplace_remember_listing_photo_source(v_job,v_draft.relist_external_id); end if;
  return public.marketplace_listing_job_document(v_job);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_enqueue_message (
  p_workspace_id    uuid,
  p_connection_id   uuid,
  p_conversation_id uuid,
  p_request_id      uuid,
  p_text            text,
  p_attachment      jsonb DEFAULT NULL::jsonb
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_connection public.marketplace_connections; v_permission public.marketplace_cloud_message_permissions; v_conversation public.marketplace_account_entries; v_message public.marketplace_local_message_outbox; v_bytes bytea; v_hash text; v_name text; v_mime text; v_base64 text;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.team_can_sell(p_workspace_id) or not exists(select 1 from auth.users where id=(select auth.uid()) and not is_anonymous)
    or not (public.marketplace_sync_authorization_valid(p_workspace_id,(select auth.uid())) or public.team_cloud_seller(p_workspace_id,(select auth.uid()))) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if v_connection.execution_mode='local' then
    return public.marketplace_enqueue_local_message(p_workspace_id,p_connection_id,p_conversation_id,p_request_id,p_text,p_attachment);
  end if;
  if not public.team_message_permission_valid(p_workspace_id,p_connection_id,(select auth.uid()))
    then raise exception 'Nachrichtenfreigabe ungültig' using errcode='42501'; end if;
  select * into v_permission from public.marketplace_cloud_message_permissions where workspace_id=p_workspace_id and connection_id=p_connection_id for update;
  select * into v_conversation from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_conversation_id and kind='conversation' for share;
  if not found or v_conversation.external_id !~ '^[1-9][0-9]{0,31}$' then raise exception 'Gespräch nicht verfügbar' using errcode='42501'; end if;
  if p_request_id is null or p_text is null or char_length(p_text)>5000 or p_text ~ '[\x01-\x08\x0b\x0c\x0e-\x1f]' then raise exception 'Ungültige Nachricht' using errcode='22023'; end if;
  if p_attachment is not null then
    if jsonb_typeof(p_attachment)<>'object' or (select count(*) from jsonb_object_keys(p_attachment))<>3
      or exists(select 1 from jsonb_object_keys(p_attachment) field where field<>all(array['name','mimeType','base64']))
      or jsonb_typeof(p_attachment->'name')<>'string' or jsonb_typeof(p_attachment->'mimeType')<>'string' or jsonb_typeof(p_attachment->'base64')<>'string' then raise exception 'Ungültiger Anhang' using errcode='22023'; end if;
    v_name:=p_attachment->>'name'; v_mime:=p_attachment->>'mimeType'; v_base64:=p_attachment->>'base64';
    if char_length(v_name) not between 1 and 120 or v_name ~ '[[:cntrl:]/\\]' or v_mime not in ('image/png','image/jpeg')
      or char_length(v_base64)>349528 or v_base64 !~ '^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$' then raise exception 'Ungültiger Anhang' using errcode='22023'; end if;
    begin v_bytes:=decode(v_base64,'base64'); exception when others then raise exception 'Ungültiger Anhang' using errcode='22023'; end;
    if octet_length(v_bytes)>262144 or octet_length(v_bytes)<4
      or (v_mime='image/png' and encode(substring(v_bytes from 1 for 8),'hex')<>'89504e470d0a1a0a')
      or (v_mime='image/jpeg' and (encode(substring(v_bytes from 1 for 3),'hex')<>'ffd8ff' or encode(substring(v_bytes from octet_length(v_bytes)-1 for 2),'hex')<>'ffd9'))
      then raise exception 'Ungültiger Anhang' using errcode='22023'; end if;
  end if;
  if char_length(btrim(p_text))=0 and v_bytes is null then raise exception 'Leere Nachricht' using errcode='22023'; end if;
  v_hash:=encode(extensions.digest(convert_to(jsonb_build_array(p_conversation_id,p_text,v_name,v_mime,case when v_bytes is null then null else encode(extensions.digest(v_bytes,'sha256'),'hex') end)::text,'utf8'),'sha256'),'hex');
  insert into public.marketplace_local_message_outbox(workspace_id,connection_id,conversation_id,external_conversation_id,external_account_id,execution_mode,grant_generation,cloud_authorization_version,requested_by,request_id,payload_hash,message_text,attachment_name,attachment_mime_type,attachment_base64)
    values(p_workspace_id,p_connection_id,p_conversation_id,v_conversation.external_id,v_permission.external_account_id,'cloud',null,v_permission.authorization_version,(select auth.uid()),p_request_id,v_hash,p_text,v_name,v_mime,v_base64)
    on conflict(workspace_id,connection_id,request_id) do nothing returning * into v_message;
  if not found then
    select * into v_message from public.marketplace_local_message_outbox where workspace_id=p_workspace_id and connection_id=p_connection_id and request_id=p_request_id;
    if v_message.execution_mode<>'cloud' or v_message.payload_hash<>v_hash or v_message.requested_by<>(select auth.uid()) or v_message.cloud_authorization_version is distinct from v_permission.authorization_version then raise exception 'Nachrichtenkennung bereits verwendet' using errcode='23505'; end if;
  end if;
  return jsonb_build_object('ok',true,'workspaceId',p_workspace_id,'connectionId',p_connection_id,'message',public.marketplace_local_message_public(v_message));
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_enqueue_negotiation (
  p_workspace_id    uuid,
  p_connection_id   uuid,
  p_conversation_id uuid,
  p_message_id      uuid,
  p_request_id      uuid,
  p_action          text,
  p_price_cents     bigint DEFAULT NULL::bigint
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_connection public.marketplace_connections; v_grant public.marketplace_local_extension_grants; v_permission public.marketplace_cloud_message_permissions; v_message public.marketplace_account_entries; v_thread public.marketplace_negotiation_threads; v_job public.marketplace_negotiation_jobs; v_command jsonb; v_account text;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.team_can_sell(p_workspace_id) or not public.marketplace_local_extension_user_valid((select auth.uid())) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_request_id is null or p_action is null or p_action not in ('accept','decline','counter') or (p_action='counter' and (p_price_cents is null or p_price_cents<1)) or (p_action<>'counter' and p_price_cents is not null) then raise exception 'Ungültige Angebotsaktion' using errcode='22023'; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id;
  select * into v_permission from public.marketplace_cloud_message_permissions where workspace_id=p_workspace_id and connection_id=p_connection_id;
  if not public.marketplace_negotiation_authorized(p_workspace_id,p_connection_id,(select auth.uid()),v_connection.execution_mode,v_connection.external_account_id,v_grant.grant_generation,v_permission.authorization_version) then raise exception 'Nachrichtenfreigabe ungültig' using errcode='42501'; end if;
  -- Wiederholte HTTP-Anfragen liefern den gespeicherten Auftrag; geänderte Nutzlast wird abgewiesen.
  select * into v_job from public.marketplace_negotiation_jobs where workspace_id=p_workspace_id and connection_id=p_connection_id and request_id=p_request_id;
  if found then
    if v_job.requested_by is distinct from (select auth.uid()) or v_job.conversation_id is distinct from p_conversation_id or v_job.message_id is distinct from p_message_id or v_job.action is distinct from p_action or (v_job.command->>'priceCents')::bigint is distinct from p_price_cents then raise exception 'Auftragskennung bereits verwendet' using errcode='23505'; end if;
    return jsonb_build_object('ok',true,'id',v_job.id,'state',v_job.state);
  end if;
  if exists(select 1 from public.marketplace_negotiation_jobs where workspace_id=p_workspace_id and connection_id=p_connection_id
    and conversation_id=p_conversation_id and action='send_offer' and state in ('queued','claimed','sending','outcome_unknown')) then
    raise exception 'Angebotsausgang zuerst prüfen' using errcode='40001'; end if;
  select * into v_message from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_message_id and parent_id=p_conversation_id and kind='message' and body->>'direction'='inbound';
  if not found or not public.marketplace_negotiation_offer_valid(p_workspace_id,p_connection_id,p_conversation_id,v_message.body->'negotiationOffer') then raise exception 'Angebot nicht verfügbar' using errcode='22023'; end if;
  if exists(select 1 from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id and kind='message' and parent_id=p_conversation_id and body->'negotiationOffer' is not null and sort_at>v_message.sort_at) then raise exception 'Angebot inzwischen geändert' using errcode='40001'; end if;
  if p_action='counter' and (p_price_cents>(v_message.body->'negotiationOffer'->>'originalPriceCents')::bigint or p_price_cents<= (v_message.body->'negotiationOffer'->>'offeredPriceCents')::bigint or p_price_cents<ceil((v_message.body->'negotiationOffer'->>'originalPriceCents')::numeric/2)) then raise exception 'Gegenangebot liegt außerhalb der Preisgrenze' using errcode='22023'; end if;
  insert into public.marketplace_negotiation_threads(workspace_id,connection_id,conversation_id,item_id,transaction_id)
    values(p_workspace_id,p_connection_id,p_conversation_id,v_message.body->'negotiationOffer'->>'itemId',v_message.body->'negotiationOffer'->>'transactionId') on conflict(workspace_id,connection_id,conversation_id,item_id) do nothing;
  select * into v_thread from public.marketplace_negotiation_threads where workspace_id=p_workspace_id and connection_id=p_connection_id and conversation_id=p_conversation_id and item_id=v_message.body->'negotiationOffer'->>'itemId' for update;
  if v_thread.purchased or v_thread.accepted or v_thread.transaction_id<>v_message.body->'negotiationOffer'->>'transactionId' then raise exception 'Verhandlung abgeschlossen' using errcode='22023'; end if;
  if exists(select 1 from public.marketplace_negotiation_jobs where workspace_id=p_workspace_id and connection_id=p_connection_id and conversation_id=p_conversation_id and state in ('sending','outcome_unknown'))
    or exists(select 1 from public.marketplace_negotiation_jobs where thread_id=v_thread.id and command->>'offerId'=v_message.body->'negotiationOffer'->>'offerId' and action<>'message' and state='sent') then raise exception 'Angebotsausgang zuerst prüfen' using errcode='40001'; end if;
  update public.marketplace_negotiation_jobs set state='cancelled',error_code='manual_takeover',updated_at=clock_timestamp() where workspace_id=p_workspace_id and connection_id=p_connection_id and conversation_id=p_conversation_id and state in ('queued','claimed');
  v_command:=jsonb_build_object('kind','offer','action',p_action,'externalConversationId',(select external_id from public.marketplace_account_entries where id=p_conversation_id and workspace_id=p_workspace_id and connection_id=p_connection_id),'transactionId',v_message.body->'negotiationOffer'->>'transactionId','itemId',v_thread.item_id,'buyerId',v_message.body->'negotiationOffer'->>'buyerId','offerId',v_message.body->'negotiationOffer'->>'offerId','originalPriceCents',v_message.body->'negotiationOffer'->'originalPriceCents','offeredPriceCents',v_message.body->'negotiationOffer'->'offeredPriceCents','priceCents',p_price_cents,'currency','EUR');
  insert into public.marketplace_negotiation_jobs(workspace_id,connection_id,thread_id,conversation_id,source_key,step_index,message_id,request_id,automated,event_name,requested_by,execution_mode,external_account_id,grant_generation,cloud_authorization_version,action,command,source_offer,due_at)
    values(p_workspace_id,p_connection_id,v_thread.id,p_conversation_id,'manual:'||p_request_id,0,p_message_id,p_request_id,false,'manual',(select auth.uid()),v_connection.execution_mode,v_connection.external_account_id,case when v_connection.execution_mode='local' then v_grant.grant_generation end,case when v_connection.execution_mode='cloud' then v_permission.authorization_version end,p_action,v_command,v_message.body->'negotiationOffer',clock_timestamp()) returning * into v_job;
  return jsonb_build_object('ok',true,'id',v_job.id,'state',v_job.state);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_list_connections (
  p_workspace_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SET search_path TO ''
  AS $function$
begin
  if not public.team_can_sell(p_workspace_id) then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  return jsonb_build_object('canManage', true, 'connections', coalesce((
    select jsonb_agg(jsonb_build_object(
      'workspaceId', c.workspace_id, 'connectionId', c.id, 'marketplace', c.marketplace,
      'displayName', c.display_name, 'externalAccountId', c.external_account_id,
      'status', c.status, 'executionMode', c.execution_mode, 'capabilities', c.capabilities,
      'allowedActions', case
        when c.account_banned then
          case when c.execution_mode = 'local' then
            jsonb_build_array('profile.read', 'listings.read') || case when c.capabilities->>'conversations.read' = 'verified' then jsonb_build_array('conversations.read') else '[]'::jsonb end
          else
            jsonb_build_array('profile.read', 'listings.read', 'metrics.read', 'conversations.read', 'sales.read')
          end
        when c.execution_mode = 'local' then
          jsonb_build_array('profile.read', 'listings.read') || case when c.capabilities->>'conversations.read' = 'verified' then jsonb_build_array('conversations.read') else '[]'::jsonb end
          || case when c.capabilities->>'messages.sendText' = 'verified' then jsonb_build_array('messages.sendText') else '[]'::jsonb end
        else
          jsonb_build_array('profile.read', 'listings.read', 'metrics.read', 'conversations.read', 'messages.sendText', 'listings.update', 'listings.publish', 'sales.read')
        end,
      'lastSyncedAt', c.last_synced_at,
      'accountBanned', c.account_banned,
      'accountBannedAt', c.account_banned_at,
      'accountBanUntil', c.account_ban_until
    ) order by c.sort_order, c.created_at, c.id) from public.marketplace_connections c
    where c.workspace_id = p_workspace_id and c.marketplace = 'vinted'
  ), '[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_list_listing_drafts_scoped (
  p_workspace_id  uuid,
  p_query         text,
  p_cursor        jsonb,
  p_limit         integer,
  p_connection_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_rows jsonb; v_last jsonb; v_cursor_id bigint; v_cursor_at timestamptz; v_more boolean;
begin
  if not public.team_can_sell(p_workspace_id) then raise exception 'Kein Zugriff auf dieses Konto.' using errcode='42501'; end if;
  if p_connection_id is not null and not exists(select 1 from public.marketplace_connections
    where workspace_id=p_workspace_id and id=p_connection_id) then
    raise exception 'Kein Zugriff auf dieses Marktplatzkonto.' using errcode='42501';
  end if;
  if p_query is null or length(p_query)>160 or p_limit is null or p_limit not between 1 and 100 then raise exception 'Ungültige Entwurfssuche.' using errcode='22023'; end if;
  if p_cursor is not null and p_cursor<>'null'::jsonb then
    if jsonb_typeof(p_cursor)<>'object' or jsonb_typeof(p_cursor->'id') is distinct from 'string'
      or coalesce(p_cursor->>'id','') !~ '^[1-9][0-9]{0,18}$' then raise exception 'Ungültiger Seitenzeiger.' using errcode='22023'; end if;
    v_cursor_id:=(p_cursor->>'id')::bigint;
    if p_cursor ? 'createdAt' then
      if jsonb_typeof(p_cursor->'createdAt') is distinct from 'string'
        or coalesce(p_cursor->>'createdAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' then raise exception 'Ungültiger Seitenzeiger.' using errcode='22023'; end if;
      v_cursor_at:=(p_cursor->>'createdAt')::timestamptz;
    else
      -- Bereits geöffnete ältere Clients senden nur updatedAt. Ihr Datum bestimmt niemals die Sortierung.
      -- Auch gelöschte Arbeitskopien bleiben als eindeutig zugeordnete Cursor-Anker erhalten.
      if jsonb_typeof(p_cursor->'updatedAt') is distinct from 'string'
        or coalesce(p_cursor->>'updatedAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' then raise exception 'Ungültiger Seitenzeiger.' using errcode='22023'; end if;
      perform (p_cursor->>'updatedAt')::timestamptz;
      select created_at into v_cursor_at from public.marketplace_listing_drafts where workspace_id=p_workspace_id and id=v_cursor_id;
      if not found then raise exception 'Ungültiger Seitenzeiger.' using errcode='22023'; end if;
    end if;
  end if;
  -- Der jüngste Veröffentlichungsauftrag zeigt in der Übersicht, ob ein Entwurf gerade veröffentlicht wird.
  select coalesce(jsonb_agg(public.marketplace_listing_draft_document(d)||jsonb_build_object('publication',(
    select public.marketplace_listing_job_document(j) from public.marketplace_listing_jobs j
    where j.draft_id=d.id and j.action='publish' order by j.id desc limit 1)) order by d.created_at desc,d.id desc),'[]'::jsonb) into v_rows from (
    select * from public.marketplace_listing_drafts where workspace_id=p_workspace_id and deleted_at is null and relist_external_id is null
      and (p_connection_id is null or connection_id is null or connection_id=p_connection_id)
      -- Ein bei Vinted bestätigter Entwurf ist verbraucht; er bleibt für Aufträge und Verlauf gespeichert.
      and not exists (select 1 from public.marketplace_listing_jobs j where j.draft_id=marketplace_listing_drafts.id and j.state='confirmed')
      and (btrim(p_query)='' or position(lower(btrim(p_query)) in lower(content->>'title'))>0)
      and (v_cursor_id is null or (created_at,id)<(v_cursor_at,v_cursor_id))
    order by created_at desc,id desc limit p_limit+1
  ) d;
  v_more:=jsonb_array_length(v_rows)>p_limit;
  if v_more then
    v_last:=v_rows->(p_limit-1);
    select jsonb_agg(value order by position) into v_rows from jsonb_array_elements(v_rows) with ordinality page(value,position) where position<=p_limit;
  end if;
  return jsonb_build_object('items',v_rows,'nextCursor',case when v_more then jsonb_build_object('id',v_last->>'id','createdAt',v_last->>'createdAt','updatedAt',v_last->>'updatedAt') else null end);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_list_listing_templates (
  p_workspace_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
begin
  if not public.team_can_sell(p_workspace_id) then raise exception 'Kein Zugriff auf dieses Konto.' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(public.marketplace_listing_template_document(t) order by lower(t.name),t.id)
    from public.marketplace_listing_templates t where t.workspace_id=p_workspace_id),'[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_listing_job_valid (
  p_job public.marketplace_listing_jobs
)
  RETURNS boolean
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
declare v_image jsonb; v_inventory_id uuid;
begin
  if not public.ai_connection_listing_job_valid(p_job) then return false; end if;
  if p_job.connection_id is null or not public.team_listing_permission_valid(p_job.permission_id,p_job.requested_by,p_job.authorization_version) then return false; end if;
  if jsonb_typeof(p_job.snapshot->'images')<>'array' or jsonb_array_length(p_job.snapshot->'images') not between 1 and 20 then return false; end if;
  for v_image in select value from jsonb_array_elements(p_job.snapshot->'images') loop
    if not exists(select 1 from public.marketplace_listing_images image join storage.objects object on object.bucket_id='marketplace-listing-media' and object.name=image.storage_path
      where image.id=(v_image->>'id')::bigint and image.workspace_id=p_job.workspace_id and image.draft_id=p_job.draft_id and image.state='ready'
        and image.storage_path=v_image->>'storagePath' and image.mime_type=v_image->>'mimeType' and image.byte_size=(v_image->>'byteSize')::bigint
        and object.metadata->>'size'=image.byte_size::text and object.metadata->>'mimetype'=image.mime_type) then return false; end if;
  end loop;
  v_inventory_id:=(p_job.snapshot->>'inventoryItemId')::uuid;
  if v_inventory_id is not null and not exists(select 1 from public.inventory_items item join public.inventory_item_sale_states sale on sale.inventory_item_id=item.id and sale.workspace_id=item.workspace_id
    where item.workspace_id=p_job.workspace_id and item.id=v_inventory_id and item.archived_at is null and item.status in ('ready','listed') and sale.sale_state='no_active_sale') then return false; end if;
  return true;
end $function$;

CREATE OR REPLACE FUNCTION public.marketplace_lock_listing_draft (
  p_id text
)
  RETURNS public.marketplace_listing_drafts
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_draft public.marketplace_listing_drafts;
begin
  select * into v_draft from public.marketplace_listing_drafts where id=p_id::bigint and deleted_at is null;
  if not found then raise exception 'Kein Zugriff auf diesen Entwurf.' using errcode='42501'; end if;
  perform public.team_lock_listing_workspace(v_draft.workspace_id);
  select * into v_draft from public.marketplace_listing_drafts where id=p_id::bigint and deleted_at is null for update;
  if not found then raise exception 'Kein Zugriff auf diesen Entwurf.' using errcode='42501'; end if;
  return v_draft;
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_mark_conversation_read (
  p_workspace_id    uuid,
  p_connection_id   uuid,
  p_conversation_id uuid,
  p_read_version    text,
  p_observed_at     timestamp with time zone DEFAULT NULL::timestamp WITH time zone
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_entry public.marketplace_account_entries; v_version text; v_account text; v_conversation_changed boolean;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.team_can_sell(p_workspace_id) or not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid())) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_read_version is null or p_read_version !~ '^[a-f0-9]{32}$' or (p_observed_at is not null and (not isfinite(p_observed_at) or p_observed_at>clock_timestamp())) then raise exception 'Ungültiger Lesebeleg' using errcode='22023'; end if;
  select e.* into v_entry from public.marketplace_account_entries e join public.marketplace_connections c on c.workspace_id=e.workspace_id and c.id=e.connection_id and c.marketplace='vinted' and (p_observed_at is null or c.status='connected')
    where e.workspace_id=p_workspace_id and e.connection_id=p_connection_id and e.id=p_conversation_id and e.kind='conversation' for update of e;
  if not found then raise exception 'Gespräch nicht verfügbar' using errcode='42501'; end if;
  v_version:=public.marketplace_conversation_read_version(p_workspace_id,p_connection_id,p_conversation_id);
  -- Der Klick bestätigt genau die gespeicherte Version. Ein späterer Vinted-Abruf braucht zusätzlich seinen Detailbeleg.
  if p_read_version is distinct from v_version or (p_observed_at is not null and
    (v_entry.body->>'detailCheckedAt' is null or (v_entry.body->>'detailCheckedAt')::timestamptz<p_observed_at)) then
    return jsonb_build_object('ok',true,'marked',false);
  end if;
  update public.marketplace_account_entries set conversation_read_version=v_version where id=v_entry.id and conversation_read_version is distinct from v_version;
  v_conversation_changed := found;
  select external_account_id into v_account from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id;
  update public.marketplace_message_notifications n set read=true where n.workspace_id=p_workspace_id and n.connection_id=p_connection_id and n.conversation_id=p_conversation_id
    and n.external_account_id=v_account and not n.read and n.observed_at<=coalesce(p_observed_at,v_entry.observed_at) and n.notified_at is not null and n.cleared_at is null;
  if found or v_conversation_changed then perform realtime.send('{}'::jsonb,'message_notifications_changed','workspace:' || p_workspace_id::text || ':marketplace_message_notifications',true); end if;
  return jsonb_build_object('ok',true,'marked',true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_negotiation_authorized (
  p_workspace_id          uuid,
  p_connection_id         uuid,
  p_user_id               uuid,
  p_mode                  text,
  p_account_id            text,
  p_grant_generation      bigint,
  p_authorization_version bigint
)
  RETURNS boolean
  LANGUAGE sql
  SET search_path TO ''
  AS $function$
  select (public.marketplace_workspace_authorization_valid(p_workspace_id,p_user_id) or (p_mode='cloud' and public.team_cloud_seller(p_workspace_id,p_user_id)))
    and public.marketplace_local_extension_user_valid(p_user_id)
    and exists(select 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' and status='connected' and not account_banned and execution_mode=p_mode and external_account_id=p_account_id)
    and case p_mode when 'cloud' then public.team_message_permission_valid(p_workspace_id,p_connection_id,p_user_id,p_authorization_version)
      and public.marketplace_cloud_write_available(p_workspace_id,p_connection_id)
    when 'local' then exists(select 1 from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id and approved_by=p_user_id and external_account_id=p_account_id
      and grant_generation=p_grant_generation and messages_read and messages_send and revoked_at is null and expires_at>clock_timestamp()) else false end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_read_action_overview (
  p_workspace_id  uuid,
  p_connection_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_actions jsonb;
begin
  if not public.team_can_sell(p_workspace_id)
    -- Die reine Lesefunktion prüft denselben Nutzerstatus ohne die Schreibsperre des Versandhelpers.
    or not exists(select 1 from auth.users where id=(select auth.uid()) and not is_anonymous)
    or not exists(select 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted') then
    raise exception 'Kontozugriff verweigert' using errcode='42501';
  end if;
  with actions as (
    select 'negotiation:'||job.id as id,'negotiation'::text as source,job.id as source_id,job.action as kind,job.automated as is_automated,
      case when job.state='sending' and job.lease_expires_at<=statement_timestamp() then 'outcome_unknown'
        when job.state in ('claimed','sending') then 'running' when job.state='sent' then 'succeeded' else job.state end as state,
      job.conversation_id,job.message_id,job.source_offer->>'offerId' as offer_id,conversation.body->>'title' as partner_name,
      coalesce(conversation.body->>'itemTitle',publication.body->>'title') as item_title,
      case when coalesce(job.command->>'priceCents',job.command->>'offeredPriceCents') ~ '^[0-9]{1,9}$'
        then coalesce(job.command->>'priceCents',job.command->>'offeredPriceCents')::integer end as price_cents,
      job.command->>'currency' as currency,
      case when job.action='message' then left(job.command->>'text',160) end as text_preview,
      job.created_at,job.updated_at,job.error_code,
      coalesce(conversation.body->>'itemImageUrl',publication.body->>'imageUrl') as image_url
    from public.marketplace_negotiation_jobs job
    left join public.marketplace_account_entries conversation on conversation.workspace_id=job.workspace_id and conversation.connection_id=job.connection_id and conversation.id=job.conversation_id and conversation.kind='conversation'
    left join public.marketplace_negotiation_threads thread on thread.workspace_id=job.workspace_id and thread.connection_id=job.connection_id and thread.id=job.thread_id
    left join public.marketplace_account_entries publication on publication.workspace_id=job.workspace_id and publication.connection_id=job.connection_id and publication.kind='publication' and publication.external_id=coalesce(thread.item_id,job.command->>'itemId')
    where job.workspace_id=p_workspace_id and job.connection_id=p_connection_id
    union all
    select 'message:'||outbox.id,'message',outbox.id,'message',false,
      case when outbox.state='sending' and outbox.lease_expires_at<=statement_timestamp() then 'outcome_unknown'
        when outbox.state in ('claimed','sending') then 'running' when outbox.state='sent' then 'succeeded' else outbox.state end,
      outbox.conversation_id,message.id,null::text,conversation.body->>'title',conversation.body->>'itemTitle',null::integer,null::text,
      left(outbox.message_text,160),outbox.created_at,outbox.updated_at,outbox.error_code,conversation.body->>'itemImageUrl'
    from public.marketplace_local_message_outbox outbox
    left join public.marketplace_account_entries conversation on conversation.workspace_id=outbox.workspace_id and conversation.connection_id=outbox.connection_id and conversation.id=outbox.conversation_id and conversation.kind='conversation'
    left join public.marketplace_account_entries message on message.workspace_id=outbox.workspace_id and message.connection_id=outbox.connection_id and message.parent_id=outbox.conversation_id and message.kind='message' and message.external_id=outbox.external_message_id
    where outbox.workspace_id=p_workspace_id and outbox.connection_id=p_connection_id
    union all
    select 'sync:'||operation.id,'sync',operation.id,'sync',false,operation.state,null::uuid,null::uuid,null::text,null::text,null::text,null::integer,null::text,null::text,
      operation.created_at,coalesce(operation.finished_at,operation.heartbeat_at,operation.started_at,operation.created_at),operation.error_code,null::text
    from public.marketplace_operations operation where operation.workspace_id=p_workspace_id and operation.connection_id=p_connection_id
  ), selected as (
    select * from actions where state in ('queued','running','outcome_unknown')
    union all
    (select * from actions where state not in ('queued','running','outcome_unknown') order by updated_at desc,id desc limit 10)
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'source',source,'sourceId',source_id,'kind',kind,'isAutomated',is_automated,'state',state,
    'conversationId',conversation_id,'messageId',message_id,'offerId',offer_id,'partnerName',partner_name,'itemTitle',item_title,
    'priceCents',price_cents,'currency',currency,'textPreview',text_preview,'createdAt',created_at,'updatedAt',updated_at,'errorCode',error_code,'imageUrl',image_url,
    'waitReason',case when state='queued' then case when error_code='dependency_unresolved' then 'dependency_unresolved'
      when not public.marketplace_cloud_write_available(p_workspace_id,p_connection_id) then 'account_paused'
      else public.marketplace_browser_slot_status(p_workspace_id,p_connection_id) end end)
    order by created_at,id),'[]'::jsonb) into v_actions from selected;
  return jsonb_build_object('ok',true,'workspaceId',p_workspace_id,'connectionId',p_connection_id,'actions',v_actions);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_read_conversation_offer (
  p_workspace_id    uuid,
  p_connection_id   uuid,
  p_conversation_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_connection public.marketplace_connections; v_grant public.marketplace_local_extension_grants; v_permission public.marketplace_cloud_message_permissions;
  v_context jsonb; v_can_send boolean; v_pending boolean:=false;
begin
  if not public.team_can_sell(p_workspace_id)
    or not exists(select 1 from auth.users where id=(select auth.uid()) and not is_anonymous) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted';
  if not found or not exists(select 1 from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_conversation_id and kind='conversation') then
    raise exception 'Gespräch nicht verfügbar' using errcode='P0002'; end if;
  select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id;
  select * into v_permission from public.marketplace_cloud_message_permissions where workspace_id=p_workspace_id and connection_id=p_connection_id;
  v_can_send:=not v_connection.account_banned and public.marketplace_negotiation_authorized(p_workspace_id,p_connection_id,(select auth.uid()),v_connection.execution_mode,v_connection.external_account_id,v_grant.grant_generation,v_permission.authorization_version);
  v_context:=public.marketplace_conversation_offer_context(p_workspace_id,p_connection_id,p_conversation_id);
  if v_context is not null then
    v_pending:=public.marketplace_conversation_offer_pending(p_workspace_id,p_connection_id,p_conversation_id,v_context->>'itemId',v_context->>'buyerId');
  end if;
  return jsonb_build_object('ok',true,'workspaceId',p_workspace_id,'connectionId',p_connection_id,'conversationId',p_conversation_id,
    'available',v_context is not null,'canSend',coalesce(v_can_send,false),'pending',v_pending,
    'itemId',v_context->'itemId','originalPriceCents',v_context->'originalPriceCents','currency',v_context->'currency');
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_read_favorite_chat_draft (
  p_workspace_id    uuid,
  p_notification_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_native public.marketplace_native_favorite_notifications; v_connection public.marketplace_connections; v_publication public.marketplace_account_entries;
  v_event public.marketplace_favorite_message_events; v_conversation_id uuid; v_can_send boolean; v_available boolean; v_state text; v_offer_state text;
begin
  if not public.team_can_sell(p_workspace_id) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_native from public.marketplace_native_favorite_notifications
    where workspace_id=p_workspace_id and id=p_notification_id and not cleared and not evidence_conflict;
  if not found then raise exception 'Favorit nicht verfügbar' using errcode='P0002'; end if;
  select * into v_connection from public.marketplace_connections
    where workspace_id=p_workspace_id and id=v_native.connection_id and marketplace='vinted' and external_account_id=v_native.owner_account_id;
  if not found then raise exception 'Favorit nicht verfügbar' using errcode='P0002'; end if;
  select * into v_publication from public.marketplace_account_entries
    where workspace_id=p_workspace_id and connection_id=v_native.connection_id and kind='publication' and external_id=v_native.item_id;
  if not found then raise exception 'Favorit nicht verfügbar' using errcode='P0002'; end if;
  select * into v_event from public.marketplace_favorite_message_events
    where workspace_id=p_workspace_id and connection_id=v_native.connection_id and actor_id=v_native.actor_id and item_id=v_native.item_id;
  -- Ein vorhandenes Gespräch hat immer Vorrang vor dem Entwurf.
  select case when count(*)=1 then min(chat.id::text)::uuid end into v_conversation_id from public.marketplace_account_entries chat
    where chat.workspace_id=p_workspace_id and chat.connection_id=v_native.connection_id and chat.kind='conversation'
      and chat.body->>'partnerId'=v_native.actor_id and chat.body->>'itemId'=v_native.item_id;
  if v_conversation_id is null and v_event.external_conversation_id is not null then
    select id into v_conversation_id from public.marketplace_account_entries
      where workspace_id=p_workspace_id and connection_id=v_native.connection_id and kind='conversation' and external_id=v_event.external_conversation_id;
  end if;
  v_available:=v_publication.body->'isClosed'='false'::jsonb and v_publication.body->'isReserved' is distinct from 'true'::jsonb;
  v_can_send:=v_connection.status='connected' and not v_connection.account_banned and case v_connection.execution_mode
    when 'local' then exists(select 1 from public.marketplace_local_extension_grants grant_row where grant_row.workspace_id=p_workspace_id and grant_row.connection_id=v_connection.id
      and grant_row.approved_by=(select auth.uid()) and grant_row.messages_send and grant_row.revoked_at is null and grant_row.expires_at>clock_timestamp()
      and grant_row.external_account_id=v_connection.external_account_id)
    when 'cloud' then public.team_message_permission_valid(p_workspace_id,v_connection.id,(select auth.uid()))
    else false end;
  v_state:=case when v_event.state='sending' and v_event.lease_expires_at<=clock_timestamp() then 'outcome_unknown' else v_event.state end;
  v_offer_state:=case when v_event.offer_state='sending' and v_event.lease_expires_at<=clock_timestamp() then 'outcome_unknown' else v_event.offer_state end;
  return jsonb_build_object('workspaceId',p_workspace_id,'connectionId',v_connection.id,'notificationId',v_native.id,'accountName',v_connection.display_name,
    'itemId',v_native.item_id,'actorId',v_native.actor_id,'favoritedAt',v_native.event_at,'entryId',v_publication.id,
    'title',coalesce(nullif(v_publication.body->>'title',''),v_native.title),'imageUrl',nullif(v_publication.body->>'imageUrl',''),
    'price',case when jsonb_typeof(v_publication.body->'price')='number' then v_publication.body->'price' end,
    'currency',case when v_publication.body->>'currency' ~ '^[A-Z]{3}$' then v_publication.body->>'currency' end,
    'available',v_available,'canSend',v_can_send,'conversationId',v_conversation_id,
    'canStart',v_available and v_can_send and v_conversation_id is null
      and (v_event.id is null or v_event.state in ('failed','skipped','cancelled') or (v_event.origin='automation' and v_event.state='queued')),
    'request',case when v_event.id is not null and (v_event.origin='manual' or v_event.state not in ('queued','cancelled')) then jsonb_build_object(
      'origin',v_event.origin,'state',v_state,'offerState',v_offer_state,'text',v_event.message_text,
      'offerPriceCents',coalesce(v_event.offer_price_cents,case when v_event.offer_config is not null and v_event.message_offer_base_price_cents is not null
        then public.marketplace_favorite_offer_price(v_event.offer_config,v_event.message_offer_base_price_cents) end),
      'originalPriceCents',v_event.message_offer_base_price_cents,'errorCode',v_event.error_code,'offerErrorCode',v_event.offer_error_code,'updatedAt',v_event.updated_at) end);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_read_favorite_messages (
  p_workspace_id  uuid,
  p_connection_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_settings public.marketplace_favorite_message_settings; v_events jsonb;
begin
  if not public.team_can_sell(p_workspace_id) or not exists(select 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted') then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_settings from public.marketplace_favorite_message_settings where workspace_id=p_workspace_id and connection_id=p_connection_id;
  select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'title',e.title,'eventAt',e.event_at,'state',case when e.state='sending' and e.lease_expires_at<=now() then 'outcome_unknown' else e.state end,'text',e.message_text,'errorCode',e.error_code,
    'offerState',case when e.offer_state='sending' and e.lease_expires_at<=now() then 'outcome_unknown' else e.offer_state end,'offerPriceCents',e.offer_price_cents,'offerErrorCode',e.offer_error_code) order by e.event_at desc,e.id desc),'[]'::jsonb) into v_events
    from (select * from public.marketplace_favorite_message_events where workspace_id=p_workspace_id and connection_id=p_connection_id and origin='automation' order by event_at desc,id desc limit 30) e;
  return jsonb_build_object('workspaceId',p_workspace_id,'connectionId',p_connection_id,'enabled',coalesce(v_settings.enabled,false),
    'active',public.marketplace_cloud_favorite_settings_valid(p_workspace_id,p_connection_id) or (coalesce(v_settings.enabled,false) and v_settings.execution_mode='local' and exists(select 1 from public.marketplace_local_extension_grants g join public.marketplace_connections c on c.workspace_id=g.workspace_id and c.id=g.connection_id
      where g.workspace_id=p_workspace_id and g.connection_id=p_connection_id and g.revoked_at is null and g.expires_at>now() and g.messages_read and g.messages_send and g.grant_generation=v_settings.grant_generation and g.external_account_id=v_settings.external_account_id and c.external_account_id=g.external_account_id and c.execution_mode='local' and c.status='connected' and not c.account_banned)),
    'config',v_settings.config,'version',coalesce(v_settings.version,0),'lastCheckedAt',v_settings.last_checked_at,'events',v_events);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_read_listing_draft (
  p_id text
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_draft public.marketplace_listing_drafts;
begin
  select * into v_draft from public.marketplace_listing_drafts where id=p_id::bigint and deleted_at is null;
  if not found or not public.team_can_sell(v_draft.workspace_id) then raise exception 'Kein Zugriff auf diesen Entwurf.' using errcode='42501'; end if;
  return public.marketplace_listing_draft_document(v_draft);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_read_listing_favorite_discount (
  p_workspace_id  uuid,
  p_connection_id uuid,
  p_item_id       text DEFAULT NULL::text
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare
  v_external_account_id text;
  v_enabled boolean;
  v_config jsonb;
  v_discount_percent numeric;
begin
  if not public.team_can_sell(p_workspace_id) then
    raise exception 'Kontozugriff verweigert' using errcode = '42501';
  end if;
  if p_item_id is not null and p_item_id !~ '^[1-9][0-9]{0,31}$' then
    raise exception 'Ungültige Vinted-Artikelnummer' using errcode = '22023';
  end if;
  select external_account_id into v_external_account_id from public.marketplace_connections
    where workspace_id = p_workspace_id and id = p_connection_id and marketplace = 'vinted';
  if not found then
    raise exception 'Kontozugriff verweigert' using errcode = '42501';
  end if;
  select rules.enabled, rules.config into v_enabled, v_config
    from public.marketplace_listing_favorite_rules(p_workspace_id, p_connection_id, v_external_account_id) rules;
  select discount_percent into v_discount_percent from public.marketplace_listing_favorite_discounts
    where workspace_id = p_workspace_id and connection_id = p_connection_id and external_account_id = v_external_account_id and item_id = p_item_id;
  return jsonb_build_object('enabled', coalesce(v_enabled, false), 'defaultOffer', v_config->'offer', 'discountPercent', v_discount_percent);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_read_listing_jobs (
  p_workspace_id uuid,
  p_draft_id     text DEFAULT NULL::text
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_items jsonb;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform public.team_lock_listing_workspace(p_workspace_id);
  perform public.marketplace_expire_local_listing_attempts(p_workspace_id);
  perform public.marketplace_expire_cloud_listing_attempts(p_workspace_id);
  if p_draft_id is not null and (p_draft_id !~ '^[1-9][0-9]{0,18}$' or not exists(
    select 1 from public.marketplace_listing_drafts where workspace_id=p_workspace_id and id=p_draft_id::bigint)) then
    raise exception 'Kein Zugriff auf diesen Entwurf.' using errcode='42501';
  end if;
  update public.marketplace_listing_jobs job set
    state=case when job.state='writing' then 'outcome_unknown' else 'cancelled' end,
    error_code='authorization_revoked'
    where job.workspace_id=p_workspace_id and job.state in ('queued','paused','claimed','writing')
      and not public.team_listing_permission_valid(job.permission_id,job.requested_by,job.authorization_version);
  update public.marketplace_listing_jobs job set state='paused',error_code='schedule_late'
    where job.workspace_id=p_workspace_id and job.state='queued'
      and public.marketplace_listing_job_timing(coalesce(job.relist_publish_at,job.scheduled_at),job.late_policy,clock_timestamp())='paused';
  select coalesce(jsonb_agg(public.marketplace_listing_job_document(job) order by job.created_at desc,job.id desc),'[]'::jsonb)
    into v_items from (select * from public.marketplace_listing_jobs where workspace_id=p_workspace_id
      and (p_draft_id is null or draft_id=p_draft_id::bigint) order by created_at desc,id desc limit 50) job;
  return jsonb_build_object('items',v_items);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_read_listing_metric_changes (
  p_workspace_id   uuid,
  p_connection_id  uuid,
  p_period_minutes integer DEFAULT 5
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SET search_path TO ''
  AS $function$
declare v_items jsonb;
begin
  if not public.team_can_sell(p_workspace_id) or not exists(select 1 from public.marketplace_connections where workspace_id = p_workspace_id and id = p_connection_id and marketplace = 'vinted') then
    raise exception 'Kontozugriff verweigert' using errcode = '42501';
  end if;
  if p_period_minutes is null or p_period_minutes not in (5,60,1440,10080) then
    raise exception 'Ungültiger Statistikzeitraum' using errcode = '22023';
  end if;
  with comparisons as (
    select e.id, e.observed_at, latest.views, latest.favorites,
      baseline.observed_at as baseline_at, baseline.views as previous_views, baseline.favorites as previous_favorites
    from public.marketplace_account_entries e
    left join public.marketplace_listing_statistic_items item on item.workspace_id=e.workspace_id and item.connection_id=e.connection_id and item.external_id=e.external_id
    left join public.marketplace_listing_metric_observations latest on latest.entry_id=e.id and latest.observed_at=e.observed_at
      and latest.statistic_item_id=item.id
      and latest.workspace_id=p_workspace_id and latest.connection_id=p_connection_id
    left join lateral (
      select b.* from (
        select o.* from public.marketplace_listing_metric_observations o
        where o.workspace_id=p_workspace_id and o.connection_id=p_connection_id and o.entry_id=e.id
          and o.statistic_item_id=item.id
          and o.observed_at < e.observed_at
          -- Standard vergleicht den jüngsten Messpunkt vor dem gewünschten Zeitraum.
          and (p_period_minutes=5 or o.observed_at <= e.observed_at - make_interval(mins=>p_period_minutes))
        order by o.observed_at desc limit 1
      ) b
      union all
      select f.* from (
        -- Liegt noch kein Messpunkt vor dem Zeitraum (z. B. 24h / 7d), ältesten verfügbaren Messwert nutzen.
        select o.* from public.marketplace_listing_metric_observations o
        where o.workspace_id=p_workspace_id and o.connection_id=p_connection_id and o.entry_id=e.id
          and o.statistic_item_id=item.id
          and o.observed_at < e.observed_at
          and p_period_minutes > 5
        order by o.observed_at asc limit 1
      ) f
      limit 1
    ) baseline on true
    where e.workspace_id=p_workspace_id and e.connection_id=p_connection_id and e.kind='publication'
      and e.body->>'publicationState' is distinct from 'draft'
  )
  select coalesce(jsonb_agg(jsonb_build_object('entryId',id,'observedAt',observed_at,'baselineAt',baseline_at,
    'views',case when views is not null and previous_views is not null then greatest(0,views-previous_views) end,
    'favorites',case when favorites is not null and previous_favorites is not null then greatest(0,favorites-previous_favorites) end) order by id),'[]'::jsonb)
    into v_items from comparisons;
  return jsonb_build_object('workspaceId',p_workspace_id,'connectionId',p_connection_id,'periodMinutes',p_period_minutes,'items',v_items);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_read_listing_permission (
  p_workspace_id  uuid,
  p_connection_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_permission public.marketplace_listing_permissions; v_connection public.marketplace_connections;
begin
  perform public.team_lock_listing_workspace(p_workspace_id);
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted';
  if not found then raise exception 'Kontozugriff verweigert.' using errcode='42501'; end if;
  select * into v_permission from public.marketplace_listing_permissions where workspace_id=p_workspace_id and connection_id=p_connection_id;
  return jsonb_build_object('allowed',public.team_listing_permission_valid(v_permission.id,(select auth.uid())),
    'authorizationVersion',coalesce(v_permission.authorization_version,0),'executionMode',v_connection.execution_mode);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_read_listing_photo_sources (
  p_workspace_id  uuid,
  p_connection_id uuid,
  p_external_ids  text[]
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_account text; v_items jsonb;
begin
  perform public.team_lock_listing_workspace(p_workspace_id);
  if p_external_ids is null or cardinality(p_external_ids)>50 or exists(select 1 from unnest(p_external_ids) id where id is null or id !~ '^[1-9][0-9]{0,31}$') then raise exception 'Ungültige Artikelzuordnung.' using errcode='22023'; end if;
  select external_account_id into v_account from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id;
  if not found then raise exception 'Kein Zugriff auf dieses Marktplatzkonto.' using errcode='42501'; end if;
  -- Frühere bestätigte Aufträge sind die früheste noch verfügbare Sicherung. Nur einmal zuordnen.
  insert into public.marketplace_listing_photo_sources(workspace_id,connection_id,external_account_id,external_id,draft_id,images)
    select distinct on (external_id) workspace_id,connection_id,external_account_id,external_id,draft_id,snapshot->'images'
    from public.marketplace_listing_jobs where workspace_id=p_workspace_id and connection_id=p_connection_id and external_account_id=v_account
      and external_id=any(p_external_ids) and action='publish' and state='confirmed'
      and case when jsonb_typeof(snapshot->'images')='array' then jsonb_array_length(snapshot->'images') between 1 and 20 else false end
    order by external_id,created_at,id on conflict(connection_id,external_account_id,external_id) do nothing;

  select coalesce(jsonb_agg(jsonb_build_object('externalId',source.external_id,'draft',public.marketplace_listing_draft_document(draft)||jsonb_build_object('images',source.images,'photoOptions',null,'connectionId',source.connection_id))),'[]'::jsonb) into v_items
    from public.marketplace_listing_photo_sources source join public.marketplace_listing_drafts draft on draft.id=source.draft_id and draft.workspace_id=source.workspace_id
    where source.workspace_id=p_workspace_id and source.connection_id=p_connection_id and source.external_account_id=v_account and source.external_id=any(p_external_ids);
  return jsonb_build_object('items',v_items);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_read_listing_statistics_overview (
  p_workspace_id  uuid,
  p_period        text,
  p_connection_id uuid DEFAULT NULL::uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare
  v_unit text; v_zone text; v_step interval; v_length interval; v_bucket_count integer;
  v_last_bucket timestamp; v_first_bucket timestamp;
  v_start timestamptz; v_previous_start timestamptz; v_previous_end timestamptz;
  v_result jsonb;
begin
  if not public.team_can_sell(p_workspace_id) or (p_connection_id is not null and not exists(
    select 1 from public.marketplace_connections where workspace_id = p_workspace_id and id = p_connection_id and marketplace = 'vinted')) then
    raise exception 'Kontozugriff verweigert' using errcode = '42501';
  end if;
  if p_period is null or p_period not in ('24h','7d','30d') then
    raise exception 'Ungültiger Statistikzeitraum' using errcode = '22023';
  end if;
  -- Stundenabschnitte in UTC, Tagesabschnitte nach deutschem Kalendertag.
  if p_period = '24h' then v_unit := 'hour'; v_zone := 'UTC'; v_step := interval '1 hour'; v_length := interval '24 hours'; v_bucket_count := 24;
  elsif p_period = '7d' then v_unit := 'day'; v_zone := 'Europe/Berlin'; v_step := interval '1 day'; v_length := interval '7 days'; v_bucket_count := 7;
  else v_unit := 'day'; v_zone := 'Europe/Berlin'; v_step := interval '1 day'; v_length := interval '30 days'; v_bucket_count := 30;
  end if;
  v_last_bucket := date_trunc(v_unit, now() at time zone v_zone);
  v_first_bucket := v_last_bucket - (v_bucket_count - 1) * v_step;
  v_start := v_first_bucket at time zone v_zone;
  v_previous_start := (v_first_bucket - v_length) at time zone v_zone;
  -- Der Vorzeitraum zählt nur bis zur entsprechenden Kalenderuhrzeit. Die absolute
  -- Laufzeit wäre bei der Zeitumstellung unterschiedlich lang und könnte Zeiträume überlappen.
  v_previous_end := public.marketplace_listing_statistics_previous_end(now(), v_zone, v_length);

  with items as (
    select i.*, c.display_name as account_name
    from public.marketplace_listing_statistic_items i
    join public.marketplace_connections c on c.workspace_id = i.workspace_id and c.id = i.connection_id
    where i.workspace_id = p_workspace_id and c.marketplace = 'vinted' and (p_connection_id is null or i.connection_id = p_connection_id)
  ),
  series as (
    -- Nur das Zeitfenster wird eingelesen; unbekannte Werte fallen heraus.
    select o.statistic_item_id, o.observed_at, m.metric, m.value
    from public.marketplace_listing_metric_observations o
    join items i on i.id = o.statistic_item_id
    cross join lateral (values ('views', o.views), ('favorites', o.favorites)) m(metric, value)
    where o.observed_at >= v_previous_start and m.value is not null
    union all
    -- Ausgangswert: letzter bekannter Stand vor dem Vorzeitraum, je Artikel und Kennzahl,
    -- direkt über den Index (statistic_item_id, observed_at).
    select i.id, b.observed_at, m.metric, b.value
    from items i cross join (values ('views'), ('favorites')) m(metric)
    cross join lateral (
      select o.observed_at, case m.metric when 'views' then o.views else o.favorites end as value
      from public.marketplace_listing_metric_observations o
      where o.statistic_item_id = i.id and o.observed_at < v_previous_start
        and case m.metric when 'views' then o.views else o.favorites end is not null
      order by o.observed_at desc limit 1
    ) b
  ),
  gains as (
    select s.statistic_item_id, s.observed_at, s.metric,
      greatest(0, s.value - lag(s.value) over (partition by s.statistic_item_id, s.metric order by s.observed_at)) as gain
    from series s
  ),
  counted as (
    select g.* from gains g where g.gain is not null and g.observed_at >= v_previous_start
  ),
  bucket_list as (
    select g as bucket from generate_series(v_first_bucket, v_last_bucket, v_step) g
  ),
  bucket_totals as (
    select b.bucket,
      coalesce(sum(c.gain) filter (where c.metric = 'views'), 0) as views,
      coalesce(sum(c.gain) filter (where c.metric = 'favorites'), 0) as favorites
    from bucket_list b
    left join counted c on c.observed_at >= v_start and date_trunc(v_unit, c.observed_at at time zone v_zone) = b.bucket
    group by b.bucket
  ),
  item_totals as (
    select i.id, i.connection_id, i.account_name, i.external_id, i.title, i.image_url, i.price, i.currency, i.removed_at,
      coalesce(sum(c.gain) filter (where c.metric = 'views'), 0) as views,
      coalesce(sum(c.gain) filter (where c.metric = 'favorites'), 0) as favorites
    from items i join counted c on c.statistic_item_id = i.id and c.observed_at >= v_start
    group by i.id, i.connection_id, i.account_name, i.external_id, i.title, i.image_url, i.price, i.currency, i.removed_at
  ),
  ranked as (
    select t.*,
      row_number() over (order by t.views desc, t.favorites desc, t.id) as views_rank,
      row_number() over (order by t.favorites desc, t.views desc, t.id) as favorites_rank
    from item_totals t where t.views > 0 or t.favorites > 0
  )
  select jsonb_build_object(
    'workspaceId', p_workspace_id,
    'connectionId', p_connection_id,
    'period', p_period,
    'historyStartsAt', (select min(first_seen_at) from items),
    'activeCount', (select count(*) from public.marketplace_account_entries e
      join public.marketplace_connections c on c.workspace_id=e.workspace_id and c.id=e.connection_id
      where e.workspace_id=p_workspace_id and c.marketplace='vinted' and e.kind='publication'
        and (p_connection_id is null or e.connection_id=p_connection_id)
        and e.body->>'publicationState' in ('active','reserved')),
    'totals', jsonb_build_object(
      'views', coalesce((select sum(gain) from counted where metric = 'views' and observed_at >= v_start), 0),
      'favorites', coalesce((select sum(gain) from counted where metric = 'favorites' and observed_at >= v_start), 0)),
    'previousTotals', case when (select min(first_seen_at) from items) <= v_previous_start then jsonb_build_object(
      'views', coalesce((select sum(gain) from counted where metric = 'views' and observed_at < v_previous_end), 0),
      'favorites', coalesce((select sum(gain) from counted where metric = 'favorites' and observed_at < v_previous_end), 0)) end,
    'buckets', (select jsonb_agg(jsonb_build_object('start', b.bucket at time zone v_zone, 'views', b.views, 'favorites', b.favorites) order by b.bucket) from bucket_totals b),
    'topItems', coalesce((select jsonb_agg(jsonb_build_object(
        'id', r.id::text, 'connectionId', r.connection_id, 'accountName', r.account_name,
        'entryId', case when r.removed_at is null then (select e.id from public.marketplace_account_entries e
          where e.workspace_id = p_workspace_id and e.connection_id = r.connection_id and e.kind = 'publication' and e.external_id = r.external_id) end,
        'title', r.title, 'imageUrl', r.image_url, 'price', r.price, 'currency', r.currency, 'removedAt', r.removed_at,
        'views', r.views, 'favorites', r.favorites,
        'totalViews', (select o.views from public.marketplace_listing_metric_observations o where o.statistic_item_id = r.id and o.views is not null order by o.observed_at desc limit 1),
        'totalFavorites', (select o.favorites from public.marketplace_listing_metric_observations o where o.statistic_item_id = r.id and o.favorites is not null order by o.observed_at desc limit 1)
      ) order by r.views desc, r.favorites desc, r.id) from ranked r where r.views_rank <= 25 or r.favorites_rank <= 25), '[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_read_message_permission (
  p_workspace_id  uuid,
  p_connection_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_connection public.marketplace_connections; v_allowed boolean; v_version bigint;
begin
  if not public.team_can_sell(p_workspace_id) or not exists(select 1 from auth.users where id=(select auth.uid()) and not is_anonymous)
    then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted';
  if not found then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if v_connection.execution_mode='cloud' then
    v_allowed:=public.team_message_permission_valid(p_workspace_id,p_connection_id,(select auth.uid()));
    select authorization_version into v_version from public.marketplace_cloud_message_permissions where workspace_id=p_workspace_id and connection_id=p_connection_id and (approved_by=(select auth.uid()) or v_allowed);
  else
    select grant_generation into v_version from public.marketplace_local_extension_grants
      where workspace_id=p_workspace_id and connection_id=p_connection_id and approved_by=(select auth.uid()) and messages_send
        and revoked_at is null and expires_at>clock_timestamp() and external_account_id=v_connection.external_account_id;
    v_allowed:=v_version is not null and v_connection.status='connected' and not v_connection.account_banned and public.marketplace_sync_authorization_valid(p_workspace_id,(select auth.uid()));
  end if;
  return jsonb_build_object('executionMode',v_connection.execution_mode,'allowed',coalesce(v_allowed,false),'authorizationVersion',coalesce(v_version,0));
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_read_messages (
  p_workspace_id    uuid,
  p_connection_id   uuid,
  p_conversation_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_messages jsonb;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.team_can_sell(p_workspace_id) or not exists(select 1 from auth.users where id=(select auth.uid()) and not is_anonymous)
    or not exists(select 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted')
    or not exists(select 1 from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_conversation_id and kind='conversation')
    then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  -- Die alte Schnittstelle bereinigt ausschließlich lokale Aufträge.
  perform public.marketplace_read_local_messages(p_workspace_id,p_connection_id,p_conversation_id);
  update public.marketplace_local_message_outbox message set state='cancelled',error_code='authorization_expired',updated_at=clock_timestamp()
    where message.workspace_id=p_workspace_id and message.connection_id=p_connection_id and message.execution_mode='cloud' and message.state in ('queued','claimed')
      and not public.team_message_permission_valid(message.workspace_id,message.connection_id,message.requested_by,message.cloud_authorization_version);
  update public.marketplace_local_message_outbox set state='outcome_unknown',error_code='timeout',updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=p_connection_id and execution_mode='cloud' and state='sending' and lease_expires_at<=clock_timestamp();
  select coalesce(jsonb_agg(public.marketplace_local_message_public(message) order by message.created_at desc,message.id desc),'[]'::jsonb) into v_messages
    from (select * from public.marketplace_local_message_outbox where workspace_id=p_workspace_id and connection_id=p_connection_id and conversation_id=p_conversation_id order by created_at desc,id desc limit 50) message;
  return jsonb_build_object('ok',true,'workspaceId',p_workspace_id,'connectionId',p_connection_id,'messages',v_messages);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_read_negotiation (
  p_workspace_id  uuid,
  p_connection_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_settings public.marketplace_negotiation_settings; v_events jsonb;
begin
  if not public.team_can_sell(p_workspace_id) or not public.marketplace_local_extension_user_valid((select auth.uid()))
    or not exists(select 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted') then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_settings from public.marketplace_negotiation_settings where workspace_id=p_workspace_id and connection_id=p_connection_id;
  select coalesce(jsonb_agg(jsonb_build_object('id',job.id,'action',job.action,'state',case when job.state='sending' and job.lease_expires_at<=clock_timestamp() then 'outcome_unknown' else job.state end,'errorCode',job.error_code,'createdAt',job.created_at) order by job.created_at desc,job.id desc),'[]'::jsonb) into v_events
    from (select * from public.marketplace_negotiation_jobs where workspace_id=p_workspace_id and connection_id=p_connection_id order by created_at desc,id desc limit 50) job;
  return jsonb_build_object('ok',true,'enabled',coalesce(v_settings.enabled,false),'version',coalesce(v_settings.version,0),'config',coalesce(v_settings.config,public.marketplace_negotiation_default_config()),'events',v_events,
    'active',coalesce((v_settings.enabled or (v_settings.config->>'purchaseEnabled')::boolean) and public.marketplace_negotiation_authorized(p_workspace_id,p_connection_id,v_settings.approved_by,v_settings.execution_mode,v_settings.external_account_id,v_settings.grant_generation,v_settings.cloud_authorization_version),false));
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_read_page (
  p_workspace_id  uuid,
  p_connection_id uuid,
  p_kind          text,
  p_cursor        text DEFAULT NULL::text,
  p_parent_id     uuid DEFAULT NULL::uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_cursor public.marketplace_account_entries; v_items jsonb; v_total bigint; v_next text;
begin
  if not public.team_can_sell(p_workspace_id) or not exists (select 1 from public.marketplace_connections c where c.workspace_id = p_workspace_id and c.id = p_connection_id and c.marketplace = 'vinted') then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  if p_kind is null or p_kind not in ('publication', 'conversation', 'message', 'sale', 'activity') or ((p_kind = 'message') <> (p_parent_id is not null)) then raise exception 'Ungültige Seitenart' using errcode = '22023'; end if;
  if p_kind = 'message' and not exists (select 1 from public.marketplace_visible_account_entries e where e.workspace_id = p_workspace_id and e.connection_id = p_connection_id and e.id = p_parent_id and e.kind = 'conversation') then raise exception 'Gespräch nicht verfügbar' using errcode = '42501'; end if;
  if p_cursor is not null then
    select * into v_cursor from public.marketplace_visible_account_entries e where e.id::text = p_cursor and e.workspace_id = p_workspace_id and e.connection_id = p_connection_id and e.kind = p_kind and e.parent_id is not distinct from p_parent_id;
    if not found then raise exception 'Ungültiger Seitencursor' using errcode = '22023'; end if;
  end if;
  select count(*) into v_total from public.marketplace_visible_account_entries e where e.workspace_id = p_workspace_id and e.connection_id = p_connection_id and e.kind = p_kind and e.parent_id is not distinct from p_parent_id;
  with candidates as (
    select e.*, row_number() over (order by e.sort_at desc, e.id desc) as position,
      case when p_kind='conversation' then public.marketplace_conversation_read_version(e.workspace_id,e.connection_id,e.id) end as current_read_version
    from public.marketplace_visible_account_entries e
    where e.workspace_id = p_workspace_id and e.connection_id = p_connection_id and e.kind = p_kind and e.parent_id is not distinct from p_parent_id
      and (p_cursor is null or (e.sort_at, e.id) < (v_cursor.sort_at, v_cursor.id))
    order by e.sort_at desc, e.id desc limit 51
  )
  select coalesce(jsonb_agg((e.body || jsonb_build_object('id', e.id, 'workspaceId', e.workspace_id, 'connectionId', e.connection_id)
    || case when p_kind='publication' then jsonb_build_object('externalId',e.external_id) else '{}'::jsonb end
    || case when p_kind='conversation' then jsonb_build_object('readVersion',e.current_read_version,
      'unread',case when e.body->>'unread'='true' and e.conversation_read_version=e.current_read_version then 'false'::jsonb else e.body->'unread' end)
      -- Der Artikelstreifen zeigt den gespeicherten Inseratspreis, keinen privaten Transaktionspreis.
      || coalesce((select jsonb_build_object('itemPrice',publication.body->'price','itemCurrency',publication.body->'currency')
        from public.marketplace_account_entries publication
        where publication.workspace_id=e.workspace_id and publication.connection_id=e.connection_id
          and publication.kind='publication' and publication.external_id=e.body->>'itemId'
          and e.body->>'isBundle' is distinct from 'true'
          and case when jsonb_typeof(publication.body->'price')='number' then (publication.body->>'price')::numeric>=0 else false end
          and publication.body->>'currency' ~ '^[A-Z]{3}$'),'{}'::jsonb) else '{}'::jsonb end
    || case when p_kind='sale' then jsonb_build_object('conversationId',(select conversation.id from public.marketplace_account_entries conversation where conversation.workspace_id=e.workspace_id and conversation.connection_id=e.connection_id and conversation.kind='conversation' and conversation.external_id=e.body->>'externalConversationId')) else '{}'::jsonb end
    || case when p_kind = 'message' then jsonb_build_object('conversationId', e.parent_id, 'externalId', e.external_id,
      -- Nur bestätigte Versandbelege zu diesem Konto und Gespräch kennzeichnen; Anbietertexte sind keine Herkunftsbelege.
      'isAutomated', coalesce(e.body->>'direction' = 'outbound', false) and (exists (
        select 1 from public.marketplace_favorite_message_events f
        join public.marketplace_account_entries conversation on conversation.id = e.parent_id
          and conversation.workspace_id = e.workspace_id and conversation.connection_id = e.connection_id and conversation.kind = 'conversation'
        join public.marketplace_connections connection on connection.workspace_id=f.workspace_id and connection.id=f.connection_id
        where f.workspace_id = e.workspace_id and f.connection_id = e.connection_id and f.state = 'sent' and f.origin = 'automation'
          and (f.external_account_id is null or f.external_account_id=connection.external_account_id)
          and (
            (f.external_message_id=e.external_id and coalesce(e.body->>'messageType','') not in ('offer_message','offer_request_message'))
            or (f.offer_state='sent' and f.external_offer_id=e.external_id
              and e.body->>'messageType' in ('offer_message','offer_request_message')
              and f.external_conversation_id=conversation.external_id)
          )
          and (f.external_conversation_id is null or f.external_conversation_id = conversation.external_id)
      ) or exists (
        select 1 from public.marketplace_negotiation_jobs job
        join public.marketplace_connections connection on connection.workspace_id=job.workspace_id and connection.id=job.connection_id
          and connection.external_account_id=job.external_account_id
        join public.marketplace_account_entries conversation on conversation.id=e.parent_id
          and conversation.workspace_id=e.workspace_id and conversation.connection_id=e.connection_id and conversation.kind='conversation'
        where job.workspace_id=e.workspace_id and job.connection_id=e.connection_id and job.conversation_id=e.parent_id
          and job.automated and job.state='sent' and (
            (job.action='message' and job.command->>'kind'='message'
              and coalesce(e.body->>'messageType','') not in ('offer_message','offer_request_message'))
            or (job.action='counter' and job.command->>'kind'='offer'
              and e.body->>'messageType' in ('offer_message','offer_request_message'))
          )
          and job.external_id=e.external_id and job.command->>'externalConversationId'=conversation.external_id
      ))) else '{}'::jsonb end) order by e.position) filter (where e.position <= 50), '[]'::jsonb),
    case when count(*) > 50 then max(e.id::text) filter (where e.position = 50) else null end
    into v_items, v_next from candidates e;
  return jsonb_build_object('items', v_items, 'total', v_total, 'nextCursor', v_next);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_read_relisting_plans (
  p_workspace_id  uuid,
  p_connection_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_items jsonb; v_account text; v_job public.marketplace_listing_jobs;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform public.team_lock_listing_workspace(p_workspace_id);
  select external_account_id into v_account from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id;
  if not found then raise exception 'Kein Zugriff auf dieses Marktplatzkonto.' using errcode='42501'; end if;
  for v_job in select * from public.marketplace_listing_jobs where workspace_id=p_workspace_id and connection_id=p_connection_id and external_account_id=v_account
      and snapshot ? 'relistExternalId' and relist_entry_id is null and public.marketplace_relisting_job_is_latest(marketplace_listing_jobs) loop
    perform public.marketplace_bind_relisting_entry(v_job);
  end loop;
  for v_job in select * from public.marketplace_listing_jobs where workspace_id=p_workspace_id and connection_id=p_connection_id and external_account_id=v_account
      and state in ('confirmed','outcome_unknown') and external_id is not null and snapshot ? 'relistExternalId' and relist_imported_at is null and public.marketplace_relisting_job_is_latest(marketplace_listing_jobs) loop
    perform public.marketplace_relink_relisting_entry(v_job);
  end loop;
  update public.marketplace_listing_jobs job set relist_imported_at=clock_timestamp()
    where job.workspace_id=p_workspace_id and job.connection_id=p_connection_id and job.external_account_id=v_account
      and job.state='confirmed' and job.snapshot ? 'relistExternalId' and job.relist_imported_at is null
      and exists(select 1 from public.marketplace_account_entries entry where entry.workspace_id=p_workspace_id and entry.connection_id=p_connection_id and entry.kind='publication' and entry.external_id=job.external_id and entry.observed_at>job.finished_at)
      and not exists(select 1 from public.marketplace_account_entries entry where entry.workspace_id=p_workspace_id and entry.connection_id=p_connection_id and entry.kind='publication' and entry.external_id=job.snapshot->>'relistExternalId');
  for v_job in select * from public.marketplace_listing_jobs where workspace_id=p_workspace_id and connection_id=p_connection_id and external_account_id=v_account
      and state in ('confirmed','outcome_unknown') and external_id is not null and snapshot ? 'relistExternalId' and relist_imported_at is null and public.marketplace_relisting_job_is_latest(marketplace_listing_jobs) loop
    perform public.marketplace_request_relisting_import(v_job);
  end loop;
  select coalesce(jsonb_agg(public.marketplace_listing_job_document(job)||jsonb_build_object('job',public.marketplace_listing_job_document(job),'draft',public.marketplace_listing_job_draft_document(job)) order by job.created_at desc),'[]'::jsonb) into v_items
    from public.marketplace_listing_jobs job where workspace_id=p_workspace_id and connection_id=p_connection_id and snapshot ? 'relistExternalId'
    and external_account_id=v_account and (state in ('queued','paused','claimed','writing','outcome_unknown','failed') or (state='confirmed' and relist_imported_at is null)
      or (state='cancelled' and exists(select 1 from public.marketplace_listing_drafts where id=job.draft_id and relist_deleted_at is not null)))
    and public.marketplace_relisting_job_is_latest(job);
  return jsonb_build_object('items',v_items);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_read_snapshot (
  p_workspace_id  uuid,
  p_connection_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SET search_path TO ''
  AS $function$
declare v_profile jsonb;
begin
  if not public.team_can_sell(p_workspace_id) or not exists(select 1 from public.marketplace_connections c where c.workspace_id = p_workspace_id and c.id = p_connection_id and c.marketplace = 'vinted') then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  select e.body || jsonb_build_object('workspaceId', e.workspace_id, 'connectionId', e.connection_id) into v_profile from public.marketplace_account_entries e where e.workspace_id = p_workspace_id and e.connection_id = p_connection_id and e.kind = 'profile';
  return jsonb_build_object('workspaceId', p_workspace_id, 'connectionId', p_connection_id, 'profile', v_profile,
    'publications', public.marketplace_read_page(p_workspace_id, p_connection_id, 'publication'),
    'conversations', public.marketplace_read_page(p_workspace_id, p_connection_id, 'conversation'),
    'sales', public.marketplace_read_page(p_workspace_id, p_connection_id, 'sale'),
    'activity', public.marketplace_read_page(p_workspace_id, p_connection_id, 'activity'));
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_read_vinted_automation (
  p_workspace_id    uuid,
  p_automation      text,
  p_include_history boolean DEFAULT true
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare
  v_rule public.marketplace_vinted_automation_settings;
  v_enabled boolean;
  v_config jsonb;
  v_active boolean;
  v_legacy_connections jsonb := '[]'::jsonb;
  v_events jsonb := '[]'::jsonb;
  v_last_checked_at timestamptz;
begin
  if not public.team_can_sell(p_workspace_id)
    or not public.marketplace_workspace_authorization_valid(p_workspace_id, (select auth.uid()))
    or not public.marketplace_local_extension_user_valid((select auth.uid())) then
    raise exception 'Kein Zugriff auf die Vinted-Automatisierungen' using errcode = '42501';
  end if;
  select * into v_rule from public.marketplace_vinted_automation_settings
    where workspace_id = p_workspace_id and automation = p_automation;

  if p_automation = 'favorite_messages' then
    if v_rule.id is null then
      select settings.enabled, settings.config into v_enabled, v_config
        from public.marketplace_favorite_message_settings settings
        where settings.workspace_id = p_workspace_id
        order by settings.enabled desc, settings.activated_at desc nulls last, settings.id desc limit 1;
      select coalesce(jsonb_agg(settings.connection_id), '[]'::jsonb) into v_legacy_connections
        from public.marketplace_favorite_message_settings settings
        join public.marketplace_connections connection on (connection.workspace_id, connection.id, connection.external_account_id)
          = (settings.workspace_id, settings.connection_id, settings.external_account_id)
        where settings.workspace_id = p_workspace_id and settings.enabled;
    end if;
    if p_include_history then
      select max(settings.last_checked_at), coalesce(bool_or(settings.enabled and (
        public.marketplace_cloud_favorite_settings_valid(settings.workspace_id, settings.connection_id)
        or (settings.execution_mode = 'local' and exists (
          select 1 from public.marketplace_local_extension_grants grant_row
          join public.marketplace_connections connection on (connection.workspace_id, connection.id) = (grant_row.workspace_id, grant_row.connection_id)
          where (grant_row.workspace_id, grant_row.connection_id, grant_row.external_account_id, grant_row.grant_generation)
            = (settings.workspace_id, settings.connection_id, settings.external_account_id, settings.grant_generation)
            and connection.external_account_id = grant_row.external_account_id and connection.status = 'connected'
            and connection.execution_mode = 'local' and grant_row.messages_read and grant_row.messages_send
            and grant_row.revoked_at is null and grant_row.expires_at > clock_timestamp()
        )))), false) into v_last_checked_at, v_active
        from public.marketplace_favorite_message_settings settings where settings.workspace_id = p_workspace_id;
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', event.id, 'title', event.title, 'accountName', connection.display_name, 'eventAt', event.event_at,
        'state', case when event.state = 'sending' and event.lease_expires_at <= now() then 'outcome_unknown' else event.state end,
        'text', event.message_text, 'errorCode', event.error_code,
        'offerState', case when event.offer_state = 'sending' and event.lease_expires_at <= now() then 'outcome_unknown' else event.offer_state end,
        'offerPriceCents', event.offer_price_cents, 'offerErrorCode', event.offer_error_code
      ) order by event.event_at desc, event.id desc), '[]'::jsonb) into v_events
        from (select * from public.marketplace_favorite_message_events where workspace_id = p_workspace_id and origin = 'automation' order by event_at desc, id desc limit 30) event
        join public.marketplace_connections connection on (connection.workspace_id, connection.id) = (event.workspace_id, event.connection_id);
    end if;
  elsif p_automation = 'negotiation' then
    if v_rule.id is null then
      select settings.enabled, settings.config into v_enabled, v_config
        from public.marketplace_negotiation_settings settings where settings.workspace_id = p_workspace_id
        order by (settings.enabled or (settings.config->>'purchaseEnabled')::boolean) desc,
          settings.updated_at desc, settings.connection_id limit 1;
    end if;
    if p_include_history then
      select exists(select 1 from public.marketplace_negotiation_settings settings
        where settings.workspace_id = p_workspace_id and (settings.enabled or (settings.config->>'purchaseEnabled')::boolean)
        and public.marketplace_negotiation_authorized(settings.workspace_id, settings.connection_id, settings.approved_by,
          settings.execution_mode, settings.external_account_id, settings.grant_generation, settings.cloud_authorization_version)) into v_active;
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', job.id, 'action', job.action, 'accountName', connection.display_name, 'createdAt', job.created_at, 'errorCode', job.error_code,
        'state', case when job.state = 'sending' and job.lease_expires_at <= now() then 'outcome_unknown' else job.state end
      ) order by job.created_at desc, job.id desc), '[]'::jsonb) into v_events
        from (select * from public.marketplace_negotiation_jobs where workspace_id = p_workspace_id order by created_at desc, id desc limit 50) job
        join public.marketplace_connections connection on (connection.workspace_id, connection.id) = (job.workspace_id, job.connection_id);
    end if;
  else
    raise exception 'Unbekannte Vinted-Automatisierung' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'ok', true, 'workspaceId', p_workspace_id, 'version', coalesce(v_rule.version, 0),
    'enabled', coalesce(v_rule.enabled, v_enabled, false), 'active', coalesce(v_active, false),
    'config', coalesce(v_rule.config, v_config, case when p_automation = 'negotiation' then public.marketplace_negotiation_default_config() end),
    'legacy', v_rule.id is null and v_config is not null, 'legacyEnabledConnectionIds', v_legacy_connections,
    'lastCheckedAt', v_last_checked_at, 'events', v_events
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_read_vinted_list (
  p_workspace_id   uuid,
  p_kind           text,
  p_cursor         text    DEFAULT NULL::text,
  p_query          text    DEFAULT ''::text,
  p_filter         text    DEFAULT 'all'::text,
  p_oldest_first   boolean DEFAULT false,
  p_connection_id  uuid    DEFAULT NULL::uuid,
  p_entry_id       uuid    DEFAULT NULL::uuid,
  p_include_banned boolean DEFAULT true
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare
  v_cursor jsonb;
  v_sort_at timestamptz;
  v_entry_id uuid;
  v_query text := lower(btrim(coalesce(p_query, '')));
  v_scope jsonb;
  v_result jsonb;
begin
  if not public.team_can_sell(p_workspace_id) then
    raise exception 'Kontozugriff verweigert' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('publication', 'provider_draft', 'conversation', 'sale', 'activity')
    or p_filter is null or p_filter not in ('all', 'unread', 'questions', 'negotiating', 'sold', 'system')
    or (p_kind <> 'conversation' and p_filter <> 'all')
    or p_oldest_first is null
    or p_include_banned is null
    or length(v_query) > 160
    or (p_entry_id is not null and (p_connection_id is null or p_cursor is not null)) then
    raise exception 'Ungültige Vinted-Liste' using errcode = '22023';
  end if;
  if p_connection_id is not null and not exists (
    select 1 from public.marketplace_connections c
    where c.workspace_id=p_workspace_id and c.id=p_connection_id and c.marketplace='vinted'
  ) then
    raise exception 'Kontozugriff verweigert' using errcode = '42501';
  end if;

  v_scope := jsonb_build_array(p_workspace_id, p_kind, v_query, p_filter, p_oldest_first, p_connection_id,
    (select jsonb_agg(c.id order by c.id) from public.marketplace_connections c
     where c.workspace_id=p_workspace_id and c.marketplace='vinted'
       and (p_connection_id is null or c.id=p_connection_id)), p_include_banned);
  if p_cursor is not null then
    if length(p_cursor) > 1200 then
      raise exception 'Ungültiger Vinted-Listenzeiger' using errcode = '22023';
    end if;
    v_cursor := p_cursor::jsonb;
    v_sort_at := (v_cursor->>'at')::timestamptz;
    v_entry_id := (v_cursor->>'id')::uuid;
    if v_cursor->'scope' is distinct from v_scope or v_sort_at is null or not isfinite(v_sort_at)
      or v_entry_id is null then
      raise exception 'Ungültiger Vinted-Listenzeiger' using errcode = '22023';
    end if;
  end if;

  with visible as (
    select e.* from public.marketplace_visible_account_entries e
    where p_kind <> 'provider_draft' and e.workspace_id=p_workspace_id and e.kind=p_kind
    union all
    select e.* from public.marketplace_account_entries e
    where p_kind='provider_draft' and e.workspace_id=p_workspace_id and e.kind='publication'
      and e.body->>'publicationState'='draft'
  ), entries as materialized (
    -- Für den globalen Ungelesen-Zähler nur vorhandene Lesebestätigungen vergleichen.
    -- Die Materialisierung verhindert doppelte Hashberechnungen für Zähler und Ausgabe.
    select e.*, case when p_kind='conversation' and e.body->>'unread'='true'
      and e.conversation_read_version is not null
      then public.marketplace_conversation_read_version(e.workspace_id,e.connection_id,e.id)
      end as read_version
    from visible e
    join public.marketplace_connections c on c.workspace_id=e.workspace_id and c.id=e.connection_id
      and c.marketplace='vinted'
    where e.parent_id is null
      and (p_connection_id is null or e.connection_id=p_connection_id)
      -- Gesperrte Konten blendet nur die Gesamtansicht auf Wunsch aus; ein gewähltes Konto zeigt alles.
      and (p_include_banned or p_connection_id is not null
        or not (c.account_banned and c.status<>'disconnected'))
      and (p_entry_id is null or e.id=p_entry_id)
      and (p_kind <> 'sale' or e.body->>'saleState' is distinct from 'relisted')
      and (v_query = '' or strpos(lower(concat_ws(' ',e.body->>'title',
        coalesce(e.body->>'text',e.body->>'message',e.body->>'lastMessage'),e.body->>'itemTitle')),v_query)>0)
  ), categorized as (
    select e.*,
      coalesce(p_kind='conversation' and e.body->>'unread'='true'
        and (e.conversation_read_version is null
          or e.conversation_read_version is distinct from e.read_version), false) as unread,
      coalesce(strpos(coalesce(e.body->>'text',e.body->>'message',e.body->>'lastMessage'),'?')>0, false)
        and coalesce(e.body->>'messageType','') not in
          ('status_message','action_message','payment_message','offer_request_message','offer_message') as questions,
      coalesce(e.body->>'messageType' in ('offer_request_message','offer_message')
        or e.body->>'offerStatus'='pending' or e.body->>'transactionStatus'='negotiating', false) as negotiating,
      coalesce(e.body->>'transactionStatus' in ('sold','completed','transaction_completed')
        or e.body->>'eventType'='transaction_completed', false) as sold,
      coalesce(e.body->>'messageType' in ('status_message','action_message','payment_message')
        or lower(e.body->>'title') in ('vinted','support_vinted'), false) as system
    from entries e
  ), filtered as (
    select e.* from categorized e where case p_filter
      when 'unread' then e.unread when 'questions' then e.questions
      when 'negotiating' then e.negotiating when 'sold' then e.sold
      when 'system' then e.system else true end
  ), more as (
    select e.* from filtered e
    where p_cursor is null or case when p_oldest_first
      then (e.sort_at,e.id)>(v_sort_at,v_entry_id) else (e.sort_at,e.id)<(v_sort_at,v_entry_id) end
    order by case when p_oldest_first then e.sort_at end asc,
      case when p_oldest_first then e.id end asc, e.sort_at desc, e.id desc
    limit 51
  ), page as (
    select e.*, row_number() over (
      order by case when p_oldest_first then e.sort_at end asc,
        case when p_oldest_first then e.id end asc,e.sort_at desc,e.id desc
      ) as position
    from more e
  ), rendered as (
    select e.position, e.body || jsonb_build_object('id',e.id,'workspaceId',e.workspace_id,
      'connectionId',e.connection_id,'externalId',e.external_id)
      -- Die vollständige Version brauchen zusätzlich nur die tatsächlich ausgegebenen Gespräche.
      || case when p_kind='conversation' then jsonb_build_object('readVersion',coalesce(e.read_version,
        public.marketplace_conversation_read_version(e.workspace_id,e.connection_id,e.id)),
        'unread',case when e.body->>'unread'='true' then to_jsonb(e.unread) else e.body->'unread' end)
        || coalesce((select jsonb_build_object('itemPrice',publication.body->'price','itemCurrency',publication.body->'currency')
          from public.marketplace_account_entries publication
          where publication.workspace_id=e.workspace_id and publication.connection_id=e.connection_id
            and publication.kind='publication' and publication.external_id=e.body->>'itemId'
            and e.body->>'isBundle' is distinct from 'true'
            and case when jsonb_typeof(publication.body->'price')='number'
              then (publication.body->>'price')::numeric>=0 else false end
            and publication.body->>'currency' ~ '^[A-Z]{3}$'),'{}'::jsonb)
        else '{}'::jsonb end
      || case when p_kind='sale' then jsonb_build_object('conversationId',(
        select conversation.id from public.marketplace_account_entries conversation
        where conversation.workspace_id=e.workspace_id and conversation.connection_id=e.connection_id
          and conversation.kind='conversation' and conversation.external_id=e.body->>'externalConversationId'
      )) else '{}'::jsonb end as body
    from page e where e.position<=50
  )
  select jsonb_build_object(
    'items',coalesce((select jsonb_agg(e.body order by e.position) from rendered e),'[]'::jsonb),
    'total',(select count(*) from filtered),
    'nextCursor',case when exists (select 1 from page where position=51) then (
      select jsonb_build_object('scope',v_scope,'at',e.sort_at,'id',e.id)::text from page e where position=50
    ) else null end,
    'filterCounts',case when p_kind='conversation' then (
      select jsonb_build_object('unread',count(*) filter (where unread),'questions',count(*) filter (where questions),
        'negotiating',count(*) filter (where negotiating),'sold',count(*) filter (where sold),
        'system',count(*) filter (where system)) from categorized
    ) else '{}'::jsonb end
  ) into v_result;
  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_read_vinted_relisting_plans (
  p_workspace_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare
  v_items jsonb;
begin
  if not public.team_can_sell(p_workspace_id) then
    raise exception 'Kontozugriff verweigert' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'job',public.marketplace_listing_job_document(job),
    'draft',public.marketplace_listing_job_draft_document(job)
  ) order by job.created_at desc,job.id desc),'[]'::jsonb) into v_items
  from public.marketplace_listing_jobs job
  join public.marketplace_connections c on c.workspace_id=job.workspace_id
    and c.id=job.connection_id and c.marketplace='vinted' and c.execution_mode='cloud'
    and c.external_account_id=job.external_account_id
  where job.workspace_id=p_workspace_id and job.snapshot ? 'relistExternalId'
    and (
      job.state in ('queued','paused','claimed','writing','outcome_unknown','failed')
      or (job.state='confirmed' and job.relist_imported_at is null)
      or (job.state='cancelled' and exists (
        select 1 from public.marketplace_listing_drafts draft
        where draft.workspace_id=job.workspace_id and draft.id=job.draft_id and draft.relist_deleted_at is not null
      ))
    )
    and public.marketplace_relisting_job_is_latest(job);
  return jsonb_build_object('items',v_items);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_record_cloud_write_failure (
  p_workspace_id          uuid,
  p_connection_id         uuid,
  p_user_id               uuid,
  p_authorization_version bigint,
  p_external_account_id   text,
  p_session_id            uuid,
  p_error_code            text
)
  RETURNS void
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
declare v_reason text; v_retry timestamptz;
begin
  perform pg_advisory_xact_lock(91731,1);
  v_reason:=case p_error_code when 'login_required' then 'needs_login' when 'identity_changed' then 'needs_login' when 'challenge_required' then 'challenge' when 'rate_limited' then 'rate_limited' end;
  if v_reason is null or not public.team_message_permission_valid(p_workspace_id,p_connection_id,p_user_id,p_authorization_version)
    or not exists(select 1 from public.marketplace_cloud_message_permissions permission
      join public.marketplace_browser_sessions session on session.public_id=p_session_id and session.workspace_id=permission.workspace_id and session.connection_id=permission.connection_id
        and session.started_by=permission.approved_by and session.provider_profile_id=permission.provider_profile_id
      where permission.workspace_id=p_workspace_id and permission.connection_id=p_connection_id and permission.external_account_id=p_external_account_id)
    then return; end if;
  if v_reason='rate_limited' then v_retry:=clock_timestamp()+interval '15 minutes'; end if;
  -- Ein manueller Versand aktiviert keinen Lesezeitplan. Alte Abschlüsse dürfen
  -- die Pause weder einem neuen Profil zuordnen noch durch einen Import löschen.
  insert into public.marketplace_sync_schedules(workspace_id,connection_id,enabled,activated_by,paused_reason,retry_after,consecutive_failures)
    values(p_workspace_id,p_connection_id,false,p_user_id,v_reason,v_retry,1)
    on conflict(workspace_id,connection_id) do update set
      enabled=case when v_reason='rate_limited' then public.marketplace_sync_schedules.enabled else false end,
      authorization_version=public.marketplace_sync_schedules.authorization_version+1,
      paused_reason=v_reason,retry_after=v_retry,
      next_due_at=case when v_reason='rate_limited' then greatest(public.marketplace_sync_schedules.next_due_at,v_retry) else null end,
      consecutive_failures=public.marketplace_sync_schedules.consecutive_failures+1,updated_at=clock_timestamp();
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_request_relisting_import (
  p_job public.marketplace_listing_jobs
)
  RETURNS void
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
begin
  if p_job.state not in ('confirmed','outcome_unknown') or (p_job.external_id is null and not coalesce(p_job.provider_result ? 'uploadedPhotoFolders',false))
    or (p_job.provider_result ? 'uploadedPhotoFolders' and p_job.error_code is distinct from 'provider_unconfirmed_save_response')
    or (p_job.state='outcome_unknown' and (p_job.provider_result->>'externalId' is distinct from p_job.external_id
      or p_job.provider_result->>'externalAccountId' is distinct from p_job.external_account_id))
    or p_job.action<>'publish' or p_job.execution_mode<>'cloud'
    or (not (p_job.snapshot ? 'relistExternalId') and p_job.state='outcome_unknown' and not coalesce(p_job.provider_result ? 'uploadedPhotoFolders',false) and coalesce(p_job.error_code,'') not in (
      'provider_unconfirmed_save_navigation','provider_unconfirmed_saved_navigation','provider_unconfirmed_saved_form',
      'provider_unconfirmed_active_navigation','provider_unconfirmed_active_filter','provider_unconfirmed_active_loading','provider_unconfirmed_active_evidence'))
    or ((p_job.snapshot ? 'relistExternalId') and (not public.marketplace_relisting_job_is_latest(p_job) or p_job.relist_imported_at is not null))
    or not (public.marketplace_workspace_authorization_valid(p_job.workspace_id,p_job.requested_by) or public.team_cloud_seller(p_job.workspace_id,p_job.requested_by))
    or not exists(select 1 from public.marketplace_connections where id=p_job.connection_id and workspace_id=p_job.workspace_id
      and external_account_id=p_job.external_account_id and execution_mode='cloud' and status='connected') then return; end if;
  if p_job.state='confirmed' and not (p_job.snapshot ? 'relistExternalId')
    and exists(select 1 from public.marketplace_account_entries entry
      where entry.workspace_id=p_job.workspace_id and entry.connection_id=p_job.connection_id
        and entry.kind='publication' and entry.external_id=p_job.external_id
        and entry.observed_at>=p_job.started_at
        and entry.body->>'publicationState' in ('active','reserved','hidden','processing','ended')) then return; end if;
  if exists(select 1 from public.marketplace_operations where workspace_id=p_job.workspace_id and connection_id=p_job.connection_id
    and created_at>=p_job.finished_at and (state in ('queued','running') or finished_at>clock_timestamp()-interval '1 minute')) then return; end if;
  insert into public.marketplace_operations(workspace_id,connection_id,requested_by,authorization_kind,authorization_version,created_at)
    values(p_job.workspace_id,p_job.connection_id,p_job.requested_by,'manual_read',1,clock_timestamp())
    on conflict(workspace_id,connection_id) where state in ('queued','running') do nothing;
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_reschedule_listing (
  p_job_id            text,
  p_expected_version  bigint,
  p_expected_revision bigint,
  p_request_id        uuid,
  p_scheduled_at      timestamp with time zone,
  p_time_zone         text,
  p_late_policy       text                     DEFAULT 'pause_after_30_minutes'::text
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_job public.marketplace_listing_jobs;
begin
  perform pg_advisory_xact_lock(91731,1);
  select * into v_job from public.marketplace_listing_jobs where id=p_job_id::bigint;
  if not found then raise exception 'Kein Zugriff auf diesen Inseratauftrag.' using errcode='42501'; end if;
  perform public.team_lock_listing_workspace(v_job.workspace_id);
  return public.marketplace_enqueue_listing_internal(v_job.draft_id::text,p_expected_revision,v_job.action,p_request_id,
    (v_job.snapshot->>'aiPhoto')::boolean,p_scheduled_at,p_time_zone,p_late_policy,v_job.id,p_expected_version);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_retry_message (
  p_workspace_id      uuid,
  p_connection_id     uuid,
  p_conversation_id   uuid,
  p_message_id        uuid,
  p_confirmed_unknown boolean DEFAULT false
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_message public.marketplace_local_message_outbox; v_attachment jsonb; v_result jsonb;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.team_can_sell(p_workspace_id) or not (public.marketplace_sync_authorization_valid(p_workspace_id,(select auth.uid())) or public.team_cloud_seller(p_workspace_id,(select auth.uid()))) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_message from public.marketplace_local_message_outbox where workspace_id=p_workspace_id and connection_id=p_connection_id and conversation_id=p_conversation_id and id=p_message_id for update;
  if not found or v_message.requested_by<>(select auth.uid()) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if v_message.execution_mode='local' then
    return public.marketplace_retry_local_message(p_workspace_id,p_connection_id,p_conversation_id,p_message_id,p_confirmed_unknown);
  end if;
  if not public.team_message_permission_valid(p_workspace_id,p_connection_id,(select auth.uid()))
    or not exists(select 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and external_account_id=v_message.external_account_id)
    then raise exception 'Nachrichtenfreigabe ungültig' using errcode='42501'; end if;
  if v_message.state='outcome_unknown' and p_confirmed_unknown is distinct from true then raise exception 'Unklaren Versand zuerst prüfen' using errcode='22023'; end if;
  if v_message.state not in ('failed','outcome_unknown') and not (v_message.state='cancelled' and v_message.error_code='retried')
    then raise exception 'Nachricht kann nicht wiederholt werden' using errcode='22023'; end if;
  if v_message.state='outcome_unknown' and v_message.attachment_name is null and exists(select 1 from public.marketplace_account_entries
    where workspace_id=p_workspace_id and connection_id=p_connection_id and parent_id=p_conversation_id and kind='message'
      and body->>'direction'='outbound' and body->>'text'=v_message.message_text and sort_at>=v_message.created_at)
    then raise exception 'Nachricht bereits im Verlauf vorhanden' using errcode='22023'; end if;
  if v_message.attachment_name is not null then v_attachment:=jsonb_build_object('name',v_message.attachment_name,'mimeType',v_message.attachment_mime_type,'base64',v_message.attachment_base64); end if;
  v_result:=public.marketplace_enqueue_message(p_workspace_id,p_connection_id,p_conversation_id,v_message.id,v_message.message_text,v_attachment);
  update public.marketplace_local_message_outbox set state='cancelled',error_code='retried',lease_expires_at=null,updated_at=clock_timestamp() where id=v_message.id;
  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_save_listing_favorite_discount (
  p_workspace_id     uuid,
  p_connection_id    uuid,
  p_item_id          text,
  p_discount_percent numeric DEFAULT NULL::numeric
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare
  v_external_account_id text;
begin
  perform pg_advisory_xact_lock(91731, 1);
  if not public.team_can_sell(p_workspace_id) or not public.marketplace_workspace_authorization_valid(p_workspace_id, (select auth.uid())) then
    raise exception 'Kontozugriff verweigert' using errcode = '42501';
  end if;
  if p_item_id is null or p_item_id !~ '^[1-9][0-9]{0,31}$'
    or (p_discount_percent is not null and (p_discount_percent not between 1 and 50 or p_discount_percent <> round(p_discount_percent, 2))) then
    raise exception 'Ungültiger Favoritenrabatt' using errcode = '22023';
  end if;
  select external_account_id into v_external_account_id from public.marketplace_connections
    where workspace_id = p_workspace_id and id = p_connection_id and marketplace = 'vinted' for share;
  if not found then
    raise exception 'Kontozugriff verweigert' using errcode = '42501';
  end if;
  if v_external_account_id is null or not exists (select 1
    from public.marketplace_listing_favorite_rules(p_workspace_id, p_connection_id, v_external_account_id) where enabled) then
    raise exception 'Favoritennachrichten sind deaktiviert' using errcode = '42501';
  end if;
  if not exists(select 1 from public.marketplace_account_entries
    where workspace_id = p_workspace_id and connection_id = p_connection_id and kind = 'publication' and external_id = p_item_id) then
    raise exception 'Vinted-Inserat nicht gefunden' using errcode = '42501';
  end if;
  if p_discount_percent is null then
    delete from public.marketplace_listing_favorite_discounts
      where workspace_id = p_workspace_id and connection_id = p_connection_id and external_account_id = v_external_account_id and item_id = p_item_id;
  else
    insert into public.marketplace_listing_favorite_discounts(workspace_id, connection_id, external_account_id, item_id, discount_percent)
      values (p_workspace_id, p_connection_id, v_external_account_id, p_item_id, p_discount_percent)
      on conflict (workspace_id, connection_id, external_account_id, item_id) do update set discount_percent = excluded.discount_percent;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_save_listing_template (
  p_workspace_id      uuid,
  p_id                text,
  p_expected_revision bigint,
  p_name              text,
  p_fields            jsonb
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_template public.marketplace_listing_templates;
begin
  perform public.team_lock_listing_workspace(p_workspace_id);
  if p_name is null or length(btrim(p_name)) not between 1 and 100 or not public.marketplace_listing_content_valid(p_fields) then raise exception 'Ungültige Inseratvorlage.' using errcode='22023'; end if;
  if p_id is null then
    if p_expected_revision is not null then raise exception 'Eine neue Vorlage hat keine Revision.' using errcode='22023'; end if;
    insert into public.marketplace_listing_templates(workspace_id,name,fields,created_by)
    values(p_workspace_id,btrim(p_name),p_fields,(select auth.uid())) returning * into v_template;
  else
    select * into v_template from public.marketplace_listing_templates where id=p_id::bigint and workspace_id=p_workspace_id for update;
    if not found then raise exception 'Kein Zugriff auf diese Vorlage.' using errcode='42501'; end if;
    if p_expected_revision is null or v_template.revision <> p_expected_revision then raise exception 'Die Vorlage wurde inzwischen geändert.' using errcode='40001'; end if;
    update public.marketplace_listing_templates set name=btrim(p_name),fields=p_fields,revision=revision+1,updated_at=now() where id=p_id::bigint returning * into v_template;
  end if;
  return public.marketplace_listing_template_document(v_template);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_start_favorite_chat (
  p_workspace_id      uuid,
  p_notification_id   uuid,
  p_request_id        uuid,
  p_text              text,
  p_offer_price_cents bigint DEFAULT NULL::bigint
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_user uuid:=(select auth.uid()); v_native public.marketplace_native_favorite_notifications; v_connection public.marketplace_connections;
  v_grant public.marketplace_local_extension_grants; v_permission public.marketplace_cloud_message_permissions; v_publication public.marketplace_account_entries;
  v_event public.marketplace_favorite_message_events; v_price numeric; v_price_cents bigint; v_offer jsonb; v_setting_version bigint; v_title text;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.team_can_sell(p_workspace_id) or not exists(select 1 from auth.users where id=v_user and not is_anonymous)
    or not public.marketplace_workspace_authorization_valid(p_workspace_id,v_user) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_native from public.marketplace_native_favorite_notifications
    where workspace_id=p_workspace_id and id=p_notification_id and not cleared and not evidence_conflict;
  if not found then raise exception 'Favorit nicht verfügbar' using errcode='P0002'; end if;
  select * into v_connection from public.marketplace_connections
    where workspace_id=p_workspace_id and id=v_native.connection_id and marketplace='vinted' for update;
  if not found or v_connection.external_account_id is distinct from v_native.owner_account_id then raise exception 'Favorit nicht verfügbar' using errcode='P0002'; end if;
  if v_connection.status<>'connected' or v_connection.account_banned then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if v_connection.execution_mode='local' then
    select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=v_connection.id for update;
    if not found or v_grant.approved_by<>v_user or not v_grant.messages_send or v_grant.revoked_at is not null or v_grant.expires_at<=clock_timestamp()
      or v_grant.external_account_id is distinct from v_connection.external_account_id then raise exception 'Nachrichtenfreigabe ungültig' using errcode='42501'; end if;
  elsif v_connection.execution_mode='cloud' then
    if not public.team_message_permission_valid(p_workspace_id,v_connection.id,v_user) then raise exception 'Nachrichtenfreigabe ungültig' using errcode='42501'; end if;
    select * into v_permission from public.marketplace_cloud_message_permissions where workspace_id=p_workspace_id and connection_id=v_connection.id for update;
  else raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  -- Dieselben Textgrenzen wie beim Versand im Browser.
  if p_request_id is null or p_text is null or char_length(btrim(p_text))=0 or char_length(p_text)>2000 or p_text ~ '[\x01-\x08\x0b\x0c\x0e-\x1f]' then
    raise exception 'Ungültige Nachricht' using errcode='22023'; end if;
  select * into v_publication from public.marketplace_account_entries
    where workspace_id=p_workspace_id and connection_id=v_connection.id and kind='publication' and external_id=v_native.item_id;
  if not found or v_publication.body->'isClosed' is distinct from 'false'::jsonb or v_publication.body->'isReserved'='true'::jsonb then
    raise exception 'Artikel nicht verfügbar' using errcode='P0002'; end if;
  if exists(select 1 from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=v_connection.id and kind='conversation' and body->>'partnerId'=v_native.actor_id) then
    raise exception 'Gespräch bereits vorhanden' using errcode='23505'; end if;
  if p_offer_price_cents is not null then
    if jsonb_typeof(v_publication.body->'price') is distinct from 'number' or coalesce(v_publication.body->>'currency','EUR')<>'EUR' then raise exception 'Ungültiger Angebotspreis' using errcode='22023'; end if;
    v_price:=(v_publication.body->>'price')::numeric;
    if v_price not between 0.01 and 1000000 or v_price<>round(v_price,2) then raise exception 'Ungültiger Angebotspreis' using errcode='22023'; end if;
    v_price_cents:=(v_price*100)::bigint;
    if p_offer_price_cents<ceil(v_price_cents/2.0) or p_offer_price_cents>=v_price_cents then raise exception 'Ungültiger Angebotspreis' using errcode='22023'; end if;
    -- Als fester Nachlass gespeichert; ändert sich der Artikelpreis bis zum Versand, entfällt das Angebot.
    v_offer:=jsonb_build_object('type','amount','value',trim_scale(round((v_price_cents-p_offer_price_cents)::numeric/100,2)));
    if public.marketplace_favorite_offer_price(v_offer,v_price_cents) is distinct from p_offer_price_cents then raise exception 'Ungültiger Angebotspreis' using errcode='22023'; end if;
  end if;
  v_title:=coalesce(nullif(v_publication.body->>'title',''),v_native.title);
  select coalesce((select version from public.marketplace_favorite_message_settings where workspace_id=p_workspace_id and connection_id=v_connection.id),1) into v_setting_version;
  select * into v_event from public.marketplace_favorite_message_events
    where workspace_id=p_workspace_id and connection_id=v_connection.id and actor_id=v_native.actor_id and item_id=v_native.item_id for update;
  if found then
    if v_event.origin='manual' and v_event.request_id=p_request_id then
      if v_event.requested_by=v_user and v_event.message_text=p_text and v_event.offer_config is not distinct from v_offer then
        return public.marketplace_read_favorite_chat_draft(p_workspace_id,p_notification_id);
      end if;
      raise exception 'Anfragekennung bereits verwendet' using errcode='23505';
    end if;
    -- Nur ein noch nicht begonnener oder ohne Versand beendeter Auftrag darf ersetzt werden.
    if not (v_event.state in ('failed','skipped','cancelled') or (v_event.origin='automation' and v_event.state='queued')) then
      raise exception 'Für diesen Favoriten läuft bereits eine Nachricht' using errcode='23505'; end if;
    update public.marketplace_favorite_message_events set origin='manual',requested_by=v_user,request_id=p_request_id,
      grant_generation=v_grant.grant_generation,cloud_authorization_version=v_permission.authorization_version,
      execution_mode=v_connection.execution_mode,external_account_id=v_connection.external_account_id,setting_version=v_setting_version,title=v_title,
      state='queued',message_text=p_text,offer_config=v_offer,message_offer_base_price_cents=case when v_offer is not null then v_price_cents end,
      offer_state='not_requested',offer_price_cents=null,claim_token=null,lease_expires_at=null,external_message_id=null,external_conversation_id=null,
      external_transaction_id=null,external_offer_id=null,error_code=null,offer_error_code=null,cloud_browser_session_id=null,cloud_worker_id=null,
      cloud_worker_epoch=null,cloud_runner_id=null,cloud_phase=null,queue_order=nextval('public.marketplace_browser_queue_order'),updated_at=clock_timestamp()
      where id=v_event.id;
  else
    insert into public.marketplace_favorite_message_events(workspace_id,connection_id,external_id,actor_id,item_id,event_at,setting_version,title,execution_mode,
      external_account_id,cloud_authorization_version,grant_generation,origin,requested_by,request_id,message_text,offer_config,message_offer_base_price_cents)
      values(p_workspace_id,v_connection.id,v_native.external_event_id,v_native.actor_id,v_native.item_id,v_native.event_at,v_setting_version,v_title,v_connection.execution_mode,
        v_connection.external_account_id,v_permission.authorization_version,v_grant.grant_generation,'manual',v_user,p_request_id,p_text,v_offer,
        case when v_offer is not null then v_price_cents end);
  end if;
  return public.marketplace_read_favorite_chat_draft(p_workspace_id,p_notification_id);
end;
$function$;

CREATE FUNCTION public.match_classified_team_sale()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
begin
  if new.platform='kleinanzeigen' and new.external_listing_id is not null and new.voided_at is null
    and public.team_role(new.workspace_id)='owner' then
    insert into public.team_sale_credits(workspace_id,publication_id,transaction_id,sale_id,inventory_id,quantity,sale_cents,commission_cents)
      select new.workspace_id,p.id,new.id::text,new.id,l.inventory_item_id,l.quantity,
        round(l.line_total*100),round(l.line_total*p.rate_bps/100)
      from public.team_publications p join public.sale_lines l on l.workspace_id=p.workspace_id and l.sale_id=new.id
      where p.workspace_id=new.workspace_id and p.marketplace='kleinanzeigen' and p.listing_id=new.external_listing_id
        and (select count(*) from public.team_publications where workspace_id=new.workspace_id
          and marketplace='kleinanzeigen' and listing_id=new.external_listing_id)=1
        and (select count(*) from public.sale_lines where workspace_id=new.workspace_id and sale_id=new.id)=1
        and not exists(select from public.team_sale_credits where publication_id=p.id and reversed_at is null)
      on conflict do nothing;
  end if;
  return new;
end;
$function$;

REVOKE ALL ON FUNCTION public.match_classified_team_sale() FROM PUBLIC;

GRANT ALL ON FUNCTION public.match_classified_team_sale() TO service_role;

CREATE FUNCTION public.match_ebay_team_sale()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
begin
  if new.status<>'imported' or new.environment<>'production' then return new; end if;
  insert into public.team_sale_credits(workspace_id,publication_id,transaction_id,sale_id,inventory_id,quantity,sale_cents,commission_cents)
    select new.workspace_id,p.id,l.id::text,new.sale_id,l.inventory_item_id,l.quantity,
      round(l.line_total*100),round(l.line_total*p.rate_bps/100)
    from public.ebay_order_snapshots s
    cross join lateral jsonb_array_elements(s.source->'lines') item
    join public.team_publications p on p.workspace_id=s.workspace_id and p.marketplace='ebay'
      and p.seller_id=s.external_account_id and p.listing_id=item->>'listingId'
    join lateral jsonb_array_elements(new.source_lines) link on link->>'lineItemId'=item->>'lineItemId'
    join public.sale_lines l on l.workspace_id=s.workspace_id and l.sale_id=new.sale_id and l.id::text=link->>'saleLineId'
    where s.workspace_id=new.workspace_id and s.source_key=new.source_key and s.environment=new.environment
    on conflict do nothing;
  return new;
end;
$function$;

REVOKE ALL ON FUNCTION public.match_ebay_team_sale() FROM PUBLIC;

GRANT ALL ON FUNCTION public.match_ebay_team_sale() TO service_role;

CREATE FUNCTION public.match_team_sale()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare items jsonb; booking uuid; published record; amount numeric; stock uuid;
begin
  if new.sale_state in ('cancelled','relisted') then
    update public.team_sale_credits c set reversed_at=clock_timestamp() from public.team_publications p
      where c.workspace_id=new.workspace_id and p.workspace_id=c.workspace_id and p.id=c.publication_id
        and p.marketplace='vinted' and p.seller_id=new.seller_account_id
        and c.transaction_id=new.transaction_id and c.reversed_at is null;
    return new;
  end if;
  if new.booked_at is null and new.sale_state<>'completed' then return new; end if;
  select e.body->'itemIds' into items from public.marketplace_account_entries e
    join public.marketplace_connections c on c.id=e.connection_id and c.workspace_id=e.workspace_id
    where e.workspace_id=new.workspace_id and c.marketplace='vinted' and c.external_account_id=new.seller_account_id
      and e.external_id=new.transaction_id and e.kind='sale' and e.body->>'sellerId'=new.seller_account_id
    order by e.observed_at desc limit 1;
  if jsonb_typeof(items) is distinct from 'array' then return new; end if;
  if new.booked_at is not null then
    select (result->'sale'->>'id')::uuid into booking from public.sale_booking_requests
      where workspace_id=new.workspace_id and booking_key=new.booking_key;
  end if;
  for published in select p.* from public.team_publications p
    where p.workspace_id=new.workspace_id and p.marketplace='vinted' and p.seller_id=new.seller_account_id
      and p.listing_id in (select jsonb_array_elements_text(items))
      and not exists(select from public.team_sale_credits c where c.publication_id=p.id
        and c.workspace_id=p.workspace_id and c.transaction_id<>new.transaction_id and c.reversed_at is null)
    order by p.id for update loop
    amount:=null;
    stock:=published.inventory_id;
    if booking is not null then
      select min(l.line_total),min(l.inventory_item_id::text)::uuid into amount,stock
        from public.sale_lines l where l.workspace_id=new.workspace_id and l.sale_id=booking and l.quantity=1
          and ((not new.is_bundle and jsonb_array_length(items)=1) or l.inventory_item_id=published.inventory_id)
        having count(*)=1;
    elsif not new.is_bundle and jsonb_array_length(items)=1 and new.currency='EUR' then
      amount:=new.amount;
    end if;
    if amount is null or amount<0 then continue; end if;
    insert into public.team_sale_credits(workspace_id,publication_id,transaction_id,sale_id,inventory_id,sale_cents,commission_cents)
      values(new.workspace_id,published.id,new.transaction_id,booking,coalesce(stock,published.inventory_id),
        round(amount*100),round(amount*published.rate_bps/100))
      on conflict(workspace_id,publication_id,transaction_id) do update
        set sale_id=excluded.sale_id,inventory_id=excluded.inventory_id
        where team_sale_credits.sale_id is null and excluded.sale_id is not null and team_sale_credits.reversed_at is null;
  end loop;
  return new;
end;
$function$;

REVOKE ALL ON FUNCTION public.match_team_sale() FROM PUBLIC;

GRANT ALL ON FUNCTION public.match_team_sale() TO service_role;

CREATE FUNCTION public.my_team_invitations()
  RETURNS TABLE (
    id           bigint,
    account_name text,
    inviter_name text,
    role         text,
    expires_at   timestamp with time zone
  )
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
  select i.id,coalesce(nullif(btrim(p.full_name),''),w.name),coalesce(nullif(btrim(inv.full_name),''),w.name),
    coalesce(r.name,case i.role when 'admin' then 'Administrator' when 'accountant' then 'Steuerberater' else 'Mitarbeiter' end),i.expires_at
  from public.team_invitations i join public.workspaces w on w.id=i.workspace_id
  join public.workspace_members m on m.workspace_id=i.workspace_id and m.role='owner'
  join public.profiles p on p.id=m.user_id join public.profiles inv on inv.id=i.invited_by
  left join public.team_roles r on r.id=i.team_role_id
  where i.invited_user_id=(select auth.uid()) and i.accepted_at is null and i.revoked_at is null
    and i.expires_at>now() and w.archived_at is null and public.workspace_access_is_valid(w.id)
  order by i.created_at desc;
$function$;

REVOKE ALL ON FUNCTION public.my_team_invitations() FROM PUBLIC;

GRANT ALL ON FUNCTION public.my_team_invitations() TO authenticated;

GRANT ALL ON FUNCTION public.my_team_invitations() TO service_role;

CREATE FUNCTION public.notify_team_access()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
begin
  perform realtime.send('{}'::jsonb,'workspace_access_changed',
    'workspace:'||coalesce(new.workspace_id,old.workspace_id)::text||':access',true);
  return null;
end;
$function$;

REVOKE ALL ON FUNCTION public.notify_team_access() FROM PUBLIC;

GRANT ALL ON FUNCTION public.notify_team_access() TO service_role;

CREATE FUNCTION public.notify_team_sale_activity()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare market text:='vinted'; area text; label text; event text:=tg_table_name||':'||new.id;
begin
  case tg_table_name
    when 'marketplace_listing_jobs','kleinanzeigen_publication_jobs' then
      if new.state not in ('confirmed','failed','outcome_unknown') or (tg_op='UPDATE' and old.state=new.state) then return new; end if;
      if tg_table_name='kleinanzeigen_publication_jobs' then market:='kleinanzeigen'; end if;
      area:='listings';
      label:=case new.state when 'confirmed' then 'Inserat bestätigt' when 'failed' then 'Inserat fehlgeschlagen' else 'Inserat prüfen' end;
      event:=event||':'||new.state;
    when 'vinted_sale_draft_sources' then
      if tg_op='UPDATE' and old.sale_state=new.sale_state then return new; end if;
      area:='sales';
      label:=case new.sale_state when 'sold' then 'Neuer Verkauf' when 'completed' then 'Verkauf abgeschlossen'
        when 'shipped' then 'Artikel verschickt' else 'Verkauf storniert' end;
      event:=event||':'||new.sale_state;
    when 'ebay_sale_notifications' then market:='ebay';area:='sales';label:='Neuer Verkauf';
    when 'marketplace_message_notifications' then area:='messages';label:='Neue Nachricht';
    when 'marketplace_favorite_notifications','marketplace_native_favorite_notifications' then area:='favorites';label:='Neuer Favorit';
    when 'marketplace_feedback_notifications' then area:='feedback';label:='Neue Bewertung';
  end case;
  insert into public.team_notifications(member_id,marketplace,category,event_key,title)
    select m.id,market,area,event,label from public.workspace_members m
    left join public.team_notification_preferences pref on pref.member_id=m.id
    where m.workspace_id=new.workspace_id and market=any(public.team_permissions(m.workspace_id,m.user_id))
      and not (area=any(coalesce(pref.muted,'{}'))) on conflict do nothing;
  return new;
end;
$function$;

REVOKE ALL ON FUNCTION public.notify_team_sale_activity() FROM PUBLIC;

GRANT ALL ON FUNCTION public.notify_team_sale_activity() TO service_role;

CREATE FUNCTION public.reserve_team_listing_credits (
  p_id            uuid,
  p_user_id       uuid,
  p_workspace_id  uuid,
  p_operation     text,
  p_model         text,
  p_credits       integer,
  p_monthly_limit integer,
  p_run_id        uuid
)
  RETURNS text
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
declare payer uuid; result text;
begin
  perform 1 from public.workspace_members where workspace_id=p_workspace_id and (user_id=p_user_id or role='owner') for share;
  payer:=public.team_credit_owner(p_workspace_id,p_user_id);
  result:=public.reserve_listing_ai_credits(p_id,payer,p_workspace_id,p_operation,p_model,p_credits,p_monthly_limit,p_run_id);
  if result='reserved' then update public.listing_ai_usage set actor_id=p_user_id where id=p_id; end if;
  return result;
end;
$function$;

REVOKE ALL ON FUNCTION public.reserve_team_listing_credits(uuid, uuid, uuid, text, text, integer, integer, uuid) FROM PUBLIC;

GRANT ALL ON FUNCTION public.reserve_team_listing_credits(uuid, uuid, uuid, text, text, integer, integer, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.reserve_vinted_photo_background_mask (
  p_user_id      uuid,
  p_workspace_id uuid,
  p_input_hash   text,
  p_provider     text,
  p_model        text
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
declare
  v_mask public.vinted_photo_background_masks;
  v_id uuid;
  v_path text;
begin
  if p_user_id is null or p_workspace_id is null
    or not public.user_can_access_workspace(p_workspace_id, p_user_id)
    or not exists (
      select 1 from public.workspace_members m
      join public.workspaces w on w.id = m.workspace_id
      where m.workspace_id = p_workspace_id and m.user_id = p_user_id
        and 'vinted'=any(public.team_permissions(p_workspace_id,p_user_id)) and w.archived_at is null
    ) then
    raise exception 'Kein Zugriff auf dieses Konto.' using errcode = '42501';
  end if;
  if p_input_hash is null or p_input_hash !~ '^[a-f0-9]{64}$'
    or p_provider is distinct from 'openai'
    or p_model is null or length(btrim(p_model)) not between 1 and 120 then
    raise exception 'Ungueltige Maskendaten.' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_workspace_id::text, 460));
  select * into v_mask from public.vinted_photo_background_masks m
    where m.workspace_id = p_workspace_id and m.input_hash = p_input_hash and m.status = 'completed'
      and m.provider = 'openai' and m.model = btrim(p_model)
      and m.storage_path is not null
      and exists (select 1 from storage.objects o where o.bucket_id = 'marketplace-listing-masks' and o.name = m.storage_path)
    order by m.created_at desc limit 1;
  if found then
    return jsonb_build_object('id', v_mask.id, 'storagePath', v_mask.storage_path, 'cached', true);
  end if;
  if exists (select 1 from public.vinted_photo_background_masks where workspace_id = p_workspace_id and provider = 'openai' and status = 'pending' and created_at > now() - interval '3 minutes') then
    return jsonb_build_object('error', 'mask_busy');
  end if;
  update public.vinted_photo_background_masks set status = 'unknown', error_code = 'interrupted', finished_at = now()
    where workspace_id = p_workspace_id and provider = 'openai' and status = 'pending';
  v_id := gen_random_uuid();
  v_path := p_workspace_id::text || '/' || v_id::text || '.png';
  insert into public.vinted_photo_background_masks(id, workspace_id, user_id, input_hash, provider, model, storage_path)
    values (v_id, p_workspace_id, p_user_id, p_input_hash, p_provider, btrim(p_model), v_path) returning * into v_mask;
  return jsonb_build_object('id', v_mask.id, 'storagePath', v_mask.storage_path, 'cached', false);
end;
$function$;

CREATE FUNCTION public.respond_team_invitation (
  p_id     bigint,
  p_accept boolean
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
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
$function$;

REVOKE ALL ON FUNCTION public.respond_team_invitation(bigint, boolean) FROM PUBLIC;

GRANT ALL ON FUNCTION public.respond_team_invitation(bigint, boolean) TO authenticated;

GRANT ALL ON FUNCTION public.respond_team_invitation(bigint, boolean) TO service_role;

CREATE FUNCTION public.reverse_team_commission()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
begin
  if tg_table_name='returns' then
    if new.restock_action in ('restock_ready','restock_repair','write_off') then
      update public.team_sale_credits set reversed_at=clock_timestamp()
        where workspace_id=new.workspace_id and sale_id=new.sale_id and reversed_at is null
        and (inventory_id=new.inventory_item_id or (new.inventory_item_id is null and new.is_full_refund)
          or (new.inventory_item_id is null and
          (select count(*) from public.sale_lines where workspace_id=new.workspace_id and sale_id=new.sale_id)=1));
    end if;
  elsif new.voided_at is not null then
    update public.team_sale_credits set reversed_at=clock_timestamp()
      where workspace_id=new.workspace_id and sale_id=new.id and reversed_at is null;
  end if;
  return new;
end;
$function$;

REVOKE ALL ON FUNCTION public.reverse_team_commission() FROM PUBLIC;

GRANT ALL ON FUNCTION public.reverse_team_commission() TO service_role;

CREATE FUNCTION public.revoke_member_ai_connections()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
begin
  if tg_op='DELETE' or new.role='member' then
    update public.ai_connections set revoked_at=now() where user_id=coalesce(new.user_id,old.user_id)
      and workspace_id=coalesce(new.workspace_id,old.workspace_id) and revoked_at is null;
  end if;
  return null;
end;
$function$;

REVOKE ALL ON FUNCTION public.revoke_member_ai_connections() FROM PUBLIC;

GRANT ALL ON FUNCTION public.revoke_member_ai_connections() TO service_role;

CREATE FUNCTION public.save_team_commission (
  p_workspace_id uuid,
  p_member_id    uuid,
  p_rate_bps     integer,
  p_payout_cents bigint
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare label text; available bigint;
begin
  perform 1 from public.workspace_members where workspace_id=p_workspace_id and user_id=(select auth.uid())
    and role='owner' for share;
  if not found or public.team_role(p_workspace_id) is distinct from 'owner'
    or p_rate_bps is null or p_rate_bps not between 0 and 10000 or p_payout_cents is null or p_payout_cents<0
    then raise exception 'team_forbidden' using errcode='42501'; end if;
  select coalesce(nullif(p.full_name,''),p.email,'Teammitglied') into label
    from public.workspace_members m join public.profiles p on p.id=m.user_id
    where m.workspace_id=p_workspace_id and m.id=p_member_id and m.role='member' for share of m;
  if found then
    insert into public.team_commission_rates(workspace_id,member_id,member_name,rate_bps)
      values(p_workspace_id,p_member_id,label,p_rate_bps)
      on conflict(workspace_id,member_id) do update set rate_bps=excluded.rate_bps,member_name=excluded.member_name;
  else
    perform 1 from public.team_commission_rates where workspace_id=p_workspace_id and member_id=p_member_id
      and rate_bps=p_rate_bps for update;
    if not found or p_payout_cents=0 then raise exception 'team_forbidden' using errcode='42501'; end if;
  end if;
  if p_payout_cents>0 then
    select balance_cents into available from public.team_commission_summary(p_workspace_id) where member_id=p_member_id;
    if available is null or p_payout_cents>available then raise exception 'invalid_payout' using errcode='22023'; end if;
    insert into public.team_payouts(workspace_id,member_id,amount_cents) values(p_workspace_id,p_member_id,p_payout_cents);
  end if;
end;
$function$;

REVOKE ALL ON FUNCTION public.save_team_commission(uuid, uuid, integer, bigint) FROM PUBLIC;

GRANT ALL ON FUNCTION public.save_team_commission(uuid, uuid, integer, bigint) TO authenticated;

GRANT ALL ON FUNCTION public.save_team_commission(uuid, uuid, integer, bigint) TO service_role;

CREATE FUNCTION public.save_team_role (
  p_workspace_id uuid,
  p_id           bigint,
  p_name         text,
  p_permissions  text[]
)
  RETURNS bigint
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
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
$function$;

REVOKE ALL ON FUNCTION public.save_team_role(uuid, bigint, text, text[]) FROM PUBLIC;

GRANT ALL ON FUNCTION public.save_team_role(uuid, bigint, text, text[]) TO authenticated;

GRANT ALL ON FUNCTION public.save_team_role(uuid, bigint, text, text[]) TO service_role;

CREATE FUNCTION public.team_action_allowed (
  p_workspace_id uuid,
  p_actor        uuid,
  p_kind         text
)
  RETURNS boolean
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
  select coalesce(p_kind in ('listing_category_read','listing_content_read','listing_content_save','listing_edit_read',
    'listing_edit_save','listing_edit_intent','listing_delete','price_save','conversations_read','shipping_label_request')
    and public.team_cloud_seller(p_workspace_id,p_actor),false);
$function$;

REVOKE ALL ON FUNCTION public.team_action_allowed(uuid, uuid, text) FROM PUBLIC;

GRANT ALL ON FUNCTION public.team_action_allowed(uuid, uuid, text) TO service_role;

CREATE FUNCTION public.team_can_read_settings (
  p_workspace_id uuid
)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
  select public.can_access_workspace(p_workspace_id) and not exists(select from public.workspace_members
    where workspace_id=p_workspace_id and user_id=(select auth.uid()) and role='member');
$function$;

REVOKE ALL ON FUNCTION public.team_can_read_settings(uuid) FROM PUBLIC;

GRANT ALL ON FUNCTION public.team_can_read_settings(uuid) TO authenticated;

GRANT ALL ON FUNCTION public.team_can_read_settings(uuid) TO service_role;

CREATE FUNCTION public.team_can_sell (
  p_workspace_id uuid
)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
  select public.marketplace_can_manage(p_workspace_id) or (
    public.team_role(p_workspace_id) is not distinct from 'member' and public.team_has_permission(p_workspace_id,'vinted')
    and exists(select from auth.users where id=(select auth.uid()) and not is_anonymous and deleted_at is null
      and coalesce(banned_until<=now(),true)));
$function$;

REVOKE ALL ON FUNCTION public.team_can_sell(uuid) FROM PUBLIC;

GRANT ALL ON FUNCTION public.team_can_sell(uuid) TO authenticated;

GRANT ALL ON FUNCTION public.team_can_sell(uuid) TO service_role;

CREATE FUNCTION public.team_candidate (
  p_workspace_id uuid,
  p_query        text
)
  RETURNS TABLE (
    user_id      uuid,
    display_name text,
    handle       text
  )
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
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
$function$;

REVOKE ALL ON FUNCTION public.team_candidate(uuid, text) FROM PUBLIC;

GRANT ALL ON FUNCTION public.team_candidate(uuid, text) TO authenticated;

GRANT ALL ON FUNCTION public.team_candidate(uuid, text) TO service_role;

CREATE FUNCTION public.team_cloud_seller (
  p_workspace_id uuid,
  p_actor        uuid
)
  RETURNS boolean
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
  select public.team_seller_valid(p_workspace_id,p_actor) and exists(
    select from public.workspace_members owner where owner.workspace_id=p_workspace_id and owner.role='owner'
      and public.marketplace_sync_authorization_valid(p_workspace_id,owner.user_id));
$function$;

REVOKE ALL ON FUNCTION public.team_cloud_seller(uuid, uuid) FROM PUBLIC;

GRANT ALL ON FUNCTION public.team_cloud_seller(uuid, uuid) TO service_role;

CREATE FUNCTION public.team_commission_summary (
  p_workspace_id uuid
)
  RETURNS TABLE (
    member_id     uuid,
    member_name   text,
    rate_bps      integer,
    listed        bigint,
    sold          bigint,
    paid_cents    bigint,
    balance_cents bigint
  )
  LANGUAGE sql
  STABLE
  SET search_path TO ''
  AS $function$
  select r.member_id,r.member_name,r.rate_bps,s.listed,s.sold,p.paid,(s.earned-p.paid)::bigint
  from public.team_commission_rates r
  cross join lateral (select count(distinct pub.id) as listed,coalesce(sum(c.quantity) filter(where c.reversed_at is null),0) as sold,
    coalesce(sum(c.commission_cents) filter(where c.reversed_at is null),0) as earned
    from public.team_publications pub left join public.team_sale_credits c
    on c.workspace_id=pub.workspace_id and c.publication_id=pub.id
    where pub.workspace_id=r.workspace_id and pub.member_id=r.member_id) s
  cross join lateral (select coalesce(sum(amount_cents),0)::bigint as paid from public.team_payouts
    where workspace_id=r.workspace_id and member_id=r.member_id) p
  where r.workspace_id=p_workspace_id and public.team_role(p_workspace_id)='owner';
$function$;

REVOKE ALL ON FUNCTION public.team_commission_summary(uuid) FROM PUBLIC;

GRANT ALL ON FUNCTION public.team_commission_summary(uuid) TO authenticated;

GRANT ALL ON FUNCTION public.team_commission_summary(uuid) TO service_role;

CREATE FUNCTION public.team_credit_balance (
  p_workspace_id uuid,
  p_actor        uuid
)
  RETURNS jsonb
  LANGUAGE sql
  STABLE
  SET search_path TO ''
  AS $function$
  with payer as (select public.team_credit_owner(p_workspace_id,p_actor) as id),
    balance as (select id,public.account_beta_credit_balance(id,p_workspace_id) as value from payer)
  select value || jsonb_build_object('purchasedAvailable',public.listing_ai_purchased_credit_balance(id),
    'purchasedUsed',coalesce((select sum(least(u.credits,u.purchased_credits)) from public.listing_ai_usage u
      where u.user_id=balance.id and u.created_at>=coalesce((value->>'periodStart')::timestamptz,date_trunc('month',now(),'UTC'))),0),
    'unlimited',exists(select from public.platform_operators o where o.user_id=balance.id),
    'isOwner',id=p_actor) from balance;
$function$;

REVOKE ALL ON FUNCTION public.team_credit_balance(uuid, uuid) FROM PUBLIC;

GRANT ALL ON FUNCTION public.team_credit_balance(uuid, uuid) TO service_role;

CREATE FUNCTION public.team_credit_owner (
  p_workspace_id uuid,
  p_actor        uuid
)
  RETURNS uuid
  LANGUAGE plpgsql
  STABLE
  SET search_path TO ''
  AS $function$
declare payer uuid;
begin
  if not coalesce('vinted'=any(public.team_permissions(p_workspace_id,p_actor)),false) then
    raise exception 'team_forbidden' using errcode='42501'; end if;
  select user_id into strict payer from public.workspace_members where workspace_id=p_workspace_id and role='owner';
  return payer;
end;
$function$;

REVOKE ALL ON FUNCTION public.team_credit_owner(uuid, uuid) FROM PUBLIC;

GRANT ALL ON FUNCTION public.team_credit_owner(uuid, uuid) TO service_role;

CREATE FUNCTION public.team_ebay_seller (
  p_workspace_id uuid
)
  RETURNS uuid
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
  select case when public.team_role(p_workspace_id) in ('owner','admin') then (select auth.uid())
    when public.team_role(p_workspace_id)='member' and public.team_has_permission(p_workspace_id,'ebay') then
      (select user_id from public.workspace_members where workspace_id=p_workspace_id and role='owner') end;
$function$;

REVOKE ALL ON FUNCTION public.team_ebay_seller(uuid) FROM PUBLIC;

GRANT ALL ON FUNCTION public.team_ebay_seller(uuid) TO authenticated;

GRANT ALL ON FUNCTION public.team_ebay_seller(uuid) TO service_role;

CREATE FUNCTION public.team_has_permission (
  p_workspace_id uuid,
  p_area         text
)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
  select coalesce(p_area=any(public.team_permissions(p_workspace_id,(select auth.uid()))),false);
$function$;

REVOKE ALL ON FUNCTION public.team_has_permission(uuid, text) FROM PUBLIC;

GRANT ALL ON FUNCTION public.team_has_permission(uuid, text) TO authenticated;

GRANT ALL ON FUNCTION public.team_has_permission(uuid, text) TO service_role;

CREATE FUNCTION public.team_listing_permission_valid (
  p_permission_id bigint,
  p_user_id       uuid,
  p_version       bigint DEFAULT NULL::bigint
)
  RETURNS boolean
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
  select exists(select from public.marketplace_listing_permissions p where p.id=p_permission_id
    and (p.approved_by=p_user_id or (p.execution_mode='cloud' and public.team_seller_valid(p.workspace_id,p_user_id)))
    and public.marketplace_listing_permission_valid(p.id,p.approved_by,p_version));
$function$;

REVOKE ALL ON FUNCTION public.team_listing_permission_valid(bigint, uuid, bigint) FROM PUBLIC;

GRANT ALL ON FUNCTION public.team_listing_permission_valid(bigint, uuid, bigint) TO service_role;

CREATE FUNCTION public.team_lock_listing_workspace (
  p_workspace_id uuid
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
begin
  perform 1 from public.workspaces where id=p_workspace_id for share;
  if not coalesce(public.team_can_sell(p_workspace_id),false) then raise exception 'team_forbidden' using errcode='42501'; end if;
end;
$function$;

REVOKE ALL ON FUNCTION public.team_lock_listing_workspace(uuid) FROM PUBLIC;

GRANT ALL ON FUNCTION public.team_lock_listing_workspace(uuid) TO service_role;

CREATE FUNCTION public.team_message_permission_valid (
  p_workspace_id  uuid,
  p_connection_id uuid,
  p_user_id       uuid,
  p_version       bigint DEFAULT NULL::bigint
)
  RETURNS boolean
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
  select exists(select from public.marketplace_cloud_message_permissions grantor
    where grantor.workspace_id=p_workspace_id and grantor.connection_id=p_connection_id
      and (grantor.approved_by=p_user_id or public.team_cloud_seller(p_workspace_id,p_user_id))
      and public.marketplace_cloud_message_permission_valid(p_workspace_id,p_connection_id,grantor.approved_by,p_version));
$function$;

REVOKE ALL ON FUNCTION public.team_message_permission_valid(uuid, uuid, uuid, bigint) FROM PUBLIC;

GRANT ALL ON FUNCTION public.team_message_permission_valid(uuid, uuid, uuid, bigint) TO service_role;

CREATE FUNCTION public.team_notification_settings (
  p_workspace_id uuid,
  p_muted        text[] DEFAULT NULL::text[]
)
  RETURNS text[]
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
declare member uuid;
begin
  select id into strict member from public.workspace_members where user_id=(select auth.uid())
    and workspace_id=p_workspace_id and public.team_role(p_workspace_id) in ('admin','member','owner');
  if p_muted is not null then
    insert into public.team_notification_preferences(member_id,muted) values(member,p_muted)
      on conflict(member_id) do update set muted=excluded.muted;
  end if;
  return coalesce((select muted from public.team_notification_preferences where member_id=member),'{}');
end;
$function$;

REVOKE ALL ON FUNCTION public.team_notification_settings(uuid, text[]) FROM PUBLIC;

GRANT ALL ON FUNCTION public.team_notification_settings(uuid, text[]) TO authenticated;

GRANT ALL ON FUNCTION public.team_notification_settings(uuid, text[]) TO service_role;

CREATE FUNCTION public.team_permissions (
  p_workspace_id uuid,
  p_user_id      uuid
)
  RETURNS text[]
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
  select case when m.role in ('owner','admin') then array['inventory','finance','vinted','ebay','kleinanzeigen']
    when m.role='accountant' then array['finance']
    else coalesce(r.permissions, array['vinted']) end
  from public.workspace_members m join public.workspaces w on w.id=m.workspace_id
  left join public.team_roles r on r.workspace_id=m.workspace_id
    and (r.id=m.team_role_id or (m.team_role_id is null and r.name='Mitarbeiter'))
  where m.user_id=p_user_id and m.workspace_id=p_workspace_id and w.archived_at is null
    and public.workspace_access_is_valid(p_workspace_id);
$function$;

REVOKE ALL ON FUNCTION public.team_permissions(uuid, uuid) FROM PUBLIC;

GRANT ALL ON FUNCTION public.team_permissions(uuid, uuid) TO service_role;

CREATE FUNCTION public.team_role (
  p_workspace_id uuid
)
  RETURNS text
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
  select m.role from public.workspace_members m join public.workspaces w on m.workspace_id=w.id
  where m.user_id=(select auth.uid()) and m.workspace_id=p_workspace_id
    and w.archived_at is null and public.workspace_access_is_valid(p_workspace_id);
$function$;

REVOKE ALL ON FUNCTION public.team_role(uuid) FROM PUBLIC;

GRANT ALL ON FUNCTION public.team_role(uuid) TO authenticated;

GRANT ALL ON FUNCTION public.team_role(uuid) TO service_role;

CREATE FUNCTION public.team_seller_valid (
  p_workspace_id uuid,
  p_actor        uuid
)
  RETURNS boolean
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
  select exists(select from public.workspace_members m join auth.users u on u.id=m.user_id
    where m.workspace_id=p_workspace_id and m.user_id=p_actor and m.role='member'
      and not u.is_anonymous and u.deleted_at is null and coalesce(u.banned_until<=clock_timestamp(),true)
      and 'vinted'=any(public.team_permissions(p_workspace_id,p_actor)) for share of m,u);
$function$;

REVOKE ALL ON FUNCTION public.team_seller_valid(uuid, uuid) FROM PUBLIC;

GRANT ALL ON FUNCTION public.team_seller_valid(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.vinted_photo_background_mask_usage (
  p_workspace_id uuid
)
  RETURNS jsonb
  LANGUAGE sql
  STABLE
  SET search_path TO ''
  AS $function$
  select case
    when not public.team_can_sell(p_workspace_id) then '[]'::jsonb
    else coalesce((
      select jsonb_agg(to_jsonb(summary)) from (
        select provider, count(*) as requests,
          count(*) filter (where status = 'completed') as completed_requests,
          count(*) filter (where estimated_cost_usd is null and status <> 'failed') as unknown_cost_requests,
          sum(estimated_cost_usd) as estimated_cost_usd
        from public.vinted_photo_background_masks
        where workspace_id = p_workspace_id and created_at > now() - interval '30 days'
        group by provider order by provider
      ) as summary
    ), '[]'::jsonb)
  end;
$function$;

CREATE FUNCTION public.workspace_license_access()
  RETURNS TABLE (
    workspace_id  uuid,
    access_status text,
    ends_at       timestamp with time zone,
    server_time   timestamp with time zone
  )
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
  select member.workspace_id,
    case when application.revoked_at is not null then 'revoked'
      when license.status = 'pending' then 'pending'
      when license.status = 'suspended' then 'suspended'
      when paid.until > now() then 'active'
      when license.account_subscription_id is not null then 'expired'
      when license.ended_at is not null then 'ended'
      when not public.workspace_access_is_valid(member.workspace_id) then 'expired'
      else 'active' end,
    case when paid.until > now() then paid.until
      when license.ends_at > now() and not public.workspace_access_is_valid(member.workspace_id) then null
      else license.ends_at end,now()
  from public.workspace_members member
  left join public.workspace_licenses license on license.workspace_id = member.workspace_id
  left join public.beta_applications application on application.id = license.beta_application_id
  cross join lateral (select public.account_subscription_workspace_paid_until(member.workspace_id) as until) paid
  where member.user_id = (select auth.uid());
$function$;

REVOKE ALL ON FUNCTION public.workspace_license_access() FROM PUBLIC;

GRANT ALL ON FUNCTION public.workspace_license_access() TO service_role;

ALTER TABLE public.team_invitations
  ALTER COLUMN email DROP NOT NULL;

ALTER TABLE public.team_invitations
  ALTER COLUMN token_hash DROP NOT NULL;

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.activity_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('sales');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.activity_logs
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'management'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.app_notifications
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('management');

CREATE POLICY "Keine allgemeinen Kontomeldungen für Mitarbeiter" ON public.app_notifications
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text])));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.bank_transactions
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('finance');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.bank_transactions
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'finance'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.brands
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('sales');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.brands
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.carrier_configs
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('management');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.carrier_configs
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'management'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.cash_wallet_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('finance');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.cash_wallet_sessions
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'finance'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.catalog_product_groups
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('sales');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.catalog_product_groups
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.catalog_product_media
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('inventory');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.catalog_product_media
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.catalog_products
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('inventory');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.catalog_products
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE TRIGGER match_ebay_team_sale
  AFTER INSERT ON public.ebay_order_bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.match_ebay_team_sale();

CREATE TRIGGER notify_team_sale_activity
  AFTER INSERT ON public.ebay_sale_notifications
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_team_sale_activity();

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.email_confirmations
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('management');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.email_confirmations
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'management'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.expense_categories
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('finance');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.expense_categories
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'finance'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.expense_documents
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('finance');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.expense_documents
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'finance'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.expense_recurring_rules
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('finance');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.expense_recurring_rules
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'finance'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.expenses
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('finance');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.expenses
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'finance'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.inventory_items
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('inventory');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.inventory_items
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.inventory_reconciliation_events
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.invoice_items
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('finance', 'invoices', 'invoice_id');

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.invoices
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('finance');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.invoices
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'finance'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.item_costs
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('inventory', 'inventory_items', 'inventory_item_id');

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.item_media
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('sales', 'inventory_items', 'inventory_item_id');

CREATE TRIGGER capture_team_publication
  AFTER INSERT OR UPDATE OF state ON public.kleinanzeigen_publication_jobs
  FOR EACH ROW
  EXECUTE FUNCTION public.capture_team_publication();

CREATE TRIGGER notify_team_sale_activity
  AFTER INSERT OR UPDATE OF state ON public.kleinanzeigen_publication_jobs
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_team_sale_activity();

ALTER TABLE public.listing_ai_usage
  ADD COLUMN actor_id uuid;

COMMENT ON COLUMN public.listing_ai_usage.actor_id IS 'Ausführende Person. user_id bleibt der Kostenträger.';

ALTER TABLE public.listing_ai_usage
  ADD CONSTRAINT listing_ai_usage_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX listing_ai_usage_actor ON public.listing_ai_usage (actor_id);

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.listing_images
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('sales');

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.listings
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('sales');

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.market_research
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('management');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.market_research
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'management'::text)));

CREATE TRIGGER notify_team_sale_activity
  AFTER INSERT ON public.marketplace_favorite_notifications
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_team_sale_activity();

CREATE TRIGGER notify_team_sale_activity
  AFTER INSERT ON public.marketplace_feedback_notifications
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_team_sale_activity();

CREATE POLICY "Eigene Inseratentwürfe lesen" ON public.marketplace_listing_drafts
  FOR SELECT
  TO authenticated
  USING (((deleted_at IS NULL) AND public.team_can_sell(workspace_id)));

CREATE POLICY "Eigene Inseratbilder lesen" ON public.marketplace_listing_images
  FOR SELECT
  TO authenticated
  USING (public.team_can_sell(workspace_id));

CREATE TRIGGER capture_team_publication
  AFTER INSERT OR UPDATE OF state ON public.marketplace_listing_jobs
  FOR EACH ROW
  EXECUTE FUNCTION public.capture_team_publication();

CREATE TRIGGER notify_team_sale_activity
  AFTER INSERT OR UPDATE OF state ON public.marketplace_listing_jobs
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_team_sale_activity();

CREATE POLICY "Eigene Inserataufträge lesen" ON public.marketplace_listing_jobs
  FOR SELECT
  TO authenticated
  USING (public.team_can_sell(workspace_id));

CREATE POLICY "Administrators read listing statistics" ON public.marketplace_listing_metric_observations
  FOR SELECT
  TO authenticated
  USING (public.team_can_sell(workspace_id));

CREATE POLICY "Inseratoriginale lesen" ON public.marketplace_listing_photo_sources
  FOR SELECT
  TO authenticated
  USING (public.team_can_sell(workspace_id));

CREATE POLICY "Administrators read statistic items" ON public.marketplace_listing_statistic_items
  FOR SELECT
  TO authenticated
  USING (public.team_can_sell(workspace_id));

CREATE POLICY "Eigene Inseratvorlagen lesen" ON public.marketplace_listing_templates
  FOR SELECT
  TO authenticated
  USING (public.team_can_sell(workspace_id));

CREATE TRIGGER notify_team_sale_activity
  AFTER INSERT ON public.marketplace_message_notifications
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_team_sale_activity();

CREATE TRIGGER notify_team_sale_activity
  AFTER INSERT ON public.marketplace_native_favorite_notifications
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_team_sale_activity();

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.marketplace_user_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('sales');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.number_assignments
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'management'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.number_series
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'management'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.offline_purchase_entries
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('inventory');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.offline_purchase_entries
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.price_tracked_items
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('management');

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.purchase_costs
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('inventory');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.purchase_costs
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.purchase_documents
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.purchase_lines
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('inventory');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.purchase_lines
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.purchase_package_capture_requests
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.purchase_receipt_requests
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.purchases
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('inventory');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.purchases
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.record_comments
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('sales');

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.research_comparables
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('management', 'market_research', 'research_id');

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.research_queries
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('management');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.research_queries
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'management'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.returns
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('management');

CREATE TRIGGER reverse_team_commission
  AFTER INSERT OR UPDATE OF restock_action ON public.returns
  FOR EACH ROW
  EXECUTE FUNCTION public.reverse_team_commission();

CREATE POLICY "Freigabe für Verkaufsbuchungen" ON public.returns
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING
    (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text) OR
    public.team_has_permission(workspace_id, 'finance'::text)));

CREATE POLICY "Freigabe für Verkaufsbuchungen" ON public.sale_booking_requests
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING
    (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text) OR
    public.team_has_permission(workspace_id, 'finance'::text)));

CREATE POLICY "Freigabe für Verkaufsbuchungen" ON public.sale_corrections
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING
    (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text) OR
    public.team_has_permission(workspace_id, 'finance'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.sale_cost_entries
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('inventory');

CREATE POLICY "Freigabe für Verkaufsbuchungen" ON public.sale_cost_entries
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING
    (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text) OR
    public.team_has_permission(workspace_id, 'finance'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.sale_drafts
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('sales');

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.sale_line_lot_allocations
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('inventory');

CREATE POLICY "Freigabe für Verkaufsbuchungen" ON public.sale_line_lot_allocations
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING
    (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text) OR
    public.team_has_permission(workspace_id, 'finance'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.sale_lines
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('inventory');

CREATE POLICY "Freigabe für Verkaufsbuchungen" ON public.sale_lines
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING
    (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text) OR
    public.team_has_permission(workspace_id, 'finance'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.sale_platform_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('management');

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.sales
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('inventory');

CREATE CONSTRAINT TRIGGER match_classified_team_sale
  AFTER INSERT ON public.sales DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION public.match_classified_team_sale();

CREATE TRIGGER reverse_team_commission
  AFTER UPDATE OF voided_at ON public.sales
  FOR EACH ROW
  EXECUTE FUNCTION public.reverse_team_commission();

CREATE POLICY "Freigabe für Verkaufsbuchungen" ON public.sales
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING
    (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text) OR
    public.team_has_permission(workspace_id, 'finance'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.shipping_orders
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('sales');

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.sniper_favorites
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('sales');

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.sniper_watchlists
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('sales');

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.sources
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('management');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.sources
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.stock_lots
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('inventory');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.stock_lots
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.stock_movements
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('inventory');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.stock_movements
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.stock_removals
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('inventory');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.stock_removals
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.store_order_items
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('sales', 'store_orders', 'store_order_id');

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.store_orders
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('sales');

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.store_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('management');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.store_settings
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'management'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.suppliers
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('management');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.suppliers
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.tax_advisor_configs
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('management');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.tax_advisor_configs
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'finance'::text)));

CREATE TABLE public.team_commission_rates (
  id           bigint  GENERATED ALWAYS AS IDENTITY NOT NULL,
  workspace_id uuid    NOT NULL,
  member_id    uuid    NOT NULL,
  member_name  text    NOT NULL,
  rate_bps     integer DEFAULT 0 NOT NULL
);

COMMENT ON TABLE public.team_commission_rates IS 'Satz je Mitgliedschaft in Hundertstelprozent. Abrechnungen bleiben beim Austritt erhalten.';

ALTER TABLE public.team_commission_rates
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.team_commission_rates
  ADD CONSTRAINT team_commission_rates_pkey PRIMARY KEY (id);

ALTER TABLE public.team_commission_rates
  ADD CONSTRAINT team_commission_rates_rate_bps_check CHECK (rate_bps >= 0 AND rate_bps <= 10000);

ALTER TABLE public.team_commission_rates
  ADD CONSTRAINT team_commission_rates_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE public.team_commission_rates
  ADD CONSTRAINT team_commission_rates_workspace_id_member_id_key UNIQUE (workspace_id, member_id);

revoke all on public.team_commission_rates from public,anon,authenticated;
GRANT SELECT ON public.team_commission_rates TO authenticated;

GRANT ALL ON public.team_commission_rates TO service_role;

CREATE POLICY "Abrechnung erhalten" ON public.team_commission_rates
  FOR DELETE
  TO authenticated
  USING (false);

CREATE POLICY "Inhaber liest Abrechnung" ON public.team_commission_rates
  FOR SELECT
  TO authenticated
  USING ((public.team_role(workspace_id) = 'owner'::text));

CREATE POLICY "Nur über Funktion anlegen" ON public.team_commission_rates
  FOR INSERT
  TO authenticated
  WITH CHECK (false);

CREATE POLICY "Nur über Funktion ändern" ON public.team_commission_rates
  FOR UPDATE
  TO authenticated
  USING (false)
  WITH CHECK (false);

ALTER TABLE public.team_invitations
  ADD COLUMN invited_user_id uuid;

ALTER TABLE public.team_invitations
  ADD CONSTRAINT invitation_target CHECK (invited_user_id IS NULL AND token_hash IS NOT NULL AND email IS NOT NULL OR invited_user_id IS
    NOT NULL AND token_hash IS NULL AND email IS NULL);

ALTER TABLE public.team_invitations
  ADD CONSTRAINT team_invitations_invited_user_id_fkey FOREIGN KEY (invited_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public.team_invitations
  ADD COLUMN declined_at timestamp with time zone;

ALTER TABLE public.team_invitations
  ADD CONSTRAINT invitation_declined CHECK (declined_at IS NULL OR revoked_at IS NOT NULL);

ALTER TABLE public.team_invitations
  ADD COLUMN team_role_id bigint;

ALTER TABLE public.team_invitations
  ADD CONSTRAINT invitation_team_role_kind CHECK (team_role_id IS NULL OR role = 'member'::text);

CREATE INDEX team_invitations_user ON public.team_invitations (invited_user_id, workspace_id);

CREATE INDEX team_invitations_team_role ON public.team_invitations (workspace_id, team_role_id);

CREATE TABLE public.team_notification_preferences (
  id        bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  member_id uuid   NOT NULL,
  muted     text[] DEFAULT '{}'::text[] NOT NULL
);

COMMENT ON TABLE public.team_notification_preferences IS 'Persönlich deaktivierte Meldungen dieses Teamkontos.';

ALTER TABLE public.team_notification_preferences
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.team_notification_preferences
  ADD CONSTRAINT team_notification_preferences_member_id_fkey FOREIGN KEY (member_id) REFERENCES public.workspace_members(id) ON DELETE CASCADE;

ALTER TABLE public.team_notification_preferences
  ADD CONSTRAINT team_notification_preferences_member_id_key UNIQUE (member_id);

ALTER TABLE public.team_notification_preferences
  ADD CONSTRAINT team_notification_preferences_muted_check CHECK (muted <@ ARRAY['listings'::text, 'sales'::text, 'messages'::text, 'favorites'::text, 'feedback'::text]);

ALTER TABLE public.team_notification_preferences
  ADD CONSTRAINT team_notification_preferences_pkey PRIMARY KEY (id);

revoke all on public.team_notification_preferences from public,anon,authenticated;
GRANT INSERT, SELECT ON public.team_notification_preferences TO authenticated;

GRANT UPDATE (muted) ON public.team_notification_preferences TO authenticated;

GRANT ALL ON public.team_notification_preferences TO service_role;

CREATE POLICY "Auswahl mit Mitgliedschaft löschen" ON public.team_notification_preferences
  FOR DELETE
  TO authenticated
  USING (false);

CREATE POLICY "Eigene Auswahl lesen" ON public.team_notification_preferences
  FOR SELECT
  TO authenticated
  USING ((member_id IN ( SELECT workspace_members.id
   FROM public.workspace_members
  WHERE (workspace_members.user_id = ( SELECT auth.uid() AS uid)))));

CREATE POLICY "Eigene Auswahl speichern" ON public.team_notification_preferences
  FOR INSERT
  TO authenticated
  WITH CHECK ((member_id IN ( SELECT workspace_members.id
   FROM public.workspace_members
  WHERE (workspace_members.user_id = ( SELECT auth.uid() AS uid)))));

CREATE POLICY "Eigene Auswahl ändern" ON public.team_notification_preferences
  FOR UPDATE
  TO authenticated
  USING ((member_id IN ( SELECT workspace_members.id
   FROM public.workspace_members
  WHERE (workspace_members.user_id = ( SELECT auth.uid() AS uid)))))
  WITH CHECK ((member_id IN ( SELECT workspace_members.id
   FROM public.workspace_members
  WHERE (workspace_members.user_id = ( SELECT auth.uid() AS uid)))));

CREATE TABLE public.team_notifications (
  id          bigint                   GENERATED ALWAYS AS IDENTITY NOT NULL,
  member_id   uuid                     NOT NULL,
  marketplace text                     NOT NULL,
  category    text                     NOT NULL,
  event_key   text                     NOT NULL,
  title       text                     NOT NULL,
  created_at  timestamp with time zone DEFAULT now() NOT NULL,
  read        boolean                  DEFAULT false NOT NULL
);

COMMENT ON TABLE public.team_notifications IS 'Persönliche Glocke je Mitgliedschaft ohne Konto-, Support- oder Abrechnungsdaten.';

ALTER TABLE public.team_notifications
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.team_notifications
  ADD CONSTRAINT team_notifications_category_check CHECK (category = ANY (ARRAY['listings'::text, 'sales'::text, 'messages'::text, 'favorites'::text, 'feedback'::text]));

ALTER TABLE public.team_notifications
  ADD CONSTRAINT team_notifications_member_id_event_key_key UNIQUE (member_id, event_key);

ALTER TABLE public.team_notifications
  ADD CONSTRAINT team_notifications_member_id_fkey FOREIGN KEY (member_id) REFERENCES public.workspace_members(id) ON DELETE CASCADE;

ALTER TABLE public.team_notifications
  ADD CONSTRAINT team_notifications_pkey PRIMARY KEY (id);

revoke all on public.team_notifications from public,anon,authenticated;
GRANT DELETE, SELECT ON public.team_notifications TO authenticated;

GRANT UPDATE (read) ON public.team_notifications TO authenticated;

GRANT ALL ON public.team_notifications TO service_role;

CREATE INDEX team_notifications_recent ON public.team_notifications (member_id, created_at DESC);

CREATE POLICY "Eigene Meldungen lesen" ON public.team_notifications
  FOR SELECT
  TO authenticated
  USING ((EXISTS ( SELECT
   FROM public.workspace_members m
  WHERE ((m.id = team_notifications.member_id) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND public.team_has_permission(m.workspace_id, team_notifications.marketplace)))));

CREATE POLICY "Eigene Meldungen löschen" ON public.team_notifications
  FOR DELETE
  TO authenticated
  USING ((EXISTS ( SELECT
   FROM public.workspace_members m
  WHERE ((m.id = team_notifications.member_id) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND public.team_has_permission(m.workspace_id, team_notifications.marketplace)))));

CREATE POLICY "Eigene Meldungen markieren" ON public.team_notifications
  FOR UPDATE
  TO authenticated
  USING ((EXISTS ( SELECT
   FROM public.workspace_members m
  WHERE ((m.id = team_notifications.member_id) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND public.team_has_permission(m.workspace_id, team_notifications.marketplace)))))
  WITH CHECK ((EXISTS ( SELECT
   FROM public.workspace_members m
  WHERE ((m.id = team_notifications.member_id) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND public.team_has_permission(m.workspace_id, team_notifications.marketplace)))));

CREATE POLICY "Nur Anbieterereignisse übernehmen" ON public.team_notifications
  FOR INSERT
  TO authenticated
  WITH CHECK (false);

CREATE TABLE public.team_payouts (
  id           bigint                   GENERATED ALWAYS AS IDENTITY NOT NULL,
  workspace_id uuid                     NOT NULL,
  member_id    uuid                     NOT NULL,
  paid_at      timestamp with time zone DEFAULT now() NOT NULL,
  amount_cents bigint                   NOT NULL
);

COMMENT ON TABLE public.team_payouts IS 'Vom Inhaber bestätigte manuelle Auszahlungen.';

ALTER TABLE public.team_payouts
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.team_payouts
  ADD CONSTRAINT team_payouts_amount_cents_check CHECK (amount_cents > 0);

ALTER TABLE public.team_payouts
  ADD CONSTRAINT team_payouts_pkey PRIMARY KEY (id);

ALTER TABLE public.team_payouts
  ADD CONSTRAINT team_payouts_workspace_id_member_id_fkey FOREIGN KEY (workspace_id, member_id) REFERENCES public.team_commission_rates(workspace_id, member_id) ON DELETE CASCADE;

revoke all on public.team_payouts from public,anon,authenticated;
GRANT SELECT ON public.team_payouts TO authenticated;

GRANT ALL ON public.team_payouts TO service_role;

CREATE INDEX team_payouts_member ON public.team_payouts (workspace_id, member_id);

CREATE POLICY "Abrechnung erhalten" ON public.team_payouts
  FOR DELETE
  TO authenticated
  USING (false);

CREATE POLICY "Inhaber liest Abrechnung" ON public.team_payouts
  FOR SELECT
  TO authenticated
  USING ((public.team_role(workspace_id) = 'owner'::text));

CREATE POLICY "Nur über Funktion anlegen" ON public.team_payouts
  FOR INSERT
  TO authenticated
  WITH CHECK (false);

CREATE POLICY "Nur über Funktion ändern" ON public.team_payouts
  FOR UPDATE
  TO authenticated
  USING (false)
  WITH CHECK (false);

CREATE TABLE public.team_publications (
  id           bigint                   GENERATED ALWAYS AS IDENTITY NOT NULL,
  workspace_id uuid                     NOT NULL,
  member_id    uuid                     NOT NULL,
  marketplace  text                     NOT NULL,
  seller_id    text                     NOT NULL,
  listing_id   text                     NOT NULL,
  verified_at  timestamp with time zone NOT NULL,
  inventory_id uuid,
  rate_bps     integer                  NOT NULL
);

COMMENT ON TABLE public.team_publications IS 'Eine bestätigte Veröffentlichung je Anbieterartikel mit unveränderlichem Satz.';

ALTER TABLE public.team_publications
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.team_publications
  ADD CONSTRAINT team_publications_pkey PRIMARY KEY (id);

ALTER TABLE public.team_publications
  ADD CONSTRAINT team_publications_rate_bps_check CHECK (rate_bps >= 0 AND rate_bps <= 10000);

ALTER TABLE public.team_publications
  ADD CONSTRAINT team_publications_workspace_id_id_key UNIQUE (workspace_id, id);

ALTER TABLE public.team_publications
  ADD CONSTRAINT team_publications_workspace_id_marketplace_seller_id_listin_key UNIQUE (workspace_id, marketplace, seller_id, listing_id);

ALTER TABLE public.team_publications
  ADD CONSTRAINT team_publications_workspace_id_member_id_fkey FOREIGN KEY (workspace_id, member_id) REFERENCES public.team_commission_rates(workspace_id, member_id)
    ON DELETE CASCADE;

revoke all on public.team_publications from public,anon,authenticated;
GRANT SELECT ON public.team_publications TO authenticated;

GRANT ALL ON public.team_publications TO service_role;

CREATE INDEX team_publications_member ON public.team_publications (workspace_id, member_id);

CREATE POLICY "Abrechnung erhalten" ON public.team_publications
  FOR DELETE
  TO authenticated
  USING (false);

CREATE POLICY "Inhaber liest Abrechnung" ON public.team_publications
  FOR SELECT
  TO authenticated
  USING ((public.team_role(workspace_id) = 'owner'::text));

CREATE POLICY "Nur über Funktion anlegen" ON public.team_publications
  FOR INSERT
  TO authenticated
  WITH CHECK (false);

CREATE POLICY "Nur über Funktion ändern" ON public.team_publications
  FOR UPDATE
  TO authenticated
  USING (false)
  WITH CHECK (false);

CREATE TABLE public.team_roles (
  id           bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  workspace_id uuid   NOT NULL,
  name         text   NOT NULL,
  permissions  text[] NOT NULL
);

COMMENT ON TABLE public.team_roles IS 'Verkaufsrollen je Konto. Ohne eigene Definition gilt für Mitarbeiter Vinted samt Versand.';

ALTER TABLE public.team_roles
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.team_roles
  ADD CONSTRAINT team_roles_name_check
    CHECK
    (name = btrim(name) AND char_length(name) >= 2 AND char_length(name) <= 48 AND name !~ '[[:cntrl:]]'::text AND (lower(name) <> ALL (ARRAY['inhaber'::text,
    'administrator'::text, 'steuerberater'::text])));

ALTER TABLE public.team_roles
  ADD CONSTRAINT team_roles_permissions_check
    CHECK
    (permissions <@ ARRAY['inventory'::text, 'finance'::text, 'vinted'::text, 'ebay'::text, 'kleinanzeigen'::text] AND cardinality(permissions) >= 1 AND cardinality(permissions) <=
    5);

ALTER TABLE public.team_roles
  ADD CONSTRAINT team_roles_pkey PRIMARY KEY (id);

ALTER TABLE public.team_roles
  ADD CONSTRAINT team_roles_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE public.team_roles
  ADD CONSTRAINT team_roles_workspace_id_id_key UNIQUE (workspace_id, id);

ALTER TABLE public.team_invitations
  ADD CONSTRAINT invitation_team_role FOREIGN KEY (workspace_id, team_role_id) REFERENCES public.team_roles(workspace_id, id);

revoke all on public.team_roles from public,anon,authenticated;
GRANT SELECT ON public.team_roles TO authenticated;

GRANT ALL ON public.team_roles TO service_role;

CREATE UNIQUE INDEX team_roles_name ON public.team_roles (workspace_id, lower(name));

CREATE POLICY "Rollen nur per Funktion anlegen" ON public.team_roles
  FOR INSERT
  TO authenticated
  WITH CHECK (false);

CREATE POLICY "Rollen nur per Funktion ändern" ON public.team_roles
  FOR UPDATE
  TO authenticated
  USING (false)
  WITH CHECK (false);

CREATE POLICY "Teamverwaltung liest Rollen" ON public.team_roles
  FOR SELECT
  TO authenticated
  USING (public.can_administer_workspace(workspace_id));

CREATE POLICY "Zugeordnete Rollen behalten" ON public.team_roles
  FOR DELETE
  TO authenticated
  USING (false);

CREATE TABLE public.team_sale_credits (
  id               bigint                   GENERATED ALWAYS AS IDENTITY NOT NULL,
  workspace_id     uuid                     NOT NULL,
  publication_id   bigint                   NOT NULL,
  transaction_id   text                     NOT NULL,
  sale_id          uuid,
  inventory_id     uuid,
  sold_at          timestamp with time zone DEFAULT now() NOT NULL,
  quantity         integer                  DEFAULT 1 NOT NULL,
  sale_cents       bigint                   NOT NULL,
  commission_cents bigint                   NOT NULL,
  reversed_at      timestamp with time zone
);

COMMENT ON TABLE public.team_sale_credits IS 'Einmaliger Provisionsanspruch je bestätigter Verkaufsposition. Eine Stornierung bleibt nachvollziehbar.';

ALTER TABLE public.team_sale_credits
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.team_sale_credits
  ADD CONSTRAINT team_sale_credits_commission_cents_check CHECK (commission_cents >= 0);

ALTER TABLE public.team_sale_credits
  ADD CONSTRAINT team_sale_credits_pkey PRIMARY KEY (id);

ALTER TABLE public.team_sale_credits
  ADD CONSTRAINT team_sale_credits_quantity_check CHECK (quantity > 0);

ALTER TABLE public.team_sale_credits
  ADD CONSTRAINT team_sale_credits_sale_cents_check CHECK (sale_cents >= 0);

ALTER TABLE public.team_sale_credits
  ADD CONSTRAINT team_sale_credits_workspace_id_publication_id_fkey FOREIGN KEY (workspace_id, publication_id) REFERENCES public.team_publications(workspace_id, id)
    ON DELETE CASCADE;

ALTER TABLE public.team_sale_credits
  ADD CONSTRAINT team_sale_credits_workspace_id_publication_id_transaction_i_key UNIQUE (workspace_id, publication_id, transaction_id);

revoke all on public.team_sale_credits from public,anon,authenticated;
GRANT SELECT ON public.team_sale_credits TO authenticated;

GRANT ALL ON public.team_sale_credits TO service_role;

CREATE INDEX team_sale_credits_sale ON public.team_sale_credits (workspace_id, sale_id);

CREATE POLICY "Abrechnung erhalten" ON public.team_sale_credits
  FOR DELETE
  TO authenticated
  USING (false);

CREATE POLICY "Inhaber liest Abrechnung" ON public.team_sale_credits
  FOR SELECT
  TO authenticated
  USING ((public.team_role(workspace_id) = 'owner'::text));

CREATE POLICY "Nur über Funktion anlegen" ON public.team_sale_credits
  FOR INSERT
  TO authenticated
  WITH CHECK (false);

CREATE POLICY "Nur über Funktion ändern" ON public.team_sale_credits
  FOR UPDATE
  TO authenticated
  USING (false)
  WITH CHECK (false);

CREATE POLICY "Administrators read their Vinted category fields" ON public.vinted_category_field_snapshots
  FOR SELECT
  TO authenticated
  USING ((public.team_can_sell(workspace_id) AND (EXISTS ( SELECT 1
   FROM public.marketplace_connections c
  WHERE
    ((c.id = vinted_category_field_snapshots.connection_id) AND (c.workspace_id = vinted_category_field_snapshots.workspace_id) AND (c.marketplace = 'vinted'::text) AND
    (c.external_account_id = vinted_category_field_snapshots.external_account_id) AND (c.status = 'connected'::text))))));

CREATE POLICY "Eigene Vinted-Mediathek anlegen" ON public.vinted_media_library
  FOR INSERT
  TO authenticated
  WITH CHECK ((public.team_can_sell(workspace_id) AND ((split_part(storage_path, '/'::text, 1))::uuid = workspace_id) AND (created_by = ( SELECT auth.uid() AS uid))));

CREATE POLICY "Eigene Vinted-Mediathek lesen" ON public.vinted_media_library
  FOR SELECT
  TO authenticated
  USING (public.team_can_sell(workspace_id));

CREATE POLICY "Eigene Vinted-Mediathek löschen" ON public.vinted_media_library
  FOR DELETE
  TO authenticated
  USING (public.team_can_sell(workspace_id));

CREATE POLICY "Eigene Fotomasken lesen" ON public.vinted_photo_background_masks
  FOR SELECT
  TO authenticated
  USING (public.team_can_sell(workspace_id));

CREATE POLICY "Hintergrundvorlagen im Arbeitsbereich anlegen" ON public.vinted_photo_background_templates
  FOR INSERT
  TO authenticated
  WITH CHECK (public.team_can_sell(workspace_id));

CREATE POLICY "Hintergrundvorlagen im Arbeitsbereich lesen" ON public.vinted_photo_background_templates
  FOR SELECT
  TO authenticated
  USING (public.team_can_sell(workspace_id));

CREATE TRIGGER match_team_sale
  AFTER INSERT OR UPDATE ON public.vinted_sale_draft_sources
  FOR EACH ROW
  EXECUTE FUNCTION public.match_team_sale();

CREATE TRIGGER notify_team_sale_activity
  AFTER INSERT OR UPDATE OF sale_state ON public.vinted_sale_draft_sources
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_team_sale_activity();

CREATE POLICY "Administrators read their Vinted selling tree" ON public.vinted_selling_category_snapshots
  FOR SELECT
  TO authenticated
  USING ((public.team_can_sell(workspace_id) AND (EXISTS ( SELECT 1
   FROM public.marketplace_connections c
  WHERE
    ((c.id = vinted_selling_category_snapshots.connection_id) AND (c.workspace_id = vinted_selling_category_snapshots.workspace_id) AND (c.marketplace = 'vinted'::text) AND
    (c.external_account_id = vinted_selling_category_snapshots.external_account_id) AND (c.status = 'connected'::text))))));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.webhook_configs
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('management');

CREATE POLICY webhook_configs_delete ON public.webhook_configs
  FOR DELETE
  TO authenticated
  USING (public.can_administer_workspace(workspace_id));

CREATE POLICY webhook_configs_insert ON public.webhook_configs
  FOR INSERT
  TO authenticated
  WITH CHECK (public.can_administer_workspace(workspace_id));

CREATE POLICY webhook_configs_select ON public.webhook_configs
  FOR SELECT
  TO authenticated
  USING (public.can_administer_workspace(workspace_id));

CREATE POLICY webhook_configs_update ON public.webhook_configs
  FOR UPDATE
  TO authenticated
  USING (public.can_administer_workspace(workspace_id))
  WITH CHECK (public.can_administer_workspace(workspace_id));

CREATE TRIGGER guard_team_changes
  BEFORE INSERT OR DELETE OR UPDATE ON public.workspace_company_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_changes('management');

CREATE POLICY "Bereichsfreigabe des Teams" ON public.workspace_company_profiles
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'management'::text)));

ALTER TABLE public.workspace_members
  ADD COLUMN team_role_id bigint;

ALTER TABLE public.workspace_members
  ADD CONSTRAINT member_team_role FOREIGN KEY (workspace_id, team_role_id) REFERENCES public.team_roles(workspace_id, id);

ALTER TABLE public.workspace_members
  ADD CONSTRAINT member_team_role_kind CHECK (team_role_id IS NULL OR role = 'member'::text);

CREATE INDEX workspace_member_team_role ON public.workspace_members (workspace_id, team_role_id);

CREATE TRIGGER notify_team_access
  AFTER INSERT OR DELETE OR UPDATE OF ROLE, team_role_id ON public.workspace_members
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_team_access();

CREATE TRIGGER revoke_member_ai_connections
  AFTER DELETE OR UPDATE OF ROLE ON public.workspace_members
  FOR EACH ROW
  EXECUTE FUNCTION public.revoke_member_ai_connections();

CREATE POLICY "Mitglied entfernen" ON public.workspace_members
  FOR DELETE
  TO authenticated
  USING
    (((user_id = ( SELECT auth.uid() AS uid)) OR ((ROLE = 'owner'::text) AND public.can_administer_workspace(workspace_id)) OR (public.team_role(workspace_id) = 'owner'::text) OR
    ((public.team_role(workspace_id) = 'admin'::text) AND (ROLE = ANY (ARRAY['member'::text, 'accountant'::text])))));

CREATE POLICY "Mitgliedschaften lesen" ON public.workspace_members
  FOR SELECT
  TO authenticated
  USING (((user_id = ( SELECT auth.uid() AS uid)) OR public.can_administer_workspace(workspace_id)));

CREATE POLICY "Mitgliedsrolle aendern" ON public.workspace_members
  FOR UPDATE
  TO authenticated
  USING
    ((((ROLE = 'owner'::text) AND public.can_administer_workspace(workspace_id)) OR ((user_id <> ( SELECT auth.uid() AS uid)) AND ((public.team_role(workspace_id) = 'owner'::text)
    OR ((public.team_role(workspace_id) = 'admin'::text) AND (ROLE = ANY (ARRAY['member'::text, 'accountant'::text])))))))
  WITH CHECK (((public.team_role(workspace_id) = 'owner'::text) OR ((public.team_role(workspace_id) = 'admin'::text) AND (role <> ALL (ARRAY['owner'::text, 'admin'::text])))));

-- Vom Kontrollabgleich ermittelte Standardrechte der Datenbank entfernen.
REVOKE ALL ON FUNCTION public.capture_ebay_team_publication(uuid, uuid, text) FROM authenticated;
REVOKE ALL ON FUNCTION public.capture_team_publication() FROM authenticated;
REVOKE ALL ON FUNCTION public.create_team_email_invitation(uuid, uuid, text, text, bigint, text, timestamp WITH time zone) FROM authenticated;
REVOKE ALL ON FUNCTION public.guard_team_changes() FROM authenticated;
REVOKE ALL ON FUNCTION public.match_classified_team_sale() FROM authenticated;
REVOKE ALL ON FUNCTION public.match_ebay_team_sale() FROM authenticated;
REVOKE ALL ON FUNCTION public.match_team_sale() FROM authenticated;
REVOKE ALL ON FUNCTION public.notify_team_access() FROM authenticated;
REVOKE ALL ON FUNCTION public.notify_team_sale_activity() FROM authenticated;
REVOKE ALL ON FUNCTION public.reserve_team_listing_credits(uuid, uuid, uuid, text, text, integer, integer, uuid) FROM authenticated;
REVOKE ALL ON FUNCTION public.reverse_team_commission() FROM authenticated;
REVOKE ALL ON FUNCTION public.revoke_member_ai_connections() FROM authenticated;
REVOKE ALL ON FUNCTION public.team_action_allowed(uuid, uuid, text) FROM authenticated;
REVOKE ALL ON FUNCTION public.team_cloud_seller(uuid, uuid) FROM authenticated;
REVOKE ALL ON FUNCTION public.team_credit_balance(uuid, uuid) FROM authenticated;
REVOKE ALL ON FUNCTION public.team_credit_owner(uuid, uuid) FROM authenticated;
REVOKE ALL ON FUNCTION public.team_listing_permission_valid(bigint, uuid, bigint) FROM authenticated;
REVOKE ALL ON FUNCTION public.team_lock_listing_workspace(uuid) FROM authenticated;
REVOKE ALL ON FUNCTION public.team_message_permission_valid(uuid, uuid, uuid, bigint) FROM authenticated;
REVOKE ALL ON FUNCTION public.team_permissions(uuid, uuid) FROM authenticated;
REVOKE ALL ON FUNCTION public.team_seller_valid(uuid, uuid) FROM authenticated;
REVOKE ALL ON FUNCTION public.workspace_license_access() FROM authenticated;
