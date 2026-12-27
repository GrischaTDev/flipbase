# Schneller App-Start, öffentliche Seiten und SSR: überarbeiteter Plan

Stand: 24. Dezember 2026. Grundlage: `origin/master` auf `118ae03ec` (PR #1050), Angular 22.3.4, offizielle Angular-Dokumentation und Quelltext, Abrufe der öffentlichen Seiten. Status: Vorschlag, noch nichts umgesetzt und keine Laufzeitmessung mit Testkonto.

Der Plan ersetzt den vorherigen SSR-Entwurf (Stand PR #1034). Was daraus übernommen wird, steht am Ende.

## Ergebnis in Kürze

1. **Für Suchmaschinen und KI-Antworten zählt flipbase.de, nicht die App.** `app.flipbase.de` sendet für alles `noindex, nofollow`, und Crawler haben kein Konto. SSR hinter der Anmeldung bringt dort nichts.
2. **Der App-Start ist vor allem durch seine Ladekette langsam.** Mindestens fünf API-Runden laufen nacheinander, der Code der Übersicht lädt erst danach. SSR würde diese Kette teilweise auf den Server verlegen, aber nicht auflösen.
3. **Wiederkehrende Nutzer würden von SSR zunächst nichts merken.** Ihr Service Worker beantwortet fast jede Navigation mit der lokal gespeicherten Hülle.
4. **Empfohlene Reihenfolge:** Startkette kürzen, Übersicht auf dem Server berechnen, letzten Stand lokal anzeigen. Unabhängig davon die öffentlichen Seiten ausbauen. Über SSR der Übersicht danach anhand einer Messung entscheiden.

Angular selbst ordnet Dashboards und Verwaltungsbereiche dem Rendern im Browser zu und Marketingseiten dem Vorrendern ([Rendering-Strategien](https://angular.dev/guide/routing/rendering-strategies)).

## Welche Technik wofür

| Bereich                                         | Technik                                                  | Grund                                                                |
| ----------------------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------------- |
| Startseite, Preise, Funktionen, Ratgeber        | Statisches HTML auf flipbase.de                          | Vollständiger Inhalt ohne JavaScript, bereits in Betrieb             |
| Öffentliche Rechner, später viele Inhaltsseiten | Eigenes Angular-Projekt, vorgerendert mit Hydration      | Vorhandene Bausteine nutzbar, kein Node-Server, kein neues Framework |
| `/kuendigen`, `/widerrufen`                     | Vorgerendert wie heute                                   | Läuft seit PR #1034                                                  |
| Übersicht und übrige App                        | Browser, mit kurzer Startkette und lokalem letzten Stand | Wirkt auch mit Service Worker und bei schlechtem Netz                |
| Übersicht beim Erstbesuch oder auf neuem Gerät  | SSR nur nach bestandener Messung (Etappe 5)              | Einziger Fall, in dem SSR deutlich mehr leisten könnte               |

## Was heute beim Öffnen der Übersicht passiert

| Runde | Abfrage                                                                      | Beleg                                                                   |
| ----- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 1     | Sitzung beim Server prüfen, Profil laden, Zugänge laden (parallel)           | `auth.service.ts` `initAuth`, `workspace-access.service.ts`             |
| 2     | Konto laden                                                                  | `workspace.service.ts` `fetchAccount`                                   |
| 3     | Rolle laden, obwohl die Zugangsabfrage sie bereits liefert                   | `fetchMemberRole`; `list_my_workspace_access` gibt `member_role` zurück |
| 4     | Zugänge erneut laden, weil Eltern- und Kindroute nacheinander geprüft werden | `app.routes.ts:212-213`; Angular-Router `runCanActivateChecks`          |
| –     | Erst jetzt Code für Rahmen und Übersicht laden                               | `loadComponent` nach den Guards                                         |
| 5     | Alle Verkäufe mit Artikeln, Einkäufen und Medien, ohne Zeitraumgrenze        | `sales.service.ts` `fetchSales`                                         |
| 6     | Verkaufsstand des Inventars, bei aktivem Shop nötig für Gewinn und Marge     | `inventory.service.ts`                                                  |

Zusätzlich gefunden:

- **Vorabanfragen des Browsers.** Die App spricht mit `api.flipbase.de`, einer anderen Herkunft. Der Browser fragt deshalb vor jeder neuen Adresse zuerst per `OPTIONS` nach. Der Server erlaubt das Merken für eine Stunde, je Adresse. Beim ersten Start am Tag kann sich jede Runde dadurch etwa verdoppeln. Die tatsächliche Wirkung wird in Etappe 0 gemessen.
- **Mögliche fehlende Daten.** Lokal liefert die Datenbank höchstens 1000 Zeilen je Abfrage (`supabase/config.toml:18`). Verkäufe, Einkäufe, Inventar und Lagerbewegungen laden ohne Seitenaufteilung. Die Grenze gilt auch in Produktion (am 24. Dezember 2026 gelesen). Kein Konto erreicht sie bisher, das größte liegt je Tabelle unter 200 Zeilen. Ab 1000 Zeilen wären Kennzahlen ohne Fehlermeldung unvollständig. Etappe 2 beseitigt das für die Übersicht.
- **Lesen löst Schreiben aus.** Beim Start oder beim Öffnen der Übersicht können laufen: fällige Serienausgaben buchen, Beta-Zugang aktivieren, Marktplatzauswahl anlegen, Offline-Einkäufe übertragen, Push-Registrierung reparieren, eBay-Zugang erneuern, Fehler melden.

## Etappen

### 0 · Messen und die 1000-Zeilen-Frage klären

- Produktionsbau gegen eine isolierte lokale Datenbank messen, mit einem kleinen Konto und einem Konto über 1000 Verkäufen.
- Drei Einstiege trennen: Erstbesuch, Rückkehr mit aktivem Service Worker, installierte App. Jeweils Desktop und gedrosseltes Mobilnetz mit realistischer Verzögerung zur API, mindestens 30 Aufrufe je Variante.
- Erfassen: Rahmen sichtbar, erste richtige Zahl, erste mögliche Bedienung, Anzahl der Anfragen einschließlich Vorabanfragen, übertragene Datenmenge.
- Den Produktionswert der Zeilengrenze lesend prüfen. Erledigt: Die Grenze gilt, betroffen ist noch kein Konto. Die Korrektur muss deshalb nicht vorgezogen werden.
- Der Messablauf wird ein wiederholbares Skript. Etappe 5 verwendet genau dieselbe Messung.

### 1 · Startkette kürzen

**Stand 24. Dezember 2026:** umgesetzt und gemessen, siehe [Startzeit der App messen](../testing/app-start-measurement.md).

- Das Konto wird gleichzeitig mit der Zugangsprüfung gelesen, die Rolle kommt aus der Zugangsprüfung. Runden 2 und 3 entfallen ohne neue Datenbankfunktion und ohne Migration. Geöffnet wird das Konto erst nach bestätigtem Zugang.
- Das Ergebnis der Zugangsprüfung gilt genau für die laufende Navigation. Runde 4 entfällt. Jeder neue Seitenwechsel prüft weiterhin neu, damit ein Rechteentzug sofort wirkt.
- Ist eine lokale Sitzung vorhanden, laden Rahmen und Zielseite parallel zur Prüfung. Das sind öffentliche Programmdateien ohne Kundendaten. Angezeigt wird die Seite erst nach der Prüfung.
- Das Profil lädt bereits gleichzeitig mit der Zugangsprüfung und bremst in der Messung nicht. Es bleibt unverändert.
- Verbindung zur API früh aufbauen. Zeigt Etappe 0 einen spürbaren Anteil der Vorabanfragen, die API zusätzlich unter der App-Adresse erreichbar machen. Dabei den Sitzungsschlüssel im Browser fest vergeben: Er leitet sich heute aus der API-Adresse ab, sonst würden alle Nutzer abgemeldet.
- Die Updatefreigabe hielt den Erstbesuch nachweislich drei Sekunden auf, obwohl es dort keinen älteren Stand abzulösen gibt. Sie entfällt nur in diesem Fall. Für installierte Stände gilt sie unverändert.

**Ziel:** höchstens zwei API-Runden bis zur ersten richtigen Zahl statt fünf bis sechs. Interne Seitenwechsel verlieren keine Prüfung.

### 2 · Übersicht auf dem Server berechnen

**Stand 26. Dezember 2026:** umgesetzt und gemessen, siehe [Startzeit der App messen](../testing/app-start-measurement.md). Erlös, Kosten und Ergebnis je Verkauf kommen aus derselben Datenbankfunktion wie in der Verkaufsliste. Ausgaben, Einkaufssummen und Bestand berechnet die Übersicht nicht mehr, weil sie nur im entfernten alten Design standen.

- Eine rein lesende Datenbankfunktion liefert Kennzahlen, Vergleich, Verlauf und die ersten Verkaufszeilen für Konto, Zeitraum, Plattform und Zeitzone. Sie läuft mit den Rechten des Nutzers.
- Die Regeln aus `createReportForRecords` müssen exakt gelten, auch bei Erstattungen, stornierten Verkäufen und offenen Einkaufskosten. Alte und neue Berechnung laufen in Tests gegen dieselben Datensätze und müssen auf den Cent übereinstimmen.
- Die Übersicht lädt keine vollständigen Tabellen mehr. Andere Seiten behalten ihre Datenwege zunächst.
- Fällige Serienausgaben werden getrennt vom Lesen gebucht, weiterhin genau einmal. Danach aktualisieren sich nur die betroffenen Werte.
- Für ladende Bereiche feste Flächen vorsehen, damit nichts springt. Texte und Anordnung bleiben.

### 3 · Letzten Stand sofort zeigen

**Stand 26. Dezember 2026:** für die Übersicht umgesetzt und gemessen, siehe [Startzeit der App messen](../testing/app-start-measurement.md).

- Nach erfolgreichem Laden speichert die App ausschließlich die Werte, die auf der Übersicht zu sehen waren. Beim nächsten Öffnen erscheinen sie sofort und werden im Hintergrund ersetzt.
- Gespeichert wird im lokalen Speicher des Browsers statt wie zuerst geplant in der IndexedDB. Er ist beim Start ohne Wartezeit lesbar und bei der Abmeldung sofort gelöscht. Es bleibt ein kleiner Stand je Nutzer und Kontoauswahl, ohne Bestellnummern und Folgeseiten.
- Er gilt nur für denselben Nutzer mit demselben Konto, derselben Rolle und denselben Rechten. Der Zeitraum muss noch derselbe sein: Der Dezember erscheint nicht im Januar.
- Gelöscht wird bei Abmeldung, Kontowechsel des Nutzers, Rechteänderung, Datenformatwechsel und nach sieben Tagen.
- Ist die Zugangsprüfung fertig, sobald der Code der Seite geladen ist, öffnet die Übersicht wie bisher bestätigt. Sonst würde sie zweimal kurz hintereinander aufgebaut.
- Ein älterer Stand trägt seinen Zeitpunkt. Bis Zugang und Updateprüfung abgeschlossen sind, ist die ganze Seite gesperrt. Geladen und gebucht wird erst nach bestätigtem Zugang.
- **Freigegeben am 26. Dezember 2026:** Der Stand erscheint, sobald eine passende lokale Sitzung vorhanden ist, also kurz vor der Serverprüfung. Ein gerade entferntes Teammitglied könnte so für einen Moment Zahlen sehen, die es auf diesem Gerät schon gesehen hatte. Lehnt die Prüfung ab, verschwinden sie und werden gelöscht. Bleibt sie ohne Antwort, startet die App neu und wartet wie bisher auf die Prüfung. Ohne Verbindung erscheint kein Stand.
- Bewährt sich das, folgen Kleiderschrank, Entwürfe und Verkäufe mit der jeweils ersten sichtbaren Seite.

### 4 · flipbase.de für Suche und KI-Antworten ausbauen

Unabhängig von den Etappen 0 bis 3, in eigenem Zweig.

**Stand 26. Dezember 2026:** weitgehend umgesetzt. Vorhanden sind `/en/`, Vorschaubild, strukturierte Daten, Themenseiten, Ratgeber, Preisseite, beide Rechner und eine Fehlerseite für unbekannte Adressen. Die Rechner laufen als eigenes Skript, ein getrenntes Angular-Projekt war dafür nicht nötig. Offen sind die fachliche Prüfung der Steuertexte, der Indexstatus in der Search Console und das Entfernen gelöschter Seiten beim Deploy.

**Ausgangslage:** Die Seite ist zur Indexierung freigegeben, der Text steht vollständig im HTML. Es gibt aber nur eine einzige indexierbare Seite. Deutsch und Englisch liegen gemeinsam auf derselben Adresse. Vorschaubild und strukturierte Daten fehlen.

1. **Startseite ordnen:** Hauptüberschrift oder Unterzeile nennt Reselling und Software. Vorschaubild ergänzen. Überschriften der Produktdemo zurückstufen.
2. **Eine Sprache je Adresse:** Englisch nach `/en/` mit gegenseitigen Sprachverweisen verschieben oder entfernen. Google empfiehlt [eigene Adressen je Sprache](https://developers.google.com/search/docs/specialty/international/managing-multi-regional-sites).
3. **Strukturierte Daten:** Betreiber, Website und Software mit wahren Angaben, keine erfundenen Bewertungen. Vorher `scripts/verify-landing-deployment.mjs` und `landing-template.spec.ts` anpassen: Beide erlauben genau vier Skripte und würden die Auslieferung stoppen.
4. **Erste eigene Seiten:** Preise, Funktionen für Vinted-Reseller, Differenzbesteuerung und Belege (steuerlich gegenlesen lassen). Mit sichtbarem Stand, eigenen Beispielen, internen Links und Eintrag in der Sitemap.
5. **eBay-Gebührenrechner öffentlich:** erstes Ziel für das eigene Angular-Projekt. Die Berechnung liegt bereits getrennt in `ebay-fees.ts` und braucht keine Anmeldung. Erklärung und Gebührentabelle stehen im HTML, der Rechner wird per Hydration bedienbar. Kein Supabase, kein Service Worker, getrennt vom App-Bau.
6. **Auslieferung:** gelöschte Seiten müssen beim Deploy verschwinden, unbekannte Adressen brauchen eine Fehlerseite.

**Zu KI-Antworten:** Wichtige Inhalte müssen im ersten HTML stehen. In der verfügbaren Messung führten GPTBot, OAI-SearchBot, ClaudeBot und PerplexityBot kein JavaScript aus ([Vercel, 2024](https://vercel.com/blog/the-rise-of-the-ai-crawler)). Google verlangt [keine besonderen KI-Dateien](https://developers.google.com/search/docs/appearance/ai-features). `llms.txt`, FAQ-Markup und Textvarianten für KI sind deshalb nicht eingeplant.

Shop, Community und Nutzerdaten bleiben nicht öffentlich. Der Shop enthält noch vorgetäuschte Zahlungen und Platzhalter in den Rechtstexten.

### 5 · Entscheidung über SSR der Übersicht

**Zurückgestellt am 26. Dezember 2026:** Wiederkehrende Nutzer erhalten die App vom Gerät und sehen seit Etappe 3 sofort den letzten Stand. SSR würde nur beim Erstbesuch oder auf einem neuen Gerät helfen, bräuchte aber einen weiteren Serverdienst und eine getrennte Serversitzung. Das Folgende bleibt als Grundlage, falls die Frage erneut aufkommt.

Ein Prototyp in der isolierten Umgebung tritt gegen die beschleunigte App aus den Etappen 1 bis 3 an.

**Weiterverfolgen, wenn alle Punkte erfüllt sind** (Schwellen sind Vorschläge):

- Die erste richtige Zahl erscheint beim Erstbesuch am 75. Perzentil mindestens 20 % früher.
- Die Bedienung wird höchstens 5 % später möglich.
- Wiederkehrende Nutzer starten nicht langsamer.
- Der Server verträgt den zusätzlichen Prozess auch bei zwei aktiven Cloud-Browsern.

Bei den zwei vorgerenderten Formularen wurde die Überschrift früher sichtbar (138 auf 85 ms), die Bedienung aber nicht schneller (138 auf 142 ms), siehe [Messung](../testing/hybrid-rendering.md).

**Technische Bedingungen für den Fall einer Zusage:**

- **Sitzung:** Heute nur im Browser gespeichert. Browser und Server dürfen nicht dasselbe Erneuerungstoken verwenden, sonst drohen Abmeldungen. Zu prüfen ist eine getrennte Serversitzung mit eigenem Widerruf. Eine bloße Kopie des Zugriffstokens reicht nicht: Es gilt laut Betriebsdoku 15 Minuten, der erste Start am Tag fiele fast immer auf die Hülle zurück.
- **Konto:** Die Auswahl gilt pro Tab und ist dem Server unbekannt. Er rendert nur bei genau einem Konto oder mit geprüfter Konto-ID in der Adresse.
- **Schreibschutz:** Der Renderer liest ausschließlich, mit Nutzerrechten und nie mit Administratorschlüssel. Alle oben genannten Startdienste brauchen eine Serverfassung ohne Wirkung.
- **Service Worker:** Server-HTML nur bei identischer Baukennung übernehmen, sonst die lokale Hülle. Neues HTML mit alten Skripten hat schon einmal den Start abgebrochen (KI-Zustimmungsseite). Personalisiertes HTML wird nie gespeichert. `/push/open` bleibt bei der Hülle.
- **Betrieb:** Node hinter Nginx mit Speicher- und CPU-Grenze, Zeitlimit und automatischem Rückfall auf die Hülle. Neue Dienste müssen auf dem Server zunächst von Hand eingerichtet werden. Angular-SSR braucht zeitnahe Sicherheitsupdates.

### 6 · Seiten ohne sichtbares Nachladen

**Umgesetzt am 26. Dezember 2026 und in der veröffentlichten App nachgemessen (v0.599.1):** Eigene Fotos erscheinen höchstens 50 ms nach der Seite. Kleiderschrank, Entwürfe, Mediathek, Einkäufe und Verkäufe zeigen beim Durchklicken keine sichtbaren Ladezustände mehr.

Vor der Umsetzung gemessen in der veröffentlichten App (schneller Anschluss, ein Konto, je ein Durchlauf, ohne Service Worker):

| Seite                | Ladehinweis, erster Besuch | Letztes sichtbares Bild, erster Besuch | Ladehinweis, zweiter Besuch | Letztes sichtbares Bild, zweiter Besuch |
| -------------------- | -------------------------: | -------------------------------------: | --------------------------: | --------------------------------------: |
| Kleiderschrank       |                      0,6 s |                             über 5,0 s |                      keiner |                                   0,7 s |
| Entwürfe (1 Entwurf) |                      0,3 s |                                  0,5 s |                      keiner |                                  sofort |
| Mediathek            |                      0,6 s |                                  4,2 s |                      keiner |                                   0,7 s |
| Einkäufe             |                      0,2 s |                           keine Bilder |                       0,2 s |                            keine Bilder |
| Verkäufe             |                      0,3 s |                                  1,1 s |                       0,3 s |                                   0,4 s |

Nach einem Neuladen der Mediathek war das letzte von 66 Bildern erst nach 9,7 s da.

Ursachen vor der Umsetzung:

- Kleiderschrank, Entwürfe und Mediathek luden Originalbilder. Im Kleiderschrank waren es bis zu 3,2 MB für eine 287 Pixel breite Karte.
- Bildadressen galten nur für die laufende Sitzung. Nach einem Neuladen entstanden neue Adressen, und der Browser lud dieselben Bilder erneut.
- Einkäufe und Verkäufe merkten sich ihre Liste nicht und fragten bei jedem Besuch neu ab.
- Beim Öffnen fragte `VintedAccountActionStore` dieselben Kontoaktionen bis zu sechsmal nacheinander ab, weil jeder Live-Kanal beim Verbinden alle Konten neu lud. Ein Seitenaufruf kam so auf 76 bis 101 Anfragen in den ersten Sekunden.

Umsetzung:

1. Karten und Listen zeigen verkleinerte Bilder: 96 Pixel in Tabellen, 320 in der Mediathek, 600 (Breite) im Kleiderschrank und bei Entwürfen. Originale bleiben unverändert. Kann der Server ein Bild nicht verkleinern, erscheint wie bisher das Original.
2. Verkleinerte Bilder bleiben bis zu 30 Tage auf dem Gerät, höchstens 1200 Stück. Der Schlüssel enthält Person und Speicherpfad. Abmelden löscht alle.
3. Einkäufe und Verkäufe zeigen beim erneuten Öffnen sofort die zuletzt gelesene Seite und lesen den neuen Stand im Hintergrund. Die Listen liegen nur im Arbeitsspeicher.
4. Verbinden sich mehrere Live-Kanäle, folgt eine gemeinsame Abfrage statt einer je Konto.
5. Rund eine Sekunde nach dem Start lädt die App diese fünf Seiten im Hintergrund vor, nur mit passender Berechtigung. Bilder der geöffneten Seite haben Vorrang. Bei eingeschaltetem Datensparmodus werden keine Bilder vorgeladen.

Vergleich in der isolierten Umgebung (48 Inserate, 12 Entwürfe, 60 Mediathekbilder mit je 1,5 MB, 200 Verkäufe, 120 Einkäufe; 50 Mbit/s, 40 ms Laufzeit; Übersicht acht Sekunden geöffnet, danach erster Klick auf jede Seite, je ein Durchlauf):

| Seite          | Ladehinweis vorher | Letztes sichtbares Bild vorher | Ladehinweis jetzt | Letztes sichtbares Bild jetzt |
| -------------- | -----------------: | -----------------------------: | ----------------: | ----------------------------: |
| Kleiderschrank |              0,8 s |                          2,5 s |            keiner |                 mit der Seite |
| Entwürfe       |              0,1 s |                          3,3 s |            keiner |                 mit der Seite |
| Mediathek      |              0,2 s |                          3,3 s |            keiner |                 mit der Seite |
| Einkäufe       |              0,3 s |                   keine Bilder |            keiner |                  keine Bilder |
| Verkäufe       |              0,5 s |                          1,2 s |            keiner |                         0,3 s |

Die Datenmenge für diesen Rundgang sank von 78,8 auf 1,3 MB, nach einem Neustart der App auf 0,3 MB. Das Startpaket wuchs um 1,2 kB. Auf einem neuen Gerät bleibt der allererste Abruf nötig; wer in der ersten Sekunde klickt, kann ihn noch sehen.

### 7 · Seiten erst zeigen, wenn sie vollständig sind

**Umgesetzt am 27. Dezember 2026, in der veröffentlichten App v0.603.2 nachgemessen; die dort gefundenen Reste sind im folgenden Schritt behoben.** Nach Etappe 6 erschienen auf vielen Seiten einzelne Werte, Knöpfe und Bilder sichtbar später als der Rest.

Gemessen in der veröffentlichten App v0.599.1 beim Durchklicken, ein Durchlauf, Zeit der letzten sichtbaren Änderung nach dem Klick:

| Seite            | Was nachkam                               | Zeitpunkt |
| ---------------- | ----------------------------------------- | --------: |
| Inserate         | Bilder                                    |    394 ms |
| DATEV            | Kennzahlen und Tabelle                    |    806 ms |
| Vinted-Übersicht | Guthaben, Bilder                          |    476 ms |
| Vinted-Konten    | Knöpfe, Cloud-Plätze, Profilbilder, Namen |    490 ms |
| Versandscheine   | Beschriftung „QR-Code“                    |    855 ms |
| Vinted-Statistik | Diagramm                                  |    773 ms |
| Tarife           | Preis je weiterem Platz                   |    316 ms |
| Versand          | Tabelle                                   |    509 ms |

Umsetzung:

1. Ein Klick auf eine vorbereitete Seite lädt zuerst ihre Werte und Bilder; solange bleibt die bisherige Seite sichtbar. Nach höchstens 1,5 s (bis v0.603.2: 0,7 s) erscheint die Seite auch ohne sie, mit ihrem bisherigen Ladezustand. Beim Neuladen gilt dieselbe Frist, in der der Startbildschirm steht. Hintergrund und Klick teilen sich dieselbe Vorbereitung.
2. Guthaben, Zusatzzahlen, Versandscheine und Statistik zeigen beim erneuten Öffnen den letzten Stand desselben Kontos, bis die neue Antwort da ist. Ein Konto-, Rollen- oder Rechtewechsel verwirft ihn.
3. Drei kleine Angaben bleiben zusätzlich höchstens sieben Tage auf dem Gerät: der angezeigte Tarif samt Preis je Platz, die Freigabe für neue Cloud-Konten und welche Versandscheine einen QR-Code enthalten. Abmelden löscht sie. Buchungen verwenden immer den geprüften Stand vom Server.
4. Zugeschnittene Fotos wurden bei jeder Aktualisierung neu berechnet und verschwanden dafür kurz. Der fertige Ausschnitt bleibt jetzt im Arbeitsspeicher.
5. Regelmäßige Abfragen im Hintergrund ändern Knöpfe und Hinweise nicht mehr. Vorher wechselte „Offene Entwürfe“ unter Verkäufe ohne Entwürfe alle 30 Sekunden kurz auf „…“.
6. Inserate, Versand und DATEV lesen große Datenmengen. Ihre Daten lädt die App deshalb erst beim Klick und nicht schon nach dem Start.

7. Das gilt für alle Seiten der App: Marktplätze, Artikel, Einkauf, Verkauf, Finanzen, Stammdaten, Shop, Einstellungen, Tarife, Community, Etiketten und Adminbereich, jeweils samt Formularen und Detailseiten. Eine vorbereitete Antwort wird genau einmal übergeben und verfällt nach zehn Sekunden oder sobald sich Konto, Rolle oder Betreiberrecht ändern.
8. Das eBay-Logo erschien nach einem Klick einen Moment später, weil die Seitenleiste dieselbe Datei als Maske lud. Die Maske hat jetzt eine eigene Datei.

Geprüft in der isolierten Umgebung mit nachgebildeten Antworten, 87 Seiten, je ein Durchlauf für Klick, Neuladen und erneutes Öffnen, mit künstlich 90 oder 250 ms je Abfrage. Übrig blieben Meldungen aus unvollständigen Beispieldaten, vor allem im Adminbereich; dort belegen Komponententests die Übergabe. Bei 250 ms je Abfrage überschritten einige Vinted-Seiten die damalige Frist von 0,7 s, wenn direkt nach dem Start geklickt wird, und zeigten dann noch einen Ladezustand oder ein späteres Bild.

Nachmessung in v0.603.2: Beim zweiten Öffnen bewegte sich auf Mediathek, Tarifen, Versandscheinen, Abonnement und den eBay-Seiten nichts mehr. Diese Reste blieben und sind danach behoben worden:

| Seite                                    | Was noch auffiel                                                | Behebung                                                                                                                                             |
| ---------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Marktplatz-Übersicht                     | Inserate erschienen Konto für Konto, eine Aufrufzahl verschwand | Die Liste erscheint, wenn alle Konten geantwortet haben, spätestens nach zwei Sekunden. Fällt eBays Aufrufabfrage aus, bleibt der letzte Wert stehen |
| Tarife, Abonnement, eBay (erstes Öffnen) | Server brauchte länger als 0,7 s                                | Frist 1,5 s; dafür markiert das Menü den angeklickten Punkt sofort                                                                                   |
| Versandscheine                           | „PDF“ wechselte zu „QR-Code“                                    | Die ersten zwölf Scheine werden vor dem Anzeigen geprüft                                                                                             |
| Vinted-Übersicht                         | Bilder kamen später                                             | Die gezeigten Bilder werden vorab geladen                                                                                                            |
| Vinted-Statistik                         | Diagramm kam 32 ms später                                       | Das Diagramm ist vor dem ersten Bild bereit                                                                                                          |
| Inserate                                 | Fehlende Bilder wechselten zum Platzhalter                      | Nicht abrufbare Bilder zeigen fünf Minuten lang direkt den Platzhalter                                                                               |
| Vinted Sniper                            | Karten rutschten beim Öffnen ein                                | Nur danach eintreffende Artikel werden animiert                                                                                                      |

Lokal mit verzögerten Antworten gemessen: Der Menüpunkt ist nach rund 20 ms markiert, das Diagramm steht mit dem ersten Bild der Seite. Antwortet eBay erst später als rund 3,5 s nach dem Klick, kommen dessen Inserate in der Marktplatz-Übersicht weiterhin nach. Nachgemessen in v0.605.1: Beim ersten Öffnen kamen in der Marktplatz-Übersicht 3 von 11 Bildern bis zu 1,3 s später und auf der Tarifseite der Preis je Platz 45 ms später; die übrigen Seiten blieben bis auf einzelne kleine Bilder ruhig. Dabei fiel auf, dass die eBay-Statistik ihre Zahlen verlor, wenn sich ihre beiden Abrufe gegenseitig blockierten; das ist behoben. Ein echtes Handy wurde noch nicht geprüft.

Bewusst weiterhin mit sichtbarem Laden:

- einzelne Community-Beiträge, Chat-Meldungen und Datenschutzfälle, weil der Server sie mit dem Abruf als gelesen vermerkt oder den Zugriff protokolliert,
- die Einrichtung über die Browsererweiterung, weil deren Antwort nicht vorab feststeht,
- ein geplanter Relist, weil das Öffnen dort einen Entwurf anlegt.

## Korrekturen am vorherigen Entwurf

| Aussage im Entwurf                                 | Befund                                                                                                                                                                                  |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| „Heute im Fokus“ steht im gelieferten HTML         | Stand 24.12.2026: nur im neuen Design, die Wahl lag im Browser. Seit dem 25.12.2026 ist es das einzige Design.                                                                          |
| Inkrementelle Hydration erproben                   | Seit Angular 22 Standard. Flipbase schaltet sie wegen der Sicherheitsrichtlinie bewusst ab.                                                                                             |
| Eindeutige Nonce je Antwort löst das Skriptproblem | Unvollständig. Eines der beiden Angular-Skripte wird schon beim Bau eingesetzt und erhält die Nonce der Antwort nicht. Ohne Ereigniswiedergabe ist keine nötig.                         |
| Daten einmalig über TransferState übergeben        | Möglich. Neu überträgt auch `resource` mit `id` Daten. Die Konto-ID muss Teil der `id` sein, sonst drohen falsche Daten bei zwei Tabs. Angular rät bei persönlichen Daten zur Vorsicht. |
| Alle Routen nacheinander auf SSR umstellen         | 134 Seiteneinträge, davon fünf ohne Anmeldung. Kein belegter Nutzen für die übrigen. Entfällt als Ziel.                                                                                 |
| SEO und GEO als spätere Phase der App              | Gehört zu flipbase.de und kann sofort beginnen.                                                                                                                                         |

**Übernommen:** Vergleichsmessung vor dem Umbau, getrennte Prüfung mit zwei Nutzern und zwei Tabs, keine Buchung durch Lesen, neutrale Hülle als Rückfall, Prüfung mit altem und neuem Service Worker, schrittweise Freigabe.

## Auslieferung

| Paket | Inhalt                                        | Abhängigkeit    |
| ----- | --------------------------------------------- | --------------- |
| A     | Etappen 0 und 1: Messung und kurze Startkette | keine           |
| B     | Etappe 2: Übersicht auf dem Server berechnen  | nach A          |
| C     | Etappe 3: letzter Stand                       | nach B          |
| D     | Etappe 4: Startseite, danach neue Seiten      | unabhängig      |
| E     | Etappe 5: SSR-Prototyp und Entscheidung       | nach A, B und C |

Jedes Paket ist ein eigener, für sich nutzbarer PR; D kann mehrere umfassen. Geprüft werden jeweils Rechteentzug, Kontowechsel, Abmeldung, Offline-Start und Aktualisierung mit altem Service Worker, soweit das Paket sie berührt.

## Offene Entscheidungen

1. Darf der letzte Stand kurz vor der Serverprüfung erscheinen? Entschieden am 26. Dezember 2026: ja, wie in Etappe 3 beschrieben.
2. Bleibt die Landingpage zweisprachig? Empfehlung: ja, mit eigener Adresse `/en/`.
3. Dürfen KI-Anbieter öffentliche Seiten auch zum Training verwenden? Heute ist alles erlaubt. Such- und Trainingsabrufe lassen sich getrennt steuern.

## Nicht geprüft

Laufzeiten mit angemeldetem Testkonto gegen die echte Datenbank, freie Serverleistung, Indexstatus in der Search Console sowie das Verhalten eines echten Angular-Servers in Flipbase.
