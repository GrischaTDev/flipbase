# Datenschutz bei einer Wiederherstellung

**Bis zur Prüfung bleiben App, PostgREST, Realtime, Worker, Versand und öffentliche Zugänge gesperrt.** Der [Borg-Test](../../deploy/test-backup-restore.py) prüft den Datenbank- und Dateistand. Die [Betriebsanleitung](../../deploy/BACKUP-OPERATIONS.md#prüfung-und-wiederherstellung) sieht eine manuelle Umschaltung vor. Der folgende Schritt ergänzt diese Prüfung. Er öffnet keinen Zugang.

## Vor dem Abgleich

1. Im isolierten Ziel die geprüfte Sicherung wiederherstellen und die freigegebenen Migrationen bis zum aktuellen Stand anwenden. Ursprünglichen Einführungszeitpunkt in `privacy_schedule` und Zugriffsrechte abgleichen. Nur das Wiederherstellungsteam erhält Zugriff.
2. Den Änderungszeitraum bis zum nachgewiesenen Schreibstopp einschließlich aller Nebenprozesse lückenlos belegen. Frühestens mit dem Beginn des Datenbankabzugs abgleichen, im Zweifel mit dem vorigen bestätigten Stand beginnen. `completed_at` aus dem Borg-Manifest liegt **nach** dem Abzug. Spätere Änderungen aus einer unabhängigen, zugriffsgeschützten Quelle beiziehen, etwa dem neueren intakten System und dokumentierten Freigaben. Der zurückgespielte Stand allein kann diese Änderungen nicht belegen. Die Sicherungsskripte führen kein vollständiges separates Löschjournal.
3. Aktive Sperren und belegte Aufhebungen für Konten, Tickets, Archivnachweise, Meldungen und Beiträge zuerst nachtragen. Identität und Zuordnung am Ziel prüfen. Sperren während des Abgleichs nicht aufheben, um die Prüfung zu bestehen. Fehlende Pflichtunterlagen aus gesicherter Originalquelle rekonstruieren. Deren Herkunft, Inhalt, gegebenenfalls Bild und Frist einzeln prüfen. Für vorhandene Nachrichten die Datenschutzaktionen `evidence`, `archive` und erst anschließend `classify` mit der aktuellen Ticketversion verwenden. Alte Prüfmarken bei abweichenden Inhalten verwerfen. Nachträgliche Nachrichten, die im Abzug fehlen, gesondert klären.
4. Andere Änderungen wie Kontosperren, Berichtigungen, einzelne Löschungen, ausgeblendete Beiträge und Zugriffsrechte gesondert nachziehen. Bestätigte Community-Löschungen auf Antrag übernimmt das Skript einschließlich Support. Fachlich geschützte Reste dürfen nur dem vorgesehenen Personenkreis zugänglich bleiben. Bei unbelegten Lücken, Konflikten oder unklaren Zuordnungen bleibt das Ziel gesperrt.

## Kontrollliste

Die verantwortliche Person bestätigt die Vollständigkeit außerhalb des zurückgespielten Systems. Die geprüfte Liste mit ihrem Integritätsnachweis getrennt vom Abzug verwahren. Für den Lauf eine private Arbeitskopie `privacy-restore.json` mit genau einem kompakten JSON-Objekt in einer Zeile verwenden. Keine Nachrichtentexte, Adressen oder Zugangsdaten aufnehmen.

| Feld                        | Inhalt                                                                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `backup_sha256`             | SHA-256 des nachweislich verwendeten Sicherungsmanifests, 64 kleine Hexadezimalzeichen                                                     |
| `covered_from`, `frozen_at` | Bestätigter Beginn des Abgleichs und Schreibstopp, ISO 8601 mit UTC-Offset                                                                 |
| `reviewer`, `reconciled`    | UUID der verantwortlichen Person mit Betreiberrolle und erst nach vollständiger Prüfung `true`                                             |
| `erasure_count`, `erasures` | Unabhängig ermittelte Zahl und Liste aller im Zeitraum vollzogenen Community-Löschungen mit `request_id`, `subject_id` (UUID), `erased_at` |
| `holds`                     | Alle zum Prüftermin aktiven Sperren mit `kind`, `entity` (Text), `reason`, `until_at`                                                      |
| `archives`                  | Nachzutragende oder für die Löschung erforderliche Archivnachweise mit `ticket_id`, `message_id`, `kind`, `document_year`                  |
| `reviews`                   | Erneut bestätigte Prüfungen mit `ticket_id` und `version` als Text, einschließlich jedes Tickets der Löschliste                            |

Leere Listen nur nach bestätigtem Nullbestand als `[]` angeben. Ohne unabhängige Bestätigung lässt sich auch bei einer formal gültigen Liste keine Vollständigkeit feststellen. Die Versionsnummer eines Tickets prüft den letzten Nachrichtenstand und ersetzt keinen Inhaltsvergleich.

## Ausführung und Freigabe

Im privaten Arbeitsverzeichnis des psql-Clients mit der Liste den folgenden Aufruf ausführen. Die Verbindung muss zur **isolierten Zielkopie** führen. Die drei Vergleichswerte aus dem geprüften Sicherungs- und Betriebsprotokoll übernehmen. Protokolle müssen vor fremdem Zugriff geschützt sein.

```sh
psql -X --dbname="${RESTORE_DB:?}" --set=ON_ERROR_STOP=1 \
  --set=backup_sha256="${BACKUP_SHA256:?}" \
  --set=covered_from="${COVERED_FROM:?}" \
  --set=frozen_at="${FROZEN_AT:?}" \
  --file="${FLIPBASE_ROOT:?}/deploy/privacy-restore.sql"
```

[Der Abgleich](../../deploy/privacy-restore.sql) läuft in einer Transaktion. Er prüft die Liste, spielt belegte Löschungen über `privacy_erase_community` nach und erzwingt mit der gemeinsamen Sperre einen vollständigen aktuellen Löschlauf. Eine fehlende Liste, ein Widerspruch, eine ungeprüfte Akte, ein Fehler oder ein übersprungener Lauf verhindern den Abschluss. Die vorgelagerte Rekonstruktion hat eigene Transaktionen. Nach einem Fehler die Ursache klären und den Abgleich auf einem nachweislich konsistenten Ziel wiederholen.

Erst nach Exitcode 0 die betroffenen Konten, Anträge, geschützten Reste und Nachweise stichprobenartig prüfen. Offene Vorgänge mit dem aktuellen Bearbeitungsstand abgleichen. Bei einem Schreibzugriff auf das Altsystem nach dem bestätigten Stopp den Zeitraum erneut vollständig abgleichen. Archivkennung, Zeitraum, Prüfsummen, Anzahl, Ergebnis, verantwortliche Person und manuelle Freigabe protokollieren. Erst danach die öffentliche Umschaltung freigeben. Temporäre Arbeitskopien anschließend geschützt entfernen.

## Lokale Simulation

`supabase test db supabase/tests/privacy-restore.test.sql --local` nutzt ausschließlich künstliche Datensätze und rollt alle Änderungen zurück. Ein Sicherungspunkt bildet den Zustand vor einer späteren Löschung nach. Der Test prüft die fachlichen Lösch- und Archivfunktionen, Sperren und das erneute Ausführen am selben Tag. Die Dateieingabe, das Zurückspielen aus Borg und die manuelle Umschaltung sind eigene Betriebsschritte.
