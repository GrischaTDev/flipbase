# Vinted-Cloud: Warteschlange für Kontoaktionen

Alle Cloud-Aktionen eines Vinted-Kontos werden zuerst gespeichert und dann vom Marktplatz-Dienst
ausgeführt. Schema: `supabase/schemas/570_marketplace_account_actions.sql`, Ausführung:
`services/marketplace-worker/src/marketplace-account-action-runner.ts`.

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
