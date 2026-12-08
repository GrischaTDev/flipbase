-- Cloud-Abos schalten Kontingente frei. Eine IP wird erst beim Einrichten eines Kontos zugeteilt oder bestellt.

create or replace function public.account_beta_checkout_capacity (
  p_actor uuid
)
  returns integer
  language sql
  stable
  set search_path to ''
  as $function$
  with booking as (
    select id from public.cloud_beta_subscriptions where account_id=p_actor
  ), usable as (
    select coalesce(sum(greatest(0, 10 - (
      select count(*) from public.marketplace_cloud_setups setup
      where setup.workspace_id=m.workspace_id and setup.state<>'cancelled'
        and (setup.cloud_subscription_id is null or setup.cloud_subscription_id is distinct from (select id from booking))
    ))),0) as seats
    from public.workspace_members m join public.workspaces w on w.id=m.workspace_id
    where m.user_id=p_actor and m.role='owner' and w.archived_at is null and public.workspace_access_is_valid(w.id)
  )
  select usable.seats::integer from usable;
$function$;

create or replace function public.account_beta_free_inventory()
  returns integer
  language sql
  stable
  set search_path to ''
  as $function$
 select count(*)::integer from public.marketplace_cloud_ips i where i.enabled and i.country_code='DE'
   and i.is_dedicated_isp and i.verified_at is not null and i.retired_after_ban_at is null and i.expires_at>now()
   and not exists(select 1 from public.marketplace_cloud_setups s where s.cloud_ip_id=i.id and s.state<>'cancelled')
   and not exists(select 1 from public.marketplace_cloud_ip_purchases p where p.provider_order_id=i.order_reference and p.state='ordered')
$function$;

create or replace function public.cloud_beta_checkout_attempt (
  p_workspace_id uuid,
  p_actor        uuid
)
  returns public.cloud_beta_subscriptions
  language plpgsql
  set search_path to ''
  as $function$
declare access jsonb; booking public.cloud_beta_subscriptions;
begin
  perform pg_advisory_xact_lock(91731,1);
  access:=public.cloud_beta_workspace(p_workspace_id,p_actor);
  if (access->>'owner')::boolean is not true or (access->>'eligible')::boolean is not true then
    raise insufficient_privilege; end if;
  insert into public.cloud_beta_subscriptions(workspace_id) values(p_workspace_id) on conflict(workspace_id) do nothing;
  select * into strict booking from public.cloud_beta_subscriptions where workspace_id=p_workspace_id for update;
  if booking.subscription_status not in ('available','canceled','incomplete_expired') then raise exception 'Abo bereits vorhanden'; end if;
  return booking;
end;
$function$;

create or replace function public.cloud_beta_workspace (
  p_workspace_id uuid,
  p_actor        uuid
)
  returns jsonb
  language sql
  stable
  set search_path to ''
  as $function$
  select jsonb_build_object('owner',m.role='owner','name',w.name,
    'betaEndsAt',l.ends_at,'eligible',coalesce(l.access_source='beta' and l.status='active'
      and l.ended_at is null and w.archived_at is null and public.workspace_access_is_valid(w.id)
      and (l.ends_at is null or l.ends_at>=now()+interval '1 month'+interval '1 hour'),false),
    'capacity',true,
    'betaActive',w.archived_at is null and public.workspace_access_is_valid(w.id),
    'paid',public.cloud_beta_is_paid(w.id),'paidUntil',s.paid_until,'status',s.subscription_status,
    'cancelsAt',s.cancels_at,'hasCustomer',s.customer_id is not null,
    'used',(select count(*) from public.marketplace_cloud_setups c where c.workspace_id=w.id and c.state<>'cancelled'))
  from public.workspace_members m join public.workspaces w on w.id=m.workspace_id
  left join public.workspace_licenses l on l.workspace_id=w.id
  left join public.cloud_beta_subscriptions s on s.workspace_id=w.id
  where m.workspace_id=p_workspace_id and m.user_id=p_actor;
$function$;

create or replace function public.marketplace_cloud_actor_limit_reached (
  p_workspace_id uuid,
  p_actor        uuid
)
  returns boolean
  language sql
  stable
  set search_path to ''
  as $function$
 with account_plan as (
   select b.id,b.seats from public.cloud_beta_subscriptions b where b.account_id=p_actor
     and public.account_beta_has_access(b) and public.account_beta_owns_workspace(b.account_id,p_workspace_id)
 ), pilot as (
   select b.id from public.cloud_beta_subscriptions b where b.workspace_id=p_workspace_id and public.cloud_beta_is_paid(p_workspace_id)
 )
 select case
   when exists(select 1 from account_plan where public.account_beta_used(id)<seats) then false
   when exists(select 1 from pilot) then (select public.account_beta_used(id)>=1 from pilot)
   when exists(select 1 from account_plan) and not exists(select 1 from public.platform_operators o where o.user_id=p_actor) then true
   else (select count(*) from public.marketplace_cloud_setups c where c.workspace_id=p_workspace_id and c.state<>'cancelled')
     >=coalesce((select ip_limit from public.marketplace_cloud_ip_allowances where workspace_id=p_workspace_id),2147483647)
 end;
$function$;

revoke all on function "public"."marketplace_cloud_actor_limit_reached"(uuid, uuid) from public, "anon", "authenticated";

create or replace function public.marketplace_cloud_ip_limit_reached (
  p_workspace_id uuid
)
  returns boolean
  language sql
  stable
  set search_path to ''
  as $function$
 select public.marketplace_cloud_actor_limit_reached(p_workspace_id,(select auth.uid()));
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
  if exists(select 1 from public.marketplace_cloud_ips ip where ip.enabled and ip.retired_after_ban_at is null and ip.country_code='DE' and ip.is_dedicated_isp and ip.verified_at is not null and ip.expires_at>clock_timestamp()
    and not exists(select 1 from public.marketplace_cloud_setups setup where setup.cloud_ip_id=ip.id and setup.state<>'cancelled')) then return jsonb_build_object('status','available'); end if;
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
    return jsonb_build_object('status','limit_reached');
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
  select ip.id into v_ip_id from public.marketplace_cloud_ips ip
    where ip.enabled and ip.retired_after_ban_at is null and ip.country_code='DE' and ip.is_dedicated_isp and ip.verified_at is not null and ip.expires_at>clock_timestamp()
      and not exists(select 1 from public.marketplace_cloud_setups setup where setup.cloud_ip_id=ip.id and setup.state<>'cancelled')
      and not exists(select 1 from public.marketplace_cloud_ip_purchases purchase where purchase.provider_order_id=ip.order_reference and purchase.state='ordered'
        and (purchase.workspace_id<>p_workspace_id or purchase.requested_by<>(select auth.uid()) or purchase.request_id<>p_request_id))
    order by exists(select 1 from public.marketplace_cloud_ip_purchases p where p.state='ordered'
      and p.provider_order_id=ip.order_reference and (p.workspace_id,p.requested_by,p.request_id)=(p_workspace_id,(select auth.uid()),p_request_id)) desc,
      ip.created_at,ip.id limit 1 for update of ip skip locked;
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
  return jsonb_build_object('status','ready','setup',public.marketplace_cloud_setup_public(v_setup));
end;
$function$;

create or replace function public.vinted_cloud_account_capacity (
  p_workspace_id uuid
)
  returns table (
    used_slots integer,
    free_slots integer
  )
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
 declare b public.cloud_beta_subscriptions;
 begin
   if not public.marketplace_can_manage(p_workspace_id) then raise insufficient_privilege; end if;
   select * into b from public.cloud_beta_subscriptions s where s.account_id=(select auth.uid()) and public.account_beta_has_access(s)
     and public.account_beta_owns_workspace(s.account_id,p_workspace_id);
   if found then used_slots:=public.account_beta_used(b.id); free_slots:=greatest(0,b.seats-used_slots);
   else
     select count(*)::integer into used_slots from public.marketplace_cloud_setups where workspace_id=p_workspace_id and state<>'cancelled';
     free_slots:=0;
     if public.marketplace_can_manage_cloud(p_workspace_id) then free_slots:=greatest(0,least(10-used_slots,
       (select a.ip_limit from public.marketplace_cloud_ip_allowances a where a.workspace_id=p_workspace_id)-used_slots,
       case when public.cloud_beta_is_paid(p_workspace_id) then 1-used_slots else public.account_beta_free_inventory() end)); end if;
   end if;
   return next;
 end;
$function$;



grant execute on function "public"."marketplace_cloud_actor_limit_reached"(uuid, uuid) to "service_role";
