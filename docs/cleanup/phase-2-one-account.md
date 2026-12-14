# Phase 2 – ein Konto je Nutzer

Stand der Stufe A am 12. Dezember 2026. In der Produktion hat jeder der sieben Nutzer genau ein
aktives Konto, niemand ist in mehreren Konten Mitglied. Die Oberfläche für
mehrere Arbeitsbereiche fällt deshalb ohne Datenumzug weg.

## Entfernt

- **Registrierung:** Die Namensseite nach dem Passwort entfällt. Der Ablauf hat
  zwei Schritte: Passwort, dann Discord. Das Konto heißt weiter so, wie
  `handle_new_user` es anlegt; der Name erscheint nirgends mehr in der Oberfläche.
- **Header:** Auswahl, Erstellen-Dialog und die Einstellung „Workspace-Auswahl im
  Header anzeigen“ sind entfernt.
- **Einstellungen:** Die Seite „Workspace“ ist entfernt. Mindest-ROI und
  Mindest-Reingewinn stehen jetzt als Karte „Deal-Kriterien“ unter „Unternehmen“.
- **Auswertung:** Die Holding-Ansicht über alle Konten ist entfernt.
- **Tarife:** Das Merkmal „Getrennte Arbeitsbereiche“ ist entfernt.
- **Landingpage:** Der Abschnitt zu Betriebsbereichen, die Tarifzeilen „Mehrere
  Arbeitsbereiche“, die FAQ zur Datenzuordnung, die Auswahl im nachgebauten
  Header und der Hinweis „Ein Arbeitsbereich“ fallen ersatzlos weg. Das
  Demobild der Auswertung ist neu aufgenommen. Ein Test verhindert, dass
  „Arbeitsbereich“, „Workspace“ oder „Datentrennung“ zurückkommen.
- **Texte:** Meldungen sprechen vom „Konto“ statt vom „Workspace“ oder
  „Arbeitsbereich“. Ungenutzte Übersetzungen sind gelöscht.
- **WorkspaceService:** Wechseln, Anlegen, Archivieren, Löschen und die
  Holding-Zusammenfassung sind entfernt. Er lädt nur noch das eine Konto.

## Stufe B – Einzelkonto und bestehende Zugriffe am 14. Dezember 2026

- Die Registrierung legt das Konto an. Zusätzliche Konten lassen sich weder anlegen noch archivieren oder wiederherstellen. Sechs alte Datenbankfunktionen entfallen. Angemeldete Nutzer können die Kontotabelle auch als Inhaber oder Administrator nicht direkt befüllen, leeren oder ganze Konten löschen. Die geregelte Kontolöschung mit Belegschutz bleibt erhalten.
- Der Tarif prüft weiterhin Teamplätze und verbundene Marktplatzkonten. Eine gebundene Lizenz gilt nur für die zugehörige Buchung. Eine vorgemerkte Teamauswahl greift nur bei eindeutiger Inhaberschaft.
- Die Anwendung lädt Konto und Rolle erst nach bestätigtem Zugang. Bei einer einzelnen aktiven Zuordnung spielt die frühere Browserauswahl keine Rolle mehr. Bei mehreren gültigen Teamzuordnungen kann eine alte Auswahl nur zwischen den vom Server erlaubten Konten unterscheiden. Die Anwendung speichert keine neue Auswahl.
- Die technische Konto-ID `workspace_id` bleibt für Daten, Mitgliedschaften und Zugriffsrechte erhalten. Die Beta-Rücknahme prüft weiterhin `setup_completed_at`. Bestehende Konten ohne Mitglieder und Archive werden weder umgebucht noch gelöscht. Historische Migrationen bleiben unverändert.

### Schutz bei der Umstellung

Die [Migration](../../supabase/migrations/20261214110716_retire_workspace_management.sql) sperrt Änderungen an Konten und Mitgliedschaften für die Dauer der Transaktion. Besitzt eine Person mehrere nicht archivierte Konten, bricht die Migration vor der ersten Änderung ab. Das gilt auch bei abgelaufenem Tarif. Dann müssen die betroffenen Zuordnungen einzeln geklärt werden. Weitere Teammitgliedschaften oder archivierte Konten lösen keinen Abbruch aus.

Zwei lokale Probeläufe mit künstlichen Daten prüften den Abbruch und den regulären Umstieg. Im regulären Fall blieben die verglichenen Datensätze und die sichtbaren Daten für Inhaber, Administrator, Mitglied, Steuerberatung und Außenstehende gleich. Alle 7.104 Datenbanktests bestanden. Die Browsertests melden pro Fall ein eigenes lokales Testkonto an. Dafür erlaubt die lokale Supabase-Konfiguration 300 statt 30 Anmeldungen pro fünf Minuten und IP. Die Produktion wurde weder abgefragt noch verändert.
