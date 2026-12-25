-- Verkaufsliste seitenweise aus der Datenbank lesen.
-- Neu: sale_list_figures, read_sales_page, read_sales_control_totals und
-- list_used_sale_platforms. Alle Funktionen lesen nur; Tabellen, Daten und Rechte
-- bleiben unverändert.

-- Verkaufsliste seitenweise lesen. Alle Funktionen lesen nur und laufen mit den Rechten des
-- angemeldeten Nutzers, die Zeilenrechte der Tabellen gelten unverändert.
-- Erlös, Kosten und Ergebnis folgen denselben Regeln wie src/app/core/utils/sale-metrics.ts,
-- src/app/core/utils/cost-basis.ts und src/app/core/models/sale-period.ts.

-- Kennzahlen je Verkauf. Offene Kosten bleiben null, stornierte Verkäufe zählen mit 0.
-- Mit Zeitraum gilt der Stand am letzten Tag: spätere Erstattungen zählen nicht, bis dahin
-- voll erstattete und stornierte Verkäufe entfallen.
create function public.sale_list_figures(
  p_workspace_id uuid, p_from date default null, p_to date default null
)
returns table (
  sale_id uuid, revenue numeric, cost_of_goods_sold numeric, selling_costs numeric,
  result numeric, margin_percent numeric
)
-- Ein allgemeiner Plan schätzt große Konten falsch ein.
language plpgsql stable security invoker set search_path = '' set plan_cache_mode = force_custom_plan as $$
#variable_conflict use_column
begin
  return query
  with listed_sales as materialized (
    select sale.*, (sale.returned_at at time zone 'UTC')::date as returned_on
    from public.sales as sale
    where sale.workspace_id = p_workspace_id
      and (p_from is null or sale.sale_date >= p_from)
      and (p_to is null or (sale.sale_date <= p_to and sale.voided_at is null))
  ),
  item_basis as materialized (
    select item.id, item.allocated_purchase_cost
    from public.inventory_items as item
    join public.purchases as purchase on purchase.id = item.purchase_id
    where item.workspace_id = p_workspace_id
      and item.allocated_purchase_cost is not null
      and purchase.purchase_price is not null
      and (purchase.entry_status = 'finalized' or purchase.finalized_at is not null)
  ),
  allocation_basis as materialized (
    select allocation.sale_line_id,
      sum(allocation.quantity) as quantity,
      bool_and(coalesce(purchase.purchase_price is not null
        and (purchase.entry_status = 'finalized' or purchase.finalized_at is not null), false)) as known
    from public.sale_line_lot_allocations as allocation
    left join public.stock_lots as lot on lot.id = allocation.stock_lot_id
    left join public.purchases as purchase on purchase.id = lot.purchase_id
    where allocation.workspace_id = p_workspace_id
    group by allocation.sale_line_id
  ),
  line_totals as materialized (
    select line.sale_id,
      sum(line.line_total) as revenue,
      sum(line.cost_of_goods_sold) as cost,
      bool_and(line.cost_of_goods_sold is not null and case
        when line.inventory_item_id is not null then item.id is not null
        else coalesce(allocation.known and allocation.quantity = line.quantity, false)
      end) as cost_known
    from public.sale_lines as line
    left join item_basis as item on item.id = line.inventory_item_id
    left join allocation_basis as allocation on allocation.sale_line_id = line.id
    where line.workspace_id = p_workspace_id
    group by line.sale_id
  ),
  extra_costs as materialized (
    select entry.sale_id, sum(entry.amount) as amount
    from public.sale_cost_entries as entry
    where entry.workspace_id = p_workspace_id
    group by entry.sale_id
  ),
  credits as materialized (
    select entry.sale_id,
      coalesce(sum(entry.refund_amount) filter (where p_to is null or entry.return_date <= p_to), 0) as refunded,
      coalesce(sum(entry.refund_amount) filter (where entry.return_date > p_to), 0) as later,
      coalesce(bool_or(entry.is_full_refund and entry.return_date <= p_to), false) as fully_refunded
    from public.returns as entry
    where p_to is not null and entry.workspace_id = p_workspace_id
    group by entry.sale_id
  ),
  amounts as (
    select sale.id, sale.voided_at, sale.returned_on,
      coalesce(sale.refund_amount, 0) as stored_refund,
      credit.sale_id is not null as has_credits, credit.refunded, credit.later, credit.fully_refunded,
      -- Altverkäufe ohne Positionen speichern den Käuferversand bereits im Gesamtpreis.
      case when line.sale_id is null then coalesce(sale.sale_price_total, sale.sale_price)
        else line.revenue + sale.shipping_revenue end as gross_revenue,
      case
        when line.sale_id is not null and line.revenue > 0 then line.revenue + sale.shipping_revenue
        when line.sale_id is null and sale.inventory_item_id is not null and sale.sale_price > 0
          then sale.sale_price + sale.shipping_revenue
        else coalesce(sale.sale_price_total, sale.sale_price)
      end as refundable_revenue,
      case
        when line.sale_id is null then item.allocated_purchase_cost + coalesce((
          select sum(cost.amount) from public.item_costs as cost
          where cost.inventory_item_id = item.id), 0)
        when line.cost_known then line.cost
      end as cost,
      sale.platform_fee + sale.shipping_cost
        + coalesce(extra.amount, sale.packaging_cost + sale.other_costs) as direct_costs
    from listed_sales as sale
    left join line_totals as line on line.sale_id = sale.id
    left join item_basis as item on item.id = sale.inventory_item_id and line.sale_id is null
    left join extra_costs as extra on extra.sale_id = sale.id
    left join credits as credit on credit.sale_id = sale.id
  ),
  rounded as (
    select amount.id, amount.voided_at is not null as voided,
      round(amount.gross_revenue - case
        when p_to is null then amount.stored_refund
        -- Ältere Teilgutschriften können nur im gespeicherten Gesamtbetrag enthalten sein.
        when amount.has_credits then greatest(amount.refunded, amount.stored_refund - amount.later)
        when amount.returned_on > p_to then 0
        else amount.stored_refund
      end, 2) as revenue,
      round(amount.cost, 2) as cost,
      round(amount.direct_costs, 2) as direct_costs
    from amounts as amount
    where p_to is null or case
      when amount.has_credits then not amount.fully_refunded
      when amount.returned_on is null or amount.returned_on > p_to then true
      else amount.stored_refund > 0 and amount.stored_refund < amount.refundable_revenue
    end
  )
  select figure.id,
    case when figure.voided then 0 else figure.revenue end,
    case when figure.voided then 0 else figure.cost end,
    case when figure.voided then 0 else figure.direct_costs end,
    case when figure.voided then 0 else figure.revenue - figure.cost - figure.direct_costs end,
    -- Halbe Hundertstel wie Math.round in der App nach oben runden, auch bei Verlusten.
    case when not figure.voided and figure.revenue <> 0 then
      floor((figure.revenue - figure.cost - figure.direct_costs) / figure.revenue * 10000 + 0.5) / 100
    end
  from rounded as figure;
end;
$$;
revoke all on function public.sale_list_figures(uuid, date, date) from public, anon;
grant execute on function public.sale_list_figures(uuid, date, date) to authenticated, service_role;
comment on function public.sale_list_figures(uuid, date, date) is
  'Erlös, Wareneinsatz, Verkaufskosten, Ergebnis und Marge je Verkauf eines Kontos, wahlweise zum Stand am Ende eines Zeitraums.';

-- Eine Seite der Verkaufsliste mit Trefferzahl und Summen über alle Treffer.
-- p_sale_id springt auf die Seite dieses Verkaufs, falls er zu den Treffern gehört.
create function public.read_sales_page(
  p_workspace_id uuid,
  p_search text default null,
  p_platform text default null,
  p_platform_group text[] default null,
  p_returned_only boolean default false,
  p_from date default null,
  p_to date default null,
  p_sort text default 'sale_date',
  p_ascending boolean default false,
  p_page integer default 1,
  p_page_size integer default 50,
  p_sale_id uuid default null
)
returns jsonb
language plpgsql stable security invoker set search_path = '' set plan_cache_mode = force_custom_plan as $$
declare
  search text := nullif(lower(btrim(p_search)), '');
  page_size integer := least(greatest(coalesce(p_page_size, 50), 1), 100);
  page_result jsonb;
begin
  if p_sort is null
    or p_sort not in ('sale_date', 'revenue', 'profit', 'margin', 'title', 'holding_days') then
    raise exception 'Unbekannte Sortierung der Verkaufsliste.' using errcode = '22023';
  end if;

  with figures as materialized (
    select * from public.sale_list_figures(p_workspace_id, p_from, p_to)
  ),
  titles as materialized (
    -- Positionen eines Verkaufs entstehen gleichzeitig, ctid erhält ihre Eingabereihenfolge.
    select line.sale_id,
      string_agg(line.title_snapshot, ', ' order by line.created_at, line.ctid) as title
    from public.sale_lines as line where line.workspace_id = p_workspace_id
    group by line.sale_id
  ),
  returned_sales as materialized (
    select distinct entry.sale_id from public.returns as entry
    where entry.workspace_id = p_workspace_id
  ),
  matches as materialized (
    select sale.id, sale.sale_date, sale.created_at, sale.record_number, sale.platform,
      sale.inventory_item_id, sale.voided_at, sale.returned_at, sale.refund_amount,
      figure.revenue, figure.cost_of_goods_sold, figure.selling_costs, figure.result, figure.margin_percent,
      (sale.returned_at is not null or credit.sale_id is not null) as has_return,
      shown.title collate pg_catalog."de-x-icu" as title,
      greatest(0, case
        when purchase.purchase_date is not null then sale.sale_date - purchase.purchase_date
        when item.id is not null then floor(extract(epoch from
          sale.sale_date::timestamp at time zone 'UTC' - item.created_at) / 86400)::integer
      end) as holding_days,
      item.id is not null as has_item
    from figures as figure
    join public.sales as sale on sale.id = figure.sale_id
    left join titles on titles.sale_id = sale.id
    left join returned_sales as credit on credit.sale_id = sale.id
    left join public.inventory_items as item on item.id = sale.inventory_item_id
    left join public.purchases as purchase on purchase.id = item.purchase_id
    cross join lateral (
      select coalesce(nullif(titles.title, ''), nullif(item.title, ''), 'Artikel') as title
    ) as shown
    where sale.workspace_id = p_workspace_id
      and (p_platform is null or sale.platform = p_platform)
      and (p_platform_group is null or lower(sale.platform) = any(p_platform_group))
      and (not coalesce(p_returned_only, false) or sale.returned_at is not null or credit.sale_id is not null)
      and (search is null
        or strpos(lower(shown.title), search) > 0
        or strpos(lower(sale.platform), search) > 0
        or strpos(lower(sale.record_number), search) > 0
        or strpos(lower(sale.external_order_id), search) > 0)
  ),
  keyed as (
    select matches.*,
      case p_sort
        when 'sale_date' then sale_date - date '2000-01-01'
        when 'revenue' then revenue
        when 'profit' then coalesce(result, 0)
        when 'margin' then coalesce(margin_percent, 0)
        when 'holding_days' then case when has_item then holding_days else 0 end
        else 0
      end as sort_number,
      case when p_sort = 'title' then title end as sort_title
    from matches
  ),
  ranked as materialized (
    -- Bei gleichem Wert bleibt der neueste Verkauf vorn; id macht die Reihenfolge eindeutig.
    select keyed.*, row_number() over (order by
      case when p_ascending then sort_number else -sort_number end,
      case when p_ascending then sort_title end,
      case when not p_ascending then sort_title end desc,
      sale_date desc, created_at desc, id desc) as position
    from keyed
  ),
  totals as (
    select count(*)::integer as sale_count,
      coalesce(sum(revenue), 0) as revenue,
      -- Ein einziger Verkauf mit offenen Kosten lässt den Gesamtgewinn offen.
      case when count(*) = count(result) then coalesce(sum(result), 0) end as result,
      (count(*) filter (where has_return))::integer as return_count
    from ranked
  ),
  shown_page as (
    -- Sind Verkäufe entfallen, zeigt eine zu hohe Seitenzahl die letzte vorhandene Seite.
    select greatest(1, least(
      coalesce((select ((position - 1) / page_size + 1)::integer from ranked where id = p_sale_id), p_page, 1),
      (sale_count + page_size - 1) / page_size)) as number
    from totals
  ),
  page_rows as materialized (
    select ranked.* from ranked, shown_page
    where position > (shown_page.number - 1) * page_size and position <= shown_page.number * page_size
  ),
  page_lines as materialized (
    select line.id, line.sale_id, line.title_snapshot as title, line.quantity,
      line.position_kind = 'free' as free, line.inventory_item_id, line.catalog_product_id,
      row_number() over (partition by line.sale_id order by line.created_at, line.ctid) as position
    from public.sale_lines as line where line.sale_id in (select id from page_rows)
    union all
    -- Altverkäufe ohne Positionen zeigen den Artikel aus dem Verkaufskopf.
    select page_row.id, page_row.id, page_row.title, 1, false, page_row.inventory_item_id, null, 1
    from page_rows as page_row
    where page_row.inventory_item_id is not null
      and not exists (select 1 from public.sale_lines as line where line.sale_id = page_row.id)
  ),
  -- Bilder wie in src/app/core/utils/sale-image.ts: eigenes Foto, sonst das Bild des
  -- verkauften Produkts, sonst das des eingekauften Produkts.
  shown_items as materialized (
    select item.id, origin.catalog_product_id as purchased_product_id
    from public.inventory_items as item
    left join public.purchase_lines as origin on origin.id = item.purchase_line_id
    where item.id in (
      select inventory_item_id from page_lines union select inventory_item_id from page_rows)
  ),
  item_images as materialized (
    select distinct on (media.inventory_item_id) media.inventory_item_id, media.storage_path
    from public.item_media as media
    where media.inventory_item_id in (select id from shown_items)
      and (media.mime_type is null or media.mime_type = '' or media.mime_type like 'image/%')
    order by media.inventory_item_id, media.is_primary desc, media.created_at, media.id
  ),
  product_images as materialized (
    select distinct on (media.catalog_product_id) media.catalog_product_id, media.storage_path
    from public.catalog_product_media as media
    where media.catalog_product_id in (
      select catalog_product_id from page_lines union select purchased_product_id from shown_items)
    order by media.catalog_product_id, media.is_primary desc, media.sort_order, media.created_at, media.id
  ),
  shown_item_images as materialized (
    select item.id, own.storage_path as own_path, purchased.storage_path as purchased_path
    from shown_items as item
    left join item_images as own on own.inventory_item_id = item.id
    left join product_images as purchased on purchased.catalog_product_id = item.purchased_product_id
  ),
  line_details as materialized (
    select line.sale_id,
      sum(line.quantity) as quantity,
      bool_and(line.free) as only_free,
      jsonb_agg(jsonb_build_object('id', line.id, 'title', line.title, 'imagePath', image.path)
        order by line.position) as lines,
      (array_agg(image.path order by line.position) filter (where image.path is not null))[1] as image_path
    from page_lines as line
    left join shown_item_images as item on item.id = line.inventory_item_id
    left join product_images as sold on sold.catalog_product_id = line.catalog_product_id
    cross join lateral (
      select coalesce(item.own_path, sold.storage_path, item.purchased_path) as path
    ) as image
    group by line.sale_id
  )
  select jsonb_build_object(
    'page', (select number from shown_page),
    'pageSize', page_size,
    'total', totals.sale_count,
    'revenue', totals.revenue,
    'result', totals.result,
    'returnCount', totals.return_count,
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', page_row.id,
        'recordNumber', page_row.record_number,
        'saleDate', page_row.sale_date,
        'platform', page_row.platform,
        'title', page_row.title,
        'quantity', coalesce(detail.quantity, 0),
        'lines', coalesce(detail.lines, '[]'::jsonb),
        'imagePath', coalesce(detail.image_path, header.own_path, header.purchased_path),
        'revenue', page_row.revenue,
        'costOfGoodsSold', page_row.cost_of_goods_sold,
        'sellingCosts', page_row.selling_costs,
        'result', page_row.result,
        'marginPercent', page_row.margin_percent,
        'holdingDays', case when page_row.has_item then page_row.holding_days end,
        'voided', page_row.voided_at is not null,
        'returned', page_row.returned_at is not null,
        'hasReturn', page_row.has_return,
        'correctable', page_row.voided_at is null and coalesce(page_row.refund_amount, 0) = 0
          and coalesce(detail.only_free, false),
        'hasCorrectionDocument', exists (
          select 1 from public.sale_corrections as correction
          where correction.original_sale_id = page_row.id and correction.document is not null),
        'hasInvoice', exists (
          select 1 from public.invoices as invoice where invoice.sale_id = page_row.id),
        'creditNotes', coalesce((
          select jsonb_agg(jsonb_build_object('id', entry.id, 'number', entry.credit_note_number)
            order by entry.return_date desc, entry.created_at desc, entry.id)
          from public.returns as entry where entry.sale_id = page_row.id), '[]'::jsonb)
      ) order by page_row.position)
      from page_rows as page_row
      left join line_details as detail on detail.sale_id = page_row.id
      left join shown_item_images as header on header.id = page_row.inventory_item_id
    ), '[]'::jsonb)
  )
  into page_result
  from totals;
  return page_result;
end;
$$;
revoke all on function public.read_sales_page(uuid, text, text, text[], boolean, date, date, text, boolean, integer, integer, uuid) from public, anon;
grant execute on function public.read_sales_page(uuid, text, text, text[], boolean, date, date, text, boolean, integer, integer, uuid) to authenticated, service_role;
comment on function public.read_sales_page(uuid, text, text, text[], boolean, date, date, text, boolean, integer, integer, uuid) is
  'Gefilterte und sortierte Seite der Verkaufsliste mit Trefferzahl und Summen über alle Treffer.';

-- Kontrollwerte eines Kontos. Beim blockweisen Laden aller Verkäufe vergleicht die App sie
-- mit den gelesenen Zeilen, damit eine Buchung, Korrektur oder Erstattung zwischen zwei
-- Blöcken auffällt.
create function public.read_sales_control_totals(p_workspace_id uuid)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'count', count(*),
    'voidedCount', count(sale.voided_at),
    'refundAmount', coalesce(sum(sale.refund_amount), 0),
    'newestCreatedAt', max(sale.created_at)
  )
  from public.sales as sale where sale.workspace_id = p_workspace_id;
$$;
revoke all on function public.read_sales_control_totals(uuid) from public, anon;
grant execute on function public.read_sales_control_totals(uuid) to authenticated, service_role;
comment on function public.read_sales_control_totals(uuid) is
  'Anzahl, Stornos, Erstattungssumme und jüngster Zeitpunkt aller Verkäufe zur Vollständigkeitsprüfung.';

-- Auch Kennungen früherer Verkäufe bleiben in Auswahlfeldern verfügbar. Springt im Index von
-- Plattform zu Plattform, statt alle Verkäufe zu lesen.
create or replace function public.list_used_sale_platforms(p_workspace_id uuid)
returns text[]
language sql stable security invoker set search_path = '' as $$
  with recursive used as (
    (select sale.platform from public.sales as sale
      where sale.workspace_id = p_workspace_id order by sale.platform limit 1)
    union all
    select (select sale.platform from public.sales as sale
      where sale.workspace_id = p_workspace_id and sale.platform > used.platform
      order by sale.platform limit 1)
    from used where used.platform is not null
  )
  select coalesce(array_agg(platform order by platform collate "C"), '{}'::text[]) from used where platform is not null;
$$;
revoke all on function public.list_used_sale_platforms(uuid) from public, anon;
grant execute on function public.list_used_sale_platforms(uuid) to authenticated, service_role;
comment on function public.list_used_sale_platforms(uuid) is
  'Plattformkennungen aller Verkäufe eines Kontos, auch stornierter.';
