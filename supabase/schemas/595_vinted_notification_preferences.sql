-- Gemeinsame Benachrichtigungsfilter; Importfassungen und Zeitgrenzen gehören zum jeweiligen Konto.
create table public.marketplace_vinted_notification_preferences (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  section text not null check (section in ('favorites','messages')),
  preferences jsonb not null check (jsonb_typeof(preferences) = 'object'
    and not jsonb_path_exists(preferences, '$.* ? (@.type() != "boolean")')
    and case when section='favorites' then preferences - 'favorites' = '{}'::jsonb
      else preferences - array['messages','offers','orders','order_completed','shipping','ready_for_pickup','delivered','payments','feedback','other'] = '{}'::jsonb end),
  version bigint not null default 1 check (version > 0),
  unique (workspace_id, section)
);
comment on table public.marketplace_vinted_notification_preferences is 'Gemeinsame Vinted-Benachrichtigungen je Arbeitsbereich für bestehende und zukünftige Konten.';
alter table public.marketplace_vinted_notification_preferences enable row level security;
revoke all on public.marketplace_vinted_notification_preferences from public, anon, authenticated, service_role;
grant select on public.marketplace_vinted_notification_preferences to authenticated;
create policy "Administrators read shared notification preferences" on public.marketplace_vinted_notification_preferences
  for select to authenticated using (public.marketplace_can_manage(workspace_id));
revoke all on sequence public.marketplace_vinted_notification_preferences_id_seq from public, anon, authenticated, service_role;

create or replace function public.marketplace_read_vinted_notification_preferences(p_workspace_id uuid,p_section text)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare v_setting public.marketplace_vinted_notification_preferences; v_categories jsonb;
begin
  if not public.marketplace_can_manage(p_workspace_id) then raise exception 'Zugriff verweigert' using errcode='42501'; end if;
  if p_section is null or p_section not in ('favorites','messages') then raise exception 'Unbekannte Meldungseinstellung' using errcode='22023'; end if;
  select * into v_setting from public.marketplace_vinted_notification_preferences where workspace_id=p_workspace_id and section=p_section;
  if p_section='favorites' then
    return jsonb_build_object('workspaceId',p_workspace_id,'enabled',coalesce((v_setting.preferences->>'favorites')::boolean,true),'version',coalesce(v_setting.version,0));
  end if;
  v_categories:=public.marketplace_notification_categories(true,v_setting.preferences);
  return jsonb_build_object('workspaceId',p_workspace_id,'enabled',v_categories->'messages','categories',v_categories,'version',coalesce(v_setting.version,0));
end;
$$;

create or replace function public.marketplace_apply_notification_preferences(p_workspace_id uuid,p_connection_id uuid,p_section text,p_preferences jsonb)
returns void language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_setting public.marketplace_message_notification_settings;
  v_current jsonb; v_new jsonb; v_changed_since jsonb; v_favorites boolean;
begin
  if p_section='favorites' then
    v_favorites:=(p_preferences->>'favorites')::boolean;
    insert into public.marketplace_favorite_notification_settings as s (workspace_id,connection_id,enabled)
      values (p_workspace_id,p_connection_id,v_favorites)
      on conflict (workspace_id,connection_id) do update set enabled=excluded.enabled,version=s.version+1,baseline_pending=true
        where s.enabled<>excluded.enabled;
    return;
  end if;
  select * into v_setting from public.marketplace_message_notification_settings
    where workspace_id=p_workspace_id and connection_id=p_connection_id for update;
  v_current:=public.marketplace_notification_categories(v_setting.enabled,v_setting.categories);
  v_new:=v_current || p_preferences;
  -- Nur umgeschaltete Kategorien erhalten eine neue Zeitgrenze. Unveränderte behalten die bisherige Quelle.
  select jsonb_object_agg(c.key,extract(epoch from date_trunc('second',clock_timestamp())))
    into v_changed_since from jsonb_each(v_new) c where v_current->c.key <> c.value;
  if v_changed_since is null then return; end if;
  insert into public.marketplace_message_notification_settings as s (workspace_id,connection_id,enabled,categories,category_enabled_since)
    values(p_workspace_id,p_connection_id,(v_new->>'messages')::boolean,v_new,v_changed_since)
    on conflict (workspace_id,connection_id) do update set enabled=excluded.enabled,categories=excluded.categories,
      category_enabled_since=s.category_enabled_since || excluded.category_enabled_since,version=s.version+1;
end;
$$;

-- Die bisherigen Konto-RPCs rufen denselben Schreibweg nach ihrer Versionsprüfung auf.
create or replace function public.marketplace_share_notification_preferences(p_workspace_id uuid,p_section text,p_patch jsonb,p_source_connection_id uuid default null)
returns void language plpgsql volatile security invoker set search_path = '' as $$
declare v_current jsonb; v_new jsonb; v_connection uuid;
begin
  perform pg_advisory_xact_lock(91731,1);
  select preferences into v_current from public.marketplace_vinted_notification_preferences
    where workspace_id=p_workspace_id and section=p_section for update;
  v_current:=coalesce(v_current,case when p_section='favorites' then '{"favorites":true}'::jsonb else public.marketplace_notification_categories(true,null) end);
  v_new:=v_current || p_patch;
  if v_new=v_current then return; end if;
  insert into public.marketplace_vinted_notification_preferences as s (workspace_id,section,preferences)
    values(p_workspace_id,p_section,v_new) on conflict (workspace_id,section) do update set preferences=excluded.preferences,version=s.version+1;
  for v_connection in select id from public.marketplace_connections where workspace_id=p_workspace_id and marketplace='vinted'
    and id is distinct from p_source_connection_id order by id loop
    perform public.marketplace_apply_notification_preferences(p_workspace_id,v_connection,p_section,v_new);
  end loop;
end;
$$;

create or replace function public.marketplace_set_vinted_notification_preference(p_workspace_id uuid,p_category text,p_enabled boolean,p_expected_version bigint)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_section text:=case when p_category='favorites' then 'favorites' else 'messages' end; v_setting jsonb;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage(p_workspace_id) or not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid())) then
    raise exception 'Zugriff verweigert' using errcode='42501';
  end if;
  if p_category is null or p_category not in ('favorites','messages','offers','orders','order_completed','shipping','ready_for_pickup','delivered','payments','feedback','other')
    or p_enabled is null or p_expected_version is null or p_expected_version<0 then raise exception 'Ungültige Meldungseinstellung' using errcode='22023'; end if;
  v_setting:=public.marketplace_read_vinted_notification_preferences(p_workspace_id,v_section);
  if (v_setting->>'version')::bigint<>p_expected_version then raise exception 'Meldungseinstellung wurde zwischenzeitlich geändert' using errcode='40001'; end if;
  perform public.marketplace_share_notification_preferences(p_workspace_id,v_section,jsonb_build_object(p_category,p_enabled));
  return public.marketplace_read_vinted_notification_preferences(p_workspace_id,v_section);
end;
$$;

create or replace function public.marketplace_inherit_notification_preferences()
returns trigger language plpgsql volatile security definer set search_path = '' as $$
declare v_setting public.marketplace_vinted_notification_preferences;
begin
  perform pg_advisory_xact_lock(91731,1);
  for v_setting in select * from public.marketplace_vinted_notification_preferences where workspace_id=new.workspace_id loop
    perform public.marketplace_apply_notification_preferences(new.workspace_id,new.id,v_setting.section,v_setting.preferences);
  end loop;
  return new;
end;
$$;
create trigger marketplace_inherit_vinted_notifications after insert on public.marketplace_connections
  for each row when (new.marketplace='vinted') execute function public.marketplace_inherit_notification_preferences();

revoke all on function public.marketplace_apply_notification_preferences(uuid,uuid,text,jsonb),
  public.marketplace_share_notification_preferences(uuid,text,jsonb,uuid),public.marketplace_inherit_notification_preferences(),
  public.marketplace_read_vinted_notification_preferences(uuid,text),public.marketplace_set_vinted_notification_preference(uuid,text,boolean,bigint)
  from public,anon,authenticated,service_role;
grant execute on function public.marketplace_read_vinted_notification_preferences(uuid,text),
  public.marketplace_set_vinted_notification_preference(uuid,text,boolean,bigint) to authenticated;
