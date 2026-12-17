# Aufräumaktion Flipbase

Stand: 14. Dezember 2026. Ziel ist eine schnelle, übersichtliche Anwendung ohne
Altlasten: einheitliche Shared Components, Theme-Variablen statt fester Farben,
kurze GitHub-Prüfungen und klug ausgewählte Tests. Die Arbeit läuft in Phasen.
Nach jeder Phase gibt es einen Zwischenstand und eine Freigabe, bevor die nächste
beginnt. Phasen 0 bis 3 sind gebündelt im Zweig `juna/cleanup-baseline`; Details
stehen in [Phase 1](phase-1-tests-and-pipeline.md), [Phase 2](phase-2-one-account.md)
und [Phase 2b](phase-2b-team.md). Phase 3 hat ungenutzten Code, erledigte Pläne
und die alte Cloud-Pilot-Abrechnung entfernt; die Startwerte sind danach neu
gesetzt. Phase 4 hat das Startpaket von 1,04 MB auf 910 kB verkleinert. In
Phase 5 kommen alle Schriftgrößen aus einer Skala (siehe
[UI-Richtlinie](../design/admin-ui-guidelines.md)), und `src/styles.css` bindet
nur noch die Stildateien unter `src/styles/` in fester Reihenfolge ein.
Phase 6 vereinheitlicht den Premium-Effekt, Phase 7 die gemeinsamen Bedienelemente.
In Phase 8 sind 18 Dienste mitsamt ihren Tests in die jeweiligen Fachbereiche
umgezogen. Die Zahl der Programm- und Vorlagendateien mit mehr als 800 Zeilen
sank von 27 auf 0. Die 3.239 Kleinanzeigen-Kategorien liegen als eigener
JSON-Datensatz vor. Ein Test prüft Inhalt und Reihenfolge anhand der Prüfsumme.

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

[Stufe B](phase-2-one-account.md) entfernt die Verwaltung zusätzlicher Konten. Die technische Konto-ID `workspace_id` bleibt für die Datenzuordnung und Rechteprüfung erhalten. Der Testleitfaden gilt weiter für jede Phase.

## Kennzahlen

`npm run cleanup:metrics` zeigt alle Kennzahlen mit Abstand zum Startwert.
`npm run cleanup:check` läuft im Quality-Job und im Vorabcheck. Er vergleicht die
geänderten Dateien mit der PR-Basis (lokal: gemeinsamer Vorfahre mit
`origin/master`) und scheitert, wenn der Stand neue Altlasten hinzufügt:

- eigene `<button>` außerhalb von `shared` und Shop ohne freigegebene Ausnahme
- Vorlagen mit `<table>` ohne `app-data-table` und ohne freigegebene Ausnahme
  (`data-shared-ui-exception`, geprüft von `check-admin-shared-ui`)
- Tailwind-Standardfarben, feste Hex-Farben, feste Schriftgrößen, freie Tailwind-Werte
- `!important` in Stildateien

Bestehende Altlasten in einer geänderten Datei zählen nicht gegen den PR, nur
neu hinzugekommene. Ohne Vergleichsstand prüft der Befehl gegen die gespeicherten
Startwerte. Tests, Arbeitsbereiche, ungenutzte Shared Components und
Dateigrößen sind Info-Kennzahlen: Sie werden je Phase berichtet, aber nicht
erzwungen. Nach jeder Phase die Startwerte mit
`npm run cleanup:metrics -- --write-baseline` nachziehen. Sie stehen in
[`cleanup-metrics-baseline.json`](cleanup-metrics-baseline.json), die Messung vom 11. Dezember in [`baseline-2026-12-11.md`](baseline-2026-12-11.md).

## Bericht je Phase

Jeder PR einer Phase nennt vorher und nachher: Kennzahlen, Anzahl der Tests,
Dauer der GitHub-Prüfung, Größe des Start-Bundles bei App-Änderungen und den
Stand der Schutzliste.
