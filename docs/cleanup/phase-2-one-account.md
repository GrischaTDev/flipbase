# Phase 2: ein Konto je Nutzer (Stufe A)

Stand: 12. Dezember 2026. In der Produktion hat jeder der sieben Nutzer genau ein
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

## Bewusst geblieben (Stufe B, spätere Phasen)

- `workspace_id` bleibt die technische Kontonummer in Datenbank und Code.
- Die RPC `create_workspace` bleibt vorerst unbeschränkt: Die Browsertests legen
  damit je Test ein frisches Konto für saubere Daten an. Eine Sperre für normale
  Nutzer braucht vorher einen anderen Weg für diese Testtrennung.
- `setup_completed_at` wird nicht mehr gelesen; die Spalte entfällt mit der
  nächsten Schemaänderung.
- Die Pilotabrechnung unter „Abo“ durchläuft noch die Kontoliste.
- `WorkspaceContextLockService` schützt weiterhin ungespeicherte Eingaben vor
  PWA-Updates. Nur Name und Wechsel-Bezug sind veraltet (Phase 3).
- Fünf Konten ohne Mitglieder und ein archiviertes Konto in der Produktion
  (Phase 3, Datenbereinigung mit Freigabe).
- Einladungen im Team sind bisher nur lokal sichtbar und verschicken nichts.
  Das wird mit Phase 2b (Team-Merkmal) echt umgesetzt.
