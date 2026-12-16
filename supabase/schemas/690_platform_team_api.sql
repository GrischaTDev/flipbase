-- Interne Verwaltung über community_request. Ausschließlich die angemeldete ID bestimmt den Zugriff.
create function public.platform_team_directory()
returns jsonb language sql stable security invoker set search_path = '' as $$
  with people as (
    select o.user_id, null::bigint as invitation_id,r.id as role_id,null::timestamptz as expires_at
      from public.platform_operators o cross join public.platform_roles r where r.code='admin'
    union all
    select m.user_id,case when m.accepted_at is null then m.id end,m.role_id,
      case when m.accepted_at is null then m.expires_at end
      from public.platform_memberships m
      where (m.accepted_at is not null or m.expires_at>now())
        and not exists(select from public.platform_operators where user_id=m.user_id)
  )
  select jsonb_build_object(
    'ownerId',(select user_id from public.platform_owners),
    'roles',(select jsonb_agg(jsonb_build_object('id',r.id,'code',r.code,'name',r.name,'permissions',r.permissions) order by r.id)
              from public.platform_roles r),
    'members',(select jsonb_agg(jsonb_build_object('userId',p.user_id,'roleId',p.role_id,'expiresAt',p.expires_at,
      'invitationId',p.invitation_id,'email',u.email,'name',cp.display_name)
      order by (o.user_id is not null) desc,p.invitation_id nulls first,u.email)
      from people p join auth.users u on u.id=p.user_id left join public.community_profiles cp on cp.user_id=p.user_id
      left join public.platform_owners o on o.user_id=p.user_id),
    'events',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'action',e.action,'at',e.created_at,
      'actor',a.email,'subject',s.email,'before',e.before_role,'after',e.after_role) order by e.id desc)
       from public.platform_team_events e left join auth.users a on a.id=e.actor_id left join auth.users s on s.id=e.subject_id),'[]'::jsonb));
$$;

-- Bei einem Rechtewechsel Aufgaben wieder freigeben. Berechtigung und Benachrichtigung
-- müssen auch für bereits geöffnete Sitzungen übereinstimmen.
create function public.platform_team_refresh(p_user uuid)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if not ('tickets'=any(public.platform_permissions(p_user))) then
    update public.support_tickets set assigned_id=null where assigned_id=p_user;
  end if;
  delete from public.community_notifications n where n.recipient_id=p_user
    and n.target in ('reports','feedback_admin','team','privacy_admin','team_invite')
    and not public.community_notice_allowed(p_user,n.target,n.entity);
  perform public.community_signal(p_user);
end;
$$;

create function public.platform_team_request(p_action text,p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  actor uuid:=(select auth.uid());
  owner_id uuid;
  subject uuid;
  target public.platform_memberships;
  requested public.platform_roles;
  previous public.platform_roles;
  was_admin boolean;
  role_name text;
  requested_rights text[];
  changed_user uuid;
  term text;
  prior text;
  next_name text;
begin
  if actor is null then raise insufficient_privilege; end if;
  if p_action='team_invitation' then
    return (select jsonb_build_object('id',m.id,'role',r.name,'permissions',r.permissions,
       'admin',coalesce(r.code='admin',false),'expiresAt',m.expires_at)
      from public.platform_memberships m join public.platform_roles r on r.id=m.role_id
      where m.user_id=actor and m.accepted_at is null and m.expires_at>now());
  end if;
  if p_action='team_directory' and public.is_platform_operator() then
    return public.platform_team_directory();
  end if;
  if p_action='team_search' and public.is_platform_operator() then
    perform public.community_limit('team_search',40,60);
    term:=lower(btrim(coalesce(p_payload->>'query','')));
    return coalesce((select jsonb_agg(row_to_json(candidate)) from (
      select u.id as "userId",u.email,coalesce(nullif(btrim(p.full_name),''),c.display_name) as name,
          count(*) over() as total
        from auth.users u
        left join public.profiles p on p.id=u.id
        left join public.community_profiles c on c.user_id=u.id
        where u.email_confirmed_at is not null and u.deleted_at is null and coalesce(u.banned_until<=now(),true)
          and (term='' or strpos(lower(u.email),term)>0 or strpos(lower(p.full_name),term)>0
            or strpos(lower(c.display_name),term)>0)
          and not exists(select from public.platform_operators where user_id=u.id)
          and not exists(select from public.platform_memberships where user_id=u.id and (accepted_at is not null or expires_at>now()))
        order by lower(coalesce(nullif(btrim(p.full_name),''),c.display_name,u.email)),u.email,u.id
        limit greatest(1,least(12, (p_payload->>'limit')::integer))
        offset greatest(0,(p_payload->>'offset')::integer)
    ) candidate),'[]'::jsonb);
  end if;

  -- Alle Teamänderungen sperren dieselbe Eigentümerzeile vor der Rechteprüfung.
  select user_id into owner_id from public.platform_owners for update;
  if owner_id is null then raise exception 'Das Hauptkonto ist noch nicht eingerichtet.'; end if;
  if p_action in ('team_accept','team_decline') then
    subject:=actor;
    select * into target from public.platform_memberships where user_id=actor and id=(p_payload->>'id')::bigint
      and accepted_at is null and expires_at>now() for update;
    if not found or public.is_platform_operator() then raise exception 'Diese Einladung ist nicht mehr gültig.'; end if;
    select * into requested from public.platform_roles where id=target.role_id;
    if p_action='team_accept' then
      if not exists(select from public.platform_operators where user_id=target.invited_by)
        or (requested.code='admin' and target.invited_by<>owner_id)
        or not exists(select from auth.users where id=actor and email_confirmed_at is not null
          and deleted_at is null and coalesce(banned_until<=now(),true)) then
        raise exception 'Diese Einladung ist nicht mehr gültig.';
      end if;
      next_name:=requested.name;
      if requested.code='admin' then
        insert into public.platform_operators(user_id) values(actor);
        delete from public.platform_memberships where id=target.id;
      else
        update public.platform_memberships set accepted_at=now() where id=target.id;
      end if;
    else
      prior:=requested.name;
      delete from public.platform_memberships where id=target.id;
    end if;
  elsif not public.is_platform_operator() then
    raise exception 'Keine Berechtigung zur Teamverwaltung.';
  elsif p_action='team_save_role' then
    if actor<>owner_id then raise exception 'Nur das Hauptkonto darf Rollen definieren.'; end if;
    role_name:=btrim(p_payload->>'name');
    if coalesce(char_length(role_name),0) not between 2 and 40 or
       lower(regexp_replace(role_name,'[^[:alnum:]]','','g')) in ('admin','administrator','hauptadmin','superadmin','flipbase','support','moderation','moderator') then
      raise exception 'Wähle einen anderen Rollennamen.';
    end if;
    requested_rights:=array(select distinct value from jsonb_array_elements_text(p_payload->'permissions') order by value);
    if cardinality(requested_rights)=0 or not requested_rights <@ array['moderate','private_reports','tickets','feedback'] then
      raise exception 'Ungültige Berechtigungen.';
    end if;
    if exists(select from public.platform_roles where lower(name)=lower(role_name) and id is distinct from (p_payload->>'id')::bigint) then
      raise exception 'Dieser Rollenname ist vergeben.';
    end if;
    if p_payload->>'id' is null then
      insert into public.platform_roles(name,permissions) values(role_name,requested_rights) returning * into requested;
    else
      select * into previous from public.platform_roles where id=(p_payload->>'id')::bigint and code is null for update;
      if not found then raise exception 'Systemrollen sind geschützt.'; end if;
      prior:=previous.name||' · '||array_to_string(previous.permissions,', ');
      update public.platform_roles set name=role_name,permissions=requested_rights where id=previous.id returning * into requested;
      -- Geänderte Rechte dürfen nicht mit einer veralteten Einladung angenommen werden.
      for changed_user in delete from public.platform_memberships where role_id=requested.id and accepted_at is null returning user_id loop
        perform public.platform_team_refresh(changed_user);
      end loop;
      for changed_user in select user_id from public.platform_memberships where role_id=requested.id loop
        perform public.platform_team_refresh(changed_user);
      end loop;
    end if;
    next_name:=requested.name||' · '||array_to_string(requested_rights,', ');
  elsif p_action in ('team_invite','team_change','team_remove','team_cancel') then
    subject:=(p_payload->>'userId')::uuid;
    if subject is null or subject in (actor,owner_id) then raise exception 'Dieses Konto ist geschützt.'; end if;
    select * into target from public.platform_memberships where user_id=subject for update;
    was_admin:=exists(select from public.platform_operators where user_id=subject);
    select * into previous from public.platform_roles where (was_admin and code='admin') or (not was_admin and id=target.role_id);
    prior:=previous.name;
    if p_action in ('team_invite','team_change') then
      select * into requested from public.platform_roles where id=(p_payload->>'roleId')::bigint;
      if not found then raise exception 'Die Rolle ist nicht verfügbar.'; end if;
      next_name:=requested.name;
    end if;
    if actor<>owner_id and (was_admin or previous.code='admin' or requested.code='admin') then
      raise exception 'Nur das Hauptkonto darf Adminrechte ändern.';
    end if;
    if p_action='team_invite' then
      if was_admin or (target.id is not null and (target.accepted_at is not null or target.expires_at>now()))
        or not exists(select from auth.users where id=subject and email_confirmed_at is not null
              and deleted_at is null and coalesce(banned_until<=now(),true)) then
        raise exception 'Dieses Konto kann nicht eingeladen werden.';
      end if;
      delete from public.platform_memberships where id=target.id;
      insert into public.platform_memberships(user_id,role_id,invited_by) values(subject,requested.id,actor) returning * into target;
      perform public.community_notify(subject,'team_invite','team_invite',target.id::text);
    elsif p_action='team_cancel' then
      if target.accepted_at is not null or target.id is null or target.id is distinct from (p_payload->>'id')::bigint then
        raise exception 'Diese Einladung ist nicht mehr offen.';
      end if;
      delete from public.platform_memberships where id=target.id;
    else
      if not was_admin and target.accepted_at is null then raise exception 'Kein aktives Mitglied.'; end if;
      if previous.id is distinct from (p_payload->>'previousId')::bigint then raise exception 'Die Rolle hat sich geändert. Bitte neu laden.'; end if;
      if was_admin then
        delete from public.platform_operators where user_id=subject;
        for changed_user in delete from public.platform_memberships where invited_by=subject and accepted_at is null returning user_id loop
          perform public.platform_team_refresh(changed_user);
        end loop;
      end if;
      delete from public.platform_memberships where user_id=subject;
      if p_action='team_change' then
        if requested.code='admin' then
          insert into public.platform_operators(user_id) values(subject);
        else
          insert into public.platform_memberships(user_id,role_id,invited_by,accepted_at) values(subject,requested.id,actor,now());
        end if;
      end if;
    end if;
  else
    raise exception 'Unbekannte Teamaktion.';
  end if;

  insert into public.platform_team_events(actor_id,subject_id,action,before_role,after_role)
    values(actor,subject,p_action,prior,next_name);
  if subject is not null then perform public.platform_team_refresh(subject); end if;
  perform public.community_admin_signal();
  perform public.community_signal(null);
  return null;
end;
$$;
revoke all on function public.platform_team_directory(),public.platform_team_refresh(uuid),
  public.platform_team_request(text,jsonb) from public,anon,authenticated;
