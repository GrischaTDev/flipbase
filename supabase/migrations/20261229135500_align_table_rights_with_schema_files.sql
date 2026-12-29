-- Zweck: Rechte von sieben Tabellen und vier Zählern (Sequenzen) an die Schemadateien angleichen.
-- Erzeugte Migrationen hatten entzogene Rechte nicht übernommen.
-- Betroffen: ausschließlich Tabellen- und Sequenzrechte. App und Dienste nutzen keines der entzogenen
-- Rechte; Zugriffsregeln (RLS), Daten und Funktionen bleiben unverändert.

-- Nutzer lesen nur, geschrieben wird über den Server beziehungsweise geprüfte Funktionen.
revoke all on public.beta_discord_links from public,anon,authenticated;
grant select on public.beta_discord_links to authenticated;
revoke all on public.purchase_package_capture_requests from public,anon,authenticated,service_role;
grant select on public.purchase_package_capture_requests to authenticated;

-- Nutzer ändern nur ihre Auswahl, nicht die Zuordnung zu Person oder Konto.
-- Der Entzug auf Tabellenebene löscht auch die Spaltenrechte, deshalb folgen sie erneut.
revoke all on public.marketplace_user_settings from public,anon,authenticated;
grant select,insert on public.marketplace_user_settings to authenticated;
grant update(vinted,ebay,kleinanzeigen) on public.marketplace_user_settings to authenticated;

-- Nur Lesen und Schreiben, kein Leeren oder Verwalten der Tabelle.
revoke all on public.catalog_product_groups from public,anon,authenticated;
grant select,insert,update,delete on public.catalog_product_groups to authenticated;
revoke all on public.marketplace_listing_favorite_discounts from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.marketplace_listing_favorite_discounts to service_role;

-- Bilder verwaltet nur der angemeldete Nutzer; Dienste gehen über geprüfte Funktionen.
revoke all on public.listing_images from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.listing_images to authenticated;
revoke all on public.catalog_product_media from service_role;

-- Zähler vergibt nur der Server.
revoke all on sequence public.account_subscription_credit_grants_id_seq from public,anon,authenticated;
revoke update on sequence public.cloud_beta_subscriptions_id_seq from service_role;
