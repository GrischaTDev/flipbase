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

  if v_connection.status = 'connected' and v_connection.execution_mode = 'local' then
    select * into v_grant from public.marketplace_local_extension_grants
      where workspace_id = p_workspace_id and connection_id = p_connection_id
        and external_account_id = v_connection.external_account_id
        and messages_read and messages_send and revoked_at is null and expires_at > clock_timestamp();
    v_approver := v_grant.approved_by;
    v_generation := v_grant.grant_generation;
  elsif v_connection.status = 'connected' and v_connection.execution_mode = 'cloud' then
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
      insert into public.marketplace_favorite_message_settings as current (
        workspace_id, connection_id, enabled, config, activated_at, external_account_id,
        execution_mode, approved_by, grant_generation, cloud_authorization_version
      ) values (
        p_workspace_id, p_connection_id, v_enabled, v_rule.config, case when v_enabled then clock_timestamp() end,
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
          where workspace_id = p_workspace_id and connection_id = p_connection_id and state in ('queued', 'claimed');
        update public.marketplace_favorite_message_events set offer_state = 'skipped',
          offer_error_code = 'configuration_changed', lease_expires_at = null, updated_at = clock_timestamp()
          where workspace_id = p_workspace_id and connection_id = p_connection_id and offer_state in ('pending', 'claimed');
      end if;
    else
      if v_approver is null then
        -- Ohne Freigabe bleiben die gemeinsamen Regeln gespeichert. Bestehende Versandaufträge werden stillgelegt.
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

create or replace function public.marketplace_read_vinted_automation(
  p_workspace_id uuid, p_automation text, p_include_history boolean default true
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_rule public.marketplace_vinted_automation_settings;
  v_enabled boolean;
  v_config jsonb;
  v_active boolean;
  v_legacy_connections jsonb := '[]'::jsonb;
  v_events jsonb := '[]'::jsonb;
  v_last_checked_at timestamptz;
begin
  if not public.marketplace_can_manage(p_workspace_id)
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
        from (select * from public.marketplace_favorite_message_events where workspace_id = p_workspace_id order by event_at desc, id desc limit 30) event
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
$$;
revoke all on function public.marketplace_read_vinted_automation(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.marketplace_read_vinted_automation(uuid, text, boolean) to authenticated;

create or replace function public.marketplace_save_vinted_automation(
  p_workspace_id uuid, p_automation text, p_enabled boolean, p_config jsonb, p_expected_version bigint
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_rule public.marketplace_vinted_automation_settings;
  v_connection_id uuid;
begin
  perform pg_advisory_xact_lock(91731, 1);
  if not public.marketplace_can_manage(p_workspace_id)
    or not public.marketplace_workspace_authorization_valid(p_workspace_id, (select auth.uid()))
    or not public.marketplace_local_extension_user_valid((select auth.uid())) then
    raise exception 'Kein Zugriff auf die Vinted-Automatisierungen' using errcode = '42501';
  end if;
  if p_enabled is null or p_expected_version is null or p_expected_version < 0
    or not coalesce(case p_automation
      when 'favorite_messages' then public.marketplace_favorite_message_config_valid(p_config)
      when 'negotiation' then public.marketplace_negotiation_config_valid(p_config)
    end, false) then
    raise exception 'Ungültige Vinted-Automatisierung' using errcode = '22023';
  end if;
  select * into v_rule from public.marketplace_vinted_automation_settings
    where workspace_id = p_workspace_id and automation = p_automation;
  if coalesce(v_rule.version, 0) <> p_expected_version then
    raise exception 'Einstellung inzwischen geändert' using errcode = '40001';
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
$$;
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

create or replace function public.marketplace_read_listing_favorite_discount(p_workspace_id uuid, p_connection_id uuid, p_item_id text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_external_account_id text;
  v_enabled boolean;
  v_config jsonb;
  v_discount_percent numeric;
begin
  if not public.marketplace_can_manage(p_workspace_id) then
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
$$;

create or replace function public.marketplace_save_listing_favorite_discount(p_workspace_id uuid, p_connection_id uuid, p_item_id text, p_discount_percent numeric default null)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare
  v_external_account_id text;
begin
  perform pg_advisory_xact_lock(91731, 1);
  if not public.marketplace_can_manage(p_workspace_id) or not public.marketplace_workspace_authorization_valid(p_workspace_id, (select auth.uid())) then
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
$$;

create or replace function public.marketplace_save_favorite_messages(p_workspace_id uuid,p_connection_id uuid,p_enabled boolean,p_config jsonb,p_expected_version bigint)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_settings public.marketplace_favorite_message_settings; v_grant public.marketplace_local_extension_grants; v_connection public.marketplace_connections; v_permission public.marketplace_cloud_message_permissions;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage(p_workspace_id) or not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid()))
    or not public.marketplace_local_extension_user_valid((select auth.uid())) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_enabled is null or p_expected_version is null or not public.marketplace_favorite_message_config_valid(p_config) then raise exception 'Ungültige Favoriteneinstellung' using errcode='22023'; end if;
  if exists (select 1 from public.marketplace_vinted_automation_settings
    where workspace_id = p_workspace_id and automation = 'favorite_messages') then
    raise exception 'Die Einstellung gilt für alle Vinted-Konten' using errcode = '40001';
  end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_settings from public.marketplace_favorite_message_settings where workspace_id=p_workspace_id and connection_id=p_connection_id for update;
  if coalesce(v_settings.version,0)<>p_expected_version then raise exception 'Einstellung inzwischen geändert' using errcode='40001'; end if;
  select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id for update;
  if p_enabled and v_connection.execution_mode='local' and (v_connection.status<>'connected' or v_grant.id is null or v_grant.approved_by<>(select auth.uid())
    or not v_grant.messages_read or not v_grant.messages_send or v_grant.revoked_at is not null or v_grant.expires_at<=clock_timestamp()
    or v_connection.external_account_id is distinct from v_grant.external_account_id) then raise exception 'Nachrichtenfreigabe ungültig' using errcode='42501'; end if;
  if p_enabled and v_connection.execution_mode='cloud' and not public.marketplace_cloud_message_permission_valid(p_workspace_id,p_connection_id,(select auth.uid())) then raise exception 'Nachrichtenfreigabe ungültig' using errcode='42501'; end if;
  select * into v_permission from public.marketplace_cloud_message_permissions where workspace_id=p_workspace_id and connection_id=p_connection_id;
  insert into public.marketplace_favorite_message_settings(workspace_id,connection_id,enabled,config,version,activated_at,external_account_id,grant_generation,execution_mode,approved_by,cloud_authorization_version)
    values(p_workspace_id,p_connection_id,p_enabled,p_config,1,case when p_enabled then clock_timestamp() end,v_connection.external_account_id,case when v_connection.execution_mode='local' then v_grant.grant_generation end,v_connection.execution_mode,(select auth.uid()),case when v_connection.execution_mode='cloud' then v_permission.authorization_version end)
    on conflict(workspace_id,connection_id) do update set enabled=excluded.enabled,config=excluded.config,version=public.marketplace_favorite_message_settings.version+1,
      activated_at=case when excluded.enabled and (not public.marketplace_favorite_message_settings.enabled or public.marketplace_favorite_message_settings.execution_mode is distinct from excluded.execution_mode or public.marketplace_favorite_message_settings.cloud_authorization_version is distinct from excluded.cloud_authorization_version or public.marketplace_favorite_message_settings.grant_generation is distinct from excluded.grant_generation or public.marketplace_favorite_message_settings.external_account_id is distinct from excluded.external_account_id) then clock_timestamp() else public.marketplace_favorite_message_settings.activated_at end,
      external_account_id=excluded.external_account_id,grant_generation=excluded.grant_generation,execution_mode=excluded.execution_mode,approved_by=excluded.approved_by,cloud_authorization_version=excluded.cloud_authorization_version;
  -- Neue Regeln ändern keinen bereits begonnenen Versuch. Noch wartende Texte werden verworfen.
  update public.marketplace_favorite_message_events set state='cancelled',error_code='settings_changed',updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=p_connection_id and state in ('queued','claimed');
  update public.marketplace_favorite_message_events set offer_state='skipped',offer_error_code='configuration_changed',lease_expires_at=null,updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=p_connection_id and offer_state in ('pending','claimed');
  return public.marketplace_read_favorite_messages(p_workspace_id,p_connection_id);
end;
$$;

create or replace function public.marketplace_save_negotiation(p_workspace_id uuid,p_connection_id uuid,p_expected_version bigint,p_enabled boolean,p_config jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_connection public.marketplace_connections; v_settings public.marketplace_negotiation_settings; v_grant public.marketplace_local_extension_grants; v_permission public.marketplace_cloud_message_permissions;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage(p_workspace_id) or not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid())) or not public.marketplace_local_extension_user_valid((select auth.uid())) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_expected_version is null or p_expected_version<0 or p_enabled is null or not public.marketplace_negotiation_config_valid(p_config) then raise exception 'Ungültige Verhandlungseinstellung' using errcode='22023'; end if;
  if exists (select 1 from public.marketplace_vinted_automation_settings
    where workspace_id = p_workspace_id and automation = 'negotiation') then
    raise exception 'Die Einstellung gilt für alle Vinted-Konten' using errcode = '40001';
  end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_settings from public.marketplace_negotiation_settings where workspace_id=p_workspace_id and connection_id=p_connection_id for update;
  if coalesce(v_settings.version,0)<>p_expected_version then raise exception 'Einstellung inzwischen geändert' using errcode='40001'; end if;
  select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id for update;
  select * into v_permission from public.marketplace_cloud_message_permissions where workspace_id=p_workspace_id and connection_id=p_connection_id for update;
  if (p_enabled or (p_config->>'purchaseEnabled')::boolean) and not public.marketplace_negotiation_authorized(p_workspace_id,p_connection_id,(select auth.uid()),v_connection.execution_mode,v_connection.external_account_id,v_grant.grant_generation,v_permission.authorization_version) then raise exception 'Nachrichtenfreigabe ungültig' using errcode='42501'; end if;
  insert into public.marketplace_negotiation_settings(workspace_id,connection_id,enabled,config,approved_by,execution_mode,external_account_id,grant_generation,cloud_authorization_version)
    values(p_workspace_id,p_connection_id,p_enabled,p_config,(select auth.uid()),v_connection.execution_mode,v_connection.external_account_id,case when v_connection.execution_mode='local' then v_grant.grant_generation end,case when v_connection.execution_mode='cloud' then v_permission.authorization_version end)
    on conflict(workspace_id,connection_id) do update set enabled=excluded.enabled,config=excluded.config,version=public.marketplace_negotiation_settings.version+1,activated_at=clock_timestamp(),approved_by=excluded.approved_by,execution_mode=excluded.execution_mode,external_account_id=excluded.external_account_id,grant_generation=excluded.grant_generation,cloud_authorization_version=excluded.cloud_authorization_version,updated_at=clock_timestamp();
  update public.marketplace_negotiation_jobs set state='cancelled',error_code='settings_changed',updated_at=clock_timestamp() where workspace_id=p_workspace_id and connection_id=p_connection_id and automated and state in ('queued','claimed');
  return public.marketplace_read_negotiation(p_workspace_id,p_connection_id);
end;
$$;
