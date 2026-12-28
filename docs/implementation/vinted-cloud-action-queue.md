# Vinted-Cloud: Warteschlange für Kontoaktionen

Alle Cloud-Aktionen eines Vinted-Kontos werden zuerst gespeichert und dann vom Marktplatz-Dienst
ausgeführt.

Dateien unter `services/marketplace-worker/src/`:

- `marketplace-account-action-runner.ts`: Sitzung, Schreibfreigabe und Abschluss eines Auftrags
- `listing-`, `profile-`, `conversation-` und `shipping-account-actions.ts`: Aktionen je Thema
- `marketplace-account-action-reconciliation.ts`: lesende Nachprüfung unklarer Aktionen
- `listing-`, `message-`, `profile-` und `login-browser-actions.ts` sowie `account-import-browser-action.ts`:
  Argumente, Ausführung und Ergebnisprüfung in der Browsersitzung

Schemadateien unter `supabase/schemas/`:

- `566_marketplace_browser_dialogs.sql`: geöffnete Fenster für Einrichtung und Anmeldung
- `567_marketplace_browser_queue.sql`: gemeinsame Reihenfolge und Übergabe an den Dienst
- `570_marketplace_account_actions.sql`: Annahme, Rechte, Abruf und Abbruch
- `571_marketplace_account_action_execution.sql`: Übernahme, Schreibfreigabe, Abschluss und Nachprüfung
- `572_vinted_listing_state_checks.sql`: Statusprüfung frisch veröffentlichter Inserate
- `574_marketplace_browser_pool.sql`: Browserplätze und Grenzen

## Regeln

- Je Vinted-Konto und je Konto-IP läuft höchstens eine Sitzung. Verschiedene Konten arbeiten gleichzeitig, solange
  Plätze frei sind.
- Eine angenommene Aktion ist noch kein Erfolg bei Vinted. Preis, Bestand, Profil und Erfolgsmeldung ändern
  sich erst nach dem bestätigten Ergebnis.
- Hat ein Schreibversuch begonnen und ist sein Ausgang unklar, wird er nie automatisch wiederholt. Der Dienst
  prüft nur lesend nach. Bleibt es unklar, warten nur abhängige Änderungen am selben Artikel.
- Änderungen am selben Artikel laufen in der Reihenfolge ihrer Annahme (`resource_key`).
- Nutzeraktionen gehen vor automatischen Abgleichen. Nach fünf Minuten Wartezeit sind Abgleiche gleichrangig.
- Je Konto warten höchstens 50 direkte Aufträge. Weitere werden abgelehnt und nicht auf einem Nebenweg
  ausgeführt. Dieselbe Anfrage noch einmal liefert den vorhandenen Auftrag.
- Erledigte, fehlgeschlagene und abgebrochene Aufträge verlieren nach 30 Tagen ihre Inhalte. Eine kleine Quittung
  bleibt, damit dieselbe alte Anfrage nie ein zweites Mal läuft. Ungeklärte Aufträge bleiben bis zur Klärung.
- Rechte werden bei der Annahme und bei der Ausführung geprüft.
- Ein verspätetes Ergebnis wird nach einem Kontowechsel oder neueren Eingaben nicht übernommen.
- Anmeldung und Einrichtung starten nur, solange der Dialog geöffnet ist.

## Kapazität

Wirksam ist das kleinere von Hostlimit (`MARKETPLACE_BROWSER_MAX_CONCURRENT`) und Datenbanklimit
(`marketplace_browser_pool_settings.max_browsers`, 1 bis 8). Je Arbeitsbereich laufen höchstens zwei
Browser. Direkte Leseabrufe ohne Browser haben eigene Plätze (`max_direct_reads`). Bestätigt der Host seine
Kapazität nicht, startet kein neuer Browser. Eine Absenkung stoppt keine laufende Aktion.

Beim Start und Ende jeder Sitzung schreibt der Dienst `marketplace_browser_session_telemetry` mit gleichzeitigen
Sitzungen und Laufzeit, ohne persönliche Daten.
