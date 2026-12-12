# Phase 1: Tests und Pipeline

Stand: 11. Dezember 2026. Grundlage sind die [Startwerte](baseline-2026-12-11.md),
der [Testleitfaden](../testing/test-guide.md) und die
[Schutzliste](../testing/protected-flows.md).

## Befund

- Geschrieben sind 302 Browsertests, ausgeführt werden **722 Fälle**, weil viele
  Tests für mehrere Breiten und Farbschemata wiederholt werden.
- Reine Layoutdateien stellen davon 229 Fälle: `responsive-admin-layout` (145),
  `settings-layout` (51), `admin-layout` (22) und `pwa-mobile-layout` (11).
  `settings-layout` enthält zugleich den Stripe-Checkout-Fall der Schutzliste.
- Breiter PR-Lauf vom 8. Dezember (25 Minuten): 16 Browser-Jobs mit zusammen
  45 Minuten Testzeit, aber rund 56 Minuten Vorbereitung. Jeder Job installiert
  Abhängigkeiten und Chromium, startet bei Bedarf die lokale Supabase (etwa
  2 Minuten) und übersetzt die App über `ng serve` neu.
- Jeder Browser-Job testet mit einem einzigen Browserfenster (`workers: 1`),
  obwohl der öffentliche Runner 4 Kerne hat. Die UI-Dateien mit eigenem Mock
  werden in Gruppen zu zwei Dateien verteilt; 17 Dateien ergeben 9 Jobs.
- Jede Änderung an `package.json` oder an den CI-Skripten startet die komplette
  Testsuite, auch wenn nur ein npm-Skript dazukommt.
- Langsamste Einzelfälle: 17–29 Sekunden (Kontenbewertungen, Label-Bibliothek,
  Relisting-Vorlage, Aktionsübersicht).

## Maßnahmen A: Pipeline (ohne Verlust an Absicherung)

| Nr. | Maßnahme                                                                                                         | Erwartung                                   |
| --- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| A1  | UI-Dateien mit Mock (ohne Datenbank) mit 2–3 Browserfenstern je Job und 6 statt 2 Dateien je Job                 | 17 Dateien: 3 statt 9 Jobs                  |
| A2  | Datenbank-Browserdateien: höchstens 3–4 Jobs; mehr Fenster je Job nur, wo Tests nachweislich eigene Daten nutzen | weniger Vorbereitung, gleiche Fälle         |
| A3  | App einmal bauen und an alle Browser-Jobs weitergeben statt `ng serve` in jedem Job                              | Übersetzung entfällt pro Job                |
| A4  | Lokale Supabase im CI ohne ungenutzte Dienste starten (`supabase start -x …`)                                    | schnellerer Start, weniger Speicher         |
| A5  | Nur geänderte npm-Skripte in `package.json` lösen keine komplette Anwendungssuite mehr aus                       | kleine Werkzeug-PRs bleiben klein           |
| A6  | `cleanup:check` vergleicht die Änderungen des PR statt des ganzen Stands                                         | keine fremden Fehlschläge durch alte Zweige |

Jede Maßnahme wird einzeln gemessen. Was keine Zeit spart oder Tests wackelig
macht, wird zurückgenommen.

### Umsetzung Block A (12. Dezember 2026)

| Nr. | Stand                                                                                                                                                                                                                                                                                                                                                                           |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A0  | Neu gefunden: `playwright install --with-deps` hing in langsamen Jobs 8–15 Minuten am Ubuntu-Paketspiegel. Es fehlten nur CJK-Zusatzschriften. `scripts/install-ci-browsers.mjs` lädt den Browser, prüft einen echten Start und ruft apt nur noch auf, wenn der Start scheitert (dann mit Wiederholungen und 20-s-Zeitlimit). Chromium-Jobs nutzen die kleinere Headless-Shell. |
| A1  | Umgesetzt: bis zu sechs UI-Dateien je Job, drei Browserfenster je Job. 17 UI-Dateien laufen in 3 statt 9 Jobs.                                                                                                                                                                                                                                                                  |
| A2  | Unverändert: Datenbank-Browsertests teilen eine lokale Datenbank. Mehr Fenster erst, wenn die Tests nachweislich eigene Daten nutzen (Teil von Block B).                                                                                                                                                                                                                        |
| A3  | Zurückgestellt: Ein vorgelagerter Baujob verlängert den kritischen Pfad um 2–3 Minuten. Nach A0 und A1 bleiben weniger Jobs, die `ng serve` (40–60 s) tragen. Neu bewerten, wenn die CI-Messung danach noch Startzeit zeigt.                                                                                                                                                    |
| A4  | Umgesetzt: `supabase start -x imgproxy,logflare,vector,supavisor` in Datenbank- und Browserjobs, wie bereits im Marktplatz-Datenbank-Workflow.                                                                                                                                                                                                                                  |
| A5  | Zurückgestellt: Reine Skriptänderungen in `package.json` sind selten; Abhängigkeitsänderungen brauchen weiterhin den vollen Lauf. Der Aufwand eines Inhaltsvergleichs lohnt sich derzeit nicht.                                                                                                                                                                                 |
| A6  | Umgesetzt: `cleanup:check` vergleicht im CI mit dem PR-Basis-Commit, lokal mit dem gemeinsamen Vorfahren von `origin/master`. Bestehende Altlasten in geänderten Dateien zählen nicht, nur neu hinzugekommene.                                                                                                                                                                  |

## Maßnahmen B: Browsertests ausdünnen (Freigabe nötig)

| Nr. | Maßnahme                                                                                                                                                                                                         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1  | Layoutdateien auf eine Desktop- und eine Mobilprüfung je Seite verkleinern. Rollen und Maße der Controls prüft der Vertragstest der Shared Component. Den Stripe-Checkout-Fall in eine eigene Datei verschieben. |
| B2  | Parametrisierte Marktplatzfälle (Breite × Farbschema) auf eine Kombination begrenzen, außer das Verhalten unterscheidet sich (z. B. mobiler Drawer).                                                             |
| B3  | Die 40 Dateien mit Style- oder Positionsprüfungen einzeln durchgehen: Prüfung entfernen, wenn eine Shared Component sie abdeckt, sonst begründet behalten.                                                       |
| B4  | Doppelte Unit-Tests nicht pauschal, sondern bereichsweise in den späteren Phasen bereinigen.                                                                                                                     |

Schätzung, nicht gemessen: Mit A und B sinkt die Zahl der Browserfälle von 722
auf etwa 250–300, und ein breiter PR braucht eher 12 als 25 Minuten. Die
Schutzliste bleibt vollständig abgedeckt.
