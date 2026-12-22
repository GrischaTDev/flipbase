# Vinted-Monitor

Die Route `/marketplaces/vinted/monitor` setzt den Vinted-Zugang des Arbeitsbereichs voraus. Einzelne Vinted-Konten müssen für die EU-Zahlen nicht ausgewählt sein.

## Daten und Grenzen

- Die [DSA-Transparenzdatenbank der EU-Kommission](https://transparency.dsa.ec.europa.eu/explore-data/download?platform_id=40) liefert tägliche Archive für Vinted UAB. Maßgeblich sind die im ZIP enthaltenen, eindeutig identifizierten Datensätze. Der Zähler der Downloadseite kann abweichen. Eine doppelte UUID, unbekannte Plattform oder Lücke bricht den Import vor dem Schreiben ab.
- Die Zeitreihe folgt dem Eingangstag. Sperren zählen `DECISION_ACCOUNT_TERMINATED`, Angebotslöschungen die Kombination aus `DECISION_VISIBILITY_CONTENT_REMOVED` und `CONTENT_TYPE_PRODUCT`. Beide können in derselben Meldung vorkommen. Für die Vollautomatik zählt `AUTOMATED_DECISION_FULLY`, getrennt für alle Meldungen und Kontobeendigungen. Die Kategorie mit den meisten Kontobeendigungen ist der häufigste Sperrgrund.
- Der mitgelieferte Stand deckt den 22.11. bis 21.12.2026 ab. Korrigierte und neue Tageswerte haben Vorrang. Die Einordnung vergleicht Sperrmeldungen mit dem Tagesmittel aus 21 zusammenhängenden Tagen einschließlich des gewählten Eingangstags. Bei weniger Daten entfällt die Einordnung. Die gestrichelte Linie zeigt dieses Mittel auch bei anderer Diagrammdauer. Die Prozentwerte unter den beiden Kennzahlen beziehen sich auf den jeweiligen Vortag. Fehlende Tage bleiben offen. Die Statusgrenzen von Flipbase sind keine Vorhersage.
- Diagramm und offene Tabelle zeigen standardmäßig 21 Tage, wahlweise 7, 14 oder 30. Die Legende schaltet einzelne Reihen um. Die Auswahl eines Tages aktualisiert alle vier Kennzahlen und den Sperrtrend. Der Monitor liest und schreibt keine Störungsmeldungen mehr.
- Unter „Statistik“ zeigt „Reichweite“ das ausgewählte Konto oder alle eigenen Vinted-Konten. „Verkaufsanalyse“ umfasst immer alle Vinted-Konten des Arbeitsbereichs. Verkaufs- und Favoritenwerte sind nur für Inhaber und Admins des eigenen Arbeitsbereichs abrufbar. Die Aktivität zählt Transaktionen und erfasste Favoritenereignisse nach Berliner Uhrzeit. Der Markenvergleich benötigt zuordenbare Artikel. Bestätigte Publikationen liefern Kategorien, Erstdatum und die Basis der Sieben-Tage-Quote. Nur belegte Einzelpreise in Euro zählen zum Durchschnitt. Die Auswertung zeigt maximal 800 Gruppen. Ein unvollständiger Import kann die Quote unterschätzen.

## Einmalige Servereinrichtung

1. Die Migration mit dem normalen Release ausrollen. Auf dem Importhost werden Python ab 3.10, `psql`, HTTPS-Zugriff auf die EU-Datenbank und eine geschützte PostgreSQL-Verbindung benötigt.
2. `deploy/import-vinted-dsa.py` als `/opt/flipbase/import-vinted-dsa.py` installieren. Die beiden Units `deploy/flipbase-vinted-dsa.service` und `deploy/flipbase-vinted-dsa.timer` in `/etc/systemd/system/` installieren.
3. Eine nur für root lesbare Datei `/etc/flipbase/vinted-dsa.pg_service.conf` mit Abschnitt `[flipbase_dsa]` anlegen. Der Datenbankzugang benötigt nur Leserecht und Insert/Update auf `public.vinted_dsa_days`, Sequenznutzung und entsprechende RLS-Rechte. Die Migration erlaubt den Import über die serverseitige Service-Rolle. Zugangsdaten ausschließlich auf dem Server halten.
4. Über `PGSERVICEFILE=/etc/flipbase/vinted-dsa.pg_service.conf python3 -B /opt/flipbase/import-vinted-dsa.py --write --days 30` die erste Serie laden. Dieser Lauf schließt auch spätere Lücken bis 30 Tage. Ohne `--write` gibt das Programm nur die Tagesaggregate als JSON aus.
5. Mit `systemctl daemon-reload` und `systemctl enable --now flipbase-vinted-dsa.timer` den täglichen Abruf um 08:15 Uhr Berliner Zeit aktivieren. Das ist der gewählte Abrufzeitpunkt. Die EU garantiert dafür keine Verfügbarkeit. Bei Fehlern folgen bis zu drei stündliche Wiederholungen. Die zwei neuesten veröffentlichten Archive werden täglich neu berechnet.

Unter `journalctl -u flipbase-vinted-dsa.service` stehen die verarbeiteten Eingangstage und Mengen. Bei Problemen den Timer deaktivieren und den letzten Datenstand erhalten. Ein Neustart des Frontends ist nach einem Import unnötig.

## Lokale Prüfung

- `python -B deploy/test_vinted_dsa.py` prüft Archivstruktur, Überschneidungen und ungültige Daten offline.
- `supabase/tests/vinted-monitor.test.sql` prüft Zugriffe, Rückmeldungen, Verfallszeit, Stornos, Preise und Abverkauf in einer zurückgerollten Transaktion.
- `vinted-monitor.spec.ts` und der Monitor-Fall in `e2e/vinted-workspace-ui.spec.ts` prüfen Kennzahlen, Navigation, Diagrammwechsel, den Wegfall der Rückmeldungen und die Trennung von EU- und Arbeitsbereichsdaten.
