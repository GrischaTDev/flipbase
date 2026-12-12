-- marketplace_cloud_ips.slot_owner_id hält Restlaufzeiten beim selben Kunden und begrenzt Nachkäufe.
alter table public.marketplace_cloud_ips
  add column slot_owner_id uuid;

create index marketplace_cloud_ips_slot_owner on public.marketplace_cloud_ips (slot_owner_id, expires_at)
  where slot_owner_id is not null;

-- Aktuelle Zuordnungen gehen der ursprünglichen Bestellung vor.
update public.marketplace_cloud_ips ip
set slot_owner_id = latest.requested_by
from (
  select distinct on (cloud_ip_id) cloud_ip_id, requested_by
  from public.marketplace_cloud_setups
  order by cloud_ip_id, (state <> 'cancelled') desc, created_at desc, id desc
) latest
where ip.id = latest.cloud_ip_id and ip.slot_owner_id is null;

-- Beim Entfernen der Verbindung kann das Setup bereits gelöscht worden sein.
update public.marketplace_cloud_ips ip
set slot_owner_id = purchase.requested_by
from public.marketplace_cloud_ip_purchases purchase
where purchase.provider_order_id = ip.order_reference
  and purchase.state in ('ordered', 'completed') and ip.slot_owner_id is null;

create or replace function public.account_beta_free_inventory()
  returns integer
  language sql
  stable
  set search_path to ''
  as $function$
 select count(*)::integer from public.marketplace_cloud_ips i where i.slot_owner_id is null and i.enabled and i.country_code='DE'
   and i.is_dedicated_isp and i.verified_at is not null and i.retired_after_ban_at is null and i.expires_at>now()
   and not exists(select 1 from public.marketplace_cloud_setups s where s.cloud_ip_id=i.id and s.state<>'cancelled')
   and not exists(select 1 from public.marketplace_cloud_ip_purchases p where p.provider_order_id=i.order_reference and p.state='ordered')
$function$;

create or replace function public.cloud_beta_bind_setup()
  returns trigger
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare booking public.cloud_beta_subscriptions; counts record; included_limit integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(91731,1);
  select * into booking from public.cloud_beta_subscriptions s where s.account_id = new.requested_by
    and public.account_beta_has_access(s) and public.account_beta_owns_workspace(s.account_id,new.workspace_id) for update;
  if found then
    booking := public.account_subscription_prepare(booking.id);
    select * into counts from public.account_subscription_slot_counts(booking.id);
    included_limit := public.account_subscription_new_included_limit(booking);
    if counts.included_used < included_limit and counts.addon_used <= booking.addon_seats then
      new.cloud_subscription_id := booking.id; new.subscription_slot_type := 'included'; return new;
    elsif counts.included_used <= included_limit and counts.addon_used < booking.addon_seats then
      new.cloud_subscription_id := booking.id; new.subscription_slot_type := 'addon'; return new;
    elsif included_limit < (public.account_subscription_plan(booking.plan_key)->>'includedSeats')::integer
      and not exists(select 1 from public.platform_operators where user_id = new.requested_by) then
      raise exception 'Der geplante Paketwechsel erlaubt keine weiteren Cloud-Konten. Hebe den Wechsel zuerst auf.' using errcode = 'P5101';
    end if;
  end if;
  if not exists(select 1 from public.platform_operators where user_id = new.requested_by) then
    select s.id into new.cloud_subscription_id from public.cloud_beta_subscriptions s
      where s.workspace_id = new.workspace_id and public.cloud_beta_is_paid(s.workspace_id) for update;
    if new.cloud_subscription_id is null or public.account_beta_used(new.cloud_subscription_id) >= 1 then
      raise exception 'Kein freier Cloud-Platz' using errcode = '42501';
    end if;
    new.subscription_slot_type := 'included';
  elsif public.account_beta_free_inventory() < 1
    and not exists(select 1 from public.marketplace_cloud_ips ip where ip.id=new.cloud_ip_id and ip.slot_owner_id=new.requested_by)
    and not exists(
    select 1 from public.marketplace_cloud_ip_purchases purchase join public.marketplace_cloud_ips ip on ip.order_reference = purchase.provider_order_id
    where ip.id = new.cloud_ip_id and purchase.state = 'ordered' and purchase.workspace_id = new.workspace_id
      and purchase.requested_by = new.requested_by and purchase.request_id = new.request_id
  ) then raise exception 'Keine freie Proxy-IP' using errcode = '42501';
  end if;
  return new;
end;
$function$;

create or replace function public.marketplace_cloud_ip_purchase (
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
  returns jsonb
  language plpgsql
  set search_path to ''
  as $function$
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
    and not exists(select 1 from public.marketplace_cloud_setups setup where setup.cloud_ip_id=ip.id and setup.state<>'cancelled')) then return jsonb_build_object('status','available'); end if;
  -- Auch gesperrte und deaktivierte IPs kosten bis zum Mietende Geld.
  -- Auf dem bestehenden Kauf-Lock prüfen, bevor eine neue Zahlung erlaubt wird.
  if exists(
    select 1 from public.cloud_beta_subscriptions b
    where ((b.account_id=p_user_id and public.account_beta_has_access(b)
            and public.account_beta_owns_workspace(p_user_id,p_workspace_id))
      or (b.account_id is null and b.workspace_id=p_workspace_id and public.cloud_beta_is_paid(p_workspace_id)))
      and (select count(*) from public.marketplace_cloud_ips ip
           where ip.slot_owner_id=p_user_id and ip.expires_at>clock_timestamp()) >= b.seats
  ) then return jsonb_build_object('status','limit_reached'); end if;
  if p_action='inspect' then return jsonb_build_object('status','missing'); end if;
  if p_attempt_id is null or p_price_cents is null or p_price_cents<0 then raise exception 'Ungültige Kaufabsicht' using errcode='22023'; end if;
  insert into public.marketplace_cloud_ip_purchases(workspace_id,requested_by,request_id,connection_id,display_name,attempt_id,price_cents)
    values(p_workspace_id,p_user_id,p_request_id,p_connection_id,case when p_connection_id is null then btrim(p_display_name) end,p_attempt_id,p_price_cents);
  return jsonb_build_object('status','submit');
end;
$function$;

create or replace function public.marketplace_cloud_setup_begin (
  p_workspace_id  uuid,
  p_connection_id uuid,
  p_request_id    uuid,
  p_display_name  text
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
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
    raise exception 'Du kannst höchstens zehn Vinted-Konten pro Workspace hinzufügen.' using errcode = '54000';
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
      and not exists(select 1 from public.marketplace_cloud_setups setup where setup.cloud_ip_id=ip.id and setup.state<>'cancelled')
      and not exists(select 1 from public.marketplace_cloud_ip_purchases purchase where purchase.provider_order_id=ip.order_reference and purchase.state='ordered'
        and (purchase.workspace_id<>p_workspace_id or purchase.requested_by<>(select auth.uid()) or purchase.request_id<>p_request_id))
    order by exists(select 1 from public.marketplace_cloud_ip_purchases p where p.state='ordered'
      and p.provider_order_id=ip.order_reference and (p.workspace_id,p.requested_by,p.request_id)=(p_workspace_id,(select auth.uid()),p_request_id)) desc,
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
