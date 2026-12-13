# Community & Support für Flipbase

**Umsetzung · 13. Dezember 2026 · Veröffentlicht mit [v0.528.0](https://github.com/GrischaTDev/flipbase/releases/tag/v0.528.0)**

[Interaktiven Entwurf öffnen](../design/community-support-mockup.html)

Ein Eintrag **Community & Support** links direkt über den Stammdaten. Wer ein bezahltes Abo hat, landet im Live-Chat. Wer Hilfe bei einer fehlgeschlagenen Zahlung braucht, erreicht seine Tickets auch ohne aktiven Arbeitsbereich. In der Administration gibt es einen eigenen Eingang für das Team.

## Was du im Entwurf ausprobieren kannst

| Einstieg                                                            | Ablauf                                                                                                                                                                                                                       |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Live-Chat](../design/community-support-mockup.html)                | Auf „Jonas R.“ rechtsklicken oder tippen. „Erwähnen“ setzt den Namen im Raum ein. „Privaten Chat starten“ öffnet ein Einzelgespräch.                                                                                         |
| [Erwähnung](../design/community-support-mockup.html#mention)        | Nach dem @ die ersten Buchstaben eingeben. Mit den Pfeiltasten auswählen und mit Enter übernehmen.                                                                                                                           |
| [Direktnachrichten](../design/community-support-mockup.html#direct) | Rechts zwischen Gesprächen wechseln. Auf dem Handy „Chats“ antippen. [Eine Anfrage](../design/community-support-mockup.html#request) lässt sich annehmen, ablehnen oder blockieren.                                          |
| [Bugs & Ideen](../design/community-support-mockup.html#ideas)       | Nach „Etiketten“ suchen, abstimmen oder einen ähnlichen Titel eingeben. Als Admin kann man Status und Teamantwort ändern.                                                                                                    |
| [Privates Ticket](../design/community-support-mockup.html#new)      | Titel und Beschreibung eingeben, optional ein Testbild anhängen. Im selben Fenster oben „Admin“ wählen, über die Glocke öffnen und antworten. Zurück zu „Mitglied“ wechseln und die Antwort unter „Privater Support“ öffnen. |
| [Moderation](../design/community-support-mockup.html#moderation)    | Meldung M-72 ansehen, auf „Verlauf von Tom K.“ wechseln und sieben Tage stummschalten. Oben „Tom K.“ wählen und die Wirkung prüfen.                                                                                          |
| [Ohne Abo](../design/community-support-mockup.html#without)         | Die gleiche Person hat weiter ihre Tickets. Der Chat zeigt keine Nachrichten.                                                                                                                                                |

Der **Ansichtswechsel oben** dient ausschließlich der Vorschau. Die Beispiele mit Mara, Tom und Lina sind erfunden. Änderungen und ausgewählte Bilder bleiben bis zum Neuladen in diesem Fenster. Öffne die Einstiege jeweils in einem neuen Tab für frische Beispieldaten. Gesprächswechsel, Meldungen, Glocke und Antworten sind simuliert. Bestehende Menüpunkte außerhalb dieses Bereichs dienen der Orientierung.

## Zugangsregeln zum Start

1. **Wer darf chatten?** Voraussetzung ist ein gültiger, bezahlter Zeitraum des eigenen Kontos oder die Rolle als Plattformbetreiber. Eine Kündigung beendet den Zugriff erst zum wirksamen Termin. Testzugänge, bloße Teammitgliedschaft und frühere Pilotbuchungen ohne Kontozuordnung schalten ihn nicht automatisch frei. Sollen bezahlte Teamplätze ebenfalls zählen, braucht es eine eindeutige Zuordnung pro Person.
2. **Wer sieht das Forum?** Alle angemeldeten Konten haben Zugriff, auch ohne aktives Abo. „Öffentlich“ meint innerhalb von Flipbase. Es gibt keine öffentliche Webseite, Suchmaschinenfreigabe oder Übernahme von Supporttexten.
3. **Wie weit reicht eine Chatsperre?** Eine Stummschaltung stoppt auch das Schreiben von Direktnachrichten und neue Anfragen. So kann Belästigung nicht ins Einzelgespräch ausweichen. Lesen und Melden bleiben bei einer Stummschaltung möglich. Ein vollständiger Chatausschluss sperrt beide Chatansichten. Abo, übrige App, Forum und privater Support bleiben in beiden Fällen unberührt.

## Wer sieht was?

| Bereich                              | Sichtbarkeit und Befugnisse                                                                                                                                                                  |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Allgemein und @Erwähnungen           | Konten mit Chatberechtigung und zuständige Moderation. Eine Erwähnung bleibt im Raum sichtbar.                                                                                               |
| Direktnachrichten                    | Nur die beiden Beteiligten. Auch Plattform-Admins haben keinen Posteingang für fremde Privatgespräche. Eine Meldung gibt gezielt die ausgewählte Nachricht samt Meldetext frei.              |
| Bugs & Ideen                         | Alle angemeldeten Konten sehen Beiträge, Anzahl der Stimmen und Teamantwort. Namen der Abstimmenden bleiben privat.                                                                          |
| Supportticket einschließlich Bildern | Ausschließlich das erstellende Konto und das befugte Supportteam, auch bei gemeinsamem Arbeitsbereich. Die Fallnummer allein gibt keinen Zugriff.                                            |
| Meldungen, Belege und Entscheidungen | Nur befugte Moderation. Meldende erhalten eine Eingangsbestätigung und den Bearbeitungsstand. Die betroffene Person erhält Grund, Dauer und Kontaktweg, ohne den Namen der meldenden Person. |

### Team & Rechte

Die Administration hat eigene Seiten für Mitglieder, Rollen und Protokoll. Die Plattformrolle ist vom Arbeitsbereich und vom Abo unabhängig. Die Glocke führt zur Einladung unter `/team`. Erst das eingeladene, bestätigte Konto kann innerhalb von sieben Tagen annehmen. Teamaufgaben sind unter `/team/community/home` auch ohne aktiven Arbeitsbereich erreichbar.

| Zugang       | Aufgaben                                                                              |
| ------------ | ------------------------------------------------------------------------------------- |
| Super-Admin  | Vollzugriff, Adminrechte vergeben und entziehen, eigene Fachrollen anlegen und ändern |
| Admin        | Administration einschließlich Teamverwaltung für Fachrollen                           |
| Support      | Öffentliche Moderation, gemeldete einzelne Direktnachrichten, Tickets und Feedback    |
| Moderation   | Öffentlicher Chat und öffentliche Chatmeldungen                                       |
| Eigene Rolle | Frei wählbare Kombination der vier Aufgaben des Supports                              |

Der Chat verwendet je Konto ein festes Abzeichen. Vorrang haben Adminrechte, danach Tickets und dann öffentliche Moderation. Ein rein internes Feedbackrecht oder Prüfzugriff auf einzelne private Meldungen erzeugt kein Abzeichen. Beim Ändern einer eigenen Rolle verfallen offene Einladungen für diese Rolle. Änderungen für aktive Mitglieder greifen direkt. Die Annahme einer Admin-Einladung sowie das Hochstufen bestehender Mitglieder erzeugen einen Betreiber-Eintrag. Der Entzug löscht nur den Teamzugang. Beim Entzug des Ticketrechts werden zugewiesene Tickets freigegeben.

**Einrichtung und Wiederherstellung.** Die Migration bindet genau einen bestehenden Eintrag in `platform_operators` als Hauptkonto in `platform_owners`. Vor Freigabe den Betreiberbestand mit der bestätigten Konto-ID abgleichen. Bei null oder mehreren Einträgen bleibt die Teamvergabe gesperrt. Dann nach gesonderter Identitätsprüfung die bestätigte Betreiber-ID über eine eigene geprüfte Migration zuordnen. Eine Übergabe erfolgt ebenfalls per eigener Migration an einen bereits bestätigten Betreiber, bevor das bisherige Hauptkonto entfernt werden kann. Es gibt keine Selbstübernahme und keine Ableitung aus einer E-Mail-Adresse.

Einladungen und Protokoll werden mit der täglichen Community-Bereinigung nach sieben beziehungsweise 180 Tagen gelöscht. Die Rollenverwaltung ist über `community_request` gekapselt. Bei geänderten Berechtigungen werden die Teamansichten und die Glocke neu geladen.

## So funktionieren die vier Abläufe

### 1 · Live-Chat und Direktnachrichten

Ein gemeinsamer Raum „Allgemein“ reicht für den Start. Rechts bleiben einzelne Unterhaltungen als Liste mit Namen, Uhrzeit und Ungelesen-Markierung erreichbar. Es gibt dort keine privaten Textvorschauen. Die Liste bietet mehr Platz für viele Gespräche als eine wachsende Reihe horizontaler Reiter. Auf dem Handy öffnet „Chats“ dieselbe Auswahl. Der Empfänger steht sowohl über dem Verlauf als auch am Eingabefeld. Entwürfe bleiben je Gespräch getrennt.

- **[Emojis](../design/community-support-mockup.html#emoji).** Das Gesicht links am Eingabefeld lädt die lokalen [Emojibase-Daten](https://emojibase.dev/docs/datasets/) mit deutscher Suche, Kategorien und Hauttönen. Ein Emoji wird an der Schreibposition eingefügt und erst mit der Nachricht verschickt. Das gilt für den gemeinsamen Raum, Direktnachrichten und Supporttickets.
- **Erwähnen.** In der Anwendung öffnet ein Rechtsklick an jeder Stelle einer Nachricht die Aktionen. Auf Touch und per Tastatur sind sie über den Namen oder die Initialen erreichbar. Im Raum reicht auch `@Le` zur Auswahl von Lea. Ein ausgewähltes Konto wird über seine stabile ID verknüpft. Anzeigenamen können sich ändern. Die Glocke springt zur Nachricht. Keine Sammelerwähnungen, keine Benachrichtigung für eine bloße Zeichenfolge oder einen blockierten Kontakt. Ein Slash bleibt für spätere Befehle frei. [Slack beschreibt das Auswahlprinzip für Erwähnungen](https://slack.com/intl/de-de/help/articles/205240127-Erw%C3%A4hnungen-in-Slack-verwenden).
- **Privat schreiben.** Beim ersten Kontakt ist genau eine Textanfrage erlaubt. Erst nach Annahme können beide weiter schreiben. Eine abgelehnte Anfrage löst keine weitere Benachrichtigung aus. Wiederholte Anfragen begrenzen, Blockierung sofort berücksichtigen. Keine Anhänge, aktiven Links oder Gruppen im ersten Schritt. Als Vorbild dienen [Nachrichtenanfragen bei Discord](https://support.discord.com/hc/de/articles/7924992471191-Nachrichtenanfragen).
- **Grenzen setzen.** Blockieren stoppt privaten Kontakt und Erwähnungsbenachrichtigungen in beide Richtungen. Der gemeinsame Raum bleibt gemeinsam. Melden ist unabhängig vom Blockieren möglich. Im Meldedialog steht der genaue Text, den die Moderation erhält. Ein Admin kann daraus keinen weiteren privaten Verlauf öffnen. [Discord dokumentiert Melden und Blockieren als eigenständige Aktionen](https://discord.com/safety/360044103651-reporting-abusive-behavior-to-discord).
- **Namen und Verbindungen.** Beim Beitritt oder vor dem ersten öffentlichen Beitrag einen Community-Namen wählen. Flipbase erzeugt daraus ein eindeutiges Kürzel für Erwähnungen. Bestehende Kürzel bleiben erhalten. Initialen statt persönlicher Kontofotos, keine E-Mail oder Firmendaten. Beim Nachlesen den Scrollstand halten und neue Nachrichten per Sprungziel anzeigen. Bei Verbindungsabbruch Entwurf behalten, fehlende Nachrichten nachladen, erneutes Senden nicht doppelt zählen.

### 2 · Meldungen und Moderation

**Beispiel M-72.** Tom schreibt um 15:59 Uhr. Lea meldet die Nachricht um 16:00 Uhr mit Grund und Freitext. Auch wenn gerade niemand im Dienst ist, bleibt der Fall offen und das Team erhält eine Benachrichtigung.

1. Im Eingang stehen Zeit, betroffene Person, Quelle und Status. Die gemeldete Nachricht wird bereits beim Eingang serverseitig unverändert gesichert. Auch wenn sie später ausgeblendet wird, bleibt der Beleg bis zum Ende seiner Frist verfügbar.
2. Im gemeinsamen Raum zeigt die Prüfung zwei Nachrichten davor und danach, soweit vorhanden. „Verlauf von Tom K.“ zeigt nur seine Beiträge im gemeinsamen Raum, zuerst den Meldetag, bei Bedarf einen begrenzten weiteren Zeitraum. Öffnen und Grund protokollieren. Bei einer privaten Meldung entfällt diese Funktion vollständig.
3. Das Team kann verwerfen, verwarnen, für eine Stunde, 24 Stunden oder sieben Tage stummschalten oder dauerhaft vom Chat ausschließen. Jede Entscheidung braucht eine Begründung. Ein öffentlicher Beitrag lässt sich zusätzlich ausblenden. Bei direkter Beobachtung startet das Team die Prüfung am Namen ohne Fremdmeldung. Mehrere Meldungen bündeln, keine automatische Strafe nach Anzahl.
4. Eine Siebentagesfrist endet 168 Stunden nach der Entscheidung. Die Datenbank prüft das Ende bei jedem Zugriff. Aufheben mit Grund bleibt möglich, frühere Entscheidungen bleiben im Protokoll. Widerspruch über ein privates Ticket mit Fallbezug, ohne fremde Meldetexte zu übernehmen.

Die Trennung von Verlauf, Stummschaltung und Ausschluss orientiert sich am [Moderationsleitfaden von Discourse](https://meta.discourse.org/t/discourse-moderation-guide-part-2-managing-users/406265). Die Wirkung bleibt in Flipbase auf den Chat begrenzt.

### 3 · Bugs & Ideen

Die ganze Zeile öffnet den Beitrag mit vollständigem Text, Status und Teamantwort. Die Liste zeigt bis zu zwei Zeilen Beschreibung. Der Daumen gibt unmittelbar eine Stimme ab oder nimmt sie zurück, ohne den Beitrag zu öffnen.

Suche und Filter „Bugs“ oder „Ideen“ vor der [Erstellung](../design/community-support-mockup.html#post). Ähnliche Titel schon beim Schreiben zeigen. Eine Stimme je Konto und Beitrag, jederzeit zurücknehmbar. Bei Bugs heißt sie fachlich „Betrifft mich“, bei Ideen „Wünsche ich mir“. Standardmäßig stehen die meisten Stimmen oben. Das Team prüft zusätzlich neue Beiträge, damit ein kritischer Fehler mit einer Stimme schnell auffällt.

**Offen → In Prüfung → Geplant → In Arbeit → Behoben oder Umgesetzt.** Schritte dürfen übersprungen werden. Ablehnungen bekommen einen kurzen Grund. Die öffentliche Teamantwort und Statusänderungen erreichen Autor und Abstimmende. Im ersten Schritt reicht eine Teamantwort je Beitrag. Offene Kommentardiskussionen würden einen weiteren Moderationsbereich schaffen.

Dubletten auf einen Hauptbeitrag verweisen, Stimmen je Konto nur einmal übernehmen, alte Links erhalten. [Canny beschreibt die Zusammenführung von Beiträgen und Stimmen](https://help.canny.io/en/articles/5776649-merging-and-unmerging-posts). Öffentlich gepostete persönliche Daten müssen sich melden und ausblenden lassen. Für vertrauliche Details beginnt die Person selbst ein leeres privates Ticket.

### 4 · Privater Support und Teameingang

**FB-1047 · Abo nach Zahlung noch inaktiv.** Mara wählt ein Thema, gibt Titel und Beschreibung ein und hängt optional einen Screenshot an. Das Ticket erhält sofort eine feste Nummer. [Im Teameingang](../design/community-support-mockup.html#team) kann Lina übernehmen, im selben Verlauf antworten und den Fall später lösen.

| Auslöser         | Zustand und nächster Schritt                                                                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Erstellung       | **Neu** im gemeinsamen Eingang. Alle Konten mit Ticketrecht erhalten eine Glockenmeldung. Eine neutrale E-Mail an die zuständige Supportadresse ist als Option für Abwesenheit vorgesehen. |
| Übernahme        | **Offen** mit zuständiger Person. Bei gleichzeitiger Übernahme gewinnt der erste bestätigte Vorgang. Weitere Teammitglieder sehen die Zuständigkeit.                                       |
| Team fragt nach  | **Rückfrage** beim Team, **Du bist dran** beim Nutzer. Normale Zwischenstände dürfen offen bleiben.                                                                                        |
| Nutzer antwortet | **Offen** bei der zuständigen Person, bei fehlender Zuständigkeit im gemeinsamen Eingang.                                                                                                  |
| Lösung           | **Gelöst**. Bei einer Rückfrage vor der Löschung lässt sich derselbe Fall wieder öffnen.                                                                                                   |

Das erstellende Konto und das Supportteam können das Ticket direkt im Kopf über „Als gelöst markieren“ abschließen. An derselben Stelle können beide Seiten es wieder öffnen. Die Nachrichten bleiben sichtbar.

Die Glocke zeigt Ereignis und Nummer. Nachrichtentexte, Titel, Screenshots und Zahlungsdetails bleiben im Ticket. „Gelesen“ gilt je Empfänger und ändert niemals den Bearbeitungsstand. Im Teameingang erscheint die am längsten unbeantwortete Anfrage zuerst. Neue Tickets und Meldungen erreichen alle Plattformbetreiber, Antworten auf übernommene Fälle die zuständige Person. Im Entwurf stehen neue Antworten oben. [Zendesk beschreibt Rückfragen und wieder geöffnete Fälle](https://support.zendesk.com/hc/en-us/articles/8263915942938-About-the-ticket-lifecycle-and-ticket-statuses).

## Umsetzung in Flipbase

### Bestehende Bausteine und notwendige Änderungen

- **Navigation.** In [workspace-navigation.ts](../../src/app/core/config/workspace-navigation.ts) bleibt die vorhandene Gruppe „Ideen“ mit Shop, Preisrecherche und Versand bestehen. Der neue Eintrag öffnet eine eigene Seite. Auf dem Handy führt das Menü dorthin. In der [Adminnavigation](../../src/app/core/config/platform-admin-navigation.ts) liegt der Teameingang unter „Kunden & Vertrieb“. Die Glocke im [Header](../../src/app/layout/header/header.component.ts) erhält einen personenbezogenen Eintragstyp und eigene Lesestände.
- **Zugang ohne aktiven Arbeitsbereich.** Die [Routen](../../src/app/app.routes.ts) schützen die normale Anwendung mit Arbeitsbereichsprüfungen. Die Ansichten /support/tickets und /support/feedback benötigen nur eine Anmeldung. Gleiche Ansichten im normalen Rahmen und über einen reduzierten Kontorahmen mit Link auf [der Ablaufseite](../../src/app/features/auth/beta-ended/beta-ended.component.html). Die automatische Weiterleitung im [Zugangsdienst](../../src/app/core/services/workspace-access.service.ts) darf einen offenen Fall nicht verdrängen. Bei fehlender Anmeldung bleiben bisherige Kontakt- und Vertragswege erhalten.
- **Berechtigungen.** Für `/community/chat` die [bestehende Buchungsprüfung](../../supabase/schemas/630_account_beta_billing.sql) serverseitig für das angemeldete Konto kapseln. Sie berücksichtigt auch `past_due` innerhalb des laufenden bezahlten Zeitraums. Keine direkte Freigabe der Abrechnungstabellen. Bezahlstatus und Chatmaßnahme bei jedem Lesen und Schreiben prüfen. Für `/admin/community` [Plattformbetreiber](../../supabase/schemas/99_platform_admin.sql) prüfen. Derzeit übernehmen die Plattformbetreiber beide Aufgaben. Eine zusätzliche Supportrolle ist für später vorgesehen. Die Vorschauauswahl für Rollen entfällt im Produkt.
- **Oberfläche.** Angular 22 mit getrennten, bei Bedarf geladenen Funktionen für Community, Support und Administration. Geteilte Bedienelemente, Formulare und Dialoge aus Flipbase nutzen. Alle Auswahllisten einschließlich des Meldegrunds verwenden im Produkt `app-custom-select`. Seitenaktionen stehen oben rechts. Dialoge behalten nur das Schließen-Symbol oben rechts. Abbrechen und die Hauptaktion bleiben im Dialogfuß unten rechts sichtbar, auch bei langem Inhalt. Status und Fehler ohne Layoutsprung, Eingabeprüfung vor dem Speichern, Tastatursteuerung mit Rückfokus und zugängliche Ansage neuer Nachrichten. Keine Änderung an Discord, Marktplatzpostfächern oder Vertragsfunktionen.

### Daten und Auslieferung

Die App ruft ausschließlich die [Community-API](../../supabase/schemas/685_community_api.sql) auf. Alle Tabellen sind durch RLS und entzogene direkte Zugriffsrechte geschützt. Berechtigungen und Identität stammen aus der aktuellen Sitzung.

| Daten                                                                | Zugriff                                                                                                                                                                                          |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Profile und Glocke](../../supabase/schemas/680_community.sql)       | Frei gewählte Namen und eindeutige Kürzel. Die Glocke speichert Empfänger, Ereignis, Ziel und Lesestand ohne Nachrichtentexte.                                                                   |
| [Chat und Moderation](../../supabase/schemas/681_community_chat.sql) | Der gemeinsame Raum und die Direktnachrichten liegen in getrennten Tabellen. Ein geordnetes Paar kennzeichnet eine Unterhaltung. Nur gemeldete private Nachrichten werden als Beleg freigegeben. |
| [Support](../../supabase/schemas/683_support_tickets.sql)            | Das eigene Konto und die Plattformbetreiber sehen den Fall. Eine eindeutige Sende-ID verhindert doppelte Antworten beim Wiederholen.                                                             |
| [Bugs und Ideen](../../supabase/schemas/684_community_feedback.sql)  | Eine Stimme pro Konto und Beitrag. Nur das Team ändert Status und öffentliche Antwort, blendet Beiträge aus oder führt sie zusammen.                                                             |

**Echtzeit.** Erst dauerhaft speichern, dann wie im [vorhandenen Benachrichtigungsmuster](../../supabase/schemas/425_marketplace_message_notifications.sql) über private Broadcast-Kanäle lediglich eine Änderung anzeigen. Keine Nachrichteninhalte oder Namen im Ereignis. Die App lädt die Daten mit aktueller Berechtigung nach. [Supabase hält Kanalrechte während einer Verbindung im Cache](https://supabase.com/docs/guides/realtime/authorization). Deshalb bei Aboende, Sperre oder Rollenverlust die Ansicht leeren und den Kanal schließen. Serverrechte gelten unabhängig davon. Nach einer Unterbrechung seit dem letzten bestätigten Stand nachladen. Eigene Sende-ID verhindert Dubletten. Keine privaten Inhalte im Offlinecache. Geräte-Push erst mit einem eigenen Kontoziel, da der [bestehende Push-Ablauf](../../src/app/core/models/web-push.models.ts) einen Arbeitsbereich voraussetzt.

**Screenshots.** Pro Nachricht ist ein PNG, JPEG oder WebP mit höchstens 5 MB möglich. Der Browser zeichnet das Bild mit maximal 3.000 Pixeln Kantenlänge neu und kodiert es ohne den ursprünglichen Dateinamen und ohne Kameradaten. Bei WEBP mit zusätzlichen Blöcken oder fehlendem Encoder verwendet er JPEG. Der Server prüft Dateikopf, Größen, Struktur und Abmessungen. Die Bilddaten liegen in der geschützten Tabelle `support_images` und werden nur nach erneuter Ticketprüfung geladen. Öffentliche Links entstehen dabei keine. Verwaiste Uploads werden spätestens beim nächsten täglichen Bereinigungslauf nach 24 Stunden entfernt.

**Missbrauch und Datenschutz.** Text ohne ausführbares HTML, Längen- und Frequenzgrenzen je Konto für Nachrichten, Erwähnungen, Anfragen, Meldungen, Tickets und Uploads. Keine Nachrichteninhalte in Diagnoselogs, Analysewerkzeugen, Arbeitsbereichsexporten oder E-Mails. „Privat“ bezeichnet Zugriffsbeschränkung innerhalb der App. Ende-zu-Ende-Verschlüsselung ist nicht Bestandteil des Vorschlags.

### Abgleich der Speicherfristen am 13. Dezember 2026

Die [Datenschutzerklärung](../../landing/datenschutz/index.html#community-support) beschreibt Zugriffe und Zwecke in Abschnitt 6a und die [Speicherfristen](../../landing/datenschutz/index.html#community-retention) in Abschnitt 12a. Maßgeblich für den Abgleich ist die [ausgelieferte Migration](../../supabase/migrations/20261213154234_community_support.sql).

- **Automatische Bereinigung.** Der erste erfolgreiche [Abruf der Glocke](../../supabase/schemas/685_community_api.sql) eines UTC-Tages stößt die Bereinigung an. Ohne Abruf kann sie sich verzögern. Glockeneinträge verfallen nach 90 Tagen ab Erstellung. Leeren blendet sie aus.
- **[Chat und Moderation](../../supabase/schemas/681_community_chat.sql).** Beim Abruf gelten ab Versand 30 Tage für den Raum und 90 Tage für Direktnachrichten einschließlich Anfragetexten. Leere, ungesperrte Gespräche verfallen 90 Tage nach der letzten Aktualisierung. Blockierungen bleiben bestehen. Fälle einschließlich Belegkopien verfallen 90 Tage nach Entscheidung oder Aufhebung. Bei einer dauerhaften Sperre bleiben nach 90 Tagen nur die Fall- und Entscheidungsdaten zur Durchsetzung erhalten.
- **[Tickets](../../supabase/schemas/683_support_tickets.sql).** Bei weiterhin gelösten Tickets zählen 30 Tage für Bilder und 180 Tage für das Ticket ab der letzten Lösung. Offene Fälle haben keine feste Frist. Bilder ohne Nachricht verfallen nach einem Tag.
- **[Bugs und Ideen](../../supabase/schemas/684_community_feedback.sql).** Beiträge und Teamantworten haben keine automatische Löschfrist. Eine Kontolöschung trennt die Zuordnung zum Beitrag. Inhaltliche Personenbezüge können bleiben. Stimmen und Meldungen des gelöschten Kontos entfallen.
- **Betrieb.** Die Fristen betreffen die Anwendungsdaten. [Sicherungskopien](../../deploy/BACKUP-OPERATIONS.md) folgen einem eigenen Turnus. Nach einer Wiederherstellung müssen zwischenzeitliche Löschungen berücksichtigt werden.

Offene Prüfpunkte sind die Erforderlichkeit älterer Beiträge, offener Fälle und dauerhafter Sperren, die tatsächliche Rotation der Sicherungen sowie der Umgang mit Auskunfts- und Löschanfragen. Für die rechtliche Prüfung sind insbesondere [Art. 5, 6, 13 und 14 DSGVO](https://eur-lex.europa.eu/legal-content/DE/TXT/?uri=CELEX%3A32016R0679) relevant.

### Reihenfolge und Abnahme

| Schritt                 | Lieferumfang                                                                              | Freigabekriterium                                                                                                                                                                                                                                 |
| ----------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 · Privater Support    | Kontozugang, Ticketnummern, Verläufe, Screenshots, Zuständigkeit, Glocke und Teameingang  | Zwei Konten desselben Arbeitsbereichs können gegenseitig weder Fälle noch Bilder lesen. Ein abgelaufenes Konto kann antworten. Gleichzeitige Übernahme und wiederholtes Absenden erzeugen keinen zweiten Fall.                                    |
| 2 · Bugs & Ideen        | Community-Name, Suche, Vorschläge, Stimmen, Teamantwort, Status, Dubletten und Ausblenden | Auch parallele Klicks zählen einmal. Nach Zusammenführung bleiben Stimmen eindeutig und alte Links gültig. Kein Zugriff auf Supportdaten aus der Suche.                                                                                           |
| 3 · Raum mit Moderation | Bezahlprüfung, Verlauf, @Erwähnungen, Meldeeingang, Belege, Verwarnen, Sperren, Aufheben  | M-72 vom Mitglied bis zum Admin durchspielen. Sperre wirkt auch im offenen zweiten Tab, nach erneuter Verbindung und bei direktem Zugriff. Ablauf nach 168 Stunden prüfen. Ein gesperrtes Konto kann weiterhin Support nutzen.                    |
| 4 · Direktnachrichten   | Gesprächsliste, Kontextmenü, Anfragen, Blockieren und vertrauliche Meldung                | Zwei gleichzeitig begonnene Gespräche ergeben einen Verlauf. Nach einer Blockierung kommt keine weitere Nachricht an. Ein drittes Konto und die Moderation sehen keinen privaten Verlauf. Im Meldefall erscheint nur der freigegebene Ausschnitt. |

Die Rollenwahl im HTML-Entwurf simuliert die verschiedenen Konten. In der Anwendung ergeben sich die Rechte aus dem tatsächlichen Konto. Die Berechtigungsfälle stehen in den [Chatprüfungen](../../supabase/tests/community-chat.test.sql) und den [Supportprüfungen](../../supabase/tests/community-support.test.sql).

Zusätzlich zu den beschriebenen Zugriffsversuchen sind Wiederverbindung, Leerzustände, Uploadfehler, Tastatur, Touch, Hell/Dunkel und Barrierefreiheit zu prüfen. Rückmeldungen zu unbeantworteten Fällen, wieder geöffneten Tickets, Dubletten und unbearbeiteten Meldungen genügen zunächst als Kennzahlen. Es werden keine privaten Inhalte ausgewertet.
