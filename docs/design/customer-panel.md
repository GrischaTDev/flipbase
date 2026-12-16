# Kundenverwaltung in Flipbase

[Interaktiven Entwurf öffnen](customer-panel-mockup.html)

Der Entwurf arbeitet mit Beispieldaten. Beim Neuladen werden alle Änderungen zurückgesetzt. Die Navigation außerhalb der Kundenverwaltung zeigt die Einordnung in die Administration.

## Was muss der Support sofort sehen?

Die Liste zeigt Name, E-Mail, Tarif und Status. Die Suche findet Kunden über Name, E-Mail, Rabattcode oder Werbepartner. Mit den Filtern lassen sich etwa alle offenen Zahlungen im Pro-Tarif aufrufen. Auf dem Desktop erscheinen die Details rechts. Auf einem Tablet oder Handy öffnen sie sich als eigene Seite. Der Zurück-Pfeil und die Zurück-Funktion des Browsers führen wieder zur bisherigen Auswahl mit Suche, Filtern, Sortierung, Seite und Scrollposition.

Die exportierte Offline-Vorschau verwendet die gemeinsame Flipbase-Tabelle `app-data-table` mit Suche und Seitennavigation. Die direkt aufrufbare HTML-Datei im Repository enthält für die Ansicht ohne Angular eine vereinfachte Darstellung. In der Anwendung soll ausschließlich die gemeinsame Tabelle den Kopfbereich, die Suche, den leeren Zustand und die Seitennavigation steuern.

| Bereich         | Was gehört hinein?                                               | Wichtigste Aufgabe                                                         |
| --------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Abonnenten      | Bestehende Verträge einschließlich des bezahlten Beta-Tarifs     | Tarif, offene Zahlungen, vorgemerkte Wechsel und tatsächliches Ende prüfen |
| Kostenlose Beta | Aktive Testzugänge ohne bezahlten Vertrag                        | Testende prüfen und bei Bedarf verlängern                                  |
| Bewerbungen     | Anfragen mit Bearbeitungsstand                                   | Prüfen, freigeben oder ablehnen                                            |
| Ohne Abo        | Registrierte Konten ohne aktiven Zugang und ehemalige Abonnenten | Frühere Vorgänge finden, ohne den kostenlosen Test erneut zu aktivieren    |

Nach dem ersten bezahlten Abschluss wechselt das Konto zu den Abonnenten. Bereits bearbeitete Bewerbungen bleiben als Vorgang nachvollziehbar. Eine vorgemerkte Kündigung beendet den Vertrag erst am Stichtag.

## Drei Aufgaben im Kundenprofil

- **Übersicht** zeigt die belegten Cloud-Konten und die verbleibenden KI-Credits, jeweils aufgeteilt nach Tarif, Zukauf und Geschenk.
- **Zahlungen** zeigt den Tarif, den monatlichen Gesamtbetrag und die getrennten Zahlungstermine jeder Nachbuchung. Geschenke kosten 0 €.
- **Verlauf** bündelt Vertragsereignisse, Vergaben und interne Notizen. Das kundenübergreifende Vergabeprotokoll beantwortet, wer wem wann welche Extras gegeben hat.

## Wie viele Neukunden hat ein Partner geworben?

Im Profil steht der Rabattcode beim ersten bezahlten Tarifabschluss. Ein Klick auf den Partner öffnet dessen Empfehlungen. Die Zahlungsansicht zeigt zusätzlich den einmaligen Rabatt. Ein allgemeiner Aktionscode kann ohne Werbepartner hinterlegt sein. „Keiner“ bedeutet, dass der Abschluss nachweislich ohne Code erfolgte. „Nicht erfasst“ kennzeichnet fehlende historische Daten.

**Empfehlungen** zeigt die Erstkäufe aller Partner, auch für inzwischen beendete Abos. Ein Partner kann mehrere Codes haben. Der Monatsfilter bezieht sich auf den Erstkauf. Die CSV fasst die Zahlen je Monat, Partner und Code zusammen. Kundennamen und E-Mail-Adressen bleiben intern.

- **Bestätigt** bedeutet, der Erstkauf ist bezahlt und noch offen für die Partnerabrechnung.
- **Abgerechnet** kennzeichnet Erstkäufe, die bereits in einer Abrechnung enthalten sind.
- **Erstattet** zählt im Beispiel bei vollständiger Erstattung nicht zu den vergüteten Neukunden. Eine spätere Korrektur einer abgeschlossenen Abrechnung sollte separat dokumentiert werden.

Für die Umsetzung empfiehlt sich eine feste Zuordnung je Kunde beim ersten bezahlten Tarifabschluss. Code, Partner, Zeitpunkt und damals vereinbarte Provision bleiben nachvollziehbar, auch wenn sich Partnernamen oder Konditionen ändern. Verlängerungen, Tarifwechsel, Zusatzkonten und spätere Neuabschlüsse lösen keine weitere Provision aus. Spätere Rabatte gehören zur jeweiligen Rechnung. Bei Bestandskunden ist zunächst zu prüfen, ob der ursprüngliche Code belegt ist.

Provisionshöhe, Wartefrist, Umgang mit Teilerstattungen und Auszahlung sind offen. Der Entwurf enthält ausschließlich Beispieldaten und löst keine Auszahlung aus.

## Leitplanken für die Umsetzung

**Vertraglich zugesicherte Leistungen sind schreibgeschützt.** Der einzige Eingriff in die Kontingente ist eine zusätzliche positive Vergabe. Die Serverfunktion darf weder Tarif noch bezahlte Mengen, Rechnungen, Guthaben oder Verlängerungstermine ändern. Auch ein zweiter Klick oder ein erneuter Versuch nach Verbindungsabbruch darf dieselbe Gutschrift nur einmal buchen.

1. **Empfänger und Menge prüfen.** Vor der Bestätigung sind Name, E-Mail, Extra, Laufzeit und der neue Gesamtstand sichtbar. Ein Grund kann intern hinterlegt werden.
2. **Vergaben separat speichern.** Nur ausdrücklich berechtigte Mitarbeiter dürfen Extras vergeben. Empfänger, Bearbeiter, Zeitpunkt, Menge, Laufzeit und interne Notiz bleiben nachvollziehbar. Es gibt keine Funktion zum Abziehen oder Löschen von Leistungen.
3. **Gratis-Cloud-Konten** setzen im Vorschlag ein aktives, bezahltes Abo und freie Kapazität voraus. Standard ist die Laufzeit des Hauptabos. Optional ist ein früheres Enddatum möglich. Das bestätigte Geschenk belegt einen eigenen Platz. Ein Tarifwechsel oder eine zurückgenommene Kündigung erhält ihn. Beim Ablauf darf ausschließlich die zugehörige kostenlose Einrichtung betroffen sein. Ein Geschenk darf nie automatisch kostenpflichtig werden.
4. **KI-Credits** sind im Vorschlag eine einmalige Gutschrift in frei wählbarer positiver Höhe für registrierte Konten. Sie bleiben beim Monatswechsel erhalten. Zuerst wird das verfallende Tarifguthaben verbraucht, dann geschenktes und zuletzt gekauftes Guthaben. Eine Gutschrift allein aktiviert keinen Zugang.

Für die erste produktive Version haben die Kundensuche, die verlässliche Aufteilung der Leistungen und das Vergabeprotokoll Vorrang. Als nächsten Schritt empfiehlt sich eine Kundensicht auf erhaltene Extras mit Enddatum und rechtzeitiger Erinnerung bei befristeten Gratis-Konten.
