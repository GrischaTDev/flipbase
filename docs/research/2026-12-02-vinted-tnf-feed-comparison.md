# Vinted-Feed „Fleecejacke TNF“ im Vergleich mit Vintz

Am 2. Dezember 2026 meldete Vintz eine Fleecejacke rund 20 Sekunden vor dem ersten Fund derselben Jacke in Flipbase. Auf der Vintz-Karte war die Größe zu diesem Zeitpunkt als unbestätigt gekennzeichnet. Flipbase erfasste sie später in Größe M. Für den geprüften XXL-Feed kam im Messfenster kein neuer bestätigter Treffer hinzu. Alle Uhrzeiten sind MEZ.

## Livevergleich am 2. Dezember

Beide Feeds suchten auf Vinted Deutschland nach Herren-Fleecejacken der Marke The North Face in Größe XXL bis einschließlich 30 € Artikelpreis. Im Vintz-Editor war die Vorschau bei dieser Kombination zunächst ausgeschaltet. Für den Vergleich wurde die Option „Pre-live vor Bestätigung der Filterdetails anzeigen“ aktiviert. Vintz wies darauf hin, dass Größe und Kategorie bei einer Vorschau noch offen sein können. Der separate Vintz-Feed „Fleecejacke TNF – Livevergleich“ wurde nach der Messung pausiert.

Zwischen **14:29:49 und 14:35:36 Uhr** erschienen bei den Bildschirmstichproben **27 verschiedene vorläufige Karten**. Der Abgleich erfolgte über die Vinted-Artikelnummer. Die Zeit der Vintz-Meldung stammt aus dem Livekanal des Vergleichsfeeds, die Flipbase-Zeit aus dem gespeicherten Erstfund der Kategoriequelle.

| Uhrzeit  | Beobachtung zum Artikel [11058657664 – Polaire the North Face](https://www.vinted.de/items/11058657664) |
| -------- | ------------------------------------------------------------------------------------------------------- |
| 14:34:41 | Vintz meldete die Vorschau für 21 €. Die Karte führte Größe und Kategorie als unbestätigt.              |
| 14:34:54 | Vintz entfernte die Artikelnummer aus dem Vergleichsfeed.                                               |
| 14:35:01 | Flipbase erfasste dieselbe Jacke für 21 € in der richtigen Kategorie und in Größe M.                    |

Der persönliche Flipbase-Feed ließ die Jacke wegen der Größe aus. Der letzte passende Treffer vor dem Messfenster war um 14:25:32 Uhr eingegangen. Bereits bestätigte XXL-Angebote waren auf beiden Seiten sichtbar, darunter [die NF92-Fleecejacke für 30 €](https://www.vinted.de/items/11057694842). Ihr früherer Flipbase-Erstfund um 13:14:19 Uhr diente der Kontrolle, dass die Feeds dieselben Artikel anzeigen können.

## Woher die Vorschau kommt

Der Browser erhielt die Vorschauen und spätere Änderungen als Nachrichten im WebSocket des Vintz-Feeds. Daran lässt sich die Auslieferung von Vintz an das Board nachvollziehen. Welche vorgelagerte Quelle der Vintz-Server verwendet, blieb offen. Die geprüfte öffentliche Sniper-Dokumentation beschreibt Vorschauen für Feeds mit einer Marke oder einem Suchwort ab drei Buchstaben. Eine Schnittstelle zum Bezug dieser Vorschauen durch Flipbase ist dort nicht dokumentiert. Vinteds Pro-Schnittstelle meldet die Veröffentlichung von Artikeln des angeschlossenen Händlerbestands, sobald sie auf dem Marktplatz sichtbar sind. [Vintz-Feeds](https://docs.vintz.ai/sniper/feeds) · [Vintz-Vorschau](https://docs.vintz.ai/sniper/pre-fire) · [Vinted Pro Integrations](https://pro-docs.svc.vinted.com/)

Flipbase verwendet für einen Feed mit konkreter Unterkategorie die gemeinsame Kategoriequelle und prüft Marke, Größe und Preis anschließend. Schon beim Vergleich am 22. November erschien eine Ralph-Lauren-Vorschau bei Vintz um 22:47:35 Uhr. Die erste beobachtete Kaufoption folgte um 22:47:53 Uhr und der erste Treffer in der öffentlichen Suche nach derselben Marke um 22:48:11 Uhr. Für eine frühe Vorschau in Flipbase fehlt bislang eine nutzbare Quelle. Für einen belastbaren Zeitvergleich im XXL-Feed fehlt außerdem ein während der Beobachtung neu eingestellter Artikel, dessen Größe sich anschließend als XXL bestätigt. [Quellenauswahl in Flipbase](../../supabase/schemas/403_sniper_personal_feeds.sql) · [Messung vom 22. November](2026-11-22-vinted-release-timing-live-check.md) · [Beobachtete Vorschau- und Detailmeldungen](2026-11-22-vintz-sniper-implementation-plan.md)

## Trefferlücke um Mitternacht

Der letzte gespeicherte TNF-Treffer am 1. Dezember kam um **23:21 Uhr**, der nächste am 2. Dezember um **08:19 Uhr**. Nach einem kurzen automatischen Neustart um 22:59 Uhr erfasste dieselbe Kategoriequelle um 23:48 Uhr eine Carhartt-Jacke. Zwischen 23:00 und 01:00 Uhr verzeichnete das Dienstprotokoll für die Fleecequelle keinen weiteren Abruffehler. Die fünf gegen Mitternacht auf Vinted gesehenen Angebote ließen sich nachträglich keinem bestimmten Datensatz zuordnen.

Beim Abgleich am Vormittag waren die ersten neun Artikel der gleich gefilterten öffentlichen Vinted-Suche in Flipbase vorhanden. Zwei weitere Angebote vom Vorabend fehlten in den gespeicherten Artikelnummern. Beide lagen bereits um 17:30 Uhr mehr als fünf Millionen Nummern unter dem für die Fleecequelle belegten Höchststand. Hätte Vinted sie danach an diese Quelle geliefert, hätte Flipbase sie aufgrund dieser Grenze verworfen. Ob die Quelle sie tatsächlich lieferte und wann sie erstmals alle Filter erfüllten, ist offen.

Die Altersprüfung anhand der Artikelnummer greift im Abrufdienst und beim Speichern in der Datenbank. Der Katalogleser übergibt keinen verlässlichen Veröffentlichungszeitpunkt. Der ältere Fotozeitstempel bezeichnet den Bild-Upload. Auf den geprüften öffentlichen Artikelseiten war das Alter der Anzeige gerundet. Der gespeicherte Erstfund beschreibt, wann Flipbase das Angebot gesehen hat. [Abrufdienst](../../services/sniper/src/runtime/scheduler.ts) · [Datenbankprüfung](../../supabase/schemas/108_sniper_search_filters.sql) · [Katalogleser](../../services/sniper/src/vinted/catalog-page.ts) · [Bedeutung der Zeitangaben](../implementation/vinted-publication-time.md)

Am Vormittag folgten weitere kurze Abrufunterbrechungen. Zwischen 08:35 und 11:16 Uhr startete der Dienst zweimal automatisch neu. Über alle Quellen betrug der längste gemessene Abstand zwischen erfolgreichen Abrufzyklen 39 Sekunden. Der einzelne Fehler der Fleecequelle um 11:04 Uhr war vor dem nächsten passenden TNF-Treffer um 11:05 Uhr behoben. Zwischen den TNF-Treffern um 08:37 und 11:05 Uhr hatte dieselbe Quelle weitere Artikel erfasst.
