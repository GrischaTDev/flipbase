begin;

-- Vorhandene separate Verhandlungsfreigaben bleiben unverändert. Eine
-- neu abgeleitete Nachrichtenbindung darf keine Verhandlungsautomatik einschalten.
alter table public.marketplace_cloud_message_permissions
  add column legacy_negotiation_approval boolean not null default true;

-- Die Versandversion ist eine technische Bindung an das geprüfte Konto, kein Benutzerschalter.
create or replace function public.marketplace_bind_verified_cloud_message_transport(
  p_workspace_id uuid, p_connection_id uuid
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_link record;
begin
  perform pg_advisory_xact_lock(91731, 1);
  select setup.requested_by as linked_by, connection.external_account_id,
    profile.id as browser_profile_id, profile.provider_profile_id
  into v_link
  from public.marketplace_connections connection
  join public.marketplace_cloud_setups setup
    on (setup.workspace_id, setup.connection_id) = (connection.workspace_id, connection.id)
    and setup.state = 'completed'
    and setup.verified_external_account_id = connection.external_account_id
  join public.marketplace_browser_profiles profile
    on (profile.workspace_id, profile.connection_id) = (connection.workspace_id, connection.id)
    and profile.provider_profile_id = setup.provider_profile_id
  where connection.workspace_id = p_workspace_id and connection.id = p_connection_id
    and connection.marketplace = 'vinted' and connection.execution_mode = 'cloud'
    and connection.status = 'connected' and not connection.account_banned
    and public.marketplace_cloud_network_valid(p_workspace_id, p_connection_id);
  if not found or not coalesce(public.marketplace_local_extension_user_valid(v_link.linked_by)
    and public.marketplace_sync_authorization_valid(p_workspace_id, v_link.linked_by), false) then
    return;
  end if;

  insert into public.marketplace_cloud_message_permissions as binding (
    workspace_id, connection_id, approved_by, external_account_id, browser_profile_id, provider_profile_id,
    legacy_negotiation_approval
  ) values (p_workspace_id, p_connection_id, v_link.linked_by, v_link.external_account_id,
    v_link.browser_profile_id, v_link.provider_profile_id, false)
  on conflict (workspace_id, connection_id) do update set
    approved_by = excluded.approved_by, external_account_id = excluded.external_account_id,
    browser_profile_id = excluded.browser_profile_id, provider_profile_id = excluded.provider_profile_id,
    legacy_negotiation_approval = false,
    authorization_version = binding.authorization_version + 1,
    revoked_at = null, updated_at = clock_timestamp()
  where binding.revoked_at is not null or
    (binding.approved_by, binding.external_account_id, binding.browser_profile_id, binding.provider_profile_id)
    is distinct from
    (excluded.approved_by, excluded.external_account_id, excluded.browser_profile_id, excluded.provider_profile_id);
end;
$$;
revoke all on function public.marketplace_bind_verified_cloud_message_transport(uuid, uuid) from public, anon, authenticated;

create or replace function public.marketplace_refresh_cloud_message_transport()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.marketplace = 'vinted' and new.execution_mode = 'cloud' and new.status = 'connected'
    and not new.account_banned then
    perform public.marketplace_bind_verified_cloud_message_transport(new.workspace_id, new.id);
  end if;
  return null;
end;
$$;
revoke all on function public.marketplace_refresh_cloud_message_transport() from public, anon, authenticated;

create trigger z_marketplace_refresh_cloud_message_transport
  after insert or update of status, execution_mode, external_account_id, account_banned
  on public.marketplace_connections
  for each row execute function public.marketplace_refresh_cloud_message_transport();

do $backfill$
declare v_connection record;
begin
  for v_connection in
    select c.workspace_id, c.id
    from public.marketplace_connections c
    where c.marketplace = 'vinted' and c.execution_mode = 'cloud' and c.status = 'connected'
      and not c.account_banned
    order by c.workspace_id, c.id
  loop
    perform public.marketplace_bind_verified_cloud_message_transport(v_connection.workspace_id, v_connection.id);
  end loop;
end
$backfill$;

commit;
