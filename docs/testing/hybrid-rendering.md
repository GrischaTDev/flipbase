# Angular-Erstaufruf und Hydration

## Auslieferung

Der Produktionsbau rendert mit Angular 22 serverseitig genau die öffentlichen
Formulare `/kuendigen` und `/widerrufen` vor. Auf dem Webserver läuft weiterhin
statisches Nginx hinter Caddy. Die getrennte Landingpage und die Regeln für
Suchmaschinen bleiben unverändert.

- `src/main.server.ts` registriert ausschließlich die öffentlichen Vertragsrouten.
  Es gibt keine Sitzung, keine Supabase-Abfrage und keinen HTTP-Transfercache im
  statischen Bau. Ein Renderfehler bricht den Bau ab.
- Nur vorgerendertes HTML aktiviert Hydration. Das Formular ist sofort sichtbar
  und bleibt bis zur Routen- und Updatefreigabe gesperrt. Die Startfläche bleibt
  für Fehler und Wiederholen verfügbar. Inkrementelle Hydration bietet auf diesen
  kurzen Formularseiten keinen eigenen nachrangigen Bereich. Das zugehörige
  Inline-Skript für Event Replay wäre mit der bestehenden CSP unvereinbar.
- `npm run build` führt nach Angular `scripts/write-pwa-assets.mjs` aus. Dabei
  wird `index.csr.html` zur neutralen `index.html`. Alle drei Dokumente erhalten
  dieselbe Baukennung. Der Service Worker liefert für kontrollierte Navigationen
  und offline ausschließlich die neutrale Hülle. Nginx sendet die öffentlichen
  Formulare ohne Umleitung mit `no-store` und den bisherigen Sicherheitsheadern.
- Geschützte Ziele bleiben im Browser hinter den bisherigen Guards. Die
  Supabase-Sitzung wird dort wiederhergestellt. Für eine personalisierte
  Übersicht wäre eine Laufzeit auf dem Server mit sicherer Sitzungsübergabe,
  serverseitiger Prüfung von Benutzer, Arbeitsbereich und Rechten pro Aufruf
  sowie einem getrennten Antwort- und Worker-Cache nötig. Im statischen Bau
  fehlen diese Voraussetzungen.

## Vergleich vom 22.12.2026

Optimierte Produktionsbauten auf `9c04d3dfb`, einmal ohne Änderungen und einmal
isoliert mit dem Hybridumbau, jeweils unter der Produktions-CSP. Der lokale
PWA-Testserver lief auf zwei Ports mit blockierten externen Aufrufen und ohne
Service Worker. Pro Seite und Variante fünf frische Chromium-Kontexte mit
1250 × 950 CSS-Pixeln, Reihenfolge abwechselnd. Median in Millisekunden ab
Navigationsbeginn, gemessen im ersten Animationsframe mit sichtbarer Überschrift
und nach Freigabe des Formulars.

| Einstieg  | Sichtbar im Client | Sichtbar mit Hydration | Bedienbar im Client | Bedienbar mit Hydration |
| --------- | -----------------: | ---------------------: | ------------------: | ----------------------: |
| Kündigung |                138 |                     85 |                 138 |                     142 |
| Widerruf  |                134 |                     50 |                 134 |                     135 |

Ein weiterer Durchgang mit zwei Sekunden Verzögerung von `main-*.js` zeigte
die Überschriften nach 46 und 49 ms gegenüber 2120 und 2133 ms. Bedienbar
wurden die vorgerenderten Formulare nach 2109 und 2133 ms. Die Überschriften
blieben dieselben DOM-Elemente und verschoben sich um 0 CSS-Pixel. Gültige
Testeingaben aktivierten die Sendeaktion. Das initiale Paket einschließlich
CSS stieg von 946 auf 979 kB, geschätzte Übertragung von 207 auf 217 kB.
Die Werte beschreiben den lokalen Erstaufruf. Die frühere Sichtbarkeit
bedeutet keine nachgewiesene Beschleunigung der Bedienung.

Der Fall `public contract forms` in `e2e/pwa-production.spec.ts` hält das
Hauptskript zurück und prüft die neutrale Dashboard-Hülle, sichtbares und
gesperrtes Formular, Wiederverwendung des DOM, Position und Eingabe.
`npm run test:pwa:scripts` prüft zusätzlich Startfehler, Baukennung und
Offline-Inventar.
