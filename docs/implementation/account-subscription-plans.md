# Kontoweite Pakete, Credits und Paketwechsel

Stand: 10. Dezember 2026. Diese Festlegung ersetzt für die kontoweiten Abos die
frühere reine Beta-Planung. Der Standardpreis beträgt **19,99 €**. Ein Upgrade
startet keinen neuen Abrechnungszeitraum. Der reguläre nächste Zahlungstermin
bleibt erhalten.

## Pakete

| Paket    | Monatlicher Endpreis | Enthaltene Cloud-Konten | Abo-Credits je bezahltem Monat |
| -------- | -------------------: | ----------------------: | -----------------------------: |
| Beta     |               9,99 € |                       1 |                            250 |
| Standard |              19,99 € |                       1 |                            500 |
| Pro      |              35,99 € |                       3 |                          1.500 |
| Ultra    |              59,99 € |                       6 |                          3.000 |

Die Creditstaffel ist der vorbereitete Startvorschlag. Sie orientiert sich am
Vergleich mit Vintz; sie ist keine vollständige Nachkalkulation sämtlicher
Bildmodelle, Fehlversuche und Infrastrukturkosten. Die öffentlichen
[Vintz-Preise](https://vintz.ai/de/pricing) nannten beim Abruf am 10. Dezember
250 / 1.000 / 3.000 Studio-Credits. Creditmengen sind ohne den Verbrauch je
Aktion kein unmittelbarer Preisvergleich.

Die Abrechnung unterstützt in diesem Stand monatliche EUR-Preise. Die frühere
Planung jährlicher Laufzeiten ist damit nicht umgesetzt. Erstbuchungen zeigen
den Paketgrundpreis und zusätzliche Cloud-Konten getrennt. Nur serverseitig
konfigurierte und geprüfte Preise werden zum Kauf freigegeben.

## Tarifansicht und Einzelangebote

Ergänzung vom 11. Dezember 2026: Die Seite „Tarife entdecken“ bündelt drei
direkt verlinkbare Bereiche. `/plans` zeigt die bisherigen FlipBase-Tarife,
`/plans/credits` die einmaligen KI-Credit-Pakete und `/plans/sniper` die
Präsentation des geplanten eigenständigen Vinted Snipers. Die Guthabenübersicht
bleibt unter Einstellungen → Abonnement. Der schmale Button „Credits kaufen“
steht direkt unter dem KI-Verbrauch im Profilmenü der Kopfzeile und führt zum
Credit-Tab; dabei schließt sich das Menü. Der Einstieg bleibt auch während
eines Guthabenabrufs und für Admins erreichbar. Die Abonnement-Einstellungen
enthalten keinen Kaufbutton mehr. Nach Zahlung oder Abbruch führt Stripe ebenfalls zum
Credit-Tab zurück. Bestehende Rückkehrlinks in den Einstellungen bleiben
auswertbar.

Die Köpfe der App-Tarife und Einzelangebote verwenden denselben
`OfferHeaderComponent` mit den freigegebenen dezenten Farbverläufen, Ringen
und Punktraster aus PR #857. Credit-Pakete tragen den violetten KI-Kopf, das
Sniper-Einzelabo den grünen Bot-Kopf. Die neuen Angebotstitel bleiben auch bei
Umbruch neben der Dekoration lesbar; die zugehörigen Partikel sind pausiert.

Der Credit-Katalog zeigt alle drei vorhandenen Pakete. Die tatsächliche
Kaufverfügbarkeit kommt pro Paket vom Server. Eine fehlende Preiskonfiguration
und die bestehende Live-Kaufsperre für Plattformadministratoren erhalten
unterschiedliche Gründe. Administratoren sehen die Angebote, können im
Livebetrieb aber weiterhin keine Credit-Zahlung auslösen. Eine separate
Admin-Testkasse wird hierdurch nicht eingeführt.

Die Guthabenabfrage hängt an Konto und Checkout-Rückkehr. Das erste Eintreffen
der Abo-Daten und inhaltlich identische Aktualisierungen lösen keine zusätzliche
Guthabenabfrage mehr aus. Tatsächliche Änderungen an Tarif, Zahlung oder
Abrechnungsperiode aktualisieren das Guthaben unter Erhalt der bisherigen
Anzeige. Beim Kontowechsel werden Guthaben und offene Kaufdialoge verworfen.

Der Sniper ist ausdrücklich ein **Zukunftsangebot**: eine einzelne deaktivierte
Buchungskarte, beschreibende Texte und eine als Beispieldaten gekennzeichnete
Feed-Vorschau. Die geplanten 9,99 € pro Monat sind noch kein aktivierter Preis.
Es gibt keinen neuen Stripe-Vertrag, keine Checkout-Aktion und keine Änderung
der bestehenden Zugangsrechte. Der enthaltene Feed in Beta, Pro und Ultra
bleibt davon unabhängig. Die spätere Einzelbuchung benötigt eine eigene
Abrechnung und einen auf den Sniper begrenzten Zugang ohne App-Abonnement.

Der Verwaltungsbutton heißt „Abonnement verwalten“. Symbol und Tooltip
kennzeichnen den Weg in das Stripe-Kundenportal; Paketwechsel bleiben im
bisherigen FlipBase-Ablauf.

## Upgrade innerhalb der bezahlten Periode

Der Kunde erhält vor der Bestätigung eine vom Server gespeicherte Preisvorschau.
Der Checkout zeigt die Gutschrift der alten Restlaufzeit, die Kosten des neuen
Pakets für dieselbe Restlaufzeit, gegebenenfalls verrechnetes Stripe-Geldguthaben
und den tatsächlich fälligen Betrag. Zusätzlich stehen dort der unveränderte
nächste Abrechnungstermin, der neue Paketgrundpreis und die weiterhin separat
gebuchten Zusatzplätze.

Stripe berechnet den Geldbetrag. Vorschau und Bestätigung verwenden denselben
Zeitpunkt für die anteilige Berechnung. Es werden nur die passenden anteiligen
Rechnungspositionen der laufenden Periode akzeptiert. Eine versehentlich
enthaltene volle nächste Monatsrate führt zur Ablehnung der Vorschau.

Für Credits gilt:

```text
Zusätzliche Credits = abrunden(
  (Monatscredits neues Paket − Monatscredits altes Paket)
  × verbleibende Zeit / gesamte laufende Periode
)

Verfügbar nach Upgrade = bisheriger ungenutzter Abo-Rest + zusätzliche Credits
```

Beispiel: Standard mit 500 Monatscredits wird bei genau halber Restlaufzeit auf
Pro mit 1.500 Credits umgestellt. Es kommen 500 Credits hinzu. Waren noch 300
Credits übrig, stehen nach erfolgreicher Zahlung 800 zur Verfügung. Am
unveränderten nächsten Abrechnungstermin verfallen verbleibende Abo-Credits;
die neue bezahlte Pro-Periode erhält dann 1.500 Credits.

Bereits verbrauchte Credits bleiben verbraucht. Mehrere Upgrades im selben
Monat gewähren jeweils nur die zusätzliche zeitanteilige Differenz. Die
ursprüngliche Creditperiode bleibt dabei erhalten, auch wenn Stripe beim
Ändern einer Rechnungsposition deren Startzeit aktualisiert.

Der Zugriff und das zusätzliche Guthaben werden erst nach einer bezahlten,
zugehörigen Rechnung und einem tatsächlich angewandten Stripe-Wechsel
aktiviert. Die Preisvorschau erzeugt keine Rechnung. Erst die Bestätigung des
Wechsels löst die anteilige Rechnung aus. Benötigt Stripe eine zusätzliche
Freigabe, bleibt der Wechsel auch nach dem Schließen des Zahlungsfensters
offen. Wiederholte Anfragen, Webhooks und verspätete Antworten erzeugen weder
weitere Rechnungen noch zusätzliche Creditbuchungen.

## Offene Zahlung fortsetzen oder abbrechen

Tarifauswahl, Cloud-Konten und Abonnement zeigen den offenen Wechsel oder die
Nachbuchung mit Betrag. Neben dem Fortsetzen lässt sich genau dieser Auftrag
nach einer Rückfrage abbrechen. Flipbase prüft Konto, Abo, Rechnungspositionen
und Zahlungsstand erneut. Eine laufende, autorisierte oder bereits teilweise
bezahlte Zahlung sowie reguläre Monatsrechnungen sind vom Abbruch ausgeschlossen.

Fehlt die Zahlungsbestätigung nach 30 Minuten, bricht Flipbase den Wechsel
oder die Nachbuchung beim nächsten minütlichen Serverabgleich automatisch ab.
Die Frist beginnt mit der Erstellung der Stripe-Rechnung. Die Vorschau zählt
nicht mit und „Zahlung fortsetzen“ verlängert die Frist nicht. Auch beim
Fortsetzen prüft Flipbase den Ablauf. Das Schließen des Tabs hat keinen
Einfluss. Ein sichtbarer Tab aktualisiert den Status jede Minute und bei der
Rückkehr. Für den erstmaligen Abschluss eines Hauptabos gilt diese Regel nicht.

Der automatische Abbruch setzt eine eindeutig zugeordnete, vollständig
unbezahlte Rechnung voraus, bei der Stripe noch auf eine Kundenaktion wartet.
Bei unklarem Zahlungsstand oder einem Fehler bleibt die Buchung gesperrt,
bis ein späterer Abgleich den Stand klärt.

Für einen [ausstehenden Wechsel](https://docs.stripe.com/billing/subscriptions/pending-updates)
verwirft Stripe die Änderung mit der zugehörigen Rechnung. Bei einer
[unbezahlten Erstrechnung](https://docs.stripe.com/billing/invoices/subscription)
endet nur die unvollständige Nachbuchung. Flipbase hebt die Sperre erst nach
erneutem Abgleich mit Stripe auf. Auch ein automatischer Ablauf wird über die
Aboereignisse, `invoice.voided` oder den regelmäßigen Abgleich verarbeitet.

## Downgrade zum nächsten Termin

Ein niedrigeres Paket wird zum Ende der laufenden bezahlten Periode vorgemerkt.
Bis dahin bleiben der aktuelle Tarif und sein Creditrest gültig. Die
Vormerkung mit Wirksamkeitsdatum ist sichtbar und kann aufgehoben werden.

Vor der Vormerkung müssen die belegten Inklusivplätze in das Zielpaket passen.
Vorhandene Cloud-Konten werden nicht automatisch getrennt. Während der
Vormerkung können keine zusätzlichen Inklusivplätze eingerichtet werden, die
die spätere Grenze überschreiten würden. Ein entsprechender Hinweis führt
zur Aboverwaltung, in der der Wechsel aufgehoben werden kann.

Die neue bezahlte Periode erhält das vollständige Kontingent des kleineren
Pakets. Die Verarbeitung räumt einen erledigten Stripe-Zeitplan so auf, dass
danach wieder ein sofortiges Upgrade möglich ist. Abgebrochene Antworten bei
Vormerkung oder Aufhebung lassen sich wiederholbar abschließen.

## Zwei Creditbestände

- **Abo-Credits** gelten nur für die bestätigte laufende Periode. Sie werden
  zuerst verbraucht, verfallen am Periodenende und werden bei einer bezahlten
  Verlängerung durch das neue Monatskontingent ersetzt.
- **Gekaufte Credits** sind ein separater dauerhafter Bestand. Ein Paketwechsel,
  eine Verlängerung oder das Ende eines Abos setzt sie nicht zurück.

Die Tarifansicht, der Buchungsdialog und die Guthabenanzeige erläutern diesen
Unterschied. Der Text lautet sinngemäß: „Abo-Credits verfallen am Ende ihres
Abrechnungszeitraums. Separat gekaufte Credits bleiben erhalten.“

Ein Kunde mit einem erstmals bezahlten kontoweiten Abo bekommt nicht zusätzlich
das persönliche Beta-Testbudget. Dieses Testbudget lebt auch nach einer
Kündigung nicht wieder auf. Die bestehende Ausnahme für Betreiber bleibt
erhalten.

## Zusätzliche Cloud-Konten nachbuchen

Unter „Tarife → Cloud-Konten“ können zahlende Abonnenten weitere Plätze für
9,99 € pro Monat und Platz buchen. Der gemeinsame Erstkauf bleibt möglich.
Beim Erstkauf haben alle Positionen den Termin des Hauptabos. Jede spätere
Nachbuchung wird bei Stripe als eigener Monatsvertrag für die gemeinsam
bestellte Anzahl angelegt. Der volle Preis wird sofort und dann monatlich
ab Buchung fällig. Eine Buchung am 7. Januar verlängert sich am 7. Februar,
auch wenn das Hauptabo am 8. Januar verlängert wird. Die anteilige Berechnung
beim Tarifwechsel betrifft ausschließlich den Tarif.

Der Server prüft das aktive, bezahlte Hauptabo, die verfügbare Kapazität
und die Rechnung. Während einer Kündigung, einer offenen Zahlung oder eines
vorgemerkten Tarifwechsels ist keine weitere Buchung möglich. Erst die
passende, bezahlte Rechnung gibt die Plätze frei. Die Zuordnung in
`account_subscription_changes` verbindet jede Nachbuchung mit dem Hauptabo,
der bezahlten Laufzeit und den belegten Plätzen. Bei separater Kündigung
werden nur die zugehörigen Cloud-Einrichtungen freigegeben.

Ein Tarifwechsel behält das Hauptabo und die Extras bei. Bei vorgemerkter
Kündigung verhindert Flipbase eine Verlängerung der Extras ab dem Stichtag.
Bei Rücknahme hebt Flipbase nur die eigene Sperre auf. Eine unabhängige
Kündigung des Extras bleibt bestehen. Mit dem tatsächlichen Vertragsende
endet der Zugriff auch bei längerer bezahlter Laufzeit des Extras. Flipbase
beendet die zugehörigen Monatsverträge ohne weitere Rechnung über den
Stripe-Webhook. Der regelmäßige Abgleich holt ausgebliebene Ereignisse nach.

## Bestehende IPs und Zusatzplätze

Eine bestehende im Paket enthaltene Cloud-Verbindung behält ihre IP, ihre
Verbindung und ihr Browserprofil. Sie belegt einen Inklusivplatz im neuen
Tarif. Bei Beta mit einem belegten Paketplatz und einem Upgrade auf Pro sind
deshalb **ein von drei Plätzen belegt und zwei frei**.

Separat bezahlte Zusatzplätze behalten ihre eigene Zuordnung. Sie werden nicht
in die Inklusivplätze des größeren Pakets umgebucht. Bestehende Beta-Verträge
mit mehreren Einheiten werden als ein Inklusivplatz plus weitere Zusatzplätze
übernommen. Auch historische Zusatzpreise von 10,00 € bleiben erhalten; ein
Paketwechsel ersetzt sie nicht heimlich durch einen neuen Preis.

Die Zuteilung einer IP erfolgt weiterhin erst beim Einrichten einer konkreten
Cloud-Verbindung. Freie Plätze im Paket lösen keine IP-Bestellung aus. Die
bestehenden Kapazitätsgrenzen und Sperren gelten weiter.

### Ältere Arbeitsplatz-Pilotverträge

Der frühere einzelne Arbeitsplatz-Pilot wird vor einer neuen kontoweiten
Buchung erkannt. Genau ein eigener, allein genutzter, aktiv bezahlter
Einplatzvertrag kann nach zusätzlichem Stripe-Abgleich übernommen werden.
Dabei bleiben die bestehende Buchungs-ID, der Stripe-Kunde, das Stripe-Abo,
die laufende Periode und sämtliche IP-Zuordnungen bestehen. Danach verwendet
auch dieser Kunde den normalen Paketwechsel.

Ein geteilter Bereich, mehrere Pilotverträge oder ein ungeklärter Zahlungsstand
werden nicht automatisch zusammengelegt. Die Oberfläche erklärt die bestehende
Vertragsbindung und bietet die vorhandene Verwaltung an. Ein neuer paralleler
Vertrag wird in diesem Fall serverseitig verhindert. Auch die umgekehrte
Doppelbuchung eines Piloten bei vorhandenem kontoweitem Abo ist geschützt.

Der Abgleich liest bei alten Kündigungsaufträgen den aktuellen Stripe-Stand
und sendet keine erneute Kündigung. Eine ausstehende Erstattung für einen
beendeten Vertrag behält bis zur Bestätigung ihre Reservierung und denselben
Stripe-Schlüssel.

## Bereits vorgesehene Paketfunktionen

Die vorher als geplant dargestellte Staffel bleibt maßgeblich: Der Live-Feed
ist in Beta, Pro und Ultra enthalten. Im regulären Standardtarif ist er nicht
enthalten. Die Freigabe wird beim Lesen, bei Feed-Aktionen, im privaten
Aktualisierungskanal und beim Bedarf des Sammlers geprüft. Gespeicherte Filter
und Feeds werden bei einem Wechsel nicht gelöscht. Ein Tarifhinweis führt zum
Paketwechsel.

Entscheidend ist der berechtigte Eigentümer des jeweiligen Bereichs. Eine
Administratorrolle in einem fremden Standardbereich überträgt den eigenen
Pro-Tarif nicht dorthin. Ein berechtigter Pro-Miteigentümer kann den gemeinsam
genutzten Bereich freischalten. Kostenlose Beta-Zugänge gelten bis zur
ersten Abozahlung oder zum Ende der Testzeit. Ein abgelaufenes Abo schaltet
keinen kostenlosen Zugang frei. Unabhängige Altzugänge bleiben erhalten.

Pro und Ultra erlauben mehrere Bereiche. Neu über das Abo angelegte Bereiche
bleiben an dessen bezahlten Zugang gebunden. Vor einem Downgrade auf Beta oder
Standard müssen weitere eigene aktive Bereiche archiviert werden. Dabei
bleiben die Daten erhalten. Eine Administratorrolle in fremden Bereichen
wird nicht auf dieses eigene Bereichslimit angerechnet.

## Stripe-Konfiguration und Freischaltung

| Servervariable                     | Wiederkehrender EUR-Monatspreis | Verwendung                            |
| ---------------------------------- | ------------------------------: | ------------------------------------- |
| `STRIPE_ACCOUNT_BETA_PRICE_ID`     |                        999 Cent | Beta und bestehende Beta-Zusatzplätze |
| `STRIPE_ACCOUNT_STANDARD_PRICE_ID` |                      1.999 Cent | Standard                              |
| `STRIPE_ACCOUNT_PRO_PRICE_ID`      |                      3.599 Cent | Pro                                   |
| `STRIPE_ACCOUNT_ULTRA_PRICE_ID`    |                      5.999 Cent | Ultra                                 |
| `STRIPE_ACCOUNT_PROXY_PRICE_ID`    |                        999 Cent | Erforderlich für Nachbuchungen        |
| `STRIPE_ACCOUNT_EXTRA_PRICE_ID`    |                      1.000 Cent | Bestehende historische Zusatzplätze   |

Die neuen Paketpreise haben die Menge eins, monatliche nutzungsunabhängige
Abrechnung und inklusive Steuer. Bereits bestehende Stripe-Preise werden
nicht verändert. Test- und Live-Preis-IDs werden getrennt konfiguriert.
API-Schlüssel, signierter Webhook, automatischer Abgleich und Kundenportal
bleiben Voraussetzung. Tarif- und Mengenwechsel über das allgemeine
Stripe-Portal bleiben deaktiviert; der Paketwechsel verwendet die geprüfte
Flipbase-Vorschau. Rechnungen, Zahlungsarten und Kündigung bleiben im Portal
erreichbar.

Die neuen Preisvariablen werden in `deploy/docker-compose.push-functions.yml`
an den Abrechnungsdienst weitergereicht. Die geprüfte Compose-Datei muss mit
dem Funktionspaket ausgerollt werden; Einträge in der Server-Umgebung allein
reichen bei der vorherigen Compose-Fassung nicht aus.

Vor der öffentlichen Freigabe müssen Schema/Migration, Edge-Funktion und
Frontend gemeinsam ausgerollt und die vorgesehenen Preise konfiguriert sein.
Das Vorhandensein einer Tarifkarte allein schaltet keinen unkonfigurierten
Preis zum Verkauf frei. Ab der ersten bestätigten Zahlung bestimmt die bezahlte
Periode den Zugriff. Das gilt auch für den Tarif Beta und ältere
Arbeitsplatz-Abos. Die kostenlose Testzeit löst weder Kündigungen noch
Erstattungen aus. Eine beim Kauf bestehende Beta-Freigabe bleibt im laufenden
Abo für Tarifwechsel erhalten. Ausdrückliche Sperren bleiben wirksam.

Bei einer bereits vorgemerkten Kündigung zuerst den Auslöser in den
Stripe-Ereignissen prüfen. Frühere automatische Anfragen für Kontopakete
verwendeten den Schlüssel `flipbase-account-end-<Abo-ID>-<Periodenende>`.
Keine Kündigung allein wegen des Tarifnamens oder Enddatums zurücknehmen.
Nach einer bestätigten Rücknahme übernimmt der Abgleich das neue Vertragsende
oder entfernt die Vormerkung. Erst dann ist ein Wechsel wieder möglich.

## Einordnung des Vintz-Vergleichs

Die [offizielle Vintz-Abrechnungshilfe](https://docs.vintz.ai/accounts/billing)
beschreibt für Stripe ein sofortiges Upgrade gegen anteilige Zahlung im
laufenden Zeitraum und einen Downgrade zum nächsten Termin. Die
[Credit-Hilfe](https://docs.vintz.ai/credits-and-plans) beschreibt den Verfall
monatlicher Credits und den dauerhaften Bestand gekaufter Credits.

Eine genaue Upgradeformel für Studio-Credits ist dort nicht veröffentlicht.
Die oben dokumentierte zeitanteilige Differenz ist deshalb eine bewusste
Flipbase-Regel und wird nicht als nachgewiesene Vintz-Implementierung bezeichnet.

## Prüfung

Der lokale Entwicklungscheck ist am 10. Dezember 2026 erfolgreich durchgelaufen:

| Prüfung                                                          | Ergebnis                          |
| ---------------------------------------------------------------- | --------------------------------- |
| Format, Lint, TypeScript und Suite-Audit                         | erfolgreich                       |
| Skriptverträge / Landingpage / Testorchestrierung                | 250 / 58 / 11 Tests bestanden     |
| Node / DOM / Angular                                             | 825 / 217 / 2.991 Tests bestanden |
| Produktionsbuild einschließlich Angular-Vorlagen und PWA-Dateien | erfolgreich                       |
| Gezielte Abrechnungs- und Creditprüfungen der Edge-Funktionen    | 42 Tests bestanden                |
| Gezielte Workerprüfungen für den geschützten Cloud-Aufbau        | 3 Tests und Typprüfung bestanden  |
| Datenbankregeln mit PostgreSQL 17.12 und pgTAP 1.3.3             | 224 Tests bestanden               |

Die Migration
`supabase/migrations/20261210144932_account_subscription_plans.sql` wurde aus
dem Schemavergleich erzeugt und atomar auf die vollständige bisherige
Migrationshistorie mit 385 Dateien angewandt. Der anschließende Vergleich mit
dem deklarativen Zielschema ist leer. Die Anwendungstypen wurden aus diesem
Stand mit der passenden offiziellen Postgres-Meta-Version neu erzeugt.

Die PostgreSQL-Prüfung verwendet für Auth, Storage und Realtime lokale
SQL-Fixtures. Sie ersetzt nicht die vollständige Supabase-Integration. Die
Browserfälle einschließlich Standard-Feed-Sperre, Upgrade, offener Zahlung und
Downgrade sind vorbereitet; ihre tatsächliche Browserausführung steht noch
aus. Für die zuletzt ergänzten beiden Feed-Fixtures sind Dateiauswahl,
TypeScript, Lint und Format geprüft; sie ändern die Auswahl der lokalen
Anwendungsprüfungen nicht.

Die verpflichtenden CI-Prüfungen einschließlich vollständiger Supabase-,
Browser-, Image- und PWA-Laufzeittests bleiben vor dem Merge erforderlich.
Ein vollständig durchgespielter Checkout im Stripe-Testmodus bleibt vor der
Live-Freigabe erforderlich. Die bisherigen Zahlungstests verwenden simulierte
Stripe-Antworten. Es wurde keine Live-Abrechnung, Produktivmigration oder
Veröffentlichung ausgelöst.
