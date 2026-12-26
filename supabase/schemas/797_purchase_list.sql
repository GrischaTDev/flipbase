-- Einkaufsliste seitenweise lesen. Die Funktion liest nur und läuft mit den Rechten des
-- angemeldeten Nutzers, die Zeilenrechte der Tabellen gelten unverändert.
-- Gesamtkosten und Stückzahl folgen src/app/core/models/purchase-record.ts.

-- Eine Seite der Einkaufsliste mit Trefferzahl und Summen über alle Treffer.
-- p_purchase_id springt auf die Seite dieses Einkaufs, falls er zu den Treffern gehört.
create function public.read_purchases_page(
  p_workspace_id uuid,
  p_search text default null,
  p_status text default 'all',
  p_supplier_id uuid default null,
  p_sort text default 'purchase_date',
  p_ascending boolean default false,
  p_page integer default 1,
  p_page_size integer default 50,
  p_purchase_id uuid default null
)
returns jsonb
-- Ein allgemeiner Plan schätzt große Konten falsch ein.
language plpgsql stable security invoker set search_path = '' set plan_cache_mode = force_custom_plan as $$
declare
  search text := nullif(lower(btrim(p_search)), '');
  page_size integer := least(greatest(coalesce(p_page_size, 50), 1), 100);
  page_result jsonb;
begin
  if p_sort is null or p_sort not in ('purchase_date', 'title', 'total_cost') then
    raise exception 'Unbekannte Sortierung der Einkaufsliste.' using errcode = '22023';
  end if;
  if p_status is null
    or p_status not in ('all', 'draft', 'ordered', 'partially_received', 'received', 'archived') then
    raise exception 'Unbekannter Status der Einkaufsliste.' using errcode = '22023';
  end if;

  with purchases as materialized (
    select purchase.id, purchase.record_number, purchase.supplier_reference, purchase.type,
      purchase.purchase_date, purchase.created_at, purchase.receipt_mode, purchase.seller_name,
      purchase.supplier_id, supplier.name as supplier_name, purchase.entry_status,
      purchase.receiving_status, purchase.shipment_status, purchase.content_status,
      purchase.purchase_price, purchase.discount_amount,
      coalesce(btrim(purchase.notes), '') as title,
      coalesce(purchase.receiving_status = 'archived', false) as archived
    from public.purchases as purchase
    left join public.suppliers as supplier on supplier.id = purchase.supplier_id
    where purchase.workspace_id = p_workspace_id
  ),
  extra_costs as materialized (
    select cost.purchase_id, sum(cost.amount) as amount
    from public.purchase_costs as cost where cost.workspace_id = p_workspace_id
    group by cost.purchase_id
  ),
  -- Pakete zählen nicht selbst, sondern über ihren erfassten Inhalt.
  line_units as materialized (
    select line.purchase_id, sum(line.ordered_quantity) filter (where not line.is_package) as units
    from public.purchase_lines as line where line.workspace_id = p_workspace_id
    group by line.purchase_id
  ),
  -- Artikel ohne passende Einkaufsposition, darunter Paketinhalte und ältere Aufnahmen.
  item_units as materialized (
    select item.purchase_id, count(*) as units
    from public.inventory_items as item
    left join public.purchase_lines as line
      on line.id = item.purchase_line_id and line.purchase_id = item.purchase_id
    where item.workspace_id = p_workspace_id and item.purchase_id is not null and line.id is null
    group by item.purchase_id
  ),
  matches as materialized (
    select purchase.*, purchase.title collate pg_catalog."de-x-icu" as sort_title,
      round(purchase.purchase_price - coalesce(purchase.discount_amount, 0) + coalesce(cost.amount, 0), 2) as total_cost,
      (coalesce(line.units, 0) + coalesce(item.units, 0))::integer as total_units
    from purchases as purchase
    left join extra_costs as cost on cost.purchase_id = purchase.id
    left join line_units as line on line.purchase_id = purchase.id
    left join item_units as item on item.purchase_id = purchase.id
    where purchase.archived = (p_status = 'archived')
      and case p_status
        when 'draft' then coalesce(purchase.entry_status,
          case when coalesce(purchase.receiving_status, 'draft') = 'draft' then 'draft' end, '') = 'draft'
        when 'received' then coalesce(purchase.receiving_status = 'received', false)
          or (coalesce(purchase.shipment_status = 'arrived', false)
            and purchase.receiving_status is distinct from 'partially_received')
        when 'ordered' then coalesce(purchase.receiving_status = 'ordered', false)
        when 'partially_received' then coalesce(purchase.receiving_status = 'partially_received', false)
        else true
      end
      and (p_supplier_id is null or purchase.supplier_id = p_supplier_id)
      and (search is null or strpos(lower(concat_ws(' ',
        '#' || ltrim(purchase.record_number, '#'), purchase.title,
        purchase.seller_name, purchase.supplier_name,
        case when coalesce(purchase.seller_name, purchase.supplier_name) is null then
          case when purchase.receipt_mode = 'self' then 'Nicht bekannt' else 'Nicht angegeben' end end,
        purchase.supplier_reference)), search) > 0)
  ),
  ranked as materialized (
    -- Offene Kosten stehen immer am Ende, sonst bleibt der neueste Einkauf vorn; id macht die
    -- Reihenfolge eindeutig.
    select matches.*, row_number() over (order by
      case when p_sort = 'total_cost' then case when p_ascending then total_cost else -total_cost end end nulls last,
      case when p_sort = 'title' and p_ascending then sort_title end,
      case when p_sort = 'title' and not p_ascending then sort_title end desc,
      case when p_sort = 'purchase_date' and p_ascending then purchase_date end,
      purchase_date desc, created_at desc, id desc) as position
    from matches
  ),
  totals as (
    select count(*)::integer as purchase_count,
      -- Ein einziger Einkauf mit offenem Preis lässt die Gesamtkosten offen.
      case when count(*) = count(total_cost) then coalesce(sum(total_cost), 0) end as total_cost,
      coalesce(sum(total_units), 0) as total_units,
      (count(*) filter (where entry_status = 'draft'))::integer as draft_count
    from ranked
  ),
  shown_page as (
    -- Sind Einkäufe entfallen, zeigt eine zu hohe Seitenzahl die letzte vorhandene Seite.
    select greatest(1, least(
      coalesce((select ((position - 1) / page_size + 1)::integer from ranked where id = p_purchase_id), p_page, 1),
      (purchase_count + page_size - 1) / page_size)) as number
    from totals
  ),
  page_rows as materialized (
    select ranked.* from ranked, shown_page
    where position > (shown_page.number - 1) * page_size and position <= shown_page.number * page_size
  ),
  page_products as materialized (
    select product.id, product.variant_group_id
    from public.catalog_products as product
    where product.id in (
      select line.catalog_product_id from public.purchase_lines as line
      where line.purchase_id in (select id from page_rows))
  ),
  -- Varianten ohne eigenes Bild zeigen das ihres Hauptartikels.
  product_images as materialized (
    select distinct on (media.catalog_product_id) media.catalog_product_id, media.storage_path
    from public.catalog_product_media as media
    where media.catalog_product_id in (
      select id from page_products union select variant_group_id from page_products)
    order by media.catalog_product_id, media.is_primary desc, media.sort_order, media.created_at, media.id
  ),
  page_lines as materialized (
    -- Positionen eines Einkaufs entstehen gleichzeitig, ctid erhält ihre Eingabereihenfolge.
    select line.purchase_id, jsonb_agg(jsonb_build_object(
      'id', line.id,
      'title_snapshot', line.title_snapshot,
      'ean_snapshot', line.ean_snapshot,
      'ordered_quantity', line.ordered_quantity,
      'received_quantity', line.received_quantity,
      'image_path', coalesce(own.storage_path, main.storage_path)
    ) order by line.created_at, line.ctid) as lines
    from public.purchase_lines as line
    left join page_products as product on product.id = line.catalog_product_id
    left join product_images as own on own.catalog_product_id = product.id
    left join product_images as main on main.catalog_product_id = product.variant_group_id
    where line.purchase_id in (select id from page_rows)
    group by line.purchase_id
  )
  select jsonb_build_object(
    'page', (select number from shown_page),
    'pageSize', page_size,
    'total', totals.purchase_count,
    'totalCost', totals.total_cost,
    'totalUnits', totals.total_units,
    'draftCount', totals.draft_count,
    'purchaseCount', (select count(*) from purchases),
    'archivedCount', (select count(*) from purchases where archived),
    'suppliers', coalesce((
      select jsonb_agg(jsonb_build_object('id', used.supplier_id, 'name', used.supplier_name))
      from (select distinct supplier_id, supplier_name from purchases where supplier_id is not null) as used
    ), '[]'::jsonb),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', page_row.id,
        'record_number', page_row.record_number,
        'supplier_reference', page_row.supplier_reference,
        'notes', page_row.title,
        'type', page_row.type,
        'purchase_date', page_row.purchase_date,
        'receipt_mode', page_row.receipt_mode,
        'seller_name', page_row.seller_name,
        'supplier', case when page_row.supplier_name is not null
          then jsonb_build_object('name', page_row.supplier_name) end,
        'entry_status', page_row.entry_status,
        'receiving_status', page_row.receiving_status,
        'shipment_status', page_row.shipment_status,
        'content_status', page_row.content_status,
        'total_purchase_cost', page_row.total_cost,
        'total_units', page_row.total_units,
        'purchase_lines', coalesce(line.lines, '[]'::jsonb)
      ) order by page_row.position)
      from page_rows as page_row
      left join page_lines as line on line.purchase_id = page_row.id
    ), '[]'::jsonb)
  )
  into page_result
  from totals;
  return page_result;
end;
$$;
revoke all on function public.read_purchases_page(uuid, text, text, uuid, text, boolean, integer, integer, uuid) from public, anon;
grant execute on function public.read_purchases_page(uuid, text, text, uuid, text, boolean, integer, integer, uuid) to authenticated, service_role;
comment on function public.read_purchases_page(uuid, text, text, uuid, text, boolean, integer, integer, uuid) is
  'Gefilterte und sortierte Seite der Einkaufsliste mit Trefferzahl, Summen und verwendeten Verkäufern.';
