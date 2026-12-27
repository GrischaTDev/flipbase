# Flipbase

Flipbase ist eine Web-App für Reseller. Sie verbindet Einkauf, Bestand, Inserate, Verkauf, Versand und
Buchhaltung einschließlich Differenzbesteuerung nach § 25a UStG und DATEV-Export. Vinted, eBay und
Kleinanzeigen lassen sich anbinden.

- App: [app.flipbase.de](https://app.flipbase.de)
- Webseite: [flipbase.de](https://flipbase.de)

## Einrichten

Du brauchst:

- Node.js 24.24.0 (siehe `.nvmrc`)
- npm 11.13.0; andere Versionen brechen die Installation ab
- Docker für die lokale Supabase

```bash
npm install --global npm@11.13.0 --ignore-scripts
npm ci
git config core.hooksPath .githooks
```

Der letzte Befehl aktiviert die automatische Formatierung vor jedem Commit.

## Starten

```bash
npm run supabase:start
npm run supabase:reset
npm start
```

Die App läuft danach unter `http://localhost:4200`. `supabase:reset` setzt die **lokale** Datenbank zurück und
legt das Testkonto `test@flipbase.local` mit dem Passwort `flipbase-test` samt Beispieldaten an. Beim
täglichen Start reichen der erste und der letzte Befehl. Hilfe bei Docker unter Windows:
[`local-docker-start.md`](docs/testing/local-docker-start.md).

## Wichtige Befehle

| Befehl                                   | Zweck                                                     |
| ---------------------------------------- | --------------------------------------------------------- |
| `npm test`                               | Schnelle Tests der Anwendung                              |
| `npm run lint`                           | ESLint                                                    |
| `npm run typecheck`                      | Typen in Anwendung und Tests, ohne Angular-Vorlagen       |
| `npm run build`                          | Produktionsbau, prüft auch die Angular-Vorlagen           |
| `npm run preflight:plan`                 | Zeigt, welche Prüfungen eine Änderung braucht             |
| `npm run preflight`                      | Führt den lokalen Teil dieser Prüfungen aus               |
| `npm run cleanup:metrics`                | Kennzahlen zu Altlasten                                   |
| `npm run lockfile:update`                | Erzeugt das Lockfile neu, ohne Paketversionen zu ändern   |
| `npm run lockfile:update -- --package …` | Dasselbe für einen Dienst, zum Beispiel `services/sniper` |

## Aufbau

| Ordner                         | Inhalt                                                       |
| ------------------------------ | ------------------------------------------------------------ |
| `src/`                         | Angular-App                                                  |
| `landing/`                     | Webseite flipbase.de, statisches HTML                        |
| `supabase/`                    | Datenbankschema, Migrationen, Edge Functions, Datenbanktests |
| `services/marketplace-worker/` | Führt Vinted-Aktionen in der Cloud aus                       |
| `services/sniper/`             | Sammelt neue Vinted-Artikel für den Feed                     |
| `services/push-worker/`        | Verschickt Push-Nachrichten                                  |
| `tools/flipbase-extension/`    | Browser-Erweiterung für lokales Vinted und Kleinanzeigen     |
| `deploy/`, `docker/`           | Serverkonfiguration und Abbilder                             |
| `e2e/`, `scripts/`             | Browsertests, Prüf- und Hilfsskripte                         |

Mehr dazu in [`ARCHITECTURE.md`](ARCHITECTURE.md).

## Dokumentation

| Frage                                     | Dokument                                                                              |
| ----------------------------------------- | ------------------------------------------------------------------------------------- |
| Welche Regeln gelten beim Entwickeln?     | [`AGENTS.md`](AGENTS.md)                                                              |
| Was gehört vor einen Pull Request?        | [`docs/development/pr-checklist.md`](docs/development/pr-checklist.md)                |
| Wann brauche ich welchen Test?            | [`docs/testing/test-guide.md`](docs/testing/test-guide.md)                            |
| Wie laufen Prüfung und Veröffentlichung?  | [`docs/testing/lean-ci.md`](docs/testing/lean-ci.md)                                  |
| Wie soll die Oberfläche aussehen?         | [`docs/design/admin-ui-guidelines.md`](docs/design/admin-ui-guidelines.md)            |
| Wie laufen Server und Sicherung?          | [`deploy/README.md`](deploy/README.md)                                                |
| Was gilt für Datenschutz und Buchführung? | [`docs/compliance/`](docs/compliance/)                                                |
| Wie funktioniert eine einzelne Funktion?  | [`docs/features/`](docs/features/) und [`docs/implementation/`](docs/implementation/) |
| Was wurde zuletzt geändert?               | [`docs/AI-CHANGELOG.md`](docs/AI-CHANGELOG.md)                                        |
