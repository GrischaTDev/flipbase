# Vinted-Geldbeutel: Guthaben und Auszahlung

## Umgesetzt

- Der Kontoabgleich der Cloud-Konten liest zuletzt `GET /api/v2/wallet/invoices/current`. Ein Fehler dabei bricht
  den Abgleich nicht ab.
- Übernommen werden nur verfügbarer und ausstehender Betrag, Währung, hinterlegtes Bankkonto (ja/nein) und
  Zeitpunkt. Buchungen und Bankdaten werden nie gespeichert.
- Vinted liefert Beträge als Dezimaltext. Sie werden exakt in Cent umgerechnet, unbekannte Formate
  gelten als Fehler.
- Tabelle: `marketplace_wallet_balances`. Nur der Dienst schreibt, ein älterer Stand ersetzt keinen neueren.
- „Auszahlen“ öffnet bei Cloud-Konten Vinteds eigene Auszahlungsseite im Cloud-Fenster. Der Nutzer bestätigt
  dort selbst. Danach startet ein neuer Abgleich.

## Offen

- **Lokale Konten:** Die Erweiterung liest das Guthaben noch nicht und bietet keinen Auszahlungsknopf.
- **Auszahlung direkt aus Flipbase:** nicht umgesetzt. Vorher muss ein Abruf für den Auszahlungsverlauf gemessen
  sein, sonst lässt sich ein unklarer Ausgang nicht auflösen.

## Regeln für eine direkte Auszahlung

- Vinted entscheidet je Konto zwischen zwei Schreibwegen. Von außen ist das nicht erkennbar. Deshalb nur Vinteds
  Seite bedienen und keinen der beiden Wege nachbauen.
- Vinted kann eine Bestätigung in der App (`sca_challenge`), eine Sperre (`sca_blocked`) oder eine
  Identitätsprüfung verlangen. Bei der Prüfung des Kontoinhabers abbrechen, nicht durchklicken.
- Vor dem Klick frischen Stand lesen und Beginn speichern. Danach nie automatisch wiederholen.
- Den ersten echten Test löst der Nutzer aus, da echtes Geld bewegt wird.
