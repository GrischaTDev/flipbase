# Aufräumaktion Flipbase

Stand: 29. Dezember 2026. Ziel ist eine übersichtliche Anwendung ohne Altlasten. Die Arbeit läuft in Phasen
mit je einem eigenen PR und ändert keine Funktionen. Nach jeder Phase gibt es einen Zwischenstand und eine
Freigabe, bevor die nächste beginnt.

## Aktion vom Dezember 2026

| Phase | Inhalt                                                                                                | Stand     |
| ----- | ----------------------------------------------------------------------------------------------------- | --------- |
| 1     | Projektordner und Doku: erledigte Dokumente, ungenutzte Technik und widersprüchliche Regeln entfernen | umgesetzt |
| 2     | Ordnerstruktur der App: `marketplaces` aufteilen, deutsche Bezeichner umbenennen                      | umgesetzt |
| 3     | Datenbankdateien: jede SQL-Funktion steht nur einmal in `supabase/schemas/`                           | umgesetzt |
| 4     | Große Abläufe aufteilen: Vinted-Inserieren, Relist, Kontoabgleich                                     | umgesetzt |
| 5     | Rückfall verhindern: Prüfungen für Dateigröße und doppelte Funktionsdefinitionen                      | umgesetzt |

- **Phase 1** hat 228 von 302 Doku-Dateien gelöscht und das Änderungsprotokoll auf Dezember 2026 gekürzt.
  Gelöschtes liegt im Git-Verlauf vor `a9735142d`.
- **Phase 2** hat 626 Dateien nach Plattform und Thema geordnet, siehe Ordnerstruktur in `AGENTS.md`, und
  rund 560 deutsche Bezeichner auf Englisch umgestellt. Deutsch bleiben Namen, die Daten sind: Farb- und
  Merkmalswerte, Datenbankschlüssel, URL-Parameter wie `bereich` und gespeicherte Browserschlüssel.
- **Phase 3** hat 148 mehrfach definierte SQL-Funktionen zusammengeführt und sechs Blöcke entfernt, die
  Funktionstexte erst beim Aufbau umschrieben. Der Aufbau aus den Dateien ergibt dieselbe Datenbank wie vorher.
  Die Regel steht in `AGENTS.md`. Rechteregeln (`alter policy`) stehen teils noch in späteren Dateien.
- **Phase 5** hat drei Prüfungen ergänzt, siehe „Schutz vor Rückfall“. Der Vergleich fand 24 Funktionen sowie
  7 Tabellen und 4 Sequenzen, deren Rechte in der Datenbank anders waren als in den Schemadateien; alle
  Abweichungen sind angeglichen und werden künftig mitgeprüft.
- Noch offen ist der Zweig `juna/super-admin-expenses`. Er stammt aus der Zeit vor dem Umzug.
- **Phase 4** lief in vier Blöcken mit je einem eigenen PR. Die Erweiterung wurde dabei sonst nicht umgebaut.
  1. Toten Code entfernen: alter Direktweg für Bearbeitungen, ungenutzte App-Methoden, veraltete
     Vinted-Dokumente (umgesetzt).
  2. Kontoabgleich in Profil, Inserate, Gespräche, Verkäufe und Auswertung aufteilen (umgesetzt).
  3. Aktionen nach Thema trennen, doppelte Prüffunktionen von App und Dienst zusammenführen, Schemadatei
     `570_marketplace_account_actions.sql` aufteilen (umgesetzt).
  4. Inserieren, Bearbeiten und Relist aufteilen (umgesetzt). Einstellen und Relisten sind an zehn echten
     Aufträgen bestätigt; Bearbeiten und Preis ändern sind im Betrieb noch zu prüfen.
- Verschieben und Umbenennen kommt in eigene Commits ohne Logikänderung.

Die erste Aktion vom 11. bis 14. Dezember 2026 hat Arbeitsbereiche entfernt, Tests und Prüfungen verschlankt,
das Startpaket verkleinert und Gestaltung, Shared Components und Fachdienste geordnet.

## Feste Entscheidungen

- **Keine Arbeitsbereiche mehr.** Ein Nutzer hat ein Konto mit einem Abo; Einkauf, Verkauf, Bestand und Shop
  laufen in diesem Konto. Die technische Konto-ID `workspace_id` bleibt für Datenzuordnung und Rechte.
- **Teamverwaltung bleibt** als Tarif-Merkmal „Team“: Standard 1 Person, Pro bis zu 3, Ultra bis zu 5, jeweils
  inklusive Inhaber. Der Buchhaltungszugang für die Steuerberatung zählt nicht mit. Die Abo-Plätze zählen
  dagegen Vinted-Cloud-Konten.
- **Kein Testmonster.** Tests schützen die kritischen Abläufe und konkrete Fehler, siehe
  [Testleitfaden](../testing/test-guide.md).
- **Seitenanordnung und Funktionen bleiben erhalten.** Aufräumen ändert kein Layout ohne gesonderten Auftrag.

## Schutz vor Rückfall

| Prüfung            | Scheitert, wenn                                                                                                                                   | Läuft in                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Dateigröße         | eine neue Code-Datei über 800 Zeilen hat oder eine größere weiter wächst                                                                          | `cleanup:check`, Quality-Job und Vorabcheck  |
| Doppelte Funktion  | eine SQL-Funktion zweimal in `supabase/schemas/` steht oder ihr Text beim Aufbau umgeschrieben wird                                               | `check-schema-registration.test.mjs`         |
| Schema = Migration | Funktionen, Tabellen-, Spalten-, Ansichts- und Sequenzrechte, Trigger, Zugriffsregeln oder RLS aus Schemadateien und Migrationen verschieden sind | `schema-migration-parity.mjs`, Datenbank-Job |

Die Größengrenze gilt für App, Dienste, Erweiterung, Edge Functions und Skripte, nicht für Tests, erzeugte Typen,
SQL und die Landingpage. Verschobene Dateien behalten ihre bisherige Größe. Der Schemavergleich baut die
Schemadateien in einer Transaktion auf und verwirft sie; er braucht rund drei Sekunden. Lokal:
`SCHEMA_PARITY_DB_CONTAINER=<eigener Testcontainer> node supabase/test-support/schema-migration-parity.mjs`.

## Kennzahlen

`npm run cleanup:metrics` zeigt alle Kennzahlen mit Abstand zum Startwert. `npm run cleanup:check` läuft im
Quality-Job und im Vorabcheck. Er vergleicht die geänderten Dateien mit der PR-Basis (lokal: gemeinsamer
Vorfahre mit `origin/master`) und scheitert, wenn der Stand neue Altlasten hinzufügt:

- eigene `<button>` außerhalb von `shared` und Shop ohne freigegebene Ausnahme
- Vorlagen mit `<table>` ohne `app-data-table` und ohne freigegebene Ausnahme
  (`data-shared-ui-exception`, geprüft von `check-admin-shared-ui`)
- Tailwind-Standardfarben, feste Hex-Farben, feste Schriftgrößen, freie Tailwind-Werte
- `!important` in Stildateien
- Code-Dateien über 800 Zeilen, wenn sie neu sind oder wachsen

Bestehende Altlasten in einer geänderten Datei zählen nicht gegen den PR, nur neu hinzugekommene. Ohne
Vergleichsstand prüft der Befehl gegen die gespeicherten Startwerte in
[`cleanup-metrics-baseline.json`](cleanup-metrics-baseline.json). Tests, Arbeitsbereiche und ungenutzte Shared
Components sind Info-Kennzahlen und werden nicht erzwungen. Die Startwerte stammen vom 29. Dezember 2026, dem
Ende der Aktion. Nach einer weiteren Aufräumaktion mit `npm run cleanup:metrics -- --write-baseline` nachziehen.
