# Cloud-Zuordnung nach mobiler SMS-Anmeldung

Stand: 15. Dezember 2026. Untersucht wurde Hauptzweig
`5b4d4296d3f3002aad37eda0924201e0a6552785`.
Die Korrektur baut auf `e0640afb747c04bf139721deb5ec5f3502b75aef` einschließlich PR 930 auf.
Uhrzeiten sind MEZ. Dieser Vermerk dokumentiert die Diagnose und die lokal
geprüfte Korrektur. Den Freigabe- und Veröffentlichungsstand zeigt der
zugehörige Pull Request.

## Beobachteter Ablauf

Der Betreiber berichtet, dass die automatische Anmeldung diesmal Vinteds
SMS-Abfrage erreicht. Zum Holen des Codes wechselt der Kunde kurz zum
Home-Bildschirm seines Handys und kehrt zurück. Nach dem Absenden erscheint
wieder das Flipbase-Anmeldeformular mit dem Hinweis, die Cloud-Verbindung des
Kontos sei nicht verfügbar. Weitere Anmeldeversuche zeigen denselben Hinweis.
Das zunächst grob genannte Zeitfenster wurde durch die Datenbankprüfung auf
20:18 bis 20:21 Uhr eingegrenzt. Ein vollständiger Neustart der App ist damit
nicht bestätigt.

Die live gelesene Kundenverwaltung zeigt drei belegte von sechs verfügbaren
Cloud-Konten, drei Konten an der ersten IP sowie eine zweite vorhandene IP
mit dem Status „Unbelegt“. Die zweite IP wurde laut Betreiber bereits am Mittag
für das vierte Konto beschafft. Die anschließende lesende Datenbankprüfung
bestätigt die zweite IP als aktiviert, deutsch, Dedicated ISP, verifiziert und
bis zum 13. Januar 2027 gültig. Sie ist nicht wegen einer Sperre ausgemustert.

## Bestätigter Produktionsablauf

Die Abfragen wurden über die vom Betreiber freigegebene Hetzner-Konsole
ausgeführt. Ausgewählt wurden ausschließlich der betroffene Kunde, seine
Einrichtungen und die Sitzung der vierten Verbindung. Proxyzugangsdaten,
Passwörter und SMS-Codes wurden nicht gelesen.

| Zeitpunkt am 15. Dezember 2026, MEZ | Beobachtung                                                                   |
| ----------------------------------- | ----------------------------------------------------------------------------- |
| 20:18:43                            | Einrichtung für die vorhandene zweite IP angelegt                             |
| 20:19:32                            | Browsersitzung der vierten Kontoverbindung in der Datenbank angelegt          |
| 20:19:37                            | Browserstart im Worker bestätigt                                              |
| 20:19:58                            | Einmaliger Beginn der Übermittlung der Zugangsdaten                           |
| 20:20:03                            | Nachprüfung meldet `verification_required`, `challengeDetected=false`         |
| 20:20:21                            | Physisches Browserende in Datenbank und Worker bestätigt, `uncleanStop=false` |
| 20:21:06                            | Einrichtung steht auf `cancelled`; Kontoverbindung bleibt bestehen            |
| 20:48:43                            | Ursprüngliche Ablaufzeit der Einrichtung                                      |

Die drei älteren Einrichtungen stehen auf `completed` und verwenden die erste
IP. Die vierte Einrichtung ist die einzige abgebrochene Einrichtung des Kunden
und verwendet die zweite IP. Das Sitzungsende liegt rund 18 Sekunden nach der
SMS-Abfrage und 45 Sekunden vor der abschließenden Einrichtungsbereinigung.
Damit erklären weder die 30-Minuten-Einrichtungsfrist noch die
120-Sekunden-SMS-Frist dieses vorzeitige Browserende.

Der konkrete Transport- oder UI-Auslöser bleibt begrenzt beobachtbar:
`stop_reason` ist bei dieser Sitzung leer, und die vorhandene Telemetrie nennt
keinen Anlass des Schließens. Der vom Kunden beschriebene Appwechsel passt zum
unmittelbaren Stoppen bei Präsenzverlust. Ein ausdrücklich protokollierter
Nachweis, dass genau dieser Appwechsel den Stream getrennt hat, liegt nicht vor.

## Eindeutige Herkunft des Fehlertexts

- `marketplace-browser-test-api.service.ts`: Nur `open()` übernimmt
  `cloud_network_unavailable` aus `POST /marketplace-browser/sessions` als
  `CloudNetworkUnavailableError`.
- `marketplace-browser-session.ts`: Dieser bekannte Fehlertyp wird unverändert
  in der Oberfläche angezeigt. Der Code-Endpunkt und ein Sitzungsende haben
  eigene Meldungen.
- `supabase-marketplace-cloud-setup-store.ts`, `assertNetwork()`: Der Fehler
  entsteht im normalen Kontopfad ohne Setup-ID, wenn nach abgebrochenen Setups
  keine gültige Zuordnung vorhanden ist oder eine abgeschlossene Einrichtung
  auf eine technisch ungültige IP zeigt.
- Eine weiterhin aktive Einrichtung im Zustand `login` ohne Setup-ID erzeugt
  einen anderen, generischen Einrichtungsfehler. Der genaue Text grenzt die
  Hypothese daher weiter ein als ein bloß verlorener Zustand im Frontend.

## Nachgewiesene Lücken im Ablauf

`MarketplaceAccountsComponent.openLogin()` öffnet ein bestehendes Cloud-Konto
ohne Abfrage einer begonnenen Einrichtung. Die Connectroute kennt ebenfalls
nur die Setup-ID im aktuellen Arbeitsspeicher. Ein normaler Sitzungsstart ruft
keinen Einrichtungsbeginn auf und kann eine abgebrochene Zuordnung nicht
wiederherstellen.

`MarketplaceBrowserSession` und `MarketplaceCloudSetupStore` behandeln den
Komponentenabbau als Abbruch. Bei vorhandenem Setup leitet `api.close()` auf
den Endpunkt `/cloud-setups/{id}/cancel`. Die serverseitige Bereinigung kann
das Browserprofil entfernen und das Setup auf `cancelled` setzen; die
Kontoverbindung selbst bleibt bestehen.

Die Backend-Präsenz beendet den Browser unmittelbar beim Abbruch ihres
Ereignisstroms. Das Setup bleibt dabei zunächst bestehen. Der reguläre
Frontendpfad bindet seinen Fehlerhandler an die Aktionsnummer des Starts.
Nach einer späteren Loginaktion kann diese Nummer veraltet sein, wodurch die
sofortige Fehlermeldung unterbleibt. Ein bestätigtes Sitzungsende beim nächsten
Aufruf führt dann zum leeren Anmeldeformular.

Ein einfaches Sichtbarkeitsereignis schließt den Dialog nicht ausdrücklich.
Das vorzeitige Browserende und die spätere Bereinigung sind durch Serverdaten
bestätigt; Transportverlust und Komponentenabbau sind die dazu passenden
Codepfade, aber nicht mit einem konkreten Schließgrund protokolliert. Ein
ungültiger SMS-Code ist nicht als Ursache bewiesen. Der zusätzlich gefundene
Fehler mit der alten Aktionsnummer betrifft den regulären Login, nicht den
ersten Einrichtungsdialog.

## Bestehende IP verwenden

`marketplace_cloud_setup_begin` sucht zuerst geeignete freie IPs im Bestand.
Abgebrochene Setups zählen nicht zur Belegung; die Zuordnung des bezahlten
IP-Platzes zum Kunden bleibt erhalten. Der Kaufpfad prüft den Bestand vor einer
Bestellung erneut und liefert bei freier geeigneter IP `available`.

Eine spätere Wiederaufnahme muss die vorhandene Kontoverbindung berücksichtigen.
Ein erneutes Anlegen als neues Konto kann sonst einen zusätzlichen Datensatz
erzeugen. `begin({connectionId})` ist allein kein vollständiger Wiederaufnahmepfad:
Es kann auch ein noch nicht bereinigtes oder bereits abgelaufenes Setup liefern.
Eine beendete SMS-Browsersitzung wird dadurch nicht wiederhergestellt.

Quellen: `supabase/schemas/370_marketplace_cloud_setup.sql` und
`supabase/schemas/450_marketplace_cloud_ip_purchase.sql`.

## Lokaler Diagnosenachweis

Fünf vorhandene Backendtests für Verbindungsabbruch, Abschluss, Abbruchbereinigung,
Recovery und abgelaufene IP wurden gezielt ausgeführt: fünf bestanden, null Fehler
und null übersprungene Tests. Ein zusätzlicher Mock mit der echten Methode
`assertNetwork()` bestätigte die unterschiedlichen Ergebnisse für ausschließlich
abgebrochene Historie, ein unfertiges Setup ohne Setup-Kontext und eine gesunde
abgeschlossene Zuordnung.

Vier isolierte Charakterisierungstests mit unveränderten Session-, Store-,
API- und Kontenkomponenten reproduzieren das bisherige Verhalten:

- Nach `verification_required` und einem simulierten Streamabbruch wird das
  Presence-Signal beendet; Fehlermeldung und SMS-Zustand werden zunächst nicht
  angepasst. Ein nachfolgend simuliertes HTTP 410 setzt zum Login zurück.
- Komponentenabbau während der SMS-Prüfung löst über den echten API-Service
  `POST /marketplace-browser/cloud-setups/{setupId}/cancel` aus. Es wird kein
  Code übermittelt.
- Der Login-Einstieg einer bestehenden Cloud-Verbindung öffnet ohne Setup-ID,
  obwohl eine unvollständige Einrichtung im lokalen Speicher bekannt ist.
- Nach Neuaufbau ohne den lokalen Einrichtungszustand wird ebenfalls nur der
  reguläre, für die abgebrochene Einrichtung ungeeignete Login geöffnet.

Die Tests bestehen als Nachweis des bestehenden Verhaltens, nicht als Nachweis
einer Korrektur. Die Diagnosekopie verwendet vorhandenes Angular 22.2.1 und Vitest
4.1.11 statt der neueren gesperrten Projektabhängigkeiten; sie ist deshalb kein
CI- oder Freigabenachweis. Transportverlust, Komponentenabbau und HTTP 410 wurden
gezielt simuliert; der unmittelbare Schließgrund wurde beim Kunden nicht
protokolliert.

## Produktionsstand

Der [erfolgreiche Marketplace-Rollout für PR 925](https://github.com/GrischaTDev/flipbase/actions/runs/49605176053/job/152763721053)
bestätigt am 15. Dezember um 18:47:33 Uhr Worker, Broker und Sitzungsruntime
auf `b0443f220b11d37a422fb210f7b528fcd5b88c2d`. Dieser Stand enthält den nativen
Login aus PR 919. Der Vergleich zum untersuchten Hauptzweig enthält keine
weitere Änderung am Login-, Dialog- oder Cloud-Einrichtungsablauf.

Nach Anmeldung des Betreibers konnten Einrichtungsstatus, IP-Gültigkeit,
Sitzungszeitpunkte und das passende Worker-Zeitfenster gelesen werden. Es wurde
kein Kundendatensatz geändert, keine Anmeldung ausgelöst, kein Dienst neu
gestartet und kein weiterer Proxy bestellt.

## Korrektur

`POST /marketplace-browser/cloud-setups/resume` prüft die bestehende Verbindung
atomar unter dem vorhandenen Datenbank-Lock. Fertige gesunde Konten verwenden
den regulären Login. Unfertige gültige Einrichtungen werden wiederverwendet.
Nach einem bestätigten Abbruch entsteht eine neue Einrichtung für dieselbe
Verbindung und genau deren historische eigene IP. Der alte Abbruch bleibt im
Verlauf. Ein laufender Abbau, fremder oder ungültiger Bestand und ausgeschöpfte
Kapazität führen nicht in den Kaufpfad.

Beide Anmeldeeinstiege warten auf diese Prüfung, bevor der Browserdialog
gestartet wird. Die wiederaufgenommene Einrichtung wird nach bestätigter
Identität abgeschlossen, ohne ein neues Konto vorzutäuschen.

Die Weboberfläche wird im bestehenden Deployment vor dem Marketplace-Worker
veröffentlicht. Ausschließlich ein HTTP 404 des neuen Resume-Endpunkts führt
während dieses Übergangs zum bisherigen normalen Login. Dessen serverseitige
Netzwerk- und Profilprüfung bleibt vollständig aktiv; eine abgebrochene oder
ungültige Einrichtung wird dadurch nicht freigegeben. Andere Fehler sowie
`pending` und `unavailable` bleiben blockierend. Die Wiederaufnahme steht erst
nach Veröffentlichung des neuen Workers zur Verfügung.

Für eine serverseitig beobachtete SMS-Abfrage wird der physische Browser beim
Transportverlust höchstens 90 Sekunden erhalten, zusätzlich begrenzt durch die
ursprüngliche 120-Sekunden-SMS-Frist sowie Setup- und Sitzungsfrist. Alle
Eingaben verlangen aktuelle verbundene Präsenz. Die Oberfläche verbindet
ausschließlich denselben Dialog und dieselbe Sitzung erneut; sie öffnet keinen
zweiten Browser und wiederholt keine Zugangsdaten oder Codes. Ausdrücklicher
Abbruch und Abschluss beenden die Sitzung weiterhin unmittelbar.

Ein bereits gesendeter oder möglicherweise gesendeter Code führt nach der
Wiederverbindung ausschließlich zur Identitätsprüfung. Das gilt auch, wenn
dieser nächste Aufruf den Präsenzverlust vor dem Ereignisstrom bemerkt.

Der zusätzliche Review des echten isolierten Chromium-Pfads zeigte einen
zweiten Abbruchfehler: Eine noch laufende Fehlerdiagnose konnte ihren
Befehlsplatz blockieren, obwohl der Abbruch bereits quittiert war. Die
Quittierung wartet jetzt auf das tatsächliche Ende, höchstens fünf Sekunden
und damit unterhalb des kleinsten Kanal-Timeouts von zehn Sekunden. Ohne
bestätigtes Ende bleibt der Auftrag gesperrt und der Broker beendet den
Browser. Bereits empfangene Endergebnisse bleiben erhalten.

## Prüfnachweise vor dem PR

Node 24.24.0, npm 11.13.0 und die gesperrten Projektabhängigkeiten wurden
verwendet. `npm run preflight:plan` gegen den frisch abgerufenen Hauptzweig
wählt auch nach der abschließenden Worker-Korrektur denselben Prüfumfang.

| Prüfung                                                        | Ergebnis                                                                       |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `npm run preflight`                                            | erfolgreich, Exit 0                                                            |
| Ausgewählte Skriptverträge / Testorchestrierung                | 172 / 11 bestanden                                                             |
| Node / DOM / Angular                                           | 801 / 243 / 3.248 bestanden                                                    |
| Angular-Produktionsbau einschließlich Vorlagen und PWA-Dateien | erfolgreich                                                                    |
| Cloud-Setup-, HTTP-, Store- und Broker-Regressionen            | 156 bestanden                                                                  |
| Isolierter Befehlsweg, SMS-Helfer und dessen Verbraucher       | 186 bestanden                                                                  |
| Neue Datenbankfälle                                            | 61 bestanden, auch nach Anwendung der erzeugten Migration                      |
| Bestehende Cloud-Setup-Datenbankfälle                          | 86 bestanden                                                                   |
| Echter paralleler Datenbankzugriff                             | gleiche Verbindung nur einmal reserviert; letzter IP-Platz nur einmal vergeben |
| Schemaabgleich nach Migration                                  | leerer Diff; Funktionskörper und Rechte entsprechen dem deklarierten Schema    |
| Playwright-Testregistrierung                                   | alle drei ausgewählten SMS-Browserfälle vorhanden                              |

Die beiden Worker-Testgruppen überlappen beim Broker und werden deshalb nicht
zu einer Gesamtzahl addiert. Für den nachträglich korrigierten Befehlsweg wurden
Worker-Typecheck, Lint, Formatierung und die betroffenen Tests erneut geprüft.
Der vollständige lokale Vorabcheck enthält außerdem den reproduzierbaren
Lockfile-Abgleich, die Typprüfung, das Suite-Audit, die Prüfung gemeinsamer
UI-Bausteine sowie Migrationsstruktur und SQL-Paket.

Die Datenbankprüfung verwendete isoliertes PostgreSQL 17 mit allen 178
Anwendungsschemadateien und bereitgestellten Supabase-Dienstschemata. Sie
ersetzt den vollständigen Supabase-, Rechte- und Migrationslauf auf GitHub
nicht. Zwei echte Datenbankverbindungen prüften die konkurrierenden
Reservierungen. Alle temporären Datenbanken wurden beendet.

Der lokale Download des gesperrten Chromium-Builds wurde von der Plattform
mit HTTP 403 blockiert. Die Browserfälle wurden deshalb lokal nur registriert;
der ausführende Nachweis erfolgt im ausgewählten GitHub-Lauf. Die ebenfalls
ausgewählten Marketplace-Image- und Hostprüfungen laufen ausschließlich auf
dem vorgesehenen GitHub-Wegwerfrunner. Der PR hält diese CI-Ergebnisse getrennt
vom lokalen Entwicklungsnachweis fest.
