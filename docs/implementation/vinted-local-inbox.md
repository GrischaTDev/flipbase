# Lokales Vinted-Postfach und Favoritennachrichten

Bei lokalen Konten liest und schreibt die Erweiterung in einem eigenen, angehefteten Vinted-Tab. Cloud-Konten
nutzen denselben Import und dieselbe Oberfläche.

## Lesen

- Der Zugriff auf Nachrichten braucht eine eigene Freigabe (`messagesRead`).
- Die Erweiterung prüft die neuesten Gespräche alle fünf Minuten. Ältere Seiten folgen im Minutenabstand.
- Ein Lauf liest eine Seite mit 20 Gesprächen, höchstens drei Verläufe und zusammen 200 Nachrichten. Nach
  20 Seiten bleibt es ein Teilstand. Teilabrufe löschen nichts.
- Der Abruf markiert nichts als gelesen. Das geschieht getrennt.
- Fehlende oder ungültige Zeiten werden nicht erfunden.
- Gespeicherte Verläufe erscheinen sofort, der Abgleich läuft danach. Schlägt er fehl, bleiben sie sichtbar.
- Nachrichten liegen nie im `localStorage`. Die Erweiterung erhält nie Zugangsdaten zu Supabase.

## Senden

- Texte haben höchstens 5.000 Zeichen, Bilder nach dem Komprimieren höchstens 256 KiB.
- Fällige Nachrichten, Preisvorschläge und Favoritennachrichten werden etwa alle 90 Sekunden geprüft.
- Vor dem einen Versandversuch wird sein Beginn gespeichert. Als gesendet gilt nur eine Antwort mit eindeutiger
  Nachrichtenkennung, bei Bildern mit bestätigtem Bild.
- Ein unklarer Versand wird nie automatisch wiederholt.

## Pausen

Anmeldung, SMS, Captcha, Sperre und Kontowechsel pausieren den Betrieb, bis der Nutzer handelt. Bei zu vielen
Abrufen wartet die Erweiterung die vorgegebene Zeit ab. Manuelle Nachrichten beachten dieselben Pausen.

## Favoritennachrichten

- Grundeinstellung ist aus. Der Nutzer aktiviert die Automatik je Konto bewusst. Ältere Favorisierungen bleiben
  ausgeschlossen.
- Die erste passende Regel nach Uhrzeit, Wochentag und Preis gilt, sonst ein Standardtext. Zeiten gelten in
  Europe/Berlin.
- Je Interessent und Artikel gibt es höchstens einen Versuch. Eine geänderte Regel oder das Abschalten verwirft
  noch nicht begonnene Nachrichten.
- Scheitert der Favoritenabruf, werden die übrigen Kontodaten trotzdem übernommen. Er gilt dann nicht als leere
  Liste.
