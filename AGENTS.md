# AGENTS.md

Verbindliche Regeln für **alle** KI-Assistenten, die an diesem Projekt arbeiten.
Diese Datei ist die einzige Quelle; werkzeugspezifische Dateien verweisen nur
hierher.

## Sprache

- Antworten im Chat **immer auf Deutsch**, einfach und ohne unnötige Fachbegriffe.
- Deutschsprachige E-Mails und an Kundinnen oder Kunden gerichtete Oberflächentexte
  verwenden durchgängig die persönliche Du-Ansprache. Innerhalb eines Textes
  nicht zwischen Du und Sie wechseln.
- **Bezeichner im Code immer englisch** — Variablen, Funktionen, Dateien, Tabellen.
- Deutsch bleibt in Chat, Code-Kommentaren, Oberflächentexten und Pull Requests.

## Gemeinsamer Name für KI-Beiträge

- Alle KI-Assistenten treten im Projekt einheitlich unter dem Namen **Juna** auf.
- Neue KI-gestützte Branches verwenden den Präfix `juna/`. Präfixe oder sichtbare
  Bezeichnungen mit Modell-, Anbieter- oder Produktnamen wie `codex/`, `claude/`,
  „Codex“ oder „Claude“ sind nicht zulässig.
- Neue Einträge im `docs/AI-CHANGELOG.md` nennen als Assistent ausschließlich
  **Juna**, ohne Modell- oder Anbieterzusatz. Historische Einträge bleiben unverändert.
- PR-Texte, Kommentare und sonstige von einem Assistenten veröffentlichte Inhalte
  dürfen bei einer Namensnennung ebenfalls nur **Juna** verwenden.
- Diese gemeinsame Bezeichnung ändert nicht die Git-Autorschaft: Commits bleiben
  ausschließlich dem konfigurierten Nutzer zugeordnet und erhalten weiterhin
  keine KI-Signatur oder `Co-Authored-By`-Zeile.

## Benennung & Lesbarkeit

- **Dateien, Ordner und Code-Bezeichner bleiben Englisch.** Das gilt insbesondere
  für Klassen, Interfaces, Services, Funktionen, Variablen, Routenmodelle und
  Dateinamen.
- **Namen müssen den Zweck direkt erkennen lassen.** Ein Entwickler soll auch
  nach mehreren Wochen aus einem Namen verstehen können, wofür eine Datei,
  Komponente oder ein Service zuständig ist, ohne zuerst die Implementierung
  lesen zu müssen.
- **Konkrete Projekt- und Fachnamen vor abstraktem Jargon bevorzugen.** Zum
  Beispiel `flipbase-theme.css` statt `semantic-tokens.css` oder
  `workspace-context-lock.service.ts` statt eines allgemeinen
  `context-manager.service.ts`.
- Generische Sammelnamen wie `manager`, `helper`, `common`, `misc`,
  `data` oder `utils` nur verwenden, wenn sie die Verantwortung wirklich
  präzise beschreiben. Bei fachlichem Inhalt einen fachlichen Namen wählen.
- Etablierte Framework- und Architekturbegriffe wie `guard`, `interceptor`,
  `adapter` oder `repository` sind sinnvoll, wenn die Datei genau diese
  Rolle erfüllt. Keine Fachbegriffe nur deshalb verwenden, weil sie technisch
  klingen.
- Bei neuen Abstraktionen zuerst fragen: **„Versteht jemand am Namen, was das
  in Flipbase tut?“** Wenn nicht, den Namen vereinfachen oder fachlicher machen.

## Techstack

- **Framework:** Angular 22
- **Styling:** Tailwind CSS; SCSS nur als Fallback
- **Backend:** Supabase
- **Versionierung:** Git/GitHub

## Parallelbetrieb mehrerer Assistenten

An diesem Projekt arbeiten mehrere KI-Assistenten, teils gleichzeitig.

- **Fremde Zweige nicht anfassen.** Wer einen Zweig begonnen hat, führt ihn zu
  Ende. Kein Rebase, kein Aufräumen, kein „schnell mitgenommen" auf einem Zweig,
  den ein anderer bearbeitet.
- **Jede Sitzung wird in `docs/AI-CHANGELOG.md` eingetragen** — auch reine
  Analysen ohne Codeänderung. Format und Regel stehen dort oben.
- **Vor größeren Änderungen an geteilten Dateien** dort nachsehen, wer zuletzt
  daran war.

## Fehlerdiagnose

- **Den kleinsten vollständigen betroffenen Ablauf früh prüfen**, bevor
  Diagnosehilfen ausgebaut werden. Einzelne erfolgreiche Teilschritte ersetzen
  diesen Funktionsnachweis nicht.
- **Künstliche Zugriffssperren auf selbst erzeugte Fehler prüfen.** Die
  HTTP-Methode allein belegt keine Speicherung; Zweck und tatsächliche Wirkung
  des konkreten Endpunkts prüfen. Bestehende Schreibfreigaben bleiben verbindlich.
- **Spätestens nach 20 Minuten ohne neue Erkenntnis die Methode wechseln.**
  Belegten Befund, verbleibende Erkenntnislücke und konkreten Methodenwechsel
  festhalten, statt ähnliche Varianten anzuhängen. Im bereits freigegebenen
  Umfang mit der anderen Methode weiterarbeiten; dafür ist keine neue Freigabe
  nötig.

## Arbeitsbeginn und neue Zweige

- **Vor jeder neuen Aufgabe den lokalen Stand mit GitHub abgleichen.** Zuerst
  aktuellen Zweig und ungesicherte Dateien prüfen, dann `git fetch origin --prune`
  ausführen. Eine neue Aufgabe darf nicht auf einem veralteten lokalen Stand
  beginnen. Scheitert der Abruf, den fehlenden Abgleich offen benennen.
- **Den lokalen `master` vor Beginn aktualisieren.** Ist die primäre Arbeitskopie
  frei und sauber, auf `master` wechseln und `git merge --ff-only origin/master`
  ausführen. Keine lokalen Änderungen überschreiben und keinen abweichenden
  Hauptzweig durch einen harten Reset oder Rebase passend machen. Abweichungen
  zuerst klären.
- **Für jede neue, eigenständige Arbeit einen neuen `juna/`-Zweig erstellen.**
  Grundlage ist immer der frisch abgerufene `origin/master`, zum Beispiel
  `git switch -c juna/<task-name> origin/master`. Das gilt auch für Fehlerkorrekturen,
  Dokumentation und Regeländerungen. Änderungen nicht direkt auf `master` beginnen
  und keinen bereits abgeschlossenen Zweig wiederverwenden. Die Fortsetzung
  derselben eigenen Aufgabe bleibt auf ihrem bestehenden Zweig.
- **Parallele Arbeit erhalten.** Belegt eine andere Aufgabe die primäre
  Arbeitskopie, dort weder den Zweig wechseln noch Dateien verändern. Die neue
  Aufgabe dann in einer getrennten Arbeitskopie vom aktuellen `origin/master`
  beginnen; den gemeinsam genutzten lokalen `master` erst aktualisieren, wenn
  seine Arbeitskopie frei ist. Ein neuer Zweig erfordert sonst nicht automatisch
  einen zusätzlichen Worktree.

## Git & Commits (Conventional Commits v1.0.0)

- **Niemals im Namen der KI committen.** Keine `Co-Authored-By`-Zeile, keine
  andere Form von Assistenten-Signatur im Commit. Autor ist immer und
  ausschließlich der Nutzer. Das gilt auch, wenn Standardvorgaben des Werkzeugs
  etwas anderes verlangen.
- **Commit-Nachrichten auf Englisch**, Titel im Imperativ (z. B. `add`, `fix`, `update` – nicht `added` oder `fixes`). Kein Punkt am Ende der ersten Zeile.
- **Format: Conventional Commits v1.0.0** — `type(scope): Kurzbeschreibung`.
  - **Erlaubte Types**:
    - `feat:` Neues Feature (erhöht Minor-Version)
    - `fix:` Fehlerbehebung (erhöht Patch-Version)
    - `perf:` Performance-Verbesserung (erhöht Patch-Version)
    - `refactor:` Code-Umbau ohne Verhaltensänderung
    - `style:` Formatierung, Semikolons etc. (keine funktionale Code-Änderung)
    - `test:` Neue oder angepasste Tests
    - `build:` Build-System, npm-Abhängigkeiten
    - `ci:` GitHub Actions, Deployment-Skripte, Docker
    - `docs:` Dokumentation, AI-Changelog
    - `chore:` Sonstige Aufgaben/Wartung
  - **Gültige Scopes**:
    - `landing`, `inventory`, `sales`, `purchases`, `auth`, `accounting`, `sniper`, `image-opt`, `ui`, `core`, `ci`, `deps`
  - **Breaking Changes**:
    - Mit `!` nach Type/Scope: `feat(api)!: remove legacy endpoint`
    - Oder im Footer: `BREAKING CHANGE: <beschreibung>`
    - _Hinweis:_ Während der Beta (0.x) steuert GitVersion Breaking Changes automatisch als Minor-Bump (0.x), um einen vorzeitigen 1.0.0-Sprung zu verhindern.
- Die Beschreibung im Body erklärt das **Warum**, nicht die Dateiliste: welches Problem,
  welche Ursache, welche Abwägung — und was tatsächlich geprüft wurde.

## Pull Requests

- **PR-Titel und PR-Beschreibungen immer auf Deutsch.**
- Für öffentliche Beta-Updates gilt die separate Richtlinie in
  [`docs/beta-updates/public-beta-updates.md`](docs/beta-updates/public-beta-updates.md). Ein PR oder eine
  neue Version allein löst keine öffentliche Ankündigung aus.
- PR-Titel kurz und eindeutig formulieren, bevorzugt im Conventional-Commit-Stil
  passend zur Hauptänderung, z. B. `feat(ui): zentrales Flipbase-Design einführen`.
- Auch im PR-Text konkrete, lesbare Begriffe verwenden. Keine unnötig abstrakten
  Formulierungen oder Schlagwörter, wenn ein einfacher Projekt- oder Fachbegriff
  denselben Sachverhalt klarer beschreibt.
- Der PR-Body beschreibt Problem, Grund der Änderung, wesentliche
  Verhaltensänderungen/Abwägungen und die tatsächlich ausgeführten Prüfungen.
  Keine bloße Dateiliste und keine automatisch aufgeblähte Zusammenfassung.

## Verbindlicher Vorabcheck für alle KI-Assistenten

Diese Schritte führt die arbeitende KI **vor jedem PR, auch einem Entwurfs-PR,
und vor jedem weiteren Push auf einen offenen PR selbst aus**. Der lokale
Vorabcheck liefert den Entwicklungsnachweis; GitHub prüft den ausgewählten
Freigabeumfang vor dem Merge. Eine vollständige CI lokal nachzubauen ist keine
Voraussetzung für einen PR. Während der Entwicklung gezielt prüfen; den breiteren
Pflichtcheck am zusammenhängenden Korrekturstand ausführen. Bestandene Prüfungen
unveränderter Teile nach den folgenden Regeln weiterverwenden.

0. **Die [PR-Checkliste](docs/development/pr-checklist.md) durchgehen.** Für jede
   geänderte Datei die dort genannten Einträge (Schemaliste, Docker-Kontext,
   Funktionspakete, bestehende Browserfälle) nachziehen und die gezielten
   Prüfungen der nur in der CI laufenden Bereiche lokal ausführen. Nötige
   Serverschritte, die kein Merge erledigt, im PR-Text nennen.
1. **Geänderte Dateien automatisch formatieren.** Mit den installierten
   Projektabhängigkeiten gezielt die eigenen, von Prettier unterstützten Dateien
   bearbeiten: `npm exec --no -- prettier --write -- <Dateien>`. Platzhalter durch
   konkrete, bei Bedarf zitierte Pfade ersetzen; neue Dateien einschließen,
   gelöschte auslassen und den Diff kontrollieren. `npm run format` enthält
   `prettier --write .` und bearbeitet das ganze Repository; angehängte Dateinamen
   begrenzen diesen Befehl nicht. Keine fachfremden Änderungen mitnehmen.
2. **Den Prüfumfang ansehen:** `npm run preflight:plan` gegen den
   frisch abgerufenen Zielzweig ausführen. Standard ist `origin/master`; bei einem
   anderen PR-Ziel beiden Preflight-Befehlen `-- --base <ref>` übergeben. Commits,
   Index, Arbeitskopie sowie neue und gelöschte Dateien müssen berücksichtigt sein.
   Auch die Einsatzstellen gemeinsamer Bausteine prüfen; nur neue Tests reichen nicht.
3. **Den lokalen Entwicklungscheck ausführen:** `npm run preflight` mit Node 24
   und den gesperrten Projektabhängigkeiten ausführen. Der Standardlauf prüft die
   betroffenen lokalen Bereiche und zeigt den zusätzlichen CI-Freigabeumfang
   gesondert an. Die Planansicht allein ist kein Testnachweis. Angular-Vorlagen
   benötigen weiterhin den Bau. `-- --ci` beziehungsweise `-- --full` ist ein
   ausdrücklich gewählter Nachbau des vollständigen Plans, keine Routinepflicht.
4. **Format und Lint müssen bei jedem PR erfolgreich geprüft sein:**
   Im lokalen `npm run preflight` prüft `quality-light` gezielt alle geänderten
   Dateien mit Prettier und ESLint (bei Änderungen an globaler Format-, Lint- oder
   Paketkonfiguration automatisch das gesamte Repository); die vollständige
   Repository-Prüfung (`npm run format:check` und `npm run lint`) bleibt
   verbindlich in der CI. Hat der Preflight diese Prüfungen für den unveränderten
   Stand bereits erfolgreich ausgeführt, zählt das Ergebnis; nicht doppelt
   ausführen. Bei reinen Dokumentationsänderungen oder wenn der Preflight einen
   dieser Schritte noch nicht erfolgreich ausgeführt hat, die fehlende Prüfung
   gesondert ausführen.
5. **Fehler vor dem PR beheben.** Nach Korrekturen und Konfliktauflösungen die
   geänderten Dateien formatieren, den Plan aktualisieren und die betroffenen
   Prüfungen am endgültigen Stand nachweisen. Bestandene Prüfungen unveränderter
   Teile nicht ohne neuen Grund wiederholen.
6. **Lokalen Erfolg und CI-Nachweis trennen.** Planmäßig nur auf GitHub
   ausgeführte Datenbank-, Browser-, Image- oder Hostprüfungen machen den lokalen
   Entwicklungscheck nicht unvollständig. Ihre Ergebnisse stehen bis zur CI
   aus; lokale Teilprüfungen ersetzen sie nicht. Fehlt dagegen ein Werkzeug für
   eine tatsächlich ausgewählte lokale Prüfung oder schlägt sie fehl, ist dieser
   Entwicklungsnachweis unvollständig. Vor dem Merge müssen alle ausgewählten
   CI-Pflichtprüfungen erfolgreich sein. Marketplace-Image-/Hostprüfungen bleiben
   ausschließlich dem dokumentierten GitHub-gehosteten Wegwerfrunner vorbehalten.
7. **Nachweise festhalten:** ausgeführte Befehle, tatsächliche Ergebnisse und
   verbleibende Prüflücken in PR-Beschreibung und Abschluss nennen. Exitcodes
   korrekt auswerten. Keine pauschale Behauptung „alle Tests grün“ bei Teilprüfungen.

Auswahl, Voraussetzungen und Ausführungsgrenzen stehen in
[`docs/testing/lean-ci.md`](docs/testing/lean-ci.md). Eine reine Dokumentations-
oder Regeländerung löst dadurch keine vollständige Anwendungstestsuite aus.

## Vor dem Pushen

- **Jeden abgeschlossenen Feature- oder Umbau-Zweig über einen PR abschließen.**
  Sobald Umsetzung und lokale Prüfungen fertig sind, im Chat genau fragen:
  „Soll ich jetzt den PR erstellen und nach erfolgreichen Tests mergen?“ Ein
  „Ja“ autorisiert Branch-Push, PR-Erstellung, das Abwarten aller erfolgreichen
  Pflichtprüfungen, den Merge-Commit sowie anschließend das Löschen des Remote-
  und lokalen Feature-Zweigs und des zugehörigen Worktrees. Bei „Nein“ bleibt
  der geprüfte Zweig unverändert bestehen. Keine zusätzliche Auswahl mit
  mehreren Abschlussvarianten anbieten.
- **Die Bereinigung nach erfolgreichem Merge ist dauerhaft beauftragt.** Dafür
  keine weitere Freigabe einholen. Verbindlicher Ablauf und Grenzen stehen unter
  „Abschluss und Bereinigung“; die Rückfrage vor PR und Merge bleibt bestehen.
- **Den verbindlichen Vorabcheck oben vor jedem Branch-Push erfüllen.** Der PR
  bestätigt den für diese Änderung ausgewählten Prüfumfang. Nicht bei jedem
  Push oder jeder kleinen Änderung die gesamte Suite wiederholen.
- **Nur betroffene Funktionen prüfen.** Die Auswahl wird aus geänderten Dateien,
  ihren lokalen Imports und Angular-Vorlagen abgeleitet. Gemeinsame Bausteine
  beziehen ihre tatsächlichen Einsatzstellen ein. Fertige fachfremde Funktionen
  werden bei einer unabhängigen Änderung nicht erneut im Browser durchgespielt.
  Auswahl und Grenzen stehen in [`docs/testing/affected-test-selection.md`](docs/testing/affected-test-selection.md).
- **Neue Tests nach ihrem Nutzen auswählen.** Kein neuer Browsertest allein,
  weil eine Datei oder Ansicht geändert wurde. Bestehende passende Tests nutzen;
  neue Fälle für konkrete Fehler, wichtige Geschäftsabläufe oder bisher
  ungesicherte Risiken ergänzen. Berechnungen, Datumsgrenzen und Fehlerkombinationen
  möglichst mit schnellen Modell-, Service- oder Komponententests prüfen.
- **Browserumfang nach Risiko begrenzen.** Repräsentative betroffene Abläufe
  prüfen; zusätzliche Breiten, Hell/Dunkel, Touch und AXE nur dort kombinieren,
  wo die Änderung sie berührt. Eine reine Fachlogikkorrektur verlangt keine
  vollständige Geräte- und Darstellungsmatrix. Produktions-PWA, Offline und
  Updates behalten bei einschlägigen Änderungen ihren CI-Pflichtjob.
- **Eine geänderte Browserdatei ist keine Vollregression.** Bekannte wiederholte
  Geschäftsfälle auch dort mit den ausdrücklich registrierten Repräsentanten
  prüfen. Unterschiedliche Fehler-, Speicher- und Berechtigungsfälle erhalten;
  neue oder unbekannte Testtitel nicht durch pauschale Breiten-/Themefilter
  entfernen. Ein konkreter Darstellungsfehler erhält einen eigenständig benannten
  Fall für die auslösende Variante. Die gesamte Matrix bleibt bewusst ausführbar.
- **Breite technische Änderungen gezielt absichern.** Gemeinsame Konfiguration
  und unbekannte Abhängigkeiten können breite schnelle Anwendungstests und einen
  allgemeinen Browserkern erfordern. Anmeldung, Rechte, Datenintegrität,
  Migrationen und Anbieter-Schreibwege behalten ihre einschlägigen Pflichtfälle.
  Daraus folgt keine vollständige Browserregression für jeden solchen PR.
  Den vollständigen Lauf bewusst vor Beta-Meilensteinen oder zur Diagnose
  starten; kein täglicher oder wöchentlicher Automatismus.
- **Prüfwerkzeuge sind keine Anwendungsänderung.** Ausschließlich bekannte
  CI-Auswahl-, Ausführungs- und Nachweisdateien prüfen ihre betroffenen
  Script-/Workflowverträge und Syntax. Sie lösen keine unveränderten
  Anwendungs-, Dienst-, Browser- oder Imagejobs und keine Veröffentlichung aus.
  Die ausdrückliche Abgrenzung steht in `scripts/ci-tooling-paths.mjs`; keine
  ganzen Verzeichnisse ausnehmen. Gemischte Änderungen behalten ihren echten
  Laufzeitumfang. Geänderte Bau- oder Deploymentbefehle zusätzlich gezielt im
  betroffenen Ablauf nachweisen; daraus keine Vollprüfung aller Dienste ableiten.
- **Testregistrierung mitprüfen:** Bei neuen oder verschobenen Tests auch die
  zugehörigen Auswahlscripte, verbindlichen Soll-Listen und Suite-Prüfungen lokal
  ausführen. Ein einzeln bestandener Test belegt nicht, dass ihn die CI korrekt
  auswählt.
- **Browsernachweise passend zum Ablauf wählen.** Bestehende passende Browserfälle
  oder eine gezielte Bedienprüfung nutzen, wenn nur der Browser die Änderung
  sinnvoll nachweist. Kein neuer Browsertest allein wegen einer geänderten Datei.
  Tests gegen eine ruhende Vorschau ausführen; keinen parallelen Bau starten,
  der die Seite währenddessen neu lädt.
- **Unterschiede zur CI bei konkretem Anlass nachstellen.** Linux-, Ressourcen-
  oder Browserversionsgegenproben sind bei entsprechenden Fehlerhinweisen oder
  plattformabhängigen Änderungen sinnvoll. Sie sind keine zusätzliche lokale
  Pflicht bei jeder PWA- oder Browseränderung. Der Linux-Freigabenachweis erfolgt
  regulär in CI. Isolierte Diagnosekopien müssen alle benötigten Dateien
  einschließlich versteckter Baukonfigurationen enthalten.
- **CI-Fehler zuerst gezielt untersuchen:** den fehlgeschlagenen Fall anhand von
  Logs und Aufzeichnungen möglichst klein lokal nachstellen und nach der
  Korrektur gezielt prüfen, bevor ein neuer vollständiger Lauf startet.
  Unveränderte Wiederholungen nur bei begründetem Verdacht auf einen
  vorübergehenden Infrastrukturfehler; dann möglichst nur fehlgeschlagene Jobs
  wiederholen. Wiederholte gleiche Fehler untersuchen, statt erneut zu starten.
  Prüfbedingungen nicht abschwächen und erforderliche Prüfungen nicht umgehen.
- **`npm run verify`** bleibt für umfangreiche Integrationen, Fehlersuche und
  ausdrücklich gewünschte Gesamtprüfungen verfügbar. Es fährt Format, Lint,
  Typen, Workflow-Tests, Suite-Audit, alle Anwendungstests und den Bau.
- **Den Exitcode nicht durch eine Pipe messen.** `npm run verify | tail -20`
  meldet den Code von `tail` und sieht auch dann grün aus, wenn ESLint Fehler
  wirft. Richtig: `npm run verify > log 2>&1; echo $?`.
- `npm run typecheck` allein genügt nicht — `tsc` prüft **keine
  Angular-Vorlagen**. Eine Bindung an einen nicht existierenden Eingang kommt
  durch Typprüfung und Tests und fällt erst beim Bau auf.
- **Über einen grünen PR mit Merge-Commit veröffentlichen.** Nach dem Merge
  verwendet CI erfolgreiche PR-Prüfungen nur bei identischem Git-Dateistand
  und nachgewiesen passender konkreter Testauswahl erneut. Fehlt dieser Nachweis, laufen die
  Prüfungen automatisch. Direkte Pushes auf `master` nicht als Abkürzung nutzen.
- Für die Integration ist ausschließlich der aktuelle Stand von
  `origin/master` maßgeblich. Bereits abgeschlossene Zweige nicht als
  zusätzliche Grundlage zusammenführen; sie nach bestätigtem Merge nur noch
  anhand ihres nachweislich enthaltenen Stands aufräumen.
- Der Produktionsbau, Image-Smoke, sichere Migrationen und die Prüfung der
  öffentlich ausgelieferten Version bleiben vor beziehungsweise nach Deployment aktiv.
- **Migrationen gehören zum selben PR wie die Schemaänderung.** Die frühe
  CI-Prüfung erkennt Schema-Dateiänderungen ohne neue Migration und Änderungen
  bereits vorhandener Migrationen. Sie ersetzt keinen inhaltlichen Schemaabgleich.
- **Keine Prüfsummen von Hand pflegen.** Der Docker-Bau erzeugt das vollständige
  SQL-Paket einschließlich Integritätsliste automatisch. Review/Merge der SQL-Dateien
  ist die Freigabe; nach Merge läuft Backup → Migrationen → Anwendung → öffentlicher Check.
- **SQL-Review bleibt erforderlich:** normale Release-Migrationen müssen vollständig
  transaktional sein, ohne eigene Transaktionssteuerung, psql-Befehle oder externe
  Seiteneffekte. Riskante oder nichttransaktionale Schritte vor dem Merge gesondert
  planen und ausführen; sie dürfen nicht versehentlich in den automatischen Lauf geraten.

## Abschluss und Bereinigung

- **Eine Aufgabe erst nach dem Aufräumen als abgeschlossen melden.** Nach den
  erfolgreichen Pflichtprüfungen und dem bestätigten PR-Merge den Remote-Stand
  erneut abrufen. Prüfen, dass der tatsächlich freigegebene Aufgabenstand im
  aktuellen `origin/master` enthalten ist.
- **Den Aufgabenbranch auf beiden Seiten entfernen:** den zugehörigen Zweig auf
  GitHub löschen, sofern er noch besteht, und den lokalen Zweig nach dem Wechsel
  auf `master` löschen. Diese Schritte sind dauerhaft autorisiert und gehören
  ohne zusätzliche Rückfrage zum Abschluss. Nur den eigenen, nachweislich
  abgeschlossenen Zweig entfernen; zwischenzeitliche neue Änderungen erhalten.
- **Zusätzliche Arbeitskopien derselben Aufgabe ebenfalls entfernen.** Bei von
  der App verwalteten Worktrees das vorgesehene Archivierungswerkzeug verwenden.
  Vorher ungesicherte und von Git ignorierte Dateien prüfen: noch benötigte
  Berichte, eigene Hilfsdateien und lokale Konfiguration erhalten. Erneut
  erzeugbare Abhängigkeiten und Bauausgaben benötigen keine Sicherung.
  Verzeichnisverknüpfungen nicht rekursiv verfolgen oder deren gemeinsam genutzte
  Ziele löschen. Andere Aufgaben und die primäre Arbeitskopie nicht entfernen.
- **Lokal einen aktuellen, sauberen Hauptzweig hinterlassen.** Nach der
  Worktree-Bereinigung in der freien primären Arbeitskopie auf `master` wechseln,
  mit `git merge --ff-only origin/master` aktualisieren und mit
  `git fetch origin --prune` veraltete Remote-Verweise entfernen. Eigene temporäre
  Zwischenablagen nur nach vollständiger Übernahme oder Sicherung auflösen.
- **Den Abschluss tatsächlich prüfen:** aktueller lokaler `master`, keine
  ungesicherten eigenen Änderungen, kein lokaler oder entfernter Aufgabenbranch
  und kein überflüssiger Aufgaben-Worktree. Vorhandene fremde Arbeiten bleiben
  erhalten und werden bei Bedarf als Grund für eine verbleibende Abweichung genannt.
- **Unfertige Arbeit niemals für einen sauberen Status löschen.** Solange der PR
  offen ist, Prüfungen fehlschlagen, der Merge nicht bestätigt ist oder noch
  ungesicherte Änderungen vorhanden sind, den betroffenen Stand erhalten und
  den konkreten offenen Punkt nennen. Die dauerhafte Löschfreigabe gilt für
  abgeschlossene, im Hauptzweig enthaltene Aufgabenstände.

## Ordnerstruktur (feature-basiert)

Keine Dateien unsortiert auf oberster Ebene.

- **`core/`** — globale Services, Guards, Interceptors. Keine visuellen Komponenten.
- **`shared/`** — kleine wiederverwendbare Bausteine (Buttons, Pipes, Directives).
  Laden keine eigenen Daten vom Server.
- **`layout/`** — statisches Grundgerüst (Header, Footer, Sidebar).
- **`features/`** — nach Themen gruppiert, je mit `components/`, `models/`,
  `services/`, `[feature].component.ts`, `[feature].routes.ts`. Was nur ein
  Feature braucht, gehört strikt dorthin.
- **`features/marketplaces/`** — zuerst nach Plattform getrennt: `vinted/`, `ebay/`,
  `kleinanzeigen/`; `overview/` ist die Seite über alle Plattformen, `shared/` enthält
  nur, was mehrere Plattformen nutzen. `vinted/` ist zusätzlich nach Themen geteilt:
  `accounts/`, `listings/`, `photos/`, `messages/`, `sales/`, `statistics/`, `actions/`.
  Darunter liegen wie üblich `components/`, `models/`, `services/`.

Statische Dateien: `public/images/` (bevorzugt `.svg`/`.webp`), `public/icons/`,
`public/fonts/`, `public/sounds/`. Direkt in `public/`: `favicon.ico`,
`manifest.webmanifest`, `sw.js`.

## Angular

- Standalone Components; `standalone: true` **nicht** setzen (Standard seit v19).
- Signals: `input()`, `output()`, `model()`, `computed()`, `effect()`.
- Neue Control Flow Syntax: `@if`, `@for`, `@switch`, `@let` — nicht `*ngIf` etc.
- `changeDetection: ChangeDetectionStrategy.OnPush` immer setzen.
- **Niemals Inline-Templates.** HTML immer in eigene `.html`-Datei.
- **Kein** `@HostBinding`/`@HostListener` — stattdessen `host`-Objekt im Decorator.
- **Kein** `ngClass`/`ngStyle` — stattdessen `class`- und `style`-Bindings.
- `NgOptimizedImage` für statische Bilder (nicht für inline Base64).
- Reactive Forms statt Template-driven Forms.
- Lazy Loading für Feature-Routes.
- Keine Globals wie `new Date()` und keine Arrow-Funktionen im Template.
- Komponenten klein halten, eine Verantwortung je Komponente.
- Handgeschriebener Code (App, Dienste, Erweiterung, Edge Functions, Skripte) hat höchstens
  800 Zeilen je Datei. Größere Altbestände dürfen nicht wachsen; `cleanup:check` prüft das.

## TypeScript

- Strikte Typprüfung. Typinferenz bevorzugen, wenn der Typ offensichtlich ist.
- `any` vermeiden; bei Unsicherheit `unknown`.

## State & Services

- Beim Speichern eines manuellen Zuschnitts im Vinted-Inserat wird das
  zugeschnittene Foto zum neuen Flipbase-Original für Vorschau, Bearbeitung
  und Relists. Alte Dateien nur nach erfolgreichem Ersetzen und ohne weitere
  Verwendung entfernen. Rahmen, Größen- und Farbänderungen bleiben separate
  Marktplatzausgaben. Ein Anbieterabgleich darf die Originale nicht ersetzen.

- Signals für lokalen State, `computed()` für abgeleiteten State.
- **Kein** `mutate` auf Signals — `update` oder `set`.
- State-Transformationen rein und vorhersagbar halten.
- Services auf eine Verantwortung ausrichten, `providedIn: 'root'` für Singletons.
- `inject()` statt Constructor Injection.

## Styling

- Für Nutzer noch gesperrte Funktionen nicht still ausblenden. Die Aktion bleibt
  sichtbar, ist für Nutzer deaktiviert und trägt `app-locked-feature-badge`
  („Noch gesperrt“, für Admins „Nur Admin“). So bleibt jede Sperre auch für Admins
  sichtbar. Reine Admin-Bereiche wie die Plattformverwaltung sind davon ausgenommen.

- Keine ungefragten Info-, Warn- oder Erklärtexte in der Oberfläche ergänzen.
  Funktionen sollen durch klare Beschriftungen und ihre Bedienung verständlich sein.
  Hilfetexte nur auf ausdrücklichen Nutzerauftrag; redundante Erklärungen zu
  vorhandenen Labels oder Badges entfallen. Konkrete Fehler und notwendige
  Eingabevalidierung bleiben sichtbar.

- Vor UI-Änderungen `docs/design/admin-ui-guidelines.md` lesen. Dort stehen
  die aktuellen Apple-Quellen, der Maßvertrag und verbindliche Nutzerentscheidungen.
- Auf Seiten stehen die Aktionen oben rechts im Kopfbereich. In Modalen stehen
  die Dialogaktionen immer unten rechts im gemeinsamen Dialogfuß, die Hauptaktion
  zuletzt. Das gilt auch für große und mehrstufige Formulare. Im Dialogkopf
  bleibt oben rechts nur das Schließen-Symbol.
- Das helle Logo-Gelb `#fcc601` bleibt der primäre Markenakzent. Nicht ungefragt
  durch Orange, Goldbraun oder ein anderes Gelb ersetzen.
- Radien, Schatten, Dichte und Bewegung anhand der dokumentierten Referenz
  umsetzen. Native Apple-Aussagen, Kit-Beispiele und Flipbase-Webwerte trennen.
  Ungeprüfte Schätzwerte nicht als Originalwerte ausgeben.
- Designanpassungen erhalten die bestehende Seitenanordnung, Spaltenzuordnung,
  Abschnittsreihenfolge und Funktionen. Layoutänderungen nur mit gesondertem
  Auftrag. Vorher-/Nachhervergleiche vollständig oder klar als Ausschnitt zeigen.
- Für normale Aktionen, Felder, Auswahl und Dialoge vorhandene Shared Components
  verwenden. Fehlende Rollen dort ergänzen, keine parallelen lokalen Varianten.
- Fachseiten steuern nur Platzierung und Außenabstände. Keine inneren Controls
  per Nachfahrenselektor, ::ng-deep, Inline-Stil oder !important überschreiben.
  Widersprüchliche Altregeln entfernen; keine neue Vorrangregel darüberlegen.
- Normale Buttonicons über den icon-Eingang setzen, kein SVG im Textslot.
  Touch-Zusatzflächen dürfen keinen Eingabetext überlagern.
- Labels, Pflichtangaben, Hinweise und Fehler über app-form-field vereinheitlichen.
  Technische/native Spezialflächen nur nach den dokumentierten Ausnahmen.
- Shared-UI-Prüfung und repräsentative betroffene Verbraucher nach Risiko in
  Hell/Dunkel beziehungsweise mit Maus/Touch prüfen; keine vollständige Matrix
  aller Verbraucher bei jeder Änderung. Historische Shopify-Regeln haben keinen
  Vorrang vor dem aktuellen Vertrag.
- Auf Nutzerauftrag umfasst die Gestaltung auch Ausgaben, Steuer/DATEV,
  Bankabgleich und Auswertung vollständig. Bestehende Anordnung, Berechnungen,
  Beleg-/Druckdarstellung und Export-/Speicherabläufe erhalten.

- Tailwind-Klassen direkt im HTML. Eigene CSS-/SCSS-Dateien vermeiden.
- SCSS nur, wenn es nicht anders geht (komplexe Animationen) oder das HTML durch
  zu viele Klassen unlesbar würde.

## Accessibility

- Muss alle AXE-Checks bestehen.
- Muss WCAG AA erfüllen: Fokus-Management, Farbkontrast, ARIA-Attribute.

---

# Supabase

## Lokales Docker unter Windows

- Vor Docker-Startversuchen [den lokalen Startablauf](docs/testing/local-docker-start.md) beachten: erst Erreichbarkeit im richtigen Benutzerkontext prüfen, Zugriffsfehler nicht mit einer beendeten Engine verwechseln.
- Eine beendete Docker-Desktop-App über den normalen Windows-Weg per Computer Use starten. Den hier fehlgeschlagenen direkten versteckten Start nicht wiederholen. Laufende andere Projekte nicht für Starttests anhalten.

## Architektur

- Backend in `supabase/`: `schemas/`, `migrations/`, `seed.sql`, `config.toml`.
  Änderungen an Tabellen und Rechten **immer über Migrations**, niemals händisch
  in der Weboberfläche.
- `createClient` **nur** im `src/app/core/services/supabase.service.ts`.
  Tabellenabfragen in dedizierten Feature-Services, nie direkt in UI-Komponenten.
- Auth-Zustand (`onAuthStateChange`) nur im `SupabaseService`. Sitzung als
  `signal<Session | null>(null)`. Login-UI in `src/app/features/auth/`.
- Zugangsdaten in `src/environments/environment.ts` (Projekt-URL und
  Publishable/Anon Key). Diese Schlüssel sind im Frontend sicher — **solange RLS
  aktiviert ist**. Der Service-Role-Key darf nie in einen Frontend-Bau geraten.
- Nach jedem `db pull` oder jeder Migration Typen neu erzeugen:
  `npx supabase gen types typescript --local > src/app/core/models/supabase.types.ts`

## Schemadateien aufteilen

- Schema deklarativ in **mehreren** Dateien unter `supabase/schemas/` pflegen,
  nicht in einer großen. Sie werden in der Reihenfolge von `schema_paths` in
  `supabase/config.toml` ausgeführt.
- **Zahlenpräfixe** benutzen, damit die Reihenfolge ausdrücklich ist, nicht
  zufällig: `10_core.sql`, `20_purchases.sql`, `30_inventory.sql`,
  `40_sales.sql`, `50_sniper.sql`. Was auf anderes verweist, bekommt die höhere
  Zahl; Zehnerschritte lassen Platz zum Einschieben.
- **Ein Themenbereich, eine Datei.** Das hält Unterschiede lesbar und verhindert,
  dass zwei Assistenten dieselbe Datei umbauen.
- **Jede Funktion steht genau einmal**, in der Datei ihres Themas, mit ihren Rechten
  direkt darunter. Änderungen an dieser Stelle vornehmen, nicht in einer späteren Datei
  neu definieren. Sie darf Tabellen und Funktionen späterer Dateien nutzen. Kein
  `do`-Block darf Funktionstexte per `pg_get_functiondef` umschreiben: Der Text in der
  Datei muss der gültige sein. `check-schema-registration.test.mjs` prüft beides.
- **Migrationen übernehmen den vollständigen Funktionstext aus der Schemadatei**, nicht
  aus einer älteren Migration. Sonst gehen spätere Rechteprüfungen verloren. Auch
  `revoke` und `grant` von Hand übernehmen, `db diff` lässt sie oft aus. Der Datenbank-Job
  vergleicht Funktionen, Tabellen-, Spalten-, Ansichts- und Sequenzrechte sowie Trigger
  und Zugriffsregeln beider Seiten.
- **Alle Tabellen bleiben im Postgres-Schema `public`.** Getrennte
  Postgres-Schemas (Namensräume) nicht anlegen — PostgREST, die generierten Typen
  und der Client gehen von `public` aus.
- Migrations werden erzeugt, nicht von Hand in `supabase/migrations/` geändert:
  `supabase db diff --use-migra -f <name>`. Ohne `--use-migra` liest das installierte
  Werkzeug die Schemadateien nicht. **Die erzeugte Datei danach ansehen** — der Abgleich
  erfasst nicht jede Änderung und zeigt auch ältere Abweichungen.

## Migrationsdateien

- Dateiname `YYYYMMDDHHmmss_short_description.sql` (UTC).
- Kopfkommentar mit Zweck und betroffenen Tabellen/Spalten.
- SQL in Kleinbuchstaben. Destruktive Befehle ausführlich kommentieren.
- Bei neuen Tabellen **immer RLS aktivieren**.

## Row Level Security

- Jede neue Tabelle **muss** RLS aktiviert haben, mit expliziten Policies.
- **Separate Policy je Operation** (`select`, `insert`, `update`, `delete`) und je
  Rolle (`anon`, `authenticated`). Nicht kombinieren, kein `FOR ALL`.
- Immer `(select auth.uid())` statt `auth.uid()` (Performance).
- Immer Rolle mit `TO` angeben.
- `SELECT`: nur `USING`. `INSERT`: nur `WITH CHECK`. `UPDATE`: beides.
  `DELETE`: nur `USING`.
- Policy-Namen als kurze beschreibende Texte in Anführungszeichen.
- `PERMISSIVE` bevorzugen, `RESTRICTIVE` vermeiden.
- Indexes auf alle Spalten setzen, die in Policies vorkommen.

## SQL Style

- Schlüsselwörter klein, `snake_case` für Tabellen und Spalten.
- Tabellennamen plural, Spaltennamen singular.
- Jede Tabelle braucht `id` (`identity generated always`), sofern nicht anders
  festgelegt, und einen `comment on table`.
- Foreign Keys: Singular des Tabellennamens + `_id` (z. B. `user_id`).
- Datumsformat ISO 8601. Bei komplexen Abfragen CTEs bevorzugen.

## SQL-Funktionen

- Standard `SECURITY INVOKER`; `SECURITY DEFINER` nur wenn nötig.
- Immer `set search_path = ''` und vollqualifizierte Namen (`public.tabelle`).
- Explizite Ein- und Ausgabetypen. `IMMUTABLE`/`STABLE` bevorzugen.
- Bei Trigger-Funktionen das `CREATE TRIGGER`-Statement mitliefern.

## Realtime

- Immer `broadcast` für Datenänderungen. **Niemals `postgres_changes`.**
- `presence` nur extrem sparsam (Online-Status).
- Kanäle spezifisch benennen: `scope:entity:id`, immer `private: true`,
  Ereignisnamen in `snake_case`.
- `DestroyRef` für Cleanup nutzen. Live-Daten in Signals halten.

## Edge Functions

- Web- und Deno-Core-APIs vor externen Abhängigkeiten.
- Geteiltes in `supabase/functions/_shared/`, per relativem Pfad importieren.
- Keine Bare Specifiers — immer `npm:` oder `jsr:` mit Version. Node-APIs mit
  `node:`-Präfix. `Deno.serve` statt `serve` aus `deno.land/std`.
- Dateien nur nach `/tmp` schreiben. Lange Hintergrundarbeit mit
  `EdgeRuntime.waitUntil(promise)`.
- Vordefiniert: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`,
  `SUPABASE_DB_URL`.
