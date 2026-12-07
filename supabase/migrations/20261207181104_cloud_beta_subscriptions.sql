-- Cloud-Beta: bezahlter Zugang je Arbeitsplatz, Stripe-Zuordnung und IP-Begrenzung. Betroffen sind die Cloud-Einrichtung, Abrechnung und kontogebundene Berechtigungen.
-- Migration unit 1: schema_changes
-- Transaction mode: transactional
-- Boundary reason: default

SET check_function_bodies = false;

CREATE OR REPLACE FUNCTION public.ai_connection_call (
  p_action     text,
  p_input      jsonb DEFAULT '{}'::jsonb,
  p_request_id uuid  DEFAULT NULL::uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare
  ctx jsonb:=public.ai_connection_context(); original_claims text:=current_setting('request.jwt.claims',true);
  ws uuid:=(ctx->>'workspace_id')::uuid; actor uuid:=(ctx->>'user_id')::uuid;
  result jsonb; prior public.ai_connection_requests; entity text; row_data jsonb; source_id uuid;
  account_id uuid; queued_action_id uuid; draft public.marketplace_listing_drafts; saved public.sale_drafts;
  write_action boolean:=p_action not in ('read_records','read_vinted_draft','list_vinted_drafts','read_vinted_job','read_vinted_entries','read_vinted_sync_status','export_audit_snapshot','read_action_result','read_file');
  invoice_data jsonb; invoice_items jsonb; subtotal numeric; shipping numeric; item public.inventory_items;
  bank public.bank_transactions; target_amount numeric; target_title text; target_type text; order_id uuid; tax_mode text;
begin
  if p_input is null or jsonb_typeof(p_input)<>'object' or octet_length(p_input::text)>262144 then
    raise exception 'Ungültige Werkzeugdaten.' using errcode='22023';
  end if;
  if write_action and (ctx->>'access_mode'<>'edit' or ctx->>'role' not in ('owner','admin','member','accountant')) then
    raise exception 'Diese Verbindung darf nur lesen.' using errcode='42501';
  end if;
  if p_action like '%vinted%' and ctx->>'role' not in ('owner','admin') then raise insufficient_privilege; end if;
  if write_action then
    if p_request_id is null then raise exception 'Eine Vorgangskennung ist erforderlich.' using errcode='22023'; end if;
    perform pg_advisory_xact_lock(hashtextextended(p_request_id::text,0));
    select * into prior from public.ai_connection_requests where id=p_request_id;
    if found then
      if prior.ai_connection_id<>(ctx->>'id')::uuid or prior.action<>p_action or prior.input<>p_input then
        raise exception 'Die Vorgangskennung gehört zu anderen Daten.' using errcode='22023';
      end if;
      return public.ai_connection_call('read_action_result',jsonb_build_object('action_id',p_request_id),null);
    end if;
  end if;
  -- Nur innerhalb dieser geprüften Transaktion erhält die bestehende Fachlogik den echten Akteur.
  perform set_config('request.jwt.claims',(auth.jwt()||jsonb_build_object('sub',actor,'role','authenticated'))::text,true);
  if not public.can_access_workspace(ws) then raise insufficient_privilege; end if;
  if p_action='read_action_result' then
    select * into prior from public.ai_connection_requests r where r.id=(p_input->>'action_id')::uuid and r.ai_connection_id=(ctx->>'id')::uuid;
    if not found then raise no_data_found; end if;
    if prior.action like '%vinted%' and not public.marketplace_can_manage(ws) then raise insufficient_privilege; end if;
    if prior.action like '%vinted%' and exists(select 1 from public.ai_connections
      where id=(ctx->>'id')::uuid and accounts_changed_at>prior.created_at) then
      raise exception 'Die Kontofreigabe wurde geändert. Lies den aktuellen Entwurf oder Auftragsstand erneut; führe die Aktion nicht mit einer neuen Vorgangskennung aus.' using errcode='42501';
    end if;
    if prior.action='set_vinted_price' then
      select jsonb_build_object('action',public.marketplace_account_action_public(a)) into result from public.marketplace_account_actions a
        join public.ai_connection_accounts c on c.connection_id=a.connection_id and c.ai_connection_id=a.ai_connection_id
        where a.ai_connection_id=(ctx->>'id')::uuid and a.workspace_id=ws and a.public_id=(prior.result#>>'{action,id}')::uuid;
      if result is null then raise no_data_found; end if;
    else result:=prior.result; end if;
  elsif p_action='read_records' then
    entity:=p_input->>'entity';
    if entity not in ('inventory_items','catalog_products','purchases','purchase_lines','sale_drafts','sales','sale_lines','invoices','store_orders','expenses','expense_categories','sources','suppliers','bank_transactions','purchase_documents','expense_documents') then
      raise exception 'Dieser Datenbereich wird nicht angeboten.' using errcode='22023';
    end if;
    if entity in ('purchase_documents','expense_documents') then
      execute format('select coalesce(jsonb_agg(to_jsonb(r)),''[]''::jsonb) from (select d.* from public.%I d join public.%I p on p.id=d.%I where p.workspace_id=$1 and ($2 is null or d.id::text=$2) order by d.id limit 50 offset $3) r',
        entity,case when entity='purchase_documents' then 'purchases' else 'expenses' end,case when entity='purchase_documents' then 'purchase_id' else 'expense_id' end)
        into result using ws,nullif(p_input->>'id',''),greatest(0,least(coalesce((p_input->>'offset')::integer,0),10000));
    else
      execute format('select coalesce(jsonb_agg(to_jsonb(r)),''[]''::jsonb) from (select * from public.%I where workspace_id=$1 and ($2 is null or id::text=$2) and ($3 is null or to_jsonb(%I)::text ilike ''%%''||$3||''%%'') order by id limit 50 offset $4) r',entity,entity)
        into result using ws,nullif(p_input->>'id',''),nullif(left(p_input->>'query',200),''),greatest(0,least(coalesce((p_input->>'offset')::integer,0),10000));
    end if;
    result:=jsonb_build_object('records',result,'limit',50,'offset',coalesce((p_input->>'offset')::integer,0));
  elsif p_action='read_file' then
    if p_input->>'kind'='purchase_document' then
      select jsonb_build_object('bucket','purchase-documents','path',storage_path,'fileName',original_file_name,'mimeType',mime_type) into result
        from public.purchase_documents where workspace_id=ws and id=(p_input->>'id')::uuid;
    elsif p_input->>'kind'='expense_document' then
      select jsonb_build_object('bucket','expense-documents','path',storage_path,'fileName',original_file_name,'mimeType',mime_type) into result
        from public.expense_documents where workspace_id=ws and id=(p_input->>'id')::uuid;
    elsif p_input->>'kind'='vinted_image' and public.marketplace_can_manage(ws) then
      select jsonb_build_object('bucket','marketplace-listing-media','path',i.storage_path,'fileName',i.file_name,'mimeType',i.mime_type) into result
        from public.marketplace_listing_images i join public.marketplace_listing_drafts d on d.id=i.draft_id
        where i.workspace_id=ws and i.id=(p_input->>'id')::bigint and i.state='ready'
        and (d.connection_id is null or exists(select 1 from public.ai_connection_accounts where ai_connection_id=(ctx->>'id')::uuid and connection_id=d.connection_id));
    end if;
    if result is null or not exists(select 1 from storage.objects where bucket_id=result->>'bucket' and name=result->>'path') then raise no_data_found; end if;
  elsif p_action in ('finalize_purchase','receive_purchase_lines') then
    if ctx->>'role'='accountant' then raise insufficient_privilege; end if;
    perform public.lock_workspace_shop(ws);
    perform 1 from public.purchases where id=(p_input->>'purchase_id')::uuid and workspace_id=ws and updated_at=(p_input->>'expected_updated_at')::timestamptz for update;
    if not found then raise exception 'Der Einkauf wurde geändert. Bitte neu lesen.' using errcode='40001'; end if;
    if p_action='finalize_purchase' then result:=public.finalize_purchase_costing(ws,(p_input->>'purchase_id')::uuid);
    else result:=public.receive_purchase_lines(ws,(p_input->>'purchase_id')::uuid,p_input->'lines'); end if;
  elsif p_action in ('create_purchase','update_purchase_draft') then
    if ctx->>'role'='accountant' then raise insufficient_privilege; end if;
    if p_action='create_purchase' then
      result:=public.create_purchase(ws,(p_input->'purchase')||jsonb_build_object('request_id',p_request_id),coalesce(p_input->'expenses','[]'),coalesce(p_input->'lines','[]'));
    else
      perform public.lock_workspace_shop(ws);
      perform 1 from public.purchases where id=(p_input->>'purchase_id')::uuid and workspace_id=ws and updated_at=(p_input->>'expected_updated_at')::timestamptz for update;
      if not found then raise exception 'Der Einkaufsentwurf wurde geändert. Bitte neu lesen.' using errcode='40001'; end if;
      result:=public.update_purchase_draft(ws,(p_input->>'purchase_id')::uuid,(p_input->'purchase'),coalesce(p_input->'expenses','[]'),coalesce(p_input->'lines','[]'));
    end if;
  elsif p_action='record_sale' then
    if ctx->>'role'='accountant' then raise insufficient_privilege; end if;
    result:=public.record_sale(ws,(p_input->'sale')||jsonb_build_object('booking_key',p_request_id),p_input->'lines');
  elsif p_action='save_sale_draft' then
    if ctx->>'role'='accountant' or not public.ai_sale_draft_valid(p_input->'draft') then
      raise exception 'Der Verkaufsentwurf ist ungültig.' using errcode='22023';
    end if;
    source_id:=coalesce(nullif(p_input->>'id','')::uuid,p_request_id);
    if exists(select 1 from jsonb_array_elements(p_input->'draft'->'lines') l where
      (l->>'target' like 'inventory:%' and not exists(select 1 from public.inventory_items where workspace_id=ws and id=substring(l->>'target' from 11)::uuid))
      or (l->>'target' like 'catalog:%' and not exists(select 1 from public.catalog_products where workspace_id=ws and id=substring(l->>'target' from 9)::uuid))
      or (l->'purchaseId'<>'null'::jsonb and not exists(select 1 from public.purchases where workspace_id=ws and id=(l->>'purchaseId')::uuid))) then raise insufficient_privilege; end if;
    select * into saved from public.sale_drafts where id=source_id and workspace_id=ws for update;
    if not found and p_input ? 'id' then raise no_data_found; end if;
    if found and saved.updated_at is distinct from (p_input->>'expected_updated_at')::timestamptz then
      raise exception 'Der Verkaufsentwurf wurde zwischenzeitlich geändert.' using errcode='40001';
    end if;
    select coalesce(sum((value->>'quantity')::integer*(value->>'unitSalePrice')::numeric),0) into subtotal from jsonb_array_elements(p_input->'draft'->'lines');
    insert into public.sale_drafts(id,workspace_id,created_by,title,sale_amount,draft)
      values(source_id,ws,actor,coalesce(p_input->>'title',''),subtotal,p_input->'draft')
      on conflict(id) do update set title=excluded.title,sale_amount=excluded.sale_amount,draft=excluded.draft
        where sale_drafts.workspace_id=ws returning to_jsonb(sale_drafts) into result;
    if result is null then raise insufficient_privilege; end if;
  elsif p_action='update_inventory_item' then
    if ctx->>'role'='accountant' or jsonb_typeof(p_input->'changes') is distinct from 'object'
      or (p_input->'changes')-array['title','description','model','condition','sku','ean','expected_value','category_id','brand_id']<>'{}'::jsonb then raise insufficient_privilege; end if;
    select * into item from public.inventory_items where workspace_id=ws and id=(p_input->>'id')::uuid and archived_at is null for update;
    if not found then raise no_data_found; end if;
    if item.updated_at is distinct from (p_input->>'expected_updated_at')::timestamptz then raise exception 'Der Artikel wurde geändert. Bitte neu lesen.' using errcode='40001'; end if;
    if p_input->'changes' ? 'expected_value' and p_input->'changes'->'expected_value'<>'null'::jsonb
      and (p_input->'changes'->>'expected_value' !~ '^[0-9]+(\.[0-9]{1,2})?$' or (p_input->'changes'->>'expected_value')::numeric>9999999999.99) then raise exception 'Ungültiger Betrag.' using errcode='22023'; end if;
    item:=jsonb_populate_record(item,p_input->'changes');
    if nullif(btrim(item.title),'') is null then raise exception 'Der Artikeltitel fehlt.' using errcode='22023'; end if;
    update public.inventory_items set title=item.title,description=item.description,model=item.model,condition=item.condition,
      sku=item.sku,ean=item.ean,expected_value=item.expected_value,category_id=item.category_id,brand_id=item.brand_id,updated_at=clock_timestamp()
      where id=item.id and workspace_id=ws returning to_jsonb(inventory_items) into result;
  elsif p_action='create_expense' then
    row_data:=p_input->'expense';
    if jsonb_typeof(row_data) is distinct from 'object' then raise exception 'Ungültige Ausgabe.' using errcode='22023'; end if;
    insert into public.expenses(workspace_id,created_by,category_id,title,vendor_name,quantity,gross_amount,vat_rate,expense_date,due_date,status,payment_date,notes)
      values(ws,actor,(row_data->>'category_id')::uuid,row_data->>'title',row_data->>'vendor_name',coalesce((row_data->>'quantity')::integer,1),
        (row_data->>'gross_amount')::numeric,(row_data->>'vat_rate')::numeric,(row_data->>'expense_date')::date,(row_data->>'due_date')::date,
        coalesce(row_data->>'status','open'),(row_data->>'payment_date')::date,row_data->>'notes') returning to_jsonb(expenses) into result;
  elsif p_action='export_audit_snapshot' then
    result:=public.export_audit_snapshot(ws,coalesce(p_input->'filter','{}'));
  elsif p_action in ('assign_bank_transaction','book_bank_transaction') then
    if ctx->>'role' not in ('owner','admin','accountant') then raise insufficient_privilege; end if;
    select * into bank from public.bank_transactions where workspace_id=ws and id=(p_input->>'transaction_id')::uuid for update;
    if not found then raise no_data_found; end if;
    if bank.currency<>'EUR' or bank.currency is distinct from p_input->>'expected_currency'
      or bank.amount is distinct from (p_input->>'expected_amount')::numeric or bank.status is distinct from p_input->>'expected_status'
      or bank.match_json is distinct from nullif(p_input->'expected_match','null'::jsonb) then
      raise exception 'Die Bankbewegung wurde geändert. Bitte neu lesen.' using errcode='40001'; end if;
    if p_action='assign_bank_transaction' then
      if bank.status not in ('pending','matched') then raise invalid_parameter_value; end if;
      target_type:=p_input->>'target_type'; source_id:=(p_input->>'target_id')::uuid;
      if target_type='sale' and bank.amount>0 then
        select sale_price,coalesce(record_number,'Verkauf') into target_amount,target_title from public.sales where workspace_id=ws and id=source_id and voided_at is null and returned_at is null for update;
      elsif target_type='store_order' and bank.amount>0 then
        select total,order_number into target_amount,target_title from public.store_orders where workspace_id=ws and id=source_id and payment_status='pending' for update;
      elsif target_type='purchase' and bank.amount<0 then
        select purchase_price,title into target_amount,target_title from public.purchases where workspace_id=ws and id=source_id and entry_status<>'draft' for update;
      elsif target_type='operating_expense' and bank.amount<0 then
        select gross_amount,title into target_amount,target_title from public.expenses where workspace_id=ws and id=source_id and deleted_at is null for update;
      end if;
      if target_amount is null or target_amount<=0 or target_amount is distinct from (p_input->>'expected_target_amount')::numeric then raise exception 'Das Zuordnungsziel wurde geändert oder ist nicht verfügbar.' using errcode='40001'; end if;
      update public.bank_transactions set status='matched',match_json=jsonb_build_object('targetType',target_type,'targetId',source_id,'targetReference',target_title,
        'targetName',target_title,'targetAmount',target_amount,'confidence',100,'confidenceLabel','manual') where id=bank.id returning to_jsonb(bank_transactions) into result;
    else
      if bank.status<>'matched' or coalesce(bank.match_json->>'targetType','unknown') not in ('sale','store_order','purchase','operating_expense') then raise invalid_parameter_value; end if;
      order_id:=case when bank.match_json->>'targetType'='store_order' then (bank.match_json->>'targetId')::uuid else null end;
      result:=to_jsonb(public.book_bank_transaction(ws,bank.id,clock_timestamp(),order_id));
    end if;
  elsif p_action='create_invoice' then
    source_id:=nullif(p_input->>'sale_id','')::uuid; order_id:=nullif(p_input->>'store_order_id','')::uuid;
    if (source_id is null)=(order_id is null) then raise invalid_parameter_value; end if;
    if source_id is not null then select to_jsonb(s) into row_data from public.sales s where id=source_id and workspace_id=ws;
    else select to_jsonb(o) into row_data from public.store_orders o where id=order_id and workspace_id=ws; end if;
    if row_data is null then raise no_data_found; end if;
    select jsonb_build_object('invoice',to_jsonb(i),'created',false) into result from public.invoices i where workspace_id=ws and (sale_id=source_id or store_order_id=order_id);
    if result is null then
      invoice_data:=p_input->'invoice';
      if jsonb_typeof(invoice_data->'buyer') is distinct from 'object'
        or nullif(btrim(invoice_data->'buyer'->>'name'),'') is null
        or nullif(btrim(invoice_data->'buyer'->>'street'),'') is null
        or nullif(btrim(invoice_data->'buyer'->>'postalCode'),'') is null
        or nullif(btrim(invoice_data->'buyer'->>'country'),'') is null
        or nullif(btrim(invoice_data->'buyer'->>'city'),'') is null then
        raise exception 'Name und vollständige Rechnungsadresse fehlen.' using errcode='22023';
      end if;
      if source_id is not null then
        select jsonb_agg(jsonb_build_object('title',title_snapshot,'quantity',quantity,'unit_price',unit_sale_price,'total_price',line_total) order by created_at,id),
          sum(line_total) into invoice_items,subtotal from public.sale_lines where sale_id=source_id and workspace_id=ws;
        select l.tax_mode into tax_mode from public.sale_lines l where l.sale_id=source_id and l.workspace_id=ws order by l.created_at,l.id limit 1;
        shipping:=coalesce((row_data->>'shipping_revenue')::numeric,0);
        if subtotal+shipping is distinct from coalesce((row_data->>'sale_price_total')::numeric,(row_data->>'sale_price')::numeric) then raise exception 'Die Rechnungspositionen passen nicht zum gebuchten Verkauf.' using errcode='22023'; end if;
      else
        select jsonb_agg(jsonb_build_object('title',item_title,'quantity',quantity,'unit_price',price,'total_price',round(quantity*price,2)) order by id),sum(round(quantity*price,2))
          into invoice_items,subtotal from public.store_order_items where store_order_id=order_id;
        shipping:=coalesce((row_data->>'shipping_cost')::numeric,0);
        if subtotal is distinct from (row_data->>'subtotal')::numeric or subtotal+shipping is distinct from (row_data->>'total')::numeric then raise invalid_parameter_value; end if;
        select w.tax_mode into tax_mode from public.workspaces w where id=ws;
      end if;
      if invoice_items is null or tax_mode is null then raise exception 'Die gebuchten Rechnungspositionen fehlen.' using errcode='22023'; end if;
      invoice_data:=invoice_data||jsonb_build_object('subtotal',subtotal,'shipping_cost',shipping,'total',subtotal+shipping,'tax_mode',tax_mode,'tax_clause',
        case tax_mode when 'regular_19' then 'Der Gesamtbetrag enthält die gesetzliche Umsatzsteuer in Höhe von 19%.'
          when 'kleinunternehmer_19' then 'Gemäß § 19 UStG wird keine Umsatzsteuer berechnet (Kleinunternehmerstatus).'
          else 'Sonderregelung für Gebrauchtgegenstände nach § 25a UStG (Differenzbesteuerung). Ein gesonderter Ausweis der Umsatzsteuer erfolgt nicht.' end);
      result:=public.create_or_get_invoice(ws,source_id,order_id,invoice_data,invoice_items);
    end if;
  elsif p_action like '%vinted%' then
    if not public.marketplace_can_manage(ws) then raise insufficient_privilege; end if;
    account_id:=nullif(p_input->>'connection_id','')::uuid;
    if p_action in ('read_vinted_draft','save_vinted_draft','enqueue_vinted_listing','prepare_vinted_image_upload','import_vinted_original_photos') then
      select * into draft from public.marketplace_listing_drafts where id=(p_input->>'draft_id')::bigint and workspace_id=ws;
      if not found then raise no_data_found; end if;
      account_id:=draft.connection_id;
    end if;
    if account_id is not null and not exists(select 1 from public.ai_connection_accounts a join public.marketplace_connections c on c.id=a.connection_id
      where a.ai_connection_id=(ctx->>'id')::uuid and a.connection_id=account_id and c.workspace_id=ws and c.marketplace='vinted') then raise insufficient_privilege; end if;
    if p_action='set_vinted_price' then
      if account_id is null or not public.is_platform_operator() or not public.marketplace_can_manage_cloud(ws)
        or not exists(select 1 from public.marketplace_connections where id=account_id and workspace_id=ws and marketplace='vinted' and execution_mode='cloud' and status='connected')
        or not exists(select 1 from public.marketplace_account_entries where workspace_id=ws and connection_id=account_id and id=(p_input->>'entry_id')::uuid and kind='publication')
        or jsonb_typeof(p_input->'expected_price_cents') is distinct from 'number' or jsonb_typeof(p_input->'price_cents') is distinct from 'number'
        or p_input->>'expected_price_cents' !~ '^[1-9][0-9]{0,7}$' or p_input->>'price_cents' !~ '^[1-9][0-9]{0,7}$' then raise insufficient_privilege; end if;
      perform pg_advisory_xact_lock(91731,1);
      if exists(select 1 from public.marketplace_account_actions a where a.workspace_id=ws and a.connection_id=account_id and a.request_id=p_request_id
        and a.ai_connection_id is distinct from (ctx->>'id')::uuid) then raise unique_violation; end if;
      result:=public.marketplace_account_action_enqueue(ws,account_id,p_request_id,'price_save',
        jsonb_build_object('entryId',p_input->'entry_id','expectedPriceCents',p_input->'expected_price_cents','priceCents',p_input->'price_cents'));
      queued_action_id:=(result#>>'{action,id}')::uuid;
      update public.marketplace_account_actions set ai_connection_id=(ctx->>'id')::uuid where public_id=queued_action_id and requested_by=actor;
    elsif p_action='read_vinted_entries' then
      if account_id is null or coalesce(p_input->>'kind','') not in ('profile','publication','conversation','message','sale','activity') then raise insufficient_privilege; end if;
      select coalesce(jsonb_agg(to_jsonb(e)),'[]'::jsonb) into result from (select e.* from public.marketplace_account_entries e
        where e.workspace_id=ws and e.connection_id=account_id and e.kind=p_input->>'kind'
          and (nullif(p_input->>'id','') is null or e.id::text=p_input->>'id') order by e.sort_at desc,e.id limit 50 offset greatest(0,least(coalesce((p_input->>'offset')::integer,0),10000))) e;
    elsif p_action='read_vinted_sync_status' then
      if account_id is null then raise insufficient_privilege; end if;
      select jsonb_build_object(
        'account', jsonb_build_object(
          'id', c.id,
          'display_name', c.display_name,
          'status', c.status,
          'execution_mode', c.execution_mode,
          'last_synced_at', c.last_synced_at,
          'account_banned', c.account_banned,
          'account_banned_at', c.account_banned_at,
          'account_ban_until', c.account_ban_until,
          'updated_at', c.updated_at
        ),
        'schedule', (
          select jsonb_build_object(
            'enabled', s.enabled,
            'interval_minutes', s.interval_minutes,
            'next_due_at', s.next_due_at,
            'last_attempt_at', s.last_attempt_at,
            'last_success_at', s.last_success_at,
            'paused_reason', s.paused_reason,
            'retry_after', s.retry_after,
            'consecutive_failures', s.consecutive_failures,
            'updated_at', s.updated_at
          )
          from public.marketplace_sync_schedules s
          where s.workspace_id=ws and s.connection_id=account_id
        ),
        'sources', coalesce((
          select jsonb_agg(jsonb_build_object(
            'area', src.area,
            'status', src.status,
            'failure', src.failure,
            'observed_at', src.observed_at,
            'last_success_at', src.last_success_at,
            'last_complete_at', src.last_complete_at
          ) order by src.area)
          from public.marketplace_account_sync_sources src
          where src.workspace_id=ws and src.connection_id=account_id
        ), '[]'::jsonb),
        'operations', case when public.is_platform_operator() and public.marketplace_can_manage_cloud(ws) then coalesce((
          select jsonb_agg(to_jsonb(op) order by op.created_at desc, op.id desc)
          from (
            select o.id, o.kind, o.state, o.stage, o.error_code, o.authorization_kind,
              o.counts, o.source_results, o.observed_at, o.created_at, o.started_at, o.finished_at
            from public.marketplace_operations o
            where o.workspace_id=ws and o.connection_id=account_id
            order by o.created_at desc, o.id desc
            limit greatest(1, least(coalesce(nullif(p_input->>'limit','')::bigint, 20), 50))
          ) op
        ), '[]'::jsonb) else '[]'::jsonb end
      ) into result
      from public.marketplace_connections c
      where c.workspace_id=ws and c.id=account_id and c.marketplace='vinted';
      if result is null then raise no_data_found; end if;
    elsif p_action='import_vinted_original_photos' then
      if draft.relist_external_id is null or draft.connection_id is null then raise invalid_parameter_value; end if;
      if draft.revision is distinct from (p_input->>'expected_revision')::bigint then raise serialization_failure; end if;
      result:=jsonb_build_object('status','accepted','requestId',p_request_id);
    elsif p_action='prepare_vinted_image_upload' then
      result:=public.marketplace_reserve_listing_image(draft.id::text,p_input->>'file_name',p_input->>'mime_type',(p_input->>'byte_size')::bigint);
    elsif p_action='list_vinted_drafts' then
      select coalesce(jsonb_agg(to_jsonb(d)),'[]'::jsonb) into result from (select d.* from public.marketplace_listing_drafts d where d.workspace_id=ws
        and (d.connection_id is null or exists(select 1 from public.ai_connection_accounts where ai_connection_id=(ctx->>'id')::uuid and connection_id=d.connection_id)) order by d.updated_at desc,d.id limit 50) d;
    elsif p_action='read_vinted_draft' then result:=public.marketplace_read_listing_draft(draft.id::text);
    elsif p_action='create_vinted_draft' then result:=public.marketplace_create_listing_draft(ws,account_id,p_input->'content',nullif(p_input->>'inventory_item_id','')::uuid,p_request_id);
    elsif p_action='create_vinted_relist' then
      if account_id is null then raise insufficient_privilege; end if;
      result:=public.marketplace_create_relisting_draft(ws,account_id,p_input->'content',p_request_id,p_input->>'external_id');
    elsif p_action='save_vinted_draft' then result:=public.marketplace_save_listing_draft(draft.id::text,(p_input->>'expected_revision')::bigint,p_input->'content',account_id);
    elsif p_action='enqueue_vinted_listing' then
      if account_id is null then raise insufficient_privilege; end if;
      perform pg_advisory_xact_lock(91731,1);
      if exists(select 1 from public.marketplace_listing_jobs j where j.workspace_id=ws and j.requested_by=actor and j.request_id=p_request_id
        and j.ai_connection_id is distinct from (ctx->>'id')::uuid) then raise unique_violation; end if;
      result:=public.marketplace_enqueue_listing(draft.id::text,(p_input->>'expected_revision')::bigint,p_input->>'action',p_request_id,false,
        nullif(p_input->>'scheduled_at','')::timestamptz,p_input->>'time_zone','pause_after_30_minutes');
      update public.marketplace_listing_jobs set ai_connection_id=(ctx->>'id')::uuid where id=(result->>'id')::bigint and requested_by=actor;
    elsif p_action='read_vinted_job' then
      select to_jsonb(j)-array['snapshot','claim_token','claim_local_token_hash','provider_result'] into result from public.marketplace_listing_jobs j
        join public.ai_connection_accounts a on a.connection_id=j.connection_id where j.workspace_id=ws and j.id=(p_input->>'job_id')::bigint and a.ai_connection_id=(ctx->>'id')::uuid;
      if result is null then raise no_data_found; end if;
    else raise exception 'Unbekanntes Werkzeug.' using errcode='22023'; end if;
  else raise exception 'Unbekanntes Werkzeug.' using errcode='22023'; end if;
  perform set_config('request.jwt.claims',original_claims,true);
  if write_action then insert into public.ai_connection_requests(id,ai_connection_id,action,input,result) values(p_request_id,(ctx->>'id')::uuid,p_action,p_input,result); end if;
  return result;
exception when others then
  perform set_config('request.jwt.claims',original_claims,true);
  raise;
end $function$;

CREATE FUNCTION public.cloud_beta_bind_setup()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
begin
  if not exists(select 1 from public.platform_operators where user_id=new.requested_by) then
    select s.id into new.cloud_subscription_id from public.cloud_beta_subscriptions s where s.workspace_id=new.workspace_id and public.cloud_beta_is_paid(s.workspace_id) for update;
    if new.cloud_subscription_id is null or public.marketplace_cloud_ip_limit_reached(new.workspace_id) then
      raise exception 'Kein freier Cloud-Platz' using errcode='42501';
    end if;
  end if;
  return new;
end;
$function$;

REVOKE ALL ON FUNCTION public.cloud_beta_bind_setup() FROM PUBLIC;

GRANT ALL ON FUNCTION public.cloud_beta_bind_setup() TO service_role;

CREATE FUNCTION public.cloud_beta_is_paid (
  p_workspace_id uuid
)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
  select exists (select 1 from public.cloud_beta_subscriptions s
    where s.workspace_id=p_workspace_id and s.paid_until>now()
      and s.subscription_status in ('active','past_due')
      and (s.cancels_at is null or s.cancels_at>now())
      and public.workspace_access_is_valid(p_workspace_id));
$function$;

REVOKE ALL ON FUNCTION public.cloud_beta_is_paid(uuid) FROM PUBLIC;

GRANT ALL ON FUNCTION public.cloud_beta_is_paid(uuid) TO service_role;

CREATE FUNCTION public.cloud_beta_release_expired()
  RETURNS void
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
declare setup public.marketplace_cloud_setups;
begin
  perform pg_advisory_xact_lock(91731,1);
  for setup in select c.* from public.marketplace_cloud_setups c
    where c.cloud_subscription_id is not null and c.state not in ('cancelled','cleanup_pending')
      and not public.cloud_beta_is_paid(c.workspace_id)
      and exists(select 1 from public.cloud_beta_subscriptions s where s.id=c.cloud_subscription_id
        and (s.subscription_status in ('canceled','unpaid','incomplete_expired') or
          s.reconciled_at>=least(s.paid_until, s.cancels_at) or not public.workspace_access_is_valid(c.workspace_id)))
      for update of c skip locked
  loop
    update public.marketplace_browser_sessions set state='stopping',stop_reason='requested'
      where workspace_id=setup.workspace_id and connection_id=setup.connection_id and state='active';
    update public.marketplace_cloud_setups set state='cleanup_pending',updated_at=clock_timestamp() where id=setup.id;
  end loop;
end;
$function$;

REVOKE ALL ON FUNCTION public.cloud_beta_release_expired() FROM PUBLIC;

GRANT ALL ON FUNCTION public.cloud_beta_release_expired() TO service_role;

CREATE FUNCTION public.cloud_beta_workspace (
  p_workspace_id uuid,
  p_actor        uuid
)
  RETURNS jsonb
  LANGUAGE sql
  STABLE
  SET search_path TO ''
  AS $function$
  select jsonb_build_object('owner',m.role='owner','name',w.name,
    'betaEndsAt',l.ends_at,'eligible',coalesce(l.access_source='beta' and l.status='active'
      and l.ended_at is null and w.archived_at is null and public.workspace_access_is_valid(w.id)
      and (l.ends_at is null or l.ends_at>=now()+interval '1 month'+interval '1 hour'),false),
    'capacity',exists(select 1 from public.marketplace_cloud_ips ip where ip.enabled and ip.is_dedicated_isp
      and ip.country_code='DE' and ip.verified_at is not null and ip.retired_after_ban_at is null and ip.expires_at>now()
      and not exists(select 1 from public.marketplace_cloud_setups setup where setup.cloud_ip_id=ip.id and setup.state<>'cancelled')),
    'betaActive',w.archived_at is null and public.workspace_access_is_valid(w.id),
    'paid',public.cloud_beta_is_paid(w.id),'paidUntil',s.paid_until,'status',s.subscription_status,
    'cancelsAt',s.cancels_at,'hasCustomer',s.customer_id is not null,
    'used',(select count(*) from public.marketplace_cloud_setups c where c.workspace_id=w.id and c.state<>'cancelled'))
  from public.workspace_members m join public.workspaces w on w.id=m.workspace_id
  left join public.workspace_licenses l on l.workspace_id=w.id
  left join public.cloud_beta_subscriptions s on s.workspace_id=w.id
  where m.workspace_id=p_workspace_id and m.user_id=p_actor;
$function$;

REVOKE ALL ON FUNCTION public.cloud_beta_workspace(uuid, uuid) FROM PUBLIC;

GRANT ALL ON FUNCTION public.cloud_beta_workspace(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.marketplace_apply_vinted_import (
  p_workspace_id  uuid,
  p_connection_id uuid,
  p_session_id    uuid,
  p_user_id       uuid,
  p_snapshot      jsonb
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
declare
  v_connection public.marketplace_connections;
  v_session public.marketplace_browser_sessions;
  v_observed_at timestamptz;
  v_entry jsonb;
  v_area text;
  v_status text;
  v_failure text;
  v_kind text;
  v_parent_id uuid;
  v_body jsonb;
  v_old_feedback jsonb;
  v_counts jsonb := '{"profile":0,"publication":0,"conversation":0,"message":0,"sale":0}';
begin
  if not public.workspace_access_is_valid(p_workspace_id) then raise exception 'Beta-Zugang ist abgelaufen oder gesperrt' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(91731, 1);
  -- Gleiche Sperrreihenfolge wie die bestehenden Browser-RPCs: Konto, dann Sitzung.
  select * into v_connection from public.marketplace_connections
    where workspace_id = p_workspace_id and id = p_connection_id and marketplace = 'vinted' for update;
  if not found or v_connection.execution_mode <> 'cloud' or v_connection.status <> 'connected' then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  select * into v_session from public.marketplace_browser_sessions
    where public_id = p_session_id and workspace_id = p_workspace_id and connection_id = p_connection_id
      and started_by = p_user_id for update;
  if not found or v_session.state <> 'active' or v_session.expires_at <= clock_timestamp() then
    raise exception 'Sitzungszugriff verweigert' using errcode = '42501';
  end if;
  -- Alte manuelle Sitzungen bleiben während des getrennten Worker-Rollouts nutzbar.
  if v_session.worker_epoch is not null and not exists (
    select 1 from public.marketplace_worker_runtime where worker_id = v_session.worker_id
      and worker_epoch = v_session.worker_epoch and expires_at > clock_timestamp()
  ) then raise exception 'Worker nicht mehr aktiv' using errcode = '42501'; end if;
  if v_session.account_action_id is not null and not exists (
    select 1 from public.marketplace_account_actions action where action.public_id=v_session.account_action_id
      and action.browser_session_id=v_session.public_id and action.kind='conversations_read' and action.state='running'
      and action.workspace_id=p_workspace_id and action.connection_id=p_connection_id and action.requested_by=p_user_id
      and action.worker_id=v_session.worker_id and action.worker_epoch=v_session.worker_epoch
      and public.marketplace_account_action_check(action.public_id,action.claim_token,action.worker_id,action.worker_epoch,action.runner_id,false)->>'active'='true'
      and p_snapshot->'areas'->'conversations'->>'status' is distinct from 'complete'
      and p_snapshot->'areas'->'publications'->>'status' is distinct from 'complete'
      and coalesce(p_snapshot->'rejectedSaleIds','[]'::jsonb)='[]'::jsonb
      and jsonb_typeof(p_snapshot->'entries')='array' and not exists(
        select 1 from jsonb_array_elements(p_snapshot->'entries') entry where entry->>'kind' not in ('profile','conversation','message','sale')
          or (entry->>'kind'='conversation' and entry->>'externalId' is distinct from action.external_id)
          or (entry->>'kind'='message' and entry->>'parentExternalId' is distinct from action.external_id)
          or (entry->>'kind'='sale' and (
            entry->'body'->>'externalConversationId' is distinct from action.external_id
            or entry->'body'->>'sellerId' is distinct from v_connection.external_account_id
            or not exists (
              select 1 from jsonb_array_elements(p_snapshot->'entries') conversation
              where conversation->>'kind'='conversation' and conversation->>'externalId'=action.external_id
                and conversation->'body'->'saleTrackingVersion'='3'::jsonb
                and conversation->'body'->>'saleTransactionId'=entry->>'externalId'
                and conversation->'body'->>'saleSellerId'=v_connection.external_account_id
                and conversation->'body'->>'detailCheckedAt'=p_snapshot->>'observedAt'
            )
          )))
  ) then raise exception 'Auftragsgebundener Importzugriff verweigert' using errcode='42501'; end if;
  if v_session.operation_id is not null and not exists (
    select 1 from public.marketplace_operations o
      left join public.marketplace_sync_schedules s on s.id=o.schedule_id and s.workspace_id=o.workspace_id and s.connection_id=o.connection_id
    where o.id=v_session.operation_id and o.browser_session_id=v_session.public_id and o.state='running'
      and o.workspace_id=p_workspace_id and o.connection_id=p_connection_id and o.requested_by=p_user_id
      and o.worker_epoch=v_session.worker_epoch and o.authorization_version=1 and o.lease_expires_at>clock_timestamp()
      and (o.authorization_kind='manual_read' or (o.authorization_kind='scheduled_read' and s.enabled
        and s.authorization_version=o.schedule_authorization_version and s.activated_by=o.requested_by))
  ) then raise exception 'Auftragsfreigabe widerrufen' using errcode='42501'; end if;
  -- Lesesperren verhindern Rechteentzug zwischen Prüfung und abschließendem Schreiben.
  if not public.marketplace_sync_authorization_valid(p_workspace_id,p_user_id) then
    raise exception 'Kontozugriff verweigert' using errcode = '42501';
  end if;
  perform 1 from public.workspace_members where workspace_id = p_workspace_id and user_id = p_user_id and role in ('owner', 'admin') for share;
  if not found then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  perform 1 from public.workspaces where id = p_workspace_id and archived_at is null for share;
  if not found then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;

  if jsonb_typeof(p_snapshot) is distinct from 'object'
    or jsonb_typeof(p_snapshot->'identity') is distinct from 'object'
    or p_snapshot->'identity'->>'id' is distinct from v_connection.external_account_id then
    raise exception 'Kontoidentität stimmt nicht überein' using errcode = '42501';
  end if;
  if jsonb_typeof(p_snapshot->'entries') is distinct from 'array'
    or jsonb_typeof(p_snapshot->'areas') is distinct from 'object'
    or jsonb_typeof(p_snapshot->'observedAt') is distinct from 'string'
    or (p_snapshot ? 'rejectedSaleIds' and jsonb_typeof(p_snapshot->'rejectedSaleIds') is distinct from 'array') then
    raise exception 'Ungültiger Import' using errcode = '22023';
  end if;
  begin
    v_observed_at := (p_snapshot->>'observedAt')::timestamptz;
  exception when invalid_datetime_format or datetime_field_overflow then
    raise exception 'Ungültige Abrufzeit' using errcode = '22023';
  end;
  if not isfinite(v_observed_at) or v_observed_at <= (
    select max(observed_at) from public.marketplace_account_sync_sources where workspace_id = p_workspace_id and connection_id = p_connection_id
  ) then raise exception 'Veralteter Import' using errcode = '22023'; end if;

  foreach v_area in array array['profile','publications','conversations','messages','sales','feedback'] loop
    v_status := p_snapshot->'areas'->v_area->>'status';
    v_failure := p_snapshot->'areas'->v_area->>'failure';
    if jsonb_typeof(p_snapshot->'areas'->v_area) is distinct from 'object'
      or v_status is null or v_status not in ('complete','partial','failed')
      or (v_failure is not null and v_failure not in ('unauthorized','forbidden','rate_limited','provider_unavailable','invalid_response','timeout','network','browser_context'))
      or (v_status = 'failed' and v_failure is null) or (v_area = 'profile' and v_status <> 'complete') then
      raise exception 'Ungültiger Quellenstatus' using errcode = '22023';
    end if;
  end loop;
  if (select count(*) from jsonb_array_elements(p_snapshot->'entries') e where e->>'kind' = 'profile') <> 1
    or exists (select 1 from jsonb_array_elements(p_snapshot->'entries') e group by e->>'kind',e->>'externalId' having count(*) > 1) then
    raise exception 'Profil oder eindeutige Einträge fehlen' using errcode = '22023';
  end if;
  select body->'feedbacks' into v_old_feedback from public.marketplace_account_entries
    where workspace_id = p_workspace_id and connection_id = p_connection_id and kind = 'profile';

  -- Gleiche Kontosperre und Einstellungsfassung für Ausgangsbasis und alle
  -- tatsächlich übernommenen Inserate dieses Batches.
  perform public.marketplace_prepare_favorite_import(p_workspace_id,p_connection_id,v_observed_at);

  for v_entry in select value from jsonb_array_elements(p_snapshot->'entries') order by (value->>'kind' = 'message') loop
    v_kind := v_entry->>'kind';
    v_area := case v_kind when 'profile' then 'profile' when 'publication' then 'publications' when 'conversation' then 'conversations' when 'message' then 'messages' when 'sale' then 'sales' end;
    if v_area is null or jsonb_typeof(v_entry) is distinct from 'object'
      or jsonb_typeof(v_entry->'externalId') is distinct from 'string' or char_length(v_entry->>'externalId') not between 1 and 256
      or jsonb_typeof(v_entry->'body') is distinct from 'object' or jsonb_typeof(v_entry->'sortAt') is distinct from 'string'
      or p_snapshot->'areas'->v_area->>'status' = 'failed'
      or (v_kind = 'profile' and v_entry->>'externalId' is distinct from v_connection.external_account_id)
      or (v_kind <> 'message' and v_entry ? 'parentExternalId') then
      raise exception 'Ungültiger Kontoeintrag' using errcode = '22023';
    end if;
    begin
      if not isfinite((v_entry->>'sortAt')::timestamptz) then raise exception 'Ungültige Eintragszeit' using errcode = '22023'; end if;
    exception when invalid_datetime_format or datetime_field_overflow then
      raise exception 'Ungültige Eintragszeit' using errcode = '22023';
    end;
    v_parent_id := null;
    if v_kind = 'message' then
      select id into v_parent_id from public.marketplace_account_entries
        where workspace_id = p_workspace_id and connection_id = p_connection_id and kind = 'conversation' and external_id = v_entry->>'parentExternalId';
      if v_parent_id is null or (p_snapshot->'areas'->'conversations'->>'status' = 'complete' and not exists (
        select 1 from jsonb_array_elements(p_snapshot->'entries') e where e->>'kind' = 'conversation' and e->>'externalId' = v_entry->>'parentExternalId'
      )) then raise exception 'Nachricht ohne Kontogespräch' using errcode = '22023'; end if;
    end if;
    v_body := v_entry->'body';
    if v_kind = 'profile' and p_snapshot->'areas'->'feedback'->>'status' <> 'failed' then
      if jsonb_typeof(v_body->'feedbacks') is distinct from 'array' then raise exception 'Ungültige Bewertungen' using errcode = '22023'; end if;
      if exists (select 1 from jsonb_array_elements(v_body->'feedbacks') feedback where jsonb_typeof(feedback) <> 'object'
        or jsonb_typeof(feedback->'id') is distinct from 'string' or char_length(feedback->>'id') not between 1 and 256) then
        raise exception 'Ungültige Bewertungskennung' using errcode = '22023';
      end if;
    end if;
    if v_kind = 'profile' and p_snapshot->'areas'->'feedback'->>'status' = 'failed' then
      v_body := (v_body - 'feedbacks') || case when v_old_feedback is null then '{}'::jsonb else jsonb_build_object('feedbacks',v_old_feedback) end;
    elsif v_kind = 'profile' and p_snapshot->'areas'->'feedback'->>'status' = 'partial' then
      if jsonb_typeof(v_body->'feedbacks') is distinct from 'array' then raise exception 'Ungültige Teilbewertungen' using errcode = '22023'; end if;
      v_body := jsonb_set(v_body,'{feedbacks}',coalesce((
        select jsonb_agg(merged.value order by merged.position) from (
          select distinct on (source.value->>'id') source.value, source.position from (
            select value, ordinality as position from jsonb_array_elements(v_body->'feedbacks') with ordinality
            union all
            select value, ordinality + jsonb_array_length(v_body->'feedbacks') from jsonb_array_elements(coalesce(v_old_feedback,'[]')) with ordinality
          ) source order by source.value->>'id',source.position
        ) merged
      ),'[]'::jsonb));
    end if;
    if v_kind='publication' and not public.marketplace_relisting_import_allowed(p_workspace_id,p_connection_id,v_entry->>'externalId') then continue; end if;
    insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,parent_id,body,sort_at,observed_at)
      values(p_workspace_id,p_connection_id,v_kind,v_entry->>'externalId',v_parent_id,v_body,(v_entry->>'sortAt')::timestamptz,v_observed_at)
      on conflict (workspace_id,connection_id,kind,external_id) do update
        set parent_id = excluded.parent_id,body = excluded.body,sort_at = excluded.sort_at,observed_at = excluded.observed_at
        where public.marketplace_account_entries.observed_at <= excluded.observed_at;
    if found then
      v_counts := jsonb_set(v_counts,array[v_kind],to_jsonb((v_counts->>v_kind)::int + 1));
      if v_kind='publication' then perform public.marketplace_accept_relisting_import(p_workspace_id,p_connection_id,v_entry->>'externalId',v_observed_at); end if;
    end if;
  end loop;

  -- Nur nachweislich vollständige Listen dürfen fehlende alte Einträge entfernen.
  delete from public.marketplace_account_entries a where a.workspace_id = p_workspace_id and a.connection_id = p_connection_id
    and a.observed_at < v_observed_at and a.kind in ('publication','conversation')
    and (a.kind<>'publication' or public.marketplace_relisting_import_allowed(p_workspace_id,p_connection_id,a.external_id,true))
    and not exists (select 1 from public.marketplace_account_entries child where child.parent_id = a.id and child.observed_at >= v_observed_at)
    and p_snapshot->'areas'->(case a.kind when 'publication' then 'publications' else 'conversations' end)->>'status' = 'complete'
    and not exists (select 1 from jsonb_array_elements(p_snapshot->'entries') e where e->>'kind' = a.kind and e->>'externalId' = a.external_id);
  if exists (select 1 from jsonb_array_elements(coalesce(p_snapshot->'rejectedSaleIds','[]')) e where jsonb_typeof(e) <> 'string' or char_length(e #>> '{}') not between 1 and 256)
    or (jsonb_array_length(coalesce(p_snapshot->'rejectedSaleIds','[]')) > 0 and p_snapshot->'areas'->'sales'->>'status' = 'failed') then
    raise exception 'Ungültige Verkaufsbereinigung' using errcode = '22023';
  end if;
  delete from public.marketplace_account_entries a where a.workspace_id = p_workspace_id and a.connection_id = p_connection_id
    and a.kind = 'sale' and a.body->>'saleState' is null and a.observed_at < v_observed_at and a.external_id in (select jsonb_array_elements_text(coalesce(p_snapshot->'rejectedSaleIds','[]')))
    and not exists (select 1 from jsonb_array_elements(p_snapshot->'entries') e where e->>'kind' = 'sale' and e->>'externalId' = a.external_id);

  foreach v_area in array array['profile','publications','conversations','messages','sales','feedback'] loop
    v_status := p_snapshot->'areas'->v_area->>'status';
    insert into public.marketplace_account_sync_sources(workspace_id,connection_id,area,status,failure,observed_at,last_success_at,last_complete_at)
      values(p_workspace_id,p_connection_id,v_area,v_status,p_snapshot->'areas'->v_area->>'failure',v_observed_at,
        case when v_status <> 'failed' then v_observed_at end,case when v_status = 'complete' then v_observed_at end)
      on conflict (workspace_id,connection_id,area) do update set status = excluded.status,failure = excluded.failure,observed_at = excluded.observed_at,
        last_success_at = coalesce(excluded.last_success_at,public.marketplace_account_sync_sources.last_success_at),
        last_complete_at = coalesce(excluded.last_complete_at,public.marketplace_account_sync_sources.last_complete_at);
  end loop;
  -- Sperrstatus vor den nachgelagerten Automatisierungen übernehmen, damit ein gesperrtes Konto keine Events auslöst.
  perform public.marketplace_account_ban_apply(p_connection_id, p_snapshot->'accountBan', v_observed_at);
  if not exists (select 1 from jsonb_each(p_snapshot->'areas') a where a.value->>'status' = 'failed') then
    update public.marketplace_connections set last_synced_at = v_observed_at where id = p_connection_id and (last_synced_at is null or last_synced_at < v_observed_at);
  end if;
  if v_session.expires_at <= clock_timestamp() then raise exception 'Sitzung während des Imports abgelaufen' using errcode = '42501'; end if;
  perform public.marketplace_finalize_favorite_import(p_workspace_id,p_connection_id,v_observed_at,p_snapshot->'areas'->'publications'->>'status' <> 'failed');
  if p_snapshot ? 'favoriteEvents' and public.marketplace_cloud_favorite_settings_valid(p_workspace_id,p_connection_id) then
    perform public.marketplace_record_favorite_events(p_workspace_id,p_connection_id,v_connection.external_account_id,'cloud',p_snapshot->'favoriteEvents');
  end if;
  if p_snapshot ? 'inboxEvents' then
    if (p_snapshot->'inboxEvents'->>'observedAt')::timestamptz is distinct from v_observed_at then raise exception 'Ungültiger Eingangsstand' using errcode='22023'; end if;
    perform public.marketplace_record_message_event_batch(p_workspace_id,p_connection_id,v_connection.external_account_id,p_snapshot->'inboxEvents');
  end if;
  return v_counts;
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_browser_confirm_account (
  p_workspace_id        uuid,
  p_connection_id       uuid,
  p_session_id          uuid,
  p_user_id             uuid,
  p_external_account_id text,
  p_username            text
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare
  v_connection public.marketplace_connections;
  v_session public.marketplace_browser_sessions;
  v_observed_at timestamptz := clock_timestamp();
begin
  -- Gleiche Sperrreihenfolge wie Zeitplanänderungen und Dispatcher.
  perform pg_advisory_xact_lock(91731, 1);
  if p_external_account_id is null or p_external_account_id !~ '^[1-9][0-9]{0,31}$'
    or p_username is null or char_length(btrim(p_username)) not between 1 and 120
    or p_username ~ '[[:cntrl:]]'
  then
    raise exception 'Ungültige Vinted-Identität' using errcode = '22023';
  end if;

  select * into v_connection
    from public.marketplace_connections
    where workspace_id = p_workspace_id and id = p_connection_id and marketplace = 'vinted'
    for update;
  if not found or v_connection.execution_mode <> 'cloud' or v_connection.status in ('paused', 'blocked') then
    raise exception 'Kontoverbindung nicht verfügbar' using errcode = '42501';
  end if;

  select * into v_session
    from public.marketplace_browser_sessions
    where public_id = p_session_id and workspace_id = p_workspace_id
      and connection_id = p_connection_id and started_by = p_user_id
    for update;
  if not found or v_session.state <> 'active' or v_session.expires_at <= v_observed_at then
    raise exception 'Browsersitzung nicht verfügbar' using errcode = '42501';
  end if;

  if not public.marketplace_sync_authorization_valid(p_workspace_id,p_user_id)
    or not exists (
      select 1 from public.workspace_members
      where workspace_id = p_workspace_id and user_id = p_user_id and role in ('owner', 'admin')
    )
    or not exists (
      select 1 from public.workspaces where id = p_workspace_id and archived_at is null
    )
  then
    raise exception 'Kontozugriff verweigert' using errcode = '42501';
  end if;

  if v_connection.external_account_id is not null
    and v_connection.external_account_id <> p_external_account_id
  then
    raise exception 'Anderes Vinted-Konto angemeldet' using errcode = '23505';
  end if;

  update public.marketplace_connections
    set external_account_id = p_external_account_id,
      status = 'connected',
      capabilities = jsonb_set(capabilities, '{profile.read}', '"verified"'::jsonb, true),
      updated_at = v_observed_at
    where id = p_connection_id;

  -- Neue bestätigte Konten erhalten die Standardautomatik. Eine vorhandene
  -- Pause oder ein bewusst gewählter Abstand wird niemals überschrieben.
  insert into public.marketplace_sync_schedules
    (workspace_id, connection_id, enabled, activated_by, interval_minutes, next_due_at)
  values (p_workspace_id, p_connection_id, true, p_user_id, 15,
    v_observed_at + interval '15 minutes')
  on conflict (workspace_id, connection_id) do nothing;

  -- Die bestätigte Identität löst nur den alten Anmeldefehler. Eine Pause
  -- bleibt erhalten; veraltete Auftragsabschlüsse dürfen ihn nicht zurücksetzen.
  update public.marketplace_sync_schedules
    set paused_reason = null, retry_after = null, consecutive_failures = 0,
      authorization_version = authorization_version + 1, updated_at = v_observed_at
    where workspace_id = p_workspace_id and connection_id = p_connection_id
      and paused_reason = 'needs_login';

  insert into public.marketplace_account_entries
    (workspace_id, connection_id, kind, external_id, body, sort_at, observed_at)
  values (
    p_workspace_id, p_connection_id, 'profile', p_external_account_id,
    jsonb_build_object('username', btrim(p_username), 'displayName', btrim(p_username)),
    v_observed_at, v_observed_at
  )
  on conflict (workspace_id, connection_id, kind, external_id)
  do update set body = public.marketplace_account_entries.body || excluded.body;

  return jsonb_build_object('workspaceId', p_workspace_id,
    'connectionId', p_connection_id, 'externalAccountId', p_external_account_id,
    'username', btrim(p_username));
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_can_manage_cloud (
  p_workspace_id uuid
)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
  select public.marketplace_can_manage(p_workspace_id)
    and (public.is_platform_operator() or public.cloud_beta_is_paid(p_workspace_id));
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_cloud_ip_limit_reached (
  p_workspace_id uuid
)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SET search_path TO ''
  AS $function$
  select (select count(*) from public.marketplace_cloud_setups setup
    where setup.workspace_id=p_workspace_id and setup.state<>'cancelled')
    >= coalesce(least((select ip_limit from public.marketplace_cloud_ip_allowances where workspace_id=p_workspace_id),
      case when public.cloud_beta_is_paid(p_workspace_id) then 1 end),2147483647);
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_publication_versions (
  p_workspace_id  uuid,
  p_connection_id uuid,
  p_session_id    uuid
)
  RETURNS TABLE (
    external_id           text,
    body                  jsonb,
    flipbase_published_at timestamp with time zone
  )
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
declare v_session public.marketplace_browser_sessions; v_account_id text;
begin
  select c.external_account_id into v_account_id from public.marketplace_connections c
    where c.workspace_id=p_workspace_id and c.id=p_connection_id and c.marketplace='vinted'
      and c.execution_mode='cloud' and c.status='connected' and c.external_account_id is not null;
  if not found then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select s.* into v_session from public.marketplace_browser_sessions s
    where s.public_id=p_session_id and s.workspace_id=p_workspace_id and s.connection_id=p_connection_id
      and s.state='active' and s.expires_at>statement_timestamp()
      and (s.absolute_expires_at is null or s.absolute_expires_at>statement_timestamp());
  if not found then raise exception 'Sitzungszugriff verweigert' using errcode='42501'; end if;
  if not public.marketplace_sync_authorization_valid(p_workspace_id,v_session.started_by)
    or not exists(select 1 from public.workspace_members m where m.workspace_id=p_workspace_id and m.user_id=v_session.started_by and m.role in ('owner','admin'))
    or not exists(select 1 from public.workspaces w where w.id=p_workspace_id and w.archived_at is null)
  then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if v_session.worker_epoch is not null and not exists (
    select 1 from public.marketplace_worker_runtime r where r.worker_id=v_session.worker_id
      and r.worker_epoch=v_session.worker_epoch and r.expires_at>statement_timestamp()
  ) then raise exception 'Worker nicht mehr aktiv' using errcode='42501'; end if;
  if v_session.operation_id is not null and not exists (
    select 1 from public.marketplace_operations o
    left join public.marketplace_sync_schedules s on s.id=o.schedule_id and s.workspace_id=o.workspace_id and s.connection_id=o.connection_id
    where o.id=v_session.operation_id and o.browser_session_id=v_session.public_id and o.state='running'
      and o.workspace_id=p_workspace_id and o.connection_id=p_connection_id and o.requested_by=v_session.started_by
      and o.worker_epoch=v_session.worker_epoch and o.authorization_version=1 and o.lease_expires_at>statement_timestamp()
      and (o.authorization_kind='manual_read' or (o.authorization_kind='scheduled_read' and s.enabled
        and s.authorization_version=o.schedule_authorization_version and s.activated_by=o.requested_by))
  ) then raise exception 'Auftragsfreigabe widerrufen' using errcode='42501'; end if;
  -- Kontowechsel werden im regulären Import verhindert. Ein widersprechendes Profil wird nie ausgegeben.
  if exists(select 1 from public.marketplace_account_entries e where e.workspace_id=p_workspace_id and e.connection_id=p_connection_id
    and e.kind='profile' and e.external_id<>v_account_id)
  then raise exception 'Kontoidentität stimmt nicht überein' using errcode='42501'; end if;
  return query
  with publication_ids as (
    select e.external_id from public.marketplace_account_entries e
      where e.workspace_id=p_workspace_id and e.connection_id=p_connection_id and e.kind='publication'
    union
    select j.external_id from public.marketplace_listing_jobs j
      where j.workspace_id=p_workspace_id and j.connection_id=p_connection_id and j.external_account_id=v_account_id
        and j.state='confirmed' and j.action='publish' and j.provider_state='active' and j.external_id is not null and isfinite(j.verified_at)
  )
  select ids.external_id,coalesce(e.body,'{}'::jsonb),publication.confirmed_at
  from publication_ids ids
  left join public.marketplace_account_entries e on e.workspace_id=p_workspace_id and e.connection_id=p_connection_id
    and e.kind='publication' and e.external_id=ids.external_id
  cross join lateral (select public.marketplace_confirmed_publication_time(p_workspace_id,p_connection_id,ids.external_id) as confirmed_at) publication
  order by coalesce(e.sort_at,publication.confirmed_at) desc,ids.external_id
  limit 1000;
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_sync_authorization_valid (
  p_workspace_id uuid,
  p_user_id      uuid
)
  RETURNS boolean
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
begin
  if not public.workspace_access_is_valid(p_workspace_id) then return false; end if;
  perform 1 from public.platform_operators where user_id=p_user_id for share;
  if not found then
    perform 1 from public.cloud_beta_subscriptions where workspace_id=p_workspace_id
      and public.cloud_beta_is_paid(p_workspace_id) for share;
    if not found then return false; end if;
  end if;
  perform 1 from public.workspace_members where workspace_id=p_workspace_id and user_id=p_user_id and role in ('owner','admin') for share;
  if not found then return false; end if;
  perform 1 from public.workspaces where id=p_workspace_id and archived_at is null for share;
  return found;
end;
$function$;

CREATE TABLE public.cloud_beta_subscriptions (
  id                  bigint                   GENERATED ALWAYS AS IDENTITY NOT NULL,
  workspace_id        uuid                     NOT NULL,
  checkout_attempt    uuid                     DEFAULT gen_random_uuid() NOT NULL,
  attempt_started_at  timestamp with time zone DEFAULT now() NOT NULL,
  checkout_session_id text,
  customer_id         text,
  subscription_id     text,
  paid_until          timestamp with time zone,
  subscription_status text                     DEFAULT 'available'::text NOT NULL,
  cancels_at          timestamp with time zone,
  revision            bigint                   DEFAULT 0 NOT NULL,
  reconciled_at       timestamp with time zone
);

CREATE FUNCTION public.cloud_beta_checkout_attempt (
  p_workspace_id uuid,
  p_actor        uuid
)
  RETURNS public.cloud_beta_subscriptions
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
declare access jsonb; booking public.cloud_beta_subscriptions;
begin
  access:=public.cloud_beta_workspace(p_workspace_id,p_actor);
  if (access->>'owner')::boolean is not true or (access->>'eligible')::boolean is not true then
    raise insufficient_privilege; end if;
  insert into public.cloud_beta_subscriptions(workspace_id) values(p_workspace_id) on conflict(workspace_id) do nothing;
  select * into strict booking from public.cloud_beta_subscriptions where workspace_id=p_workspace_id for update;
  if booking.subscription_status not in ('available','canceled','incomplete_expired') then raise exception 'Abo bereits vorhanden'; end if;
  return booking;
end;
$function$;

REVOKE ALL ON FUNCTION public.cloud_beta_checkout_attempt(uuid, uuid) FROM PUBLIC;

GRANT ALL ON FUNCTION public.cloud_beta_checkout_attempt(uuid, uuid) TO service_role;

COMMENT ON TABLE public.cloud_beta_subscriptions IS 'Private Zuordnung eines Stripe-Abos zum gebuchten Flipbase-Arbeitsplatz.';

ALTER TABLE public.cloud_beta_subscriptions
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.cloud_beta_subscriptions
  ADD CONSTRAINT cloud_beta_subscriptions_checkout_session_id_key UNIQUE (checkout_session_id);

ALTER TABLE public.cloud_beta_subscriptions
  ADD CONSTRAINT cloud_beta_subscriptions_customer_id_key UNIQUE (customer_id);

ALTER TABLE public.cloud_beta_subscriptions
  ADD CONSTRAINT cloud_beta_subscriptions_pkey PRIMARY KEY (id);

ALTER TABLE public.cloud_beta_subscriptions
  ADD CONSTRAINT cloud_beta_subscriptions_subscription_id_key UNIQUE (subscription_id);

ALTER TABLE public.cloud_beta_subscriptions
  ADD CONSTRAINT cloud_beta_subscriptions_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE RESTRICT;

ALTER TABLE public.cloud_beta_subscriptions
  ADD CONSTRAINT cloud_beta_subscriptions_workspace_id_key UNIQUE (workspace_id);

GRANT INSERT, SELECT, UPDATE ON public.cloud_beta_subscriptions TO service_role;

CREATE POLICY "Server creates cloud subscriptions" ON public.cloud_beta_subscriptions
  FOR INSERT
  TO service_role
  WITH CHECK (true);

CREATE POLICY "Server reads cloud subscriptions" ON public.cloud_beta_subscriptions
  FOR SELECT
  TO service_role
  USING (true);

CREATE POLICY "Server updates cloud subscriptions" ON public.cloud_beta_subscriptions
  FOR UPDATE
  TO service_role
  USING (true)
  WITH CHECK (true);

CREATE TABLE public.cloud_beta_webhook_receipts (
  id          bigint                   GENERATED ALWAYS AS IDENTITY NOT NULL,
  event_id    text                     NOT NULL,
  received_at timestamp with time zone DEFAULT now() NOT NULL
);

COMMENT ON TABLE public.cloud_beta_webhook_receipts IS 'Stripe-Ereigniskennungen nach erfolgreichem Abo-Abgleich ohne Zahlungsinhalte.';

ALTER TABLE public.cloud_beta_webhook_receipts
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.cloud_beta_webhook_receipts
  ADD CONSTRAINT cloud_beta_webhook_receipts_event_id_key UNIQUE (event_id);

ALTER TABLE public.cloud_beta_webhook_receipts
  ADD CONSTRAINT cloud_beta_webhook_receipts_pkey PRIMARY KEY (id);

GRANT INSERT, SELECT ON public.cloud_beta_webhook_receipts TO service_role;

CREATE POLICY "Server reads processed billing events" ON public.cloud_beta_webhook_receipts
  FOR SELECT
  TO service_role
  USING (true);

CREATE POLICY "Server records processed billing events" ON public.cloud_beta_webhook_receipts
  FOR INSERT
  TO service_role
  WITH CHECK (true);

ALTER TABLE public.marketplace_cloud_setups
  ADD COLUMN cloud_subscription_id bigint;

ALTER TABLE public.marketplace_cloud_setups
  ADD CONSTRAINT marketplace_cloud_setups_cloud_subscription_id_fkey FOREIGN KEY (cloud_subscription_id) REFERENCES public.cloud_beta_subscriptions(id);

CREATE INDEX marketplace_cloud_setups_subscription ON public.marketplace_cloud_setups (cloud_subscription_id)
  WHERE cloud_subscription_id IS NOT NULL;

CREATE TRIGGER cloud_beta_bind_setup
  BEFORE INSERT ON public.marketplace_cloud_setups
  FOR EACH ROW
  EXECUTE FUNCTION public.cloud_beta_bind_setup();
-- Auch Installationen mit abweichenden Standardprivilegien erhalten dieselben privaten Rechte.
revoke all on public.cloud_beta_subscriptions from public, anon, authenticated, service_role;
grant select,insert,update on public.cloud_beta_subscriptions to service_role;
revoke all on sequence public.cloud_beta_subscriptions_id_seq from public, anon, authenticated;
grant usage,select on sequence public.cloud_beta_subscriptions_id_seq to service_role;
revoke all on function public.cloud_beta_bind_setup(),public.cloud_beta_is_paid(uuid),public.cloud_beta_release_expired(),public.cloud_beta_checkout_attempt(uuid,uuid),public.cloud_beta_workspace(uuid,uuid) from public,anon,authenticated;
revoke all on public.cloud_beta_webhook_receipts from public, anon, authenticated, service_role;
grant select,insert on public.cloud_beta_webhook_receipts to service_role;
revoke all on sequence public.cloud_beta_webhook_receipts_id_seq from public, anon, authenticated;
grant usage,select on sequence public.cloud_beta_webhook_receipts_id_seq to service_role;
