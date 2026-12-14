# Flipbase Cloud-Beta mit Stripe

Für die kontoweiten Pakete und Tarifwechsel gilt [Kontoweite Pakete, Credits und
Paketwechsel](account-subscription-plans.md). Die frühere Cloud-Pilot-Abrechnung je
Arbeitsplatz ist seit dem 13. Dezember 2026 entfernt; ihre Planung steht im
Git-Verlauf.

## Kontoweiten Beta-Tarif freischalten

Dieser Abschnitt dokumentiert die erste kontoweite Beta-Freischaltung. Die
aktuellen Paketpreise, 250 / 500 / 1.500 / 3.000 Monatscredits und der Wechsel
innerhalb der bestehenden Periode stehen in der
[aktuellen Paketbeschreibung](account-subscription-plans.md).

Der aktive EUR-Monatspreis unter `STRIPE_ACCOUNT_BETA_PRICE_ID` beträgt 9,99 € je Cloud-Konto einschließlich Steuern. Stripe rechnet diesen festen Stückpreis für die gesamte gebuchte Menge ab. Ist ein Abo mit dem früheren Zusatzpreis von 10,00 € abgeschlossen worden, bleibt `STRIPE_ACCOUNT_EXTRA_PRICE_ID` für dessen Rechnungsabgleich hinterlegt. Angemeldete Nutzer mit aktivem Beta-Zugang können den kontoweiten Tarif buchen, sobald die Live-Kasse eingerichtet ist. Das ursprüngliche Arbeitsplatz-Pilotabo hat eigene Zugangsregeln.

Für Credit-Käufe werden die Stripe-Einmalpreise über `STRIPE_CREDIT_500_PRICE_ID`,
`STRIPE_CREDIT_1200_PRICE_ID` und `STRIPE_CREDIT_3000_PRICE_ID` je Umgebung
eingetragen. Die EUR-Endpreise betragen 9,90 €, 19,90 € und 39,90 €. Nur
konfigurierte Pakete sind buchbar. Das vorhandene Stripe-Ziel benötigt zusätzlich
die Ereignisse `checkout.session.async_payment_succeeded` und `charge.refunded`.
Mit einem Testschlüssel lassen sich auch als Betreiber Credit-Käufe prüfen.

Für den jeweiligen Modus müssen API-Schlüssel, signierter Webhook, automatischer Abgleich und Kundenportal eingerichtet sein. Das im Server hinterlegte Portal erlaubt die Kündigung zum Periodenende. Tarif- und Mengenwechsel über das Portal sind während dieser Beta deaktiviert. Stripe Tax muss für die angebotenen Leistungen eingerichtet sein. Die Kasse prüft Preise und Portal. Die Zahlung schaltet das kontoweite Platzkontingent und 100 KI-Credits frei. Erst wenn der Nutzer ein Vinted-Cloud-Konto hinzufügt oder ein bestehendes auf Cloud umstellt, weist Flipbase eine freie geprüfte IP zu. Fehlt eine passende IP, bestellt der Worker genau eine. Weitere freie Plätze im Abo lösen keine Bestellung aus. Die kaufbare Menge berücksichtigt die bestehende Grenze von zehn nutzbaren Vinted-Verbindungen je eigenem aktivem Arbeitsbereich.

Den ersten Kauf im Stripe-Testmodus mit drei Plätzen (29,97 €) über **Tarife → Beta auswählen → Zur Kasse** durchspielen. Unter **Einstellungen → Abonnement** müssen drei kontoweite Plätze und die bestätigte Laufzeit erscheinen. Eine Monatsrechnung stellt einmalig 100 KI-Credits für ihre Zahlungsperiode bereit. Wiederholte Ereignisse verändern den Verbrauch nicht. Erst nach diesem Abgleich den Live-Preis, das Live-Portal und das Webhook-Geheimnis aus dem Live-Modus hinterlegen.
