-- Gemeinsame Vinted-Automatisierung. Versandfreigaben und Aufträge bleiben je Konto gebunden.
create table public.marketplace_vinted_automation_settings (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  automation text not null,
  enabled boolean not null,
  config jsonb not null,
  version bigint not null default 1 check (version > 0),
  unique (workspace_id, automation),
  check (case automation
    when 'favorite_messages' then public.marketplace_favorite_message_config_valid(config)
    when 'negotiation' then public.marketplace_negotiation_config_valid(config)
    when 'automatic_messages' then public.marketplace_automatic_message_config_valid(config)
    else false
  end)
);
comment on table public.marketplace_vinted_automation_settings is 'Gemeinsame Regeln für Favoritennachrichten, Verhandlungen und Kaufnachrichten je Arbeitsbereich.';
alter table public.marketplace_vinted_automation_settings enable row level security;
revoke all on public.marketplace_vinted_automation_settings from public, anon, authenticated, service_role;
grant select on public.marketplace_vinted_automation_settings to service_role;
create policy "Worker reads Vinted automation settings" on public.marketplace_vinted_automation_settings
  for select to service_role using (true);
revoke all on sequence public.marketplace_vinted_automation_settings_id_seq from public, anon, authenticated, service_role;

-- Ausnahmen steuern nur automatische Favoritenantworten, nicht den manuellen Versand.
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
    elsif v_rule.automation = 'automatic_messages' then
      v_enabled := v_enabled and not coalesce(
        (v_rule.config->'excludedConnectionIds') ? p_connection_id::text, false
      );
      if v_approver is null
        or (v_connection.execution_mode = 'local' and not v_grant.messages_send) then
        update public.marketplace_automatic_message_settings
          set enabled = false, version = version + 1, updated_at = clock_timestamp()
          where workspace_id = p_workspace_id and connection_id = p_connection_id and enabled;
      else
        v_config := v_rule.config - 'excludedConnectionIds';
        insert into public.marketplace_automatic_message_settings as current (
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
        perform public.marketplace_automatic_messages_cancel_queued(
          p_workspace_id, p_connection_id, null, 'settings_changed', null
        );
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
revoke all on function public.marketplace_apply_vinted_automation(uuid, uuid, text) from public, anon, authenticated, service_role;

create or replace function public.marketplace_refresh_vinted_automation()
returns trigger language plpgsql volatile security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(91731, 1);
  if tg_table_name = 'marketplace_connections' then
    perform public.marketplace_apply_vinted_automation(new.workspace_id, new.id);
  elsif tg_op = 'DELETE' then
    -- Beim Löschen eines Kontos oder Arbeitsbereichs regeln Fremdschlüssel die Bereinigung.
    perform public.marketplace_apply_vinted_automation(old.workspace_id, old.connection_id);
  else
    perform public.marketplace_apply_vinted_automation(new.workspace_id, new.connection_id);
  end if;
  return null;
end;
$$;
revoke all on function public.marketplace_refresh_vinted_automation() from public, anon, authenticated, service_role;

create trigger marketplace_refresh_vinted_automation_identity
  after update of execution_mode, external_account_id, status on public.marketplace_connections
  for each row when ((old.execution_mode, old.external_account_id, old.status)
    is distinct from (new.execution_mode, new.external_account_id, new.status))
  execute function public.marketplace_refresh_vinted_automation();
create trigger marketplace_refresh_vinted_automation_local
  after insert or update of grant_generation, approved_by, external_account_id, revoked_at, expires_at, messages_read, messages_send
    or delete on public.marketplace_local_extension_grants
  for each row execute function public.marketplace_refresh_vinted_automation();
create trigger marketplace_refresh_vinted_automation_cloud
  after insert or update of authorization_version, approved_by, external_account_id, revoked_at, browser_profile_id, provider_profile_id
    or delete on public.marketplace_cloud_message_permissions
  for each row execute function public.marketplace_refresh_vinted_automation();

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
    or not (public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid()))
        or public.team_seller_valid(p_workspace_id,(select auth.uid())))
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
            and connection.execution_mode = 'local' and grant_row.messages_read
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
        and public.marketplace_automated_negotiation_authorized(settings.workspace_id, settings.connection_id, settings.approved_by,
          settings.execution_mode, settings.external_account_id, settings.grant_generation, settings.cloud_authorization_version)) into v_active;
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', job.id, 'action', job.action, 'accountName', connection.display_name, 'createdAt', job.created_at, 'errorCode', job.error_code,
        'state', case when job.state = 'sending' and job.lease_expires_at <= now() then 'outcome_unknown' else job.state end
      ) order by job.created_at desc, job.id desc), '[]'::jsonb) into v_events
        from (select * from public.marketplace_negotiation_jobs where workspace_id = p_workspace_id order by created_at desc, id desc limit 50) job
        join public.marketplace_connections connection on (connection.workspace_id, connection.id) = (job.workspace_id, job.connection_id);
    end if;
  elsif p_automation = 'automatic_messages' then
    if p_include_history then
      select exists(select 1 from public.marketplace_automatic_message_settings settings
        where settings.workspace_id = p_workspace_id and settings.enabled
          and (coalesce((settings.config->'triggers'->'sold'->>'enabled')::boolean, false)
            or coalesce((settings.config->'triggers'->'shipment_sent'->>'enabled')::boolean, false)
            or coalesce((settings.config->'triggers'->'order_completed'->>'enabled')::boolean, false)
            or coalesce((settings.config->'triggers'->'feedback_received'->>'enabled')::boolean, false))
          and public.marketplace_automatic_message_authorized(settings.workspace_id, settings.connection_id, settings.approved_by,
            settings.execution_mode, settings.external_account_id, settings.grant_generation, settings.cloud_authorization_version)) into v_active;
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', job.id, 'triggerEvent', job.trigger_event, 'accountName', connection.display_name,
        'itemTitle', job.item_title, 'text', nullif(job.message_text, ''),
        'createdAt', job.created_at, 'dueAt', job.due_at, 'errorCode', job.error_code,
        'state', case
          when job.state = 'sending' and outbox.lease_expires_at <= now() then 'outcome_unknown'
          else job.state
        end
      ) order by job.created_at desc, job.id desc), '[]'::jsonb) into v_events
        from (select * from public.marketplace_automatic_message_jobs where workspace_id = p_workspace_id order by created_at desc, id desc limit 50) job
        join public.marketplace_connections connection on (connection.workspace_id, connection.id) = (job.workspace_id, job.connection_id)
        left join public.marketplace_local_message_outbox outbox on outbox.id = job.outbox_message_id;
    end if;
  else
    raise exception 'Unbekannte Vinted-Automatisierung' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'ok', true, 'workspaceId', p_workspace_id, 'version', coalesce(v_rule.version, 0),
    'enabled', coalesce(v_rule.enabled, v_enabled, false), 'active', coalesce(v_active, false),
    'config', coalesce(v_rule.config, v_config,
      case p_automation
        when 'negotiation' then public.marketplace_negotiation_default_config()
        when 'automatic_messages' then public.marketplace_automatic_message_default_config()
      end),
    'legacy', v_rule.id is null and v_config is not null, 'legacyEnabledConnectionIds', v_legacy_connections,
    'lastCheckedAt', v_last_checked_at, 'events', v_events
  );
end;
$function$;
revoke all on function public.marketplace_read_vinted_automation(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.marketplace_read_vinted_automation(uuid, text, boolean) to authenticated;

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
      when 'automatic_messages' then public.marketplace_automatic_message_config_valid(p_config - 'excludedConnectionIds')
    end, false) then
    raise exception 'Ungültige Vinted-Automatisierung' using errcode = '22023';
  end if;
  select * into v_rule from public.marketplace_vinted_automation_settings
    where workspace_id = p_workspace_id and automation = p_automation;
  if coalesce(v_rule.version, 0) <> p_expected_version then
    raise exception 'Einstellung inzwischen geändert' using errcode = '40001';
  end if;
  if p_automation in ('favorite_messages', 'automatic_messages') then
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
revoke all on function public.marketplace_save_vinted_automation(uuid, text, boolean, jsonb, bigint) from public, anon, authenticated;
grant execute on function public.marketplace_save_vinted_automation(uuid, text, boolean, jsonb, bigint) to authenticated;

create or replace function public.marketplace_listing_favorite_rules(p_workspace_id uuid, p_connection_id uuid, p_external_account_id text)
returns table (enabled boolean, config jsonb) language sql stable security invoker set search_path = '' as $$
  select settings.enabled, settings.config from public.marketplace_vinted_automation_settings settings
    where settings.workspace_id = p_workspace_id and settings.automation = 'favorite_messages'
  union all
  select legacy.enabled, legacy.config from public.marketplace_favorite_message_settings legacy
    where legacy.workspace_id = p_workspace_id and legacy.connection_id = p_connection_id
      and legacy.external_account_id = p_external_account_id
      and not exists (select 1 from public.marketplace_vinted_automation_settings settings
        where settings.workspace_id = p_workspace_id and settings.automation = 'favorite_messages');
$$;
revoke all on function public.marketplace_listing_favorite_rules(uuid, uuid, text) from public, anon, authenticated, service_role;
