# Aktionen-Drawer: Ursache, Korrektur und Prüfung

Stand: 14. Dezember 2026. Phase 8 des Phasenplans wurde auf Nutzerwunsch vorgezogen.
Quellstand der ursprünglichen Diagnose: `aa01f032f25d1e977c8fc802feb70de34348610b`.
Die freigegebene Umsetzung basiert auf dem aktualisierten `master` bei
`d2c1b44ffb3f442de64287e9acbad9ae78ad4ded`.
Arbeitszweig: `juna/fix-actions-drawer-motion`.

**Status:** Umsetzung und ursprüngliche lokale Prüfung abgeschlossen. Am 15. Dezember 2026 wurde auch die separate Freigabe für PR, erfolgreiche
Pflichtprüfungen, Merge und Bereinigung erteilt. Der geprüfte Stand wird vor dem
Push mit dem aktuellen Hauptzweig zusammengeführt; PR, CI und Veröffentlichung
werden anschließend nachgewiesen.

## Fehlerbild und Ursache

Beim Öffnen soll die Leiste über 250 Millisekunden von rechts einfahren. Stattdessen
erscheint sie praktisch sofort vollständig. Kleine Gegenbewegungen während des
verbleibenden Übergangs lassen die Oberfläche zusätzlich unruhig wirken.

Die gemeinsame Modal-Direktive setzt direkt nach dem Rendern den Tastaturfokus.
Das Ziel liegt zu diesem Zeitpunkt durch `translateX(100%)` noch außerhalb des
sichtbaren Bereichs. Der äußere Drawer hat `overflow-hidden`: Er blendet überstehende
Inhalte aus, lässt aber das automatische Scrollen zum Fokusziel zu. Der Browser
verschiebt deshalb den äußeren Container gleichzeitig mit der CSS-Animation.

Die vorhandene Kurve enthält keinen Überschwinger. Breite und Höhe der äußeren
Leiste sind bereits fest; nachladende Inhalte haben einen eigenen Scrollbereich.
Eine bloß längere Animationsdauer würde den bestätigten Auslöser nicht beseitigen.

Quellbelege:

- [Modal-Direktive](../../src/app/shared/directives/modal-dialog.directive.ts):
  `afterNextRender`, `fokussiereErstesElement()` und dessen `focus()`-Aufruf.
- [Modal-Shell](../../src/app/shared/components/modal-shell/modal-shell.component.ts):
  äußeres `overflow-hidden`, feste Drawer-Maße und getrennte Varianten.
- [Drawer-Animation](../../src/app/shared/components/modal-shell/modal-shell.component.scss):
  `drawer-enter-from-right` von `translateX(100%)` nach `none` in 250 Millisekunden.
- [Aktionsmenü](../../src/app/features/marketplaces/components/vinted-action-overview-menu/vinted-action-overview-menu.component.ts):
  unmittelbares `opened.set(false)` in `close()`.

## Isolierter Browsernachweis

Chromium `158.0.8127.0`, bereitgestellt durch `@sparticuz/chromium@158.0.1`.
Die Reproduktion liest die aktuellen Drawer-, Dialog- und Motion-Stile direkt aus
dem Repository. Nur die Fokusoption wird zwischen den beiden Gegenproben geändert.

Desktop: 1440 Pixel Fensterbreite, 512 Pixel Drawer-Breite.

| Messung direkt nach dem Startfokus          | Bisheriges `focus()` | Gegenprobe mit `preventScroll: true` |
| ------------------------------------------- | -------------------: | -----------------------------------: |
| Horizontaler Scrollstand der äußeren Fläche |               512 px |                                 0 px |
| Linke Kante der Leiste                      |               928 px |                              1440 px |
| Noch aktive Verschiebung durch CSS          |              +512 px |                              +512 px |
| Endposition der linken Kante                |               928 px |                               928 px |

Damit steht die bisherige Variante schon bei ihrem Startfokus an der Endposition,
obwohl der CSS-Übergang noch vollständig aussteht. In der Gegenprobe bleibt der
Fokus im Dialog und die Leiste fährt sichtbar und monoton von rechts hinein.

36 isolierte Kombinationen decken sofortigen Inhalt, nach 80 Millisekunden
eingefügten Inhalt und Wiederöffnen nach 45 Millisekunden ab; jeweils Desktop
1440 Pixel und Telefon 390 Pixel sowie normale und reduzierte Bewegung. Auf dem
Telefon beträgt der ungewollte Scrollversatz 390 Pixel. Die Kontrollvarianten
mit `preventScroll: true` beziehungsweise ohne Fokusverschiebung behalten einen
horizontalen Scrollstand von null. Bei reduzierter Bewegung gibt es schon im
Ausgangsstand keinen solchen Versatz, weil die Einfahranimation entfällt.

Dies belegt die Browserursache. Die nachfolgenden historischen Gegenproben und der
abschließende Umsetzungsnachweis sind getrennt aufgeführt.

## Gegenprobe in der Angular-Anwendung

Die echte Anwendung wurde vom unveränderten Quellstand gebaut und mit ihrer
vorhandenen synthetischen `mockActionOverview`-Fixture geöffnet. Die Gegenprobe
setzt ausschließlich zur Laufzeit `overflow: clip` auf die äußere Fläche des
Aktions-Drawers. Die übrigen Stile, die Fokuslogik und der Anwendungscode bleiben
identisch.

| Szenario                                             | Unveränderter Stand                 | Gegenprobe mit `overflow: clip`                          |
| ---------------------------------------------------- | ----------------------------------- | -------------------------------------------------------- |
| Desktop, Inhalt sofort verfügbar                     | Sprung um 512 px direkt beim Fokus  | Kein Sprung, vollständige Einfahrt                       |
| Desktop, Inhalt wird während des Öffnens nachgeladen | Derselbe Sprung um 512 px           | Kein Sprung; 0 → 2 Aktionszeilen ohne Geometrieänderung  |
| Telefonbreite 390 px                                 | Sprung um 390 px direkt beim Fokus  | Kein Sprung, vollständige Einfahrt                       |
| Reduzierte Bewegung                                  | Im isolierten Nachweis ohne Versatz | Keine Animation, unveränderte Position, Scrollstand null |

Die Desktop-Paarprobe misst beim Startfokus `x: 1440 → 928` innerhalb von rund
0,3 Millisekunden. Mit der einzelnen Änderung bleibt die Leiste zunächst bei
`x: 1440` und fährt anschließend bis `x: 928`. Der größte gemessene Schritt
entgegen der Öffnungsrichtung ist in der Gegenprobe null; im Original treten
nach dem sofortigen Sprung noch Schwankungen bis rund 0,82 Pixel auf.

Alle sieben gezielten Diagnoseszenarien erfüllten ihre jeweilige Erwartung:
Die drei Originalfälle reproduzierten den Fehler, die vier Gegenproben vermieden
ihn beziehungsweise respektierten reduzierte Bewegung. Escape und Rückfokus zum
Auslöser funktionierten in allen sieben Fällen. Keine nicht abgedeckte externe
Anfrage verließ die vollständig gemockte Testansicht.

Ausgeführt mit Node 24, den gesperrten Projektabhängigkeiten und Chromium
`158.0.8127.0`. Der Angular-Bau der Vorschau war erfolgreich. Dies war ein gezielter
Diagnosenachweis vor der Umsetzung, kein vollständiger Preflight, kein CI-Lauf
und keine native Safari-/iPad-Prüfung. Vorschau und Browser wurden nach der
Messung beendet.

## Umgesetzte Korrektur

### Öffnen

Nur die äußere Fläche der Variante `presentation="drawer"` mit
`drawerStyle="flush-right"` erhält `overflow-clip`. Damit kann der
Startfokus diese Fläche nicht mehr verschieben. Der innere Inhaltsbereich bleibt
vertikal scrollbar. Diese Variante verwendet derzeit ausschließlich das
Aktionsmenü; der Standard-Drawer im DealMonitor bleibt unverändert.

Die Gegenprobe mit `preventScroll` dient dem Ursachennachweis. Eine allgemeine
Änderung aller Fokusaufrufe ist für den vorgeschlagenen Fix nicht nötig. Andere
Dialoge können ausdrücklich ein tiefer liegendes Eingabefeld fokussieren; deren
normales Scrollen zum Feld bleibt erhalten.

Die vorhandene Öffnungsdauer von 250 Millisekunden bleibt bestehen.
Entscheidend ist, dass die Bewegung wieder tatsächlich sichtbar abläuft.

### Schließen

Die Modal-Shell erhält für dieselbe Drawer-Variante einen begrenzten
Schließablauf über die Web Animations API. Sie gleitet in 200 Millisekunden von
ihrer aktuellen Position nach rechts, blendet den Hintergrund aus und gibt
`closed` erst nach dem Ende der Bewegung aus. Dadurch bleiben Fokusfalle und
Hintergrundsperre aktiv, solange die Leiste sichtbar ist.

Ein Schließen während des Einfahrens beginnt am aktuellen Transform und an der
aktuellen Deckkraft.
Ein fester Neustart von der vollständig geöffneten Position würde einen neuen
Sprung erzeugen. Mehrfache Schließanforderungen werden zusammengefasst; beim
Zerstören einer Instanz werden ihre ausstehenden Abschlüsse verworfen. Ein alter
Abschluss darf einen später geöffneten Drawer weder schließen noch fokussieren.
Bei reduzierter Bewegung erfolgt das Schließen unmittelbar. Wird diese Einstellung
während der Ausfahrt aktiviert, werden die laufenden Animationen abgeschlossen.
Fehlt die Animationsschnittstelle, schließt der Drawer unmittelbar. Der letzte
Animationszustand bleibt bis zum tatsächlichen DOM-Abbau erhalten; ein vorzeitiges
Zurücksetzen würde den Drawer kurz wieder an seiner Ausgangsposition zeigen.

Eine reine `animate.leave`-Ergänzung am bestehenden `@if` reicht nicht: Angular
verzögert zwar die Entfernung des Knotens, führt die Destroy-Hooks der enthaltenen
Direktive aber bereits aus. Die Hintergrundsperre würde dadurch zu früh fallen.
Der umgesetzte Ablauf hält die bestehende Instanz bis zum Ende aktiv.

## Betroffene Bereiche

- `modal-shell.component.ts` und `.html`: Rolle der äußeren Fläche,
  Schließanforderung, Bewegung und Abschluss. Die vorhandene SCSS-Einfahrt bleibt
  unverändert.
- Bestehende Komponentenprüfungen der Modal-Shell: einmaliger Abschluss,
  vorzeitige Zerstörung und unveränderte andere Dialogvarianten.
- `e2e/vinted-action-overview.spec.ts`: gezielter Bewegungstest mit Zwischenframes.
- `scripts/playwright-pr-smoke.test.mjs`: tatsächliche Testtitel und Sollzahlen
  der repräsentativen Auswahl; die Auswahlregeln bleiben unverändert.
- Dieses Protokoll und `docs/AI-CHANGELOG.md`.

Fachlogik, Aktionswarteschlange, Anbieterzugriffe und gespeicherte Daten gehören
nicht zur Korrektur.

## Prüflücke und Abnahme

Der bestehende Bewegungstest prüft den ersten Keyframe und die endgültige rechte
Kante. Der bestätigte Fehler endet ebenfalls korrekt und kann daher trotz eines
erfolgreichen Tests sichtbar bleiben.

Für die Umsetzung gelten folgende Abnahmekriterien:

1. Die äußere Drawer-Fläche bleibt während des Öffnens bei `scrollLeft = 0`.
2. Die Leiste gleitet monoton von rechts zur Endposition; ihre Breite und Höhe
   bleiben auch bei nachladenden Inhalten stabil.
3. Schließen über das Symbol, Escape und die freigegebene Hintergrundfläche
   führt zum selben sanften Ausfahren.
4. Schließen während des Einfahrens und schnelles Wiederöffnen erzeugen weder
   einen Positionssprung noch einen verspäteten fremden Abschluss.
5. Fokus, Tab-Umlauf, Rückfokus und Hintergrundsperre bleiben bis zum passenden
   Abschluss korrekt. Der innere Inhalt lässt sich weiter scrollen.
6. Reduzierte Bewegung schaltet das Gleiten ab. Ein repräsentativer zentrierter
   Dialog und der Standard-Drawer behalten ihr bisheriges Verhalten.
7. Gezielte Formatierung, `preflight:plan` und der ausgewählte lokale `preflight`
   einschließlich Angular-Bau werden vor dem PR am umgesetzten Stand ausgeführt.
   Die ausgewählten CI-Prüfungen folgen vor dem Merge.

## Risiken, Rückweg und offene Punkte

Das wesentliche Risiko liegt im verzögerten Schließen: Fokus und Hintergrund
dürfen nicht vorzeitig freigegeben werden. Ein Abbruch der laufenden Bewegung
oder ein Kontextwechsel darf keinen späteren Abschluss zurücklassen. Deshalb
bleibt die Änderung auf die eine Drawer-Variante begrenzt und erhält dafür
gezielte Prüfungen.

Es sind keine Migrationen oder Änderungen gespeicherter Daten erforderlich.
Der spätere Fix lässt sich über einen geprüften Revert des zugehörigen PRs
zurücknehmen. Andere offene Phasen werden nicht mit diesem Zweig vermischt.

Es ist keine zusätzliche fachliche Entscheidung zur Umsetzung nötig. Die Freigabe
für PR und Merge liegt vor; vor dem Merge müssen die ausgewählten
CI-Pflichtprüfungen erfolgreich sein.

## Nachweis der Umsetzung

Die erweiterten Komponententests wurden zuerst am unveränderten Produktcode
ausgeführt. Drei neue Lebenszyklusfälle schlugen erwartungsgemäß fehl, weil
`closed` sofort ausgegeben wurde. Nach der Korrektur bestanden alle 16 Tests der
Modal-Shell. Sie prüfen den einmaligen Abschluss nach beiden Animationen, mehrfaches
Schließen, Zerstörung während der Ausfahrt, reduzierte Bewegung einschließlich
Einstellungswechsel und das unveränderte Schließen anderer Dialogvarianten.

Auch der neue Desktop-Browserfall wurde vor der Korrektur ausgeführt und zeigte
den ursprünglichen Versatz von 512 Pixeln bei erwartetem Scrollstand null.
Die vier neuen Bewegungsfälle prüfen echte Zwischenpositionen für Desktop und
Telefon mit nachladendem Inhalt, frühes Schließen und sofortiges Wiederöffnen
sowie reduzierte Bewegung. Die bisherigen repräsentativen Fachfälle bleiben in
der Auswahl erhalten.

### Abschließender lokaler Stand

Node `24.24.0`, npm `11.13.0`, gesperrte Projektabhängigkeiten und Chromium
`158.0.8127.0`. Angular-Vorschau und Bau verwenden `NG_BUILD_MAX_WORKERS=2`,
damit parallele Bauarbeiter die verfügbare Speichermenge nicht überschreiten.
Browserprüfung und abschließender Vorabcheck liefen nacheinander gegen einen
unveränderten Produktstand.

| Prüfung                                                                                                             | Tatsächliches Ergebnis                                                                 |
| ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `npm exec --no -- prettier --write -- <eigene Dateien>`                                                             | Alle sieben geänderten Dateien gezielt formatiert; keine fremden Änderungen            |
| `npm run preflight:plan` gegen frisch abgerufenes `origin/master`                                                   | Sieben betroffene Pfade; lokale Prüfung und zusätzlicher CI-Umfang getrennt            |
| `npm run preflight`                                                                                                 | Exitcode 0; lokale Entwicklungsprüfungen erfolgreich                                   |
| Im Vorabcheck: Lockfiles, `format:check`, `lint`, Typprüfung, Suite-Audit, Altlastenvergleich und Shared-UI-Prüfung | Erfolgreich                                                                            |
| Im Vorabcheck: betroffene Skriptverträge                                                                            | 163 Tests bestanden                                                                    |
| Im Vorabcheck: Modal-Shell                                                                                          | 16 Komponententests bestanden                                                          |
| Im Vorabcheck: `npm run build` einschließlich Angular-Vorlagen und PWA-Dateiprüfung                                 | Erfolgreich                                                                            |
| Repräsentativer Browserumfang der Aktionenübersicht                                                                 | 14 unterschiedliche Fälle bestanden: vier Bewegungsfälle und zehn vorhandene Fachfälle |
| `git diff --check`                                                                                                  | Erfolgreich                                                                            |

Die drei normalen Bewegungsfälle wurden nach einer unabhängigen Prüfung der
Messung nochmals ausgeführt. Sie verlangen nun echte Zwischenpositionen, stabile
Breite und Höhe sowie Escape und Shift+Tab im selben Browserdurchlauf. Der
Tastaturtest belegt sowohl das Abfangen des Tabs als auch den tatsächlichen
Fokuswechsel innerhalb des noch ausfahrenden Drawers. Der Reduced-Motion-Fall
prüft im selben Browserdurchlauf, dass keine Ausfahranimation startet, und wartet
anschließend auf Angulars DOM-Abbau und den Rückfokus.
Die zehn unveränderten repräsentativen Fachfälle bestanden in einem getrennten
Lauf. Es wurde nicht die vollständige Geräte-/Farbmatrix wiederholt.

Ein erster Diagnosebau wurde wegen der verfügbaren Speichermenge beendet; die
begrenzte Zahl der Bauarbeiter und nacheinander ausgeführte Prüfungen behoben das
Umgebungsproblem. Ein anfänglicher Telefon-Test hatte den Auslöser vor dessen
Vorhandensein gespeichert. Nach Korrektur der Messvorbereitung erfüllte der
unveränderte Produktfix alle Erwartungen. Die bestehenden Hinweise zur
Vite-Konfigurationsladung und zur npm-Umgebungsoption sind keine fehlgeschlagenen
Prüfungen.

### Noch ausstehender CI-Nachweis

Der Plan verlangt auf GitHub zusätzlich Migrationsumfang und SQL-Paket,
Workflow-Syntax, die ausgewählten Workflowverträge, Testorchestrierung, die
betroffenen schnellen Tests weiterer Shared-UI-Verbraucher sowie die
Browsergruppen `ui-layout` und `changed-ui`. Diese Prüfungen wurden hier nicht als
vollständige CI nachgebaut. Sie müssen vor dem Merge erfolgreich sein. Eine native
Safari-/iPad-Prüfung wurde nicht durchgeführt.

Diese Nachweise beschreiben den zunächst ungepushten Stand. Die gesonderte
Freigabe für PR und Merge wurde am 15. Dezember 2026 erteilt; der Abschluss am
aktuellen Hauptzweig wird unten ergänzt.

## Integration für den freigegebenen PR am 15. Dezember 2026

Der frisch abgerufene Hauptzweig `eb4344c` enthält zusätzlich die PRs #906 und
#907. Sie betreffen den Artikel-Prüfstatus und die Worker-Anmeldung. Modal-Shell,
Modal-Direktive, Aktionsmenü, zugehörige Browser-Fixtures und Auswahlregeln wurden
dort nicht geändert. Die 14 vorhandenen Browsernachweise bleiben für diesen
unveränderten Drawer-Ablauf gültig.

Bei der Zusammenführung betraf der einzige Konflikt die neuen Einträge am Anfang
von `docs/AI-CHANGELOG.md`; beide Seiten bleiben vollständig erhalten. Im
Produktcode war keine Konfliktauflösung erforderlich. Der lokale Pflichtcheck
wurde am integrierten Stand erneut ausgeführt: `preflight:plan` bestätigt denselben
Auswahlhash `5f64cdeda7beeb741a3901f8cb3d65d228e299123448b117ef7298a7adcbcda7`;
`preflight` beendet alle ausgewählten lokalen Prüfungen mit Exitcode 0. Die 163
Skriptverträge, 16 Modal-Shell-Tests und der Angular-Bau bestehen erneut. Format,
Lint, Typen, Suite-Audit, Lockfiles und Shared-UI-Prüfung sind ebenfalls erfolgreich.
Nach diesem Lauf wurde ausschließlich diese Ergebnisdokumentation ergänzt und
erneut formatiert; der geprüfte Anwendungscode bleibt unverändert. Die
ausgewählten GitHub-Pflichtprüfungen folgen vor dem freigegebenen Merge.

## Korrektur der Reduced-Motion-Messung in PR #908

Im ersten CI-Lauf `49419617625` bestand der Fall für reduzierte Bewegung nicht:
Die unmittelbare `count()`-Abfrage direkt nach Escape lieferte noch einen Dialog.
Der Trace zeigt die Abfrage nur 3,7 Millisekunden nach Abschluss der Tastatureingabe;
der folgende Bildnachweis zeigt bereits den geschlossenen Drawer mit Rückfokus.
Die gezielte lokale Wiederholung reproduzierte denselben Fehler. Der synchrone
`closed`-Ausgang der Komponente entfernt den DOM erst in Angulars anschließendem
Renderdurchlauf; die Abfrage hatte diese beiden Schritte gleichgesetzt.

Die Browserprüfung löst Escape und die Abfrage von `getAnimations()` auf Drawer
und direktem Hintergrund jetzt im selben Browserdurchlauf aus. Beide müssen exakt
null Animationen melden. Erst danach wartet `toHaveCount(0)` auf den DOM-Abbau und
prüft den Rückfokus. Die vorhandene Komponentenprüfung sichert weiterhin ab, dass
`closed` synchron ausgegeben wird. Es wurden weder Zeitgrenzen erhöht noch
Anwendungsabläufe verändert.

- Ursprünglicher Fall, gezielt mit Abbruch beim ersten Fehler: Exitcode 1,
  erwartete Anzahl 0, tatsächlich 1.
- Korrigierter Fall, `--grep='bleibt bei reduzierter Bewegung' --repeat-each=5`:
  fünf erfolgreiche Wiederholungen, Exitcode 0.
- Gezielte Negativprobe mit vorübergehend entferntem Reduced-Motion-Zweig:
  Exitcode 1 direkt an der Animationsprüfung; Fläche und Hintergrund melden
  jeweils eine statt null Animationen. Der Produktcode wurde anschließend
  bytegleich wiederhergestellt.

Die drei normalen Bewegungsfälle sowie die Browsergruppe `ui-layout` bestanden
bereits im ersten CI-Lauf. Nach der Messkorrektur wird der vorgeschriebene lokale
Vorabcheck erneut ausgeführt und der PR aktualisiert. Der endgültige
CI-Freigabenachweis gehört zum neuen PR-Stand.
