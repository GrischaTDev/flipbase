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

### Umsetzung Block B (12. Dezember 2026)

Regel für Varianten: höchstens eine Telefon- und eine Desktopvariante je Ablauf;
das Farbschema wechselt zwischen beiden. Mehr Varianten nur, wenn die Breite
einen eigenen Ablauf auslöst (z. B. KI-Hintergrund: 320 px wiederholt die
Erkennung, 1280 px prüft einen verzerrten Ausschnitt).

| Nr. | Stand                                                                                                                                                                                                                                                                                                         |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1  | Umgesetzt: Stripe-Abläufe (Tarifwahl, Buchung, Rückkehr, Verwaltung, Paketwechsel, Credits, Kündigung) stehen in `subscription-checkout.spec.ts`. Einstellungsseiten prüfen Struktur und AXE einmal bei 1280 px; Seitenüberlauf auf dem Telefon prüft `responsive-admin-layout` einmal je Route bei 390 px.   |
| B2  | Umgesetzt in Vinted-Profil, Kontokacheln, Aktionsübersicht, Favoritennachrichten, Postfach, Übertragung, Entwürfe, Verhandlung, Verkäufe, Finanzen und Bankzuordnung. Varianten stehen jetzt direkt im Test statt in einer Filterliste; 36 Einträge der Liste `representativeBrowserFamilies` sind entfallen. |
| B3  | Verschoben in Phase 5 und 7: Die Style- und Positionsprüfungen hängen an Theme-Variablen und Shared Components, die dort ohnehin umgebaut werden. Sie werden dabei durch Vertragstests der Shared Components ersetzt, statt jetzt zweimal angepasst zu werden.                                                |
| B4  | Unverändert: doppelte Unit-Tests werden bereichsweise in den späteren Phasen bereinigt.                                                                                                                                                                                                                       |

Ergebnis: 722 → 533 Browserfälle insgesamt (vollständige manuelle Regression);
bei einem vollen UI-Lauf 332 → 244 ausgewählte Fälle. Die Schutzliste bleibt
vollständig abgedeckt.

## Abschluss am 14. Dezember 2026

Nach der Übernahme der neuen Funktionen und dem Umbau der Shared Components
hat die zweite Runde die offenen Fälle aus B3 und B4 geprüft. Die Angaben
vom 12. Dezember oben sind der damalige Zwischenstand.

| Messung                                                       | Vor dieser Runde (`073f242a`) | Nach dieser Runde |
| ------------------------------------------------------------- | ----------------------------: | ----------------: |
| Reguläre Chromium-Fälle mit allen Varianten                   |                           564 |               494 |
| Ausgewählte Fälle bei Änderung aller regulären Browserdateien |                           489 |               434 |
| Davon mit lokaler Datenbank                                   |                           203 |               140 |
| Davon mit nachgestellten Diensten                             |                           286 |               294 |
| Browserjobs für diesen Cleanup-Zweig                          |                            14 |                 8 |
| Davon mit lokaler Datenbank                                   |                            10 |                 3 |
| Testdeklarationen in `src` nach Quelltextzählung              |                         5.828 |             5.792 |
| Zeilen Testcode in `src`                                      |                       148.824 |           147.716 |

Der reguläre Gesamtlauf enthält gegenüber den 722 Fällen vom 11. Dezember
228 weniger (31,6 %). Zwischen den Messungen kamen neue Funktionen und Tests
hinzu. Die separate Produktions-PWA, Worker und Erweiterungen zählen hier
nicht mit. Fallzahlen ergeben sich aus Playwright-Auflistungen. Sie sind
weder Laufzeiten noch Ausführungsergebnisse.

### Pipeline und Browserauswahl

- **A0, A1 und A2.** Der Browserinstaller ist in der vollständigen und der
  gezielten Workflowprüfung registriert. Die eBay-Oberfläche und der Deal-Monitor
  haben eigene Testdaten. Der echte eBay-Import bleibt im Datenbanklauf.
  Je sechs UI-Dateien bzw. 16 Backenddateien berechnet die Auswahl eine Gruppe.
  Playwright verteilt dann die Fälle. Im Cleanup-PR laufen 45, 44 und 51 Fälle
  mit jeweils einem Browserfenster je Datenbank. Die fünf UI-Gruppen prüfen
  74 und viermal 55 Fälle. Die Auflistung aller acht Teilgruppen ergibt genau
  dieselben 434 eindeutigen Fälle wie die ungeteilte Auswahl. Die 30-Minuten-Grenze
  und die Prüfungen auf leere oder doppelte Gruppen bleiben bestehen.
- **A3 und A4.** Die App startet weiter je Browserjob. Ein zusätzlicher
  vorgeschalteter Bau und die Verteilung seiner Artefakte entfallen. Die
  Entscheidung für getrennte Vorschauen bleibt bestehen, solange Messungen
  keinen Zeitvorteil für einen gemeinsamen Bau belegen. Die Datenbankjobs
  lassen weiterhin ungenutzte Dienste aus.
- **A5 und A6.** Neue, bisher unreferenzierte lokale npm-Befehle lösen
  Qualität und Workflowverträge aus. Änderungen bestehender Skripte oder
  Abhängigkeiten und unklare Vergleiche behalten die umfassende Auswahl.
  Die Aufräumprüfung gegen die PR-Basis berücksichtigt auch lokal gelöschte
  Dateien vor dem Staging.
- **Gemeinsame Prüfungen.** Die Qualitätsprüfung untersucht die Vorlagen
  einmal, einschließlich `@switch`. Die Tests der Referenzbibliothek laufen
  in der regulären Unit-Matrix, ihr SQL-Test bleibt isoliert. Der zusätzliche
  Integrationslauf mit Quellarchiv und installierten Abhängigkeiten lässt
  sich im Workflow „Reference library“ bei Bedarf manuell auslösen.

### Durchsicht der 42 Browserdateien mit Stil- oder Positionsmessungen

Die Kennzahl erkennt auch Messungen, die belegen, ob man ein Menü erreichen,
eine Auswahl bedienen oder ein Dokument drucken kann. Die folgende Übersicht
gruppiert die Entscheidungen je Datei. Die Namen beziehen sich auf `e2e/*.spec.ts`.

| Dateien                                                                                                             | Entscheidung                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `admin-accent`, `compact-controls`, `settings-layout`, `sidebar-navigation`                                         | Die ersten beiden Dateien entfallen. Primärfarbe, Schrift und Trefferfläche prüft der vorhandene Control-Test mit Maus und Touch. Die Navigation behält aktive Links, Fokus und Demo-Badge. Die neun Einstellungsseiten prüfen im selben Besuch 1280 und 390 px.            |
| `admin-layout`, `responsive-admin-layout`, `dashboard-design`, `typography`                                         | Wiederholte Seitenaufrufe und feste Detailmaße ohne eigenen Fehlerfall entfallen. Erhalten bleiben Breitenwechsel, Tabellenüberlauf, echte Schriftladung, Lesbarkeit und AXE.                                                                                               |
| `article-workspace`, `article-form-controls`, `article-stock-removal`, `inventory-archive-columns`, `table-sorting` | Kein Umweg über den Einkauf zum Vergleich zweier gemeinsamer Seitenköpfe. Listen- und Kartenaktionen, Spezialfelder, Freiraum für Eingaben, Überlagerungen und abgeschnittene Artikelnamen bleiben. Die Reihenfolge gemeinsamer Tabellenelemente prüft der Komponententest. |
| `account-settings`, `date-picker-layer`, `layout-overlays`, `purchase-dropdown-layer`, `purchase-entry`             | Dialoge, Kalender und Auswahllisten müssen im sichtbaren Bereich und vor anderen Ebenen bedienbar bleiben.                                                                                                                                                                  |
| `purchase-header-polish`, `purchase-profitability`, `product-editor-storefront`, `product-integration`              | Getrennte Prüfungen für Kopfbereich, Papieransicht, Bildzuschnitt und Löschflächen. Der Standardbutton deckt diese Situationen nicht ab.                                                                                                                                    |
| `community-support`, `deal-monitor`, `marketplace-overview`, `marketplace-accounts`, `kleinanzeigen-accounts`       | Überzählige Farb- und Breitenkombinationen entfallen beim Monitor und der Übersicht. Chat, geteilte Listen, eingebettete Tabellen, Bildvorschau und stabile Aktionen während einer Übertragung bleiben.                                                                     |
| `subscription-checkout`                                                                                             | Eine Telefonbreite sowie zwei- und vierspaltige Tarifkarten. Der gemeinsame Effekt braucht keine wiederholte Bewegungsmessung pro Credit-Paket. Pause, reduzierte Bewegung, Radar, stabile Buchungsaktionen und alle Vertragsabläufe bleiben.                               |
| `pwa-install-device`, `pwa-mobile-layout`, `pwa-production`                                                         | Installationshinweis, Gerätegrenzen, Startbild und Update liegen außerhalb des normalen Formularvertrags.                                                                                                                                                                   |
| `vinted-account-grid`, `vinted-action-overview`, `vinted-workspace-ui`, `vinted-profile`                            | Fokus, erreichbare Aktionen, mobile Dialoge, Bewegungspräferenz, Kontrast und stabile Profilbereiche behalten.                                                                                                                                                              |
| `vinted-inbox-experience`, `vinted-negotiation`, `vinted-kleinanzeigen-transfer`                                    | Nachrichtenrichtung, Angebotszuordnung und mehrzeilige Übertragungshinweise müssen sichtbar bleiben.                                                                                                                                                                        |
| `vinted-listing-drafts`, `vinted-listing-edge-cases`, `vinted-sale-drafts`, `vinted-sales`                          | Bildraster und Listen, Anzahl der Fotos, Entwurfsdialoge und lesbare Verkaufswerte benötigen echte Browsermaße.                                                                                                                                                             |

### Unit- und Komponententests

Der Vergleich der Testkörper in App, Skripten, Diensten und Serverfunktionen
ist eine Suche nach Kandidaten. Gleicher Text bei unterschiedlichen Implementierungen
bleibt erhalten, etwa für Nachrichten und Verhandlungen sowie Einkaufs- und
Ausgabenbelege. Im Einkauf decken die fünf spezialisierten Testdateien 28 Fälle
des Sammeltests bereits ab. Fehlende, leere und bestätigte Gesamtkosten bleiben
getrennt geprüft. Acht reine Erzeugungstests entfallen, weil jede betroffene
Komponente in Verhaltenstests mit derselben Einrichtung gerendert wird.
