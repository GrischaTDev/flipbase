-- Zweck: Beschreibungstexte der Datenbank an die Schemadateien angleichen.
-- Betroffen sind ausschließlich Kommentare an neun Tabellen, drei Spalten und drei Funktionen.
-- Keine Änderung an Daten, Funktionen oder Rechten.

comment on column public.marketplace_listing_jobs.relist_entry_id is
  'Stabile Flipbase-Karte eines Relists; Anbieterkennungen wechseln erst mit belegter Veröffentlichung. Ältere Aufträge werden im normalen Ablauf gebunden.';
comment on column public.sniper_queries.coverage_status is
  'Begrenzte Abrufbeobachtung, keine Aussage über den vollständigen Marktplatzbestand.';
comment on column public.sniper_queries.poll_interval_ms is
  'Gewünschter Mindestabstand; tatsächliche Abrufe hängen vom gemeinsamen Budget und Marktplatzzugang ab.';
comment on function public.delete_unused_article(uuid,text,uuid) is
  'Löscht ausschließlich unbenutzte Artikel und merkt private Bilder transaktional vor.';
comment on function public.set_catalog_product_archived(uuid,uuid,boolean) is
  'Reversible Archivmetadaten ohne Änderung von Lagerbestand und Buchungen.';
comment on function public.set_inventory_item_archived(uuid,uuid,boolean) is
  'Reversible Archivmetadaten für eindeutig geklärte Einzelartikel ohne Änderung von Bestand, Verkauf oder Buchungen.';
comment on table public.article_media_cleanup_jobs is
  'Nach einem erlaubten Artikellöschen ausstehende private Bilddateien.';
comment on table public.kleinanzeigen_connections is
  'Eigene Kleinanzeigen-Konten; Kontingent nur aus den offiziellen Kontoeinstellungen, niemals aus aktiven Inseraten.';
comment on table public.kleinanzeigen_form_schemas is
  'Aus dem gebundenen Browserprofil gelesene Kleinanzeigen-Felder mit Inhaltsrevision und Beobachtungszeit; keine Cookies oder Installationssecrets.';
comment on table public.kleinanzeigen_local_grants is
  'Versteckte Hashes lokaler Kleinanzeigen-Freigaben; niemals Cookies oder Rohsecrets. Lesen und Veröffentlichen sind getrennt.';
comment on table public.kleinanzeigen_publications is
  'Letzte vollständig bestätigte eigene Inserate; Abwesenheit bedeutet nicht verfügbar und niemals verkauft.';
comment on table public.kleinanzeigen_sync_entries is
  'Verborgene Vormerkung einzelner Anbieteranzeigen; erst ein bestätigter Gesamtlauf verändert den Bestand.';
comment on table public.kleinanzeigen_sync_runs is
  'Kontogebundene Abgleichsläufe mit exklusiver Lease und geschlossener Cursorfolge; keine Teilübernahme.';
comment on table public.marketplace_cloud_message_permissions is
  'Technische Versandbindung an den Nutzer, die verifizierte Kontoverbindung und deren Browserprofil.';
comment on table public.sniper_query_matches is
  'Bestätigte Filterzuordnungen eines einmalig gespeicherten Artikels; historische Herkunft und Favoriten bleiben unabhängig erhalten.';
