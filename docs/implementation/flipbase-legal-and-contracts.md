# Verträge und Verbraucherrechte bei Flipbase

Stand 12. Dezember 2026 · [Vergleich mit Vintz](../research/2026-12-12-vintz-legal-review.md)

Die Texte sind ein Entwurf für den Verkauf an Verbraucher in Deutschland. Beim Vergleich waren die übersichtlichen Preisangaben und die eigene Kündigungsseite hilfreich. Für Flipbase gelten eigene Vertragsbedingungen. Der interne Waren-Shop mit simulierten Bestellungen ist davon getrennt.

## Wo Kunden die Informationen finden

| Schritt                     | Inhalt und Funktion                                                                                                                                                                                                                                |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Öffentliche Website         | Impressum, Datenschutz, AGB, Widerrufsbelehrung und Musterformular, „Verträge hier kündigen“, „Vertrag widerrufen“ und Cookie-Einstellungen. Analyse bleibt ohne Zustimmung aus.                                                                   |
| Anmeldung und App           | Dokumente auch ohne Konto, AGB beim erstmaligen Registrieren, separate Datenschutzinformation, Profilmenü und Einstellungen unter „Rechtliches“.                                                                                                   |
| Tarif, Wechsel, Nachbuchung | Umfang, heutiger und folgender Preis, Laufzeit, Zahlungsweg, Kündigung. Getrennte Erklärungen zu den AGB und bei vorzeitigem Leistungsbeginn. Derzeit gibt es für sofort beginnende Dienste keinen buchbaren Spätstart.                            |
| Cloud-Verbindung            | Beim ersten Cloud-Konto entsteht die IP-Zuordnung. Ein späterer Wechsel kann innerhalb desselben Kundenkontos eine noch verfügbare IP verwenden. Es gibt keine Sperrfreiheitsgarantie. Das Entfernen der Verbindung beendet kein Abo.              |
| Bestätigung                 | Der Server prüft die Textversion, speichert den Buchungsstand und verschickt nach bestätigter Buchung die Vertragsunterlagen. Rechtstexte stehen direkt in der Mail.                                                                               |
| Vertragsende                | Öffentliche Formulare unter [Kündigung](https://app.flipbase.de/kuendigen) und [Widerruf](https://app.flipbase.de/widerrufen). Teilverträge können im Freitext bezeichnet werden. Speichereingang und E-Mail-Versand werden getrennt dokumentiert. |

## Bearbeitung eingehender Erklärungen

1. Eingang laufend kontrollieren. Für beide Formulare gilt `CLOUD_BILLING_CANCELLATION_EMAIL` mit Rückfall auf kontakt@flipbase.de. Die Eingangsbestätigung dokumentiert die abgegebene Erklärung. Bei fehlender Zustellung die Einträge in `subscription_cancellations`, `subscription_withdrawals` und `billing_contract_confirmations` sowie den periodischen Versandlauf prüfen. Zugriff auf die Nachweise auf berechtigte Personen beschränken.
2. Vertrag, Erklärenden, Eingang, Umfang und Frist zuordnen. Bei Unklarheit zügig nachfragen und den ursprünglichen Eingangszeitpunkt erhalten. Auch Erklärungen per E-Mail und Brief bearbeiten. Eine öffentlich eingegebene Adresse alleine löst keine Kontolöschung, Stripe-Änderung oder Auszahlung aus.
3. Bei ordentlicher Kündigung das maßgebliche Ende des gebuchten Abrechnungsmonats prüfen, Folgeabbuchung stoppen und Termin bestätigen. Eine außerordentliche Kündigung gesondert beurteilen. Bei Ende des Hauptabos auch alle Extras prüfen. Zusatzplätze haben eigene Zahlungsperioden. Wird ein bezahlter Zeitraum verkürzt, einen Ausgleich prüfen und dokumentieren.
4. Bei wirksamem Widerruf weitere Leistung und Abbuchungen stoppen, Rückzahlung veranlassen und Frist überwachen. Den Sofortstart, die vorherige Belehrung und den tatsächlich erbrachten Anteil prüfen. Eine interne IP-Beschaffung begründet keinen pauschalen Monatsabzug. Bei separaten Credits Rückbuchung und Guthaben vor und nach der Korrektur abgleichen. Bereits verbrauchte, erstattete Credits können im bestehenden Saldo auch spätere Käufe mindern. Vor automatisierter Erstattung die Zuordnung zu Kauf und Verbrauch gesondert absichern.
5. Bearbeitung, Belege und Antwort festhalten. Keine sensiblen Kontodaten an eine ungeprüfte fremde Adresse senden. Weitergehende gesetzliche Ansprüche im Einzelfall prüfen.

## Vor dem Verkauf freigeben

- Anbieter, Kontakt, Steuern, Endpreise, Streitbeilegung und Zielmärkte bestätigen. AGB, Musterformular und Belehrung in Du-Ansprache, sofortigen Leistungsbeginn, eigenständige Credit-Käufe, Zusatzplätze, Abrechnung und Rückzahlung rechtlich prüfen lassen.
- Marktplatzfreigaben einschließlich Automatisierung, Mehrfachkonten und Proxy-Nutzung prüfen. Ein Risikohinweis ersetzt keine Erlaubnis. Sperrursachen offen untersuchen.
- Datenflüsse, tatsächliche Empfänger, Auftragsverarbeitung, Drittlandtransfers, Löschfristen und Löschung auch für abgebrochene Buchungen und Versandbelege festlegen und nachweisen. Bei gewerblichen Nutzern die Verarbeitung von Käuferdaten gesondert einordnen.
- Bei Textänderungen die Version in App, Beta-Registrierung und Abrechnung gemeinsam anheben. Mit `node scripts/generate-contract-documents.mjs` die E-Mail-Fassung erzeugen. Danach `node scripts/generate-contract-documents.mjs --check` ausführen. Alte Vertragskopien bleiben unverändert.
- Migration vor den Funktionen bereitstellen. Website, Anwendung, Gateway und Abrechnung auf dieselbe Fassung bringen. Die Beta-Funktionen samt gemeinsamen Dateien haben einen [separaten Auslieferungsweg](../../deploy/README.md). Die neue Registrierung speichert die Zustimmung serverseitig. Alte Einladungen vermerken sie nur in veränderbaren Benutzerangaben. Eine Passwortwiederherstellung erzeugt keine neue Zustimmung.
- In einer Testumgebung die tatsächlich von Stripe angezeigte letzte Bestellseite und Schaltfläche, alle Zahlweisen, Abschluss, Abbruch, wiederholte Webhooks und Bestätigungsmails kontrollieren. Beide öffentlichen Wege ohne Anmeldung einschließlich Download, Zustellung an beide Seiten und Wiederholung nach SMTP-Ausfall prüfen. Auch gespeicherte Cookie-Auswahl, Widerruf und reale Analyseanfragen im Zielsystem kontrollieren.

## Rechtsquellen zur Prüfung

- [Bestellseite und Bestellschaltfläche (§ 312j BGB)](https://www.gesetze-im-internet.de/bgb/__312j.html), [Vertragsbestätigung (§ 312f BGB)](https://www.gesetze-im-internet.de/bgb/__312f.html) und [Kündigung (§ 312k BGB)](https://www.gesetze-im-internet.de/bgb/__312k.html).
- [Widerrufsrecht (§ 355 BGB)](https://www.gesetze-im-internet.de/bgb/__355.html), [Frist und Erlöschen (§ 356 BGB)](https://www.gesetze-im-internet.de/bgb/__356.html), [Online-Widerruf (§ 356a BGB)](https://www.gesetze-im-internet.de/bgb/__356a.html), [Rückabwicklung (§ 357 BGB)](https://www.gesetze-im-internet.de/bgb/__357.html) und [Wertersatz (§ 357a BGB)](https://www.gesetze-im-internet.de/bgb/__357a.html).
- [Anbieterangaben (§ 5 DDG)](https://www.gesetze-im-internet.de/ddg/__5.html), [Endgerätezugriff (§ 25 TDDDG)](https://www.gesetze-im-internet.de/tdddg/__25.html) und [DSGVO, insbesondere Art. 13, 14 und 28](https://eur-lex.europa.eu/eli/reg/2016/679/oj?locale=de).
