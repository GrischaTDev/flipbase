-- Cloud-Einrichtungen prüfen provider_profile_id wie der Worker:
-- Chromium-IDs streng als UUID, externe GoLogin-IDs alphanumerisch ohne chromium_-Präfix.
-- Der IP-Umzug bleibt vorerst auf lokale Chromium-Profile begrenzt.
alter table public.marketplace_cloud_setups
  drop constraint marketplace_cloud_setups_provider_profile_id_check,
  add constraint marketplace_cloud_setups_provider_profile_id_check
    check (
      provider_profile_id ~ '^chromium_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or (provider_profile_id !~* '^chromium_' and provider_profile_id ~ '^[a-zA-Z0-9_-]{1,128}$')
    );

create or replace function public.marketplace_cloud_move(
  p_worker_id uuid,p_worker_epoch bigint,p_setup_id uuid,p_profile_id text,p_network_id text
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  moving public.marketplace_cloud_setups;
  destination public.marketplace_cloud_ips;
  source_network text;
  can_finish boolean;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform 1 from public.marketplace_worker_runtime where id=1 and worker_id=p_worker_id
    and worker_epoch=p_worker_epoch and expires_at>clock_timestamp() for update;
  if not found then raise exception 'Workerfreigabe abgelaufen' using errcode='42501'; end if;

  if p_setup_id is null and exists(select from public.marketplace_proxy_changes where state in ('ordered','moving')) then
    perform public.marketplace_proxy_progress();
  end if;
  select * into moving from public.marketplace_cloud_setups
    where move_target_id is not null and (p_setup_id is null or public_id=p_setup_id)
    order by updated_at,id limit 1 for update;
  if not found then
    if p_setup_id is not null then return null; end if;
    -- Erst betroffene, weiterhin zulässige Konten versorgen. Sonst nur von
    -- geringer belegten auf vollere IPs wechseln. Bei Gleichstand entscheidet die ID.
    with inventory as materialized (
      select i.*, public.marketplace_cloud_ip_load(i.id,i.slot_owner_id) as occupied
      from public.marketplace_cloud_ips i where public.marketplace_cloud_ip_capacity(i.slot_owner_id)>1
    ), candidate as (
      select s.id, target.id as target_id
      from public.marketplace_cloud_setups s
      join public.marketplace_connections c on c.id=s.connection_id and c.workspace_id=s.workspace_id
      join inventory origin on origin.id=s.cloud_ip_id and origin.slot_owner_id=s.requested_by
      join inventory target on target.slot_owner_id=origin.slot_owner_id and target.id<>origin.id
      where s.state='completed'
        and s.provider_profile_id ~ '^chromium_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and not s.admin_pinned
        and not exists(select from public.marketplace_proxy_changes r where r.source_id=origin.id
          and r.state in ('submitting','ordered','moving'))
        and exists(select from public.marketplace_browser_profiles b where b.workspace_id=s.workspace_id
          and b.connection_id=s.connection_id and b.provider_profile_id=s.provider_profile_id)
        and (s.cloud_ip_slot is not null or s.cloud_subscription_id is null)
        and c.execution_mode='cloud' and not c.account_banned
        and c.status not in ('paused','blocked') and (c.account_ban_until is null or c.account_ban_until<=now())
        and target.enabled and target.is_dedicated_isp and target.country_code='DE'
        and target.retired_after_ban_at is null and target.verified_at is not null
        and target.expires_at>clock_timestamp() and target.occupied<public.marketplace_cloud_ip_capacity(target.slot_owner_id)
        and not exists(select from public.marketplace_cloud_ip_purchases p
          where p.provider_order_id=target.order_reference and p.state='ordered')
        and (origin.retired_after_ban_at is not null or
          (target.occupied>0 and (target.occupied>origin.occupied or
            (target.occupied=origin.occupied and target.id<origin.id))))
        and not exists(select from public.marketplace_browser_sessions b
          where b.workspace_id=s.workspace_id and b.connection_id=s.connection_id and b.state in ('active','stopping'))
        and not exists(select from public.marketplace_account_actions a
          where a.workspace_id=s.workspace_id and a.connection_id=s.connection_id and a.state='running')
      order by (origin.retired_after_ban_at is not null) desc,origin.occupied,target.occupied desc,target.id,s.id desc
      limit 1
    )
    update public.marketplace_cloud_setups s set move_target_id=candidate.target_id,updated_at=clock_timestamp()
      from candidate where s.id=candidate.id returning s.* into moving;
    if not found then return null; end if;
  end if;
  select * into strict destination from public.marketplace_cloud_ips where id=moving.move_target_id for update;
  select network_id into strict source_network from public.marketplace_cloud_ips
    where id=moving.cloud_ip_id and slot_owner_id=moving.requested_by;
  can_finish:=moving.state='completed'
    and moving.provider_profile_id ~ '^chromium_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and destination.slot_owner_id is not distinct from moving.requested_by and destination.enabled
    and (public.marketplace_cloud_ip_capacity(moving.requested_by)>1 or exists(
      select from public.marketplace_proxy_changes r where r.state='moving' and r.source_id=moving.cloud_ip_id
        and r.target_id=destination.id and moving.public_id=any(r.setups) and r.capacity=1))
    and (select count(*) from public.marketplace_cloud_setups s
      where s.cloud_ip_id=destination.id and s.state<>'cancelled')<public.marketplace_cloud_ip_capacity(moving.requested_by)
    and destination.retired_after_ban_at is null and destination.expires_at>clock_timestamp()
    and destination.verified_at is not null and destination.is_dedicated_isp and destination.country_code='DE'
    and exists(select from public.marketplace_connections c where c.id=moving.connection_id
      and c.workspace_id=moving.workspace_id and not c.account_banned and c.execution_mode='cloud'
      and c.status not in ('paused','blocked') and (c.account_ban_until is null or c.account_ban_until<=now()));
  if p_setup_id is not null then
    if moving.provider_profile_id is distinct from p_profile_id or
      p_network_id is distinct from (case when can_finish then destination.network_id else source_network end)
    then raise exception 'Profilwechsel muss erneut geprüft werden' using errcode='55000'; end if;
    if can_finish then
      update public.marketplace_cloud_setups set cloud_ip_id=destination.id,move_target_id=null,updated_at=clock_timestamp(),
        admin_pinned=exists(select from public.marketplace_proxy_changes r where r.state='moving'
          and r.source_id=moving.cloud_ip_id and r.target_id=destination.id and moving.public_id=any(r.setups))
        where id=moving.id;
    else
      update public.marketplace_cloud_setups set move_target_id=null,updated_at=clock_timestamp() where id=moving.id;
    end if;
    return null;
  end if;
  return jsonb_build_object('setupId',moving.public_id,'workspaceId',moving.workspace_id,
    'connectionId',moving.connection_id,'profileId',moving.provider_profile_id,
    'fromNetwork',source_network,'toNetwork',destination.network_id,'rollback',not can_finish);
end;
$$;

create or replace function public.marketplace_proxy_movable(p_setup public.marketplace_cloud_setups)
returns boolean language sql stable security invoker set search_path='' as $$
  select p_setup.state='completed' and p_setup.move_target_id is null
    and p_setup.provider_profile_id ~ '^chromium_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and (p_setup.cloud_ip_slot is not null or p_setup.cloud_subscription_id is null)
    and exists(select from public.marketplace_connections c
      join public.marketplace_browser_profiles b on b.workspace_id=c.workspace_id and b.connection_id=c.id
      where c.id=p_setup.connection_id and c.workspace_id=p_setup.workspace_id and b.provider_profile_id=p_setup.provider_profile_id
        and not c.account_banned and (c.account_ban_until is null or c.account_ban_until<=now())
        and c.execution_mode='cloud' and c.status not in ('paused','blocked'))
    and not exists(select from public.marketplace_browser_sessions b where b.workspace_id=p_setup.workspace_id
      and b.connection_id=p_setup.connection_id and b.state in ('active','stopping'))
    and not exists(select from public.marketplace_account_actions a where a.workspace_id=p_setup.workspace_id
      and a.connection_id=p_setup.connection_id and a.state='running');
$$;

create or replace function public.marketplace_cloud_setup_update(
  p_workspace_id uuid,p_setup_id uuid,p_user_id uuid,p_worker_id uuid,p_worker_epoch bigint,p_action text,
  p_profile_id text default null,p_external_account_id text default null,p_username text default null)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_setup public.marketplace_cloud_setups; v_connection public.marketplace_connections; v_ip public.marketplace_cloud_ips; v_generation bigint; v_revoked_at timestamptz;
begin
  perform pg_advisory_xact_lock(91731,1);
  if p_action is null or p_action not in ('claim','bind','verify','finalize','complete','release','cleanup','recover','detach','unmap') then raise exception 'Ungültiger Einrichtungsschritt' using errcode='22023'; end if;
  perform 1 from public.marketplace_worker_runtime where id=1 and worker_id=p_worker_id and worker_epoch=p_worker_epoch and expires_at>clock_timestamp() for update;
  if not found then raise exception 'Workerfreigabe abgelaufen' using errcode='42501'; end if;
  select * into v_setup from public.marketplace_cloud_setups where workspace_id=p_workspace_id and public_id=p_setup_id and requested_by=p_user_id;
  if not found then raise exception 'Einrichtungszugriff verweigert' using errcode='42501'; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=v_setup.connection_id for update;
  if not found then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_setup from public.marketplace_cloud_setups where id=v_setup.id for update;
  select * into v_ip from public.marketplace_cloud_ips where id=v_setup.cloud_ip_id for update;
  if v_setup.move_target_id is not null then raise exception 'Cloudwechsel läuft' using errcode='55P03'; end if;
  -- Bereinigung darf auch nach Rechteentzug stattfinden; sie erteilt keine neuen Kontorechte.
  if p_action not in ('cleanup','release','recover','detach') and
    (not public.marketplace_sync_authorization_valid(p_workspace_id,p_user_id) or not public.marketplace_local_extension_user_valid(p_user_id)) then
    raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_action not in ('cleanup','release','recover','detach') and
    (not v_ip.enabled or v_ip.country_code<>'DE' or not v_ip.is_dedicated_isp or v_ip.verified_at is null or v_ip.expires_at<=clock_timestamp()) then
    raise exception 'Cloud-IP nicht verfügbar' using errcode='55000'; end if;
  if p_action in ('claim','recover') then
    if v_setup.state='cancelled' and p_action='claim' then raise exception 'Einrichtung beendet' using errcode='55000'; end if;
    if v_setup.worker_epoch is distinct from p_worker_epoch or v_setup.worker_id is distinct from p_worker_id then
      if exists(select 1 from public.marketplace_browser_sessions where cloud_setup_id=p_setup_id and state in ('active','stopping')) then
        raise exception 'Browserbereinigung ausstehend' using errcode='55P03'; end if;
      update public.marketplace_cloud_setups set worker_id=p_worker_id,worker_epoch=p_worker_epoch,updated_at=clock_timestamp() where id=v_setup.id returning * into v_setup;
    end if;
    if p_action='recover' and v_setup.state not in ('completed','cancelled') then
      update public.marketplace_cloud_setups set state='cleanup_pending',updated_at=clock_timestamp() where id=v_setup.id returning * into v_setup;
    end if;
  else
    if v_setup.worker_id is distinct from p_worker_id or v_setup.worker_epoch is distinct from p_worker_epoch then raise exception 'Veraltete Workerfreigabe' using errcode='42501'; end if;
    if p_action in ('bind','verify','finalize','complete') and v_setup.state<>'completed' then
      if v_setup.expires_at<=clock_timestamp() or v_connection.status in ('paused','blocked') then raise exception 'Einrichtung nicht verfügbar' using errcode='55000'; end if;
      select grant_generation,revoked_at into v_generation,v_revoked_at from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=v_connection.id;
      if v_generation is distinct from v_setup.expected_grant_generation or v_revoked_at is distinct from v_setup.expected_grant_revoked_at
        or v_connection.external_account_id is distinct from v_setup.expected_external_account_id then
        raise exception 'Kontofreigabe wurde geändert' using errcode='42501'; end if;
    end if;
    if p_action in ('unmap','detach') then
      if (p_action='unmap' and v_setup.state<>'reserved') or (p_action='detach' and v_setup.state<>'cleanup_pending') then
        raise exception 'Profilbereinigung nicht angefordert' using errcode='55000'; end if;
      if exists(select 1 from public.marketplace_browser_sessions where workspace_id=p_workspace_id and connection_id=v_connection.id and state in ('active','stopping')) then
        raise exception 'Browserstopp nicht bestätigt' using errcode='55P03'; end if;
      if p_action='unmap' and exists(select 1 from public.marketplace_operations where workspace_id=p_workspace_id and connection_id=v_connection.id and state in ('queued','running','outcome_unknown')) then
        raise exception 'Laufende oder ungeklärte Aktion verhindert den Wechsel' using errcode='55P03'; end if;
      if p_action='detach' and p_profile_id is distinct from v_setup.provider_profile_id then
        raise exception 'Profilzuordnung wurde geändert' using errcode='42501'; end if;
      if p_action='unmap' and p_profile_id is not null then
        if v_setup.previous_provider_profile_id is not null and v_setup.previous_provider_profile_id<>p_profile_id then
          raise exception 'Profilzuordnung wurde geändert' using errcode='42501'; end if;
        update public.marketplace_cloud_setups set previous_provider_profile_id=p_profile_id where id=v_setup.id returning * into v_setup;
      end if;
      delete from public.marketplace_browser_profiles where workspace_id=p_workspace_id and connection_id=v_connection.id and provider_profile_id=p_profile_id;
      if exists(select 1 from public.marketplace_browser_profiles where workspace_id=p_workspace_id and connection_id=v_connection.id) then
        raise exception 'Profilzuordnung wurde geändert' using errcode='42501'; end if;
    elsif p_action='bind' then
      if v_setup.state not in ('reserved','login') or p_profile_id is null
        or not (
          p_profile_id ~ '^chromium_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          or (p_profile_id !~* '^chromium_' and p_profile_id ~ '^[a-zA-Z0-9_-]{1,128}$')
        )
        or (v_setup.provider_profile_id is not null and v_setup.provider_profile_id<>p_profile_id) then raise exception 'Profilzuordnung ungültig' using errcode='42501'; end if;
      insert into public.marketplace_browser_profiles(workspace_id,connection_id,provider_profile_id)
        values(p_workspace_id,v_connection.id,p_profile_id) on conflict(workspace_id,connection_id) do nothing;
      if not exists(select 1 from public.marketplace_browser_profiles where workspace_id=p_workspace_id and connection_id=v_connection.id and provider_profile_id=p_profile_id) then
        raise exception 'Profilzuordnung wurde geändert' using errcode='42501'; end if;
      update public.marketplace_cloud_setups set provider_profile_id=p_profile_id,state='login',updated_at=clock_timestamp() where id=v_setup.id returning * into v_setup;
    elsif p_action='verify' then
      if v_setup.state not in ('login','verified') or p_external_account_id is null or p_external_account_id !~ '^[1-9][0-9]{0,31}$'
        or p_username is null or char_length(btrim(p_username)) not between 1 and 120 or p_username ~ '[[:cntrl:]]' then raise exception 'Ungültige Vinted-Identität' using errcode='22023'; end if;
      if v_setup.expected_external_account_id is not null and v_setup.expected_external_account_id<>p_external_account_id then raise exception 'Anderes Vinted-Konto angemeldet' using errcode='23505'; end if;
      if not exists(select 1 from public.marketplace_browser_sessions where cloud_setup_id=p_setup_id and state='active' and started_by=p_user_id
        and worker_id=p_worker_id and worker_epoch=p_worker_epoch and expires_at>clock_timestamp() and provider_profile_id=v_setup.provider_profile_id) then
        raise exception 'Bestätigte Browsersitzung fehlt' using errcode='42501'; end if;
      update public.marketplace_cloud_setups set verified_external_account_id=p_external_account_id,verified_username=btrim(p_username),state='verified',updated_at=clock_timestamp() where id=v_setup.id returning * into v_setup;
    elsif p_action='finalize' then
      if v_setup.state not in ('verified','finalizing','completed') then raise exception 'Identitätsprüfung fehlt' using errcode='55000'; end if;
      if v_setup.state<>'completed' then
        perform public.marketplace_local_message_expire_leases(p_workspace_id,v_connection.id);
        if exists(select 1 from public.marketplace_local_message_outbox where workspace_id=p_workspace_id and connection_id=v_connection.id and state in ('claimed','sending'))
          or exists(select 1 from public.marketplace_operations where workspace_id=p_workspace_id and connection_id=v_connection.id and state in ('queued','running','outcome_unknown')) then
          raise exception 'Laufende oder ungeklärte Aktion verhindert den Wechsel' using errcode='55P03'; end if;
        update public.marketplace_cloud_setups set state='finalizing',updated_at=clock_timestamp() where id=v_setup.id returning * into v_setup;
      end if;
    elsif p_action='complete' then
      if v_setup.state<>'completed' then
        if v_setup.state<>'finalizing' or v_setup.verified_external_account_id is null then raise exception 'Abschluss nicht vorbereitet' using errcode='55000'; end if;
        if exists(select 1 from public.marketplace_browser_sessions where workspace_id=p_workspace_id and connection_id=v_connection.id and state in ('active','stopping')) then
          raise exception 'Browserstopp nicht bestätigt' using errcode='55P03'; end if;
        if exists(select 1 from public.marketplace_local_message_outbox where workspace_id=p_workspace_id and connection_id=v_connection.id and state in ('claimed','sending')) then
          raise exception 'Lokale Aktion nicht abgeschlossen' using errcode='55P03'; end if;
        update public.marketplace_local_message_outbox set state='cancelled',error_code='execution_changed',updated_at=clock_timestamp()
          where workspace_id=p_workspace_id and connection_id=v_connection.id and state='queued';
        update public.marketplace_local_extension_grants set revoked_at=clock_timestamp(),grant_generation=grant_generation+1
          where workspace_id=p_workspace_id and connection_id=v_connection.id;
        update public.marketplace_cloud_setups set state='completed',updated_at=clock_timestamp() where id=v_setup.id returning * into v_setup;
        update public.marketplace_connections set execution_mode='cloud',external_account_id=v_setup.verified_external_account_id,
          status='connected',resume_status=null,capabilities='{"profile.read":"verified"}'::jsonb,updated_at=clock_timestamp() where id=v_connection.id;
      end if;
    elsif p_action='release' then
      if v_setup.state='completed' then
        if v_connection.execution_mode<>'local' and v_connection.status<>'paused' then raise exception 'Cloudbetrieb muss zuerst beendet werden' using errcode='55P03'; end if;
        if exists(select 1 from public.marketplace_browser_sessions where workspace_id=p_workspace_id and connection_id=v_connection.id and state in ('active','stopping')) then
          raise exception 'Browserstopp nicht bestätigt' using errcode='55P03'; end if;
        update public.marketplace_cloud_setups set state='cleanup_pending',updated_at=clock_timestamp() where id=v_setup.id returning * into v_setup;
      end if;
    elsif p_action='cleanup' then
      if v_setup.state<>'cancelled' then
        if v_setup.state<>'cleanup_pending' then raise exception 'Bereinigung nicht angefordert' using errcode='55000'; end if;
        if exists(select 1 from public.marketplace_browser_sessions where workspace_id=p_workspace_id and connection_id=v_connection.id and state in ('active','stopping'))
          or exists(select 1 from public.marketplace_browser_profiles where workspace_id=p_workspace_id and connection_id=v_connection.id and provider_profile_id=v_setup.provider_profile_id) then
          raise exception 'Profilbereinigung nicht bestätigt' using errcode='55P03'; end if;
        update public.marketplace_cloud_setups set state='cancelled',updated_at=clock_timestamp() where id=v_setup.id returning * into v_setup;
        -- Eine Kontosperre mustert die IP nicht mehr aus (IP-Wechsel bewusst zurückgestellt);
        -- nur eine bereits früher ausgemusterte IP bleibt beim Lösen gesperrt.
        if v_ip.retired_after_ban_at is not null then
          update public.marketplace_cloud_ips
            set enabled = false,
                retired_after_ban_at = coalesce(retired_after_ban_at, clock_timestamp())
            where id = v_ip.id;
        end if;
      end if;
    end if;
  end if;
  return jsonb_build_object('setup',public.marketplace_cloud_setup_public(v_setup),'networkId',v_ip.network_id,
    'profileId',v_setup.provider_profile_id,'previousProfileId',v_setup.previous_provider_profile_id,'expiresAt',v_setup.expires_at,'ipExpiresAt',v_ip.expires_at);
end;
$$;
