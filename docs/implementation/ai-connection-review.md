# Phase 2 – KI-Verbindung und Berechtigungen

Analyse und Vorschlag vom 15. Dezember 2026 auf Grundlage von `e4e947abe`. Die folgenden Änderungen sind noch nicht umgesetzt.

## Warum die Adresse allein nicht genügt

Die [Serveradresse](https://api.flipbase.de/functions/v1/ai-connection) gehört in die Einstellungen für einen entfernten MCP-Server der KI-App. Ein Chattext oder ein Besuch im Browser allein startet keine Freigabe. Die KI-App muss die Anmeldung beginnen, der Nutzer bestätigt in Flipbase und die App schließt den Vorgang ab.

| Schritt             | Befund                                                                                                                                                                                                      | Konsequenz                                                                                                                                                            |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Server finden       | Ohne Anmeldung liefern GET und MCP-Initialisierung HTTP 401 mit Verweis auf die Anmeldedaten. Beide geprüften Ressourcen- und OAuth-Metadatenpfade antworten mit HTTP 200.                                  | Das ist die erwartete Aufforderung zur Anmeldung. Die Adresse beibehalten.                                                                                            |
| KI-App registrieren | Die öffentlichen Metadaten bieten dynamische Registrierung (DCR), Code-Austausch mit PKCE und Erneuerung an. Eine Client-ID per Metadatendokument (CIMD) wird nicht angekündigt.                            | OAuth und automatische Registrierung konkret benennen. Keinen persönlichen Schlüssel verlangen.                                                                       |
| Browserzugriff      | Anfragen mit Browserherkunft von claude.ai wurden in der Metadaten- und Vorabprüfung abgelehnt. Die Vergleichsprüfungen für ChatGPT und Flipbase gelangen.                                                  | Bedingten Kompatibilitätsfehler prüfen. Claude verbindet entfernte Server über seine Infrastruktur. Der Test beweist die Ursache des gemeldeten Abbruchs daher nicht. |
| Zustimmung          | Die Oberfläche gibt den aktuellen Workspace weiter, zeigt dessen Namen im Zustimmungsformular aber nicht an. Zuerst wird die Flipbase-Freigabe gespeichert, erst danach die OAuth-Zustimmung abgeschlossen. | Workspace ausdrücklich anzeigen. Abbruch und Wiederverbindung prüfen, damit eine gescheiterte Neuanmeldung den bisherigen Zugang nicht vorzeitig ersetzt.             |
| Verbindungsstatus   | Schon eine erfolgreiche Initialisierung kann die erste Verbindung markieren. Die Anzeige prüft dazu, ob noch eine passende Sitzung existiert. „Aktualisieren“ liest die gespeicherten Angaben.              | Eine weiterhin funktionierende KI-App oder ein aktueller Werkzeugkatalog ist damit nicht bestätigt.                                                                   |
| Fehlerbehandlung    | Unterschiedliche Fehler beim Abruf des Zugriffskontexts erscheinen als ungültiges Token. Auch bei der Token-Erneuerung werden mehrere Ursachen zusammengefasst.                                             | Intern Anmeldung, Widerruf, Rolle und vorübergehende Dienstfehler unterscheiden. Nur die nötige Handlung anzeigen.                                                    |

Der über diese Sitzung verfügbare Connector verlangte bei `get_context` eine erneute Anmeldung. Die konkrete Abbruchstelle beim ursprünglichen Einrichtungsversuch ist offen. Der Client bot 28 statt 29 Werkzeuge an. Es fehlte `read_vinted_sync_status`. Die ausgelieferten Dateien für Katalog und Handler stimmen mit dem geprüften Quellstand überein. Nach erfolgreicher Anmeldung die tatsächliche Antwort von `tools/list` mit der Clientanzeige abgleichen. Eine zwischengespeicherte Liste ist eine mögliche Erklärung.

## Heutiger Umfang

Eine Verbindung gilt für einen Workspace, eine Rolle, einen Modus und ausgewählte Vinted-Konten. Die KI kann diese Freigabe nicht selbst erweitern. Neue Konten werden nicht automatisch freigeschaltet. Eine sichtbare Aktion ist keine Erlaubnis zur Ausführung. Die Datenbank prüft die aktuelle Freigabe und weitere fachliche Bedingungen.

| Rolle im Workspace | Im lokalen Katalog sichtbar             | Tatsächliche Grenzen                                                                                                        |
| ------------------ | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Inhaber und Admin  | 10 lesende und 19 schreibende Werkzeuge | Schreiben erfordert Bearbeitungsfreigabe. Vinted benötigt zusätzlich die passende Kontofreigabe für kontobezogene Aktionen. |
| Mitglied           | 5 lesende und 11 schreibende Werkzeuge  | Kein Vinted. Bankzuordnung, Bankbuchung und Prüfarchiv sind trotz sichtbarer Werkzeuge für normale Mitglieder gesperrt.     |
| Buchhaltung        | 5 lesende Werkzeuge                     | Nur Lesen. Die bisherige Dokumentation zu schreibenden Finanzaktionen ist an dieser Stelle zu korrigieren.                  |

### Alle 29 Werkzeuge

| Bereich                 | Lesen                                                                                                                                              | Bearbeiten und Wirkung                                                                                                                                                                                   |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Zugriff und Belege      | `get_context`, `read_records`, `read_file`, `read_action_result`                                                                                   | Kontext und Ergebnisse prüfen, Daten durchsuchen, zugängliche Belege und Bilder abrufen. Keine Rechtevergabe.                                                                                            |
| Einkauf                 | Einkauf und Positionen über `read_records`                                                                                                         | `create_purchase`, `update_purchase_draft`, `finalize_purchase`, `receive_purchase_lines`. Entwurf, Abschluss und Wareneingang sind getrennte Schritte.                                                  |
| Inventar                | Bestand und Katalog über `read_records`                                                                                                            | `update_inventory_item` ändert z. B. Titel, Beschreibung, SKU, Zustand, Kategorie, Marke und erwarteten Wert. Keine direkte Mengenänderung.                                                              |
| Verkauf                 | Entwürfe, Verkäufe, Positionen und Shopbestellungen über `read_records`                                                                            | `save_sale_draft` speichert einen Entwurf. `record_sale` bucht verbindlich und verändert den Bestand.                                                                                                    |
| Buchhaltung             | `export_audit_snapshot` liefert einen JSON-Stand. Rechnungen, Ausgaben, Kategorien und Bankbewegungen über `read_records`.                         | `create_expense`, `create_invoice`, `assign_bank_transaction`, `book_bank_transaction`. Rechnung aus einem Verkauf oder Shopauftrag. Kein Versand, keine Überweisung, kein fertiges DATEV-Archiv.        |
| Vinted-Konto            | `read_vinted_entries`, `read_vinted_sync_status` für gespeicherte Profile, Inserate, Gespräche, Nachrichten, Verkäufe, Aktivitäten und Abrufstatus | `set_vinted_price` beauftragt eine Preisänderung bei verbundenem Cloud-Konto mit Cloud-Berechtigung und erwartetem alten Preis. Kein Chatversand und kein manueller Synchronisationsstart.               |
| Vinted-Entwürfe         | `list_vinted_drafts`, `read_vinted_draft`                                                                                                          | `create_vinted_draft`, `save_vinted_draft`, `create_vinted_relist`. Auch noch keinem Konto zugeordnete Entwürfe sind für berechtigte Rollen relevant. Die Vorbereitung eines Relists löscht noch nichts. |
| Vinted-Fotos            | Berechtigte Bilder über `read_file`                                                                                                                | `prepare_vinted_image_upload`, `commit_vinted_image`, `import_vinted_original_photos`. Neue Fotos benötigen einen Client mit Dateiübertragung.                                                           |
| Vinted-Veröffentlichung | `read_vinted_job` für den Bearbeitungsstand                                                                                                        | `enqueue_vinted_listing` kann einen Entwurf bei Vinted speichern oder sofort bzw. geplant veröffentlichen. Ein Relist kann das alte Inserat entfernen. Erst das Ergebnis bestätigt den Erfolg.           |

`read_records` umfasst außerdem Bezugsquellen, Lieferanten sowie Einkaufs- und Ausgabenbelege. Derzeit lassen sich diese 16 Datenbereiche nicht einzeln freigeben. Auch „Nur lesen“ kann daher Bankbewegungen, Dokumente und bei entsprechender Vinted-Freigabe private Nachrichten einschließen. Eigene Werkzeuge für eBay, Kleinanzeigen, Verwaltung von Nutzern, Abos und Zugangsdaten fehlen.

## Vorgeschlagene Umsetzung

### 2A – Einrichtung und Wiederverbindung

1. Einen Test-Workspace mit künstlichen Daten nutzen. Mit Claude und ChatGPT jeweils als angemeldeter und abgemeldeter Nutzer verbinden. Zuerst OAuth mit automatischer Registrierung prüfen. Keine echten Produktivkonten neu verbinden.
2. Registrierung, Anmeldung, Zustimmung, Rückkehr, Code-Austausch, Initialisierung, Werkzeugliste, `get_context` und Erneuerung getrennt prüfen. Pro Schritt nur Ergebnis, Dauer und eine kurzlebige Vorgangskennung erfassen. Keine Tokens, Codes, URLs mit Parametern, Nutzdaten oder Chattexte speichern.
3. Nur nachgewiesene Inkompatibilitäten beheben. Erforderliche Browserherkünfte einzeln prüfen. Eine funktionierende Freigabe erst bei erfolgreicher Ablösung ersetzen. Widerruf bleibt sofort wirksam.
4. Unter Einstellungen eine kurze Einrichtung für Claude, ChatGPT und andere MCP-Clients anbieten. Serveradresse kopieren, passende Auswahl im Client zeigen, Workspace sichtbar bestätigen und in Flipbase den letzten erfolgreichen Zugriff anzeigen. Zustände für ausstehende Bestätigung, verbunden, erneute Anmeldung und getrennt im festen Kopfbereich vorsehen.

**Abnahme** Beide Clients erreichen mit einem neuen Testzugang `get_context` und nach Tokenablauf erneut eine erlaubte Leseaktion. Abbruch, falscher Workspace, Widerruf, Zeitüberschreitung und ein vorübergehender Serverfehler führen zu unterscheidbaren Ergebnissen. Ein erneuter Versuch darf keine doppelten Freigaben erzeugen.

### 2B – Freigaben nach Aufgaben

Die folgenden Rechte sind Vorschläge. Sie ergänzen die Rollenobergrenze und gelten je Verbindung. Für Vinted gilt die Auswahl zusätzlich pro Konto.

| Bereich           | Unabhängig freigeben                                                                                                                                                  |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Einkauf und Lager | Lesen, Entwürfe, Abschluss, Wareneingang, Artikelstammdaten                                                                                                           |
| Verkauf           | Lesen, Entwürfe, verbindlich buchen                                                                                                                                   |
| Buchhaltung       | Ausgaben, Rechnungen, Belegzugriff, Prüfexport, Bankdaten lesen, zuordnen und buchen                                                                                  |
| Vinted            | Inserate lesen, private Nachrichten lesen, Verkaufsdaten lesen, Status lesen, lokale Entwürfe, Fotos, Entwürfe bei Vinted, Veröffentlichen, Relisten, Preisänderungen |

- Einstieg über „Nur lesen“, „Entwürfe vorbereiten“ und „Individuell“. Vor Bestätigung eine konkrete Zusammenfassung der lesbaren Daten und erlaubten Aktionen anzeigen. Sensible Bereiche bei neuen Verbindungen einzeln auswählen.
- Vorschlag für den Inhaber: Einkauf, Verkauf und Vinted-Entwürfe vorbereiten, Nachrichten und Bankdaten zunächst auslassen. Buchungen, Veröffentlichung, Relists und Preisänderungen nur nach gesonderter Freigabe des konkreten Vorgangs mit Konto, Inhalt und Betrag in Flipbase.
- Bestehende Verbindungen nicht erweitern. Bestehende Rechte sichtbar machen und eine gezielte Umstellung ermöglichen. Der Server prüft jede Ausführung, auch Lesewege, Dateilinks, Ergebnisabfragen, noch nicht zugeordnete Entwürfe und bereits geplante Aufträge. Entzogene Rechte stoppen noch nicht begonnene Aktionen.
- `get_context` zeigt effektive Rechte und Einschränkungen. Fachlich ausgeschlossene Werkzeuge je Rolle ausblenden. Bei geänderten Freigaben darf ein veralteter Clientkatalog nie eine Aktion ermöglichen.

**Abnahme** Pro Rolle erlaubte und abgelehnte Lese- und Schreibvorgänge prüfen. Zweites Konto, Workspace-Wechsel, Rechteentzug zwischen Planung und Ausführung, veraltete Entwürfe und wiederholte Aufträge einschließen. Keine tatsächliche Veröffentlichung oder Buchung im Produktivsystem.

### 2C – Optionale Erweiterungen

Nach erfolgreichem Verbindungstest und Rechtemodell priorisieren. Sinnvoll wären ein Belegupload für Einkäufe und Ausgaben, eine Suche nach Vinted-Kategorien und Pflichtfeldern vor dem Entwurf sowie eine gezielte Aktualisierung gespeicherter Kontodaten. Nachrichtenentwürfe getrennt vom tatsächlichen Versand behandeln. Diese Funktionen gehören nicht zum derzeitigen Katalog.

## Nachweis und Quellen

- Öffentliche Anmeldepfade und Browserherkünfte lesend geprüft. Produktionsdateien und aggregierte Verbindungszustände ohne Inhaltsdaten abgeglichen. Der persönliche Modus blieb mangels gültiger Clientanmeldung offen.
- Lokale Simulation von Initialisierung und Werkzeugliste für vier Rollen. 17 Tests der Edge Function unter Deno bestanden. Node allein unterstützt den JSR-Import der Bildprüfung nicht.
- [Werkzeuge](../../supabase/functions/ai-connection/tools.ts), [Protokoll](../../supabase/functions/ai-connection/handler.ts), [Token-Austausch](../../supabase/functions/ai-connection/token-handler.ts), [Freigaben](../../supabase/schemas/580_ai_connections.sql), [Einrichtung](../../src/app/features/settings/pages/ai-connections/ai-connections.component.html) und [Zustimmung](../../src/app/features/auth/ai-connection/ai-connection-consent.component.html).
- Die Clientauswahl folgt den Anleitungen für [Claude](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) und [ChatGPT](https://developers.openai.com/plugins/build/auth). Grundlage für die Erkennung ist die [MCP-Autorisierung](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization).
