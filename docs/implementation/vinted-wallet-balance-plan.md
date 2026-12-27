# Vinted-Geldbeutel: Guthaben anzeigen und auszahlen

Stand: 04.12.2026 · Zweig `juna/vinted-wallet-balance`

## Ziel

Wer mehrere Vinted-Konten pflegt, soll in Flipbase je Konto sehen, wie viel
**verfügbares Guthaben** und wie viel **ausstehender Betrag** im Vinted-Geldbeutel
liegt, ohne die Vinted-App auf jedem Handy zu öffnen. Zusätzlich soll ein
**Auszahlen**-Knopf die Auszahlung auf das hinterlegte Bankkonto anstoßen.

## Messbefund (live, 04.12.2026, eigenes Konto im Chrome, nur lesend)

### Guthaben lesen

- Die Seite `https://www.vinted.de/wallet/balance` wird serverseitig gerendert;
  im Browser fragt sie zusätzlich `GET /api/v2/wallet/invoices/current` ab.
- Die Abfrage funktioniert mit der normalen Anmeldung auf `www.vinted.de`
  (gleiche Herkunft wie alle bisherigen Worker-Abrufe) und auf `core.vinted.de`.
- Antwortfelder (Werte gekürzt):

  | Feld                                      | Bedeutung                            | Beispiel              |
  | ----------------------------------------- | ------------------------------------ | --------------------- |
  | `balance.amount` / `.currency_code`       | verfügbares Guthaben                 | `"0.0"`, `EUR`        |
  | `pending_balance.amount`                  | ausstehender Betrag                  | `"115.0"`             |
  | `previous_balance`                        | Vormonatsstand der Abrechnung        | `"0.0"`               |
  | `has_bank_account`                        | Bankkonto hinterlegt                 | `true`                |
  | `has_payments_account`                    | Zahlungskonto eingerichtet           | `true`                |
  | `sca_required`                            | starke Kundenauthentifizierung nötig | `false`               |
  | `decision`, `code`, `taxpayer_restricted` | Freigabe-/Sperrstatus                | `allow`, `0`, `false` |
  | `history`, `invoice_lines`                | Buchungen des laufenden Monats       | Liste                 |

- Beträge kommen als Dezimaltext, nicht als Zahl → exakt in Cent umrechnen.

### Auszahlen (aus dem Seitencode, nichts abgeschickt)

- Seite `https://www.vinted.de/wallet/payouts/new` zeigt Bankkonto (maskiert),
  verfügbares Guthaben, ein Betragsfeld und „Auf das Bankkonto auszahlen“.
- Lesend erreichbar über `https://api.vinted.de` (mit Anmeldecookies):
  - `GET /payments/public/api/payouts/new` → `payout.amount` (auszahlbarer Betrag)
  - `GET /payments/public/api/bank_accounts` → `bank_accounts[]` mit `id`,
    `is_default`, maskierter Kontonummer, `hide_name`
- Anlegen der Auszahlung hängt an einem **Vinted-A/B-Versuch**
  (`svc_payments_payout_create`, Variante `a`):
  - neu: `POST https://api.vinted.de/payments/public/api/payouts`
    `{payout:{bank_account_id, amount:"<text>", currency}}`
  - alt: `POST /api/v2/users/{userId}/payouts`
    `{payout:{seller_id, bank_account_id, amount:"<text>", currency}}`
  - Welche Variante ein Konto bekommt, entscheidet Vinted zur Laufzeit; von
    außen ist das nicht sicher ablesbar.
- Antwort kann eine Zusatzaktion verlangen:
  - `action.type = "sca_challenge"` (mit `correlation_id`): Bestätigung in der
    Vinted-App, danach `POST …/payouts/{id}/continue`.
  - `action.type = "sca_blocked"` mit `blocked_until`.
  - `KYC_ERROR`: Identitätsprüfung fehlt.
- Vorher prüft die Seite den Kontoinhaber (`bank_accounts/{id}/verify_owner`,
  „Verification of Payee“) und kann einen Vertrauensdialog
  (`bank_accounts/{id}/trust`) zeigen.
- Auszahlung dauert laut Vinted bis zu 5 Werktage.

## Lösungsvorschlag

### Teil 1 – Guthaben anzeigen (Cloud- und lokale Konten)

**Lesen im Abgleich.** Der bestehende Kontoabgleich ruft als **letzten** Abruf
(nach den Bewertungen, vor `parse` in `vinted-account-import.ts`)
`GET /api/v2/wallet/invoices/current` auf. Ein einzelner Abruf pro Abgleich
(Takt 3–60 min je Konto), kein eigener Browserstart.

- **Kein neuer Bereich in `areas`.** Die sechs Bereiche sind an vielen Stellen
  fest verdrahtet (Frontend `marketplace-sync-results.ts`, Worker
  `isolated-browser-actions.ts`, SQL-Check in
  `300_marketplace_import_reliability.sql`), und mehrere SQL-Stellen werten alle
  Bereiche gemeinsam aus. Ein 401/403 beim Guthaben würde dann den Zeitplan
  pausieren (`310_marketplace_sync_scheduling.sql`). Stattdessen eigenes Feld
  `wallet` im Abgleichsstand: `{status:'complete', availableCents,
pendingCents, currency, hasBankAccount, observedAt}` oder `{status:'failed'}`.
- Eigenes try/catch, das den Fehler **nicht** in `reads.blocked` bzw.
  `sourceFailure` durchreicht; ein Guthabenfehler bricht nie den Abgleich ab.
- Bei `conversations_read` (gezielter Gesprächsabruf) wird nicht gelesen.
- Nur diese Felder verlassen den Browser: verfügbarer Betrag, ausstehender
  Betrag, Währung, `has_bank_account`, Zeitpunkt. Nie `history`,
  `invoice_lines`, Referenz oder Bankdaten.
- Dezimaltext → ganze Cent per Regex ohne Gleitkomma (0 erlaubt);
  unbekanntes Format = `failed`.

**Speichern.** Eigene Tabelle `public.marketplace_wallet_balances`:

- `id bigint generated always as identity`, `unique(workspace_id,
connection_id)`, `available_cents`, `pending_cents` (bigint ≥ 0),
  `currency` (`^[A-Z]{3}$`), `has_bank_account`, `observed_at`, `updated_at`,
  `comment on table`; Fremdschlüssel auf `marketplace_connections` mit
  `on delete cascade`.
- RLS aktiv; eine `select`-Policy für `authenticated` über
  `marketplace_can_manage(workspace_id)` (= gleiche Regel wie alle
  Marktplatzdaten: Inhaber und Admins). Keine Schreib-Policies.
- Schreiben über eigenen RPC `marketplace_save_vinted_wallet_balance`, nur für
  `service_role`, aufgerufen vom Worker nach dem Import (fehlertolerant wie die
  Kategorie-Auswahlwerte im Import-Writer) – nicht in der großen Importfunktion.
  Ein älterer Stand überschreibt nie einen neueren.

**Lokale Konten (Teil 1b, getrennt).** Erweiterung liest denselben Endpunkt
zuletzt, Vertragsdatei und Edge Function nehmen ein optionales `wallet`-Objekt
an und rufen denselben RPC. Nötig: Pfadfreigabe in `vinted-local-content.js`
(401 dort gesondert behandeln), `vinted-local-core.js`, Manifestversion,
Laufzeittests; Auslieferung erst Server, dann Erweiterung. Im Hauptordner
liegen ungesicherte Änderungen einer anderen Aufgabe an genau diesen Dateien –
deshalb erst nach deren Abschluss.

**Anzeige.**

- Lesedienst/Store in `features/marketplaces/vinted/accounts/services/`, **eine** Abfrage für
  den Workspace, neu laden bei geändertem `lastSyncedAt`.
- Kontokarten in `vinted-account-summaries` und die Einzelkonto-Profilkarte in
  `vinted-overview`: „Guthaben“ und „Ausstehend“ per `CurrencyPipe`
  (`cents / 100`, `LOCALE_ID 'de'`), tabellarische Ziffern.
- Summenzeile (computed im Store) über dem Kontoraster, nur bei mehreren Konten.
- Kein Wert vorhanden → Felder entfallen; kein Erklärtext.

### Teil 2 – Auszahlen

Zwei Stufen, weil echtes Geld bewegt wird und Vinted den Ablauf per A/B-Versuch,
Inhaberprüfung und App-Bestätigung absichert.

**Stufe 2a (sofort, geringes Risiko): Knopf öffnet Vinteds eigene
Auszahlungsseite.**

- Sichtbar nur bei verfügbarem Guthaben > 0 und hinterlegtem Bankkonto.
- Cloud-Konto: `cloud_session_open` kennt heute kein Ziel; der Browser startet
  fest auf `https://www.vinted.de/` und die Live-Schnittstelle hat keine
  Navigation. Nötig ist ein fest benanntes Ziel (`target: 'wallet_payout'`, keine
  freie URL) in Enqueue/Hash, ein Sprung nach dem Öffnen im Browserdialog und
  der Transport im Frontend. Der Nutzer bestätigt Betrag, Inhaberprüfung und
  ggf. App-Freigabe selbst. Belegt einen Browserplatz.
- Lokales Konto: öffnet `https://www.vinted.de/wallet/payouts/new` in neuem
  Tab. Knopf nur, wenn die Erweiterung genau an diese Verbindung gebunden ist
  (`localAccount().boundConnectionId`, Status `linked`). Restrisiko: seit dem
  letzten Abgleich in Vinted umgemeldet – Vinteds Seite zeigt dann das andere
  Konto mit dessen Namen.
- Nach Rückkehr: sofortiger Neu-Abgleich des Guthabens.

**Stufe 2b (später, nach Live-Test): Auszahlung direkt aus Flipbase für
Cloud-Konten.**

- Neue Cloud-Aktion `wallet_payout` (Schreibaktion) in
  `marketplace_account_actions`, Payload `{amountCents, expectedAvailableCents}`.
- Der Worker führt **die echte Vinted-Seite** aus (Seite laden, Betrag
  eintragen, Knopf drücken) statt selbst eine der zwei POST-Varianten zu raten.
  So entscheidet Vinteds Seite den A/B-Weg und zeigt Inhaber-/Vertrauensdialoge.
- Vor dem Schreiben: frischer Lesestand, Betrag ≤ verfügbar, erwarteter Stand
  stimmt noch, Standardbankkonto vorhanden.
- Niemals automatisch wiederholen, sobald der Schreibschritt begonnen hat;
  unklare Wirkung → `outcome_unknown` und Abgleich über die Auszahlungshistorie.
- `sca_challenge` → Status „In der Vinted-App bestätigen“, Worker wartet
  begrenzt und ruft danach „continue“ über die Seite auf.
- Oberfläche: Bestätigungsdialog mit Konto, Betrag, maskierter IBAN.
- Eigener Ressourcenschlüssel `wallet:<id>`, nicht selbst abgesichert, keine
  automatische Nachprüfung; `begin_write` unmittelbar vor dem Klick; bei
  Inhaberprüfung abbrechen statt durchklicken.
- Voraussetzung: ein gemessener Endpunkt für den Auszahlungsverlauf, sonst ist
  `outcome_unknown` nicht sicher aufzulösen.
- Ein echter Test erfordert eine reale Auszahlung und wird **vom Nutzer**
  ausgelöst, nicht vom Assistenten.

## Unabhängige Gegenprüfung (04.12.2026)

Ein getrennter Prüfagent hat den Plan lesend gegen `origin/master` geprüft:
tragfähig, mit den oben eingearbeiteten Korrekturen (kein neuer `areas`-Bereich,
Lesefehler abkapseln, eigener RPC statt Importfunktion, Tabelle nach
AGENTS.md, exakte Centrechnung, Einzelkonto-Ansicht). Empfehlung: Teil 1 und
2a zuerst, 2b erst nach gemessenem Auszahlungsverlauf.

## Prüfplan

- Worker: Parser-Tests für `invoices/current` (gültig, fehlende Felder,
  Dezimaltext, fremde Währung, Fehlerantworten 401/403/429), Bereich `wallet`
  scheitert ohne Abgleichsabbruch.
- SQL: Tabellen-/RLS-Tests (fremder Workspace sieht nichts, Frontend kann nicht
  schreiben, älterer Stand überschreibt keinen neueren), lokaler Import mit und
  ohne `wallet`.
- Frontend: Komponententest der Kontokarte (Beträge, Summe, ohne Wert, Knopf nur
  bei Guthaben > 0).
- Vorabcheck laut `AGENTS.md` (Format, Lint, Preflight, Bau).
- Live: Anzeige an einem Cloud- und einem lokalen Konto nach Auslieferung.

## Offene Entscheidungen

1. ~~Auszahlen zunächst als Weiterleitung auf Vinteds Seite (2a) oder sofort
   direkt aus Flipbase (2b)?~~ Stufe 2a für Cloud-Konten umgesetzt (04.12.2026):
   festes Ziel `wallet_payout` im verbundenen Dialog, keine Schemaänderung,
   „Fertig“ startet einen Neu-Abgleich. Offen: lokale Konten und Stufe 2b.
2. ~~Wer darf Beträge sehen?~~ Beantwortet durch den Code: gleiche Regel wie
   alle Marktplatzdaten (Inhaber und Admins).
