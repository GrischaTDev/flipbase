-- Schutz von Buchungen und Mitgliedskennungen. Zusätzliche Rollenprüfungen in Vinted-Verkaufsaktionen.
-- Bestätigungen berücksichtigen auch den Wechsel von Verarbeitung zu einem aktiven Inserat.
-- Migration unit 1: schema_changes
-- Transaction mode: transactional
-- Boundary reason: default

SET check_function_bodies = false;

CREATE OR REPLACE FUNCTION public.capture_team_publication()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare market text; stock text; member uuid; label text; rate integer;
begin
  if new.state<>'confirmed' or new.provider_state is distinct from 'active' or new.verified_at is null
    or (tg_op='UPDATE' and old.state='confirmed' and old.provider_state='active') then return new; end if;
  if tg_table_name='marketplace_listing_jobs' then
    if new.action<>'publish' then return new; end if;
    market:='vinted';
    stock:=new.snapshot->>'inventoryItemId';
  else
    market:='kleinanzeigen';
    stock:=new.immutable_snapshot->>'inventoryItemId';
  end if;
  select m.id,coalesce(nullif(p.full_name,''),p.email,'Teammitglied') into member,label
    from public.workspace_members m join public.profiles p on p.id=m.user_id
    where m.workspace_id=new.workspace_id and m.user_id=new.requested_by and m.role='member'
      and m.created_at<=new.created_at and market=any(public.team_permissions(m.workspace_id,m.user_id))
    for share of m;
  if member is null then return new; end if;
  insert into public.team_commission_rates(workspace_id,member_id,member_name)
    values(new.workspace_id,member,label)
    on conflict(workspace_id,member_id) do update set member_name=excluded.member_name returning rate_bps into rate;
  insert into public.team_publications(workspace_id,member_id,marketplace,seller_id,listing_id,verified_at,inventory_id,rate_bps)
    values(new.workspace_id,member,market,new.external_account_id,new.external_id,new.verified_at,
      case when pg_input_is_valid(stock,'uuid') then stock::uuid end,rate)
    on conflict do nothing;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_or_get_invoice (
  p_workspace_id   uuid,
  p_sale_id        uuid,
  p_store_order_id uuid,
  p_invoice        jsonb,
  p_items          jsonb
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare
  v_invoice public.invoices;
  v_created boolean := false;
  v_items jsonb;
begin
  if (select auth.uid()) is null
    or not (select (public.team_can_read_settings(p_workspace_id) or public.team_has_permission(p_workspace_id,'finance'))) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;

  if (p_sale_id is null) = (p_store_order_id is null) then
    raise exception using errcode = '22023', message = 'Genau eine Rechnungsquelle ist erforderlich.';
  end if;

  -- Wiederholungen derselben Quelle vor der Prüfung heutiger Unternehmensdaten serialisieren.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_workspace_id::text || coalesce(p_sale_id::text, p_store_order_id::text), 0));
  select * into v_invoice from public.invoices
    where workspace_id = p_workspace_id
      and ((p_sale_id is not null and sale_id = p_sale_id)
        or (p_store_order_id is not null and store_order_id = p_store_order_id));
  if found then
    select coalesce(jsonb_agg(to_jsonb(item) order by item.id), '[]'::jsonb)
      into v_items from public.invoice_items as item where item.invoice_id = v_invoice.id;
    return jsonb_build_object('invoice', to_jsonb(v_invoice), 'items', v_items, 'created', false);
  end if;
  if p_sale_id is not null and exists(select 1 from public.sales where workspace_id = p_workspace_id and id = p_sale_id and voided_at is not null) then
    raise exception using errcode = '22023', message = 'Für aufgehobene Verkäufe kann keine neue Rechnung erstellt werden.';
  end if;
  if coalesce(jsonb_typeof(p_invoice), 'null') <> 'object'
    or nullif(btrim(p_invoice ->> 'invoice_number'), '') is null
    or nullif(btrim(p_invoice ->> 'order_number'), '') is null
    or nullif(p_invoice ->> 'invoice_date', '') is null
    or nullif(p_invoice ->> 'delivery_date', '') is null
    or coalesce((p_invoice ->> 'subtotal')::numeric, -1) < 0
    or coalesce((p_invoice ->> 'shipping_cost')::numeric, 0) < 0
    or coalesce((p_invoice ->> 'total')::numeric, -1) < 0 then
    raise exception using errcode = '22023', message = 'Die Rechnungsdaten sind ungültig.';
  end if;

  if coalesce(jsonb_typeof(p_items), 'null') <> 'array'
    or jsonb_array_length(p_items) = 0
    or exists (
      select 1
      from jsonb_array_elements(p_items) as item(value)
      where nullif(btrim(item.value ->> 'title'), '') is null
        or coalesce((item.value ->> 'quantity')::integer, 0) < 1
        or coalesce((item.value ->> 'unit_price')::numeric, -1) < 0
        or coalesce((item.value ->> 'total_price')::numeric, -1) < 0
    ) then
    raise exception using errcode = '22023', message = 'Mindestens eine Rechnungsposition ist ungültig.';
  end if;

  if p_sale_id is not null and not exists (
    select 1 from public.sales
    where id = p_sale_id and workspace_id = p_workspace_id
  ) then
    raise no_data_found using message = 'Der Verkauf wurde nicht gefunden.';
  end if;

  if p_store_order_id is not null and not exists (
    select 1 from public.store_orders
    where id = p_store_order_id and workspace_id = p_workspace_id
  ) then
    raise no_data_found using message = 'Die Shop-Bestellung wurde nicht gefunden.';
  end if;

  insert into public.invoices (
    workspace_id, invoice_number, order_number, invoice_date, delivery_date,
    seller, buyer, subtotal, shipping_cost, total, tax_mode, tax_clause,
    payment_method, payment_status, payment_due_date, notes, sale_id, store_order_id
  ) values (
    p_workspace_id,
    p_invoice ->> 'invoice_number',
    p_invoice ->> 'order_number',
    (p_invoice ->> 'invoice_date')::date,
    (p_invoice ->> 'delivery_date')::date,
    coalesce(p_invoice -> 'seller', '{}'::jsonb),
    coalesce(p_invoice -> 'buyer', '{}'::jsonb),
    coalesce((p_invoice ->> 'subtotal')::numeric, 0),
    coalesce((p_invoice ->> 'shipping_cost')::numeric, 0),
    coalesce((p_invoice ->> 'total')::numeric, 0),
    coalesce(p_invoice ->> 'tax_mode', 'diff_25a'),
    p_invoice ->> 'tax_clause',
    p_invoice ->> 'payment_method',
    coalesce(p_invoice ->> 'payment_status', 'paid'),
    nullif(p_invoice ->> 'payment_due_date', '')::date,
    p_invoice ->> 'notes',
    p_sale_id,
    p_store_order_id
  )
  on conflict do nothing
  returning * into v_invoice;

  if found then
    v_created := true;
    insert into public.invoice_items (
      invoice_id, sku, title, condition, quantity, unit_price, total_price
    )
    select
      v_invoice.id,
      nullif(item.value ->> 'sku', ''),
      item.value ->> 'title',
      nullif(item.value ->> 'condition', ''),
      (item.value ->> 'quantity')::integer,
      (item.value ->> 'unit_price')::numeric,
      (item.value ->> 'total_price')::numeric
    from jsonb_array_elements(p_items) as item(value);
  else
    select * into v_invoice
    from public.invoices
    where workspace_id = p_workspace_id
      and ((p_sale_id is not null and sale_id = p_sale_id)
        or (p_store_order_id is not null and store_order_id = p_store_order_id));
    if not found then
      raise no_data_found using message = 'Die Rechnung konnte nicht gelesen werden.';
    end if;
  end if;

  select coalesce(jsonb_agg(to_jsonb(item) order by item.id), '[]'::jsonb)
  into v_items
  from public.invoice_items as item
  where item.invoice_id = v_invoice.id;

  return jsonb_build_object(
    'invoice', to_jsonb(v_invoice),
    'items', v_items,
    'created', v_created
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.ebay_existing_sales_read (
  p_workspace_id  uuid,
  p_connection_id uuid,
  p_page          integer DEFAULT 1
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_connection public.ebay_connections;
begin
  v_connection:=public.ebay_lock_import_connection((select auth.uid()),p_workspace_id,p_connection_id);
  if not (public.team_can_read_settings(p_workspace_id) or public.team_has_permission(p_workspace_id,'inventory')) then raise exception 'Zugriff verweigert' using errcode='42501'; end if;
  if p_page is null or p_page<1 or p_page>100000 then raise exception 'Ungültige Seite' using errcode='22023'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'platform',s.platform,'saleDate',s.sale_date,'total',s.sale_price_total,'externalOrderId',s.external_order_id,
    'lines',(select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'inventoryItemId',l.inventory_item_id,'catalogProductId',l.catalog_product_id,'title',l.title_snapshot,'quantity',l.quantity,'total',l.line_total) order by l.id),'[]'::jsonb)
      from public.sale_lines l where l.sale_id=s.id and l.workspace_id=p_workspace_id)) order by s.sale_date desc,s.id),'[]'::jsonb)
    from (select * from public.sales s where s.workspace_id=p_workspace_id and s.returned_at is null and s.voided_at is null
      and not exists(select 1 from public.ebay_order_bookings b where b.sale_id=s.id)
      order by s.sale_date desc,s.id limit 50 offset (p_page-1)*50) s);
end;
$function$;

CREATE OR REPLACE FUNCTION public.ebay_reservations_read (
  p_workspace_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
begin
  if not (public.team_can_read_settings(p_workspace_id) or public.team_has_permission(p_workspace_id,'inventory')) then raise exception 'Zugriff verweigert' using errcode='42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'draftId',r.draft_id,'inventoryItemId',r.inventory_item_id,'stockLotId',r.stock_lot_id,'quantity',r.quantity,'createdAt',r.created_at) order by r.id),'[]'::jsonb)
    from public.ebay_sale_reservations r where workspace_id=p_workspace_id and released_at is null);
end;
$function$;

CREATE OR REPLACE FUNCTION public.ebay_sale_drafts_read (
  p_workspace_id  uuid,
  p_connection_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_connection public.ebay_connections; v_result jsonb;
begin
  v_connection:=public.ebay_lock_import_connection((select auth.uid()),p_workspace_id,p_connection_id);
  if not (public.team_can_read_settings(p_workspace_id) or public.team_has_permission(p_workspace_id,'inventory')) then raise exception 'Zugriff verweigert' using errcode='42501'; end if;
  select coalesce(jsonb_agg(public.ebay_sale_draft_json(d) order by d.created_at desc),'[]'::jsonb) into v_result
    from public.ebay_sale_drafts d where workspace_id=p_workspace_id and environment=v_connection.environment and external_account_id=v_connection.external_account_id
      and (state not in ('booked','linked_existing','dismissed') or (state in ('booked','linked_existing') and public.ebay_sale_source_issues(source)<>'[]'::jsonb));
  return jsonb_build_object('workspaceId',p_workspace_id,'connectionId',p_connection_id,'drafts',v_result);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_purchase_sale_history_state (
  p_workspace_id uuid,
  p_purchase_id  uuid
)
  RETURNS text
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
begin
  if (select auth.uid()) is null
    or p_workspace_id is null
    or p_purchase_id is null
    or not (select (public.team_can_read_settings(p_workspace_id) or public.team_has_permission(p_workspace_id,'inventory'))) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;

  if not exists (
    select 1
    from public.purchases as purchase
    where purchase.workspace_id = p_workspace_id
      and purchase.id = p_purchase_id
  ) then
    raise exception using errcode = 'P0002', message = 'Der Einkauf wurde nicht gefunden.';
  end if;

  if exists (
    select 1
    from public.inventory_items as item
    left join public.purchase_lines as linked_line
      on linked_line.workspace_id = item.workspace_id
      and linked_line.id = item.purchase_line_id
    where item.workspace_id = p_workspace_id
      and (
        item.purchase_id = p_purchase_id
        or linked_line.purchase_id = p_purchase_id
      )
      and item.status = 'sold'
      and not exists (
        select 1
        from public.sale_lines as sale_line
        where sale_line.workspace_id = p_workspace_id
          and sale_line.inventory_item_id = item.id
      )
  ) then
    return 'review_required';
  end if;

  if exists (
    select 1
    from public.sale_lines as sale_line
    join public.inventory_items as item
      on item.workspace_id = sale_line.workspace_id
      and item.id = sale_line.inventory_item_id
    left join public.purchase_lines as linked_line
      on linked_line.workspace_id = item.workspace_id
      and linked_line.id = item.purchase_line_id
    where sale_line.workspace_id = p_workspace_id
      and (
        item.purchase_id = p_purchase_id
        or linked_line.purchase_id = p_purchase_id
      )
  ) or exists (
    select 1
    from public.sale_line_lot_allocations as allocation
    join public.stock_lots as lot
      on lot.workspace_id = allocation.workspace_id
      and lot.id = allocation.stock_lot_id
    left join public.purchase_lines as linked_line
      on linked_line.workspace_id = lot.workspace_id
      and linked_line.id = lot.purchase_line_id
    where allocation.workspace_id = p_workspace_id
      and (
        lot.purchase_id = p_purchase_id
        or linked_line.purchase_id = p_purchase_id
      )
  ) or exists (
    select 1 from public.sale_lines as sale_line
    where sale_line.workspace_id=p_workspace_id and sale_line.purchase_id=p_purchase_id
      and sale_line.position_kind='free'
  ) then
    return 'recorded';
  end if;

  return 'none';
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_record_timeline (
  p_workspace_id      uuid,
  p_entity_type       text,
  p_entity_id         uuid,
  p_cursor_created_at timestamp with time zone DEFAULT NULL::timestamp WITH time zone,
  p_cursor_kind       text                     DEFAULT NULL::text,
  p_cursor_id         uuid                     DEFAULT NULL::uuid,
  p_page_size         integer                  DEFAULT 20
)
  RETURNS TABLE (
    id             uuid,
    kind           text,
    created_at     timestamp with time zone,
    actor_name     text,
    body           text,
    event_type     text,
    actor_id       uuid,
    reason         text,
    changes        jsonb,
    correlation_id uuid
  )
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
begin
  if (select auth.uid()) is null or p_workspace_id is null or p_entity_type is null or p_entity_id is null
    or not (select (public.team_can_read_settings(p_workspace_id) or public.team_has_permission(p_workspace_id,'inventory')))
    or not (
      (p_entity_type = 'purchase' and exists(select 1 from public.purchases p where p.workspace_id=p_workspace_id and p.id=p_entity_id))
      or (p_entity_type = 'sale' and exists(select 1 from public.sales s where s.workspace_id=p_workspace_id and s.id=p_entity_id))
    ) then
    raise exception using errcode='42501', message='Keine Berechtigung für diese Chronik.';
  end if;
  if p_page_size is null or p_page_size < 1 or p_page_size > 100 then
    raise exception using errcode='22023', message='Die Seitengröße muss zwischen 1 und 100 liegen.';
  end if;
  if num_nonnulls(p_cursor_created_at,p_cursor_kind,p_cursor_id) not in (0,3)
    or (p_cursor_kind is not null and p_cursor_kind not in ('comment','event')) then
    raise exception using errcode='22023', message='Der Chronik-Seitenzeiger ist ungültig.';
  end if;
  return query
  with entries as (
    select e.id, 'event'::text as kind, e.created_at,
      coalesce(nullif(btrim(p.full_name),''),case when e.actor_id is null then 'Automatisches System' else 'Mitglied' end) as actor_name,
      null::text as body, e.event_type, e.actor_id, e.reason, e.changes, e.correlation_id
    from public.business_events e left join public.profiles p on p.id=e.actor_id
    where e.workspace_id=p_workspace_id and e.entity_type=p_entity_type and e.entity_id=p_entity_id
    union all
    select c.id, 'comment'::text, c.created_at, coalesce(nullif(btrim(p.full_name),''),'Mitglied'),
      c.body, null::text, c.author_id, null::text, null::jsonb, null::uuid
    from public.record_comments c left join public.profiles p on p.id=c.author_id
    where c.workspace_id=p_workspace_id and (
      (p_entity_type='purchase' and c.purchase_id=p_entity_id)
      or (p_entity_type='sale' and c.sale_id=p_entity_id)
    )
  )
  select e.* from entries e
  where p_cursor_created_at is null or (e.created_at,e.kind collate "C",e.id) < (p_cursor_created_at,p_cursor_kind collate "C",p_cursor_id)
  order by e.created_at desc,e.kind collate "C" desc,e.id desc limit p_page_size;
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_cloud_favorite_event_authorized (
  p_event public.marketplace_favorite_message_events
)
  RETURNS boolean
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
begin
  if p_event.execution_mode is distinct from 'cloud' then return false; end if;
  if p_event.origin='manual' then
    return p_event.cloud_authorization_version is not null
      and public.team_message_permission_valid(p_event.workspace_id,p_event.connection_id,p_event.requested_by,p_event.cloud_authorization_version)
      and p_event.external_account_id=(select external_account_id from public.marketplace_connections where workspace_id=p_event.workspace_id and id=p_event.connection_id);
  end if;
  return exists(select 1 from public.marketplace_favorite_message_settings settings where settings.workspace_id=p_event.workspace_id and settings.connection_id=p_event.connection_id
      and settings.execution_mode='cloud' and settings.enabled and settings.version=p_event.setting_version and settings.external_account_id=p_event.external_account_id
      and settings.cloud_authorization_version=p_event.cloud_authorization_version)
    and public.marketplace_cloud_favorite_settings_valid(p_event.workspace_id,p_event.connection_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_mark_conversation_read (
  p_workspace_id    uuid,
  p_connection_id   uuid,
  p_conversation_id uuid,
  p_read_version    text,
  p_observed_at     timestamp with time zone DEFAULT NULL::timestamp WITH time zone
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_entry public.marketplace_account_entries; v_version text; v_account text; v_conversation_changed boolean;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.team_can_sell(p_workspace_id) or not (public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid()))
        or public.team_seller_valid(p_workspace_id,(select auth.uid()))) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_read_version is null or p_read_version !~ '^[a-f0-9]{32}$' or (p_observed_at is not null and (not isfinite(p_observed_at) or p_observed_at>clock_timestamp())) then raise exception 'Ungültiger Lesebeleg' using errcode='22023'; end if;
  select e.* into v_entry from public.marketplace_account_entries e join public.marketplace_connections c on c.workspace_id=e.workspace_id and c.id=e.connection_id and c.marketplace='vinted' and (p_observed_at is null or c.status='connected')
    where e.workspace_id=p_workspace_id and e.connection_id=p_connection_id and e.id=p_conversation_id and e.kind='conversation' for update of e;
  if not found then raise exception 'Gespräch nicht verfügbar' using errcode='42501'; end if;
  v_version:=public.marketplace_conversation_read_version(p_workspace_id,p_connection_id,p_conversation_id);
  -- Der Klick bestätigt genau die gespeicherte Version. Ein späterer Vinted-Abruf braucht zusätzlich seinen Detailbeleg.
  if p_read_version is distinct from v_version or (p_observed_at is not null and
    (v_entry.body->>'detailCheckedAt' is null or (v_entry.body->>'detailCheckedAt')::timestamptz<p_observed_at)) then
    return jsonb_build_object('ok',true,'marked',false);
  end if;
  update public.marketplace_account_entries set conversation_read_version=v_version where id=v_entry.id and conversation_read_version is distinct from v_version;
  v_conversation_changed := found;
  select external_account_id into v_account from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id;
  update public.marketplace_message_notifications n set read=true where n.workspace_id=p_workspace_id and n.connection_id=p_connection_id and n.conversation_id=p_conversation_id
    and n.external_account_id=v_account and not n.read and n.observed_at<=coalesce(p_observed_at,v_entry.observed_at) and n.notified_at is not null and n.cleared_at is null;
  if found or v_conversation_changed then perform realtime.send('{}'::jsonb,'message_notifications_changed','workspace:' || p_workspace_id::text || ':marketplace_message_notifications',true); end if;
  return jsonb_build_object('ok',true,'marked',true);
end;
$function$;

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
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_save_listing_favorite_discount (
  p_workspace_id     uuid,
  p_connection_id    uuid,
  p_item_id          text,
  p_discount_percent numeric DEFAULT NULL::numeric
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare
  v_external_account_id text;
begin
  perform pg_advisory_xact_lock(91731, 1);
  if not public.team_can_sell(p_workspace_id) or not (public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid()))
        or public.team_seller_valid(p_workspace_id,(select auth.uid()))) then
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
$function$;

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
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_start_favorite_chat (
  p_workspace_id      uuid,
  p_notification_id   uuid,
  p_request_id        uuid,
  p_text              text,
  p_offer_price_cents bigint DEFAULT NULL::bigint
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_user uuid:=(select auth.uid()); v_native public.marketplace_native_favorite_notifications; v_connection public.marketplace_connections;
  v_grant public.marketplace_local_extension_grants; v_permission public.marketplace_cloud_message_permissions; v_publication public.marketplace_account_entries;
  v_event public.marketplace_favorite_message_events; v_price numeric; v_price_cents bigint; v_offer jsonb; v_setting_version bigint; v_title text;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.team_can_sell(p_workspace_id) or not exists(select 1 from auth.users where id=v_user and not is_anonymous)
    or not (public.marketplace_workspace_authorization_valid(p_workspace_id,v_user) or public.team_seller_valid(p_workspace_id,v_user)) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_native from public.marketplace_native_favorite_notifications
    where workspace_id=p_workspace_id and id=p_notification_id and not cleared and not evidence_conflict;
  if not found then raise exception 'Favorit nicht verfügbar' using errcode='P0002'; end if;
  select * into v_connection from public.marketplace_connections
    where workspace_id=p_workspace_id and id=v_native.connection_id and marketplace='vinted' for update;
  if not found or v_connection.external_account_id is distinct from v_native.owner_account_id then raise exception 'Favorit nicht verfügbar' using errcode='P0002'; end if;
  if v_connection.status<>'connected' or v_connection.account_banned then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if v_connection.execution_mode='local' then
    select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=v_connection.id for update;
    if not found or v_grant.approved_by<>v_user or not v_grant.messages_send or v_grant.revoked_at is not null or v_grant.expires_at<=clock_timestamp()
      or v_grant.external_account_id is distinct from v_connection.external_account_id then raise exception 'Nachrichtenfreigabe ungültig' using errcode='42501'; end if;
  elsif v_connection.execution_mode='cloud' then
    if not public.team_message_permission_valid(p_workspace_id,v_connection.id,v_user) then raise exception 'Nachrichtenfreigabe ungültig' using errcode='42501'; end if;
    select * into v_permission from public.marketplace_cloud_message_permissions where workspace_id=p_workspace_id and connection_id=v_connection.id for update;
  else raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  -- Dieselben Textgrenzen wie beim Versand im Browser.
  if p_request_id is null or p_text is null or char_length(btrim(p_text))=0 or char_length(p_text)>2000 or p_text ~ '[\x01-\x08\x0b\x0c\x0e-\x1f]' then
    raise exception 'Ungültige Nachricht' using errcode='22023'; end if;
  select * into v_publication from public.marketplace_account_entries
    where workspace_id=p_workspace_id and connection_id=v_connection.id and kind='publication' and external_id=v_native.item_id;
  if not found or v_publication.body->'isClosed' is distinct from 'false'::jsonb or v_publication.body->'isReserved'='true'::jsonb then
    raise exception 'Artikel nicht verfügbar' using errcode='P0002'; end if;
  if exists(select 1 from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=v_connection.id and kind='conversation' and body->>'partnerId'=v_native.actor_id) then
    raise exception 'Gespräch bereits vorhanden' using errcode='23505'; end if;
  if p_offer_price_cents is not null then
    if jsonb_typeof(v_publication.body->'price') is distinct from 'number' or coalesce(v_publication.body->>'currency','EUR')<>'EUR' then raise exception 'Ungültiger Angebotspreis' using errcode='22023'; end if;
    v_price:=(v_publication.body->>'price')::numeric;
    if v_price not between 0.01 and 1000000 or v_price<>round(v_price,2) then raise exception 'Ungültiger Angebotspreis' using errcode='22023'; end if;
    v_price_cents:=(v_price*100)::bigint;
    if p_offer_price_cents<ceil(v_price_cents/2.0) or p_offer_price_cents>=v_price_cents then raise exception 'Ungültiger Angebotspreis' using errcode='22023'; end if;
    -- Als fester Nachlass gespeichert; ändert sich der Artikelpreis bis zum Versand, entfällt das Angebot.
    v_offer:=jsonb_build_object('type','amount','value',trim_scale(round((v_price_cents-p_offer_price_cents)::numeric/100,2)));
    if public.marketplace_favorite_offer_price(v_offer,v_price_cents) is distinct from p_offer_price_cents then raise exception 'Ungültiger Angebotspreis' using errcode='22023'; end if;
  end if;
  v_title:=coalesce(nullif(v_publication.body->>'title',''),v_native.title);
  select coalesce((select version from public.marketplace_favorite_message_settings where workspace_id=p_workspace_id and connection_id=v_connection.id),1) into v_setting_version;
  select * into v_event from public.marketplace_favorite_message_events
    where workspace_id=p_workspace_id and connection_id=v_connection.id and actor_id=v_native.actor_id and item_id=v_native.item_id for update;
  if found then
    if v_event.origin='manual' and v_event.request_id=p_request_id then
      if v_event.requested_by=v_user and v_event.message_text=p_text and v_event.offer_config is not distinct from v_offer then
        return public.marketplace_read_favorite_chat_draft(p_workspace_id,p_notification_id);
      end if;
      raise exception 'Anfragekennung bereits verwendet' using errcode='23505';
    end if;
    -- Nur ein noch nicht begonnener oder ohne Versand beendeter Auftrag darf ersetzt werden.
    if not (v_event.state in ('failed','skipped','cancelled') or (v_event.origin='automation' and v_event.state='queued')) then
      raise exception 'Für diesen Favoriten läuft bereits eine Nachricht' using errcode='23505'; end if;
    update public.marketplace_favorite_message_events set origin='manual',requested_by=v_user,request_id=p_request_id,
      grant_generation=v_grant.grant_generation,cloud_authorization_version=v_permission.authorization_version,
      execution_mode=v_connection.execution_mode,external_account_id=v_connection.external_account_id,setting_version=v_setting_version,title=v_title,
      state='queued',message_text=p_text,offer_config=v_offer,message_offer_base_price_cents=case when v_offer is not null then v_price_cents end,
      offer_state='not_requested',offer_price_cents=null,claim_token=null,lease_expires_at=null,external_message_id=null,external_conversation_id=null,
      external_transaction_id=null,external_offer_id=null,error_code=null,offer_error_code=null,cloud_browser_session_id=null,cloud_worker_id=null,
      cloud_worker_epoch=null,cloud_runner_id=null,cloud_phase=null,queue_order=nextval('public.marketplace_browser_queue_order'),updated_at=clock_timestamp()
      where id=v_event.id;
  else
    insert into public.marketplace_favorite_message_events(workspace_id,connection_id,external_id,actor_id,item_id,event_at,setting_version,title,execution_mode,
      external_account_id,cloud_authorization_version,grant_generation,origin,requested_by,request_id,message_text,offer_config,message_offer_base_price_cents)
      values(p_workspace_id,v_connection.id,v_native.external_event_id,v_native.actor_id,v_native.item_id,v_native.event_at,v_setting_version,v_title,v_connection.execution_mode,
        v_connection.external_account_id,v_permission.authorization_version,v_grant.grant_generation,'manual',v_user,p_request_id,p_text,v_offer,
        case when v_offer is not null then v_price_cents end);
  end if;
  return public.marketplace_read_favorite_chat_draft(p_workspace_id,p_notification_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.match_team_sale()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare items jsonb; booking uuid; published record; amount numeric; stock uuid;
begin
  if new.sale_state in ('cancelled','relisted') then
    update public.team_sale_credits c set reversed_at=clock_timestamp() from public.team_publications p
      where c.workspace_id=new.workspace_id and p.workspace_id=c.workspace_id and p.id=c.publication_id
        and p.marketplace='vinted' and p.seller_id=new.seller_account_id
        and c.transaction_id=new.transaction_id and c.reversed_at is null;
    return new;
  end if;
  if new.booked_at is null and new.sale_state<>'completed' then return new; end if;
  select e.body->'itemIds' into items from public.marketplace_account_entries e
    join public.marketplace_connections c on c.id=e.connection_id and c.workspace_id=e.workspace_id
    where e.workspace_id=new.workspace_id and c.marketplace='vinted' and c.external_account_id=new.seller_account_id
      and e.external_id=new.transaction_id and e.kind='sale' and e.body->>'sellerId'=new.seller_account_id
    order by e.observed_at desc limit 1;
  if jsonb_typeof(items) is distinct from 'array' then return new; end if;
  if new.booked_at is not null then
    select (result->'sale'->>'id')::uuid into booking from public.sale_booking_requests
      where workspace_id=new.workspace_id and booking_key=new.booking_key;
  end if;
  for published in select p.* from public.team_publications p
    where p.workspace_id=new.workspace_id and p.marketplace='vinted' and p.seller_id=new.seller_account_id
      and p.listing_id in (select jsonb_array_elements_text(items))
      and not exists(select from public.team_sale_credits c where c.publication_id=p.id
        and c.workspace_id=p.workspace_id and c.transaction_id<>new.transaction_id and c.reversed_at is null)
    order by p.id for update loop
    amount:=null;
    stock:=published.inventory_id;
    if booking is not null then
      select min(l.line_total),min(l.inventory_item_id::text)::uuid into amount,stock
        from public.sale_lines l where l.workspace_id=new.workspace_id and l.sale_id=booking and l.quantity=1
          and ((not new.is_bundle and jsonb_array_length(items)=1) or l.inventory_item_id=published.inventory_id)
        having count(*)=1;
      if not new.is_bundle and jsonb_array_length(items)=1 and new.currency='EUR' and new.amount is not null then
        amount:=new.amount;
      end if;
    elsif not new.is_bundle and jsonb_array_length(items)=1 and new.currency='EUR' then
      amount:=new.amount;
    end if;
    if amount is null or amount<0 or (new.currency is not null and new.currency<>'EUR') then continue; end if;
    insert into public.team_sale_credits(workspace_id,publication_id,transaction_id,sale_id,inventory_id,sale_cents,commission_cents)
      values(new.workspace_id,published.id,new.transaction_id,booking,coalesce(stock,published.inventory_id),
        round(amount*100),round(amount*published.rate_bps/100))
      on conflict(workspace_id,publication_id,transaction_id) do update
        set sale_id=excluded.sale_id,inventory_id=excluded.inventory_id
        where team_sale_credits.sale_id is null and excluded.sale_id is not null and team_sale_credits.reversed_at is null;
  end loop;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.protect_workspace_member_changes()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
begin
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id or new.created_at is distinct from old.created_at
      or new.workspace_id <> old.workspace_id or new.user_id <> old.user_id then
      raise exception 'Mitgliedschaften können nicht verschoben werden' using errcode = '42501';
    end if;
    if new.role is distinct from old.role then
      if old.role = 'owner' or new.role = 'owner' then
        raise exception 'Die Inhaberrolle kann nicht geändert werden' using errcode = '42501';
      end if;
      if old.role = 'accountant' then
        perform 1 from public.workspaces where id = new.workspace_id for update;
        if public.workspace_team_member_count(new.workspace_id)
          >= public.workspace_team_member_limit(new.workspace_id) then
          raise exception 'team_limit_reached' using errcode = 'P0001';
        end if;
      end if;
    end if;
    return new;
  end if;
  -- Kaskaden beim Löschen des Nutzers oder des Kontos bleiben erlaubt.
  if old.role = 'owner'
    and exists(select 1 from auth.users where id = old.user_id)
    and exists(select 1 from public.workspaces where id = old.workspace_id) then
    raise exception 'Der Inhaber kann nicht entfernt werden' using errcode = '42501';
  end if;
  return old;
end;
$function$;

CREATE OR REPLACE FUNCTION public.record_sale_refund (
  p_workspace_id uuid,
  p_refund       jsonb
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare
  v_key uuid := (p_refund ->> 'booking_key')::uuid;
  v_request jsonb := pg_catalog.jsonb_build_object('refund', p_refund);
  v_previous jsonb;
  v_result jsonb;
begin
  if (select auth.uid()) is null or not (select (public.team_can_read_settings(p_workspace_id) or public.team_has_permission(p_workspace_id,'management'))) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;
  if v_key is null then
    raise exception using errcode = '22023', message = 'Die Buchungskennung fehlt.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_workspace_id::text || v_key::text, 0));
  select request, result into v_previous, v_result from public.sale_booking_requests
    where workspace_id = p_workspace_id and booking_key = v_key;
  if found then
    if v_previous is distinct from v_request then
      raise exception using errcode = '22023', message = 'Die Buchungskennung gehört zu anderen Erstattungsdaten.';
    end if;
    return v_result;
  end if;
  v_result := public.record_sale_return(p_workspace_id, (p_refund ->> 'sale_id')::uuid,
    (p_refund ->> 'amount')::numeric, (p_refund ->> 'restock')::boolean,
    p_refund ->> 'reason', coalesce(p_refund ->> 'notes', ''),
    p_refund ->> 'restock_action', coalesce(p_refund ->> 'buyer_name', ''));
  insert into public.sale_booking_requests(workspace_id, booking_key, request, result)
    values (p_workspace_id, v_key, v_request, v_result);
  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.record_sale_return (
  p_workspace_id   uuid,
  p_sale_id        uuid,
  p_refund_amount  numeric,
  p_restock        boolean,
  p_reason         text,
  p_notes          text,
  p_restock_action text,
  p_buyer_name     text
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare result jsonb;
begin
  if not (public.team_can_read_settings(p_workspace_id) or public.team_has_permission(p_workspace_id,'management')) then
    raise exception using errcode='42501',message='Kein Zugriff auf dieses Konto.';
  end if;
  perform public.lock_workspace_shop(p_workspace_id);
  insert into public.shop_history_operations values(pg_catalog.txid_current(),p_workspace_id,'refund',p_sale_id);
  result:=public.record_sale_return_with_inventory(p_workspace_id,p_sale_id,p_refund_amount,p_restock,p_reason,p_notes,p_restock_action,p_buyer_name);
  delete from public.shop_history_operations where transaction_id=pg_catalog.txid_current() and workspace_id=p_workspace_id and operation='refund' and entity_id=p_sale_id;
  return result;
end;
$function$;

CREATE POLICY "Bereichsfreigabe des Teams" ON public.article_media_cleanup_jobs
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.ebay_sale_reservations
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.listing_images
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.listings
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.price_tracked_items
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'management'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.sale_drafts
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.sale_platform_settings
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'management'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.store_orders
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.vinted_sale_draft_sources
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (((public.team_role(workspace_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'accountant'::text])) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE OR REPLACE TRIGGER capture_team_publication
  AFTER INSERT OR UPDATE OF state, provider_state ON public.kleinanzeigen_publication_jobs
  FOR EACH ROW
  EXECUTE FUNCTION public.capture_team_publication();

CREATE OR REPLACE TRIGGER capture_team_publication
  AFTER INSERT OR UPDATE OF state, provider_state ON public.marketplace_listing_jobs
  FOR EACH ROW
  EXECUTE FUNCTION public.capture_team_publication();
