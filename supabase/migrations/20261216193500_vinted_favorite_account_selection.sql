-- Ausnahmen steuern nur automatische Favoritenantworten, nicht den manuellen Versand.
begin;

create or replace function public.marketplace_apply_vinted_automation(
  p_workspace_id uuid, p_connection_id uuid, p_automation text default null
)
returns void language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_connection public.marketplace_connections;
  v_grant public.marketplace_local_extension_grants;
  v_permission public.marketplace_cloud_message_permissions;
  v_rule public.marketplace_vinted_automation_settings;
  v_approver uuid;
  v_generation bigint;
  v_authorization_version bigint;
  v_enabled boolean;
  v_config jsonb;
begin
  select * into v_connection from public.marketplace_connections
    where workspace_id = p_workspace_id and id = p_connection_id and marketplace = 'vinted';
  if not found then return; end if;

  if v_connection.status = 'connected' and not v_connection.account_banned and v_connection.execution_mode = 'local' then
    select * into v_grant from public.marketplace_local_extension_grants
      where workspace_id = p_workspace_id and connection_id = p_connection_id
        and external_account_id = v_connection.external_account_id
        and messages_read and revoked_at is null and expires_at > clock_timestamp();
    v_approver := v_grant.approved_by;
    v_generation := v_grant.grant_generation;
  elsif v_connection.status = 'connected' and not v_connection.account_banned and v_connection.execution_mode = 'cloud' then
    select * into v_permission from public.marketplace_cloud_message_permissions
      where workspace_id = p_workspace_id and connection_id = p_connection_id
        and external_account_id = v_connection.external_account_id and revoked_at is null;
    v_approver := v_permission.approved_by;
    v_authorization_version := v_permission.authorization_version;
  end if;
  if not coalesce(public.marketplace_workspace_authorization_valid(p_workspace_id, v_approver)
    and public.marketplace_local_extension_user_valid(v_approver), false) then
    v_approver := null;
  end if;

  for v_rule in select * from public.marketplace_vinted_automation_settings
    where workspace_id = p_workspace_id and (p_automation is null or automation = p_automation)
  loop
    v_enabled := v_rule.enabled and v_approver is not null;
    if v_rule.automation = 'favorite_messages' then
      v_enabled := v_enabled and not coalesce(
        (v_rule.config->'excludedConnectionIds') ? p_connection_id::text, false
      );
      v_config := v_rule.config - 'excludedConnectionIds';
      insert into public.marketplace_favorite_message_settings as current (
        workspace_id, connection_id, enabled, config, activated_at, external_account_id,
        execution_mode, approved_by, grant_generation, cloud_authorization_version
      ) values (
        p_workspace_id, p_connection_id, v_enabled, v_config, case when v_enabled then clock_timestamp() end,
        v_connection.external_account_id, v_connection.execution_mode, v_approver, v_generation, v_authorization_version
      )
      on conflict (workspace_id, connection_id) do update set
        enabled = excluded.enabled, config = excluded.config, version = current.version + 1,
        activated_at = case when excluded.enabled then clock_timestamp() end,
        external_account_id = excluded.external_account_id, execution_mode = excluded.execution_mode,
        approved_by = excluded.approved_by, grant_generation = excluded.grant_generation,
        cloud_authorization_version = excluded.cloud_authorization_version
      where (current.enabled, current.config, current.external_account_id, current.execution_mode,
        current.approved_by, current.grant_generation, current.cloud_authorization_version)
        is distinct from (excluded.enabled, excluded.config, excluded.external_account_id, excluded.execution_mode,
        excluded.approved_by, excluded.grant_generation, excluded.cloud_authorization_version);
      if found then
        update public.marketplace_favorite_message_events set state = 'cancelled',
          error_code = 'settings_changed', updated_at = clock_timestamp()
          where workspace_id = p_workspace_id and connection_id = p_connection_id and origin = 'automation' and state in ('queued', 'claimed');
        update public.marketplace_favorite_message_events set offer_state = 'skipped',
          offer_error_code = 'configuration_changed', lease_expires_at = null, updated_at = clock_timestamp()
          where workspace_id = p_workspace_id and connection_id = p_connection_id and origin = 'automation' and offer_state in ('pending', 'claimed');
      end if;
    else
      -- Verhandlungs- und Kaufautomatik behalten ihre eigene Freigabe.
      if v_approver is null
        or (v_connection.execution_mode = 'local' and not v_grant.messages_send)
        or (v_connection.execution_mode = 'cloud'
          and not coalesce((to_jsonb(v_permission)->>'legacy_negotiation_approval')::boolean, true)) then
        update public.marketplace_negotiation_settings
          set enabled = false, config = jsonb_set(config, '{purchaseEnabled}', 'false'),
            version = version + 1, updated_at = clock_timestamp()
          where workspace_id = p_workspace_id and connection_id = p_connection_id
            and (enabled or (config->>'purchaseEnabled')::boolean);
      else
        v_config := v_rule.config;
        insert into public.marketplace_negotiation_settings as current (
          workspace_id, connection_id, enabled, config, approved_by, execution_mode,
          external_account_id, grant_generation, cloud_authorization_version
        ) values (
          p_workspace_id, p_connection_id, v_enabled, v_config, v_approver, v_connection.execution_mode,
          v_connection.external_account_id, v_generation, v_authorization_version
        )
        on conflict (workspace_id, connection_id) do update set
          enabled = excluded.enabled, config = excluded.config, version = current.version + 1,
          activated_at = clock_timestamp(), updated_at = clock_timestamp(),
          approved_by = excluded.approved_by, execution_mode = excluded.execution_mode,
          external_account_id = excluded.external_account_id, grant_generation = excluded.grant_generation,
          cloud_authorization_version = excluded.cloud_authorization_version
        where (current.enabled, current.config, current.approved_by, current.execution_mode,
          current.external_account_id, current.grant_generation, current.cloud_authorization_version)
          is distinct from (excluded.enabled, excluded.config, excluded.approved_by, excluded.execution_mode,
          excluded.external_account_id, excluded.grant_generation, excluded.cloud_authorization_version);
      end if;
      if found then
        update public.marketplace_negotiation_jobs set state = 'cancelled',
          error_code = 'settings_changed', updated_at = clock_timestamp()
          where workspace_id = p_workspace_id and connection_id = p_connection_id
            and automated and state in ('queued', 'claimed');
      end if;
    end if;
  end loop;
end;
$$;

CREATE OR REPLACE FUNCTION public.marketplace_save_vinted_automation (
  p_workspace_id     uuid,
  p_automation       text,
  p_enabled          boolean,
  p_config           jsonb,
  p_expected_version bigint
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare
  v_rule public.marketplace_vinted_automation_settings;
  v_connection_id uuid;
  v_exclusions jsonb;
begin
  perform pg_advisory_xact_lock(91731, 1);
  if not (public.marketplace_can_manage(p_workspace_id) or (public.team_can_sell(p_workspace_id)
          and p_automation in ('favorite_messages','negotiation')
          and not coalesce((p_config->>'purchaseEnabled')::boolean,false)))
    or not (public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid()))
        or public.team_seller_valid(p_workspace_id,(select auth.uid())))
    or not public.marketplace_local_extension_user_valid((select auth.uid())) then
    raise exception 'Kein Zugriff auf die Vinted-Automatisierungen' using errcode = '42501';
  end if;
  if p_enabled is null or p_expected_version is null or p_expected_version < 0
    or not coalesce(case p_automation
      when 'favorite_messages' then public.marketplace_favorite_message_config_valid(p_config - 'excludedConnectionIds')
      when 'negotiation' then public.marketplace_negotiation_config_valid(p_config)
    end, false) then
    raise exception 'Ungültige Vinted-Automatisierung' using errcode = '22023';
  end if;
  select * into v_rule from public.marketplace_vinted_automation_settings
    where workspace_id = p_workspace_id and automation = p_automation;
  if coalesce(v_rule.version, 0) <> p_expected_version then
    raise exception 'Einstellung inzwischen geändert' using errcode = '40001';
  end if;
  if p_automation = 'favorite_messages' then
    -- Alte Clients sehen die Ausnahmen nicht und dürfen sie beim Speichern nicht zurücksetzen.
    v_exclusions := coalesce(p_config->'excludedConnectionIds', v_rule.config->'excludedConnectionIds');
    if v_exclusions is not null then
      if jsonb_typeof(v_exclusions) is distinct from 'array' then
        raise exception 'Ungültige Kontenauswahl' using errcode = '22023';
      end if;
      if jsonb_array_length(v_exclusions) > 100 or exists (
        select 1 from jsonb_array_elements(v_exclusions) e(value)
        where jsonb_typeof(e.value) <> 'string'
          or (e.value #>> '{}') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      ) or (select count(distinct value) from jsonb_array_elements(v_exclusions)) <> jsonb_array_length(v_exclusions) then
        raise exception 'Ungültige Kontenauswahl' using errcode = '22023';
      end if;
      if p_config ? 'excludedConnectionIds' and exists (
        select 1 from jsonb_array_elements_text(v_exclusions) e(id)
        where not exists (select 1 from public.marketplace_connections c
          where c.id::text = e.id and c.workspace_id = p_workspace_id and c.marketplace = 'vinted')
          and not coalesce((v_rule.config->'excludedConnectionIds') ? e.id, false)
      ) then
        raise exception 'Ungültige Kontenauswahl' using errcode = '22023';
      end if;
      if jsonb_array_length(v_exclusions) > 0 then
        p_config := jsonb_set(p_config, '{excludedConnectionIds}', v_exclusions);
      else
        p_config := p_config - 'excludedConnectionIds';
      end if;
    end if;
  end if;
  if (v_rule.enabled, v_rule.config) is distinct from (p_enabled, p_config) then
    insert into public.marketplace_vinted_automation_settings as settings (workspace_id, automation, enabled, config)
      values (p_workspace_id, p_automation, p_enabled, p_config)
      on conflict (workspace_id, automation) do update set
        enabled = excluded.enabled, config = excluded.config, version = settings.version + 1;
    for v_connection_id in select id from public.marketplace_connections
      where workspace_id = p_workspace_id and marketplace = 'vinted' order by id
    loop
      perform public.marketplace_apply_vinted_automation(p_workspace_id, v_connection_id, p_automation);
    end loop;
  end if;
  return public.marketplace_read_vinted_automation(p_workspace_id, p_automation);
end;
$function$;

commit;
