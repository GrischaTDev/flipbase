-- A verified Cloud connection authorizes manual actions, not negotiation automation.
create function public.marketplace_automated_negotiation_authorized(
  p_workspace_id uuid, p_connection_id uuid, p_user_id uuid, p_mode text,
  p_account_id text, p_grant_generation bigint, p_authorization_version bigint
)
returns boolean language sql volatile security invoker set search_path = '' as $$
  select public.marketplace_negotiation_authorized(
    p_workspace_id, p_connection_id, p_user_id, p_mode, p_account_id,
    p_grant_generation, p_authorization_version
  ) and (
    p_mode <> 'cloud' or exists (
      select 1 from public.marketplace_cloud_message_permissions permission
      where permission.workspace_id = p_workspace_id and permission.connection_id = p_connection_id
        and permission.authorization_version = p_authorization_version
        and permission.legacy_negotiation_approval
    )
  );
$$;

revoke all on function public.marketplace_automated_negotiation_authorized(uuid,uuid,uuid,text,text,bigint,bigint)
  from public, anon, authenticated;
grant execute on function public.marketplace_automated_negotiation_authorized(uuid,uuid,uuid,text,text,bigint,bigint)
  to service_role;
