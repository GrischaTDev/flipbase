# PR-Checkliste für KI-Assistenten

Stand: 17. Dezember 2026. Verbindlich ergänzend zum Vorabcheck in
[`AGENTS.md`](../../AGENTS.md).

Grundlage ist eine Auswertung aller roten CI-Läufe vom 25.11. bis 17.12.2026:
rund 80 Läufe mit 169 fehlgeschlagenen Schritten. Fast alle gingen auf
wenige, immer gleiche Ursachen zurück: ein vergessener Eintrag in einer Liste,
ein bestehender Browsertest, der einen geänderten Text oder Ablauf noch nicht
kannte, oder eine Prüfung, die nur in der CI läuft und lokal nicht gestartet
wurde. Diese Liste soll solche Fehler vor dem Push abfangen.

Der lokale Vorabcheck (`npm run preflight`) führt die mit „Erforderlicher
CI-Nachweis“ markierten Bereiche nicht aus. Genau dort lagen die meisten Fehler.
Deshalb gilt: **Berührt die Änderung einen Bereich aus Abschnitt 1, die dort
genannte gezielte Prüfung vor dem Push lokal ausführen.** Das ist keine
vollständige CI-Nachbildung, sondern ein einzelner, schneller Befehl.

## 1. Was die Änderung berührt und was dazugehört

| Änderung                                                                                                                                              | Zusätzlich eintragen oder anpassen                                                                                                                                       | Gezielt prüfen                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Neue Datei unter `supabase/schemas/`                                                                                                                  | Eintrag in `schema_paths` in `supabase/config.toml`; Migration im selben PR; Typen neu erzeugen                                                                          | `node --test scripts/check-schema-registration.test.mjs`                                                                                                        |
| Neue Migration                                                                                                                                        | Vollständig transaktional, keine eigene Transaktionssteuerung, `lock table` nur innerhalb eines `do`-Blocks, keine Unterabfrage in `default`; bestehende nicht verändern | `node --test scripts/check-migration-transactions.test.mjs scripts/check-migration-changes.test.mjs`; lokale Datenbank einmal neu aufsetzen                     |
| Rechte, RLS oder Rechteprüfungen (`team_can_sell`, `marketplace_can_manage`, Inhaberregeln)                                                           | Alle pgTAP-Tests, die die Funktion oder Tabelle nutzen, mit `grep -rl <name> supabase/tests` suchen und anpassen; Seed-Daten prüfen                                      | Betroffene Dateien aus `supabase/tests/` gegen eine lokale Datenbank mit allen Migrationen                                                                      |
| pgTAP-Fälle ergänzt oder entfernt                                                                                                                     | Anzahl in `select plan(…)` derselben Datei                                                                                                                               | Datei gegen eine lokale Datenbank ausführen und auch auf „Looks like you planned“ prüfen; nur `not ok` zu zählen reicht nicht                                   |
| Datei in `cloud-billing`, `push-*`, `ai-connection`, `ebay-order-observer`, `provider-interface-probe` oder eine von dort importierte `_shared`-Datei | Quelle in `scripts/package-push-functions.mjs` und eine `!`-Zeile in `.dockerignore`                                                                                     | `node --test --test-name-pattern="Docker-Kontext" scripts/deploy-script.test.mjs`                                                                               |
| Angular importiert eine neue Datei aus `supabase/functions/_shared/`                                                                                  | `!`-Zeile in `.dockerignore` (bei `.mjs` auch die passende `.d.mts`)                                                                                                     | wie oben                                                                                                                                                        |
| Marketplace-Worker (`services/marketplace-worker/`)                                                                                                   | Neue gemeinsame Verträge im Worker-`Dockerfile` per `COPY` und in `.dockerignore`; der Docker-Bau prüft Typen streng                                                     | `npm --prefix services/marketplace-worker run typecheck` und `run build`; betroffene Worker-Tests                                                               |
| Bestehende Seite, Text, Beschriftung, Fokus, Spaltenzahl oder Layout                                                                                  | Bestehende Browserfälle, die den alten Zustand erwarten: alten Text, Rolle oder Komponentennamen in `e2e/` und in `*.spec.ts` suchen                                     | Die gefundenen Browserdateien einzeln: `npx playwright test e2e/<datei>.spec.ts` gegen die lokale Supabase (nicht `test:e2e:pr`, das nur die Kernliste startet) |
| Navigation oder Seitenleiste                                                                                                                          | Erwartete Menüeinträge in `src/app/layout/sidebar/*.spec.ts` und `e2e/`                                                                                                  | `npx vitest run --project=angular src/app/layout/sidebar`                                                                                                       |
| Gemeinsame Stile unter `src/styles/`                                                                                                                  | Tests, die CSS-Dateien als Text lesen; der lokale Vorabcheck wählt sie nicht aus                                                                                         | `npx vitest run --project node`                                                                                                                                 |
| Shared Components unter `src/app/shared/`                                                                                                             | Vertragstest der Komponente                                                                                                                                              | `node scripts/check-admin-shared-ui.mjs` und der Vertragstest                                                                                                   |
| `deploy/`, `docker/`, `.dockerignore`, `.github/workflows/`, `scripts/` mit Deploymentbezug                                                           | Zugehörige Verträge in `scripts/*.test.mjs`                                                                                                                              | `npm run test:workflow`                                                                                                                                         |
| Marketplace-Upload (`unknown blob` bei GHCR)                                                                                                          | Letzten Upload je Image prüfen. Vor einem Neustart kontrollieren, ob ein neuerer Rollout den Commit bereits enthält.                                                     | Unter Linux den Upload mit simuliertem Fehler in `scripts/marketplace-image-permissions.test.mjs` prüfen                                                        |
| Startseite, Service Worker, PWA-Dateien oder Offline-Entwürfe                                                                                         | PWA-Verträge                                                                                                                                                             | `npm run test:pwa:scripts`; der Produktions-PWA-Job läuft nur in der CI                                                                                         |
| Sniper-Dienst (`services/sniper/`)                                                                                                                    | –                                                                                                                                                                        | `npm --prefix services/sniper test`                                                                                                                             |
| Browser-Erweiterung (`tools/flipbase-extension/`)                                                                                                     | Version in `manifest.json` erhöhen; Hinweise in der App, die eine Mindestversion nennen                                                                                  | Passende `scripts/local-extension-*.test.mjs` bzw. `scripts/kleinanzeigen-*.test.mjs`                                                                           |
| Edge Function unter `supabase/functions/`                                                                                                             | Neue Umgebungsvariablen in das passende Compose-Overlay (siehe Abschnitt 2)                                                                                              | `npm run test:edge` beziehungsweise `deno check` der Funktion                                                                                                   |

Browserfälle warten auf das Ergebnis einer Aktion, bevor sie „Laufende Aktionen“
öffnen (`[data-action-overview-error]` oder den erwarteten Zähler). Während der
Aktion öffnet sich der Reiter „Laufend“; das Ergebnis steht danach unter
„Vergangen“. Auf einem langsamen CI-Rechner schlägt der Fall sonst zufällig fehl.

Unter Windows schlagen in `npm run test:workflow` fünf Tests regelmäßig fehl,
weil sie Linux-Werkzeuge oder Docker erwarten: „Produktions-Nginx akzeptiert die
tatsächlichen Auslieferungsregeln“, „Flipbase-Betriebsmessung prüft Ausfälle,
Trends und private Messhistorie“, „Imagebau und Fehlerdiagnose erhalten dieselbe
Umgebung …“, „direkte Shellprüfungen schützen auch sudo …“ und
„Speicherbereinigung schützt Container …“. Alle anderen Fehler dort sind echt.
Linux-Deploytests werden unter Windows übersprungen; bei Änderungen an
`deploy/deploy.sh` den Ablauf zusätzlich in WSL nachstellen.

## 2. Was ein Merge nicht auf den Server bringt

Ein grüner Merge rollt Web-App, Migrationen, Caddyfile, Landingpage,
Sniper- und Push-Compose aus dem Release-Abbild aus. Folgendes nicht. Gehört
eine dieser Änderungen zum PR, nennt der PR-Text den Serverschritt ausdrücklich,
und die KI fragt nach dem Merge nach der Freigabe dafür.

| Geänderte Datei                                                                                               | Nötiger Serverschritt                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deploy/deploy.sh`, `apply-release-migrations.sh`, `migration-backup.sh`, `archive-app-build.py`              | Einmalig mit Betreiberzugang nach `/opt/flipbase/` installieren (`root:root`, `0700`); der CI-Schlüssel kann das nicht                                |
| `supabase/functions/**` (Supabase-Funktionsdienst)                                                            | Bis das Deploy-Skript mit Edge-Function-Abgleich installiert ist: Ordner einzeln nach `/opt/supabase/volumes/functions/` spiegeln; danach automatisch |
| Neue Umgebungsvariable einer Edge Function                                                                    | Eintrag im passenden Overlay unter `/opt/supabase/` (`docker-compose.*.yml`) und Wert in `/opt/supabase/.env`, danach Funktionsdienst neu erzeugen    |
| Neue Umgebungsvariable für Push, Abrechnung oder KI-Verbindung                                                | `deploy/docker-compose.push-functions.yml` und Wert in `/opt/flipbase-push/push.env`                                                                  |
| `deploy/docker-compose.beta-application.yml`, `-barcode-ai`, `-ebay`, `-ai-connections`, `-vinted-photo-mask` | Datei nach `/opt/supabase/` kopieren, in `COMPOSE_FILE` prüfen, betroffene Dienste neu erzeugen                                                       |
| Marketplace-Worker, Broker, Sitzungsabbild                                                                    | Eigener Workflow „Marketplace release“; Serverausrollen nur bei freigeschaltetem `MARKETPLACE_DEPLOY_ENABLED`                                         |
| Browser-Erweiterung                                                                                           | Neue Version verteilen oder neu laden lassen; ältere Erweiterungen müssen weiter funktionieren oder einen Hinweis zeigen                              |

Änderungen am Produktionsserver brauchen immer die Freigabe des Nutzers. Lesend
prüfen ist erlaubt: Bei „geht beim Admin, nicht beim Mitarbeiter“ zuerst den
Funktionsstand auf dem Server per SHA-256 mit `master` vergleichen.

## 3. Kurzablauf vor jedem Push

1. `git fetch origin` und den aktuellen `origin/master` in den Zweig übernehmen.
   Konflikte im `docs/AI-CHANGELOG.md` auflösen und beide Einträge behalten.
2. Abschnitt 1 für jede geänderte Datei durchgehen und die gezielten Prüfungen
   ausführen. Auch Dateien aus dem übernommenen `master` zählen, wenn sie den
   eigenen Bereich berühren.
3. `npm run preflight` ausführen (Node 24); Exitcode ohne Pipe auswerten.
   Bricht er unter Windows bei sehr vielen Dateien mit „Die Befehlszeile ist zu
   lang“ ab, dieselben Prüfungen einzeln mit aufgeteilter Dateiliste ausführen.
4. Abschnitt 2 prüfen und nötige Serverschritte in den PR-Text schreiben.

## 4. Wenn die CI trotzdem rot ist

- Zuerst die Ursache lesen: `gh run view <lauf> --job <job> --log-failed`, nach
  `✖`, `Error:` und `AssertionError` filtern. Nicht neu starten, bevor die
  Ursache klar ist.
- Bekannte Infrastrukturfehler, bei denen ein einmaliges Wiederholen des
  fehlgeschlagenen Jobs reicht: Registry-Anmeldung mit `EOF`, Docker-Netzwerk
  beim Start der lokalen Supabase („failed to set up container networking“).
- „Marketplace-Serverzugang ist noch nicht freigeschaltet“ im Marketplace-Release
  ist erwartet, solange `MARKETPLACE_DEPLOY_ENABLED` fehlt, und kein PR-Fehler.
- Jede neue Fehlerursache, die nicht in dieser Liste steht, als Zeile in
  Abschnitt 1 oder 2 ergänzen, im selben PR wie die Korrektur.
