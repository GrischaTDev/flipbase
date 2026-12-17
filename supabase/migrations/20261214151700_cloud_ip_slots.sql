-- Cloud-Konten je Inhaber gemeinsam zuordnen und Profilwechsel bestätigen.
-- Der eindeutige Platzindex ersetzt die bisherige Einzelreservierung ohne Datenverlust.
-- Migration unit 1: schema_changes
-- Transaction mode: transactional
-- Boundary reason: default

SET LOCAL check_function_bodies = false;

DROP INDEX public.marketplace_cloud_ip_reserved;

CREATE OR REPLACE FUNCTION public.cloud_beta_release_expired()
  RETURNS void
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
declare setup public.marketplace_cloud_setups;
begin
  perform pg_catalog.pg_advisory_xact_lock(91731,1);
  for setup in select c.* from public.marketplace_cloud_setups c
    where c.cloud_subscription_id is not null and c.state not in ('cancelled','cleanup_pending')
      and (exists(select 1 from public.account_subscription_changes a
        join public.cloud_beta_subscriptions parent on parent.id = a.booking_id
        where a.id = c.addon_change_id and (
          a.details->>'subscriptionId' is distinct from parent.subscription_id
          or a.addon_status in ('canceled','unpaid','incomplete_expired')
          or (a.addon_status='gift' and a.addon_paid_until<=now())
          or (a.addon_paid_until <= now() and a.addon_reconciled_at >= a.addon_paid_until
            and a.addon_status in ('past_due','paused'))))
      or exists(select 1 from public.cloud_beta_subscriptions s where s.id = c.cloud_subscription_id
        and (case when s.account_id is null then not public.cloud_beta_is_paid(c.workspace_id)
          else not public.account_beta_has_access(s) or not public.account_beta_owns_workspace(s.account_id,c.workspace_id)
            or not public.workspace_access_is_valid(c.workspace_id) end)
        and (s.subscription_status in ('canceled','unpaid','incomplete_expired')
          -- Ein noch nicht abgeglichener Monatswechsel darf keine IP freigeben.
          or s.reconciled_at >= least(s.paid_until,s.cancels_at)
          or exists(select 1 from public.workspace_licenses blocked
            left join public.beta_applications application on application.id = blocked.beta_application_id
            where blocked.workspace_id = c.workspace_id
              and (blocked.status in ('pending','suspended') or application.revoked_at is not null))
          or (s.account_id is not null and not public.account_beta_owns_workspace(s.account_id,c.workspace_id))))
    ) for update of c skip locked
  loop
    -- Erst beim Ende der Nachbuchung einen tatsächlich freien Tarifplatz verwenden.
    -- Die Zuordnung zum bezahlten Zusatz bleibt bis dahin unverändert.
    if setup.addon_change_id is not null and exists (
      select from public.cloud_beta_subscriptions parent
        join public.account_subscription_changes a on a.booking_id=parent.id and a.id=setup.addon_change_id
        where parent.id=setup.cloud_subscription_id and parent.account_id=setup.requested_by
          and a.details->>'subscriptionId'=parent.subscription_id
          and public.account_beta_has_access(parent)
          and public.account_beta_owns_workspace(parent.account_id,setup.workspace_id)
          and public.workspace_access_is_valid(setup.workspace_id)
          and (select included_used from public.account_subscription_slot_counts(parent.id))
              < public.account_subscription_new_included_limit(parent)
    ) then
      update public.marketplace_cloud_setups set subscription_slot_type='included',
        addon_change_id=null,updated_at=clock_timestamp() where id=setup.id;
      continue;
    end if;
    update public.marketplace_browser_sessions set state = 'stopping',stop_reason = 'requested'
      where workspace_id = setup.workspace_id and connection_id = setup.connection_id and state = 'active';
    update public.marketplace_cloud_setups set state = 'cleanup_pending',updated_at = clock_timestamp() where id = setup.id;
  end loop;
end;
$function$;

CREATE FUNCTION public.marketplace_assign_cloud_ip_slot()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare ip public.marketplace_cloud_ips;
begin
  perform pg_advisory_xact_lock(91731,1);
  if new.state='cancelled' then return new; end if;
  select * into strict ip from public.marketplace_cloud_ips where id=new.cloud_ip_id for update;
  if (ip.slot_owner_id is not null and ip.slot_owner_id<>new.requested_by)
    or ip.retired_after_ban_at is not null or exists(select from public.marketplace_cloud_setups s
      where s.cloud_ip_id=ip.id and s.state<>'cancelled' and s.requested_by<>new.requested_by)
    then raise exception 'Cloud-Zuordnung nicht erlaubt' using errcode='42501'; end if;
  select n into new.cloud_ip_slot from generate_series(1,public.marketplace_cloud_ip_capacity(new.requested_by)) n where not exists(
    select from public.marketplace_cloud_setups s where s.cloud_ip_id=ip.id
      and s.state<>'cancelled' and coalesce(s.cloud_ip_slot,1)=n)
    order by n limit 1;
  if new.cloud_ip_slot is null then raise exception 'Kein freier Cloud-Platz' using errcode='23505'; end if;
  return new;
end;
$function$;

REVOKE ALL ON FUNCTION public.marketplace_assign_cloud_ip_slot() FROM PUBLIC, anon, authenticated;

GRANT ALL ON FUNCTION public.marketplace_assign_cloud_ip_slot() TO service_role;

CREATE FUNCTION public.marketplace_cloud_ip_capacity (
  p_owner uuid
)
  RETURNS integer
  LANGUAGE sql
  STABLE
  SET search_path TO ''
  AS $function$
  select coalesce((select capacity::integer from public.marketplace_cloud_pool_members where user_id=p_owner),1);
$function$;

REVOKE ALL ON FUNCTION public.marketplace_cloud_ip_capacity(uuid) FROM PUBLIC, anon, authenticated;

GRANT ALL ON FUNCTION public.marketplace_cloud_ip_capacity(uuid) TO service_role;

CREATE FUNCTION public.marketplace_cloud_ip_load (
  p_ip_id bigint,
  p_owner uuid
)
  RETURNS integer
  LANGUAGE plpgsql
  STABLE
  SET search_path TO ''
  AS $function$
begin
  return (select case when bool_or(s.requested_by<>p_owner or s.move_target_id is not null
      or (s.cloud_ip_slot is null and s.cloud_subscription_id is not null)
      or s.state='cleanup_pending') then public.marketplace_cloud_ip_capacity(p_owner) else count(*)::integer end
  from public.marketplace_cloud_setups s
  where (s.cloud_ip_id=p_ip_id or s.move_target_id=p_ip_id) and s.state<>'cancelled');
end;
$function$;

REVOKE ALL ON FUNCTION public.marketplace_cloud_ip_load(bigint, uuid) FROM PUBLIC, anon, authenticated;

GRANT ALL ON FUNCTION public.marketplace_cloud_ip_load(bigint, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.marketplace_cloud_ip_purchase (
  p_action        text,
  p_workspace_id  uuid,
  p_request_id    uuid,
  p_connection_id uuid,
  p_display_name  text,
  p_user_id       uuid,
  p_attempt_id    uuid,
  p_price_cents   bigint,
  p_order_id      text
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
declare v_purchase public.marketplace_cloud_ip_purchases;
begin
  -- Derselbe globale Lock wie bei Einrichtung und Reservierung.
  perform pg_advisory_xact_lock(91731,1);
  -- Eine bereits abgesendete Zahlung auch bei inzwischen abgelaufenem Abo verbuchen.
  if p_action not in ('ordered','failed') and (not public.marketplace_sync_authorization_valid(p_workspace_id,p_user_id)
      or not public.marketplace_local_extension_user_valid(p_user_id)) then
    raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_request_id is null or (p_connection_id is null and (p_display_name is null or char_length(btrim(p_display_name)) not between 1 and 120 or p_display_name ~ '[[:cntrl:]]'))
    or (p_connection_id is not null and p_display_name is not null) then raise exception 'Ungültige Kontoeinrichtung' using errcode='22023'; end if;
  if p_action not in ('ordered','failed') and p_connection_id is not null and not exists(select 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' and status not in ('paused','blocked') and not account_banned) then
    raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_action='reconcile' then
    -- Verlassene Einrichtungen erst nach Schonfrist und verifiziertem Bestandsimport freigeben.
    -- Ohne bekannte Bestellkennung bleibt die Zahlung ungeklärt und dauerhaft gesperrt.
    -- Auch nach einem abgebrochenen Kauf bleibt die importierte IP beim Besteller.
    update public.marketplace_cloud_ips ip set slot_owner_id=p.requested_by
      from public.marketplace_cloud_ip_purchases p
      where p.state='ordered' and p.provider_order_id=ip.order_reference and ip.slot_owner_id is null;
    update public.marketplace_cloud_ip_purchases purchase set state='completed',updated_at=clock_timestamp()
      where purchase.state='ordered' and purchase.created_at<clock_timestamp()-interval '2 minutes'
      and exists(select 1 from public.marketplace_cloud_ips ip where ip.order_reference=purchase.provider_order_id
        and ip.enabled and ip.retired_after_ban_at is null and ip.country_code='DE' and ip.is_dedicated_isp and ip.verified_at is not null and ip.expires_at>clock_timestamp());
    return jsonb_build_object('status','completed');
  end if;
  select * into v_purchase from public.marketplace_cloud_ip_purchases where workspace_id=p_workspace_id and requested_by=p_user_id and request_id=p_request_id for update;
  if found and (v_purchase.connection_id is distinct from p_connection_id or v_purchase.display_name is distinct from case when p_connection_id is null then btrim(p_display_name) end) then
    raise exception 'Einrichtungskennung bereits verwendet' using errcode='23505'; end if;
  if p_action='complete' then
    if v_purchase.id is null then return jsonb_build_object('status','completed'); end if;
    if v_purchase.state='completed' then return jsonb_build_object('status','completed'); end if;
    if v_purchase.state<>'ordered' or not exists(select 1 from public.marketplace_cloud_setups where workspace_id=p_workspace_id and requested_by=p_user_id and request_id=p_request_id and state<>'cancelled') then
      raise exception 'Bestellung noch nicht zugeordnet' using errcode='55000'; end if;
    update public.marketplace_cloud_ip_purchases set state='completed',updated_at=clock_timestamp() where id=v_purchase.id;
    return jsonb_build_object('status','completed');
  elsif p_action in ('ordered','failed') then
    if v_purchase.id is null or v_purchase.attempt_id is distinct from p_attempt_id or v_purchase.state<>'submitting' then
      raise exception 'Bestellversuch wurde geändert' using errcode='42501'; end if;
    if p_action='ordered' and (p_order_id is null or p_order_id !~ '^[1-9][0-9]{0,15}$') then raise exception 'Ungültige Anbieterbestellung' using errcode='22023'; end if;
    update public.marketplace_cloud_ip_purchases set state=case when p_action='ordered' then 'ordered' else 'failed' end,
      provider_order_id=case when p_action='ordered' then p_order_id end,updated_at=clock_timestamp() where id=v_purchase.id returning * into v_purchase;
  elsif p_action is null or p_action not in ('inspect','claim') then raise exception 'Ungültiger Bestellschritt' using errcode='22023'; end if;
  if v_purchase.id is not null then
    return case v_purchase.state when 'ordered' then jsonb_build_object('status','ordered','orderId',v_purchase.provider_order_id)
      when 'completed' then jsonb_build_object('status','available') when 'failed' then jsonb_build_object('status','purchase_failed')
      else jsonb_build_object('status','purchase_pending') end;
  end if;
  -- Zwischen Bestandsprüfung und Kauf kann ein paralleler Aufruf das Konto bereits einrichten.
  if exists(select 1 from public.marketplace_cloud_setups c where c.workspace_id=p_workspace_id
      and ((c.requested_by=p_user_id and c.request_id=p_request_id) or (c.connection_id=p_connection_id and c.state<>'cancelled'))) then
    return jsonb_build_object('status','available');
  end if;
  if p_connection_id is null and (select count(*) from public.marketplace_connections c
      where c.workspace_id=p_workspace_id and c.marketplace='vinted')>=10 then
    return jsonb_build_object('status','limit_reached');
  end if;
  if public.marketplace_cloud_actor_limit_reached(p_workspace_id,p_user_id) then return jsonb_build_object('status','limit_reached'); end if;
  if exists(select 1 from public.marketplace_cloud_ip_purchases where state in ('submitting','ordered')) then return jsonb_build_object('status','purchase_pending'); end if;
  if exists(select 1 from public.marketplace_cloud_ips ip where (ip.slot_owner_id is null or ip.slot_owner_id=p_user_id)
    and ip.enabled and ip.retired_after_ban_at is null and ip.country_code='DE' and ip.is_dedicated_isp and ip.verified_at is not null and ip.expires_at>clock_timestamp()
    and public.marketplace_cloud_ip_load(ip.id,p_user_id)<public.marketplace_cloud_ip_capacity(p_user_id)) then return jsonb_build_object('status','available'); end if;
  -- Auch gesperrte und deaktivierte IPs kosten bis zum Mietende Geld.
  -- Auf dem bestehenden Kauf-Lock prüfen, bevor eine neue Zahlung erlaubt wird.
  if exists(
    select 1 from public.cloud_beta_subscriptions b
    where ((b.account_id=p_user_id and public.account_beta_has_access(b)
            and public.account_beta_owns_workspace(p_user_id,p_workspace_id))
      or (b.account_id is null and b.workspace_id=p_workspace_id and public.cloud_beta_is_paid(p_workspace_id)))
      and (select count(*) from public.marketplace_cloud_ips ip
           where ip.slot_owner_id=p_user_id and ip.expires_at>clock_timestamp()) >=
          (select legacy.count + (greatest(0,b.seats+public.account_cloud_addon_seats(b)-legacy.count)
              +public.marketplace_cloud_ip_capacity(p_user_id)-1)/public.marketplace_cloud_ip_capacity(p_user_id)
             from (select count(*) from public.marketplace_cloud_setups s
               where s.cloud_subscription_id=b.id and s.cloud_ip_slot is null and s.state<>'cancelled') legacy)
  ) then return jsonb_build_object('status','limit_reached'); end if;
  if p_action='inspect' then return jsonb_build_object('status','missing'); end if;
  if p_attempt_id is null or p_price_cents is null or p_price_cents<0 then raise exception 'Ungültige Kaufabsicht' using errcode='22023'; end if;
  insert into public.marketplace_cloud_ip_purchases(workspace_id,requested_by,request_id,connection_id,display_name,attempt_id,price_cents)
    values(p_workspace_id,p_user_id,p_request_id,p_connection_id,case when p_connection_id is null then btrim(p_display_name) end,p_attempt_id,p_price_cents);
  return jsonb_build_object('status','submit');
end;
$function$;

CREATE FUNCTION public.marketplace_cloud_move (
  p_worker_id    uuid,
  p_worker_epoch bigint,
  p_setup_id     uuid,
  p_profile_id   text,
  p_network_id   text
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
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
      where s.state='completed' and s.provider_profile_id is not null
        and exists(select from public.marketplace_browser_profiles b where b.workspace_id=s.workspace_id
          and b.connection_id=s.connection_id and b.provider_profile_id=s.provider_profile_id)
        and (s.cloud_ip_slot is not null or s.cloud_subscription_id is null)
        and c.execution_mode='cloud' and not c.account_banned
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
  can_finish:=moving.state='completed' and destination.slot_owner_id is not distinct from moving.requested_by and destination.enabled
    and public.marketplace_cloud_ip_capacity(moving.requested_by)>1
    and (select count(*) from public.marketplace_cloud_setups s
      where s.cloud_ip_id=destination.id and s.state<>'cancelled')<public.marketplace_cloud_ip_capacity(moving.requested_by)
    and destination.retired_after_ban_at is null and destination.expires_at>clock_timestamp()
    and destination.verified_at is not null and destination.is_dedicated_isp and destination.country_code='DE'
    and exists(select from public.marketplace_connections c where c.id=moving.connection_id
      and c.workspace_id=moving.workspace_id and not c.account_banned and c.execution_mode='cloud');
  if p_setup_id is not null then
    if moving.provider_profile_id is distinct from p_profile_id or
      p_network_id is distinct from (case when can_finish then destination.network_id else source_network end)
    then raise exception 'Profilwechsel muss erneut geprüft werden' using errcode='55000'; end if;
    if can_finish then
      update public.marketplace_cloud_setups set cloud_ip_id=destination.id,move_target_id=null,updated_at=clock_timestamp()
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
$function$;

REVOKE ALL ON FUNCTION public.marketplace_cloud_move(uuid, bigint, uuid, text, text) FROM PUBLIC, anon, authenticated;

GRANT ALL ON FUNCTION public.marketplace_cloud_move(uuid, bigint, uuid, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.marketplace_cloud_network_valid (
  p_workspace_id  uuid,
  p_connection_id uuid
)
  RETURNS boolean
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
begin
  return not exists(select 1 from public.marketplace_cloud_setups where workspace_id=p_workspace_id and connection_id=p_connection_id)
    or exists(select 1 from public.marketplace_cloud_setups setup join public.marketplace_cloud_ips ip on ip.id=setup.cloud_ip_id
      where setup.workspace_id=p_workspace_id and setup.connection_id=p_connection_id and setup.state='completed' and setup.move_target_id is null
        and (ip.retired_after_ban_at is null or exists(select from public.marketplace_connections c where c.id=p_connection_id and c.workspace_id=p_workspace_id and c.account_banned))
        and ip.enabled and ip.country_code='DE' and ip.is_dedicated_isp and ip.verified_at is not null and ip.expires_at>now());
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_cloud_setup_begin (
  p_workspace_id  uuid,
  p_connection_id uuid,
  p_request_id    uuid,
  p_display_name  text
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_setup public.marketplace_cloud_setups; v_connection public.marketplace_connections; v_ip_id bigint; v_generation bigint; v_revoked_at timestamptz;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage_cloud(p_workspace_id) or not public.marketplace_local_extension_user_valid((select auth.uid())) then
    raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_request_id is null or (p_connection_id is null and
    (p_display_name is null or char_length(btrim(p_display_name)) not between 1 and 120 or p_display_name ~ '[[:cntrl:]]')) then
    raise exception 'Ungültige Kontoeinrichtung' using errcode='22023'; end if;
  select * into v_setup from public.marketplace_cloud_setups where workspace_id=p_workspace_id and requested_by=(select auth.uid()) and request_id=p_request_id;
  if found then
    if (v_setup.is_new_connection and (p_connection_id is not null or v_setup.requested_name is distinct from btrim(p_display_name)))
      or (not v_setup.is_new_connection and v_setup.connection_id is distinct from p_connection_id) then
      raise exception 'Einrichtungskennung bereits verwendet' using errcode='23505'; end if;
    return jsonb_build_object('status','ready','setup',public.marketplace_cloud_setup_public(v_setup));
  end if;
  if p_connection_id is not null then
    select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
    if not found or v_connection.status in ('paused','blocked') or v_connection.account_banned then
      raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
    select * into v_setup from public.marketplace_cloud_setups where workspace_id=p_workspace_id and connection_id=p_connection_id and state<>'cancelled';
    if found then
      if v_setup.requested_by<>(select auth.uid()) then raise exception 'Einrichtung wird bereits bedient' using errcode='55P03'; end if;
      return jsonb_build_object('status','ready','setup',public.marketplace_cloud_setup_public(v_setup));
    end if;
    if exists(select 1 from public.marketplace_browser_sessions where workspace_id=p_workspace_id and connection_id=p_connection_id and state in ('active','stopping')) then
      raise exception 'Browsersitzung muss zuerst beendet werden' using errcode='55P03'; end if;
    -- Nur ein gerade laufender Versand sperrt; alte ungeklärte Nachrichten bleiben unverändert im Verlauf.
    perform public.marketplace_local_message_expire_leases(p_workspace_id,p_connection_id);
    if exists(select 1 from public.marketplace_operations where workspace_id=p_workspace_id and connection_id=p_connection_id and state in ('queued','running','outcome_unknown'))
      or exists(select 1 from public.marketplace_local_message_outbox where workspace_id=p_workspace_id and connection_id=p_connection_id and state in ('claimed','sending')) then
      raise exception 'Laufende oder ungeklärte Aktion verhindert den Wechsel' using errcode='55P03'; end if;
    select grant_generation,revoked_at into v_generation,v_revoked_at from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id;
  end if;
  if p_connection_id is null and (select count(*) from public.marketplace_connections c
      where c.workspace_id=p_workspace_id and c.marketplace='vinted')>=10 then
    raise exception 'Du kannst höchstens zehn Vinted-Konten hinzufügen.' using errcode = '54000';
  end if;
  if public.marketplace_cloud_ip_limit_reached(p_workspace_id) then return jsonb_build_object('status','limit_reached'); end if;
  -- Ein laufender Kauf behält den angeforderten Platz bis zur Zuordnung der IP.
  if exists(select 1 from public.marketplace_cloud_ip_purchases p
    where p.state in ('submitting','ordered') and (p.requested_by=(select auth.uid()) or p.workspace_id=p_workspace_id)
      and (p.workspace_id,p.requested_by,p.request_id)<>(p_workspace_id,(select auth.uid()),p_request_id)
      and not exists(select 1 from public.marketplace_cloud_setups c where
        (c.workspace_id,c.requested_by,c.request_id)=(p.workspace_id,p.requested_by,p.request_id))) then
    return jsonb_build_object('status','no_capacity');
  end if;
  -- Der bezahlte Platz behält die IP unabhängig von der kurzlebigen Verbindung.
  select ip.id into v_ip_id from public.marketplace_cloud_ips ip
    where (ip.slot_owner_id is null or ip.slot_owner_id=(select auth.uid()))
      and ip.enabled and ip.retired_after_ban_at is null and ip.country_code='DE' and ip.is_dedicated_isp and ip.verified_at is not null and ip.expires_at>clock_timestamp()
      and public.marketplace_cloud_ip_load(ip.id,(select auth.uid()))<public.marketplace_cloud_ip_capacity((select auth.uid()))
      and not exists(select 1 from public.marketplace_cloud_ip_purchases purchase where purchase.provider_order_id=ip.order_reference and purchase.state='ordered'
        and (purchase.workspace_id<>p_workspace_id or purchase.requested_by<>(select auth.uid()) or purchase.request_id<>p_request_id))
    order by exists(select 1 from public.marketplace_cloud_ip_purchases p where p.state='ordered'
      and p.provider_order_id=ip.order_reference and (p.workspace_id,p.requested_by,p.request_id)=(p_workspace_id,(select auth.uid()),p_request_id)) desc,
      public.marketplace_cloud_ip_load(ip.id,(select auth.uid())) desc,
      (ip.slot_owner_id is not null) desc, ip.expires_at desc, ip.created_at,ip.id limit 1 for update of ip;
  if not found then return jsonb_build_object('status','no_capacity'); end if;
  if p_connection_id is null then
    insert into public.marketplace_connections(workspace_id,display_name) values(p_workspace_id,btrim(p_display_name)) returning * into v_connection;
  end if;
  -- Ein alter Cloudzeitplan darf während der Profilumstellung nicht wieder starten.
  update public.marketplace_sync_schedules set enabled=false,next_due_at=null,
    authorization_version=authorization_version+1,updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=v_connection.id;
  insert into public.marketplace_cloud_setups(workspace_id,connection_id,requested_by,request_id,requested_name,is_new_connection,cloud_ip_id,expected_external_account_id,expected_grant_generation,expected_grant_revoked_at)
    values(p_workspace_id,v_connection.id,(select auth.uid()),p_request_id,case when p_connection_id is null then btrim(p_display_name) end,p_connection_id is null,v_ip_id,v_connection.external_account_id,v_generation,v_revoked_at)
    returning * into v_setup;
  update public.marketplace_cloud_ips set slot_owner_id=(select auth.uid())
    where id=v_ip_id and slot_owner_id is null;
  return jsonb_build_object('status','ready','setup',public.marketplace_cloud_setup_public(v_setup));
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_cloud_setup_update (
  p_workspace_id        uuid,
  p_setup_id            uuid,
  p_user_id             uuid,
  p_worker_id           uuid,
  p_worker_epoch        bigint,
  p_action              text,
  p_profile_id          text   DEFAULT NULL::text,
  p_external_account_id text   DEFAULT NULL::text,
  p_username            text   DEFAULT NULL::text
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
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
      if v_setup.state not in ('reserved','login') or p_profile_id is null or p_profile_id !~ '^chromium_[0-9a-f-]{36}$'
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
        if v_connection.account_banned or v_ip.retired_after_ban_at is not null then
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
$function$;

CREATE OR REPLACE FUNCTION public.vinted_cloud_account_capacity (
  p_workspace_id uuid
)
  RETURNS TABLE (
    used_slots integer,
    free_slots integer
  )
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
 declare b public.cloud_beta_subscriptions;
         capacity integer:=public.marketplace_cloud_ip_capacity((select auth.uid()));
 begin
   if not public.marketplace_can_manage(p_workspace_id) then raise insufficient_privilege; end if;
   select * into b from public.cloud_beta_subscriptions s where s.account_id=(select auth.uid()) and public.account_beta_has_access(s)
     and public.account_beta_owns_workspace(s.account_id,p_workspace_id);
   if found then used_slots:=public.account_beta_used(b.id); free_slots:=greatest(0,b.seats+public.account_cloud_addon_seats(b)-used_slots);
   else
     select count(*)::integer into used_slots from public.marketplace_cloud_setups where workspace_id=p_workspace_id and state<>'cancelled';
     free_slots:=0;
     if public.marketplace_can_manage_cloud(p_workspace_id) then free_slots:=greatest(0,least(10-used_slots,
       (select a.ip_limit from public.marketplace_cloud_ip_allowances a where a.workspace_id=p_workspace_id)-used_slots,
       case when public.cloud_beta_is_paid(p_workspace_id) then 1-used_slots else
         capacity*public.account_beta_free_inventory() + (select coalesce(sum(greatest(0,capacity-public.marketplace_cloud_ip_load(ip.id,ip.slot_owner_id))),0)::integer
           from public.marketplace_cloud_ips ip where ip.slot_owner_id=(select auth.uid())
             and ip.enabled and ip.retired_after_ban_at is null and ip.country_code='DE'
             and ip.is_dedicated_isp and ip.verified_at is not null and ip.expires_at>now()
             and not exists(select from public.marketplace_cloud_ip_purchases p where p.state='ordered' and p.provider_order_id=ip.order_reference))
       end)); end if;
   end if;
   return next;
 end;
$function$;

CREATE TABLE public.marketplace_cloud_pool_members (
  id       bigint   GENERATED ALWAYS AS IDENTITY NOT NULL,
  user_id  uuid     NOT NULL,
  capacity smallint NOT NULL
);

COMMENT ON TABLE public.marketplace_cloud_pool_members IS 'Freigegebene Inhaber für die gemeinsame Nutzung eigener Cloud-Verbindungen.';

ALTER TABLE public.marketplace_cloud_pool_members
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.marketplace_cloud_pool_members
  ADD CONSTRAINT marketplace_cloud_pool_members_capacity_check CHECK (capacity >= 2 AND capacity <= 10);

ALTER TABLE public.marketplace_cloud_pool_members
  ADD CONSTRAINT marketplace_cloud_pool_members_pkey PRIMARY KEY (id);

ALTER TABLE public.marketplace_cloud_pool_members
  ADD CONSTRAINT marketplace_cloud_pool_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public.marketplace_cloud_pool_members
  ADD CONSTRAINT marketplace_cloud_pool_members_user_id_key UNIQUE (user_id);

revoke all on public.marketplace_cloud_pool_members from public,anon,authenticated,service_role;
revoke all on sequence public.marketplace_cloud_pool_members_id_seq from public,anon,authenticated,service_role;
GRANT SELECT ON public.marketplace_cloud_pool_members TO service_role;

CREATE POLICY "Worker reads cloud pool members" ON public.marketplace_cloud_pool_members
  FOR SELECT
  TO service_role
  USING (true);

ALTER TABLE public.marketplace_cloud_setups
  ADD COLUMN cloud_ip_slot smallint;

ALTER TABLE public.marketplace_cloud_setups
  ADD CONSTRAINT marketplace_cloud_setups_cloud_ip_slot_check CHECK (cloud_ip_slot >= 1 AND cloud_ip_slot <= 10);

ALTER TABLE public.marketplace_cloud_setups
  ADD COLUMN move_target_id bigint;

ALTER TABLE public.marketplace_cloud_setups
  ADD CONSTRAINT marketplace_cloud_setups_check CHECK (move_target_id <> cloud_ip_id);

CREATE UNIQUE INDEX marketplace_cloud_ip_slot_reserved ON public.marketplace_cloud_setups (cloud_ip_id, COALESCE(cloud_ip_slot::integer, 1))
  WHERE state <> 'cancelled'::text;

CREATE INDEX marketplace_cloud_ip_moving ON public.marketplace_cloud_setups (move_target_id)
  WHERE move_target_id IS NOT NULL;

CREATE TRIGGER marketplace_assign_cloud_ip_slot
  BEFORE INSERT OR UPDATE OF cloud_ip_id ON public.marketplace_cloud_setups
  FOR EACH ROW
  EXECUTE FUNCTION public.marketplace_assign_cloud_ip_slot();
