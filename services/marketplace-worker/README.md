# Marktplatz-Worker: Serverkern

## Eigener Chromium-Cloudpilot

`MARKETPLACE_BROWSER_PROVIDER=chromium` verwendet dauerhafte Kontoprofile im
eigenen Serverbetrieb. Der Start verlangt `MARKETPLACE_CHROMIUM_PILOT_ENABLED=1`,
einen privaten `MARKETPLACE_BROWSER_PROFILE_ROOT`, den zugehörigen
`MARKETPLACE_CHROMIUM_HOST_PROFILE_ROOT`, eine feste Hostkennung und das geprüfte
Chromium-Sitzungsimage. Jeder aktive Browser läuft in einem eigenen Container;
nur der vertrauenswürdige Controller besitzt Docker-Zugriff. Das feste Netz
`flipbase-browser` und ein aktueller Host-Firewallnachweis sind erforderlich.

Neue Konten erhalten `chromium_<uuid>`-Referenzen. Bestehende GoLogin-Referenzen
werden weiter über den bisherigen Cloudadapter ausgeführt, solange
`GOLOGIN_API_TOKEN` konfiguriert bleibt. Ein fehlendes oder fremdes privates
Kontomanifest wird nicht automatisch neu erzeugt. Die vorhandenen Konto-
und Sitzungsverträge bleiben bestehen; eine neue Datenbankmigration ist nicht nötig.

Automatische Abrufe sind zunächst pausiert. `MARKETPLACE_SCHEDULED_SYNC_ENABLED=1`
aktiviert sie nach der Abnahme. Profil-/Listingänderungen sind ebenfalls zunächst
gesperrt und benötigen separat `MARKETPLACE_CHROMIUM_WRITES_ENABLED=1`. Anmeldung,
Sicherheitsabfragen und manuelle Leseabrufe nutzen die vorhandene Browseroberfläche.

Neue Inserataufträge benötigen zusätzlich `MARKETPLACE_LISTING_PUBLISH_ENABLED=1`.
Dieses Flag bleibt bis zum konkret freigegebenen Anbieter-Schreibtest auf `0`.
Es setzt Chromium und `MARKETPLACE_CHROMIUM_WRITES_ENABLED=1` voraus; auch das
Pilot-Compose muss dafür bewusst überschrieben werden. Bei deaktivierter
Inseratveröffentlichung übernimmt der Ausführer keine Inserataufträge;
Leseabrufe, Nachrichten und bisherige Funktionen bleiben unabhängig. Die
Health-Antwort nennt die Verfügbarkeit; sie ersetzt keine kontogebundene Freigabe.

Jeder Kontoabgleich liest zuerst ohne Chrome, beim Zeitplan und beim Knopf
„Synchronisieren“. Eine Freigabeliste je Konto gibt es nicht mehr; ein noch gesetztes
`MARKETPLACE_DIRECT_SYNC_CONNECTIONS` hat keine Wirkung. Konten ohne eigene IP nutzen Chrome.
Die Anmeldedaten bleiben im Browserdienst, der nur feste Leseadressen über die eigene
IP des Kontos abruft. Lehnt Vinted ab oder läuft die Anmeldung in weniger als sechs
Minuten aus, beendet Chrome denselben Auftrag; nur Chrome erneuert die Anmeldung. Nach
vier Blockaden in Folge setzt der direkte Weg jeweils zwei Abgleiche aus. Aktionen wie
Nachrichten oder Inserate laufen immer mit Chrome.

`MARKETPLACE_CHROMIUM_NETWORK_ID=direct` nutzt den Serverausgang. Optional kann
`MARKETPLACE_CHROMIUM_NETWORK_FILE` eine private Datei mit Modus 0600 bezeichnen:

```json
{
  "networkProfiles": [
    {
      "id": "isp-pilot",
      "kind": "proxy",
      "server": "http://proxy.example.test:10000",
      "username": "REPLACE_ON_SERVER",
      "password": "REPLACE_ON_SERVER"
    }
  ]
}
```

Die Netzwerkkennung wird unveränderlich im Kontomanifest gespeichert. Fehlende
Zugänge verhindern den Start; es gibt keinen automatischen Netzwerkwechsel.
Mit serverseitigem `IPROYAL_API_TOKEN` liest der Worker beim Hinzufügen eines
Cloudkontos oder beim Cloudwechsel zuerst die bereits gekauften Bestellungen
aus dem IPRoyal-Konto. Dieses Konto muss für den Flipbase-Bestand vorgesehen
sein; Nutzungen außerhalb von Flipbase meldet die Anbieter-API nicht.
Neue deutsche Dedicated-ISP-IPs werden vor der Reservierung geprüft und privat
ergänzt. Die Netzwerkdatei braucht dafür einen persistenten beschreibbaren Mount,
Modus 0600 und den Worker als Eigentümer. Belegte und administrativ gesperrte IPs
bleiben gebunden beziehungsweise gesperrt. API-Fehler brechen die Einrichtung ab;
ohne freie IP erscheint die Kapazitätsmeldung. Ohne API-Token bleibt der manuell
registrierte Bestand verwendbar. Mit `IPROYAL_AUTO_PURCHASE_ENABLED=1` kann der
Chromiumworker bei fehlender Kapazität genau eine deutsche Dedicated-ISP-IP für
30 Tage über eine hinterlegte IPRoyal-Zahlungsart nachbuchen. Die private
`IPROYAL_PAYMENT_METHOD_ID` verweist auf einen Eintrag aus `GET /cards`,
einschließlich dort gelieferter PayPal-Zahlungsarten. Es gibt keinen Rückfall
auf Guthaben. Das Gesamtpreisangebot einschließlich Steuern darf höchstens
8 USD betragen; `IPROYAL_MAX_PRICE_USD` kann diese Grenze weiter senken.

Für einen Zahlungswechsel beim Release kann der Betreiber im privaten
`MARKETPLACE_BROWSER_PROFILE_ROOT` eine `iproyal-payment-change.json` hinterlegen.
Sie enthält die numerischen Felder `previous` und `next`, gehört root und der
Workergruppe und hat Modus 0440. Nur die beiden zugehörigen Konfigurationen
werden akzeptiert. Der Worker verwendet beim Start `next` für Kauf und
Reaktivierung. Die Abschaltung sendet keine Zahlungsangaben. Fehlt die Datei,
gilt die Umgebungsvariable. Nach Umstellung der Basiskonfiguration auf `next`
kann die Datei entfernt werden. Die Datei enthält vertrauliche Betriebsdaten.

Gekaufte IPs verlängern sich automatisch. Mit `IPROYAL_RENEWAL_MANAGED=1` schaltet
der Worker die Verlängerung freigegebener IPs beim Anbieter aus und bei erneuter
Nutzung wieder ein. Dauerhafte
Kaufabsichten verhindern wiederholte Zahlungen nach Verbindungsabbrüchen.
Migration, Aktivierung, Test und Klärung offener Bestellungen stehen in der
[Anleitung zur Nachbuchung](../../docs/implementation/iproyal-cloud-ip-purchase.md).
Umstellung, Wartungsbefehl und Rückweg sind im
[Rolloutplan](../../docs/implementation/vinted-worker-rollout.md) beschrieben.
Linux-Sandbox, tatsächlicher Vinted-Zugang, mobile Anmeldung und ausreichende
Kapazität werden im CI beziehungsweise im realen Pilot geprüft.

## Geplante Vinted-Leseabrufe

Im GoLogin-Betrieb übernimmt ein gemeinsamer Dispatcher neue manuelle
und freigegebene automatische Abrufe. `MARKETPLACE_SCHEDULED_SYNC_ENABLED`
ist im GoLogin-Betrieb standardmäßig `1`; ein ausdrücklich gesetztes `0`
pausiert den automatischen Dispatcher. Nach bestätigter Anmeldung entsteht
ein Zeitplan mit 15 Minuten. Bestehende verbundene Konten ohne Zeitplan
werden beim Öffnen durch einen berechtigten Nutzer aktiviert, sobald der
Dienst seine Bereitschaft bestätigt. Gespeicherte Pausen bleiben erhalten. Die Planung
braucht keine geöffnete Web-App und speichert keine Nutzer-Zugangstokens.

Der Worker reserviert seine alleinige Runtime vor der Browserrecovery.
Auftrag und Browser werden atomar beansprucht; aktuelle Nutzerrechte und
die gespeicherte Freigabeversion begrenzen alle weiteren Anbieteranfragen
und Imports. Manuelle Abrufe haben Vorrang; verpasste Zyklen erzeugen keine
Abrufserie. Höchstens ein weltweit reservierter Browser ist im Pilot
zulässig. Ein unbestätigter Providerstopp hält den Platz weiterhin besetzt.

Die Runtime und Auftragslease werden erneuert; die absolute Auftragsgrenze
bleibt zehn Minuten. Unklare Reservierungsantworten verlangen einen Neustart
mit Recovery vor weiteren Claims. Auch nach einem Absturz zwischen Import
und Auftragsabschluss werden Quellenwarnungen und Wartezeiten übernommen.
HTTP 403 und 429 verhindern weitere JSON-Anfragen innerhalb desselben
Abrufs. Logging enthält nur feste Zustände, Kennungen, Phasenlaufzeiten und
Anfragezahlen.

Die Healthfähigkeit `scheduledSync` wird nur vom tatsächlich bereiten,
aktivierten Dispatcher gemeldet. Ein altes Image oder fehlende Fähigkeit
sperrt das Aktivieren; gespeicherte Freigaben bleiben über die Datenbank
pausierbar. Die getrennte Veröffentlichung und der Rückweg stehen unter
[Vinted-Worker-Rollout](../../docs/implementation/vinted-worker-rollout.md).

Die Healthfähigkeit mit `authorizationVersion: 2` bestätigt die Abstände
`[3, 5, 10, 15, 30, 60]`. Die Oberfläche zeigt nur vom Dienst bestätigte
Abstände; ein älterer Dienst mit Version 1 bestätigt weiterhin nur 15 Minuten.
Die Wahl gilt für den vorhandenen gesamten Kontoabruf. Separate schnelle
Ereignisabrufe und Benachrichtigungen für Nachrichten, Angebote und Verkäufe
sind damit noch nicht implementiert. Künstliche Tests belegen weder echte
Vinted-Abrufzeiten noch die Cloudkapazität weiterer Konten.

Bei einer initialen Profil-401 lädt der Import die feste Vinted-Startseite
einmal vollständig und prüft die bestehende Anmeldung bis zu dreimal erneut
(750 und 1500 Millisekunden Abstand zwischen den Wiederholungen). Jeder
Schritt prüft die Freigabe erneut. Sichtbare Login-/2FA-Seiten, 403, 429,
Netzwerk- und Browserfehler werden nicht mit weiteren Identitätsabrufen
wiederholt. Es werden weder Zugangsdaten eingegeben noch Cookies gelöscht.
Die anschließende Importtransaktion verlangt weiterhin die bestätigte
Identität des zugeordneten Kontos. Bleibt die 401 bestehen, ist eine manuelle
Prüfung erforderlich. Die Browsertests verwenden ausschließlich künstliche
Antworten; der produktive Nachweis folgt nach dem Workerwechsel.

## Lokaler, lesender Testmodus

Der Worker verwendet standardmäßig einen eigenen Playwright-Chromium-Browser.
`MARKETPLACE_BROWSER_PROVIDER=local` ist optional. Der Start verlangt weiterhin
`MARKETPLACE_BROWSER_TEST_ENABLED=1`, `SUPABASE_URL`, `SUPABASE_ANON_KEY` und
`SUPABASE_SERVICE_ROLE_KEY`. Zusätzlich muss
`MARKETPLACE_BROWSER_PUBLIC_TEST_URL` eine ausdrücklich freigegebene öffentliche
Profiladresse unter `https://www.vinted.de/member/...` enthalten. Diese Adresse
wird serverseitig geprüft; der Client kann sie nicht ändern. Im lesenden Modus
werden nur GET/HEAD-Anfragen an Vinted-Domains zugelassen und WebSockets
geschlossen. Weiterleitungen der Hauptseite werden verworfen. Die HTTP-API verweigert Klicks,
Texte und Tasten; die Testseite zeigt nur Bild, Aktualisierung und Stopp.

Chromium wird separat mit `npx playwright install chromium` im Worker-Paket
installiert. Der Browserkontext ist flüchtig, ohne Anmeldung und ohne gespeicherte
Cookies. Der lokale Modus erfordert weiterhin eine serverseitige Profilzuordnung
für die ausgewählte Flipbase-Verbindung; diese ID dient hier nur als eindeutige
Sitzungssperre. Es findet keine Zuordnung des öffentlichen Vinted-Profils zu
dieser Verbindung statt. Nach einem ungeordneten Worker-Abbruch kann der neue
Prozess einen alten lokalen Browser nicht sicher identifizieren. Die
Datenbanksperre bleibt deshalb bestehen und verlangt eine geprüfte manuelle
Bereinigung. Dieser Stand ist ausschließlich für lokale Tests gedacht.

Für den vorhandenen GoLogin-Adapter kann weiterhin
`MARKETPLACE_BROWSER_PROVIDER=gologin` zusammen mit `GOLOGIN_API_TOKEN` gesetzt
werden. Im Admin-Pilot erstellt der Worker beim ersten Browserstart für eine
freigegebene Flipbase-Verbindung ein dauerhaftes Linux-Profil über die GoLogin-
API und speichert nur dessen ID in der serverseitigen Zuordnung. Er prüft die
Plattformbetreiberrolle und die Berechtigung für das Flipbase-Konto vor der Erstellung und
erneut vor dem Speichern. Ein erneuter Start verwendet dasselbe Profil.
Danach öffnet der Cloud-Browser die feste Vinted-Startseite. Der Nutzer führt
die Anmeldung selbst aus; Flipbase speichert weder Passwort noch Cookies.
Nach der Anmeldung kann der Worker über die feste Vinted-Domain ausschließlich
die angemeldete Konto-ID und den Nutzernamen lesen. Die neue Bestätigungsaktion
setzt eine Flipbase-Verbindung nur dann auf `connected`, wenn die aktive
Browsersitzung weiterhin an dasselbe Flipbase-Konto, dasselbe Vinted-Konto und denselben Nutzer gebunden ist.
Als Datenstand entsteht zunächst nur eine Profilkopie. Die verwendete private
Vinted-Identitätsroute `/api/v2/users/current` ist mit künstlichen Antworten
geprüft und muss an einem ausdrücklich freigegebenen eigenen Konto live
bestätigt werden. Bei fehlender Antwort bleibt die Verbindung unbestätigt;
Inserate, Nachrichten und Verkäufe werden noch nicht importiert.
Eine Bedienung gilt zehn Minuten. Ablauf, Pause oder Widerruf stoppen die
Cloud-Sitzung ausdrücklich. Bei unklarer Datenbankantwort während der
Profilerstellung bleibt ein mögliches Anbieterprofil zur manuellen Prüfung
erhalten, damit kein bereits zugeordnetes Profil versehentlich gelöscht wird.

### Direkte Anmeldung und Proxyzuordnung

`POST /marketplace-browser/sessions/:id/login` akzeptiert ausschließlich den
Kontobezug und `credentials: { username, password }` (je höchstens 256 Zeichen).
Es prüft die Zuordnung von Nutzer, Flipbase-Konto und Vinted-Konto. Vor jeder
Formulareingabe und dem Absenden wird die Berechtigung erneut geprüft. Das
beobachtete Vinted-Formular liegt auf `/member/login/email`; der Adapter gibt bei
geändertem Formular, Weiterleitung oder Sicherheitsprüfung die Bedienung an den
Nutzer zurück. Passwörter werden nicht gespeichert oder zurückgegeben. Ein
gesendeter Login wird bei unklarem Ergebnis nicht automatisch wiederholt.

#### Manuelle Eingaben bei der Cloud-Einrichtung

Die Berechtigung und die aktive Einrichtung werden für jede Eingabe geprüft.
Eine bestätigte Gastantwort (HTTP 401) kann auf derselben Start- oder Anmeldeseite
für weitere Eingaben gelten. Diese Freigabe bleibt im Browserprozess. Sie verfällt
bei Klick, Ziehen, Enter, Kontoprüfung, Navigation, weiteren Tabs oder Netzverkehr
des Browserkontexts. Bei vorhandenen Anmeldecookies wird erneut geprüft.
Bildabrufe allein erfordern keine Kontoabfrage.

Die private Kontoabfrage kann bereits auf der öffentlichen Startseite mit HTTP 403
antworten. Nur bei einer direkten Antwort auf derselben Vinted-Domain und einer
bekannten öffentlichen Ansicht mit sichtbarem Anmeldelink, passender Auswahl
oder passendem Formular bleibt die manuelle Eingabe möglich. Auf der
Registrierungsauswahl muss die Schaltfläche zum Einloggen oder zur E-Mail-Registrierung
sichtbar sein. Der Browser prüft diese Merkmale vor jeder
weiteren Eingabe. Ein Cookie-Banner allein gibt die Bedienung nicht frei.
Die Kontoauskunft bestätigt in diesem Fall keine Identität.

Eine sichtbare Sitzungssperre, mehrere offene Seiten, eine unklare Kontoantwort
oder eine abgeschlossene Identitätsprüfung sperren die Eingabe. SMS- und
interaktive Prüfschritte bleiben bedienbar. Beim Verbinden und beim Abschluss
wird die Identität unabhängig von der Gastfreigabe geprüft.

#### Anmeldediagnose im Worker

Der Antwortheader `X-Flipbase-Login-Trace` von `login` und `frame` enthält eine
zufällige Kennung je Browsersitzung. Im privaten Tagesarchiv `worker-logs` (UTC)
verbindet `traceId` die Sitzungsereignisse mit `marketplace_login_trace`.
Bei automatischer Eingabe verweist `attemptId` auf die bisherigen Ereignisse
`marketplace_login_diagnostic`. `submit_started` bezeichnet den Beginn des Klicks.
Ob Vinted die Daten angenommen hat, lässt sich daraus nicht ableiten.

Der Worker protokolliert Anbieter, Browserversion aus der Sitzung und Änderungen
der sichtbaren Seite bei Vorprüfung, Formularrückkehr, Eingabe, Browserbild,
Code- und Kontoprüfung. `device_check`, `human_check`, `challenge_frame` und
`vpn_notice` sind von einer ausdrücklichen Sperrmeldung (`blocked`) getrennt.
`view=verification` kennzeichnet die Code-Seite. Manuelle Eingaben ergeben
keinen Beleg für einen Formularversand. Zwischen den Beobachtungen können
kurze Übergänge fehlen. `unknown` bedeutet, dass die Beobachtung fehlgeschlagen ist.

Bei Chromium prüft der Worker einmal je interaktiver Sitzung über denselben
konfigurierten Proxy den Ausgang bei `ipwho.is` ohne Browser-Cookies. Die
asynchrone Stichprobe kann nach der letzten Browseraktion eintreffen. Sie zeigt
den Ausgang zum Prüfdienst, die von Vinted beobachtete Adresse bleibt unbekannt.
`network.cloudIpId` bezeichnet den konfigurierten Eintrag, `exitIpId` den
gemessenen Eintrag. Der Status `probe` unterscheidet Übereinstimmung, Abweichung,
fehlende Messung und direkten Betrieb. Eine unbekannte Bestandskennung bleibt
`null`. GoLogin liefert keine solche Messung.

Für den Vergleich zweier freigegebener Sitzungen im Tagesarchiv nur
`marketplace_login_trace` nach `traceId` gruppieren. Zeitfenster und
Anmeldeart helfen bei der Zuordnung. Mehrere Sitzungen können dieselbe IP
verwenden. Bei einer sichtbaren Sperre, nach der Kontobestätigung und beim
Schließen enthält das Ereignis eine `summary`. Die Phasen bedeuten im Einzelnen

- `identify` protokolliert die Antwort des Browsers. Erst `confirmed` belegt,
  dass Flipbase die Identität bestätigt hat. `summary.result=already_authenticated`
  kennzeichnet eine bereits bei der automatischen Vorprüfung aktive Sitzung.
  Auch eine bestätigte Identität allein belegt keine neue Passworteingabe.
- `closed` hält den letzten beobachteten Stand fest. `completed` folgt bei der
  Cloud-Einrichtung erst nach dem gespeicherten Abschluss. Bei Wiederaufnahme
  ohne laufende Browsersitzung fehlt die Zuordnung zur ursprünglichen Spur.
- `mode`, `provider`, `elapsedMs`, `summary.version`, die letzte Ansicht und
  Prüfung sowie die Merkmale für Geräteprüfung, Verifizierung, Sperre und
  abgewiesene Einrichtungseingaben zusammen betrachten. `register_choice` und
  `login_choice` unterscheiden die beiden Auswahlseiten. `inputDenied` erfasst
  nur Ablehnungen durch die Eingabeprüfung im Browser.
- Bei isoliertem Chromium enthält `environment` die konfigurierte Image-Version
  und den Profilzustand vor dem Start. Ein leeres Verzeichnis ergibt `empty`,
  eine reguläre Datei `Local State` ergibt `existing`, sonst gilt `unknown`.
  Das sagt nichts über eine aktive Anmeldung aus. `network` ergänzt den
  Proxyanbieter im Bestand und, falls geliefert, die Netznummer `exitAsn`
  aus derselben Stichprobe. Bei einer späten Antwort das Ereignis `network`
  derselben Spur heranziehen.
- `failures` zählt ab der ersten Browserbeobachtung bis zur letzten Messung
  Transportfehler sowie HTTP 4xx und 5xx für Dokumente, Fetch und XHR auf
  `www.vinted.de` bis jeweils 999. Abgebrochene Navigationen und HTTP 401/403
  der privaten Kontoabfrage zählen dabei nicht mit. Deren HTTP 403 wird separat
  als `accountForbidden` markiert und belegt keine sichtbare Sperre.

Fehlende Werte, insbesondere in alten Spuren, bleiben unbekannt. Unterschiede
zwischen Konten oder Sitzungen erklären für sich genommen keine Sperrentscheidung.

Die Adressen lassen sich über `addresses[].cloudIpId` in der bestehenden
Betreiber-Einzelabfrage `/marketplace-browser/admin/cloud-accounts` zuordnen.
Im Protokoll stehen weder IP-Adressen noch Profil- oder Kontokennungen,
Seiteninhalte, Eingabewerte oder Zugangsdaten.

#### GoLogin

Neue Profile erhalten über GoLogin `/users-proxies/mobile-proxy` einen deutschen
Residential-Proxy aus vorhandenem Kontingent. Es werden keine Kontingente gekauft.
Der Worker überprüft `proxyEnabled`, Modus, Host und Port vor der Nutzung; bei
gespeicherten Profilen wird die vorhandene Konfiguration nur gelesen. Alte Profile
ohne Proxy müssen vor dem Start bewusst beim Anbieter eingerichtet werden. Der
Adapter ändert weder bestehende Proxys noch Browsermerkmale bei jedem Start.
Diese Konfigurationsprüfung beweist keine exklusiven oder unveränderlichen
Ausgangs-IP-Adressen und keine Sperrfreiheit bei Vinted.

Anbieterprobe am 27.09.2026: vorhandenes Residential-Kontingent 524288000 Bytes,
damals ungenutzt; temporäres Profil erstellt, Proxy zugeordnet, mit dem neuen
Adapter erneut geprüft und gelöscht. Tatsächlicher Proxy-Modus: `geolocation`.
Quelle: [offizielles GoLogin-SDK](https://github.com/gologinapp/gologin/blob/master/src/gologin-api.js).

`npm run test:browser` prüft die echte Formulareingabe in zwei isolierten
Browserkontexten gegen `test/fixtures/vinted-login.html`. Sämtliche URLs werden
abgefangen; kein Netzwerkzugriff auf Vinted und keine echten Zugangsdaten.

Die Anbieter-API, CDP-Verbindung, zwei gleichzeitige isolierte Testprofile und
der ausdrückliche Stopp wurden am 27.09.2026 nur mit `example.com` geprüft.
Die vollständige Admin-Oberfläche mit einem Vinted-Login ist damit noch nicht
live bestätigt. Ein GoLogin-Profil allein garantiert keine eigene IP-Adresse;
vor mehreren echten Konten müssen Proxy und zulässige Kontonutzung pro Profil
geprüft werden.

Dieses Paket enthält den noch nicht gestarteten Dienstkern für kontogebundene
Cloud-Browser. `GoLoginCloudBrowser` verbindet Playwright über CDP mit einem
serverseitig bekannten Profil. `MarketplaceBrowserSessionBroker` prüft die
Sperre vor jeder internen Aktion. `SupabaseBrowserSessionStore` verwendet die
anfragende Benutzeranmeldung für Reservierung und Prüfung. Die Profil-ID liest
der Server aus der bei der Reservierung festgehaltenen Sitzung. Sie kommt nicht
aus der Browseranfrage. Token, CDP-URL und Anbieteransicht werden nicht an
Angular ausgegeben.

`SupabaseBrowserRecoveryStore` liest ungeklärte Sitzungen mit dem nur auf dem
Server vorhandenen Service-Role-Schlüssel. `MarketplaceBrowserRecovery` stoppt
deren Anbieterprofile und bestätigt erst danach die Freigabe. Der Broker sperrt
neue Starts, bis diese Bereinigung erfolgreich war. Schlägt ein Anbieter-Stopp
fehl, bleibt der Datenbankeintrag ungeklärt. Ein Benutzerzugriffstoken bleibt
höchstens für die kurze Sitzung im Speicher des Workers; es wird nicht in der
Datenbank oder im Repository abgelegt. Pro Workerprozess muss genau eine
Brokerinstanz für alle Benutzeranfragen verwendet werden. Der erste
Betriebsstand ist auf eine Worker-Instanz begrenzt.

```sh
npm ci
npm test
npm run typecheck
npm run build
```

Die automatischen Worker-Tests verwenden künstliche Anbieterantworten. Die dauerhafte
Sperre, Profilzuordnung, Wiederanlauf-Bereinigung und authentisierte HTTP-API
liegen vor. Die API bietet `GET /marketplace-browser/healthz` sowie Start, Bild,
Einzeleingabe, Kontobestätigung und Stopp unter `/marketplace-browser/sessions`.
Jede Aktion wird
mit dem Supabase-Benutzertoken und der Datenbanksperre geprüft. Bilder sind auf
512 KiB begrenzt; Anbieter-Token, Profil-ID und CDP-Adresse verlassen den Worker
nicht. Vor dem ersten HTTP-Zugriff werden ungeklärte Profile bereinigt. Der
laufende Prozess prüft aktive Sitzungen alle 30 Sekunden und stoppt sie beim
geordneten Herunterfahren.

Der Dienst bindet standardmäßig
an `127.0.0.1:4179`. Die Angular-Entwicklungsumgebung leitet ausschließlich
`/marketplace-browser/**` dorthin weiter. Die vorhandene Seite
`/marketplaces/vinted/session-test` zeigt einen getrennten Browser-Testbereich;
ohne erreichbaren Dienst bleibt sein Start gesperrt. Die bisherige Simulation
bleibt bestehen.

Der lesende Modus wurde außerdem mit einer getrennten lokalen Supabase-Instanz,
einem künstlichen Flipbase-Nutzer und zwei künstlichen Kontoverbindungen auf der
vorhandenen Testseite geprüft. Desktop und iPad-Größe, Kontowechsel, Ablauf,
Eingabesperre und bestätigter Stopp bestanden. Bei einem sicher beendeten
Browser liefert der Worker 410 und die Testseite erlaubt einen neuen Start.
Ein nicht bestätigter Stopp bleibt gesperrt. Der gezeigte Seiteninhalt wurde
nicht inhaltlich ausgewertet.

Der Dienst wurde nicht mit einer echten Vinted-Anmeldung gestartet. Ein
Containerabbild und die Caddy-/Compose-Vorlagen für den Admin-Pilot liegen im
Repository; auf dem Produktionsserver sind Worker, Token und Proxy noch nicht
eingerichtet. Die Freigaben und Desktop-/iPad-Prüfungen aus AP04b bleiben offen.

Vor einer Aktivierung müssen die offenen Schritte in AP04b des
[Vinted-Plans](../../docs/superpowers/plans/2026-09-26-vinted-marketplace.md)
erfüllt und mit einem isolierten, ausdrücklich freigegebenen Testprofil geprüft
werden. Geheimnisse gehören ausschließlich in die Serverumgebung.
