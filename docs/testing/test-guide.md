# Testleitfaden

Stand: 27. Dezember 2026. Gilt für jede neue Funktion, jeden Fehlerfix und jede
Phase der Aufräumaktion. Ziel ist eine Anwendung, die klug statt viel getestet
wird: Die kritischen Abläufe sind geschützt, und die GitHub-Prüfung bleibt kurz.

## Grundsatz

Tests werden nach dem Nutzen pro Laufzeit ausgewählt. Billige Prüfungen tragen
die Last, teure Browsertests sichern nur, was sich anders nicht beweisen lässt.
Große Ende-zu-Ende-Tests sind deutlich häufiger wackelig als kleine
([Google Testing Blog](https://testing.googleblog.com/2017/04/where-do-our-flaky-tests-come-from.html)).
Deshalb steht in der Mitte der Integrationstest, nicht der Browsertest
([Testing Trophy](https://kentcdodds.com/blog/the-testing-trophy-and-testing-classifications)).

| Ebene                    | Wofür                                                                                                            | Werkzeug                               |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Statisch                 | Typen, Lint, Angular-Vorlagen, Altlasten-Kennzahlen                                                              | `tsc`, ESLint, Bau, `cleanup:check`    |
| Logik                    | Berechnungen, Steuern, Datumsgrenzen, Zustandswechsel, Fehlerkombinationen                                       | Vitest (node)                          |
| Komponente / Integration | Verhalten einer Komponente mit echten Kindkomponenten und nachgestelltem Service; Verträge der Shared Components | Vitest (angular, dom)                  |
| Datenbank                | Zugriffsregeln (RLS), Funktionen, Migrationen                                                                    | `supabase/tests`                       |
| Browser                  | Nur Abläufe der [Schutzliste](protected-flows.md) von Anfang bis Ende                                            | Playwright                             |
| Worker / Erweiterung     | Anbieterabläufe gegen nachgestellte Seiten                                                                       | Node-Tests, native Worker-Browserfälle |

## Regeln

1. **Ein neuer Test braucht einen Grund:** Er fängt einen konkreten Fehler,
   schützt einen Ablauf der Schutzliste oder prüft Logik. „Die Datei wurde
   geändert“ ist kein Grund.
2. **Fehlerfix = Test auf der niedrigsten Ebene, die den Fehler fängt.** Das ist
   fast nie ein Browsertest.
3. **Ein neues Feature bekommt höchstens einen Browserdurchlauf**, und nur wenn es
   auf die Schutzliste gehört. Die Aufnahme in die Schutzliste ist eine bewusste
   Entscheidung im PR.
4. **Keine Design-Prüfungen per Browsertest auf Fachseiten.** Farben, Abstände,
   Radien und Rollen prüft der Vertragstest der Shared Component. Fachseiten
   nutzen die Shared Components und erben damit deren Prüfung. Gestaltung wird
   im PR mit Screenshots belegt.
5. **Keine Matrix aus Breiten mal Farbschemata pro Fall.** Ein Browserfall läuft
   in einer repräsentativen Kombination. Weitere Breiten nur, wenn das Verhalten
   dort tatsächlich anders ist (zum Beispiel mobiler Drawer).
6. **Verhalten statt Aufbau testen.** Tests lesen die Oberfläche wie ein Nutzer
   (Rollen, Beschriftungen) und prüfen keine privaten Felder oder internen Aufrufe
   ([angular.dev](https://angular.dev/guide/testing)).
7. **Jeder Browsertest läuft allein.** Eigene Daten, keine Abhängigkeit von der
   Reihenfolge, damit mehrere Tests parallel laufen können
   ([Playwright](https://playwright.dev/docs/best-practices)).
8. **Wackelige Tests werden innerhalb einer Woche repariert oder gelöscht.**
   Wiederholen ist keine Dauerlösung.
9. **Löschen ist erlaubt**, wenn einer der Gründe unter
   [Tests löschen oder ersetzen](#tests-löschen-oder-ersetzen) zutrifft. Der PR
   nennt den Ersatz oder die Begründung.
10. **Zeitbudget:** Ein Browserfall bleibt unter 30 Sekunden. Ein normaler PR soll
    auf GitHub unter 10 Minuten bleiben, ein breiter unter 15 Minuten.

## Ein guter Test

- **Produktionscode ausführen**, ein von außen sichtbares Ergebnis prüfen und das
  fachliche Risiko im Testnamen nennen.
- **Sollwerte unabhängig festlegen**, möglichst als von Hand geprüfte feste Werte.
  Ein Test berechnet seine Erwartung nicht mit derselben Logik, die er prüft.
- **Den Fehler einmal erzeugen.** Bei einem falschen Wert oder einer falschen
  Verzweigung muss der Test rot werden.

## Tests löschen oder ersetzen

Tests für Geld, Bestand, Verkauf, Retoure, Steuer, Export, Zugriffsrechte und
frühere Produktionsfehler bleiben erhalten. Löschen darf man einen Test, wenn er

- keinen Produktionscode aufruft,
- ein vollständiges Duplikat ist,
- eine entfernte Funktion prüft oder
- durch einen stärkeren Test für dasselbe Risiko ersetzt ist.

Alter, Laufzeit oder Unbequemlichkeit allein reichen nicht. Eine reine
Quelltextsuche weicht der Ausführung des betroffenen Codes. Prüfungen privater
Angular-Schnittstellen weichen sichtbarem Verhalten.

## Prüfung im PR

Der PR nennt die tatsächlich ausgeführten Tests und begründet neue oder gelöschte
Browserfälle. Änderungen an Shared Components prüfen deren Vertragstest und
repräsentative Verbraucher. Welche Prüfungen eine Änderung auslöst, steht in
[Schlanke CI](lean-ci.md). Die vollständige Regression bleibt manuell verfügbar
und läuft vor größeren Releases.
