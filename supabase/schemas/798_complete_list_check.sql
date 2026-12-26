-- Prüfwert aller Zeilen einer Liste. Ansichten mit Gesamtrechnung lesen große Listen in Blöcken
-- und vergleichen ihn davor und danach. Jede Änderung, auch an Positionen, Kosten oder
-- Bildern, ergibt einen anderen Wert, weil xmin den letzten Schreibvorgang jeder Zeile nennt.
create function public.read_list_revision(p_workspace_id uuid, p_list text)
returns text
language plpgsql stable security invoker set search_path = '' set plan_cache_mode = force_custom_plan as $$
declare
  revision text;
begin
  if p_list is null
    or p_list not in ('purchases', 'inventory_items', 'stock', 'catalog_products') then
    raise exception 'Unbekannte Liste.' using errcode = '22023';
  end if;
  with list_rows as (
    select row.id, row.xmin from public.purchases as row
      where p_list in ('purchases', 'inventory_items', 'stock') and row.workspace_id = p_workspace_id
    union all
    select row.id, row.xmin from public.purchase_lines as row
      where p_list = 'purchases' and row.workspace_id = p_workspace_id
    union all
    select row.id, row.xmin from public.purchase_costs as row
      where p_list = 'purchases' and row.workspace_id = p_workspace_id
    union all
    select row.id, row.xmin from public.inventory_items as row
      where p_list in ('purchases', 'inventory_items') and row.workspace_id = p_workspace_id
    union all
    select row.id, row.xmin from public.item_costs as row
      where p_list = 'inventory_items' and row.inventory_item_id in (
        select item.id from public.inventory_items as item where item.workspace_id = p_workspace_id)
    union all
    select row.id, row.xmin from public.item_media as row
      where p_list = 'inventory_items' and row.inventory_item_id in (
        select item.id from public.inventory_items as item where item.workspace_id = p_workspace_id)
    union all
    -- Verkäufe bestimmen den Verkaufszustand der Artikel.
    select row.id, row.xmin from public.sales as row
      where p_list = 'inventory_items' and row.workspace_id = p_workspace_id
    union all
    select row.id, row.xmin from public.sale_lines as row
      where p_list = 'inventory_items' and row.workspace_id = p_workspace_id
    union all
    select row.id, row.xmin from public.stock_lots as row
      where p_list = 'stock' and row.workspace_id = p_workspace_id
    union all
    select row.id, row.xmin from public.stock_movements as row
      where p_list = 'stock' and row.workspace_id = p_workspace_id
    union all
    select row.id, row.xmin from public.catalog_products as row
      where p_list in ('catalog_products', 'stock') and row.workspace_id = p_workspace_id
    union all
    select row.id, row.xmin from public.catalog_product_media as row
      where p_list = 'catalog_products' and row.workspace_id = p_workspace_id
  )
  select count(*) || ':' || coalesce(sum(hashtextextended(list_row.id::text || list_row.xmin::text, 0)), 0)
  into revision from list_rows as list_row;
  return revision;
end;
$$;
revoke all on function public.read_list_revision(uuid, text) from public, anon;
grant execute on function public.read_list_revision(uuid, text) to authenticated, service_role;
comment on function public.read_list_revision(uuid, text) is
  'Prüfwert aller Zeilen einer Liste, der sich mit jeder Änderung ändert. Belegt, dass blockweise gelesene Daten zusammenpassen.';
