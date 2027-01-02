# Vinted-Kasse ohne Browserstart vorbereiten

Stand 2. Januar 2027, Flipbase `590955da9`. Untersucht wurde nur der Weg bis zur Bestellübersicht. Es gab keinen Kauf, keine Zahlungsfreigabe und keine Änderung am laufenden Dienst.

**Ein eigener Direktabruf für den Bestellentwurf ist einen Test wert.** Bereits die erste erfolgreiche Vinted-Antwort enthielt alle sechs angezeigten Beträge. Für diesen Schritt müsste Flipbase einen kontogebundenen Vorgang vorbereiten dürfen. Der heutige Direktabruf für Artikel kann das nicht. Ob Vinted die Vorbereitung vom Flipbase-Server ohne Browser akzeptiert, ist noch offen.

## Wo die Zeit vergeht

Gemessen im Netzwerkprotokoll der produktiven Flipbase-Oberfläche mit demselben freigegebenen Käuferkonto. Die Zeiten beginnen bei der ersten Sitzungsanfrage nach „Zur Kasse“ und enden mit der Antwort auf `buyer-checkout`. Das Laden der Artikeldetails davor ist separat.

| Messung                | Bis zur Kassenanfrage | Kassenanfrage |  Gesamt |
| ---------------------- | --------------------: | ------------: | ------: |
| Vorheriger Live-Test 1 |               10,05 s |       15,87 s | 25,92 s |
| Vorheriger Live-Test 2 |               11,94 s |       14,92 s | 26,86 s |
| Aktueller Live-Test    |                6,62 s |       11,78 s | 18,40 s |

Der [Kassendienst](../../src/app/features/marketplaces/vinted/accounts/services/vinted-checkout.service.ts) verbindet zunächst das Konto. Der [Sitzungsdienst](../../services/marketplace-worker/src/marketplace-browser-session-broker.ts) belegt das Profil und öffnet für jede Kasse einen Browser. Wartezeit auf einen freien Platz, Start und Statusabfragen sind in der ersten Spalte enthalten. Ein Direktzugriff braucht weiterhin eine freie Kontositzung. Auch beim separaten Artikelabruf vergingen in der aktuellen Messung 21,81 s bis zur Anfrage und 1,50 s für die Antwort. Die genaue Ursache dieser ersten Wartezeit ist von außen nicht erkennbar.

In der zweiten Phase lädt der Worker [das Inserat erneut](../../services/marketplace-worker/src/vinted-buyer-item.ts), wartet auf die Bedienbarkeit, prüft Konto, Verkäufer und Preis und öffnet dann [die Bestellübersicht](../../services/marketplace-worker/src/vinted-checkout.ts). Es folgt ein Abgleich mit dem geladenen Entwurf. Die Messung erlaubt keine genaue Aufteilung dieser Schritte.

## Gegenprobe auf Vinted

Für die Gegenprobe im bereits angemeldeten Brave-Container kam ein anderer Artikel zum Einsatz. Beim erneuten Öffnen zeigte Vinted denselben unbezahlten Entwurf. Die Zeiten stammen aus dem Netzwerkprotokoll dieser zweiten Öffnung und gelten nur für einzelne Anfragen im Browser. Die erste Öffnung konnte wegen einer Unterbrechung der Messung nicht zeitlich ausgewertet werden.

| Vinted-Anfrage                          | Beobachtung                                                                                                      |             Dauer |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------: |
| `POST /messaging/main/inquiries`        | Artikel und Verkäufer ergeben Gesprächs-, Anfrage- und Transaktionskennung.                                      |            104 ms |
| `POST /api/v2/purchases/checkout/build` | Zuerst HTTP 403. Die folgende Anfrage der Vinted-Seite lieferte HTTP 200 und den Entwurf zur selben Transaktion. | 115 ms und 1,30 s |
| `PUT /api/v2/purchases/{id}/checkout`   | Vinted übertrug die Auswahl und lieferte die aktualisierte Übersicht.                                            |            1,78 s |

Die Transaktionskennung stimmte mit dem Eintrag für den Entwurfsaufbau und der Bestellung in der Kassenadresse überein. Das Konto erhielt schon vor jeder Zahlung einen Gesprächsbezug. Ob Vinted ein neues Gespräch anlegte oder ein bestehendes verwendete, bleibt offen.

Beide erfolgreichen Kassenantworten lieferten unter `checkout.components` die Preisübersicht, Versandoptionen, Abholdetails, Adresse und Zahlungsart. Artikel, Gebühr, Versand, Zwischensumme, angerechnetes Guthaben und Restbetrag aus `order_summary_v2` und `pay_button_v2.total` stimmten in beiden Antworten und in der angezeigten Kasse centgenau überein. Die Abholstelle war noch auszuwählen. Eine korrekte Summe allein bestätigt keine vollständige Versandwahl. Die Ursache des 403 ist unbekannt. Es wurden keine Anfragen nachgesendet oder Zugangsdaten exportiert.

## Empfohlener Versuch in Flipbase

1. Erst bei „Zur Kasse“ das Konto exklusiv belegen, Identität, Artikel, Verkäufer, Verfügbarkeit, Preis und Schreibfreigabe prüfen. Keine Entwürfe im Feed vorladen. Zuerst Wartezeit auf das Profil, Browserstart und Vinted-Anfragen getrennt messen.
2. Eine eng begrenzte Vorbereitung im Worker testen. Nur die vorgesehene Transaktion zulassen. Einen bekannten Vorgang wiederverwenden. Bei unklarem Ausgang keine zweite Anfrage zur Erzeugung auslösen. Pausen und geforderte Browserprüfungen beachten.
3. Die erste geprüfte Antwort als Vorschau mit gesperrter Zahlung anzeigen. Versand, Abholstelle, Zahlungsart und Endsumme am selben Entwurf bestätigen. Bei fehlenden Feldern oder notwendiger Browserprüfung nur mit eindeutig zugeordnetem Entwurf im bisherigen Browserablauf fortfahren. Sonst anhalten.
4. Die bisherige ausdrückliche Zahlungsbestätigung getrennt halten. Für den Geschwindigkeitsversuch keinen Zahlungsaufruf vorsehen. Erst nach echten Servermessungen über den Einsatz entscheiden.

## Prüfnachweis

Mit Node 24.24.0 bestanden im Verzeichnis `services/marketplace-worker` alle 47 Fälle von `node --experimental-strip-types --test test/vinted-direct-request.test.ts test/vinted-sync-direct-or-browser.test.ts test/browser/vinted-checkout.browser.test.ts`. Die Browsertests verwenden lokale Testseiten.

Vier zusätzliche lokale Proben mit Testprofil und simuliertem Transport bestanden. Der [Direktabruf](../../services/marketplace-worker/src/vinted-direct-request.ts) ließ Konto, Artikel und Transaktionslesen zu und wies alle drei beobachteten Kassenwege vor dem Netzwerkzugriff ab. Eine anonyme Beispielantwort ließ sich in den [Kassenstatus](../../supabase/functions/_shared/vinted-buyer.mts) überführen. Die Probe erkannte Cent-Abweichungen und Fremdwährung und ließ auch bei vollständiger Deckung durch Guthaben keine Zahlung zu. Die Feldzuordnung der Probe bezieht sich nur auf den beobachteten Einzelfall.
