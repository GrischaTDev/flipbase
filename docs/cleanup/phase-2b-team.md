# Phase 2b: Team je Konto

Stand: 14. Dezember 2026. Ein Nutzer hat genau ein Konto. Weitere Personen
arbeiten im selben Konto mit, wenn der Tarif das erlaubt.

## Entscheidungen

- **Personengrenze je Tarif**, einschließlich Inhaber: Beta 1, Standard 1, Pro 3,
  Ultra 5. Maßgeblich ist das bezahlte Abo des Inhabers; ohne gültiges Abo gilt 1.
  Steuerberater zählen nicht mit. Die Grenze ist unabhängig von den Abo-Plätzen,
  die Vinted-Cloud-Konten zählen.
- **Drei Rollen**: Administrator, Mitarbeiter, Steuerberater. „Packstation“ und
  „Nur-Lesen“ hatten in der App keine eigenen Rechte und wurden zu Mitarbeiter
  zusammengeführt. Der Steuerberater ist nur lesend.
- **Eingeladen wird nur, wer noch kein eigenes Flipbase-Konto hat.** Eine Person
  bleibt damit in genau einem Konto, eine Kontoauswahl ist nicht nötig. Wer aus
  einem Team entfernt wurde, kann wieder eingeladen werden.

## Ablauf

1. Inhaber oder Administrator lädt unter „Team & Rollen“ per E-Mail ein. Die
   Edge Function `team-invite` prüft die Sitzung; die Datenbank prüft Rolle,
   Grenze und bestehende Konten (`create_team_invitation`). Offene Einladungen
   belegen einen Platz. Scheitert der Versand, wird die Einladung verworfen.
2. Die E-Mail enthält einen Link auf `/auth/set-password#team_token=…`, sieben
   Tage gültig. Gespeichert wird nur der Hash.
3. Beim Annehmen prüft die Datenbank die Einladung und das Platzlimit erneut.
   Der Trigger `finish_team_registration` verbindet die Person im selben Vorgang
   mit dem Team. Bei einer Ablehnung bleibt auch das bisherige Passwort erhalten.

## Wechsel in einen kleineren Tarif

Reicht der Platz, entfällt die Auswahl. Andernfalls bestimmt der Inhaber,
welche Mitgliedschaften und offenen Einladungen enden. Bei einem Platz bleibt
nur der Inhaber. Vorschau und Bestätigung prüfen die Auswahl unabhängig voneinander.

Die Vormerkung begrenzt neue Einladungen und sperrt die ausgewählten Links.
Beim Aufheben gelten wieder die bisherigen Regeln. Erst die bestätigte Zahlung
für den vereinbarten Zeitraum beendet die gewählten Zugänge. Ein externer
Wechsel ohne Auswahl entfernt niemanden. Solange das Team die Grenze
überschreitet, kann kein weiterer kostenpflichtiger Platz belegt werden.

## Schutz in der Datenbank

- Administratoren können niemanden mehr direkt in `workspace_members` eintragen.
- Die Inhaberrolle lässt sich weder vergeben noch ändern oder entfernen; beim
  Löschen eines Nutzers oder Kontos bleibt die Kaskade erlaubt.
- Ein Steuerberater wird bei vollem Team nicht zum Mitarbeiter hochgestuft.

## Steuerberater nur lesend

- **Eine zentrale Sperre statt rund 190 Einzelregeln.** PostgREST ruft vor jeder
  Anfrage `guard_accountant_writes` auf (`pgrst.db_pre_request` an der Rolle
  `authenticator`). Lesende Anfragen laufen in einer schreibgeschützten
  Transaktion und bleiben erlaubt; jede schreibende Anfrage eines Steuerberaters
  endet mit `accountant_read_only` (403). Ausnahmen: eigenes Profil, eigene
  KI-Verbindung, Fehlerberichte.
- **Dateien:** Ein Trigger an `storage.objects` sperrt Uploads und Löschungen,
  außer beim eigenen Profilbild.
- **Serverfunktionen:** `ebay_can_connect` verlangt Schreibrecht
  (`can_edit_workspace`). Marktplatzaktionen verlangen ohnehin Administratoren.
- **KI-Verbindung:** Für Steuerberater immer lesend; Ausgaben, Rechnungen und
  Bankbuchungen sind gesperrt.
- **Oberfläche:** Steuerberater sehen nur „Steuern & DATEV“, „Auswertungen“ und
  persönliche Einstellungen (Konto, KI-Verbindungen, Benachrichtigungen, App,
  Daten-Export). Andere Seiten leiten auf „Steuern & DATEV“ um.
- **Steuern & DATEV:** Import, Zurücksetzen, Buchen, Zuweisen und Ignorieren im
  Bankabgleich sowie „Berichtspaket vorbereiten“ sind ausgeblendet. Ansehen,
  DATEV-Export und Rechnungsanzeige bleiben.

## Ausrollen

Die neue Edge Function `team-invite` wird wie die Beta-Funktionen von Hand nach
`/opt/supabase/volumes/functions/` gespiegelt (siehe `deploy/README.md`). Sie
nutzt dieselben SMTP-, Pfeffer- und App-URL-Variablen wie `beta-invite`.

## Prüfung

- `supabase/tests/team_invitations.test.sql`: Grenzen, Einladung, Annahme,
  Inhaberschutz, Wiedereinladung, Rechte der RPCs.
- `supabase/functions/team-invite/index.test.ts`: Anmeldung, Mailversand,
  Fehlercodes, Annahme mit neuem und vorhandenem Auth-Konto.
- Team-Seite und Passwortseite mit Angular-Komponententests.
- `supabase/tests/accountant_read_only.test.sql` und die angepassten
  KI-Verbindungstests; die Sperre wurde zusätzlich mit echtem PostgREST 14 und 16
  gegen die lokale Datenbank geprüft (lesen 200, schreiben 403, Profil 204).
