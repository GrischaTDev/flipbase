# Vinted-Verkäufe, Stornierung und Wiederaufnahme

Schema: `supabase/schemas/468_marketplace_vinted_sales.sql`, Verkaufsentwürfe:
`supabase/schemas/536_vinted_sale_drafts.sql`.

## Verkaufsvorgang

- Ein Vorgang gehört zu einer Vinted-Transaktion und einem Konto. `saleState` ist `sold`, `shipped`,
  `completed`, `cancelled` oder `relisted`.
- `saleStateAt` ist der belegte Zeitpunkt des Zustands, `occurredAt` der erste belegte Kaufzeitpunkt. Eine
  Abrufzeit wird nie als Kaufdatum ausgegeben.
- Als Beleg zählt ein Systemereignis von Vinted. Ein angenommenes Angebot, ein geschlossenes Inserat oder ein
  Nachrichtentext reichen nicht.
- Sind Käufer- und Verkäuferkonto beide verbunden, zählt der Verkauf nur beim Verkäufer.
- Stornierung und Wiederaufnahme werden nicht durch ältere Verkaufs- oder Versandangaben überschrieben.
- Jede Transaktion erzeugt höchstens einen Verkaufsentwurf, auch nach Löschen oder Buchen.

## Pakete

Artikel eines Pakets werden nur über `itemIds` zugeordnet, nie über ähnliche Titel. Der Paketpreis kommt aus der
Transaktion und wird nicht auf einzelne Artikel verteilt. Fehlende Angaben bleiben sichtbar unvollständig.

## Kleiderschrank

- Verkaufte und stornierte, noch nicht wieder eingestellte Artikel blendet die Sicht
  `marketplace_visible_account_entries` aus. Die gespeicherten Daten bleiben erhalten.
- Nach „Artikel wieder einstellen“ im Vinted-Chat erscheinen die Artikel wieder, sobald Vinted sie liefert. Der
  stornierte Vorgang bleibt im Verlauf.
- Bei mehreren Transaktionen entscheidet der neueste belegte Vorgang. Ein Verkauf ohne Zeitangabe hält den
  Artikel vorsorglich verborgen.
- Bei unbekanntem Inseratstatus bleibt das von Vinted genannte Alter sichtbar, ohne „online“ zu behaupten.
