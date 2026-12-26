-- Artikelübersicht seitenweise lesen. Alle Funktionen lesen nur und laufen mit den Rechten des
-- angemeldeten Nutzers, die Zeilenrechte der Tabellen gelten unverändert.
-- Bestand und Reservierung folgen src/app/core/utils/stock-quantity.ts und
-- src/app/core/models/inventory-sellability.ts.

-- Kennzahlen je Stammartikel und je Einzelstück ohne Stammartikel. Nicht belegbare Mengen und
-- Werte bleiben null und gelten als „Zu prüfen“.
create function public.article_list_figures(p_workspace_id uuid)
returns table (
  article_id uuid, is_item boolean, on_hand integer, available integer, reserved integer,
  sellable_quantity integer, inventory_value numeric, deletable boolean
)
-- Ein allgemeiner Plan schätzt große Konten falsch ein.
language plpgsql stable security invoker set search_path = '' set plan_cache_mode = force_custom_plan as $$
#variable_conflict use_column
begin
  return query
  with products as materialized (
    select product.id, product.is_public_store, product.archived_at
    from public.catalog_products as product where product.workspace_id = p_workspace_id
  ),
  product_lines as materialized (
    select line.id, line.catalog_product_id
    from public.purchase_lines as line
    join products on products.id = line.catalog_product_id
    where line.workspace_id = p_workspace_id
  ),
  item_extra_costs as materialized (
    select cost.inventory_item_id, sum(cost.amount) as amount
    from public.item_costs as cost
    where cost.inventory_item_id in (
      select item.id from public.inventory_items as item where item.workspace_id = p_workspace_id)
    group by cost.inventory_item_id
  ),
  item_states as materialized (
    select item.id, line.catalog_product_id, item.status,
      -- Nur ein eindeutiger, zum Status passender Verkaufszustand belegt die Menge.
      coalesce(state.sale_state in ('sold', 'no_active_sale')
        and (state.sale_state = 'sold') = (item.status = 'sold'), false) as known,
      state.sale_state = 'no_active_sale' and item.status in ('ready', 'listed')
        and item.archived_at is null and item.stock_removed_at is null as sellable,
      round(item.allocated_purchase_cost + coalesce(extra.amount, 0), 2) as total_cost,
      item.stock_removed_at is null and item.purchase_id is null and item.purchase_line_id is null
        and item.source_package_line_id is null and extra.inventory_item_id is null
        and not coalesce(item.is_public_store, false) and item.status not in ('reserved', 'sold') as deletable
    from public.inventory_items as item
    left join public.inventory_item_sale_states as state
      on state.workspace_id = p_workspace_id and state.inventory_item_id = item.id
    left join product_lines as line on line.id = item.purchase_line_id
    left join item_extra_costs as extra on extra.inventory_item_id = item.id
    where item.workspace_id = p_workspace_id
  ),
  item_figures as materialized (
    select item.id, item.catalog_product_id, item.deletable, quantity.on_hand,
      case when item.known then item.sellable::integer end as available,
      case when item.known then (item.status = 'reserved')::integer end as reserved,
      case quantity.on_hand when 0 then 0 when 1 then item.total_cost end as inventory_value
    from item_states as item
    cross join lateral (
      select case when item.known then (item.status not in ('sold', 'archived'))::integer end as on_hand
    ) as quantity
  ),
  linked_items as materialized (
    select item.catalog_product_id,
      case when bool_and(item.on_hand is not null) then sum(item.on_hand) end as on_hand,
      sum(item.available) as available,
      sum(item.reserved) as reserved,
      case when bool_and(item.inventory_value is not null) then sum(item.inventory_value) end as inventory_value
    from item_figures as item where item.catalog_product_id is not null
    group by item.catalog_product_id
  ),
  lot_balances as materialized (
    select movement.stock_lot_id,
      sum(case
        when movement.reason = 'reservation' and movement.direction = 'out' then movement.quantity
        when movement.reason = 'reservation_release' and movement.direction = 'in' then -movement.quantity
        else 0 end) as reserved,
      sum(case
        when movement.reason = 'sale' and movement.direction = 'out' then movement.quantity
        when movement.reason = 'return' and movement.direction = 'in' then -movement.quantity
        else 0 end) as sold
    from public.stock_movements as movement where movement.workspace_id = p_workspace_id
    group by movement.stock_lot_id
  ),
  -- Eine Freigabe hebt nur die Reservierung desselben Verkaufsentwurfs auf.
  lot_reservations as materialized (
    select owner.stock_lot_id, sum(greatest(owner.quantity, 0)) as quantity
    from (
      select movement.stock_lot_id, sum(case movement.reason
        when 'reservation' then movement.quantity else -movement.quantity end) as quantity
      from public.stock_movements as movement
      where movement.workspace_id = p_workspace_id
        and movement.reason in ('reservation', 'reservation_release')
      group by movement.stock_lot_id, movement.ebay_sale_draft_id
    ) as owner
    group by owner.stock_lot_id
  ),
  stock as materialized (
    select lot.catalog_product_id,
      sum(lot.remaining_quantity) as on_hand,
      sum(held.quantity) as held,
      sum(case when purchase.entry_status = 'finalized' and lot.unit_cost >= 0
        then lot.remaining_quantity - held.quantity else 0 end) as available,
      sum(greatest(coalesce(balance.reserved, 0), 0)) as reserved_balance,
      coalesce(bool_or(balance.reserved < 0 or balance.sold < 0), false) as contradictory,
      case when bool_and(lot.remaining_quantity = 0 or cost.amount is not null)
        then coalesce(sum(cost.amount), 0) end as inventory_value
    from public.stock_lots as lot
    left join public.purchases as purchase on purchase.id = lot.purchase_id
    left join lot_balances as balance on balance.stock_lot_id = lot.id
    left join lot_reservations as reservation on reservation.stock_lot_id = lot.id
    cross join lateral (
      select least(lot.remaining_quantity, coalesce(reservation.quantity, 0)) as quantity
    ) as held
    cross join lateral (
      select case
        when lot.remaining_quantity = 0 or lot.unit_cost is null then null
        when cardinality(lot.remaining_unit_costs) = lot.remaining_quantity
          then (select coalesce(sum(unit), 0) from unnest(lot.remaining_unit_costs) as unit)
        when lot.remaining_quantity = lot.received_quantity then lot.unit_cost * lot.remaining_quantity
      end as amount
    ) as cost
    where lot.workspace_id = p_workspace_id
    group by lot.catalog_product_id
  ),
  product_figures as (
    select product.id, product.archived_at,
      -- Reservierungen können in der Bestandsmenge schon berücksichtigt sein, die größere Zahl gilt.
      greatest(coalesce(stock.held, 0), coalesce(stock.reserved_balance, 0)) as stock_reserved,
      coalesce(stock.on_hand, 0) as stock_on_hand,
      coalesce(stock.available, 0) as stock_sellable,
      greatest(0, coalesce(stock.available, 0)
        - greatest(0, coalesce(stock.reserved_balance, 0) - coalesce(stock.held, 0))) as stock_available,
      not coalesce(stock.contradictory, false)
        and greatest(coalesce(stock.held, 0), coalesce(stock.reserved_balance, 0)) <= coalesce(stock.on_hand, 0)
        and (linked.catalog_product_id is null or linked.on_hand is not null) as known,
      coalesce(linked.on_hand, 0) as linked_on_hand,
      coalesce(linked.available, 0) as linked_available,
      coalesce(linked.reserved, 0) as linked_reserved,
      case when stock.catalog_product_id is null then 0 else stock.inventory_value end
        + case when linked.catalog_product_id is null then 0 else linked.inventory_value end as inventory_value,
      not product.is_public_store and stock.catalog_product_id is null
        and linked.catalog_product_id is null
        and not exists (select 1 from product_lines as line where line.catalog_product_id = product.id) as deletable
    from products as product
    left join stock on stock.catalog_product_id = product.id
    left join linked_items as linked on linked.catalog_product_id = product.id
  )
  select product.id, false,
    case when product.known then product.stock_on_hand + product.linked_on_hand end::integer,
    case when not product.known then null when product.archived_at is not null then 0
      else product.stock_available + product.linked_available end::integer,
    case when product.known then product.stock_reserved + product.linked_reserved end::integer,
    product.stock_sellable::integer,
    case when product.known then product.inventory_value end,
    product.deletable
  from product_figures as product
  union all
  select item.id, true, item.on_hand, item.available, item.reserved, coalesce(item.available, 0),
    item.inventory_value, item.deletable
  from item_figures as item where item.catalog_product_id is null;
end;
$$;
revoke all on function public.article_list_figures(uuid) from public, anon;
grant execute on function public.article_list_figures(uuid) to authenticated, service_role;
comment on function public.article_list_figures(uuid) is
  'Bestand, Verfügbarkeit, Reservierung und Bestandswert je Stammartikel und je Einzelstück ohne Stammartikel.';

-- Eine Seite der Artikelübersicht mit Trefferzahl und Summen über alle Treffer.
create function public.read_articles_page(
  p_workspace_id uuid,
  p_search text default null,
  p_view text default 'all',
  p_sort text default 'title',
  p_ascending boolean default true,
  p_page integer default 1,
  p_page_size integer default 50
)
returns jsonb
language plpgsql stable security invoker set search_path = '' set plan_cache_mode = force_custom_plan as $$
declare
  search text := nullif(lower(btrim(p_search)), '');
  page_size integer := least(greatest(coalesce(p_page_size, 50), 1), 100);
  page_result jsonb;
begin
  if p_sort is null or p_sort not in ('title', 'on_hand', 'inventory_value') then
    raise exception 'Unbekannte Sortierung der Artikelübersicht.' using errcode = '22023';
  end if;
  if p_view is null or p_view not in ('all', 'active', 'stock', 'empty', 'archive', 'review') then
    raise exception 'Unbekannte Ansicht der Artikelübersicht.' using errcode = '22023';
  end if;

  with articles as (
    select product.id, false as is_item, product.title, product.brand, product.model, product.ean,
      product.category, product.archived_at, product.created_at, product.variant_group_id
    from public.catalog_products as product where product.workspace_id = p_workspace_id
    union all
    select item.id, true, item.title, item.brand, item.model, item.ean,
      item.category, item.archived_at, item.created_at, null
    from public.inventory_items as item where item.workspace_id = p_workspace_id
  ),
  matches as materialized (
    select article.id, article.is_item, article.title collate pg_catalog."de-x-icu" as title,
      article.brand, article.ean, article.category, article.archived_at, article.created_at,
      article.variant_group_id, figure.on_hand, figure.available, figure.reserved,
      figure.sellable_quantity, figure.inventory_value, figure.deletable
    from public.article_list_figures(p_workspace_id) as figure
    join articles as article on article.id = figure.article_id and article.is_item = figure.is_item
    where (article.archived_at is not null) = (p_view = 'archive')
      and case p_view
        when 'stock' then coalesce(figure.on_hand > 0, false)
        when 'empty' then coalesce(figure.on_hand = 0, false)
        when 'review' then figure.on_hand is null
        else true
      end
      and (search is null
        or strpos(lower(article.title), search) > 0
        or strpos(lower(article.ean), search) > 0
        or strpos(lower(article.brand), search) > 0
        or strpos(lower(article.model), search) > 0
        or strpos(lower(article.category), search) > 0)
  ),
  keyed as (
    select matches.*,
      case p_sort when 'on_hand' then on_hand when 'inventory_value' then inventory_value end as sort_number
    from matches
  ),
  positioned as materialized (
    -- Offene Mengen und Werte stehen immer am Ende; id macht die Reihenfolge eindeutig.
    select keyed.*, row_number() over (order by
      case when p_ascending then sort_number else -sort_number end nulls last,
      case when p_sort = 'title' and p_ascending then title end,
      case when p_sort = 'title' and not p_ascending then title end desc,
      is_item, title, created_at desc, id) as position
    from keyed
  ),
  totals as (
    select count(*)::integer as article_count,
      -- Ein einziger offener Artikel lässt die Summe offen.
      case when count(*) = count(on_hand) then coalesce(sum(on_hand), 0) end as on_hand,
      case when count(*) = count(reserved) then coalesce(sum(reserved), 0) end as reserved,
      case when count(*) = count(inventory_value) then round(coalesce(sum(inventory_value), 0), 2) end as inventory_value
    from positioned
  ),
  shown_page as (
    -- Sind Artikel entfallen, zeigt eine zu hohe Seitenzahl die letzte vorhandene Seite.
    select greatest(1, least(coalesce(p_page, 1), (article_count + page_size - 1) / page_size)) as number
    from totals
  ),
  page_rows as materialized (
    select positioned.* from positioned, shown_page
    where position > (shown_page.number - 1) * page_size and position <= shown_page.number * page_size
  ),
  item_images as materialized (
    select distinct on (media.inventory_item_id) media.inventory_item_id, media.storage_path
    from public.item_media as media
    where media.inventory_item_id in (select id from page_rows where is_item)
      and (media.mime_type is null or media.mime_type = '' or media.mime_type like 'image/%')
    order by media.inventory_item_id, media.is_primary desc, media.created_at, media.id
  ),
  -- Varianten ohne eigenes Bild zeigen das ihres Hauptartikels.
  product_images as materialized (
    select distinct on (media.catalog_product_id) media.catalog_product_id, media.storage_path
    from public.catalog_product_media as media
    where media.catalog_product_id in (
      select id from page_rows where not is_item union select variant_group_id from page_rows)
    order by media.catalog_product_id, media.is_primary desc, media.sort_order, media.created_at, media.id
  )
  select jsonb_build_object(
    'page', (select number from shown_page),
    'pageSize', page_size,
    'total', totals.article_count,
    'onHand', totals.on_hand,
    'reserved', totals.reserved,
    'inventoryValue', totals.inventory_value,
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', page_row.id,
        'kind', case when page_row.is_item then 'item' else 'catalog' end,
        'title', page_row.title,
        'brand', page_row.brand,
        'ean', page_row.ean,
        'category', page_row.category,
        'imagePath', coalesce(item_image.storage_path, own.storage_path, main.storage_path),
        'onHand', page_row.on_hand,
        'available', page_row.available,
        'reserved', page_row.reserved,
        'sellableQuantity', page_row.sellable_quantity,
        'inventoryValue', round(page_row.inventory_value, 2),
        'archivedAt', page_row.archived_at,
        'canOfferDelete', page_row.deletable
      ) order by page_row.position)
      from page_rows as page_row
      left join item_images as item_image on page_row.is_item and item_image.inventory_item_id = page_row.id
      left join product_images as own on not page_row.is_item and own.catalog_product_id = page_row.id
      left join product_images as main on main.catalog_product_id = page_row.variant_group_id
    ), '[]'::jsonb)
  )
  into page_result
  from totals;
  return page_result;
end;
$$;
revoke all on function public.read_articles_page(uuid, text, text, text, boolean, integer, integer) from public, anon;
grant execute on function public.read_articles_page(uuid, text, text, text, boolean, integer, integer) to authenticated, service_role;
comment on function public.read_articles_page(uuid, text, text, text, boolean, integer, integer) is
  'Gefilterte und sortierte Seite der Artikelübersicht mit Trefferzahl und Summen über alle Treffer.';
