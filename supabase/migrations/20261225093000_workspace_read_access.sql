-- Leseregeln der großen Listen: Zugriff einmal je Abfrage statt je Zeile prüfen.
-- Neu: readable_workspace_ids, team_readable_workspace_ids. Geändert werden nur die
-- select-Regeln von 31 Tabellen; Daten, Schreibregeln und die Rechte selbst bleiben gleich.

-- Lesbare Konten einmal je Abfrage bestimmen statt für jede einzelne Zeile.
-- Die Rechte selbst bleiben in can_access_workspace, team_can_read_settings und
-- team_has_permission. Hier wird nur ihr Ergebnis je Konto gesammelt.
create function public.readable_workspace_ids()
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(m.workspace_id), '{}') from public.workspace_members m
  where m.user_id = (select auth.uid()) and public.can_access_workspace(m.workspace_id);
$$;
revoke all on function public.readable_workspace_ids() from public, anon, authenticated;
grant execute on function public.readable_workspace_ids() to authenticated, service_role;
comment on function public.readable_workspace_ids() is
  'Konten, die der angemeldete Nutzer lesen darf. In Regeln immer als (select ...) aufrufen, damit sie einmal je Abfrage läuft.';

create function public.team_readable_workspace_ids(p_areas text[])
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(m.workspace_id), '{}') from public.workspace_members m
  where m.user_id = (select auth.uid()) and (public.team_can_read_settings(m.workspace_id)
    or exists (select 1 from unnest(p_areas) area where public.team_has_permission(m.workspace_id, area)));
$$;
revoke all on function public.team_readable_workspace_ids(text[]) from public, anon, authenticated;
grant execute on function public.team_readable_workspace_ids(text[]) to authenticated, service_role;
comment on function public.team_readable_workspace_ids(text[]) is
  'Konten, in denen der angemeldete Nutzer mindestens einen der Bereiche lesen darf. In Regeln immer als (select ...) aufrufen.';

-- Nur Tabellen, die mit dem Geschäft wachsen und als Liste geladen werden.
alter policy "Verlauf lesen" on public.activity_logs
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "bank_transactions_select" on public.bank_transactions
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "Marken lesen" on public.brands
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "Artikelgruppen lesen" on public.catalog_product_groups
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "Produktmedien lesen" on public.catalog_product_media
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "Artikelstamm lesen" on public.catalog_products
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "Ausgabenbelege lesen" on public.expense_documents
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "Ausgaben lesen" on public.expenses
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "Inventar lesen" on public.inventory_items
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "invoice_items_select" on public.invoice_items using (exists (
  select 1 from public.invoices i where i.id = invoice_items.invoice_id
    and i.workspace_id = any((select public.readable_workspace_ids())::uuid[])));
alter policy "invoices_select" on public.invoices
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "Artikelkosten lesen" on public.item_costs using (exists (
  select 1 from public.inventory_items i where i.id = item_costs.inventory_item_id
    and i.workspace_id = any((select public.readable_workspace_ids())::uuid[])));
alter policy "Artikelbilder lesen" on public.item_media using (exists (
  select 1 from public.inventory_items i where i.id = item_media.inventory_item_id
    and i.workspace_id = any((select public.readable_workspace_ids())::uuid[])));
alter policy "Inseratbilder lesen" on public.listing_images
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "Inserate lesen" on public.listings
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "Einkaufsnebenkosten lesen" on public.purchase_costs using (exists (
  select 1 from public.purchases p where p.id = purchase_costs.purchase_id
    and p.workspace_id = any((select public.readable_workspace_ids())::uuid[])));
alter policy "Belege lesen" on public.purchase_documents
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "Einkaufspositionen lesen" on public.purchase_lines
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "Einkaeufe lesen" on public.purchases
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "returns_select" on public.returns
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "sale_corrections authenticated select" on public.sale_corrections
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "Verkaufskosten lesen" on public.sale_cost_entries
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "Loszuordnungen lesen" on public.sale_line_lot_allocations
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "Verkaufspositionen lesen" on public.sale_lines
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "Verkaeufe lesen" on public.sales
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "shipping_orders_select" on public.shipping_orders
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "Quellen lesen" on public.sources
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "Bestandslose lesen" on public.stock_lots
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "Bestandsbewegungen lesen" on public.stock_movements
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "Eigene Bestandsabgänge lesen" on public.stock_removals
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));
alter policy "Lieferanten lesen" on public.suppliers
  using (workspace_id = any((select public.readable_workspace_ids())::uuid[]));

-- Die Bereichsgrenzen des Teams gelten unverändert zusätzlich.
do $$
declare t text; area text;
begin
  foreach area in array array['inventory','finance','management'] loop
    foreach t in array case area
      when 'inventory' then array['inventory_items','stock_lots','stock_movements','stock_removals','purchases','purchase_lines',
        'purchase_costs','purchase_documents','catalog_products','catalog_product_media','catalog_product_groups','brands',
        'sources','suppliers','listings','listing_images']
      when 'finance' then array['expenses','expense_documents','invoices','bank_transactions']
      else array['activity_logs'] end
    loop
      execute format('alter policy "Bereichsfreigabe des Teams" on public.%I
        using (workspace_id = any((select public.team_readable_workspace_ids(array[%L]))::uuid[]))',t,area);
    end loop;
  end loop;
  foreach t in array array['sales','sale_lines','sale_cost_entries','sale_corrections','sale_line_lot_allocations','returns'] loop
    execute format('alter policy "Freigabe für Verkaufsbuchungen" on public.%I
      using (workspace_id = any((select public.team_readable_workspace_ids(array[''inventory'',''finance'']))::uuid[]))',t);
  end loop;
end;
$$;
