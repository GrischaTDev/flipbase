-- Geschäfts-Policies prüfen Mitgliedschaft und Lizenz.
alter policy "Verlaufseintrag loeschen" on public.activity_logs using (public.can_access_workspace(workspace_id));
alter policy "Ausgabenkategorien aendern" on public.expense_categories using (( SELECT public.can_access_workspace(expense_categories.workspace_id) AS is_workspace_member)) with check (( SELECT public.can_access_workspace(expense_categories.workspace_id) AS is_workspace_member));
alter policy "Ausgaben lesen" on public.expenses using (( SELECT public.can_access_workspace(expenses.workspace_id) AS is_workspace_member));
alter policy "Ausgabenbelege entfernen" on public.expense_documents using ((( SELECT public.can_access_workspace(expense_documents.workspace_id) AS is_workspace_member) AND (EXISTS ( SELECT 1
   FROM expenses expense
  WHERE ((expense.workspace_id = expense_documents.workspace_id) AND (expense.id = expense_documents.expense_id))))));
alter policy "Inserate lesen" on public.listings using (( SELECT public.can_access_workspace(listings.workspace_id) AS is_workspace_member));
alter policy "Belege entfernen" on public.purchase_documents using (((document_type <> 'self_receipt'::text) AND ( SELECT public.can_access_workspace(purchase_documents.workspace_id) AS is_workspace_member) AND (EXISTS ( SELECT 1
   FROM purchases purchase
  WHERE ((purchase.workspace_id = purchase_documents.workspace_id) AND (purchase.id = purchase_documents.purchase_id))))));
alter policy "Inseratbilder lesen" on public.listing_images using (( SELECT public.can_access_workspace(listing_images.workspace_id) AS is_workspace_member));
alter policy "Quelle aendern" on public.sources using (public.can_access_workspace(workspace_id)) with check (public.can_access_workspace(workspace_id));
alter policy "Quelle loeschen" on public.sources using (public.can_access_workspace(workspace_id));
alter policy "Lieferanten lesen" on public.suppliers using (public.can_access_workspace(workspace_id));
alter policy "Quellen lesen" on public.sources using (public.can_access_workspace(workspace_id));
alter policy "Lieferant aendern" on public.suppliers using (public.can_access_workspace(workspace_id)) with check (public.can_access_workspace(workspace_id));
alter policy "Einkaufsnebenkosten lesen" on public.purchase_costs using ((EXISTS ( SELECT 1
   FROM purchases p
  WHERE ((p.id = purchase_costs.purchase_id) AND public.can_access_workspace(p.workspace_id)))));
alter policy "Einkaufsnebenkosten loeschen" on public.purchase_costs using ((EXISTS ( SELECT 1
   FROM purchases p
  WHERE ((p.id = purchase_costs.purchase_id) AND public.can_access_workspace(p.workspace_id)))));
alter policy "Quelle anlegen" on public.sources with check (public.can_access_workspace(workspace_id));
alter policy "Lieferant anlegen" on public.suppliers with check (public.can_access_workspace(workspace_id));
alter policy "Einkauf anlegen" on public.purchases with check (public.can_access_workspace(workspace_id));
alter policy "Lieferant loeschen" on public.suppliers using (public.can_access_workspace(workspace_id));
alter policy "Einkaufsnebenkosten anlegen" on public.purchase_costs with check ((EXISTS ( SELECT 1
   FROM purchases p
  WHERE ((p.id = purchase_costs.purchase_id) AND public.can_access_workspace(p.workspace_id)))));
alter policy "Recherche anlegen" on public.market_research with check (public.can_access_workspace(workspace_id));
alter policy "Einkaeufe lesen" on public.purchases using (public.can_access_workspace(workspace_id));
alter policy "Einkauf aendern" on public.purchases using (public.can_access_workspace(workspace_id)) with check (public.can_access_workspace(workspace_id));
alter policy "Einkaufsnebenkosten aendern" on public.purchase_costs using ((EXISTS ( SELECT 1
   FROM purchases p
  WHERE ((p.id = purchase_costs.purchase_id) AND public.can_access_workspace(p.workspace_id))))) with check ((EXISTS ( SELECT 1
   FROM purchases p
  WHERE ((p.id = purchase_costs.purchase_id) AND public.can_access_workspace(p.workspace_id)))));
alter policy "Artikel anlegen" on public.inventory_items with check (public.can_access_workspace(workspace_id));
alter policy "Artikelkosten anlegen" on public.item_costs with check ((EXISTS ( SELECT 1
   FROM inventory_items i
  WHERE ((i.id = item_costs.inventory_item_id) AND public.can_access_workspace(i.workspace_id)))));
alter policy "Inventar lesen" on public.inventory_items using (public.can_access_workspace(workspace_id));
alter policy "Artikel aendern" on public.inventory_items using (public.can_access_workspace(workspace_id)) with check (public.can_access_workspace(workspace_id));
alter policy "Artikel loeschen" on public.inventory_items using (public.can_access_workspace(workspace_id));
alter policy "Artikelkosten aendern" on public.item_costs using ((EXISTS ( SELECT 1
   FROM inventory_items i
  WHERE ((i.id = item_costs.inventory_item_id) AND public.can_access_workspace(i.workspace_id))))) with check ((EXISTS ( SELECT 1
   FROM inventory_items i
  WHERE ((i.id = item_costs.inventory_item_id) AND public.can_access_workspace(i.workspace_id)))));
alter policy "Artikelbild anlegen" on public.item_media with check ((EXISTS ( SELECT 1
   FROM inventory_items i
  WHERE ((i.id = item_media.inventory_item_id) AND public.can_access_workspace(i.workspace_id)))));
alter policy "Artikelbilder lesen" on public.item_media using ((EXISTS ( SELECT 1
   FROM inventory_items i
  WHERE ((i.id = item_media.inventory_item_id) AND public.can_access_workspace(i.workspace_id)))));
alter policy "Artikelbild loeschen" on public.item_media using ((EXISTS ( SELECT 1
   FROM inventory_items i
  WHERE ((i.id = item_media.inventory_item_id) AND public.can_access_workspace(i.workspace_id)))));
alter policy "Recherchen lesen" on public.market_research using (public.can_access_workspace(workspace_id));
alter policy "Vergleichsangebot anlegen" on public.research_comparables with check ((EXISTS ( SELECT 1
   FROM market_research r
  WHERE ((r.id = research_comparables.research_id) AND public.can_access_workspace(r.workspace_id)))));
alter policy "Verlaufseintrag anlegen" on public.activity_logs with check (public.can_access_workspace(workspace_id));
alter policy "Recherche loeschen" on public.market_research using (public.can_access_workspace(workspace_id));
alter policy "Vergleichsangebot aendern" on public.research_comparables using ((EXISTS ( SELECT 1
   FROM market_research r
  WHERE ((r.id = research_comparables.research_id) AND public.can_access_workspace(r.workspace_id))))) with check ((EXISTS ( SELECT 1
   FROM market_research r
  WHERE ((r.id = research_comparables.research_id) AND public.can_access_workspace(r.workspace_id)))));
alter policy "Verlauf lesen" on public.activity_logs using (public.can_access_workspace(workspace_id));
alter policy "Artikelkosten lesen" on public.item_costs using ((EXISTS ( SELECT 1
   FROM inventory_items i
  WHERE ((i.id = item_costs.inventory_item_id) AND public.can_access_workspace(i.workspace_id)))));
alter policy "Artikelkosten loeschen" on public.item_costs using ((EXISTS ( SELECT 1
   FROM inventory_items i
  WHERE ((i.id = item_costs.inventory_item_id) AND public.can_access_workspace(i.workspace_id)))));
alter policy "Artikelbild aendern" on public.item_media using ((EXISTS ( SELECT 1
   FROM inventory_items i
  WHERE ((i.id = item_media.inventory_item_id) AND public.can_access_workspace(i.workspace_id))))) with check ((EXISTS ( SELECT 1
   FROM inventory_items i
  WHERE ((i.id = item_media.inventory_item_id) AND public.can_access_workspace(i.workspace_id)))));
alter policy "Recherche aendern" on public.market_research using (public.can_access_workspace(workspace_id)) with check (public.can_access_workspace(workspace_id));
alter policy "Vergleichsangebote lesen" on public.research_comparables using ((EXISTS ( SELECT 1
   FROM market_research r
  WHERE ((r.id = research_comparables.research_id) AND public.can_access_workspace(r.workspace_id)))));
alter policy "Verkaeufe lesen" on public.sales using (public.can_access_workspace(workspace_id));
alter policy "Vergleichsangebot loeschen" on public.research_comparables using ((EXISTS ( SELECT 1
   FROM market_research r
  WHERE ((r.id = research_comparables.research_id) AND public.can_access_workspace(r.workspace_id)))));
alter policy "returns_select" on public.returns using (public.can_access_workspace(workspace_id));
alter policy "invoices_select" on public.invoices using (public.can_access_workspace(workspace_id));
alter policy "invoice_items_select" on public.invoice_items using ((EXISTS ( SELECT 1
   FROM invoices i
  WHERE ((i.id = invoice_items.invoice_id) AND public.can_access_workspace(i.workspace_id)))));
alter policy "shipping_orders_delete" on public.shipping_orders using (public.can_access_workspace(workspace_id));
alter policy "email_confirmations_select" on public.email_confirmations using (public.can_access_workspace(workspace_id));
alter policy "email_confirmations_update" on public.email_confirmations using (public.can_access_workspace(workspace_id)) with check (public.can_access_workspace(workspace_id));
alter policy "email_confirmations_delete" on public.email_confirmations using (public.can_access_workspace(workspace_id));
alter policy "email_confirmations_insert" on public.email_confirmations with check (public.can_access_workspace(workspace_id));
alter policy "shipping_orders_insert" on public.shipping_orders with check (public.can_access_workspace(workspace_id));
alter policy "shipping_orders_select" on public.shipping_orders using (public.can_access_workspace(workspace_id));
alter policy "shipping_orders_update" on public.shipping_orders using (public.can_access_workspace(workspace_id)) with check (public.can_access_workspace(workspace_id));
alter policy "store_order_items_select" on public.store_order_items using ((EXISTS ( SELECT 1
   FROM store_orders o
  WHERE ((o.id = store_order_items.store_order_id) AND public.can_access_workspace(o.workspace_id)))));
alter policy "app_notifications_select" on public.app_notifications using (public.can_access_workspace(workspace_id));
alter policy "app_notifications_update" on public.app_notifications using (public.can_access_workspace(workspace_id)) with check (public.can_access_workspace(workspace_id));
alter policy "Verkaufskosten aendern" on public.sale_cost_entries using (( SELECT public.can_access_workspace(sale_cost_entries.workspace_id) AS is_workspace_member)) with check (( SELECT public.can_access_workspace(sale_cost_entries.workspace_id) AS is_workspace_member));
alter policy "carrier_configs_insert" on public.carrier_configs with check (public.can_access_workspace(workspace_id));
alter policy "carrier_configs_select" on public.carrier_configs using (public.can_access_workspace(workspace_id));
alter policy "carrier_configs_update" on public.carrier_configs using (public.can_access_workspace(workspace_id)) with check (public.can_access_workspace(workspace_id));
alter policy "carrier_configs_delete" on public.carrier_configs using (public.can_access_workspace(workspace_id));
alter policy "store_orders_select" on public.store_orders using (public.can_access_workspace(workspace_id));
alter policy "price_tracked_items_update" on public.price_tracked_items using (public.can_access_workspace(workspace_id)) with check (public.can_access_workspace(workspace_id));
alter policy "price_tracked_items_delete" on public.price_tracked_items using (public.can_access_workspace(workspace_id));
alter policy "Verkaufskosten loeschen" on public.sale_cost_entries using (( SELECT public.can_access_workspace(sale_cost_entries.workspace_id) AS is_workspace_member));
alter policy "store_settings_select" on public.store_settings using (public.can_access_workspace(workspace_id));
alter policy "store_settings_update" on public.store_settings using (public.can_access_workspace(workspace_id)) with check (public.can_access_workspace(workspace_id));
alter policy "store_settings_insert" on public.store_settings with check (public.can_access_workspace(workspace_id));
alter policy "bank_transactions_insert" on public.bank_transactions with check (public.can_access_workspace(workspace_id));
alter policy "price_tracked_items_insert" on public.price_tracked_items with check (public.can_access_workspace(workspace_id));
alter policy "store_settings_delete" on public.store_settings using (public.can_access_workspace(workspace_id));
alter policy "bank_transactions_select" on public.bank_transactions using (public.can_access_workspace(workspace_id));
alter policy "bank_transactions_update" on public.bank_transactions using (public.can_access_workspace(workspace_id)) with check (public.can_access_workspace(workspace_id));
alter policy "bank_transactions_delete" on public.bank_transactions using (public.can_access_workspace(workspace_id));
alter policy "price_tracked_items_select" on public.price_tracked_items using (public.can_access_workspace(workspace_id));
alter policy "app_notifications_insert" on public.app_notifications with check (public.can_access_workspace(workspace_id));
alter policy "webhook_configs_insert" on public.webhook_configs with check (public.can_access_workspace(workspace_id));
alter policy "offline_purchase_entries_insert" on public.offline_purchase_entries with check (public.can_access_workspace(workspace_id));
alter policy "cash_wallet_sessions_insert" on public.cash_wallet_sessions with check (public.can_access_workspace(workspace_id));
alter policy "app_notifications_delete" on public.app_notifications using (public.can_access_workspace(workspace_id));
alter policy "webhook_configs_select" on public.webhook_configs using (public.can_access_workspace(workspace_id));
alter policy "webhook_configs_update" on public.webhook_configs using (public.can_access_workspace(workspace_id)) with check (public.can_access_workspace(workspace_id));
alter policy "webhook_configs_delete" on public.webhook_configs using (public.can_access_workspace(workspace_id));
alter policy "offline_purchase_entries_select" on public.offline_purchase_entries using (public.can_access_workspace(workspace_id));
alter policy "offline_purchase_entries_update" on public.offline_purchase_entries using (public.can_access_workspace(workspace_id)) with check (public.can_access_workspace(workspace_id));
alter policy "offline_purchase_entries_delete" on public.offline_purchase_entries using (public.can_access_workspace(workspace_id));
alter policy "cash_wallet_sessions_select" on public.cash_wallet_sessions using (public.can_access_workspace(workspace_id));
alter policy "cash_wallet_sessions_update" on public.cash_wallet_sessions using (public.can_access_workspace(workspace_id)) with check (public.can_access_workspace(workspace_id));
alter policy "cash_wallet_sessions_delete" on public.cash_wallet_sessions using (public.can_access_workspace(workspace_id));
alter policy "tax_advisor_configs_insert" on public.tax_advisor_configs with check (public.can_access_workspace(workspace_id));
alter policy "research_queries_insert" on public.research_queries with check (public.can_access_workspace(workspace_id));
alter policy "tax_advisor_configs_select" on public.tax_advisor_configs using (public.can_access_workspace(workspace_id));
alter policy "tax_advisor_configs_update" on public.tax_advisor_configs using (public.can_access_workspace(workspace_id)) with check (public.can_access_workspace(workspace_id));
alter policy "tax_advisor_configs_delete" on public.tax_advisor_configs using (public.can_access_workspace(workspace_id));
alter policy "research_queries_select" on public.research_queries using (public.can_access_workspace(workspace_id));
alter policy "research_queries_delete" on public.research_queries using (public.can_access_workspace(workspace_id));
alter policy "Artikelstamm aendern" on public.catalog_products using (public.can_access_workspace(workspace_id)) with check (public.can_access_workspace(workspace_id));
alter policy "Mitglieder lesen Kommentare" on public.record_comments using ((( SELECT public.can_access_workspace(record_comments.workspace_id) AS is_workspace_member) AND ((EXISTS ( SELECT 1
   FROM purchases p
  WHERE ((p.workspace_id = record_comments.workspace_id) AND (p.id = record_comments.purchase_id)))) OR (EXISTS ( SELECT 1
   FROM sales s
  WHERE ((s.workspace_id = record_comments.workspace_id) AND (s.id = record_comments.sale_id)))))));
alter policy "Mitglieder lesen Nummernvergaben" on public.number_assignments using (( SELECT public.can_access_workspace(number_assignments.workspace_id) AS is_workspace_member));
alter policy "Produktmedien aendern" on public.catalog_product_media using (( SELECT public.can_access_workspace(catalog_product_media.workspace_id) AS is_workspace_member)) with check (( SELECT public.can_access_workspace(catalog_product_media.workspace_id) AS is_workspace_member));
alter policy "Artikelstamm anlegen" on public.catalog_products with check (public.can_access_workspace(workspace_id));
alter policy "Einkaufspositionen anlegen" on public.purchase_lines with check (public.can_access_workspace(workspace_id));
alter policy "Artikelstamm lesen" on public.catalog_products using (public.can_access_workspace(workspace_id));
alter policy "Artikelstamm loeschen" on public.catalog_products using (public.can_access_workspace(workspace_id));
alter policy "Einkaufspositionen aendern" on public.purchase_lines using (public.can_access_workspace(workspace_id)) with check (public.can_access_workspace(workspace_id));
alter policy "Einkaufspositionen lesen" on public.purchase_lines using (public.can_access_workspace(workspace_id));
alter policy "Einkaufspositionen loeschen" on public.purchase_lines using (public.can_access_workspace(workspace_id));
alter policy "Loszuordnungen lesen" on public.sale_line_lot_allocations using (public.can_access_workspace(workspace_id));
alter policy "Verkaufspositionen lesen" on public.sale_lines using (public.can_access_workspace(workspace_id));
alter policy "Bestandslose lesen" on public.stock_lots using (public.can_access_workspace(workspace_id));
alter policy "Produktmedien aendern" on storage.objects using (((bucket_id = 'item-media'::text) AND (EXISTS ( SELECT 1
   FROM catalog_products p
  WHERE (((p.workspace_id)::text = (storage.foldername(objects.name))[2]) AND ((p.id)::text = (storage.foldername(objects.name))[3]) AND is_catalog_product_media_path(objects.name, p.workspace_id, p.id) AND ( SELECT public.can_access_workspace(p.workspace_id) AS is_workspace_member)))))) with check (((bucket_id = 'item-media'::text) AND (EXISTS ( SELECT 1
   FROM catalog_products p
  WHERE (((p.workspace_id)::text = (storage.foldername(objects.name))[2]) AND ((p.id)::text = (storage.foldername(objects.name))[3]) AND is_catalog_product_media_path(objects.name, p.workspace_id, p.id) AND ( SELECT public.can_access_workspace(p.workspace_id) AS is_workspace_member))))));
alter policy "Bestandsbewegungen lesen" on public.stock_movements using (public.can_access_workspace(workspace_id));
alter policy "Verkaufskosten anlegen" on public.sale_cost_entries with check (( SELECT public.can_access_workspace(sale_cost_entries.workspace_id) AS is_workspace_member));
alter policy "Inventarklaerungen lesen" on public.inventory_reconciliation_events using (public.can_access_workspace(workspace_id));
alter policy "Verkaufskosten lesen" on public.sale_cost_entries using (( SELECT public.can_access_workspace(sale_cost_entries.workspace_id) AS is_workspace_member));
alter policy "Wiederholungsregeln aendern" on public.expense_recurring_rules using (( SELECT public.can_access_workspace(expense_recurring_rules.workspace_id) AS is_workspace_member)) with check ((( SELECT public.can_access_workspace(expense_recurring_rules.workspace_id) AS is_workspace_member) AND (EXISTS ( SELECT 1
   FROM expense_categories category
  WHERE ((category.workspace_id = expense_recurring_rules.workspace_id) AND (category.id = expense_recurring_rules.category_id))))));
alter policy "Mitglieder schreiben eigene Kommentare" on public.record_comments with check (((author_id = ( SELECT auth.uid() AS uid)) AND ( SELECT public.can_access_workspace(record_comments.workspace_id) AS is_workspace_member) AND ((EXISTS ( SELECT 1
   FROM purchases p
  WHERE ((p.workspace_id = record_comments.workspace_id) AND (p.id = record_comments.purchase_id)))) OR (EXISTS ( SELECT 1
   FROM sales s
  WHERE ((s.workspace_id = record_comments.workspace_id) AND (s.id = record_comments.sale_id)))))));
alter policy "Mitglieder lesen Nummernkreise" on public.number_series using (( SELECT public.can_access_workspace(number_series.workspace_id) AS is_workspace_member));
alter policy "Admins lesen Nummernänderungen" on public.number_series_changes using (( SELECT public.can_administer_workspace(number_series_changes.workspace_id) AS is_workspace_admin));
alter policy "Produktmedien anlegen" on public.catalog_product_media with check (( SELECT public.can_access_workspace(catalog_product_media.workspace_id) AS is_workspace_member));
alter policy "Produktmedien lesen" on public.catalog_product_media using (( SELECT public.can_access_workspace(catalog_product_media.workspace_id) AS is_workspace_member));
alter policy "Produktmedien loeschen" on public.catalog_product_media using (( SELECT public.can_access_workspace(catalog_product_media.workspace_id) AS is_workspace_member));
alter policy "Wareneingangsrequests lesen" on public.purchase_receipt_requests using (( SELECT public.can_access_workspace(purchase_receipt_requests.workspace_id) AS is_workspace_member));
alter policy "Artikelmedien lesen" on storage.objects using (((bucket_id = 'item-media'::text) AND (split_part(name, '/'::text, 1) <> 'catalog-products'::text) AND (cardinality(storage.foldername(name)) = 1) AND (storage.filename(name) <> ''::text) AND (EXISTS ( SELECT 1
   FROM (item_media m
     JOIN inventory_items i ON ((i.id = m.inventory_item_id)))
  WHERE ((m.storage_path = objects.name) AND ((i.id)::text = (storage.foldername(objects.name))[1]) AND ( SELECT public.can_access_workspace(i.workspace_id) AS is_workspace_member))))));
alter policy "Artikelmedien hochladen" on storage.objects with check (((bucket_id = 'item-media'::text) AND (split_part(name, '/'::text, 1) <> 'catalog-products'::text) AND (cardinality(storage.foldername(name)) = 1) AND (storage.filename(name) <> ''::text) AND (EXISTS ( SELECT 1
   FROM inventory_items i
  WHERE (((i.id)::text = (storage.foldername(objects.name))[1]) AND ( SELECT public.can_access_workspace(i.workspace_id) AS is_workspace_member))))));
alter policy "Produktmedien hochladen" on storage.objects with check (((bucket_id = 'item-media'::text) AND (EXISTS ( SELECT 1
   FROM catalog_products p
  WHERE (((p.workspace_id)::text = (storage.foldername(objects.name))[2]) AND ((p.id)::text = (storage.foldername(objects.name))[3]) AND is_catalog_product_media_path(objects.name, p.workspace_id, p.id) AND ( SELECT public.can_access_workspace(p.workspace_id) AS is_workspace_member))))));
alter policy "Artikelmedien aendern" on storage.objects using (((bucket_id = 'item-media'::text) AND (split_part(name, '/'::text, 1) <> 'catalog-products'::text) AND (cardinality(storage.foldername(name)) = 1) AND (storage.filename(name) <> ''::text) AND (EXISTS ( SELECT 1
   FROM (item_media m
     JOIN inventory_items i ON ((i.id = m.inventory_item_id)))
  WHERE ((m.storage_path = objects.name) AND ((i.id)::text = (storage.foldername(objects.name))[1]) AND ( SELECT public.can_access_workspace(i.workspace_id) AS is_workspace_member)))))) with check (((bucket_id = 'item-media'::text) AND (split_part(name, '/'::text, 1) <> 'catalog-products'::text) AND (cardinality(storage.foldername(name)) = 1) AND (storage.filename(name) <> ''::text) AND (EXISTS ( SELECT 1
   FROM (item_media m
     JOIN inventory_items i ON ((i.id = m.inventory_item_id)))
  WHERE ((m.storage_path = objects.name) AND ((i.id)::text = (storage.foldername(objects.name))[1]) AND ( SELECT public.can_access_workspace(i.workspace_id) AS is_workspace_member))))));
alter policy "Artikelmedien loeschen" on storage.objects using (((bucket_id = 'item-media'::text) AND (split_part(name, '/'::text, 1) <> 'catalog-products'::text) AND (cardinality(storage.foldername(name)) = 1) AND (storage.filename(name) <> ''::text) AND (EXISTS ( SELECT 1
   FROM (item_media m
     JOIN inventory_items i ON ((i.id = m.inventory_item_id)))
  WHERE ((m.storage_path = objects.name) AND ((i.id)::text = (storage.foldername(objects.name))[1]) AND ( SELECT public.can_access_workspace(i.workspace_id) AS is_workspace_member))))));
alter policy "Produktmedien lesen" on storage.objects using (((bucket_id = 'item-media'::text) AND (EXISTS ( SELECT 1
   FROM catalog_products p
  WHERE (((p.workspace_id)::text = (storage.foldername(objects.name))[2]) AND ((p.id)::text = (storage.foldername(objects.name))[3]) AND is_catalog_product_media_path(objects.name, p.workspace_id, p.id) AND ( SELECT public.can_access_workspace(p.workspace_id) AS is_workspace_member)))) AND ((EXISTS ( SELECT 1
   FROM catalog_product_media m
  WHERE (m.storage_path = objects.name))) OR storage.allow_only_operation('object.delete'::text) OR storage.allow_only_operation('object.delete_many'::text))));
alter policy "Produktmedien loeschen" on storage.objects using (((bucket_id = 'item-media'::text) AND (EXISTS ( SELECT 1
   FROM catalog_products p
  WHERE (((p.workspace_id)::text = (storage.foldername(objects.name))[2]) AND ((p.id)::text = (storage.foldername(objects.name))[3]) AND is_catalog_product_media_path(objects.name, p.workspace_id, p.id) AND ( SELECT public.can_access_workspace(p.workspace_id) AS is_workspace_member))))));
alter policy "Marken anlegen" on public.brands with check (public.can_access_workspace(workspace_id));
alter policy "Mitglieder lesen Merkzettel" on public.sniper_watchlists using (public.can_access_workspace(workspace_id));
alter policy "Marken aendern" on public.brands using (public.can_access_workspace(workspace_id)) with check (public.can_access_workspace(workspace_id));
alter policy "Marken lesen" on public.brands using (public.can_access_workspace(workspace_id));
alter policy "Marken loeschen" on public.brands using (public.can_access_workspace(workspace_id));
alter policy "Belege hochladen" on storage.objects with check (((bucket_id = 'purchase-documents'::text) AND (EXISTS ( SELECT 1
   FROM purchases purchase
  WHERE (((purchase.workspace_id)::text = (storage.foldername(objects.name))[2]) AND ((purchase.id)::text = (storage.foldername(objects.name))[3]) AND is_purchase_document_path(objects.name, purchase.workspace_id, purchase.id) AND ( SELECT public.can_access_workspace(purchase.workspace_id) AS is_workspace_member))))));
alter policy "Belege lesen" on storage.objects using (((bucket_id = 'purchase-documents'::text) AND (EXISTS ( SELECT 1
   FROM purchases purchase
  WHERE (((purchase.workspace_id)::text = (storage.foldername(objects.name))[2]) AND ((purchase.id)::text = (storage.foldername(objects.name))[3]) AND is_purchase_document_path(objects.name, purchase.workspace_id, purchase.id) AND ( SELECT public.can_access_workspace(purchase.workspace_id) AS is_workspace_member))))));
alter policy "Belege anlegen" on public.purchase_documents with check ((( SELECT public.can_access_workspace(purchase_documents.workspace_id) AS is_workspace_member) AND (created_by = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM purchases purchase
  WHERE ((purchase.workspace_id = purchase_documents.workspace_id) AND (purchase.id = purchase_documents.purchase_id) AND ((purchase_documents.document_type <> 'self_receipt'::text) OR ((purchase.receipt_mode = 'self'::text) AND (purchase.entry_status = 'finalized'::text) AND (purchase.finalized_at = purchase_documents.source_finalized_at))))))));
alter policy "Ausgabenkategorien anlegen" on public.expense_categories with check ((( SELECT public.can_access_workspace(expense_categories.workspace_id) AS is_workspace_member) AND (created_by = ( SELECT auth.uid() AS uid))));
alter policy "Wiederholungsregeln anlegen" on public.expense_recurring_rules with check ((( SELECT public.can_access_workspace(expense_recurring_rules.workspace_id) AS is_workspace_member) AND (created_by = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM expense_categories category
  WHERE ((category.workspace_id = expense_recurring_rules.workspace_id) AND (category.id = expense_recurring_rules.category_id))))));
alter policy "Wiederholungsregeln lesen" on public.expense_recurring_rules using (( SELECT public.can_access_workspace(expense_recurring_rules.workspace_id) AS is_workspace_member));
alter policy "Ausgaben anlegen" on public.expenses with check ((( SELECT public.can_access_workspace(expenses.workspace_id) AS is_workspace_member) AND (created_by = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM expense_categories category
  WHERE ((category.workspace_id = expenses.workspace_id) AND (category.id = expenses.category_id)))) AND ((recurring_rule_id IS NULL) OR (EXISTS ( SELECT 1
   FROM expense_recurring_rules rule
  WHERE ((rule.workspace_id = expenses.workspace_id) AND (rule.id = expenses.recurring_rule_id)))))));
alter policy "Ausgabenbelege anlegen" on public.expense_documents with check ((( SELECT public.can_access_workspace(expense_documents.workspace_id) AS is_workspace_member) AND (created_by = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM expenses expense
  WHERE ((expense.workspace_id = expense_documents.workspace_id) AND (expense.id = expense_documents.expense_id))))));
alter policy "Ausgaben aendern" on public.expenses using (( SELECT public.can_access_workspace(expenses.workspace_id) AS is_workspace_member)) with check ((( SELECT public.can_access_workspace(expenses.workspace_id) AS is_workspace_member) AND (EXISTS ( SELECT 1
   FROM expense_categories category
  WHERE ((category.workspace_id = expenses.workspace_id) AND (category.id = expenses.category_id)))) AND ((recurring_rule_id IS NULL) OR (EXISTS ( SELECT 1
   FROM expense_recurring_rules rule
  WHERE ((rule.workspace_id = expenses.workspace_id) AND (rule.id = expenses.recurring_rule_id)))))));
alter policy "Ausgabenbelege lesen" on public.expense_documents using (( SELECT public.can_access_workspace(expense_documents.workspace_id) AS is_workspace_member));
alter policy "Ausgabenbelege hochladen" on storage.objects with check (((bucket_id = 'expense-documents'::text) AND (EXISTS ( SELECT 1
   FROM expenses expense
  WHERE (((expense.workspace_id)::text = (storage.foldername(objects.name))[2]) AND ((expense.id)::text = (storage.foldername(objects.name))[3]) AND is_expense_document_path(objects.name, expense.workspace_id, expense.id) AND ( SELECT public.can_access_workspace(expense.workspace_id) AS is_workspace_member))))));
alter policy "Ausgabenbelege lesen" on storage.objects using (((bucket_id = 'expense-documents'::text) AND (EXISTS ( SELECT 1
   FROM expenses expense
  WHERE (((expense.workspace_id)::text = (storage.foldername(objects.name))[2]) AND ((expense.id)::text = (storage.foldername(objects.name))[3]) AND is_expense_document_path(objects.name, expense.workspace_id, expense.id) AND ( SELECT public.can_access_workspace(expense.workspace_id) AS is_workspace_member))))));
alter policy "Ausgabenbelege entfernen" on storage.objects using (((bucket_id = 'expense-documents'::text) AND (EXISTS ( SELECT 1
   FROM expenses expense
  WHERE (((expense.workspace_id)::text = (storage.foldername(objects.name))[2]) AND ((expense.id)::text = (storage.foldername(objects.name))[3]) AND is_expense_document_path(objects.name, expense.workspace_id, expense.id) AND ( SELECT public.can_access_workspace(expense.workspace_id) AS is_workspace_member))))));
alter policy "Mitglieder lesen Paketerfassungen" on public.purchase_package_capture_requests using (( SELECT public.can_access_workspace(purchase_package_capture_requests.workspace_id) AS is_workspace_member));
alter policy "Belege lesen" on public.purchase_documents using (( SELECT public.can_access_workspace(purchase_documents.workspace_id) AS is_workspace_member));
alter policy "Inseratsinhalt ändern" on public.listings using (( SELECT public.can_access_workspace(listings.workspace_id) AS is_workspace_member)) with check (( SELECT public.can_access_workspace(listings.workspace_id) AS is_workspace_member));
alter policy "Inseratbilder anlegen" on public.listing_images with check (( SELECT public.can_access_workspace(listing_images.workspace_id) AS is_workspace_member));
alter policy "Belegdateien entfernen" on storage.objects using (((bucket_id = 'purchase-documents'::text) AND (EXISTS ( SELECT 1
   FROM purchases purchase
  WHERE (((purchase.workspace_id)::text = (storage.foldername(objects.name))[2]) AND ((purchase.id)::text = (storage.foldername(objects.name))[3]) AND is_purchase_document_path(objects.name, purchase.workspace_id, purchase.id) AND ( SELECT public.can_access_workspace(purchase.workspace_id) AS is_workspace_member) AND (NOT (EXISTS ( SELECT 1
           FROM purchase_documents document
          WHERE ((document.storage_path = objects.name) AND (document.document_type = 'self_receipt'::text))))))))));
alter policy "Eigene Bildbereinigung lesen" on public.article_media_cleanup_jobs using (( SELECT public.can_access_workspace(article_media_cleanup_jobs.workspace_id) AS is_workspace_member));
alter policy "Inseratbilder löschen" on public.listing_images using (( SELECT public.can_access_workspace(listing_images.workspace_id) AS is_workspace_member));
alter policy "Eigene Inseratbilder hochladen" on storage.objects with check (((bucket_id = 'item-media'::text) AND (EXISTS ( SELECT 1
   FROM listings listing
  WHERE (((listing.workspace_id)::text = (storage.foldername(objects.name))[2]) AND ((listing.id)::text = (storage.foldername(objects.name))[3]) AND (objects.name ~ (((('^listings/'::text || (listing.workspace_id)::text) || '/'::text) || (listing.id)::text) || '/[0-9a-f-]+\.(jpg|jpeg|png|webp|gif|avif)$'::text)) AND ( SELECT public.can_access_workspace(listing.workspace_id) AS is_workspace_member))))));
alter policy "Artikelgruppen anlegen" on public.catalog_product_groups with check (( SELECT public.can_access_workspace(catalog_product_groups.workspace_id) AS is_workspace_member));
alter policy "Eigene Inseratbilder lesen" on storage.objects using (((bucket_id = 'item-media'::text) AND (EXISTS ( SELECT 1
   FROM listings listing
  WHERE (((listing.workspace_id)::text = (storage.foldername(objects.name))[2]) AND ((listing.id)::text = (storage.foldername(objects.name))[3]) AND (objects.name ~ (((('^listings/'::text || (listing.workspace_id)::text) || '/'::text) || (listing.id)::text) || '/[0-9a-f-]+\.(jpg|jpeg|png|webp|gif|avif)$'::text)) AND ( SELECT public.can_access_workspace(listing.workspace_id) AS is_workspace_member))))));
alter policy "Eigene Inseratbilder löschen" on storage.objects using (((bucket_id = 'item-media'::text) AND (EXISTS ( SELECT 1
   FROM listings listing
  WHERE (((listing.workspace_id)::text = (storage.foldername(objects.name))[2]) AND ((listing.id)::text = (storage.foldername(objects.name))[3]) AND (objects.name ~ (((('^listings/'::text || (listing.workspace_id)::text) || '/'::text) || (listing.id)::text) || '/[0-9a-f-]+\.(jpg|jpeg|png|webp|gif|avif)$'::text)) AND ( SELECT public.can_access_workspace(listing.workspace_id) AS is_workspace_member))))));
alter policy "Artikelgruppen aendern" on public.catalog_product_groups using (( SELECT public.can_access_workspace(catalog_product_groups.workspace_id) AS is_workspace_member)) with check (( SELECT public.can_access_workspace(catalog_product_groups.workspace_id) AS is_workspace_member));
alter policy "Unternehmensdaten lesen" on public.workspace_company_profiles using (( SELECT public.can_access_workspace(workspace_company_profiles.workspace_id) AS is_workspace_member));
alter policy "Ausgabenkategorien lesen" on public.expense_categories using (( SELECT public.can_access_workspace(expense_categories.workspace_id) AS is_workspace_member));
alter policy "Inseratbilder ändern" on public.listing_images using (( SELECT public.can_access_workspace(listing_images.workspace_id) AS is_workspace_member)) with check (( SELECT public.can_access_workspace(listing_images.workspace_id) AS is_workspace_member));
alter policy "Artikelgruppen lesen" on public.catalog_product_groups using (( SELECT public.can_access_workspace(catalog_product_groups.workspace_id) AS is_workspace_member));
alter policy "Artikelgruppen loeschen" on public.catalog_product_groups using (( SELECT public.can_access_workspace(catalog_product_groups.workspace_id) AS is_workspace_member));

create function public.protect_expired_workspace_business()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_row jsonb; v_workspace_id uuid;
begin
  foreach v_row in array case tg_op when 'INSERT' then array[to_jsonb(new)] when 'DELETE' then array[to_jsonb(old)] else array[to_jsonb(old),to_jsonb(new)] end loop
    if tg_nargs=0 then v_workspace_id:=(v_row->>'workspace_id')::uuid;
    else execute format('select workspace_id from public.%I where id=$1',tg_argv[0]) into v_workspace_id using (v_row->>tg_argv[1])::uuid; end if;
    if v_workspace_id is not null and not public.workspace_access_is_valid(v_workspace_id) then
      raise exception 'Dein Zugang zu diesem Konto ist abgelaufen oder gesperrt' using errcode='42501'; end if;
  end loop;
  if tg_op='DELETE' then return old; end if; return new;
end;
$$;
revoke all on function public.protect_expired_workspace_business() from public,anon,authenticated,service_role;
create trigger "01_protect_workspace_access" before insert or update or delete on public.purchases for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.purchase_lines for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.purchase_costs for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.inventory_items for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.inventory_reconciliation_events for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.sales for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.sale_lines for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.sale_cost_entries for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.sale_line_lot_allocations for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.stock_lots for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.stock_movements for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.returns for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.invoices for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.shipping_orders for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.store_orders for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.bank_transactions for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.offline_purchase_entries for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.cash_wallet_sessions for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.catalog_products for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.catalog_product_media for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.purchase_receipt_requests for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.email_confirmations for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.market_research for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.activity_logs for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.invoice_items for each row execute function public.protect_expired_workspace_business('invoices','invoice_id');
create trigger "01_protect_workspace_access" before insert or update or delete on public.item_costs for each row execute function public.protect_expired_workspace_business('inventory_items','inventory_item_id');
create trigger "01_protect_workspace_access" before insert or update or delete on public.item_media for each row execute function public.protect_expired_workspace_business('inventory_items','inventory_item_id');
create trigger "01_protect_workspace_access" before insert or update or delete on public.store_order_items for each row execute function public.protect_expired_workspace_business('store_orders','store_order_id');
create trigger "01_protect_workspace_access" before insert or update or delete on public.research_comparables for each row execute function public.protect_expired_workspace_business('market_research','research_id');
create trigger "01_protect_workspace_access" before insert or update or delete on public.marketplace_account_entries for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.marketplace_account_sync_sources for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.ebay_order_snapshots for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.ebay_order_bookings for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.expenses for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.expense_recurring_rules for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.purchase_documents for each row execute function public.protect_expired_workspace_business();
create trigger "01_protect_workspace_access" before insert or update or delete on public.expense_documents for each row execute function public.protect_expired_workspace_business();

alter policy "Unternehmenslogos lesen" on storage.objects using (((bucket_id = 'company-assets'::text) AND (EXISTS ( SELECT 1
   FROM workspace_members member
  WHERE ((public.can_access_workspace(member.workspace_id) and member.user_id = ( SELECT auth.uid() AS uid)) AND ((member.workspace_id)::text = (storage.foldername(objects.name))[1]) AND is_company_logo_path(objects.name, member.workspace_id))))));
