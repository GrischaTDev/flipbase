-- Unterbrochene Vinted-Cloudanmeldung auf derselben eigenen IP fortsetzen.
-- Neue RPC für marketplace_cloud_setups; historische Abbrüche und vorhandene Rechte bleiben erhalten.
-- Aus dem deklarierten PostgreSQL-17-Schema mit migra erzeugt und erneut abgeglichen.
set check_function_bodies = off;

create or replace function public.marketplace_cloud_setup_resume(p_workspace_id uuid, p_connection_id uuid, p_request_id uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_actor uuid := (select auth.uid());
  v_setup public.marketplace_cloud_setups;
  v_connection public.marketplace_connections;
  v_ip public.marketplace_cloud_ips;
  v_generation bigint;
  v_revoked_at timestamptz;
begin
  perform pg_advisory_xact_lock(91731,1);
  if public.marketplace_can_manage_cloud(p_workspace_id) is not true
    or public.marketplace_local_extension_user_valid(v_actor) is not true then
    raise exception 'Kontozugriff verweigert' using errcode='42501';
  end if;
  if p_connection_id is null or p_request_id is null then
    raise exception 'Ungültige Kontoeinrichtung' using errcode='22023';
  end if;
  select * into v_connection from public.marketplace_connections
    where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found or v_connection.status in ('paused','blocked') or v_connection.account_banned then
    raise exception 'Kontozugriff verweigert' using errcode='42501';
  end if;

  select * into v_setup from public.marketplace_cloud_setups
    where workspace_id=p_workspace_id and requested_by=v_actor and request_id=p_request_id;
  if found then
    if v_setup.connection_id<>p_connection_id then
      raise exception 'Einrichtungskennung bereits verwendet' using errcode='23505';
    end if;
    if v_setup.state='cancelled' then return jsonb_build_object('status','unavailable'); end if;
  end if;

  select * into v_setup from public.marketplace_cloud_setups
    where workspace_id=p_workspace_id and connection_id=p_connection_id and state<>'cancelled' for update;
  if found then
    if v_setup.move_target_id is not null or v_setup.state in ('finalizing','cleanup_pending')
      or (v_setup.state<>'completed' and v_setup.expires_at<=clock_timestamp()) then
      return jsonb_build_object('status','pending');
    end if;
    select * into v_ip from public.marketplace_cloud_ips where id=v_setup.cloud_ip_id for update;
    if not found or not v_ip.enabled or v_ip.retired_after_ban_at is not null
      or v_ip.country_code is distinct from 'DE' or not v_ip.is_dedicated_isp
      or v_ip.verified_at is null or v_ip.expires_at<=clock_timestamp() then
      return jsonb_build_object('status','unavailable');
    end if;
    -- Die normale Wiederanmeldung fertiger Konten behält die bisherigen Workspace-Rechte.
    if v_setup.state='completed' then
      return jsonb_build_object('status',case when v_connection.execution_mode='cloud' then 'normal' else 'unavailable' end);
    end if;
    if v_setup.requested_by<>v_actor or v_ip.slot_owner_id is distinct from v_actor then
      return jsonb_build_object('status','unavailable');
    end if;
    if exists(select 1 from public.marketplace_browser_sessions s where s.workspace_id=p_workspace_id
      and s.connection_id=p_connection_id and s.state in ('active','stopping')
      and (s.state='stopping' or s.cloud_setup_id is distinct from v_setup.public_id
        or s.started_by<>v_actor or s.expires_at<=clock_timestamp())) then
      return jsonb_build_object('status','pending');
    end if;
    select grant_generation,revoked_at into v_generation,v_revoked_at from public.marketplace_local_extension_grants
      where workspace_id=p_workspace_id and connection_id=p_connection_id;
    if v_generation is distinct from v_setup.expected_grant_generation
      or v_revoked_at is distinct from v_setup.expected_grant_revoked_at
      or v_connection.external_account_id is distinct from v_setup.expected_external_account_id then
      return jsonb_build_object('status','unavailable');
    end if;
    return jsonb_build_object('status','ready','setup',public.marketplace_cloud_setup_public(v_setup));
  end if;

  select * into v_setup from public.marketplace_cloud_setups
    where workspace_id=p_workspace_id and connection_id=p_connection_id order by id desc limit 1 for update;
  if not found then
    return jsonb_build_object('status',case when v_connection.execution_mode='cloud' then 'normal' else 'unavailable' end);
  end if;
  if v_setup.requested_by<>v_actor then return jsonb_build_object('status','unavailable'); end if;
  if v_setup.move_target_id is not null
    or exists(select 1 from public.marketplace_browser_sessions where workspace_id=p_workspace_id
      and connection_id=p_connection_id and state in ('active','stopping'))
    or exists(select 1 from public.marketplace_browser_profiles where workspace_id=p_workspace_id
      and connection_id=p_connection_id and provider_profile_id=v_setup.provider_profile_id) then
    return jsonb_build_object('status','pending');
  end if;
  select * into v_ip from public.marketplace_cloud_ips where id=v_setup.cloud_ip_id for update;
  if not found or v_ip.slot_owner_id is distinct from v_actor or not v_ip.enabled
    or v_ip.retired_after_ban_at is not null or v_ip.country_code is distinct from 'DE'
    or not v_ip.is_dedicated_isp or v_ip.verified_at is null or v_ip.expires_at<=clock_timestamp()
    or public.marketplace_cloud_ip_load(v_ip.id,v_actor)>=public.marketplace_cloud_ip_capacity(v_actor) then
    return jsonb_build_object('status','unavailable');
  end if;
  if public.marketplace_cloud_ip_limit_reached(p_workspace_id) then
    return jsonb_build_object('status','unavailable');
  end if;
  -- Laufende Käufe behalten ihren Platz; Resume bestellt oder wählt keine andere IP.
  if exists(select 1 from public.marketplace_cloud_ip_purchases p
    where p.state in ('submitting','ordered') and (p.requested_by=v_actor or p.workspace_id=p_workspace_id)
      and (p.workspace_id,p.requested_by,p.request_id)<>(p_workspace_id,v_actor,p_request_id)
      and not exists(select 1 from public.marketplace_cloud_setups c
        where (c.workspace_id,c.requested_by,c.request_id)=(p.workspace_id,p.requested_by,p.request_id))) then
    return jsonb_build_object('status','pending');
  end if;
  perform public.marketplace_local_message_expire_leases(p_workspace_id,p_connection_id);
  if exists(select 1 from public.marketplace_operations where workspace_id=p_workspace_id
      and connection_id=p_connection_id and state in ('queued','running','outcome_unknown'))
    or exists(select 1 from public.marketplace_local_message_outbox where workspace_id=p_workspace_id
      and connection_id=p_connection_id and state in ('claimed','sending'))
    or exists(select 1 from public.marketplace_account_actions where workspace_id=p_workspace_id
      and connection_id=p_connection_id and state in ('queued','running','outcome_unknown')) then
    raise exception 'Laufende oder ungeklärte Aktion verhindert den Wechsel' using errcode='55P03';
  end if;
  select grant_generation,revoked_at into v_generation,v_revoked_at from public.marketplace_local_extension_grants
    where workspace_id=p_workspace_id and connection_id=p_connection_id;
  update public.marketplace_sync_schedules set enabled=false,next_due_at=null,
    authorization_version=authorization_version+1,updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=p_connection_id;
  insert into public.marketplace_cloud_setups(workspace_id,connection_id,requested_by,request_id,is_new_connection,
    cloud_ip_id,expected_external_account_id,expected_grant_generation,expected_grant_revoked_at)
    values(p_workspace_id,p_connection_id,v_actor,p_request_id,false,
      v_ip.id,v_connection.external_account_id,v_generation,v_revoked_at) returning * into v_setup;
  return jsonb_build_object('status','ready','setup',public.marketplace_cloud_setup_public(v_setup));
end;
$function$
;


-- Explizite Funktionsrechte aus dem deklarativen Schema.
revoke all on function public.marketplace_cloud_setup_resume(uuid,uuid,uuid) from public,anon;
grant execute on function public.marketplace_cloud_setup_resume(uuid,uuid,uuid) to authenticated;
