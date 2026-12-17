-- Test fixtures only: model a verified transport or an invalidated browser binding.

CREATE OR REPLACE FUNCTION pg_temp.prepare_cloud_test_transport(p_workspace_id uuid, p_connection_id uuid, p_expected_external_account_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_connection public.marketplace_connections; v_profile public.marketplace_browser_profiles;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage(p_workspace_id) or not exists(select 1 from auth.users where id=(select auth.uid()) and not is_anonymous)
    or not public.marketplace_sync_authorization_valid(p_workspace_id,(select auth.uid())) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found or v_connection.execution_mode<>'cloud' or v_connection.status<>'connected' or p_expected_external_account_id is null
    or v_connection.external_account_id is distinct from p_expected_external_account_id or not public.marketplace_cloud_network_valid(p_workspace_id,p_connection_id)
    then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_profile from public.marketplace_browser_profiles where workspace_id=p_workspace_id and connection_id=p_connection_id for share;
  if not found then raise exception 'Browserprofil fehlt' using errcode='42501'; end if;
  if public.marketplace_cloud_message_permission_valid(p_workspace_id,p_connection_id,(select auth.uid())) then
    return public.marketplace_read_message_permission(p_workspace_id,p_connection_id);
  end if;
  insert into public.marketplace_cloud_message_permissions(workspace_id,connection_id,approved_by,external_account_id,browser_profile_id,provider_profile_id)
    values(p_workspace_id,p_connection_id,(select auth.uid()),p_expected_external_account_id,v_profile.id,v_profile.provider_profile_id)
    on conflict(workspace_id,connection_id) do update set approved_by=excluded.approved_by,external_account_id=excluded.external_account_id,
      browser_profile_id=excluded.browser_profile_id,provider_profile_id=excluded.provider_profile_id,
      authorization_version=public.marketplace_cloud_message_permissions.authorization_version+1,revoked_at=null,updated_at=clock_timestamp();
  return public.marketplace_read_message_permission(p_workspace_id,p_connection_id);
end;
$function$;

CREATE OR REPLACE FUNCTION pg_temp.expire_cloud_test_transport(p_workspace_id uuid, p_connection_id uuid, p_authorization_version bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage(p_workspace_id) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  update public.marketplace_cloud_message_permissions set revoked_at=clock_timestamp(),authorization_version=authorization_version+1,updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=p_connection_id and authorization_version=p_authorization_version;
  if not found then raise exception 'Freigabe wurde zwischenzeitlich geändert' using errcode='40001'; end if;
  return public.marketplace_read_message_permission(p_workspace_id,p_connection_id);
end;
$function$;
