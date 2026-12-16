# IPRoyal-Cloud-IP automatisch nachbuchen

Stand 12.12.2026. Die Wiederverwendung ist lokal vorbereitet. Die produktive
Konfiguration und echte Bestellungen werden durch die Tests nicht verändert.

## Verhalten

Beim Einrichten oder Cloudwechsel prüft Flipbase die vorhandene Berechtigung und
gleicht zunächst bereits gekaufte IPs ab. Eine laufende, frei gewordene IP des
eigenen Kontos hat Vorrang vor ungebundenem, geprüftem deutschem ISP-Bestand. Fehlt sie und ist die Nachbuchung
aktiviert, liest der Worker das aktuelle Produkt, den deutschen Anbieterbestand
und das Preisangebot. Er kauft genau eine IP im Tarif `30 Days`. Vor dem Kauf
muss das Gesamtpreisangebot einschließlich Steuern höchstens 8 USD betragen.
Die private Einstellung `IPROYAL_MAX_PRICE_USD` kann die Grenze weiter senken.
Bei Überschreitung zeigt die Oberfläche einen Preishinweis; es wird keine
Kaufabsicht angelegt und keine Bestellung gesendet.

Die Zahlung verwendet ausschließlich die über `IPROYAL_PAYMENT_METHOD_ID`
ausgewählte hinterlegte IPRoyal-Zahlungsart. Der Worker prüft diese vor der
Kaufabsicht über `GET /cards` und übergibt deren ID als `card_id` an die
Bestell-API. Das echte Konto liefert hier bereits eine PayPal-Zahlungsart
über Paddle. Die Schnittstelle nennt auch diese gespeicherte Zahlungsart
„card“; eine neue PayPal-Verbindung wird in Flipbase nicht angelegt.
Es werden keine vollständigen Kartendaten verarbeitet und es gibt keinen
Rückfall auf eine Guthabenzahlung oder eine andere Zahlungsart.

## Kontowechsel und Restlaufzeit

Die Buchung eines Flipbase-Tarifs kauft keine IP. Erst eine Cloud-Einrichtung
kann einen Kauf auslösen. Die Plätze des zahlenden Flipbase-Kontos teilen sich
ihren Bestand über dessen Arbeitsbereiche. Eine IP bedient höchstens ein
Cloud-Konto gleichzeitig. Eine gezielt für die laufende Anfrage gekaufte IP
hat Vorrang, danach die eigene freie IP mit der längsten Restlaufzeit.

Beim Entfernen, Abbruch oder Wechsel auf lokal stoppt der Worker alle Sitzungen.
Der Browserhost prüft den Prozessstopp und löscht das gesamte Chromium-Profil
einschließlich Cookies, Cache und lokaler Speicher. Der Worker löscht anschließend
sein lokales Profilverzeichnis und die Zuordnung. Erst dann darf die Datenbank
die IP für dasselbe Flipbase-Konto freigeben. Bei Fehlern bleibt die Einrichtung
in `cleanup_pending`. Der Worker wiederholt die Bereinigung. Eine neue Einrichtung
erhält ein neues Profil. Die IP selbst enthält keine Browserdaten. Ein Wechsel
löscht keine bei Dritten gespeicherten Informationen.

Eine gesperrte IP wird nie neu zugeteilt. Noch laufende Mieten einschließlich
gesperrter und deaktivierter IPs zählen gegen das Kaufbudget des Abos. Erst bei
neuem Bedarf nach Ablauf kann der Worker wieder eine IP kaufen. Aus einer
Kontosperre folgt kein automatischer zusätzlicher Kauf.

Bei der Umstellung übernimmt Flipbase bestehende Zuordnungen aus den
Einrichtungen, ersatzweise aus bestätigten Bestellungen. Fehlen beide Belege,
ist der bisherige Nutzer nicht rekonstruierbar. Manuell importierten Altbestand
ohne Beleg vor Freigabe prüfen. Frühere Archive bleiben unangetastet.
Broker und Worker zusammen aktualisieren. Ein alter Broker kann die Löschung
nicht bestätigen und blockiert die Freigabe.

## Automatische Verlängerung

Entscheidung des Nutzers vom 11.10.2026: Eine genutzte IP verlängert sich
automatisch. Der erste echte Kauf zeigte, dass der Anbieter die Verlängerung
auch dann einschaltet, wenn Flipbase sie beim Kauf ausdrücklich ablehnt; die
frühere Angabe „Verlängerung aus“ war falsch. Flipbase bestellt deshalb bewusst
mit eingeschalteter Verlängerung.

Mit `IPROYAL_RENEWAL_MANAGED=1` gleicht der Worker alle zehn Minuten ab:

- Eine IP ohne aktive Kontozuordnung (Konto entfernt, zurück auf lokal oder
  Einrichtung abgebrochen) bekommt beim Anbieter die Verlängerung ausgeschaltet.
  Sie läuft zum Ende der bezahlten 30 Tage aus; eine sofortige Kündigung bietet
  die Schnittstelle nicht.
- Wird dieselbe IP vorher wieder einem Konto zugeordnet, schaltet der Worker die
  Verlängerung nur bei Bedarf für die bezahlte Abozeit wieder ein. Eine
  frisch bezahlte IP, die noch auf ihre
  Einrichtung wartet, gilt als genutzt.
- Maßgeblich ist der beim Anbieter gelesene Stand. Bestellungen, die nicht im
  Flipbase-Bestand stehen, keine deutsche ISP-Einzelbestellung sind oder deren
  Antwort unklar ist, werden nie verändert, sondern als Fehler gezählt.

Der Abgleich verwendet `POST /orders/toggle-auto-extend` mit der hinterlegten
Zahlungsart. Er ist nur mit nachgebildeten Antworten geprüft; der erste echte
Aufruf steht aus. Der Abgleich berücksichtigt bei Abos die bezahlte Laufzeit
und ein hinterlegtes Kündigungsdatum. Die Abschaltung kann sich bis zum nächsten
erfolgreichen Abgleich verzögern.

Ob die hinterlegte PayPal-Freigabe für eine neue Bestellung ohne zusätzliche
Interaktion ausreicht, bestätigt erst der echte Kauftest. Ein Anbieterstatus
`unpaid` bleibt ausstehend und löst keinen zweiten Zahlungsversuch aus.
Die dokumentierte API akzeptiert keinen verbindlichen Höchstpreis im
Bestellaufruf; die Grenze bezieht sich auf das unmittelbar vorher gelesene
Preisangebot, nicht auf eine vom Anbieter garantierte Preisbindung.

Vor dem Kauf speichert die Datenbank eine einmalige Kaufabsicht. Eine globale
Sperre verhindert parallele Käufe. Wiederholte Klicks, verlorene Antworten und
Worker-Neustarts dürfen keinen weiteren Zahlungsaufruf für denselben Versuch
auslösen. Bekannte Bestellungen werden erneut gelesen. Erst der vorhandene
Bestandsabgleich einschließlich Prüfung des deutschen Ausgangs registriert die
IP; erst danach darf die Kontoeinrichtung fortfahren.

Die Oberfläche prüft eine ausstehende Bestellung bis zu achtmal mit derselben
Anfragekennung und zwei Sekunden Abstand. Dauert es länger, erscheint eine
Wartemeldung. Ein erneuter Klick setzt dieselbe Anfrage fort. Eine bestätigte,
registrierte IP einer verlassenen Einrichtung wird nach zwei Minuten bei der
nächsten berechtigten Bestandsprüfung für denselben Kunden freigegeben. Unbekannte
Zahlungsantworten werden niemals durch Zeitablauf freigegeben.

## Aktivierung nach Veröffentlichung

1. Die Migration `20261009132051_marketplace_cloud_ip_purchase.sql` gemeinsam
   mit Anwendung und Worker veröffentlichen. Einen Worker mit dem neuen Code
   verwenden; der Web-App-Rollout allein aktualisiert den separat betriebenen
   Pilotworker nicht.
2. Die bestehende private Worker-Umgebung muss `IPROYAL_API_TOKEN`, den privaten
   Datenbankzugang und eine persistente beschreibbare Netzwerkdatei mit Modus
   0600 enthalten. Das Anbieter-Konto muss ausschließlich für Flipbase vorgesehen
   sein und eine geeignete hinterlegte Zahlungsart besitzen. Ihre private ID
   als `IPROYAL_PAYMENT_METHOD_ID` setzen; keine ID in das Repository übernehmen.
3. `IPROYAL_MAX_PRICE_USD=8` und `IPROYAL_AUTO_PURCHASE_ENABLED=1` setzen und den Worker mit
   seiner bestehenden Chromium-Konfiguration neu erstellen. Der Beispielwert
   bleibt `0`; dann verwendet Flipbase ausschließlich vorhandene IPs.
4. Mit einem freigeschalteten Pilotkonto eine Cloud-Einrichtung starten. Bei
   freier IP entsteht keine Bestellung. Ist der Bestand belegt, erfolgt ein
   echter kostenpflichtiger Kauf einer weiteren IP für 30 Tage.

Zum Abschalten den Schalter auf `0` zurücksetzen und den Worker neu erstellen.
Gespeicherte Kaufabsichten und bereits zugeordnete IPs bleiben erhalten.

## Unklare Bestellungen prüfen

`marketplace_cloud_ip_purchases` ist nur für den Server zugänglich. Die Zustände
sind `submitting` (Zahlungsversuch noch ungeklärt), `ordered` (Bestellkennung
gespeichert), `failed` (eindeutige Ablehnung) und `completed` (Reservierung oder
verifizierter Bestandsabgleich bestätigt). `price_cents` dokumentiert das
Preisangebot, nicht eine unabhängig bestätigte endgültige Kontobelastung.

Bei `submitting` zuerst Bestellungen und Belastung im IPRoyal-Konto prüfen.
Keinen Datensatz löschen oder die Sperre blind zurücksetzen. Wurde bezahlt,
muss die eindeutig zu diesem Versuch gehörende Bestellkennung kontrolliert
übernommen werden. Nur wenn sicher keine Bestellung und keine Belastung
entstanden sind, darf der Versuch administrativ als fehlgeschlagen abgeschlossen
werden. Dafür gibt es bewusst keinen automatischen Wiederholungs- oder
Entsperrknopf. Ein eindeutig abgewiesener Versuch wird ebenfalls nicht automatisch
erneut bezahlt; eine neue ausdrückliche Einrichtung kann einen neuen Versuch
auslösen.

## Laufzeit

Jede gekaufte IP beginnt ihren
eigenen 30-Tage-Zeitraum beim Anbieter. Ein gemeinsamer Abrechnungsstichtag mit
Flipbase ist noch nicht umgesetzt.

## Ausgeführte Prüfungen

Getrennte lokale Datenbank mit vollständiger Migrationswiederholung, 121
Datenbankprüfungen sowie ein echter Konkurrenztest mit zwei Datenbanksitzungen.
Worker-Tests prüfen unter anderem Preisänderungen, Anbieterbestand,
30-Tage-Tarif, Neustarts, verlorene Antworten und doppelte Anfragen. Die
Oberflächentests prüfen Wartestatus, gleiche Anfragekennung und Paketgrenzen.
Typprüfung, Formatierung, Lint, Angular-Produktionsbau sowie Worker-Containerbau
und Modulimport bestehen.

Ein lesender Test mit dem echten Anbieter-Konto bestätigte am 09.10.2026 den
30-Tage-Tarif für Deutschland und ein Preisangebot von 4 USD. Es wurde keine IP
gekauft. Der erste echte Kauf bleibt eine Prüfung nach Veröffentlichung und
Aktivierung.

Die ergänzten Zahlungs- und Preisprüfungen testen die gespeicherte PayPal-ID,
fehlende oder ungeeignete Zahlungsarten, keinen Guthaben-Rückfall, exakt 8 USD,
8,01 USD sowie eine niedrigere Grenze. Die bestehenden Wiederholungs- und
Neustartprüfungen bleiben erhalten. Der Zahlungsartenaufruf im echten Konto war
ausschließlich lesend; es wurde keine Zahlung ausgelöst.
