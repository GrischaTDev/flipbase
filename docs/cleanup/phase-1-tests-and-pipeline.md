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
