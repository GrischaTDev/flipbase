-- Zweck: Ausführungsrechte von 23 Funktionen an die Schemadateien angleichen. Dort sind sie seit
-- jeher entzogen, die damals erzeugten Migrationen hatten das nicht übernommen.
-- Betroffen: ausschließlich Rechte interner Hilfs- und Triggerfunktionen für Einkauf, Ausgaben, Feed,
-- Inserate und Cloud-Fenster. Trigger laufen ohne Ausführungsrecht des Nutzers weiter; Aufrufe der App
-- (Paketinhalte erfassen, Auftragsübersicht) behalten ihr Recht.
-- Keine Änderung an Tabellen, Daten oder Funktionsinhalten.

-- Nur für angemeldete Nutzer
revoke all on function public.capture_purchase_package_contents(uuid,uuid,jsonb,uuid) from service_role;
revoke all on function public.marketplace_read_action_overview(uuid,uuid) from service_role;

-- Nur für den Server
revoke all on function public.enforce_sniper_watchlist_limit() from public,anon,authenticated;
revoke all on function public.guard_sniper_search_filter_ingestion() from public,anon,authenticated;
revoke all on function public.stamp_sniper_filter_revision() from public,anon,authenticated;
revoke all on function public.normalize_sniper_keyword(text) from public,anon,authenticated;
revoke all on function public.sniper_title_contains_keyword(text,text) from public,anon,authenticated;
revoke all on function public.record_sniper_search_filter_failure(uuid,integer,integer,text,timestamptz,text,text,integer,text) from public,anon,authenticated;
revoke all on function public.marketplace_import_new_publication_after_sync() from public,anon,authenticated;
revoke all on function public.marketplace_prevent_unresolved_browser_delete() from public,anon,authenticated;
revoke all on function public.marketplace_revoke_live_browsers_on_pause() from public,anon,authenticated;

-- Nur innerhalb der Datenbank
revoke all on function public.expense_audit_values(public.expenses) from public,anon,authenticated,service_role;
revoke all on function public.expense_recurring_rule_audit_values(public.expense_recurring_rules) from public,anon,authenticated,service_role;
revoke all on function public.log_expense_event() from public,anon,authenticated,service_role;
revoke all on function public.log_expense_recurring_rule_event() from public,anon,authenticated,service_role;
revoke all on function public.log_expense_document_event() from public,anon,authenticated,service_role;
revoke all on function public.purchase_has_open_prices(uuid,uuid) from public,anon,authenticated,service_role;
revoke all on function public.prevent_open_price_purchase_stock_transfer() from public,anon,authenticated,service_role;
revoke all on function public.guard_package_sale_cost() from public,anon,authenticated,service_role;
revoke all on function public.guard_purchase_package_inventory() from public,anon,authenticated,service_role;
revoke all on function public.guard_purchase_package_line() from public,anon,authenticated,service_role;
revoke all on function public.guard_purchase_package_lot() from public,anon,authenticated,service_role;
revoke all on function public.touch_listing_updated_at() from public,anon,authenticated,service_role;
