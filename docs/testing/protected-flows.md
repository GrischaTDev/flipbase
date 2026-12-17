# Schutzliste

Stand: 11. Dezember 2026. Diese Abläufe dürfen durch kein Update beschädigt
werden. Jeder hat höchstens 1–3 Browserdurchläufe von Anfang bis Ende; die
Einzelheiten sichern Logik-, Komponenten- und Datenbanktests darunter ab. Ein
Ablauf kommt nur per PR-Entscheidung neu auf die Liste oder von ihr herunter.

| Ablauf                                  | Browserdurchlauf heute                                                                                                | Darunter abgesichert durch                                                         |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Anmeldung und Registrierung             | `login` „meldet sich mit einem echten Konto an“; `local-supabase` „sperrt freie Registrierung …“; `beta-registration` | Auth-Service-Tests, RLS-Tests in `supabase/tests`                                  |
| Abo, Credits und Bezahlung (Stripe)     | `subscription-checkout`: Buchung, Rückkehr, Verwaltung, Paketwechsel, Credits, Kündigung (Stripe simuliert)           | `account-subscription-*`- und Billing-Tests in `supabase/tests`, Push-Worker-Tests |
| Einkauf erfassen und speichern          | `purchase-editable-draft` „keeps a saved draft editable …“; `purchase-tax-costs` „keeps per-item tax visible …“       | Einkaufs-Services und Kostenberechnung (Vitest)                                    |
| Artikel und Bestand                     | `core-smoke` „speichert einen Artikel mit Bild …“; `article-stock-removal` „bucht erst nach Bestätigung …“            | Bestands- und Artikeltests (Vitest), `inventory_sales_transactions`                |
| Verkauf und Rechnung                    | `inventory-sale` „verkauft ein Einzelstück genau einmal …“; `company-documents` „Unternehmensdaten blockieren …“      | Verkaufs- und Rechnungslogik, Steuer-/§-25a-Berechnung (Vitest)                    |
| Buchhaltung und Export                  | `purchase-tax-costs` Steuerjournal                                                                                    | Steuer-, DATEV- und Bankabgleich-Services (Vitest)                                 |
| eBay-Bestellimport                      | `ebay-order-import` „imports an eBay order exactly once“                                                              | Import-Nebenläufigkeitstest, Edge-Function-Tests                                   |
| Vinted: Konto verbinden und abrufen     | `marketplace-accounts` „Aktualisiert ein lokal verbundenes Konto direkt …“                                            | Worker- und Erweiterungstests, native Worker-Browserfälle                          |
| Vinted: Inserieren und Relisten         | `vinted-listing-edge-cases` „Relisting übernimmt Karte und Alter …“; `vinted-listing-drafts` Veröffentlichung planen  | Listing-Job-Tests im Worker, `marketplace_listing_*`-Datenbanktests                |
| Vinted: Nachrichten, Angebote, Verkäufe | `vinted-inbox-experience` „prüft unklaren Versand vor der Wiederholung …“; `vinted-sales` Paketverkauf                | Worker-Nachrichtentests, Verhandlungslogik                                         |
| Kleinanzeigen-Übertragung               | `vinted-kleinanzeigen-transfer` „Unklarer Ausgang wird nur abgeglichen …“                                             | Erweiterungstests in `scripts/kleinanzeigen-*`                                     |
| PWA-Start und Update                    | `pwa-production` „startup works with production CSP …“ und ein Updatefall                                             | Service-Worker-Logik (Vitest)                                                      |
| Datentrennung zwischen Konten           | keiner                                                                                                                | RLS-Tests in `supabase/tests` (Pflicht bei jeder Tabellenänderung)                 |

Der bestehende Fall in `beta-registration` prüft nach Passwort und Discord-Schritt
den direkten Einstieg ins Dashboard. Die Tarifgrenzen und die Auswahl bei
einer Verkleinerung des Teams sichern `team_invitations.test.sql` und
`team_subscription_changes.test.sql`. Der bestehende Checkout prüft Auswahl,
Vormerkung und Abbruch auf Telefon und Desktop.
