# Aufräumaktion Flipbase

Stand: 11. Dezember 2026. Ziel ist eine schnelle, übersichtliche Anwendung ohne
Altlasten: einheitliche Shared Components, Theme-Variablen statt fester Farben,
kurze GitHub-Prüfungen und klug ausgewählte Tests. Die Arbeit läuft in Phasen;
jede Phase ist ein eigener `juna/`-Zweig mit eigenem PR. Nach jeder Phase gibt es
einen Zwischenstand und eine Freigabe, bevor die nächste beginnt.

## Feste Entscheidungen

- **Keine Arbeitsbereiche mehr.** Ein Nutzer hat ein Konto mit einem Abo; Einkauf,
  Verkauf, Bestand und Shop laufen in diesem Konto. Die Namenswahl nach der
  Registrierung, die Auswahl im Header, die Arbeitsbereich-Einstellungen, das
  Tarif-Merkmal „Getrennte Arbeitsbereiche“ und alle Texte dazu auf der
  Landingpage entfallen ersatzlos. Es gibt keinen Ersatztext über Datentrennung.
- **Teamverwaltung bleibt** und wird als Tarif-Merkmal „Team“ angeboten:
  Standard 1 Person, Pro bis zu 3, Ultra bis zu 5 Personen, jeweils inklusive
  Inhaber. Der Buchhaltungszugang für die Steuerberatung zählt nicht mit. Die
  Teamgrenze ist nicht dasselbe wie die vorhandenen Abo-Plätze; diese zählen
  Vinted-Cloud-Konten.
- **Kein Testmonster.** Tests schützen die kritischen Abläufe und konkrete
  Fehlerklassen. Neue Features ziehen keine pauschalen Browsertests nach.
- **Seitenanordnung und Funktionen bleiben erhalten.** Aufräumen ändert keine
  Layouts ohne gesonderten Auftrag.

## Phasen

| Phase | Inhalt                                                                                                               |
| ----- | -------------------------------------------------------------------------------------------------------------------- |
| 0     | Messbasis: Kennzahlen, Startwerte, Schutz gegen neue Altlasten                                                       |
| 1     | Tests und Pipeline: Schutzliste, Testleitfaden, Browsertests ausdünnen, CI verschlanken                              |
| 2     | Ein-Konto-Umbau Stufe A: Arbeitsbereiche aus Oberfläche, Registrierung, Tarifen und Landingpage; ein Konto je Nutzer |
| 2b    | Team-Merkmal: Personengrenze je Tarif, serverseitig geprüft, auf Tarifkarten und Landingpage                         |
| 3     | Altlasten: ungenutzte Komponenten, Dateien und Dokumente; lokale Aufräumarbeiten                                     |
| 4     | Schnelle Performance-Gewinne: Start-Bundle, große Bibliotheken nur bei Bedarf                                        |
| 5     | Design-Variablen und Styles: Schriftskala, Theme-Farben, `styles.css` aufteilen                                      |
| 6     | Gemeinsamer Premium-Effekt aus dem Tarif-Header                                                                      |
| 7     | Shared Components: Tabellen, Buttons, Karten, Picker, Ordnung in `shared/`                                           |
| 8     | Code-Struktur: Fach-Services in Features, große Dateien aufteilen                                                    |

Arbeitsbereich-Reste (Stufe B) und der Testleitfaden sind Prüfpunkte in jeder
Phase ab Phase 2. Die Spalte `workspace_id` bleibt vorerst als technische
Kontonummer; ob sie umbenannt wird, entscheidet sich am Ende.

## Kennzahlen

`npm run cleanup:metrics` zeigt alle Kennzahlen mit Abstand zum Startwert.
`npm run cleanup:check` läuft im Quality-Job und im Vorabcheck. Er scheitert,
wenn eine Schuld-Kennzahl steigt:

- eigene `<button>` außerhalb von `shared`
- Vorlagen mit `<table>` ohne `app-data-table`
- Tailwind-Standardfarben, feste Hex-Farben, feste Schriftgrößen, freie Tailwind-Werte
- `!important` in Stildateien
- Shared Components ohne Verwender

Sinkt eine Kennzahl, im selben PR die Startwerte mit
`npm run cleanup:metrics -- --write-baseline` nachziehen. Tests, Arbeitsbereiche
und Dateigrößen sind Info-Kennzahlen: Sie werden je Phase berichtet, aber nicht
erzwungen. Die Startwerte stehen in
[`cleanup-metrics-baseline.json`](cleanup-metrics-baseline.json), die Messung vom 11. Dezember in [`baseline-2026-12-11.md`](baseline-2026-12-11.md).

Bekannte Grenze: Der Vergleich gilt für den ganzen Stand, nicht nur für den Diff.
Wird ein älterer Zweig ohne diese Prüfung gemergt und hebt eine Kennzahl an,
scheitert der nächste PR. Dann die Ursache im Hauptzweig benennen und den
Startwert in einem eigenen Commit mit Begründung anheben. Phase 1 stellt die
Prüfung möglichst auf den Diff des PR um.

## Bericht je Phase

Jeder PR einer Phase nennt vorher und nachher: Kennzahlen, Anzahl der Tests,
Dauer der GitHub-Prüfung, Größe des Start-Bundles bei App-Änderungen und den
Stand der Schutzliste.
