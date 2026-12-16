-- Vorhandene Leserechte im Archiv erhalten und Änderungen an Verkaufsplattformen auf Inhaber und Administratoren begrenzen.
-- Die zusätzlichen Leseregeln werden in derselben Transaktion mit der Archivprüfung neu angelegt.
-- Die aufgeschobene Provisionszuordnung nur für belegte Kleinanzeigen-Verkäufe vormerken.
-- Migration unit 1: schema_changes
-- Transaction mode: transactional
-- Boundary reason: default

SET check_function_bodies = false;

DROP POLICY "Bereichsfreigabe des Teams" ON public.activity_logs;

DROP POLICY "Bereichsfreigabe des Teams" ON public.article_media_cleanup_jobs;

DROP POLICY "Bereichsfreigabe des Teams" ON public.bank_transactions;

DROP POLICY "Bereichsfreigabe des Teams" ON public.brands;

DROP POLICY "Bereichsfreigabe des Teams" ON public.carrier_configs;

DROP POLICY "Bereichsfreigabe des Teams" ON public.cash_wallet_sessions;

DROP POLICY "Bereichsfreigabe des Teams" ON public.catalog_product_groups;

DROP POLICY "Bereichsfreigabe des Teams" ON public.catalog_product_media;

DROP POLICY "Bereichsfreigabe des Teams" ON public.catalog_products;

DROP POLICY "Bereichsfreigabe des Teams" ON public.ebay_sale_reservations;

DROP POLICY "Bereichsfreigabe des Teams" ON public.email_confirmations;

DROP POLICY "Bereichsfreigabe des Teams" ON public.expense_categories;

DROP POLICY "Bereichsfreigabe des Teams" ON public.expense_documents;

DROP POLICY "Bereichsfreigabe des Teams" ON public.expense_recurring_rules;

DROP POLICY "Bereichsfreigabe des Teams" ON public.expenses;

DROP POLICY "Bereichsfreigabe des Teams" ON public.inventory_items;

DROP POLICY "Bereichsfreigabe des Teams" ON public.inventory_reconciliation_events;

DROP POLICY "Bereichsfreigabe des Teams" ON public.invoices;

DROP POLICY "Bereichsfreigabe des Teams" ON public.listing_images;

DROP POLICY "Bereichsfreigabe des Teams" ON public.listings;

DROP POLICY "Bereichsfreigabe des Teams" ON public.market_research;

DROP POLICY "Bereichsfreigabe des Teams" ON public.number_assignments;

DROP POLICY "Bereichsfreigabe des Teams" ON public.number_series;

DROP POLICY "Bereichsfreigabe des Teams" ON public.offline_purchase_entries;

DROP POLICY "Bereichsfreigabe des Teams" ON public.price_tracked_items;

DROP POLICY "Bereichsfreigabe des Teams" ON public.purchase_costs;

DROP POLICY "Bereichsfreigabe des Teams" ON public.purchase_documents;

DROP POLICY "Bereichsfreigabe des Teams" ON public.purchase_lines;

DROP POLICY "Bereichsfreigabe des Teams" ON public.purchase_package_capture_requests;

DROP POLICY "Bereichsfreigabe des Teams" ON public.purchase_receipt_requests;

DROP POLICY "Bereichsfreigabe des Teams" ON public.purchases;

DROP POLICY "Bereichsfreigabe des Teams" ON public.research_queries;

DROP POLICY "Freigabe für Verkaufsbuchungen" ON public.returns;

DROP POLICY "Freigabe für Verkaufsbuchungen" ON public.sale_booking_requests;

DROP POLICY "Freigabe für Verkaufsbuchungen" ON public.sale_corrections;

DROP POLICY "Freigabe für Verkaufsbuchungen" ON public.sale_cost_entries;

DROP POLICY "Bereichsfreigabe des Teams" ON public.sale_drafts;

DROP POLICY "Freigabe für Verkaufsbuchungen" ON public.sale_line_lot_allocations;

DROP POLICY "Freigabe für Verkaufsbuchungen" ON public.sale_lines;

DROP POLICY "Bereichsfreigabe des Teams" ON public.sale_platform_settings;

DROP POLICY "Freigabe für Verkaufsbuchungen" ON public.sales;

DROP POLICY "Bereichsfreigabe des Teams" ON public.sources;

DROP POLICY "Bereichsfreigabe des Teams" ON public.stock_lots;

DROP POLICY "Bereichsfreigabe des Teams" ON public.stock_movements;

DROP POLICY "Bereichsfreigabe des Teams" ON public.stock_removals;

DROP POLICY "Bereichsfreigabe des Teams" ON public.store_orders;

DROP POLICY "Bereichsfreigabe des Teams" ON public.store_settings;

DROP POLICY "Bereichsfreigabe des Teams" ON public.suppliers;

DROP POLICY "Bereichsfreigabe des Teams" ON public.tax_advisor_configs;

DROP POLICY "Bereichsfreigabe des Teams" ON public.vinted_sale_draft_sources;

DROP POLICY "Bereichsfreigabe des Teams" ON public.workspace_company_profiles;

CREATE OR REPLACE FUNCTION public.save_sale_platforms (
  p_workspace_id     uuid,
  p_platforms        jsonb,
  p_expected_version integer
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
declare v_row public.sale_platform_settings;
begin
  if (select auth.uid()) is null or not public.can_access_workspace(p_workspace_id)
    or not exists (select 1 from public.workspaces w where w.id=p_workspace_id and w.archived_at is null)
    or not exists (select 1 from public.workspace_members m where m.workspace_id=p_workspace_id
      and m.user_id=(select auth.uid()) and m.role in ('owner','admin'))
    then raise exception 'Keine Berechtigung zum Ändern der Verkaufsplattformen.' using errcode='42501'; end if;
  if p_expected_version is null or p_expected_version < 0 or not public.sale_platform_list_valid(p_platforms)
    then raise exception 'Ungültige Verkaufsplattformliste.' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id::text, 485));
  select * into v_row from public.sale_platform_settings where workspace_id=p_workspace_id for update;
  if coalesce(v_row.version,0) <> p_expected_version
    then raise exception 'Die Plattformliste wurde inzwischen geändert. Bitte neu laden.' using errcode='40001'; end if;
  if v_row.id is null then
    insert into public.sale_platform_settings(workspace_id,platforms) values(p_workspace_id,p_platforms) returning * into v_row;
  else
    -- Kennungen dürfen beim Umbenennen/Sortieren nicht verschwinden: alte Verkäufe behalten ihren Bezug.
    if exists (select 1 from jsonb_array_elements(v_row.platforms) old_entry
      where not exists (select 1 from jsonb_array_elements(p_platforms) new_entry where new_entry->>'value'=old_entry->>'value'))
      then raise exception 'Vorhandene Verkaufsplattformen müssen erhalten bleiben.' using errcode='22023'; end if;
    update public.sale_platform_settings set platforms=p_platforms,version=version+1 where id=v_row.id returning * into v_row;
  end if;
  return jsonb_build_object('platforms',v_row.platforms,'version',v_row.version);
end;
$function$;

CREATE POLICY "Bereichsfreigabe des Teams" ON public.activity_logs
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'management'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.article_media_cleanup_jobs
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.bank_transactions
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'finance'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.brands
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.carrier_configs
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'management'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.cash_wallet_sessions
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'finance'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.catalog_product_groups
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.catalog_product_media
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.catalog_products
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.ebay_sale_reservations
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.email_confirmations
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'management'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.expense_categories
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'finance'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.expense_documents
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'finance'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.expense_recurring_rules
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'finance'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.expenses
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'finance'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.inventory_items
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.inventory_reconciliation_events
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.invoices
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'finance'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.listing_images
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.listings
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.market_research
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'management'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.number_assignments
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'management'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.number_series
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'management'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.offline_purchase_entries
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.price_tracked_items
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'management'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.purchase_costs
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.purchase_documents
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.purchase_lines
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.purchase_package_capture_requests
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.purchase_receipt_requests
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.purchases
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.research_queries
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'management'::text)));

CREATE POLICY "Freigabe für Verkaufsbuchungen" ON public.returns
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text) OR public.team_has_permission(workspace_id, 'finance'::text)));

CREATE POLICY "Freigabe für Verkaufsbuchungen" ON public.sale_booking_requests
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text) OR public.team_has_permission(workspace_id, 'finance'::text)));

CREATE POLICY "Freigabe für Verkaufsbuchungen" ON public.sale_corrections
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text) OR public.team_has_permission(workspace_id, 'finance'::text)));

CREATE POLICY "Freigabe für Verkaufsbuchungen" ON public.sale_cost_entries
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text) OR public.team_has_permission(workspace_id, 'finance'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.sale_drafts
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Freigabe für Verkaufsbuchungen" ON public.sale_line_lot_allocations
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text) OR public.team_has_permission(workspace_id, 'finance'::text)));

CREATE POLICY "Freigabe für Verkaufsbuchungen" ON public.sale_lines
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text) OR public.team_has_permission(workspace_id, 'finance'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.sale_platform_settings
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'management'::text)));

CREATE POLICY "Freigabe für Verkaufsbuchungen" ON public.sales
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text) OR public.team_has_permission(workspace_id, 'finance'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.sources
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.stock_lots
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.stock_movements
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.stock_removals
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.store_orders
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.store_settings
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'management'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.suppliers
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.tax_advisor_configs
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'finance'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.vinted_sale_draft_sources
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'inventory'::text)));

CREATE POLICY "Bereichsfreigabe des Teams" ON public.workspace_company_profiles
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((public.team_can_read_settings(workspace_id) OR public.team_has_permission(workspace_id, 'management'::text)));

DROP TRIGGER match_classified_team_sale ON public.sales;

CREATE CONSTRAINT TRIGGER match_classified_team_sale
  AFTER INSERT ON public.sales DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (new.platform = 'kleinanzeigen'::text AND new.external_listing_id IS NOT NULL AND new.voided_at IS NULL)
  EXECUTE FUNCTION public.match_classified_team_sale();

ALTER POLICY "Verkaufsplattformen ändern" ON public.sale_platform_settings
  USING ((( SELECT public.can_access_workspace(sale_platform_settings.workspace_id) AS can_access_workspace) AND (EXISTS ( SELECT 1
   FROM public.workspaces w
  WHERE ((w.id = sale_platform_settings.workspace_id) AND (w.archived_at IS NULL)))) AND (EXISTS ( SELECT 1
   FROM public.workspace_members m
  WHERE ((m.workspace_id = sale_platform_settings.workspace_id) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND (m.role = ANY (ARRAY['owner'::text, 'admin'::text])))))));

ALTER POLICY "Verkaufsplattformen ändern" ON public.sale_platform_settings WITH
  CHECK ((( SELECT public.can_access_workspace(sale_platform_settings.workspace_id) AS can_access_workspace) AND (EXISTS ( SELECT 1
   FROM public.workspaces w
  WHERE ((w.id = sale_platform_settings.workspace_id) AND (w.archived_at IS NULL)))) AND (EXISTS ( SELECT 1
   FROM public.workspace_members m
  WHERE ((m.workspace_id = sale_platform_settings.workspace_id) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND (m.role = ANY (ARRAY['owner'::text, 'admin'::text])))))));

ALTER POLICY "Verkaufsplattformen anlegen" ON public.sale_platform_settings WITH
  CHECK ((( SELECT public.can_access_workspace(sale_platform_settings.workspace_id) AS can_access_workspace) AND (EXISTS ( SELECT 1
   FROM public.workspaces w
  WHERE ((w.id = sale_platform_settings.workspace_id) AND (w.archived_at IS NULL)))) AND (EXISTS ( SELECT 1
   FROM public.workspace_members m
  WHERE ((m.workspace_id = sale_platform_settings.workspace_id) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND (m.role = ANY (ARRAY['owner'::text, 'admin'::text])))))));
