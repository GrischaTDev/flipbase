# Startzeit der App messen

`scripts/measure-app-start.mjs` startet einen oder mehrere Produktionsbauten in Chromium und misst, wann der Rahmen bedienbar ist (`usable`), wann der erste Umsatz erscheint (`revenue`) und wann er aus der Datenbank bestätigt ist (`current`). Zeigt ein Bau zuerst den gespeicherten Stand, liegt `current` später als `revenue`. Eine Datenbank ist nicht nötig: Die API ist nachgebildet und antwortet mit fester Verzögerung. Sie liegt wie in Produktion unter einer eigenen Adresse, damit der Browser seine Vorabanfragen stellt.

## Aufruf

Benötigt Node 24, installierte Projektabhängigkeiten, Chromium für Playwright und `openssl`.

```sh
node node_modules/@angular/cli/bin/ng.js build --configuration=production,pwa-testing --output-path=.superpowers/start-builds/after
node scripts/measure-app-start.mjs --build vorher=.superpowers/start-builds/before --build nachher=.superpowers/start-builds/after
```

- `--runs 5` legt die Aufrufe je Fall fest, `--profile desktop` oder `--profile mobile` beschränkt das Profil, `--json <Datei>` speichert das Ergebnis und `--requests` listet die Anfragen.
- Ein älterer Bau braucht das `write-pwa-assets.mjs` seines eigenen Stands neben dem Ordner `browser`. Sonst erhält er Verbesserungen aus dem aktuellen Skript.
- Während der Messung keinen Bau und keine Tests starten.

## Fälle

| Fall          | Bedeutung                                                              |
| ------------- | ---------------------------------------------------------------------- |
| `first-visit` | Angemeldet, aber ohne Service Worker und ohne gespeicherte Dateien     |
| `next-day`    | Service Worker aktiv, Zugangstoken abgelaufen, Vorabanfragen verfallen |
| `reload`      | Erneutes Laden kurz nach dem letzten Aufruf                            |

Desktop rechnet mit 40 ms je Anfrage. Mobil rechnet mit 150 ms, vierfach gedrosselter CPU und 1,25 MB/s.

## Ergebnis vom 24. Dezember 2026

Median aus fünf abwechselnden Aufrufen, in Millisekunden bis zum ersten richtigen Umsatz:

| Fall          | Desktop vorher | Desktop nachher | Mobil vorher | Mobil nachher |
| ------------- | -------------: | --------------: | -----------: | ------------: |
| `first-visit` |           3157 |             462 |         4715 |          4116 |
| `next-day`    |            660 |             401 |         2569 |          1570 |
| `reload`      |            429 |             285 |         1770 |          1187 |

## Ergebnis vom 26. Dezember 2026

Kennzahlen aus der Datenbank statt aus vollständigen Tabellen, verglichen mit dem `master` desselben Tages. Ablauf und Einheit wie oben:

| Fall          | Desktop vorher | Desktop nachher | Mobil vorher | Mobil nachher |
| ------------- | -------------: | --------------: | -----------: | ------------: |
| `first-visit` |            511 |             493 |         4500 |          4379 |
| `next-day`    |            428 |             422 |         2003 |          1852 |
| `reload`      |            328 |             269 |         1463 |          1321 |

Je Aufruf entfallen sieben bis acht Anfragen. Das nachgebildete Konto hat nur einen Verkauf, der Nutzen wächst mit den Daten. Die Abrufe der Übersicht für ein Konto mit 1000 Verkäufen und 260 Einkäufen gegen eine lokale Datenbank, Median aus fünf Läufen über die API:

| Abruf                              |   Zeit | Umfang  |
| ---------------------------------- | -----: | ------- |
| Vorher: alle Verkäufe und Einkäufe | 270 ms | 8981 KB |
| Nachher: Monat samt Vormonat       |  98 ms | 55 KB   |
| Nachher: Jahr samt Vorjahr         |  96 ms | 53 KB   |

Übertragung über das Mobilfunknetz und Rechenzeit im Browser kommen beim bisherigen Weg noch hinzu.

## Ergebnis vom 26. Dezember 2026: letzter Stand sofort

Die Übersicht öffnet mit dem gespeicherten Stand, verglichen mit dem `master` desselben Tages. Median aus fünf Aufrufen in Millisekunden:

| Fall                  | Erster Umsatz vorher | Erster Umsatz nachher | Bestätigter Umsatz nachher | Bedienbar vorher | Bedienbar nachher |
| --------------------- | -------------------: | --------------------: | -------------------------: | ---------------: | ----------------: |
| Desktop `first-visit` |                  509 |                   518 |                        518 |              409 |               412 |
| Desktop `next-day`    |                  414 |                   275 |                        402 |              310 |               286 |
| Desktop `reload`      |                  255 |                   238 |                        303 |              196 |               238 |
| Mobil `first-visit`   |                 4409 |                  4319 |                       4319 |             3985 |              3942 |
| Mobil `next-day`      |                 1731 |                  1016 |                       1758 |             1326 |              1380 |
| Mobil `reload`        |                 1108 |                  1007 |                       1234 |              874 |              1072 |

Beim ersten Aufruf gibt es noch keinen Stand. Beim direkten Neuladen ist der Gewinn klein, weil die nachgebildete API fast so schnell antwortet, wie das Gerät die Seite aufbaut. Der bestätigte Umsatz kommt dort 48 bis 126 ms später, weil die Seite mit Werten statt mit leeren Flächen aufgebaut wird. Der erste Umsatz wartet nicht mehr auf die Datenbank. Je langsamer sie antwortet, desto größer ist der Gewinn.

## Grenzen

- Die nachgebildete API liefert ein kleines Konto. Rechenzeit der echten Datenbank und große Datenmengen sind in den Startzeiten nicht enthalten.
- Die Werte vergleichen zwei Bauten auf demselben Rechner. Sie sind keine Vorhersage für einzelne Geräte.
