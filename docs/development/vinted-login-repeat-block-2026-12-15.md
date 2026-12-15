# Erneute Vinted-Sperre nach PR 918

Stand: 15. Dezember 2026. Untersuchte Anwendung: `aed13ccf6ec9d674facfb2838f1ae3893703febc`.
Alle Uhrzeiten in der Tabelle sind MEZ (UTC + 1).

## Ergebnis

Ein neuer automatischer Anmeldeversuch erreichte das Absenden des Formulars.
Eine sichtbare Vinted-Prüfung oder Sperre wurde erst bei der anschließenden
Kontoprüfung erkannt. Die zuvor veröffentlichte Änderung von `fill()` auf
Playwright-Klicks und Tastaturaktionen verhindert diesen beobachteten Fehler
nicht. Die genaue Ursache der Vinted-Entscheidung ist weiterhin offen.

Der Betreiber bestätigt den Zeitpunkt um 12:59 Uhr und dass die erfolgreiche
manuelle Anmeldung in derselben Flipbase-Cloud stattfindet. Die Zuordnung
beruht damit auf bestätigtem Zeitpunkt und Ablauf; das Protokoll enthält
weiterhin keine direkte Kunden- oder Sitzungskennung. Kundendaten,
Zugangsdaten, IP-Adressen und die
kurzlebige Vorgangskennung werden in diesem Bericht nicht veröffentlicht.

## Produktionsstand

- [PR 918](https://github.com/GrischaTDev/flipbase/pull/918) wurde am 15. Dezember
  2026 um 12:15:42 MEZ als `6f53aafaccc9e0bdd18332e681a148d36ad401c8` gemergt.
- Der [Produktionsjob](https://github.com/GrischaTDev/flipbase/actions/runs/49527353202/job/152485686566)
  bestätigte um 12:22:44 MEZ die Übereinstimmung von Worker, Broker und
  Sitzungs-Runtime mit diesem Commit. Um 12:22:46 meldete der persistente Status
  `phase=verified`, `runtime_live=true`, einen gesunden Worker sowie null aktive
  Browsercontainer und Sitzungen.
- Der spätere [Lauf für PR 916](https://github.com/GrischaTDev/flipbase/actions/runs/49533379701)
  veröffentlichte die Webanwendung. Die Marketplace-Veröffentlichung wurde
  übersprungen; der Git-Diff enthält keine Worker-Änderung.
- Aus dieser Releasehistorie ergibt sich kein Hinweis auf einen veralteten
  Worker beim neuen Versuch. Die Ereigniszeilen selbst enthalten allerdings
  keine Build-Version. Manuelle Änderungen außerhalb der geprüften
  Veröffentlichung sind durch GitHub allein nicht ausschließbar.

## Beobachteter neuer Versuch

Quelle: lesende Abfrage der letzten Stunde im Produktionscontainer
`flipbase-marketplace-worker`, gefiltert auf `marketplace_login_diagnostic`.
Die vier Meldungen gehören zu derselben kurzlebigen Vorgangskennung.

| Zeit         | Phase                  | Relative Zeit | Ergebnis                                                       |
| ------------ | ---------------------- | ------------: | -------------------------------------------------------------- |
| 12:59:02,583 | `submit_started`       |      5.917 ms | Ein Absendeversuch begonnen, noch keine Challenge erkannt      |
| 12:59:02,731 | `post_submit`          |      6.064 ms | Klick zurückgekehrt, `submitted`, noch keine Challenge erkannt |
| 12:59:02,908 | `form_login`           |      6.242 ms | Ergebnis desselben Formularablaufs, `submitted`                |
| 12:59:04,346 | `post_submit_identify` |      7.680 ms | `interaction_required`, `challengeDetected=true`               |

Die Sperr- oder Prüfseite wurde damit etwa 1,763 Sekunden nach Beginn des
Absendeversuchs und etwa 1,438 Sekunden nach dem Formularergebnis erkannt.
Der Zähler blieb bei genau einem Versuch.

### Was das belegt

- Der Ablauf blieb nicht beim Warten auf die Eingabefelder oder deren Befüllen
  stehen. Im veröffentlichten Code liegt vor `submit_started` die Prüfung, dass
  beide Feldwerte exakt den vorgesehenen Werten entsprechen.
- Es gab in diesem Vorgang keinen zweiten automatischen Absendeversuch und
  keine Session-Refresh-Wiederholung.
- Die spätere Zustandsprüfung erkannte eine sichtbare Challenge oder Sperre und
  lieferte `interaction_required`.

### Was das nicht belegt

- `submissionAttempts=1` zählt einen begonnenen Klickversuch. Es beweist weder
  den Eingang des Login-Requests bei Vinted noch dessen Annahme.
- `submitted` bestätigt die Formularaktion, keine angemeldete Kontoidentität.
- `responseConfirmed=true` in der letzten Meldung bestätigt einen erkannten
  Zustand, keine aufgezeichnete HTTP-Antwort.
- `post_submit_identify` benennt den Erkennungszeitpunkt. Es beweist nicht,
  dass eine zusätzliche Identitätsabfrage die Sperre ausgelöst hat. Der Reader
  prüft bereits vor einem möglichen GET auf eine sichtbare Challenge.
- Die boolesche Erkennung unterscheidet keine konkrete Sperrursache und nicht
  zuverlässig zwischen sichtbarer Sicherheitsprüfung und endgültiger
  Sitzungsblockierung.

## Kurzes Einrichtungsfenster

Der Text „Dein Cloud-Konto wird eingerichtet. Danach geht es zur Anmeldung.“
gehört zur Cloud-Bereitstellung vor dem Login. Nach erfolgreicher Reservierung,
gegebenenfalls Proxy-Buchung und Nachladen der Kontenliste wird dieser Zustand
durch den Anmeldedialog ersetzt. Eine Mindestanzeigedauer ist nicht vorgesehen.

Erst die anschließende Login-Aktion startet den Browser und wartet auf
`startState='running'` mit passender Sitzungskennung. Erst danach werden die
Zugangsdaten an den Login-Ablauf übermittelt. Ein neues Cloud-Konto wird erst
nach bestätigter Identität als verbunden abgeschlossen.

Auch der Anmelde-Spinner verschwindet, sobald die Browseransicht beispielsweise
eine Vinted-Prüfseite zeigt. Das ist keine Erfolgsmeldung. Für ein durch die
kurze Anzeige verursachtes vorzeitiges Absenden oder Schließen ergibt sich im
untersuchten Ablauf kein Beleg.

Quellen:

- `src/app/features/marketplaces/components/marketplace-accounts/marketplace-accounts.component.html`
- `src/app/features/marketplaces/components/marketplace-accounts/marketplace-accounts.component.ts`
- `src/app/features/marketplaces/services/marketplace-cloud-setup.store.ts`
- `src/app/features/marketplaces/services/marketplace-browser-session.ts`
- `src/app/features/marketplaces/services/marketplace-browser-test.store.ts`
- `src/app/features/marketplaces/components/marketplace-browser-test/marketplace-browser-test.component.ts`
- `services/marketplace-worker/src/marketplace-cloud-setup.ts`

## Verbleibende Unterschiede zur manuellen Bedienung

| Teil                           | Automatische Anmeldung                                   | Manuelle Chromium-Ansicht in Flipbase                                |
| ------------------------------ | -------------------------------------------------------- | -------------------------------------------------------------------- |
| Navigation                     | Direkte Login-URL, vorhandene Loginseite bleibt erhalten | Navigation durch die Person                                          |
| Klicks und Text                | Playwright-Locatoraktionen und `pressSequentially`       | Vorhandene Desktop-Steuerung über `xdotool`                          |
| Kontoprüfung nach dem Absenden | Automatische Prüfung über den UI-Takt                    | Kein automatisches Identitätspolling im ausdrücklich manuellen Login |

Das ist ein belegter technischer Unterschied, kein Beweis für Vinteds
Sperrentscheidung. Insbesondere folgt daraus keine Aussage, dass
Playwright-Ereignisse grundsätzlich `isTrusted=false` seien. Auch der manuelle
Eingabepfad führt während der Cloud-Einrichtung vor Eingaben eine
Identitätsprüfung aus; solche Requests sind kein ausschließliches Merkmal der
Automatik.

Der Betreiber hat bestätigt, dass die manuelle Anmeldung in derselben
Flipbase-Cloud erfolgreich ist. Der Unterschied liegt damit innerhalb des
Anmeldeablaufs derselben Cloud; welche einzelne Aktion die Vinted-Entscheidung
auslöst, bleibt ohne weitere Beobachtung offen.

Quellen:

- `services/marketplace-worker/src/vinted-browser-login.ts`
- `services/marketplace-worker/src/vinted-browser-actions.ts`
- `services/marketplace-worker/src/chromium-desktop-controls.ts`
- `services/marketplace-worker/src/vinted-browser-reader.ts`
- `services/marketplace-worker/src/marketplace-browser-http-api.ts`

## Nächster belastbarer Nachweis

Für die Ursache fehlen eine eng begrenzte Beobachtung der Loginantwort
(Status und feste Ergebniskategorie ohne Inhalte oder Geheimnisse), eine
genauere Kategorie der sichtbaren Prüfseite sowie die gesicherte Zuordnung
zum Kundenversuch. Die vorhandene Vorgangskennung wird bislang nicht an die
Oberfläche zurückgegeben.

## Vorbereitete Korrektur

Die automatische Anmeldung wird an die vorhandene Desktop-Steuerung angebunden.
Der neue Adapter misst anhand zweier tatsächlicher Mausbewegungen die Zuordnung
von Display- und Seitenkoordinaten. Vor dem Klick müssen die echte Mausposition
und das getroffene DOM-Element übereinstimmen. Eine feste Höhe für Browserleisten
oder ein geschätzter Zoomfaktor werden nicht vorausgesetzt.

Klick, Select-all, Löschen, Texteingabe, Tabwechsel, Cookie-Schaltfläche und
Absenden verwenden native Eingaben. Playwright bleibt für Navigation,
Bereitschafts- und Zustandsprüfungen zuständig. Ist der Desktopkanal vorhanden,
wird bei dessen Fehlern kein zweiter Eingabekanal versucht. Der bisherige
Playwright-Weg bleibt für Verbindungen ohne Desktop-Steuerung bestehen.

Die Bereitschaftsprüfung liest den Seitenzustand ohne Probeklick. Der installierte
Playwright-Code sendet auch bei `click({ trial: true })` Mausereignisse und fängt
deren Wirkung innerhalb der Seite ab. Dieser Weg bleibt deshalb im nativen
Adapter ausgeschlossen. Cookiebanner werden dort vor den Aktionen ausdrücklich
über denselben Desktopkanal geschlossen.

Vor jeder nativen Aktion wird die bestehende Autorisierung erneut geprüft.
Die Texteingabe überwacht Fokus, Sichtbarkeit, DOM-Austausch und Navigation;
das Abbruchsignal reicht bis zum laufenden Eingabeprozess. Zugangsdaten werden
weiterhin nur über dessen Standardeingabe übertragen. Die öffentliche
HTTP-Tastenliste wird nicht erweitert.

Das Sitzungsimage erzeugt außerdem die bereits konfigurierte Locale
`de_DE.UTF-8`. Das Debian-Basisimage liefert diese nicht mit. Die native
Texteingabe nutzt die Locale zur UTF-8-Decodierung; der neue Image-Test fand
hier einen Abbruch beim ersten Testnamen mit Umlauten. Die deutschen
Chrome- und Spracheinstellungen bleiben bestehen. Der Test prüft die aktive
Zeichenkodierung und anschließend die tatsächlich eingegebenen Sonderzeichen.
Quellen: [Debian-Image-Dokumentation](https://github.com/docker-library/docs/blob/master/debian/README.md#locales),
[xdotool-Implementierung](https://sources.debian.org/src/xdotool/1%3A3.20160805.1-3/xdo.c/).

Der folgende Image-Lauf erreichte beide Texteingaben und bestätigte den
Benutzernamen exakt; das Passwort mit einem großen Umlaut wich noch ab und
wurde deshalb nicht abgesendet. Das alte Bookworm-Paket von `xdotool` enthält
einen bekannten Fehler bei der Shift-Maske für neu gebundene große
Latin-1-Zeichen. Das Image baut deshalb die feste Upstream-Version
`3.20211022.1` aus dem offiziellen Release-Archiv mit geprüfter SHA-256-Summe.
Nur das Programm und dessen Lizenzhinweis werden aus der Build-Stage
übernommen; Compiler und Quellarchiv bleiben dort. Die Versionsprüfung erfolgt
auch im fertigen Image. Die vollständige Unicode-Fixture bleibt unverändert
und muss anschließend im echten Image bestehen. Dieser zusätzliche
Eingabefehler ist kein Nachweis für die Ursache der ursprünglichen
Vinted-Sperre im Playwright-Pfad.
Quellen: [Upstream-Korrektur](https://github.com/jordansissel/xdotool/pull/283),
[festes Release](https://github.com/jordansissel/xdotool/releases/tag/v3.20211022.1).

Die Eingabe verwendet den vorgesehenen Standardtakt von `xdotool`, statt ihn
auf eine Millisekunde zu beschleunigen. Für Zeichen außerhalb der aktuellen
Belegung richtet das Werkzeug kurzzeitig eine X11-Taste ein und entfernt
diese unmittelbar nach dem Tastendruck wieder. Ein weiterer Image-Lauf hatte
nach erfolgreichem großen Umlaut noch ein fehlendes Zeichen ab Position des
Eurozeichens gezeigt. Der Fixture-Fehlerpfad misst deshalb zusätzlich einen
festen synthetischen Text mit verschiedenen Takten, ohne Anmeldung oder
Absenden; die ursprüngliche fehlgeschlagene Assertion bleibt erhalten.
Quelle: [Tastatureingabe und Standardtakt](https://github.com/jordansissel/xdotool/blob/v3.20211022.1/xdotool.pod#keyboard-commands).

Beide Feldwerte werden nach der Eingabe und erneut während der Vorbereitung
des Absende-Klicks geprüft. Nach einer Änderung werden die Zugangsdaten nicht
nochmals geschrieben. Der konservative Einmalabsendevertrag bleibt bestehen.

## Neue Absicherung des Desktopkanals

Der vorhandene Imagecheck `session-sandbox` erhält einmalig in seiner Phase
`native-read` einen Test im tatsächlich gestarteten Produktionsimage mit
Chrome, Xvfb, Openbox und Browserleiste. Die Testseiten und Antworten sind
vollständig lokal abgefangen; alle übrigen Seitenrequests werden abgebrochen.
Playwright-Schreibaktionen einschließlich Probeklicks werden im Testprozess gesperrt.

Geprüft werden genaue Unicode- und Sonderzeichenwerte, vorhandene Feldinhalte,
eine Readonly-Übergangsphase, ein spätes Cookiebanner mit Fokusverlust, ein
fremder aktiver Tab, beim Blur oder erst am Submit-Zeiger veränderte Felder,
bestehende Challenge/2FA und eine Sperrantwort nach genau einem Absendeversuch.

Der native Test wird gemäß Projektvorgabe ausschließlich im
GitHub-Wegwerfrunner ausgeführt. Er belegt die Bedienkette, nicht die Annahme
einer echten Kundenanmeldung durch Vinted.

## Durchgeführte Prüfung und Grenzen

Geprüft wurden Release-Metadaten, der vollständige relevante Produktionslog,
der aktuelle Formular- und Kontoprüfpfad sowie die zugehörigen UI-Zustände.
Die gezielten Login-/Adaptertests, Typprüfung und Desktopkontrolltests prüfen
den lokalen Korrekturstand. Die konkreten Ergebnisse des vollständigen
Vorabchecks und der noch folgenden CI werden im zugehörigen PR festgehalten.
Es wurden keine zusätzliche Kundenanmeldung, kein Proxy-Kauf, kein Profilreset
und kein Produktionsneustart ausgelöst. Die vorbereitete Änderung gelangt
erst über PR, Pflichtprüfungen und Veröffentlichung in die Produktion.
