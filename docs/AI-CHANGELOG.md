# 🤖 KI-Änderungsprotokoll

Jede Sitzung bekommt einen Eintrag, auch eine reine Analyse. Neue Einträge stehen oben. Assistent ist immer **Juna**.

Format: `## JJJJ-MM-TT - Juna - Kurzer Titel`, darunter Stichpunkte zu Anlass, Änderung, tatsächlicher Prüfung und offenen Punkten. Einträge vor Dezember 2026 liegen im Git-Verlauf; ältere Einträge können auf inzwischen gelöschte Dokumente verweisen.

## 2027-01-02 - Juna - Fransen freistellen und Tragebilder originalgetreuer gestalten

- Zwischen Schalfransen blieb alter Hintergrund sichtbar. Freisteller und Szene erhalten präzisere Vorgaben. Bei schmalen Öffnungen mit Restdeckung prüft Flipbase beide Masken und die Farbänderung vor dem Einsetzen des neuen Hintergrunds.
- Tragebilder berücksichtigen Garnstärke, Farbtöne und Besätze. Spiegelselfies sind wählbar, Innenräume variieren. Nach dem Verwerfen verschwindet der Vorschauhinweis. Im Studiolicht entfällt das Entfernen der KI-Bearbeitung.
- Geprüft mit künstlichen Fransen, Komponenten- und Funktionstests sowie fünf Chromium-Abläufen mit simulierten KI-Antworten einschließlich AXE. Anschließend mit demselben Schalfoto (295 × 287 Pixel) sechs echte Bildaufrufe geprüft. Die neuen Vorgaben beziehen die Fransen auf die Saumbreite und die Belichtung auf den Artikel. Im zweiten Durchgang waren die Fransen kürzer, das Spiegelbild blieb etwas dunkler. Die lokale Montage behielt den gemessenen Grundton bei. Ein einzelnes Motiv belegt keine allgemeine Farbtreue.
- Nach Rückmeldung die frontale Saumvorgabe entfernt. Bei zwei weiteren echten Tragebildern fallen beide Enden natürlich. Dieselbe KI-Szene vor und nach der Montage verglichen. Drei passende Farbproben aus Original und Szene helfen, verdeckte Lücken trotz Konturversatz wieder zu öffnen. Prüfung mit versetzter Maske und querliegendem Faden sowie fünf Chromium-Abläufen. Einzelne Restpixel und Farbunterschiede bleiben möglich.
- Beim Hintergrundwechsel ist das KI-Ergebnis jetzt Standard. „Originalgetreu“ bleibt für Einzelbilder und Serien wählbar. Beide Varianten verwenden dieselben Anbieterantworten. Die Mediathek erhält das KI-Ergebnis einmal, das Inserat erhält die ausgewählte Variante.
- Zwei weitere Formulierungen mit demselben Schalfoto in Außenaufnahme und Selfie über die bestehende Anbindung verglichen. Die erste lieferte kürzere Fransen und bleibt im Einsatz. Geschätzte Länge am sichtbaren Saum rund 40 und 50 Prozent der Breite gegenüber 30 Prozent im Original. Garnstärke und Etikett können weiterhin abweichen.
- 24 Funktionstests, 35 gezielte Angular-Tests und sieben Chromium-Fälle mit simulierten Antworten einschließlich Variantenwechsel, Teilserie und AXE geprüft. Den Serienfall nach einem Neuladen der Entwicklungsvorschau separat erfolgreich wiederholt.
- In PR #1145 zeigten Liste und Einzelabruf im Test der gespeicherten Beschreibung unterschiedliche Stände. Mit verzögerter Liste lokal reproduziert. Beide verwenden nun einen gemeinsamen Datensatz. Verzögerte Gegenprobe und acht gezielte Browserfälle bestanden. Die Anwendung blieb bei dieser Korrektur unverändert.
- Nahaufnahmen ohne erkennbaren Hintergrund bleiben unverändert. Die Serie setzt mit dem nächsten Foto fort. Unbrauchbare oder leere Masken bleiben als Fehler sichtbar. Mit 25 Funktionstests, 42 Angular-Tests und drei Chromium-Fällen einschließlich einer simulierten Nahaufnahme und AXE geprüft.
- Der Hintergrundwechsel kostet 20 Credits pro ausgewähltem Foto, auch bei übersprungenen Nahaufnahmen. Preis vor der Erstellung und im Verbrauch angepasst. Ein Test mit simulierten Buchungen prüft fünf Fotos einschließlich zweier Nahaufnahmen, Cachetreffer und doppelte Anfragen. 26 Funktionstests, 44 Angular-Tests und zehn Chromium-Fälle mit simulierten Antworten einschließlich AXE bestanden.

## 2027-01-02 - Juna - Store-Freigabe für den Einrichtungsdialog geprüft

- Google führt Flipbase 1.14.28 als öffentlich. Der [Link aus dem Dialog](https://chromewebstore.google.com/detail/fagliobkefmlpnlijmlmfajooiiidelb) öffnet den deutschen Eintrag des Anbieters Flipbase mit aktivem „Hinzufügen“.
- Den Einrichtungsdialog mit dem aktuellen Hauptzweig zusammengeführt. Die neueren Kontoeinstellungen für Telefonnummern bleiben erhalten.
- Alle 46 Browserfälle für Konten und Kontokacheln bestanden. Die lokale Einrichtung lief mit simulierten Antworten bei 1440 und 390 Pixeln vollständig im Dialog durch. Keine Installation oder Verbindung eines echten Vinted-Kontos vorgenommen.

## 2027-01-02 - Juna - Bestellübersicht nach der Browserprüfung früher anzeigen

- Mit dem freigegebenen Käuferkonto auf dem Server geprüft. Konto, Inserat und Transaktion gelangen direkt. Beim Aufbau des Entwurfs verlangte Vinted mit HTTP 403 eine Browserprüfung. Der Worker kennzeichnet diesen Rückweg in `Server-Timing` mit `checkout-build-denied`.
- Die Kasse verwendet die geprüfte Antwort des Browsers für eine Vorschau und lädt dieselbe Bestellseite im Hintergrund. Die erste Auswahl wartet auf den Abgleich von Bestellung, Konto und Preis. Die Vorschau gibt keine Zahlung frei. Bei unvollständiger Antwort bleibt die vollständige Prüfung vor der Anzeige erhalten.
- Zwei isolierte Live-Proben mit dem geänderten Kassenablauf ohne Veröffentlichung. Vom Start der Kassenanfrage bis zur Vorschau vergingen 13,88 und 15,61 Sekunden. Bei sofortiger Auswahl erschienen vier Zahlungsarten nach weiteren 5,50 und sieben Abholstellen nach weiteren 7,98 Sekunden. Keine Zahlung. Die Laufzeit ab dem Klick in der veröffentlichten Oberfläche steht noch aus.

## 2027-01-02 - Juna - Updates der Browser-Erweiterung automatisch einreichen

- Das Dienstkonto ist im Chrome Web Store verknüpft. GitHub erhält über Google Cloud nur für den Veröffentlichungsauftrag auf dem Hauptzweig ein kurzlebiges Token. Paketbau und Tests laufen getrennt.
- Der PR prüft die Version der Erweiterung. Nach erfolgreichen Pflichtprüfungen reicht GitHub nur neue Pakete ein. Laufende Prüfungen bleiben erhalten. Google entscheidet über die Freigabe.
- Paket, Versionsvergleich, Upload, verzögerte Antworten und Fehlermeldungen mit simulierten Store-Antworten geprüft. Die echte Anmeldung aus GitHub ist erst auf `master` möglich.
- Vorabcheck bestanden (276 bestanden, 4 übersprungen). 424 Paket- und Erweiterungstests bestanden, das ZIP war bytegleich mit der Einreichung. Von sechs Fehlern im vollständigen Workflow-Testlauf bestanden fünf unter Linux. Auch dort fehlt auf dem unveränderten Hauptzweig die Registrierung der Vinted-Adresse `/api/v2/purchases/checkout/build`.

## 2027-01-02 - Juna - Flipbase für Deutschland beim Chrome Web Store eingereicht

- Das bestätigte Händlerprofil zeigt die Geschäftsnummer. Im Store stehen die unterstützten Marktplatzseiten. Google kann die Installation ohne Anmeldung prüfen. Benutzername und Passwort blieben leer.
- Paket 1.14.28 aus `fb15833d5` gebaut. Nach Ergänzung fehlender Testdateien in der isolierten Kopie bestanden alle 422 ausgewählten Tests. Den Installationshinweis im ZIP mit simulierter Erweiterungslaufzeit geprüft, ohne echtes Marktplatzkonto.
- Google bestätigte den Eingang. Die Veröffentlichung nach bestandener Prüfung ist aktiviert. Den Einrichtungsdialog erst nach Freigabe und Prüfung des Store-Links ausliefern, danach die Testanleitung anpassen.

## 2027-01-02 - Juna - Vinted-Kasse direkt vorbereiten

- Konto und Inserat werden parallel geprüft. Der Host bereitet nur für die gewählte Kombination aus Konto, Artikel, Verkäufer und Preis einen Entwurf vor. Die direkte Übersicht kann keine Zahlung auslösen. Bei der Auswahl übernimmt der Browser dieselbe Bestellung. Unklare Schreibversuche werden nicht wiederholt.
- Bei Vinted mit dem freigegebenen Konto einen Paketshop bestätigt (2,19 s für die Aktualisierung), Google Pay ausgewählt und wieder PayPal angeklickt. Keine Zahlung. Die Zahlungsarten blieben aufgeklappt. Der Worker liest in diesem Fall das markierte Optionsfeld.
- Die bisherige Flipbase-Kasse brauchte vom ersten erfassten Statusabruf bis zur Antwort mindestens 25,61 s, davon 16,11 s für die Kassenanfrage. Das Guthaben deckte den Betrag. Beim Wechsel zur Abholung konnte Flipbase die Auswahl nicht bestätigen. „Wähle eine Abholstelle“ wird nun als fehlende Auswahl erkannt.
- Lokal die Direktanfragen, Berechtigungen, Abbrüche und den Wechsel zum isolierten Firefox mit Testantworten geprüft, auch bei vollständigem Guthaben. Der neue Worker kennzeichnet Dauer und Abrufweg in `Server-Timing`. Die Live-Messung in Flipbase setzt die Veröffentlichung von Worker, Broker und Sitzungsabbild voraus.

## 2027-01-02 - Juna - Direktabruf der Vinted-Kasse untersuchen

- [Laufzeiten, Vinted-Antworten und Grenzen des Direktabrufs](research/2027-01-02-vinted-direct-checkout.md) dokumentiert. Die produktive Flipbase-Kasse brauchte 18,40 s. Bei Vinted stimmten alle sechs Beträge aus Entwurf, Aktualisierung und sichtbarer Kasse überein. Keine Zahlung ausgelöst.
- 47 Worker- und Browserfälle sowie vier lokale Proben bestanden. Der bestehende Direktabruf lehnt die Kassenwege vor dem Netzwerkzugriff ab. Ein Live-Test der serverseitigen Vorbereitung ohne Browser bleibt offen. Keine Funktionsänderung.

## 2027-01-02 - Juna - Überholte Worker-Auslieferung wieder nachholbar

- Nach dem KI-Studiolicht überholte ein weiterer Merge die Auslieferung des Marketplace-Workers. Der vorgesehene Auftrag „deploy-existing“ scheiterte, weil neuere Versionen des GitHub-Programms Protokolle mit Farbzeichen verweigern. Das Release-Skript lädt das Protokoll jetzt direkt von GitHub. Die Anmeldung geht dabei nicht an den Speicherlink.
- Der Worker wurde mit Freigabe über den regulären Auftrag „release“ ausgerollt und auf dem Server bestätigt.
- Geprüft: Tests für Farbzeichen, fehlende Anmeldung, Fehlantworten und Größenbegrenzung. Die Vorprüfung fand für den gescheiterten Auftrag lesend alle drei Abbilder. Ein echter Rollout über „deploy-existing“ steht noch aus.

## 2027-01-02 - Juna - Freigabe und Nachprüfung der Vinted-Kasse vorbereiten

- Den aktuellen Hauptzweig übernommen und die beiden Einträge zur Kasse neben dem Eintrag zu den Kontofiltern erhalten. Der lokale Entwicklungscheck und die gezielten Worker-Tests decken den Bestellentwurf ab. Der abschließende Live-Test erfolgt nach der Veröffentlichung ohne Zahlungsabschluss.

## 2027-01-02 - Juna - Auswahl in der Vinted-Kasse abgleichen und Startseite überspringen

- Vor der Korrektur dauerte der Sitzungsstart in zwei Live-Messungen 8,0 und 9,7 Sekunden, die anschließende Kassenanfrage 13,2 und 14,6 Sekunden. Die erneute Wahl derselben Abholstelle führte zu einem vermeintlichen Sitzungsablauf. Hauslieferung und ursprünglichen Dienst anschließend wiederhergestellt.
- Die an Konto und Artikel gebundene Kasse lädt direkt das Inserat. Die Kontoprüfung läuft parallel zum Laden der Bedienelemente. Versanddienst, Lieferart, Preis und Zahlungsart werden mit der Auswahl abgeglichen. Bei ausbleibender Bestätigung liest der Worker dieselbe Bestellung einmal neu. Er wiederholt keinen Klick auf „Kaufen“ oder „Zahlen“.
- Den veralteten Versandstand im isolierten Firefox nachgestellt. Verzögerte Preis- und Zahlungsänderungen sowie die erneute Wahl einer Abholstelle mit nachgestellten Vinted-Seiten geprüft. Die Live-Nachprüfung der Korrektur setzt die Veröffentlichung von Anwendung und Marketplace-Worker voraus. Keine Live-Zahlung.

## 2027-01-02 - Juna - Versand und Zahlungsart in der Vinted-Kasse live geprüft

- In Flipbase mit dem freigegebenen Konto zwei Inserate bis zur Bestellübersicht geprüft. Die Kasse öffnete sich bei beiden. Bei vollständiger Deckung durch das Guthaben blieb die Zahlungsart gesperrt.
- Beim Wechsel zwischen DHL Päckchen und DHL Paket fehlte anschließend der Versanddienst und der alte Preis blieb stehen. Beim Wechsel zwischen PayPal und Google Pay zeigte Flipbase jeweils „Bankkarte“ an. „Zahlen“ blieb dabei aktiv. Erst nach erneutem Öffnen zeigte die Kasse die gewählte Option korrekt an. Bei weiteren Auswahlversuchen lief die Sitzung zweimal ab.
- Ursprünglichen Versanddienst und Zahlungsart nach erneutem Öffnen bestätigt und die Feedansicht wiederhergestellt. Keine Bestellung oder Zahlung ausgelöst. Die Auswahl einer konkreten Abholstelle und der Zahlungsabschluss blieben ungeprüft. Keine Änderung am Anwendungscode.

## 2027-01-02 - Juna - Gesperrte Vinted-Konten in allen Kontofiltern

- Unter „Alle Konten“ steht das rote „Gesperrt“ jetzt auch in Übersicht, Bewertungen, Verlauf, Verkäufen, Entwürfen, Statistik und Versandscheinen sowie im Vinted-Filter im Versand. Alle zehn Filter verwenden dieselbe Kennzeichnung. Die Konten bleiben auswählbar.
- In Chromium mit Testkonten alle zehn Menüs geöffnet, das gesperrte Konto ausgewählt und zu „Alle Konten“ zurückgewechselt. Tastatur, Touch-Emulation, Hell/Dunkel und AXE an den Filtern sowie zehn bestehende Browserfälle und 71 Tests zur Prüfauswahl bestanden. Kein Test auf einem echten Handy.

## 2027-01-01 - Juna - Gesperrte Vinted-Konten im Postfach erkennen

- Unter „Alle Konten“ zeigt das Postfach hinter gesperrten Konten dasselbe rote „Gesperrt“ wie der Kleiderschrank. Beide Auswahlmenüs lassen gleich viel Platz für den Namen und das Schild. Die Konten bleiben auswählbar.
- Den fehlenden Hinweis im Komponententest nachgestellt. Mit lokalen und Cloud-Testkonten in Chromium das geöffnete Menü, den Kontowechsel und die Rückkehr zu „Alle Konten“ geprüft. Neun Browserfälle einschließlich Tastatur, Touch-Emulation, Hell/Dunkel und AXE bestanden. Kein Test auf einem echten Handy.
- Der lokale Vorabcheck mit Angular-Bau und die 71 Tests zur Prüfauswahl bestanden.

## 2027-01-01 - Juna - KI-Studiolicht und KI-Bilder beim Bearbeiten

- „Farben angleichen“ per Umrechnung entfällt. Auf Nutzerwunsch ersetzt es das „KI-Studiolicht“ mit eigenem Bereich und 10 Credits je Foto. Die Bild-KI entwirft nur die Beleuchtung, Flipbase überträgt sie auf das Originalfoto. So kann die KI weder Artikel noch Schrift oder Muster verändern. Ein Referenzfoto ist freiwillig.
- Ein KI-Tragebild ging beim Bearbeiten eines veröffentlichten Inserats beim Zurückgehen verloren. Es lässt sich jetzt als zusätzliches Foto übernehmen und wird beim Speichern zu Vinted hochgeladen. KI-Hintergrund und Studiolicht ersetzen das jeweilige Foto.
- Jedes fertige KI-Bild liegt sofort in der Mediathek. Vor dem Verlassen mit offenem Ergebnis fragt das Studio nach. Die Bereiche stehen in voller Breite unter dem Titel.
- Geprüft mit App-, Worker-, Edge-Function- und Datenbanktests, Schemaabgleich sowie Browserfällen auf Handy und Desktop in Hell und Dunkel samt AXE. Die Antworten der Bild-KI und die Vinted-Seiten waren nachgestellt. Ein echtes Foto mit der Bild-KI und ein echtes Vinted-Inserat stehen noch aus. Der Marketplace-Worker muss ausgerollt werden.
- Ein KI-Legebild folgt später.

## 2027-01-01 - Juna - Fotos und Artikeldetails beim Optimieren erneut prüfen

- Der Vinted-Editor schickt beim Optimieren auch bei ausgefüllten Feldern alle vorhandenen Originalfotos (bis zu 20) und die Artikelangaben zur Prüfung. Eindeutige Korrekturen aus dem Artikelhinweis haben Vorrang. Mit Fotos gilt der bestehende Tarif für Bildanfragen.
- Die Vorschau zeigt bisherige und vorgeschlagene Details einzeln. Wird die Kategorie abgewählt, gelten wieder die Auswahlwerte der bisherigen Kategorie. Die erste Vervollständigung und reine Textbearbeitung behalten ihren bisherigen Umfang.
- Lokaler Vorabcheck mit Bau, Prüfauswahl, Docker-Kontext, 36 Deno-Tests und sieben Chromium-Fälle bestanden. Drei Unix-Prozesstests unter Windows übersprungen. Mit simulierten KI-Antworten vom Foto über zwei KI-Aufrufe bis zum gespeicherten Testentwurf mit korrigierter Kategorie und Farbe, abgewähltem Zustand und AXE geprüft. Keine Live-KI und keine Veröffentlichung.

## 2027-01-01 - Juna - Artikelhinweise bei der Vinted-Optimierung geprüft

- Beim Erstellen kann die KI leere Artikeldetails ergänzen. Bereits gesetzte Werte haben auch dann Vorrang, wenn der Artikelhinweis sie ausdrücklich korrigiert. Sind Kategorie, Marke, Größe, Zustand, Farbe und Material gefüllt, schickt der Editor beim Optimieren keine Fotos mehr mit.
- Die Anfrage und die Auswertung mit einer simulierten KI-Antwort lokal geprüft. „Daunenjacke“ gelangte in den Titel, die gesetzte Kategorie „Steppjacken“ und die Farbe „Schwarz“ blieben bestehen. Bei leeren Feldern wurde „Weiß“ übernommen. Für „Daunenjacken“ reichte der Singular im Hinweis ohne Foto nicht aus, mit Bilddaten wurde die Kategorie übernommen.
- Nur Analyse. Keine Live-Anfrage und keine Änderung am Inserat. Die Ursache der ursprünglichen Bilderkennung bleibt offen.

## 2027-01-01 - Juna - Beträge der Vinted-Kasse einzeln prüfen

- Vinted blendet den Hilfetext zwischen Gebührenlabel und Betrag über die Deckkraft aus. Die bisherige Textauswertung las ihn mit und brach deshalb die Vorbereitung der Kasse ab. Der Worker liest Artikel, Gebühr, Versand, Zwischensumme, Guthabenabzug und Restbetrag über die von Vinted gekennzeichneten Felder. Bei älteren Ansichten ignoriert er ausgeblendete Texte und Tooltips.
- In Brave die bestehende Übersicht ohne Zahlung geprüft. Mit der anonymisierten Seitenstruktur im isolierten Firefox den Fehler reproduziert und durch Weglassen nur des Hinweises eingegrenzt. Nach der Korrektur lief die Vorbereitung in beiden Varianten durch. Geänderte Versandkosten vor der Bestätigung, unplausible Summen und ungültige Beträge bleiben gesperrt. Kein Kauf und kein Test des geänderten Workers im Livebetrieb.

## 2027-01-01 - Juna - Gesperrte Vinted-Konten im Kleiderschrank erkennen

- Unter „Alle Konten“ steht im Dropdown und in der mobilen Auswahl ein kleines rotes „Gesperrt“ hinter dem Kontonamen. Im geschlossenen Filter behält der Name seine Breite. Die Auswahl und das Einblenden gesperrter Inserate funktionieren wie bisher.
- Eine ausstehende Kontoprüfung oder ein getrenntes Konto erhält kein Schild. Beim Schalter für gesperrte Konten können Screenreader jetzt auch die Anzahl vorlesen.
- Der lokale Vorabcheck und die Tests zur Prüfauswahl bestanden. In Chromium mit Testkonten bei 320, 390 und 1440 Pixeln in Hell und Dunkel geprüft, einschließlich Kontowechsel, Tastatur, Touch und AXE. Kein Test auf einem echten Handy.

## 2027-01-01 - Juna - Käuferangebote im Hintergrund und Vinted-Kasse

- Angebotsdialog im Sniper und im Käuferchat beim Start schließen, laufenden Versand anzeigen und den Abgleich erst nach Bestätigung auslösen. Eine synchronisierte Ablehnung löst auch ohne neue Chatnachricht einmalig eine Meldung aus. Der Erstimport bleibt still.
- „Zur Kasse“ trennt die Vorbereitung von der Zahlung. Vorbereitungsfehler bleiben nach dem Browserstopp unterscheidbar. Die Übersicht berücksichtigt nachgeladene Bestelldaten und direkt nebeneinander stehende Beträge. Hauptbild und Vorschauen folgen dem Fotoformat.
- Den falschen Sitzungsfehler im Broker und das Laden der Preisübersicht in Firefox nachgestellt. Statuswechsel und Doppelschutz über den Datenbankimport, Schema und Migration im Abgleich geprüft. Die Vinted-Kasse in Brave ohne Zahlung geöffnet. Kein reales Angebot und kein Kauf. Der konkrete Fehler des früheren Liveversuchs bleibt offen. Pre-Fire und Verkäuferland in der Machbarkeitsanalyse eingeordnet.

## 2027-01-01 - Juna - Langsame Worker-Browsergruppe in der CI aufgeteilt

- Die Gruppe 1/4 der Worker-Browsertests wurde nach 15 Minuten abgebrochen, obwohl alle 58 Tests bestanden waren. Ursache war eine einzelne Testdatei mit rund 850 Sekunden Laufzeit, die intern nacheinander läuft. Sie ist jetzt fachlich in fünf Dateien geteilt: Veröffentlichen, Relist, Bestätigung, Speicherantwort und getrennter Tab.
- Die Gewichte der Gruppen beruhen auf gemessenen CI-Zeiten. Ein Vertragstest meldet ungleiche Gruppen und Gewichte ohne Testdatei.
- Geprüft: alle 39 Testfälle vorher und nachher vorhanden und lokal grün.

## 2027-01-01 - Juna - Fotofarben angleichen und Optik beim Bearbeiten

- Die Belichtungsautomatik des Handys färbt Fotos desselben Artikels unterschiedlich. Im Reiter „Optik“ gleicht „Farben angleichen“ Farbton und Helligkeit an ein Referenzfoto an, mit Vorher-/Nachher-Ansicht und Auswahl je Foto. Die Berechnung läuft im Browser ohne KI-Dienst und Credits. Neuer Regler „Tönung“ für grünliche und rötliche Fotos.
- Der Reiter „Optik“ fehlte beim Bearbeiten veröffentlichter Inserate absichtlich, weil nur Zuschnitte gespeichert werden konnten. Jetzt lassen sich dort auch Farben, Filter, Rahmen und Größe speichern. Originale bleiben unverändert, nur die Ausgabe für Vinted ändert sich.
- Die Prüfung auf Bearbeitungen übersah Anpassungen einzelner Fotos. Dadurch blieb „Zurücksetzen“ für die Reihe gesperrt.
- Geprüft mit App-, Worker-, Erweiterungs- und Datenbanktests, Schemaabgleich sowie Browserfällen auf Handy und Desktop mit nachgestellten Fotos. Mit echten Handyfotos und einem echten Vinted-Inserat noch nicht geprüft. Der Marketplace-Worker muss ausgerollt und die Erweiterung auf 1.14.28 aktualisiert werden.
- Ein KI-Legebild für faltige Artikel ist gewünscht und folgt später.

## 2027-01-01 - Juna - Vinted-Angebotsbutton und Käuferschutz beim Verhandeln

- Im angemeldeten Vinted-Dialog wechselte „bieten“ nach der Auswahl zu „4,50 € bieten“. Die bisherige Erkennung brach dann vor dem Versand ab. Flipbase prüft jetzt auch den Betrag auf dem Button. Bei einem Abbruch unterscheidet es die Preisgrenzen, das Öffnen des Dialogs, den Chat und die Preisbestätigung.
- Beim Öffnen und bei unverändertem Artikelpreis nutzt die Vorschau den bekannten Gesamtbetrag. Bei geändertem Preis fragt sie Vinted im gewählten Konto nach dem Käuferschutz. Ohne passende Antwort entfällt die bisherige Schätzung. Die Abfrage legt keinen Chat an und sendet nichts.
- Vinted zeigte für den 5-€-Artikel zunächst 5,95 € und für 4,50 € dann 5,43 € inklusive Gebühr. Den früheren Abbruch im isolierten Firefox reproduziert und den einmaligen Versand samt Bestätigung im Chat mit nachgestellten Antworten geprüft. Direktabruf, Kontobindung, Preiswechsel, Sniper und Postfach mit Testdaten geprüft, einschließlich Handy, Desktop und AXE. Kein echtes Angebot, keine Nachricht und kein Kauf. Die neue Preisabfrage aus dem Worker ist noch nicht mit einem echten Konto bestätigt.

## 2027-01-01 - Juna - Telefonnummern der Vinted-Konten verschlüsselt speichern

- Die bisherige Zugriffsbeschränkung ließ die Nummern in der Tabelle als Klartext stehen. Die Migration verschlüsselt alle bestehenden Einträge in derselben Transaktion. Neue und geänderte Nummern werden vor dem Speichern verschlüsselt. Der zufällige Schlüssel liegt in Supabase Vault.
- Die bisherige Schnittstelle bleibt über eine Ansicht erhalten. Nur der jeweilige Inhaber bekommt die Nummer entschlüsselt. Die Oberfläche bleibt unverändert. Berechtigte Datenbankadministratoren mit Zugriff auf Vault können die Daten weiterhin entschlüsseln.
- Die Umstellung mit zwei Testnummern einschließlich Vorwahl und führender Null in isolierter Supabase geprüft. Über PostgREST die bisherigen Lese- und Schreibwege sowie den Fremdzugriff getestet. Die produktive Umstellung erfolgt erst mit dem Release. Ältere Sicherungen bleiben unverändert.

## 2027-01-01 - Juna - Preisfeld im Vinted-Angebot rechts ausrichten

- „Dein Preis“ steht rechts über den Beträgen. Der Maximalrabatt bleibt links als Textbutton ohne gelbe Fläche bedienbar, auch nach der Auswahl.
- In vier Browserfällen auf Handy und Desktop im hellen und dunklen Modus die Ausrichtung, den übernommenen Mindestpreis, die Fehleranzeige und AXE geprüft. Der Versand war simuliert.

## 2027-01-01 - Juna - Vinted-Angebote und Markieren über den Dialogrand

- Vinteds Angebotsknopf heißt im geprüften Konto „bieten“. Der Worker erwartete „Bieten“ und meldete selbst bei fehlgeschlagenen Vorprüfungen einen nicht verfügbaren Artikel. Er wartet nun im richtigen Angebotsdialog auf die freigegebene Aktion und unterscheidet blockierte Artikel, abgebrochene Vorbereitung und unklaren Versand. Keine automatische Wiederholung.
- Beim Kontowechsel bleiben Fotos und Verkäuferprofil sichtbar. Versand, Limit und Aktionen richten sich ausschließlich nach dem neu geprüften Konto. Der Maximalrabatt übernimmt Vinteds Mindestbetrag centgenau. Das Preisfeld ist schmaler, der Versand zeigt Fortschritt und erst nach Bestätigung einen grünen Haken.
- Die gemeinsame Dialogsteuerung unterscheidet Markieren über den Rand von einem Klick auf den Hintergrund. Beide Fehler vor der Korrektur reproduziert. Anbieterablauf mit isoliertem Firefox und nachgestellten Antworten, Sniper und Postfach mit Maus, Touch und AXE geprüft. Den echten Vinted-Dialog ohne Versand angesehen. Keine echten Angebote oder Nachrichten gesendet und nichts gekauft.

## 2027-01-01 - Juna - Private Telefonnummer je Vinted-Konto hinterlegen

- Im angemeldeten Konto liefert der Profilabruf nur den Bestätigungsstatus. Die Account-Einstellungen beziehen die maskierte Nummer über einen separaten Lesezugriff. Eine vollständige Anmeldenummer war darüber nicht verfügbar. Versandangaben sind kein verlässlicher Ersatz.
- Inhaber können in der Übersicht, den Kontodetails und den Kontoeinstellungen eine Nummer hinzufügen, ändern oder durch Leeren und Speichern entfernen. Sie bleibt getrennt vom geteilten Profil und vom Vinted-Abgleich. Beim Entfernen der Kontoverbindung wird die Nummer gelöscht.
- Profil und Einstellungen bei Vinted nur lesend geprüft. Migration, Schemaabgleich und Zugriffsrechte in einer isolierten Datenbank geprüft. Mit Testdaten auf Handy- und Desktopbreite Eingabe, Speicherfehler, Bearbeitung, Entfernen, Fokus und Barrierefreiheit geprüft. Bei den Tests zur Kontoerstellung die dekorativen Logos vom Browserbild unterschieden und die Wartezeit an die simulierte Anmeldebestätigung angepasst. Die produktive Freigabe steht aus.

## 2027-01-01 - Juna - Offene Sniper-Dialoge beim Aktualisieren erhalten

- Eine erneuerte Anmeldung desselben Nutzers entfernte den Feed samt Dialog. Der Feed reagiert jetzt nur auf einen tatsächlichen Wechsel von Nutzer oder Arbeitsbereich. Neue Antworten zum selben Konto und Artikel erhalten den Entwurf beim Verhandeln und Schreiben. Ein Kontowechsel verwirft ihn weiterhin.
- Artikeldetails, Kaufwahl und Kasse zeigen während des ersten Abrufs eine mittige Ladeanzeige. Die Kaufwahl verwendet dieselbe Verkäuferansicht mit Bild, Sternen und Bewertungen wie die Details.
- Der Kaufknopf kann sichtbar sein, bevor er auf Klicks reagiert. Der Worker berücksichtigt den Abruf der Preisoptionen für den gewählten Artikel, prüft das Konto erneut und klickt einmal. Preisübersicht und Identität laden parallel. Bei vollständiger Zahlung aus dem Guthaben ist die Auskunft zur Zahlungsmethode keine Auswahl. Fehler beim Öffnen, bei der Identität und der Preisprüfung sind getrennt erkennbar.
- Feed-Rücksetzung und verfrühten Klick vor der Korrektur reproduziert. Angular- und Worker-Tests, isolierte Firefox-Kasse, Handy und Desktop mit nachgestellten Daten und AXE geprüft. Die echte Vinted-Kasse bis zur Preisübersicht angesehen. Keine Zahlung, kein Angebot und keine Nachricht ausgelöst. Die Ursache des konkreten Live-Abbruchs war im Serverprotokoll nicht ausgewiesen. Die korrigierte Cloud-Kasse ist noch nicht produktiv geprüft.

## 2027-01-01 - Juna - Erreichbare Kontaktadresse in Rechtstexten und Vertragsmails

- Website, Musterformular und Vertragsmails nannten `kontakt@flipbase.de`. Dieses Postfach ist beim Mailanbieter nicht angelegt. Alle Stellen nennen jetzt `hello@flipbase.de`, auch die Rückfalladresse für eingehende Kündigungen und Widerrufe sowie die Store-Angaben.
- Impressum, AGB und Widerrufsbelehrung tragen den Stand 1. Januar 2027. Die Fassung für die Zustimmung bleibt bei `2026-12-12`, weil sich nur die Kontaktadresse geändert hat.
- Bereits verschickte Vertragsmails enthalten weiterhin die alte Adresse.

## 2027-01-01 - Juna - Direktabruf, Kaufwahl und Kasse im Vinted Sniper

- Für jedes geöffnete Inserat startete bisher ein Cloud-Browser. Die Vorschau liest jetzt zuerst direkt im bestätigten Konto, verwirft fremde Identitäten und speichert erfolgreiche Details für 30 Sekunden im Arbeitsspeicher. Bei einem Fehler kann der bisherige Leser übernehmen. Bei einer Anfragesperre bleibt die Pause erhalten. Der Discord-Bot ergänzt Treffer mit Abstand, ein zweiter Bot für den gesamten Feed entfällt.
- „Kaufen“ zeigt Artikel, Preis, Konto und die Wahl zwischen Verhandeln und Sofortkauf. Die Kasse verwendet Flipbase-Felder für Versand, Abholstelle und Zahlungsart. Der isolierte Worker bedient das Anbieterformular im Hintergrund. Vor der einmaligen Zahlung werden Inhaber, Konto, Artikel und Bestellsumme einschließlich Guthaben geprüft. Eine unbestätigte Belastung löst keine Wiederholung aus.
- Die echte Kassenvorschau mit Hauslieferung und Abholstellen geprüft und die Versandwahl wiederhergestellt. Keine echte Zahlung, Nachricht oder Angebot ausgelöst. Öffentliche Artikelseite mit simulierten Kontodaten, isolierte Firefox-Kasse mit nachgestellten Anbieterdaten, Berechtigungsfälle sowie Handy und Desktop mit AXE geprüft. Live-Laufzeit im Cloud-Konto und externe Zahlungsfreigaben bleiben offen.

## 2027-01-01 - Juna - Lokales Vinted-Konto in einem Dialog einrichten

- Der Dialog „Konto hinzufügen“ führt jetzt durch Installation, Erkennung und Verbindung. Nach der Rückkehr aus dem Chrome Web Store lädt Flipbase einmal selbst neu und macht an derselben Stelle weiter, weil Chrome eine neue Erweiterung nicht in offene Seiten einbindet.
- Das Konto entsteht erst, wenn die Erweiterung das angemeldete Vinted-Konto gelesen hat. Statt drei Klicks auf einer eigenen Seite genügt „Konto verbinden“ samt Bestätigung im Fenster der Erweiterung. Danach folgt die Übernahme der Daten von selbst.
- Die Kontoseite nutzt für abgelaufene Freigaben denselben Baustein. Die lange Einrichtungsseite und die Entwicklermodus-Anleitungen sind entfallen, `/marketplaces/vinted/setup` leitet zu den Konten weiter. Auch die Kleinanzeigen-Hilfe verlinkt den Store.
- Ein Kontowechsel bricht die allgemeine Statusabfrage der Erweiterung nicht mehr ab. Vorher erschien beim Anlegen die Meldung „geschlossen oder gewechselt“.
- Der vollständige Ablauf ohne vorhandenes Konto bestand im Browser mit nachgebauter Erweiterung am Desktop und bei 390 px einschließlich AXE. Kein Test mit der Erweiterung aus dem Store und einem echten Vinted-Konto.
- Offen: Der Store-Link funktioniert erst nach der Freigabe durch Google, deshalb vorher nicht ausliefern. Die Freigabe gilt weiterhin 24 Stunden ohne automatische Verlängerung. Die Testanleitung für die Prüfer ist in der Dokumentation angepasst, im Dashboard noch nicht.

## 2027-01-01 - Juna - Vinted-Inserate wieder vollständig laden und die Kasse direkt öffnen

- Die beiden beobachteten Kontositzungen endeten laut Serverprotokoll sauber. Ein erneuter Stopp verdeckte den Lesefehler. Der bisherige Leser brach bei aktuellen öffentlichen Inseraten an wiederverwendeten Stream-Kennungen ab und erkannte Kategoriekennungen als Text nicht.
- Der Leser trennt Next-Streams von Artikeldaten und prüft das zugehörige Verkäuferprofil direkt auf der Seite. Ohne gespeicherte Auswahl ist das erste Konto vorbelegt. Foto und Titel zeigen die Details. „Verhandeln“ öffnet die Preiswahl und „Kaufen“ öffnet die Vinted-Kasse ohne konkurrierende Lesesitzung.
- Drei aktuelle öffentliche Artikeldokumente mit simulierter Identität im isolierten Leser geprüft. Alle lieferten Profil, Bewertung und drei bis vier Fotos. In Firefox den Kaufklick vor der Weiterleitung abgefangen. Keine echte Kasse, Zahlung, Nachricht oder Angebot ausgelöst.
- Sieben Browserfälle zum Feed, zusätzliche Desktop- und Handyabläufe mit AXE, 70 Angular- und 54 Worker-Tests sowie den Firefox-Fall zum Lesen verkaufter Artikel geprüft. Der erste Aufruf der angemeldeten Kasse nach Veröffentlichung bleibt offen.

## 2027-01-01 - Juna - Paket und Angaben für den Chrome Web Store

- Ein Supportfall zeigte: Die App beschreibt die Installation der Erweiterung, bietet aber keinen Download. Der Einrichtungsablauf steht an vier Stellen, legt das Konto vor der Installation an und erkennt die Erweiterung erst nach dem Neuladen.
- `npm run extension:package` baut das Store-Paket ohne Adressen der lokalen Entwicklung. Version 1.14.27 heißt „Flipbase“ und verzichtet auf die ungenutzte Berechtigung `activeTab`.
- Store-Texte, Begründungen und Bilder liegen unter `docs/browser-extension-store`. Die Datenschutzerklärung nennt jetzt die Kleinanzeigen-Daten der Erweiterung und die eingeschränkte Nutzung.
- 429 Tests der Erweiterung bestanden. Das fertige Paket in Chromium geladen: Flipbase erkennt es, auf Vinted erscheint das Logo. Kein Test mit einem echten Vinted-Konto.
- Der Entwurf ist im Chrome Web Store angelegt (ID `fagliobkefmlpnlijmlmfajooiiidelb`) und vollständig ausgefüllt, aber nicht eingereicht. Beim Abgleich mit dem Code kamen Ort und Kaufstatus mit Preisen als gemeldete Datenarten dazu, auch in der Datenschutzerklärung.
- Offen: Zusicherungen zur Datennutzung, bestätigte Kontakt-E-Mail, Testkonto für die Prüfer und Einreichung durch den Betreiber, danach der neue Einrichtungsablauf in einem Dialog und die automatische Verlängerung der Vinted-Freigabe.

## 2027-01-01 - Juna - Zugängliche Vinted-Karten und Jahreswechsel im Rechnungstest für PR #1121

- Die vollständige CI für den Vinted Sniper hat den Jahreswechsel im Rechnungstest aufgedeckt. Bei der lokalen Wiederholung erzeugte der Dienst ebenfalls eine Nummer mit 2027 für den Testverkauf von 2026.
- Der Test setzt das Datum nur für diesen Fall auf den Verkaufstag. Die Prüfung der Nummer mit 2026 und die produktive Vergabe bleiben unverändert. Alle elf Rechnungstests bestanden danach lokal.
- AXE meldete im Kontenwechsel einen fehlenden sichtbaren Status im zugänglichen Namen der Verkaufsaktion. Kauf- und Verkaufskarten übernehmen jetzt ihre sichtbaren Angaben direkt in den Namen der Detailaktion.
- Im Verkaufsfenster stimmt der Name des Chatlinks mit dem sichtbaren Text überein. Die Galerieauswahl erfasst den neuen Einsatz bei Verkäufen. Der Browserfall öffnet das Fenster und prüft Foto, Chatlink und Barrierefreiheit.
- Vier Browserfälle zu Kontowechsel und Verkäufen sowie acht Abläufe mit Beispieldaten inklusive AXE auf Handy und Desktop bestanden. Die Galerieauswahl, 71 Tests zur Testauswahl und das Suite-Audit bestanden ebenfalls. Keine echte Nachricht, kein Angebot und keine Zahlung ausgelöst.

## 2026-12-31 - Juna - Direkt aus dem Sniper und dem Käuferchat verhandeln

- Im Feed stehen beide Preise beim einzeiligen Titel. Die Liste zeigt größere Bilder. Größen sind in einem gemeinsamen Auswahlfeld gebündelt. Die Detailansicht zeigt die kompakte Kontowahl und das Verkäuferprofil. Käufe und Verkäufe öffnen rechts die gespeicherten Details.
- Kontoverwalter mit Cloud-Versandfreigabe können bei einzelnen Euro-Artikeln eine Nachricht oder ein Angebot senden. Der Worker prüft vor dem Versand unter anderem Käuferrolle, Gegenpartei, Artikelpreis und Berechtigung. Der Postfachabgleich folgt auf eine Bestätigung. Bei unklarem Ausgang findet kein automatischer Neuversand statt.
- Mit Beispieldaten 23 Ansichten einschließlich AXE und des Käuferchats vor und nach dem Angebot geprüft. Dazu 26 Browserfälle zu Feed, Postfach und Vinted-Ansichten, gezielte Angular-Tests, 273 Worker-Tests einschließlich Profilimport, Worker-Bau, Docker-Kontext und den gemeinsamen Vertrag geprüft. Keine echten Nachrichten, Angebote oder Zahlungen. Der Live-Erstversand und der zeitliche Abstand bis zum Import bleiben offen. Für den Worker ist der separate Marketplace-Release nötig.

## 2026-12-31 - Juna - Sniper-Fotos, Verhandlung und Übernahme von Vinted-Käufen nachgebessert

- Kleinere Preisschilder und Aktionen unter oder neben dem Foto schaffen auf dem Handy Platz. Die Filter zeigen Preisgrenzen nebeneinander und markierte Größen. In den Details stehen die Vorschaubilder links, die Sterne sind gelb. „Veröffentlicht“ erscheint nur mit einer Angabe von Vinted.
- Die Verhandlung zeigt den Käuferschutz und die Summe ohne Versand. Die Schätzung für geänderte Europreise ist gekennzeichnet. Die Kaufübersicht zeigt vollständige Fotos im Raster. Ein bestätigter Einkauf übernimmt den Verkäufer, die Transaktions- oder Bestell-ID und alle Artikel-IDs. Bei laufenden Bestellungen ist eine eindeutig zugeordnete Abbuchung erforderlich.
- 14 Ansichten mit Beispieldaten am Desktop und auf dem Handy einschließlich Bildwechsel, Preisgrenze, stabiler Aktionen und AXE geprüft. Angular- und Worker-Tests, Worker-Bau sowie Docker-Kontext geprüft. Offen bleibt, wann Vinted die Abbuchung in laufenden Bestellungen liefert. Keine echten Angebote oder Käufe ausgelöst.

## 2026-12-31 - Juna - Käuferfunktionen und mobile Übersicht im Vinted Sniper

- [Machbarkeitsanalyse](research/2026-12-31-vinted-sniper-buyer-flow.md) zu Kartenkontrast, mobiler Bedienung, Artikeldetails, Kontowahl, Verhandlung, Kauf, Postfach und Kaufhistorie. Ab 768 px nutzen Karten und Feed seit der Änderung vom 27.12. dieselbe Fläche.
- In Brave zwei Preisgrenzen und unterschiedliche Vorschläge geprüft. Die Kasse bis zur Versand- und Zahlungsauswahl angesehen. Sieben Bestellverweise mit den Chats abgeglichen und bei einem früheren Kauf Käuferrolle, Kosten und ein angenommenes eigenes Angebot bestätigt. Kein Angebot gesendet und nichts gekauft.
- Karten getrennt, mobile Bedienelemente verdichtet und Kontowahl pro Nutzer und Arbeitsbereich gespeichert. Der Cloud-Dialog prüft Artikel und Identität, zeigt Preise, Verkäufer, Galerie, Tageskontingent und Anfragesperren. Der Originaldialog von Vinted übernimmt die Bestätigung. Lokale Sitzungen bleiben manuell.
- Neue Kaufansicht mit Chatzuordnung und freiwilliger Übernahme eines abgeschlossenen, bestätigten EUR-Kaufs als Einkauf. Dieselbe Bestell-UUID verhindert doppelte Einkaufsentwürfe. Der Adressabgleich hat zusätzlich einen fehlenden Eintrag für Kategoriemarken aufgedeckt.
- Gezielte Angular- und Worker-Tests, Worker-Bau, Docker-Kontext und 13 Browserfälle mit Testdaten geprüft. Die sechs unter Windows fehlgeschlagenen Workflow-Fälle liefen anschließend mit Linux bzw. gestartetem Docker erfolgreich. Die produktive Anbindung und ein realer Erstversand mit anschließender Postfachsynchronisation sind offen.

## 2026-12-31 - Juna - Artikelbilder, Versandfilter und direkte Bewertungslinks in der Vinted-Glocke

- Die Glocke nutzt für Meldungen aus Chats, Bewertungen und dem Team das eindeutig zugehörige Artikelfoto, sofern es vorliegt. Die Bewertungsmeldung führt zur markierten Bewertung des richtigen Kontos. Nach dem Wechsel in ein anderes Gespräch oder zurück zur Liste lässt sich derselbe Chatlink erneut öffnen.
- Abholbereitschaft, Zustellung und Bestellabschluss sind separat schaltbar. Die Migration übernimmt bisherige Einstellungen und Zeitgrenzen. Die Glocke zeigt die Zahl einmal und verlinkt direkt zu den Vinted-Filtern. Die Bewertungskarten sind getrennt und gefüllte Sterne auch im Chat gelb.
- Geprüft mit lokaler Migration und Schemaabgleich, Datenbankfällen zu Filtern, Rechten, Bildern und Ersatzmeldungen, Worker-Tests und Browserfällen mit Testdaten für Glocke, Chat, Bewertungen und Einstellungen. Keine Änderungen an echten Konten. Neue Zuordnungen aus dem Bewertungsimport kommen mit dem aktualisierten Worker und dem nächsten Profilabgleich.

## 2026-12-31 - Juna - Kategoriesuche mit einem Fokusring und einheitlichem Löschsymbol

- Die geöffnete Kategorieauswahl zeigte gleichzeitig am Auslöser und am Suchfeld einen gelben Ring. Die Suche verwendet jetzt das gemeinsame Suchfeld mit dem Flipbase-X. Der Ring folgt dem Fokus. Das Leeren der Suche erhält Kategorie und Dropdown.
- Den doppelten Rahmen vorab im Browser reproduziert. Danach die Auswahl in der Artikelanlage, im Vinted-Entwurf und beim Bearbeiten mit acht Browserfällen sowie die Komponenten mit 70 Tests geprüft. Nach der Tastaturanpassung die sechs Vinted-Fälle mit lokalen Testdaten erneut erfolgreich geprüft, darunter Tab und Enter am Desktop und Antippen auf dem Handy. Beim lokalen Test der Artikelanlage war die Benachrichtigungsfunktion nicht erreichbar.

## 2026-12-31 - Juna - HTTP-Cache der Marketplace-Browser begrenzen

- Camoucat erhält beim Start eine feste Kapazität von 128 MiB je Profil. Firefox darf ältere HTTP-Einträge selbst verdrängen. Die Änderung berührt weder den Profilpfad noch die Anmeldedaten.
- Der isolierte Sitzungstest lädt 160 MiB vom lokalen Testserver und prüft nach dem Neustart den Cache, das Anmelde-Cookie und einen gespeicherten Entwurf. Ein zweites Profil muss getrennt bleiben.
- Typprüfung, Build und 1.255 Worker-Tests lokal bestanden, neun Tests unter Windows übersprungen. Die Prüfung des echten Sitzungsimages mit Anmeldung, Neustart und Fotoveröffentlichung läuft auf dem Linux-Runner.

## 2026-12-31 - Juna - Vinted-Markenschutz beim Bearbeiten berücksichtigen

- Katalogabgleich und Markensuche speichern `is_hvf` zentral je Marken-ID. Marke und Kategorieauswahl zeigen Einschränkungen an. Bestehende Inserate dürfen die bisherige geschützte Marke in derselben Kategorie behalten. Bei Neuanlage und Relist bleibt die Wahl frei.
- Geprüft mit lokaler Migration, Schemaabgleich, Katalogtests, Markensuche, Worker, Formularen und Browserfällen für Neuanlage und Kategoriewechsel auf Desktop und Mobilgeräten. Keine Änderung an Live-Inseraten.
- Die Daten wachsen mit dem Abgleich und den Suchanfragen. Für den Betrieb müssen Migration, Markensuche, Worker und Webanwendung ausgerollt werden.

## 2026-12-30 - Juna - Markenprüfung beim Vinted-Kategoriewechsel untersucht

- Im bestehenden Brave-Kontotab der Jacke war „Blauer“ (110522) unter Steppjacken (2596) auswählbar. Bei der Vorschau für Daunenjacken (2614) leerte Vinted Marke, Größe und Zustand. Sowohl der Vorschlag als auch der Suchtreffer für „Blauer“ waren deaktiviert. Vinted verweist für bestimmte Marken auf Löschen und erneutes Hochladen. „Blauer USA“ (14545271) war im Test kurz ausgewählt. Der Klick auf „Blauer“ übernahm die ursprüngliche Marke nicht. Testwerte verworfen und die unveränderte Anzeige kontrolliert. Der öffentliche Vinted-Katalog führt „Blauer“ auch unter Daunenjacken.
- Gegenprobe in Brave im Konto #2 Flipbase. Das leere Neuanlageformular übernahm „Blauer“ unter Damen → Daunenjacken. Im bestehenden Inserat gelang der ungespeicherte Wechsel von „Blauer“ zu „Blauer USA“ und zurück unter Steppjacken. Nach dem Wechsel zu Daunenjacken blieb „Blauer“ auch nach der Auswahl von „Blauer USA“ deaktiviert. Beide Formulare ohne Speichern verlassen, Originalanzeige erneut geprüft. Das Verhalten nach dem Speichern ist offen.
- Der Worker kann die Suche überspringen, sobald die Marken-ID im Vorschlag vorkommt. Lokal in Firefox führten eine gesperrte Marke, eine abweichende Beschriftung und ein noch transparenter Treffer gleichermaßen zu `verify brand`. Im simulierten Kategoriewechsel mit gesperrtem Vorschlag öffnete der Worker das Markenfeld zweimal, suchte kein einziges Mal und brach vor dem Speichern ab. Beim verzögert sichtbaren Treffer suchte er zweimal. Die Kontrollprobe speicherte einmal. Die Auftragsabfrage für #968 lieferte keinen Datensatz.
- Die Rückwahl nach dem Speichern von „Blauer USA“ blieb laut Nutzer deaktiviert. Der reguläre Kontoabgleich prüft den Kategoriebaum nach einem Tag und die Felder nach sieben Tagen in Blöcken. Die separate Markensuche liefert nur ID und Name. Ein lokaler Test mit der gemeinsamen Formularlogik bestätigte, dass eine Suchauswahl einen deaktivierten Eintrag wieder freigeben kann. Eine allgemeine Liste der Markenbeschränkungen ist im aktuellen Abgleich nicht enthalten.
- Netzwerkvergleich in Brave nach dem Wechsel auf „Blauer USA“. Bei Damen-Daunenjacken (2614) lieferte `item_upload/brands` in Neuanlage und Bearbeitung für dieselben 50 IDs jeweils denselben Wert für `is_hvf`. Im bestehenden Angebot waren genau die 26 Marken mit `true` deaktiviert, in der Neuanlage keine. Bei 13 Marken wich die Luxuskennzeichnung davon ab. Die bereits gespeicherte Marke und Kategorie sind gesondert zu berücksichtigen. Keine allgemeine Garantie für andere Konten oder Kategorien.
- Über die vorhandene Funktion `searchVintedBrands` die Rohantwort von `/api/v2/brands` geprüft. Ohne Suchwort 12 Marken, bei „Blauer“ 10, jeweils eine Seite mit booleschem `is_hvf`. „Blauer“ lieferte `true`, „Blauer USA“ `false`. Der bestehende Parser verwirft den Wert. Automatische Erfassung bei der Suche und ergänzend über die Kategorieabfragen ist möglich, eine vollständige Markenliste ist damit nicht belegt. Keine Änderungen an Vinted oder der Anwendungslogik.
- Unabhängig davon bestätigt GitHub-Lauf 52845003774 den Abbruch beim Lesen der Protokolle wegen fehlendem `--allow-escape-sequences`. Lokal lehnt gh 2.92.0 die Option ab. Nur Analyse, keine Funktionsänderung.

## 2026-12-30 - Juna - Mobile KI-Aktionen und Prüfung gespeicherter Einkäufe in PR #1115

- Die GitHub-Prüfung meldete bei 320 Pixeln einen Überstand im KI-Band. Mit breiterer Schrift war der lange Aktionstext lokal ebenfalls zu breit. Unter 384 Pixeln erhält die erste Aktion fünf von neun Spalten. Beide behalten ihre bisherige Touchhöhe.
- Der Einkaufstest erwartete mobil noch einen ausgeblendeten Speicherbutton. Er prüft jetzt nach dem Speichern die sichtbare, deaktivierte Aktion und weiterhin die gespeicherten Kosten nach dem Neuladen. Die Desktopprüfung bleibt unverändert.
- Der Linux-Gegenvergleich mit Chromium zeigte bei 320 Pixeln zuvor einen Pixel Überstand. Bei 320, 360 und 390 Pixeln passen nach der Änderung beide Beschriftungen. Sechs Browserfälle sowie alle lokalen Vorabprüfungen mit aufgeteilten Windows-Dateilisten bestanden.
- Ein weiterer GitHub-Lauf zeigte, dass die Installationsbestätigung die neue Breite für kurze Eingaben übernommen hatte. Sie verwendet wieder das mittige Bestätigungsfenster mit seitlichem Abstand.
- Die Android-Bestätigung und fünf Breiten der KI-Fotovorschau bestanden lokal, die zuvor zeitüberschrittene Fotovorschau auch im nächsten GitHub-Lauf. Die Vinted-Prüfung wartet für beide Schaltzustände auf die Speicherantwort und den wieder bedienbaren Schalter. Sechs Browserfälle sowie eine verzögerte Antwort bestanden lokal.
- Bei eBay konnte eine identische Kontobestätigung die Artikelauswahl schließen. Der Komponententest zeigte den Fehler vor der Korrektur. Mit der bereits nach Konto und Freigabe abgeglichenen Verbindung bleibt derselbe Dialog geöffnet. Ein Wechsel der Freigabe setzt die Zuordnung weiterhin zurück.

## 2026-12-30 - Juna - Mobile Dialoge, Speicheraktionen und Schnellnavigation vereinheitlicht

- Anlass: Die freigegebenen mobilen Layouts anwenden und die gesamte aktive Menüfläche markieren. Die Desktopansicht soll erhalten bleiben.
- Änderung: Gemeinsame Dialoge zeigen umfangreiche Inhalte im Vollbild, kurze Eingaben am unteren Rand und Bestätigungen mittig. Aktionen umbrechen bei Bedarf. Kontoeinstellungen, Bildauswahl, Scanner und zusammengehörige Felder nutzen den verfügbaren Platz. Beim Scrollen langer Eingabeseiten bleibt die Speicheraktion erreichbar. Das aktive Navigationsziel umfasst Symbol und Text.
- Geprüft: 18 Browserfälle einschließlich Bedienung, Fokus und Barrierefreiheit bestanden. In 60 mobilen Layoutmessungen bei 320, 390 und 448 Pixeln Breite gab es weder seitlichen Überstand noch abgeschnittene Dialogaktionen. Die 17 Desktopvergleiche bei 1.366 Pixeln ergaben unveränderte Maße. Vier Aufnahmen hatten geringe Farbabweichungen an jeweils höchstens 28 Pixeln.
- Vorabcheck: Die Windows-Befehlsgrenze erforderte getrennte Dateilisten für Format und Lint. Typen, Testauswahl, gemeinsame UI, Skriptprüfungen, Node-, DOM- und Angular-Tests sowie der Bau bestanden, die geänderte Verkäuferprüfung im gezielten Nachlauf. Zusätzlich bestanden die PWA-Skripte mit UTF-8-Ausgabe und der vollständige Node-Testlauf. Der Bau warnt vor der Größe des Startpakets und dem CommonJS-Modul pako.
- Offen: Physische Geräte, echte Bildschirmtastatur und GitHub-Prüfungen.

## 2026-12-30 - Juna - Mobile Dialoge und lange Formulare verglichen

- Anlass: Prüfen, wo Vollbild, kompakte Fenster und beim Scrollen erreichbare Aktionen die Bedienung erleichtern. Die Anwendung blieb unverändert.
- Geprüft: 130 Verwendungen des gemeinsamen Dialogs gesichtet. Sechs Dialoge und zwei lange Seiten in Chromium mit lokalen Testdaten bei 390 × 844, 320 × 640 und 390 × 500 Pixeln mit Layoutentwürfen verglichen. Alle 24 Bildpaare und die mobile Umschaltung der separaten Vorschau geprüft.
- Befund: In den Vinted-Kontoeinstellungen überdeckt der Status einen Teil von „Umbenennen“. Beim Hinzufügen eines Kontos ist „Abbrechen“ bei 320 Pixeln abgeschnitten. In der Mediathek scrollen auf kleinen Displays zwei Bereiche ineinander. Bei Inseraten und Einkäufen verschwindet die Speicheraktion beim Scrollen aus dem Blick.
- Grenzen: Die Entwürfe sind reine Layoutproben. Die reduzierte Fensterhöhe ersetzt keinen Test mit einer Bildschirmtastatur auf einem echten Gerät.

## 2026-12-30 - Juna - Weitere mobile Eingaben und Aktionen auf 40 sichtbare Pixel abgestimmt

- Anlass: Die Prüfung zeigte abweichende Höhen bei KI-Aktionen, Reitern, Symbolen und im Shop.
- Änderung: Auch diese Bedienelemente verwenden 40 sichtbare Pixel bei 44 Pixeln Trefferhöhe. Kalender, Tabellenmenü, Ansichtswechsel und geteilte Aktionen bekommen Platz für die einzelnen Trefferflächen. Das KI-Band bleibt zweispaltig. Shop-Kopf, Filter und Zahlungsfelder passen sich an schmale Bildschirme an. Uploadflächen, mehrzeilige Eingaben und anklickbare Karten behalten ihre eigenen Maße.
- Geprüft: 395 Messungen an Standardfeldern und Aktionen in 37 Ansichten bei 390 Pixeln Breite, zusätzliche Kontrollen bei 320 und 448 Pixeln. Der neue Browserfall prüft auch den oberen Rand des Kalenderbuttons. 38 Browserfälle, die Node-Tests und der lokale Vorabcheck bestanden.
- Testumgebung: Die vorhandene lokale Storage-API scheitert beim Speichern der Testfotos mit PostgreSQL 42P10. Beide Galeriefälle bestanden mit derselben Testdatei in einer getrennten lokalen Supabase mit den Projektmigrationen. Diese Umgebung wurde wieder entfernt.
- Offen: Physische Geräte und die GitHub-Prüfungen.

## 2026-12-30 - Juna - Ausnahmen bei mobilen Feldhöhen und Touchflächen geprüft

- Anlass: Gilt die gewählte Höhe in allen Bereichen der Anwendung? Reine Prüfung ohne Änderung der Oberfläche.
- Geprüft: 382 Angular-Vorlagen einschließlich der neuen Chatvorlagen aus dem Hauptzweig gesichtet. Im lokalen Bau des Aufgabenstands 37 Ansichten mit Testdaten in Chromium bei 390 CSS-Pixeln Breite und emulierter Touchbedienung gemessen. Alle 110 erfassten einzeiligen Standardfelder hatten 40 sichtbare und 44 bedienbare Pixel.
- Befund: Beide KI-Aktionen im Inserat wachsen mit dem zweizeiligen Text auf 55 sichtbare Pixel. Einzelne Reiter und der Bestellbutton zeigen 44 Pixel. Der Shop verwendet Feldhöhen von 31 bis 42 Pixeln. Kalender, Zurück, Spaltenmenü und Ansichtswechsel haben zum Teil kleinere Trefferflächen. Uploadflächen und mehrzeilige Inhalte wachsen mit ihrem Inhalt.
- Grenzen: KI-Aktionen, Kaufdatum und Shop zusätzlich bei 320 und 448 Pixeln geprüft. Keine vollständige Messung aller Dialoge, Kontozustände oder echter Geräte.

## 2026-12-30 - Juna - Mobile Felder und Buttons mit 40 Pixeln sichtbarer Höhe

- Anlass: Die mittlere Variante aus dem Vergleich soll für die mobile Ansicht gelten und die Trefferfläche von 44 CSS-Pixeln behalten.
- Änderung: Gemeinsame einzeilige Felder, Auswahllisten und Standardbuttons auf Touchgeräten haben oben und unten jeweils 2 transparente, bedienbare Pixel. Farben und Materialien behalten einzeilig dieselbe Höhe wie leere Felder. Für weitere Zeilen bleibt Platz.
- Geprüft: Sichtbare Höhe, Trefferflächen bis zum Rand und Auswahl in Chromium mit Maus und emulierter Touchbedienung. Die 2.975 Node-Tests bestanden.
- Offen: Kein Test auf einem physischen Handy. Die GitHub-Prüfungen stehen aus.

## 2026-12-30 - Juna - Mobile Feldhöhen direkt verglichen

- Anlass: Die sichtbare Höhe der Eingaben und Aktionen soll vor einer weiteren Änderung nebeneinander beurteilt werden.
- Vergleich: Ausschnitte der Artikeldetails und der Aktionen aus dem lokalen Vinted-Editor mit Schwarz, Blau und Baumwolle. 36 und 40 Pixel wurden nur im Testbrowser dargestellt. Die 44-Pixel-Ansicht entspricht dem lokalen Stand.
- Geprüft: Chromium mit emulierter Touchbedienung bei 390 Pixeln Breite in Hell und Dunkel. Alle sechs Felder und beide Buttons erreichten die jeweilige Höhe. Die Eingabeschrift blieb bei 16 Pixeln. Einzelansicht, Vergleich und Farbwechsel funktionieren im lokalen Vergleich außerhalb des Projekts.
- Offen: Reiner Sichtvergleich ohne Bewertung der Trefferflächen auf einem echten Handy. Die Anwendung blieb unverändert.

## 2026-12-30 - Juna - Mobile Formularfelder und Aktionen gleich hoch darstellen

- Anlass: Im mobilen Inserat waren von 44 Pixeln bei Standardbuttons und Auswahlfeldern nur 34 sichtbar. Die Marke mit Löschsymbol belegte 50 Pixel, die Farbauswahl bis zu 56 Pixel in einer Zeile.
- Änderung: Die gemeinsamen Bedienelemente nutzen die ganze Höhe von 44 CSS-Pixeln. Löschflächen passen in die Zeile und lassen den Eingabetext frei. Die Gestaltungsrichtlinie dokumentiert die Webmaße und Empfehlungen von Apple, Android und W3C.
- Beim Breitenwechsel mit geöffnetem Menü behandelten drei Auswahlfelder das Browserfenster als DOM-Knoten. Die Prüfung auf interne Scrollereignisse berücksichtigt jetzt den tatsächlichen Ereignistyp.
- Geprüft: Berechnete Höhen und Auswahl im Vinted-Entwurf, Profil, Einstellungen, Einkauf und Tarifauswahl in Chromium mit Maus und emulierter Touchbedienung. Die vollständigen Node-Tests für die gemeinsamen Stile bestanden.
- Offen: Native Geräte und die GitHub-Prüfungen stehen aus. Die Änderung bleibt getrennt vom lokalen Entwurf der KI-Vorschau.

## 2026-12-30 - Juna - Chrome-Cache des Snipers auf 256 MiB ausrichten

- Chrome erhält beim Start des Sniper-Profils `--disk-cache-size=268435456`. So kann Chrome ältere Einträge im laufenden Betrieb verdrängen. Der Wert gilt als Richtwert, einzelne Cachebereiche können zusammen mehr belegen.
- Der Starttest prüft den genauen Wert und schließt doppelte Angaben aus. Er schlug vor der Änderung fehl. Typprüfung, Build und 509 Sniper-Tests bestanden lokal. Sieben Tests zu Profilsperren sind unter Windows ausgenommen und laufen unter Linux in der CI.

## 2026-12-30 - Juna - Alte Tagesstände aus der Release-Bereinigung genommen

- Die Übergangsregel hielt elf externe age-Sätze dauerhaft fest. Nach erfolgreicher Borg-Wiederherstellung wurden gezielt 33 Dateien entfernt. Borg behält sieben Tages- und vier zusätzliche Wochenstände.
- Beide Server berücksichtigen bei der age-Bereinigung nur noch die drei neuesten Release-Punkte als Rückfallstände. Der lokale Satz vom 07.10.2026 bleibt separat erhalten.
- 40 Linux-Tests, beide produktiven Vorschauen und der externe Prüfsummenvergleich bestanden. Die elf Borg-Archive und alle übrigen Dateien im externen age-Verzeichnis blieben beim Löschen unverändert.

## 2026-12-30 - Juna - Vinted-Kategoriewechsel nach Nachladen erneut prüfen und Blocker-Feld loggen

- Anlass: Nach dem Ausrollen von PR #1109 lief beim Kategoriewechsel der „Blauer Steppjacke“ (Aktion #958, `2596` → `2614`) die Katalogbaum-Auswahl samt Einlesen durch, brach aber anschließend bei `isVintedUpdateBlocked` mit `Speichern abgebrochen bei merkmale wählen values` ab. Im echten Vinted-Formular zeigte sich beim Kategoriewechsel ein Loading-Spinner, der Marke, Größe und Zustand leert und die Details neu lädt; außerdem verbarg `isVintedUpdateBlocked` bisher, welches konkrete Feld abgelehnt wurde.
- Worker (`vinted-browser-listing-update-form.ts`, `vinted-browser-listing-full-update.ts`): `findVintedUpdateBlocker` liefert das erste blockierende Validierungsproblem zurück. Blockiert nach einem Kategoriewechsel ein Auswahl- oder Formularfeld, wartet der Worker 1,5 s auf das Nachladen und liest die Kategoriefelder einmal erneut ein; bleibt ein Feld blockiert, meldet `listingFieldError(blocked.field, blocked.code)` künftig exakt das feste Feld (z. B. `verify brand`, `verify size`, `verify package`, `required material`, `form verify`) statt pauschal `values`.
- Geprüft: `npm --prefix services/marketplace-worker run typecheck` & `build`, gezielte Firefox-Browsertests in `vinted-listing-update.browser.test.ts` (inkl. verzögertem Nachladen nach Kategoriewechsel und präziser Blocker-Feldmeldung) sowie `npm run preflight`.
- Offen: Native Worker-Browserfälle (28 Dateien), Marketplace-Image-Build und Ausrollen über „Marketplace release“ in der GitHub-CI.

## 2026-12-30 - Juna - Gleiche Grundfarbe während des Nachrichtenversands

- Wartende und sendende Nachrichten behalten das Gelb gesendeter Nachrichten. Eine halbtransparente Fläche schwächt Text und Uhrzeit ab und zeichnet beides leicht weich. Der Ladekreis bleibt scharf. Bei Erfolg oder Fehler verschwindet die Fläche.
- Mobil am gespeicherten Gespräch in Hell und Dunkel mit lokal nachgestelltem Versand geprüft. Die Rundung der Fläche folgt jetzt auch in den Ecken der Sprechblase. Produktionsbau und 13 Postfachfälle mit AXE bestanden, davon zwei nach Korrektur der Farbprüfung für die Browserausgabe in OKLab. Kein Live-Versand.

## 2026-12-30 - Juna - Dezenteres Gelb im hellen Vinted-Chat

- Eigene Nachrichten verwenden im hellen Design die dezente Flipbase-Markenfläche. Im dunklen Design bleibt das kräftige Gelb erhalten. Während des Versands hebt sich der mittige Ladekreis auch bei mehrzeiligem Text vom grauen Hintergrund ab.
- Beide Farben in den vorhandenen Browserfällen abgesichert. Alle 13 Postfachfälle einschließlich AXE und der Produktionsbau bestanden. Den mobilen Chatausschnitt mit gespeicherten Nachrichten und Bildern lokal vor und nach der Anpassung geprüft. Nur den Versandzustand nachgestellt, keine Nachricht verschickt und keine Gesprächsdaten ins Repository übernommen.

## 2026-12-30 - Juna - Vinted-Chat mit mittigem Ladekreis, Aktivität und Bewertung

- Der Warteschlangenhinweis ragte bei „OK“ über die Blase. Wartende und sendende Nachrichten sind nun grau mit mittigem Ladekreis. Screenreader erhalten den Status, Fehler bleiben ausgeschrieben. Im Gesprächskopf entfällt der eigene Kontoname, die Liste behält die Zuordnung.
- Beim Umwandeln der Vinted-Antwort gingen Aktivität und Bewertungen verloren. Cloud und Erweiterung übernehmen die verfügbaren Werte. Beim gezielten Einzelabruf können sie fehlende Angaben aus dem Profil derselben Nutzer-ID ergänzen. Die Postfachliste erhält gespeicherte Werte. Der Kopf zeigt nur bekannte Angaben.
- Fehler vor der Änderung bei 390 und 1440 Pixeln nachgestellt. 43 Chromium-Fälle im ersten Durchlauf nach der Korrektur bestanden. Der Touch-Test wartet nach einem AXE-Befund auf die Endfarben beim Designwechsel. Zwei ResizeObserver-Meldungen wurden getrennt auf der Verhandlungseinstellungsseite reproduziert.
- Migration per Supabase-Diff erzeugt, auf die beiden Importfunktionen begrenzt und mit allen Migrationen isoliert eingespielt. Schemaabgleich mit 6.058 Einträgen und 633 pgTAP-Prüfungen bestanden. Im Relist-Test desselben Imports liegt der simulierte Beobachtungszeitpunkt jetzt bei Anweisungsbeginn. Die bisherige zufällige Abweichung gegenüber der Zeitprüfung wurde auch auf dem Hauptzweig reproduziert und mit künstlicher Verzögerung gegengeprüft. Typen neu erzeugt, beide Funktionssignaturen unverändert.
- Endstand im Browser mit 11 betroffenen Chromium-Fällen einschließlich AXE bei kurzen Nachrichten, normalen und reduzierten Bewegungen sowie bei Fehlversand geprüft. Worker-Typprüfung und Bau, 1.254 Worker-Tests (9 übersprungen), 196 Erweiterungstests und 587 Deno-Tests bestanden. Für den Windows-Migrationsvertrag war Git Bash nötig, für Deno der eigene Modulcache und die Auflösung endungsloser Testimporte.
- Offen bleiben GitHub-Prüfungen, Marketplace-Release, Bereitstellung der Edge Function und Verteilung der Erweiterung 1.14.26. Kein Live-Versand.

## 2026-12-30 - Juna - Zähler im offenen Aktionsverlauf aktualisieren

- Nach „Verlauf leeren“ konnte „Vergangen“ weiterhin 20 anzeigen. In Chromium ließ sich das durch Ersetzen des Textknotens nachstellen, wie es bei einer Seitenübersetzung vorkommen kann. Der Auslöser im gemeldeten Browser bleibt offen.
- Der gemeinsame Reiter aktualisiert die Zahl direkt am Element und nimmt nur die Zahl von der Übersetzung aus. Auswahl, Fokus und gespeicherter Verlauf bleiben unverändert.
- Geprüft mit Playwright in Chromium. Vor der Korrektur blieb die 20 im nachgestellten Fall stehen. Danach bestanden alle 21 Fälle in `e2e/vinted-action-overview.spec.ts`, einschließlich 20 auf 0 im offenen Drawer, neuer Einträge und weiterhin zu prüfender Aktionen.
- Offen bleiben die Pflichtprüfungen auf GitHub.

## 2026-12-30 - Juna - Vinted-Kategoriewechsel beim Bearbeiten über den Katalogpfad stabilisieren

- Anlass: Das Ändern der Kategorie bei bestehenden Vinted-Inseraten schlug in der Produktion reproduzierbar mit `provider_failed` (`Error: Speichern abgebrochen bei merkmale wählen`) fehl (Aktion #943 „Blauer Steppjacke“ `2596` → `2614` und zuvor Aktion #226 `2551` → `582`). Beim Kategoriewechsel übergab `openChangedCategory` bisher immer einen leeren `categoryPath = []`, sodass der Worker die neue Kategorie über das Suchfeld statt über den Katalogbaum suchen musste und auch das anschließende Auslesen und Gegenlesen ohne Pfad ausführte.
- Worker & Browser-Transport (`listing-account-actions.ts`, `cloud-browser-contracts.ts`, `listing-browser-actions.ts`, `vinted-browser-listing-actions.ts`, `vinted-browser-listing-update.ts`, `vinted-listing-update-run.ts`, `vinted-browser-listing-full-update.ts`, `vinted-browser-listing-content.ts`, `vinted-browser-listing-category.ts`): Bei geänderter Kategorie laden `saveListingEdit` und `saveListingContent` den Vorfahren-Pfad aus `vinted_listing_categories` (mit sicherem Fallback auf die Bezeichnungssuche bei fehlendem Katalogeintrag, ohne Rechtefehler zu verschlucken) und reichen ihn geprüft über die isolierte Browsergrenze bis in `openChangedCategory`, `selectVintedListingNewCategory`, `readVintedListingCategoryFields` und `verifyFilledForm` (`readOpenVintedListingContent`) durch. Zusätzlich bleibt bei Abbrüchen im Schritt `merkmale wählen` künftig das feste Teilschritt-Detail (ohne Nutzerdaten) im Protokoll erhalten.
- Kleiderschrank-Karte (`vinted-listings.component.html`): Doppeltes Label „wird übertragen“ bei laufender Preisänderung entfernt (Status steht bereits als Overlay auf dem Foto), sodass der neue Preis direkt im regulären Einzeilen-Layout neben Aufrufen und Favoriten bleibt und nichts mehr in eine zweite Zeile rutscht.
- Geprüft: `npm --prefix services/marketplace-worker run typecheck` und `build`, alle 1.253 Worker-Unit-Tests (`npm --prefix services/marketplace-worker test` inkl. neuer Fälle für Katalogpfad-Laden/Fallback und Transportvalidierung), gezielte Firefox-Browsertests (`vinted-listing-update.browser.test.ts`, `vinted-listing-category.browser.test.ts`, `vinted-listing-content-transport.browser.test.ts`, `vinted-listing-accessories.browser.test.ts`) sowie `npm run preflight` (Format, Lint, Typen, Suite-Audit, `cleanup:check`, Shared-UI, betroffene Angular-Tests & Produktionsbau).
- Offen: Native Worker-Browserfälle (28 Dateien), Marketplace-Image-Build und Ausrollen über den Workflow „Marketplace release“ in der GitHub-CI.

## 2026-12-30 - Juna - Vollflächige Badges ohne Accountfarben auf Vinted-Karten

- Anlass: Auf Vinted-Artikelkarten sorgten die halbtransparenten Overlay-Chips mit kaum erkennbaren dunklen Farbpunkten (je Konto eine eigene Farbe sowie kleiner Statuspunkt am Inseratsalter) für optische Unruhe; zudem übersetzten Browser mit aktiver Seitenübersetzung die Kurzform `11 Std.` fälschlich zu „11. Klasse“.
- Änderung (`VintedCardPhotoOverlaysComponent`, `VintedListingAgeComponent`, `vinted-account-labels.ts` sowie Kleiderschrank-, Entwurfs- und Verkaufskarten): Kontoname und Inseratsalter im Foto-Overlay wieder auf vollflächige `<app-badge>`-Pillen umgestellt (`tone="neutral"` für einheitliche Kontonamen ohne Farbpunkte bzw. `[tone]="age().tone"` für farbige Alters-Badges), `accountColorIndex`/`vintedAccountColorIndex` entfernt und kompakte Altersangaben mit `translate="no"` vor Browser-Übersetzungen geschützt.
- Geprüft: `npm run preflight` (Format, ESLint, `tsc` App+Spec, Suite-Audit 691 Dateien / 6.283 Tests, `cleanup:check`, Shared-UI 388 Dateien / 0 Befunde, Testorchestrierung 8 bestanden / 3 übersprungen, 2 Node-Testdateien / 5 Tests, 40 Angular-Testdateien / 642 Tests) sowie Produktionsbau (`npm run build` inkl. PWA-Inventar mit 511 Dateien) unter Node v24.22.3.
- Offen: CI-Pflichtprüfungen auf GitHub (`Migrationsumfang und SQL-Paket`, `Browser core-smoke`, `Browser ui 1/3–3/3`).

## 2026-12-30 - Juna - Modernisiertes Vinted-Preis-Modal und vollständige Nachkommastellen

- Anlass: Im „Preis ändern“-Dialog von Vinted-Inseraten wurden abschließende Nullen im Eingabefeld abgeschnitten (z. B. `36,8` statt `36,80`), und das bisherige Modal bestand lediglich aus einem überbreiten leeren Zahlenfeld ohne Preisvergleich oder Schnellauswahl.
- Zahlenfeld (`NumberInputComponent`): Neues optionales `[fixedDecimals]` (z. B. `2`) sowie Erhalt abschließender Cent-Nullen bei `[asCurrency]="true"` für gebrochene Beträge (beim Laden, programmatischen Setzen und Verlassen des Felds, ohne laufendes Tippen zu stören). Zusätzlich neue `presentation="hero"` mit zentrierter 24-px-Anzeige und optionalen Start-/End-Slots für Stepper-Schaltflächen.
- Preis-Modal (`VintedListingPriceDialogComponent`, `VintedListingsComponent`): Umbau auf Fokus-Preisbühne mit Artikelkopf (Vorschaubild, Titel, Marke, Größe, aktueller Preis), zentrierter 24-px-Preiseingabe flankiert von runden `−`/`+`-Buttons (±1 €), Live-Differenz-Pill (Euro & Prozent), 4er-Schnellanpassung (`−2 €`, `−5 €`, `−10 %`, `−20 %`) samt Zurücksetzen sowie adaptiver Darstellung (Bottom Sheet mobil, zentriert am Desktop). Bestehende E2E-Erwartungen in `e2e/vinted-listing-edge-cases.spec.ts` auf zwei Nachkommastellen (`29,90`, `24,50`) nachgezogen.
- Geprüft: Shared-UI-Prüfung (390 Dateien, 0 Befunde), gezielte Tests (`number-input.component.angular.spec.ts` 21/21, `vinted-listing-price-dialog.component.angular.spec.ts` 3/3, `item-create-modal-package.angular.spec.ts` 3/3) sowie vollständiges `npm run preflight` (Format, Lint, Typen, Suite-Audit, `cleanup:check`, betroffene Node-/Angular-Tests, Produktionsbau & PWA-Inventar).
- Offen: Browser-E2E (`e2e/vinted-listing-edge-cases.spec.ts`) in der GitHub-CI.

## 2026-12-30 - Juna - Proxy-Kosten im Admin auf aktive Verlängerungen umgestellt und Fremdtexte entfernt

- Anlass: In der Admin-Übersicht und bei Proxy-IPs standen interne Hinweise auf WF Clients, die nicht in die App gehören. Zudem blieb „Proxy-Kosten / 30 Tage“ leer (`–`), weil IPRoyal für auslaufende Verträge mit abgeschalteter Auto-Verlängerung keinen Verlängerungstarif liefert.
- Änderung (`PlatformOverviewComponent`, `ProxyAdminComponent`): Alle Hinweise auf externe Tools aus beiden Ansichten entfernt. Die 30-Tage-Proxy-Kosten zeigen nun direkt die aktiven Verlängerungen (`nextRenewalCents`, z. B. `12,00 USD`) und weisen auslaufende Verträge ohne Verlängerung getrennt aus (`X verlängern sich · Y laufen aus` bzw. `Y Verträge laufen aus`).
- Geprüft: Erweiterte Angular-Komponententests (`PlatformOverviewComponent`, `ProxyAdminComponent`) sowie `npm run preflight` (Format, Lint, Typen, Suite-Audit, Cleanup-Check, Shared-UI, betroffene Angular-Tests und Produktionsbau).

## 2026-12-30 - Juna - Vinted-Direktabgleich stabilisieren und hängende Nachbestätigungen auflösen

- Anlass: Relist-Auftrag 245 (adidas T-Shirt auf `#4 Juna Winter`, 14:29 Uhr) erhielt von Vinted direkt die neue Artikelnummer, brach aber beim sofortigen Direktabgleich mit `provider_unconfirmed_saved_item_check` (`save_check_unavailable`) ab. Obwohl der Kontoabgleich das aktive Inserat 1,5 Sekunden später vollständig einlas, fehlte dieser Fehlercode in der automatischen Nachbestätigung und der manuellen Zuordnung für bekannte Artikelnummern; die Karte blieb ohne `verified_at` mit `sort_at = 1970-01-01` ganz unten im Kleiderschrank hängen.
- Datenbank (`463_marketplace_listing_jobs.sql`, `464_marketplace_listing_execution.sql`, Migration `20261230161500_confirm_saved_item_check_listings.sql`): `marketplace_accept_relisting_import` bestätigt nun auch `provider_unconfirmed_saved_item_check` mit bekannter Artikelnummer automatisch, sobald das eigene Inserat aktiv oder in Prüfung mit passendem Titel, Preis, Währung und (falls geladen) Text vorliegt (auch wenn `relist_imported_at` bereits gesetzt war). `marketplace_listing_job_document`, `marketplace_request_relisting_import`, `marketplace_import_new_publication_after_sync` und `marketplace_reconcile_existing_publication` schließen diesen Zustand mit ein; ein transaktionaler Migrationsblock bestätigt bereits importierte hängende Aufträge direkt nach.
- Worker (`vinted-browser-listing-result.ts`, `vinted-browser-created-listing.ts`, `vinted-browser-saved-listing-lookup.ts`): Eine Vinted-Weiterleitung während des ersten Einzelabrufs blockiert Folgeversuche nicht mehr dauerhaft (`attemptNavigated` je Versuch statt für alle Retries). `checkFreshItem` wiederholt bei fehlenden/noch verarbeiteten Antworten ein zweites Mal (300 ms / 700 ms); bei bekannter Artikelnummer reicht im Kleiderschrank die passende Artikelnummer auf dem eigenen Konto mit Fotoanzahl, Titel, Preis, Währung und offenem Status auch ohne 33-stellige Foto-Ordnererkennung (echte Foto-Widersprüche bei lesbaren Ordnern bleiben gesperrt).
- Oberfläche (`vinted-listing-job.ts`): `isVintedListingConfirmationPending` und `canReconcileListingPublication` berücksichtigen `provider_unconfirmed_saved_item_check` mit bekannter neuer Artikelnummer.
- Geprüft: `npm --prefix services/marketplace-worker run typecheck`, `build` und 48/48 Firefox-Browsertests (`vinted-created-listing.browser.test.ts` + `vinted-listing-submit.browser.test.ts` inkl. neuer Fälle für Weiterleitung beim Einzelabruf und bekannte ID ohne Foto-Ordner), Schema- und Migrationsverträge (`check-migration-changes.mjs`, `check-schema-registration.test.mjs`), sowie `npm run preflight` (Format, Lint, Typen, Suite-Audit, `cleanup:check`, Shared-UI, 8 Node-Testdateien mit 119 Tests, 98 Angular-Testdateien mit 1.604 Tests, Produktionsbau & PWA-Inventar).
- Offen: Datenbank-pgTAP (`marketplace-relisting-lifecycle.test.sql`, `marketplace-listing-attempts.test.sql`), Schema-Migrations-Parität (Docker Desktop lokal nicht gestartet) sowie Browser-E2E- und Marketplace-Image-Jobs in der CI auf GitHub. Das Ausrollen der Worker-Änderungen erfolgt über den eigenen Workflow „Marketplace release“.

## 2026-12-30 - Juna - Relist-Freigabe nach ungeklärter Sofortprüfung und Wartezeit-Hinweis

- Anlass: Bei einem unveränderten Sofort-Relist auf `#4 Juna Winter` (Job #242, Nike Track Jacket) löschte Flipbase das alte Inserat ordnungsgemäß (HTTP 404), Vinted entfernte jedoch das neue Inserat (`11366423281`) 19 Sekunden später wegen wiederverwendeter Fotos aus gelöschten Angeboten („doppelte Angebote“). Dadurch landete der Auftrag auf `outcome_unknown` / `provider_unconfirmed_saved_item_check` mit gesetzter `external_id`, was die normale Relist-Freigabe und Fortsetzung blockierte.
- Freigabe-Korrektur (`464_marketplace_listing_execution.sql`, Migration `20261230141000_allow_release_unconfirmed_saved_item_check.sql`, `vinted-listing-job.ts`, `vinted-listing-drafts.component.ts`): `marketplace_release_uncertain_listing_draft`, `canReleaseUnclearRelisting`, `canResumeRelisting` und `canRelease` erlauben die Freigabe nach vollständigem Kleiderschrankabgleich nun auch bei gesetzter `external_id`, sofern `error_code = 'provider_unconfirmed_saved_item_check'` gilt und weder die bekannte `external_id` noch ein gleichnamiges Inserat im abgeglichenen Kleiderschrank steht.
- Sicherheitshinweis beim Relisten (`vinted-listing-relist-schedule.ts`, `vinted-listing-draft-loader.ts`, `vinted-listing-editor.component.ts/.html`, `vinted-relist-delay-notice-dialog.component.ts/.html`): Erkennt unveränderte Relists (Angaben, Fotos und Foto-Optionen identisch zur geladenen Vorlage) bei weniger als 5 Minuten Wartezeit und zeigt vor dem Veröffentlichen einen Dialog mit 5-Minuten-Empfehlung, direkter Übernahme und Checkbox „Diesen Hinweis nicht mehr anzeigen“ (pro Nutzer in `localStorage`).
- Übergabe-Modal beim Veröffentlichen und Relisten (`vinted-listing-handoff-modal.component.ts/.html`, `vinted-listing-publication-preview.component.ts/.html`): Ersetzt die kurz über den Fotos aufblitzende Inline-Statuskarte im Direktmodus durch ein ruhiges Modal mit drei sichtbaren Prüfschritten (Angaben & Fotos, Kontofreigabe & Auftrag, Übergabe an Vinted / Einreihen), sauberem Abschlusszustand vor dem Wechsel in den Kleiderschrank (unter Beachtung von `prefers-reduced-motion`) sowie direkter Fehler-/Blockadeanzeige.
- Sicherheitspause nach Relist-Löschung im Cloud-Worker (`vinted-browser-relist-source.ts`, `vinted-browser-listing-submit.ts`): Nach bestätigtem Löschen (HTTP 404) und gespeichertem Löschbeleg wartet der Worker bei sofortigem Relisten pauschal 5 Sekunden (`defaultRelistPostDeleteDelayMs = 5_000`) und prüft das Konto erneut, bevor das neue Inserat abgesendet wird.
- Geprüft: `check-migration-changes.test.mjs` & `check-schema-registration.test.mjs`, Shared-UI-Prüfung (390 Dateien, 0 Befunde), Worker-`typecheck`, Worker-`build`, ESLint und `vinted-browser-relist-source.test.ts` (2/2), gezielte neue & erweiterte Frontend-Tests (`vinted-listing-relist-schedule.angular.spec.ts` 4/4, `vinted-relist-delay-notice-dialog.component.angular.spec.ts` 2/2, `vinted-listing-handoff-modal.component.angular.spec.ts` 2/2, `vinted-listing-publication-preview.component.angular.spec.ts` 18/18, `vinted-listing-job.spec.ts` 44/44, `vinted-listing-drafts.component.angular.spec.ts` 28/28, `vinted-listing-editor.component.angular.spec.ts` 108/108) sowie vollständiges `npm run preflight` (Format, Lint, Typen, Suite-Audit, `cleanup:check`, 8 Node-Testdateien / 119 Tests, 98 Angular-Testdateien / 1.604 Tests, Produktionsbau & PWA-Inventar).
- Offen: Lokales Docker lief nicht; Datenbank-Schema-Parität, `marketplace-listing-attempts.test.sql` (pgTAP), Browser-E2E und Worker-Release („Marketplace release“) laufen in der GitHub-CI.

## 2026-12-30 - Juna - Plattform-Performance im Admin-Bereich und einheitliche IP-Filterhöhe

- Anlass: Im Plattform-Admin fehlte eine kompakte Betreiber-Übersicht über laufende Abo-Einnahmen und IPRoyal-Proxy-Kosten; unter _Proxy-IPs → IP-Bestand_ war das Suchfeld höher als die beiden Select-Boxen daneben. Zudem wurde der alte Zweig `juna/super-admin-expenses` abgelöst (echte Plattform-Buchhaltung läuft künftig über WF Clients, nicht unter Reselling-Ausgaben).
- Worker (`iproyal-cloud-ip-renewal.ts`, `proxy-admin.ts`): `IpRoyalCloudIpRenewal` merkt sich pro beobachteter 30-Tage-Bestellung zusätzlich den USD-Tarif (`tariffCents`) und berechnet über `costSummary(...)` die laufenden Vertragskosten und anstehenden Verlängerungen. `proxyAdmin` liefert `costs` und `tariffCents` direkt in `action: 'list'` mit aus.
- Datenbank (`560_platform_error_log.sql`, Migration `20261230120000_add_platform_overview_subscription_metrics.sql`): `platform_error_events_summary()` ergänzt `subscriptions` (`activeCount`, `cancelingCount`, `addonSeats`, `monthlyRevenueCents`) aus aktiven Abos und bezahlten Zusatzplätzen (ohne geschenkte Addons oder abgelaufene Abos).
- Admin-UI (`ProxyAdminComponent`, `PlatformOverviewComponent`): Suchfeld im IP-Bestand auf `variant="toolbar" size="sm"` (`h-7`) angeglichen; neue Karte „Laufende IPRoyal-Verträge“ (USD-Vorschau) und 30-Tage-Tarif im Detailpanel unter _Proxy-IPs_; kompakter Abschnitt „Plattform-Performance“ (Betriebs-Vorschau) auf der Admin-Übersicht mit aktiven Abos, laufendem Abo-Umsatz (EUR) und Proxy-Kosten (USD).
- Aufgeräumt: `juna/super-admin-expenses` (nach Patch-Sicherung), der alte `.claude`-Worktree sowie elf bereits in `master` enthaltene lokale Zweige entfernt.
- Geprüft: Worker-Typcheck, 14 Worker-Tests und Worker-Bau, 12 Schema-/Migrations-Vertragstests sowie `npm run preflight` (Format, Lint, Typen, Suite-Audit, `cleanup:check`, Shared-UI, 17 Angular-Testdateien mit 97 Tests inkl. `PlatformOverviewComponent` und `ProxyAdminComponent`, Produktionsbau und PWA-Inventar).
- Offen: Datenbank-pgTAP (`platform-error-log.test.sql`), Schema-Migrations-Parität (Docker Desktop lokal nicht gestartet) sowie Browser- und Marketplace-Image-Jobs in der CI auf GitHub.

## 2026-12-29 - Juna - Eigener Automatisierungsbereich „Nachrichten“ für Vinted mit Zeitregeln und Abwesenheitsmodus

- Anlass: Kaufnachrichten („Nachricht nach Kauf“ / „Artikel gekauft“) lagen bisher im Bereich Verhandlung, obwohl sie auch für Direktkäufe gelten und allgemeine Nachrichten rund um Versand, Abschluss und Bewertung fehlten.
- Datenbank & Migration (`588_marketplace_automatic_messages.sql`, `590_marketplace_vinted_automation.sql`, `360_marketplace_local_messaging.sql`, `365_marketplace_cloud_message_dispatch.sql`, `426_marketplace_negotiation.sql`, `512_marketplace_action_overview.sql`, `567_marketplace_browser_queue.sql`, `748_vinted_favorite_account_validation.sql`, Migration `20261229153000_vinted_automatic_messages.sql`): Neue Automatisierung `automatic_messages` für die vier einzeln schaltbaren Auslöser `sold`, `shipment_sent`, `order_completed` und `feedback_received` auf Basis der klassifizierten Postfachereignisse (`marketplace_message_notifications`), inkl. mehrstufiger Wartezeiten, Textvarianten, Platzhaltern (`{article}`, `{price}`, `{original_price}`), Zeitregeln je Auslöser, Abwesenheitsmodus (`message`, `delay`, `pause`), Konten-Ausschlüssen, Schutz vor Altlasten/Duplikaten/manueller Übernahme/Stornierungen sowie automatischer Übernahme bestehender Kaufnachrichten aus Verhandlung. Fällige Aufträge werden über die bestehende Outbox (`is_automated = true`) ohne Änderungen am Cloud-Worker oder an der Browser-Erweiterung versendet.
- Oberfläche & Vertrag (`automatic-messages-config.ts`, `VintedAutomaticMessagesComponent`, `VintedAutomaticMessagesApiService`, `vinted-workspace-navigation.ts`, `marketplaces.routes.ts`, `preload-vinted-pages.ts`): Neuer Menüpunkt „Nachrichten“ unter Vinted → Automatisierungen mit Reitern für Nachrichten (Auslöser, Schritte, Zeitregeln, Konten), Abwesenheit und Verlauf. „Verhandlung“ auf reine Preisverhandlung bereinigt („Nachricht nach Kauf“ und „Artikel gekauft“ entfernt; bestehende E2E- und Navigationstests nachgezogen).
- Geprüft: Deno-Vertragstest (`automatic-messages-config.test.ts`, 3/3), Schema-/Migrations-/Docker-Kontext-Tests, Shared-UI-Prüfung (388 Dateien, 0 Befunde), `npm run preflight` (Format, Lint, Typen, Suite-Audit, Cleanup-Metriken, 77 Angular-Testdateien / 1.421 Tests, Produktionsbau & PWA-Inventar) sowie lokaler `supabase db reset` (491 Migrationen) und 400 pgTAP-Tests (`marketplace-automatic-messages.test.sql` + 7 bestehende Automatisierungs-/Messaging-Testdateien).
- Offen: CI-Pflichtprüfungen auf GitHub (vollständige Datenbank-, Browser-E2E- und Workflow-Jobs).

## 2026-12-29 - Juna - Tabellen- und Sequenzrechte mit Schemadateien abgeglichen

- Anlass: Abschluss der offenen Rechteabweichungen aus Phase 5 im Zweig `juna/prevent-code-regressions`.
- Änderung: `schema-migration-parity.mjs` vergleicht nun zusätzlich die Rechte an Tabellen, Spalten, Ansichten und Sequenzen im Schema `public`. Die Migration `20261229135500_align_table_rights_with_schema_files.sql` zieht die entzogenen Rechte für sieben Tabellen (`beta_discord_links`, `purchase_package_capture_requests`, `marketplace_user_settings`, `catalog_product_groups`, `marketplace_listing_favorite_discounts`, `listing_images`, `catalog_product_media`) und zwei Sequenzen nach; vier Schemadateien (`380`, `420`, `620`, `650`) schließen `service_role` bei Sequenz-`revoke` einheitlich mit ein.
- Betroffene Tests: `kleinanzeigen-publication-execution.test.sql` nutzte unter `service_role` einmal direkt `public.listing_images` statt des vorhandenen `pg_temp.image_id()`, und `catalog_product_media.test.sql` erwartete für `service_role` den Archivtrigger (`55000`) statt fehlender Tabellenrechte (`42501`). Beide Tests sind angepasst; der Tabellenarchivschutz wird zusätzlich weiter unter privilegierter Rolle (`55000`) geprüft.
- Geprüft: Paritätsvergleich grün (5.991 Einträge), Gegenproben mit veränderten Tabellen-, Spalten- und Sequenzrechten schlagen wie erwartet an, alle 205 SQL-Testdateien und alle 8 Datenbank-Nebenläufigkeits-/Paritätstests gegen den isolierten Testcontainer bestehen, ebenso Format, Lint, Typen, Bau und betroffene Skriptverträge.
- Offen: Vollständiger CI-Datenbank- und Release-Lauf auf GitHub nach PR-Erstellung.

## 2026-12-29 - Juna - Prüfungen gegen neue Altlasten

- Phase 5 und damit Abschluss der Aufräumaktion.
- `cleanup:check` lehnt neue Code-Dateien über 800 Zeilen ab, ebenso Wachstum bereits größerer Dateien. Es gilt für App, Dienste, Erweiterung, Edge Functions und Skripte.
- Ein Skripttest lehnt doppelt definierte SQL-Funktionen und umgeschriebene Funktionstexte in `supabase/schemas/` ab.
- Der Datenbank-Job vergleicht den Stand aller Migrationen mit einem Aufbau aus den Schemadateien: Funktionen samt Eigentümer, Rechten und Beschreibung, Trigger, Zugriffsregeln und RLS. Reine Kommentarzeilen zählen nicht.
- Befund: 24 Funktionen hatten in der Datenbank andere Rechte als in den Schemadateien, weil erzeugte Migrationen das Entziehen nicht übernahmen. Die Migration `20261229133000_align_function_rights_with_schema_files.sql` entzieht 23 internen Funktionen überzählige Rechte; `protect_workspace_archive_state` war umgekehrt nur in der Schemadatei zu offen.
- Der Test für offene Einkaufspreise rief eine dieser Hilfsfunktionen direkt als Nutzer auf. Er prüft jetzt, dass das gesperrt ist.
- Geprüft: alle 205 SQL-Testdateien gegen eine eigene Datenbank mit der neuen Migration; Gegenproben mit geändertem Funktionstext, zusätzlicher Funktion und Regel, defekter Schemadatei, gewachsener und neuer großer Datei scheitern wie gewollt. Startwerte der Kennzahlen neu gespeichert.
- Offen: Rechte von 11 Tabellen und Zählern weichen ebenfalls ab. Vorher ist je Tabelle zu klären, welche Seite gilt.

## 2026-12-29 - Juna - Vinteds Speicherantwort kommt von einem anderen Dienst

- Anlass: Alle zehn echten Aufträge 231–240 wurden erst über den Kleiderschrank bestätigt. Im Protokoll stand jedes Mal `requested:false`, als hätte Vinteds Seite nichts gesendet.
- Ursache: Vinteds Skript lenkt seine Formularaufrufe im Browser auf `https://core.vinted.de/api/v2` um; auch `api.edge.vinted.de` kommt vor. Der Dienst kannte nur `www` und `api` und verwarf alles andere ohne Hinweis. Belegt an Vinteds öffentlich ausgelieferten Skripten (`create_item` läuft über genau diesen Client) und an den Aufrufen der offenen Startseite, ohne Anmeldung und ohne Schreibaktion. Ein Service Worker, ein anderer Frame oder der Browser waren es nicht: Firefox meldete im Versuch alle Aufrufarten, auch bei sofortiger Weiterleitung.
- Änderung: `vinted-page-services.ts` nennt Vinteds Dienste an einer Stelle. Das Anlegen zählt jetzt über alle davon. Bearbeiten, Preis, die Messung der Schreibanfragen und der Kategoriebaum kennen zusätzlich `core`. Ein künftig neuer Vinted-Dienst erscheint im Protokoll als `other` statt gar nicht.
- Beim Bearbeiten gilt eine 401 nicht mehr als Ablehnung, weil Vinteds Seite danach die Anmeldung erneuert und selbst noch einmal sendet. Unverändert bleiben der eine Speicherklick und der Kleiderschrank als Rückfall.
- Geprüft: Mit dem alten Stand scheitern die neuen Fälle mit demselben Protokollbild wie im Betrieb. Die Testmaske sendet jetzt wie Vinted an `core`; alle 243 Browserfälle zum Inserieren und Bearbeiten sowie der Kategoriebaum bestehen, ebenso alle Tests des Diensts (1.246 bestanden, 9 übersprungen), Typen und Lint.
- Offen: Nachweis im Betrieb nach dem Marketplace-Release. Ein direkt erkanntes Inserat schreibt keine Zeile `marketplace_listing_save_unrecognized` mehr. Steht dort weiter eine, nennt `writes` jetzt den tatsächlichen Dienst.

## 2026-12-28 - Juna - Verhandlungsseite auf direkte Prozent-/Euro-Schritte umgebaut und Annahme-Absicherung ergänzt

- Anlass: Die Verhandlungsschritte als „Anteil am erlaubten Nachlass“ (z. B. `50 % = 5 % vom Preis`) waren unverständlich, ließen keine direkten Euro-Schritte zu und führten zu fehlerhaften Mini-Rabatten. Zudem blieben automatische Gegenangebote nach einer bereits erfolgten Angebotsannahme oder einem Kauf unter „Laufende Aktionen“ dauerhaft auf „Wartet“ hängen.
- Verhandlungsmodell (`negotiation-config.ts`, `426_marketplace_negotiation.sql`, Migration `20261228223000_negotiation_direct_steps_and_accepted_guard.sql`): Optionale direkte `stepValues` für Standardregel und einzelne Preisregeln in `%` oder `€` ohne Rundungsverlust über ganzzahlige Prozentanteile; bestehende Altkonfigurationen bleiben abwärtskompatibel und werden beim Öffnen direkt als konkrete Rabatte angezeigt.
- Absicherung & Warteschlange (`426_marketplace_negotiation.sql`, `567_marketplace_browser_queue.sql`, `vinted-negotiation-runtime.js`, Erweiterung `1.14.25`): Bereits auf Vinted angenommene Angebote (`offerStatus = 'accepted'` bzw. `status === 20`), geschlossene/reservierte Inserate sowie verkaufte Gespräche markieren den Thread bzw. brechen wartende Gegenangebote samt abhängiger Folgetexte sofort ab. `marketplace_browser_prepare_work` bereinigt ungültige wartende Cloud-Verhandlungsaufträge und verwaiste Folgeschritte regelmäßig; die Migration räumt bestehende Hänger einmalig auf.
- Oberfläche (`VintedNegotiationComponent`): Direkte Schrittliste (`1. Gegenangebot`, …, `Letzter Preis`) mit `%`/`€`-Umschalter, Live-Beispiel inklusive erkannter Preisregel und Annahmegrenze, eigene Prozent-/Euro-Schritte je Preisregel sowie verständliche Gründe für abgebrochene/ausgelassene Aktionen im Verlauf.
- Geprüft: Shared-UI-Prüfung (0 Befunde), Unit- und Komponententests (`negotiation-config.test.ts`, `vinted-negotiation.spec.ts`, `vinted-negotiation.component.angular.spec.ts`), Worker- und Erweiterungstests (171 Tests, strenger Typcheck und Bau) sowie lokaler `npm run preflight` (Details in PR-Beschreibung). Offen: Vollständige CI-Pflichtprüfungen (Datenbanktests, Browser-E2E, Marketplace-Image-Prüfung).

## 2026-12-28 - Juna - Inserieren, Bearbeiten und Relist aufgeteilt

- Block 4 und damit letzter Teil von Phase 4 der Aufräumaktion, ohne gewollte Funktionsänderung.
- Bearbeiten war im Dienst eine einzige Funktion mit 686 Zeilen, das Veröffentlichen eine mit 364 und das Ausfüllen eine mit 302. Formular, schnelles Speichern, Speichern über die Maske, Gegenlesen, Ausfüllen, Löschen des alten Inserats beim Relist und die Suche nach dem neuen Inserat haben jetzt eigene Dateien.
- Der Stand eines Versuchs (Freigaben, begonnener Klick, Löschbeleg) steht jetzt in `marketplace-listing-attempt.ts` statt in verschachtelten Funktionen. Je Schreibschritt gibt es weiterhin genau einen gespeicherten Beginn.
- `vinted-browser-actions.ts` hat die Inserataktionen an `vinted-browser-listing-actions.ts` abgegeben. Fotoupload und Löschen sind innerhalb ihrer Datei in kleinere Schritte geteilt.
- Geprüft: Alter und neuer Code liefen mit simulierter Vinted-Seite in 42.000 zufälligen Abläufen mit Störungen gleich, dazu 28.000 Aufrufe der Aktionsliste. Von 21 absichtlich eingebauten Fehlern fielen 20 auf. Eine Prüfung im Fotoupload erreicht die Simulation nicht, sie ist wörtlich übernommen. Alle 242 Browserfälle zum Inserieren und Bearbeiten bestanden vor und nach dem Umbau, ebenso alle Tests des Diensts (1.245 bestanden, 9 übersprungen), Typen, strenger Bau und Lint.
- Offen: Der echte Test am Testkonto geht erst nach der Veröffentlichung, weil nur der ausgelieferte Dienst die Vinted-Anmeldung hat. Reihenfolge: Inserat einstellen, Text und Foto ändern, Preis ändern, relisten.

## 2026-12-28 - Juna - Vollbildansicht mit Vergleichsregler und lesbare Badges im KI-Fotostudio

- Anlass: Im KI-Fotostudio ließen sich weder die rechts erzeugten Bilder noch die große Vorschau per Klick im Vollbild öffnen, und das halbtransparente hellgrüne `Titelbild`-Badge oben links auf erzeugten Kacheln war schwer lesbar.
- Neue Vollbild-Lightbox (`VintedPhotoStudioLightboxComponent`) mit interaktivem Vorher-/Nachher-Vergleichsregler (Ziehen im Bild, Schieberegler und Umschalt-Button `Vergleich`), der bei generierten bzw. bearbeiteten Bildern direkt aktiv startet und bei Serien auch das Durchblättern unterstützt.
- Klick-Öffnung ins Vollbild für erzeugte KI-Hintergrundkacheln (`RelistPhotoBackgroundEditorComponent`, auch für bereits fertige Kacheln im Lauf), erzeugte KI-Tragebilder (`VintedPhotoStudioTryonComponent`) sowie die Hauptvorschau (`VintedListingPhotoPreviewComponent`).
- Beschriftungs-Badges (`Titelbild`, `Foto 2` usw.) auf erzeugten Hintergrundkacheln auf kontrastreiches dunkles Badge mit weißer Schrift (`bg-media-ink/85 text-white`) umgestellt.
- Geprüft: Neue und erweiterte Angular-Komponententests für Lightbox, Hintergrundeditor, Tragebild und Fotostudio sowie `npm run preflight` (Format, Lint, Typen, Shared-UI, betroffene Tests, Produktionsbau). Offen: Browser-CI-Jobs (`core-smoke`, `ui`).

## 2026-12-28 - Juna - Vinted-Aktionen nach Themen aufgeteilt

- Block 3 von Phase 4 der Aufräumaktion, ohne gewollte Funktionsänderung.
- Im Dienst standen alle Aktionen in zwei Dateien mit Funktionen von bis zu 710 Zeilen. Inserat, Nachrichten, Profil, Anmeldung, Kontoabgleich und Versand haben jetzt eigene Dateien. `isolated-browser-actions.ts` hat statt 2.076 noch rund 90 Zeilen, `marketplace-account-action-runner.ts` statt 1.121 noch rund 270.
- Sieben Prüffunktionen für Antworten zu Cloud-Einrichtung, Profil und Inseratstatus gab es in App und Dienst doppelt. Sie stehen jetzt einmal unter `supabase/functions/_shared/`. Der Dienst lehnt unbekannte Felder weiterhin ab, die App weiterhin nicht.
- `570_marketplace_account_actions.sql` ist nach Themen auf sechs Schemadateien verteilt. Rechte stehen direkt unter jeder Funktion statt in einer Schleife über Namensmuster. Die Migration `20261228120000_list_account_action_function_rights.sql` setzt dieselben Rechte noch einmal ausdrücklich und ändert nichts.
- Geprüft: Datenbank aus den Dateien vor und nach der Aufteilung verglichen, 12.045 Einträge gleich. Alter und neuer Dienst verhielten sich in 400.000 zufälligen Aktionsaufrufen und 60.000 simulierten Aufträgen gleich, die Prüffunktionen in rund 6.000 Fällen je Funktion. Alle Tests des Diensts (1.245 bestanden, 9 übersprungen), 2.598 App-Tests der Marktplatzseiten, Typen, strenger Bau des Diensts und `npm run preflight`.
- Offen: Datenbanktests, Imagebau und Browserfälle des Diensts laufen erst in der CI. Kein Test mit einem echten Vinted-Konto. `favoriteOfferPriceCents` steht weiterhin in App und Dienst.

## 2026-12-28 - Juna - Echtes Munbyn-BLE-Protokoll (0xabf0) für RW403B ergänzt

- Anlass: Im Praxistest verband sich der Munbyn RW403B per Web Bluetooth und nahm die Daten entgegen, druckte aber nicht. Ursache: Über BLE ignoriert der RW403B rohes TSPL und erwartet das eigene gerahmte Protobuf-Protokoll auf Service `0xabf0` (Control `0xabf1`, Notify `0xabf3`, Data `0xabf4`, 832-Dot-Druckkopf mit `1 = schwarz`).
- Neues Protokollmodul (`munbyn-ble-protocol.ts`) für Status-Aufweckframe, Cancel, sektionsweise 400-Byte-Print-Frames, End-Frame, Report-Parser und deutsche Fehlertexte (Papier alle, Deckel offen, Stau, Überhitzung).
- `BluetoothLabelPrinterService` erkennt Munbyn-Drucker automatisch an Service `0xabf0` (inkl. automatischem 20-Byte-MTU-Fallback) und nutzt für andere Bluetooth-Etikettendrucker weiterhin TSPL2. `ShippingLabelPrintDialogComponent` schaltet beim Drucken automatisch um.
- Geprüft: Golden-FNV-32-Hash-Test (`0xff1c23d4`) und Report-Parser-Tests (`munbyn-ble-protocol.spec.ts`), vollständiger Munbyn-BLE-Transport-Test (`bluetooth-label-printer.service.dom.spec.ts`), Dialog-Tests und `npm run preflight`. Noch offen: erneuter Praxistest am echten RW403B nach dem Rollout.

## 2026-12-28 - Juna - PDF-Worker gebündelt, QR-Codes druckbar und Aktionen vereinfacht

- Anlass: Im Live-Betrieb scheiterte die neue Druckvorschau mit „Setting up fake worker failed / Failed to fetch dynamically imported module“, weil `/pdfjs/pdf.worker.min.mjs` als `.mjs` nicht über die statische Nginx-JS-Regel und das PWA-Inventar ausgeliefert wurde. Außerdem wirkten „Druck-PDF öffnen“ und „Etikett zuschneiden und drucken“ doppelt und QR-Codes konnten nicht gedruckt werden.
- Neuer Angular-Worker (`shipping-label-pdf.worker.ts`) bündelt den PDF.js-Worker als reguläre gehashte `.js`-Datei im Root (automatisch Nginx-, CSP- und PWA-konform); der alte `.mjs`-Asset-Eintrag in `angular.json` entfällt.
- `ShippingLabelRendererService`, `buildCroppedLabelsPdf`, `ShippingLabelPrintDialogComponent` und `VintedShippingService.downloadPdf` unterstützen jetzt neben PDFs auch PNG-/JPEG-Versandscheine (z. B. digitale QR-Codes).
- Einheitlich drei klare Aktionen nebeneinander (**Drucken**, **Öffnen**, **Herunterladen**) für jeden gespeicherten Versandschein unter `Vinted → Versandscheine` und `Versand` (inkl. Detail-Drawer und Sammeldruck).
- Geprüft: Format, Lint, Typen, Shared-UI, neue und angepasste Tests, `npm run preflight` sowie echter Bau- und Worker-Check.

## 2026-12-28 - Juna - Vinted-Kontoabgleich nach Themen aufgeteilt

- Block 2 von Phase 4 der Aufräumaktion, ohne gewollte Funktionsänderung.
- `vinted-account-import.ts` hatte 2.459 Zeilen mit zwei sehr langen Funktionen zum Lesen und Auswerten. Profil, Inserate, Gespräche, Nachrichten und Verkäufe lesen und werten jetzt je in eigenen Dateien aus. Die Hauptdatei legt nur noch die Reihenfolge fest und hat 286 Zeilen, keine der neuen Dateien mehr als 389.
- Hilfsfunktionen mit allgemeinen Namen wie `record`, `string` oder `pages` heißen jetzt nach ihrem Zweck.
- Die Testdatei mit 4.489 Zeilen ist nach denselben Themen aufgeteilt, die Testfälle sind unverändert.
- Umbenennen, Verschieben, Aufteilen und Tests liegen in getrennten Commits.
- Geprüft: Typen, Lint und Bau des Diensts, alle Tests des Diensts (1.245 bestanden, 9 übersprungen), 194 Tests der Erweiterung und der Schnittstellenliste, `npm run preflight`. Zusätzlich lieferten alter und neuer Abgleich in rund 16.000 zufälligen Abläufen mit Störungen, entzogenem Zugriff und verändertem Postfach dieselben Abrufe und Ergebnisse.
- Offen: Die Browserfälle des Diensts laufen erst in der CI. Kein Test mit einem echten Vinted-Konto.

## 2026-12-28 - Juna - Druckvorschau mit Zuschnitt und Bluetooth-Thermodruck für Versandscheine

- Anlass: Vinted-Versandscheine kommen je nach Versanddienst häufig im A4-Format oder quer gedreht und mussten bisher umständlich über externe Editoren (z. B. Munbyn Editor) zugeschnitten und an Bluetooth-Etikettendrucker wie den Munbyn RW403B geschickt werden.
- Neuer Druckvorschau-Dialog (`ShippingLabelPrintDialogComponent`) mit automatischer Randerkennung (`detectLabelCrop`), automatischer 90°-Drehung bei Querformat, wählbarer und gemerkter Etikettengröße (Standard 100 × 150 mm, DIN A6, 100 × 100 mm, Original) sowie manuellem Drehen.
- Direkter Bluetooth-Thermodruck per Web Bluetooth und 203-DPI-TSPL2 (`BluetoothLabelPrinterService`, `encodeTsplBitmapLabel`) sowie Systemdruckfenster (`@media print` in exakter Etikettengröße) und verlustfreier Vektor-PDF-Download (`buildCroppedLabelsPdf`).
- PDF-Rendering über `pdfjs-dist` mit lokalem Worker-Asset (`/pdfjs/pdf.worker.min.mjs`) passend zur strengen CSP.
- Eingebunden bei Einzel- und Sammeldruck unter `Versand` (`ShippingComponent`) sowie in `Vinted → Versandscheine` (`VintedShippingLabelsComponent`).
- Geprüft: Unit- und Angular-Komponententests für Zuschnitt, PDF-Layout, TSPL-Kodierung, Web-Bluetooth-Transport, Druckvorschau-Dialog und Versandschein-Liste; Shared-UI-Prüfung, Format, Lint, Typen, Produktionsbau und `npm run preflight`. Noch offen: Praxistest des Bluetooth-Direktdrucks am echten Munbyn RW403B.

## 2026-12-28 - Juna - Alter Direktweg für Vinted-Aktionen entfernt

- Block 1 von Phase 4 der Aufräumaktion, ohne gewollte Funktionsänderung. Eine Bestandsaufnahme der großen Vinted-Abläufe ging voraus, die vier Blöcke stehen in `docs/cleanup/README.md`.
- Kontoaktionen laufen in der Cloud immer über die Warteschlange, lokal ist der Dienst nur lesend. Der direkte Weg dahinter war nicht mehr erreichbar und ist im Dienst samt Browser-Wiederverwendung, Relist-Sperre und Zubehör entfernt. Die Route `connections/sync` ohne `/start` entfällt.
- Wichtige Schutzfälle prüfte nur der alte Weg. 13 Fälle prüfen sie jetzt am Weg über die Warteschlange.
- Die App hat sechs ungenutzte Methoden zum direkten Lesen und Speichern von Inserat und Profiltext verloren, dazu das ungenutzte Nachlesen der Beschreibung samt Zwischenstand.
- Dieser Zwischenstand hätte nach dem Speichern einen alten Text zeigen können. Keine Seite rief das Nachlesen noch auf, Nutzer waren also nicht betroffen. Jetzt zählt nur der gespeicherte Text, zwei neue Tests prüfen das.
- Erweiterung 1.14.24: Die Meldung bei pausierter Vinted-Sitzung zeigt Umlaute wieder richtig.
- `vinted-worker-rollout.md` ist gelöscht, der gültige Rückweg steht im README des Diensts. Sechs Vinted-Dokumente sind auf geltende Regeln und offene Punkte gekürzt, drei davon umbenannt.
- Geprüft: Typen und Lint, alle Tests des Diensts (1.245 bestanden, 9 übersprungen), 1.563 App-Tests der Marktplatzseiten, 414 Tests der Erweiterung, `npm run preflight`. Kein Test mit einem echten Vinted-Konto.
- Offen: Die Auftragsarten für das alte Lesen und Speichern bleiben in Datenbank und Dienst, solange ältere App-Fassungen sie senden können.

## 2026-12-27 - Juna - Glocke merkt sich das gewählte Konto

- Anlass: Ein Kunde, der auch Mitarbeiter ist, stellte die Glocke auf „Eigenes Konto“. Nach jedem Neuladen oder Kontowechsel stand sie wieder auf „Alle Konten“.
- Die Auswahl bleibt jetzt je Person auf dem Gerät gespeichert. Entfällt der Zugang zum gewählten Konto, gelten wieder alle Konten.
- Die Zahl an der Glocke zählt nur noch Meldungen des gewählten Kontos. Einladungen zählen immer.
- Im eigenständigen Supportbereich entfällt die Kontoauswahl, dort gibt es nur persönliche Meldungen.
- Geprüft: Tests der Kopfzeile, `npm run preflight`. Der neue Fall scheitert ohne die Änderung. Nicht mit einem echten Mitarbeiterkonto im Browser geprüft.

## 2026-12-27 - Juna - Jede SQL-Funktion steht nur noch einmal

- Phase 3 der Aufräumaktion, ohne Funktionsänderung. 148 von 1.008 Funktionen standen zwei- bis viermal in `supabase/schemas/`. Jede steht jetzt einmal in der Datei ihres Themas, mit ihren Rechten. Die Schemadateien sind um rund 17.000 Zeilen kürzer; drei reine Korrekturdateien entfallen.
- Sechs `do`-Blöcke schrieben Funktionstexte erst beim Aufbau um. Der sichtbare Text war dadurch nicht der gültige. Das Ergebnis steht jetzt direkt in den Dateien.
- Am Anfang von `database.sql` steht `check_function_bodies = off`, damit eine Funktion auf spätere Dateien verweisen darf. Alle 1.008 Funktionstexte wurden danach mit eingeschalteter Prüfung bestätigt.
- Migration `20261227230000_align_comments_with_schema_files.sql` gleicht 15 Beschreibungstexte der Datenbank an, sonst nichts.
- Dabei fiel der fehlende Mitarbeiterzugriff auf Vinted-Entwürfe auf. Er ist getrennt behoben, siehe nächster Eintrag.
- Geprüft: Aufbau vor und nach der Änderung in einer eigenen Testdatenbank, 12.045 Einträge (Funktionen, Rechte, Tabellen, Regeln, Trigger, Datenzeilen) ohne Abweichung; Aufbau mit `supabase db diff --use-migra`; Migration auf den Stand aller Migrationen angewendet.

## 2026-12-27 - Juna - Mitarbeiterzugriff auf Vinted-Entwürfe repariert

- Mitarbeiter mit Vinted-Freigabe bekamen bei Entwurfsliste, Relist-Plänen, Aktionsübersicht und Inseratzuordnung „Kein Zugriff“. Nachrichten, die sie über die Cloud verschickten, blieben in der Warteschlange.
- Ursache: Migrationen vom 19. bis 26. Dezember haben sechs Funktionen mit einem Text von vor der Teamfreigabe neu angelegt. Schemadateien und echte Datenbank unterschieden sich dadurch unbemerkt.
- `20261227224500_restore_team_vinted_access.sql` stellt in jeder dieser Funktionen nur die Teamprüfung wieder her. Rechte, Tabellen und Daten bleiben gleich.
- `team_vinted_access.test.sql` und `team_shared_account_work.test.sql` decken die Fälle jetzt ab, auch die Sperre ohne Freigabe und für fremde Teams. Die neuen Fälle scheiterten vor der Migration und bestehen danach.
- Geprüft: Vergleich aller Funktionen zwischen Schemadateien und Migrationen, danach bleiben nur abweichende Kommentare. Alle 205 Datenbanktestdateien bestehen in einer eigenen Testdatenbank. Die Abnahme mit einem echten Mitarbeiterkonto steht aus.

## 2026-12-27 - Juna - Marktplatz-Ordner aufgeteilt, Bezeichner auf Englisch

- Phase 2 der Aufräumaktion, ohne Funktionsänderung. 626 Dateien unter `features/marketplaces/` liegen jetzt nach Plattform (`vinted`, `ebay`, `kleinanzeigen`, `overview`, `shared`), Vinted zusätzlich nach Thema. Adressen in der App bleiben gleich. Regel dazu in `AGENTS.md`.
- Rund 560 deutsche Bezeichner in 254 Dateien heißen jetzt englisch, zum Beispiel `ConfirmDialogService.ask` statt `frage` und `SyncStatusService.report` statt `melde`. Deutsch bleiben Namen, die Daten sind: Farb- und Merkmalswerte, Datenbankschlüssel, URL-Parameter und gespeicherte Browserschlüssel.
- Datums- und Zahlenfeld führten jede Einstellung doppelt, einmal deutsch und einmal englisch. Die deutschen Doppel und der ungenutzte Typ `DatevBookingRecord` sind entfernt.
- `scripts/affected-tests.mjs` kennt die neuen Ordner. Für alle 626 Dateien wählt es dieselben Browserfälle wie vorher.
- Geprüft: Vergleich von 104.758 Namensstellen vor und nach der Umbenennung ohne Abweichung, Typen, Lint, Produktionsbau, 7.538 Anwendungstests, 317 Browserfälle, Shared-UI-, Altlasten- und Suite-Prüfung sowie Skript-, Landing- und PWA-Verträge. Unter Windows schlagen vier bekannte Linux-Prüfungen fehl. Datenbank-, Image- und Produktions-PWA-Jobs sowie Actionlint laufen in der CI.

## 2026-12-27 - Juna - Offene Zweige geprüft und Supabase-Rückweg dokumentiert

- Acht offene Zweige und den ungesicherten GoLogin-Zwischenstand mit `master` verglichen. Übernommene oder überholte Stände nach Freigabe entfernt; `juna/super-admin-expenses` bleibt als fertige, unveröffentlichte Funktion erhalten.
- Der Rückweg für das Supabase-Update vom 18. Dezember stand nur in einem nie gemergten Protokolleintrag. Er steht jetzt in `deploy/README.md`. Sicherungsordner und Skript auf dem Server nur gelesen, nichts ausgeführt.

## 2026-12-27 - Juna - Projektordner und Doku aufgeräumt

- Phase 1 der neuen Aufräumaktion, ohne Funktionsänderung. 228 von 302 Doku-Dateien gelöscht: erledigte Pläne, Prüfberichte, Aufgabenberichte, Entwürfe und Konkurrenzanalysen. Dieses Protokoll enthält nur noch Dezember 2026.
- Ungenutzte Technik entfernt: zwei Vitest-Konfigurationen, acht npm-Befehle, zwei alte GitHub-Abläufe, sieben Skripte und Tests, den Sniper-Prototyp und zehn Bilder. Die Mailvorlagen und Funktionen auf dem Server verwenden diese Bilder nicht.
- Die strengen Testgrenzen für `cost-basis.ts`, `lot-cost.ts` und `sale-metrics.ts` stehen jetzt in `vitest.config.ts`. `playwright.nightly.config.ts` heißt `playwright.browsers.config.ts`, der Befehl dazu `test:e2e:browsers`.
- `README.md` und `ARCHITECTURE.md` neu geschrieben. `.gemini/GEMINI.md` verweist nur noch auf `AGENTS.md`. Doppelte Test-, CI- und Markenlabel-Dokumente zusammengeführt, lose Dateien in Themenordner einsortiert und Verweise repariert.
- Geprüft: Format, Lint, Typen, Produktionsbau, Shared-UI- und Suite-Prüfung, 2.955 Node-Tests, Skript-, Landing- und PWA-Verträge. 220 Verweise in der verbliebenen Doku führen auf vorhandene Dateien. Unter Windows schlagen vier bekannte Linux-Prüfungen fehl. Nicht lokal geprüft: Workflow-Syntax, weil Actionlint fehlt, sowie Browser-, Datenbank- und Imagejobs; sie laufen in der CI.

## 2026-12-27 - Juna - Vinted Sniper Feinschliff und Suchkatalog-Zuordnung für Modeaccessoires

- **Modeaccessoires & Zielgruppen im Quellen-Matching repariert (`sniper_vinted_search_category_mappings`, `sniper_watchlist_source_keys`, `complete_sniper_search_filter_run`, `sniper_feed_search`, `sniper_feed_capacity`, `services/sniper/src/vinted/catalog-page.ts`, Migration `20261227170000_sniper_vinted_search_category_mappings.sql`):** Vinteds Verkaufsbaum führt Modeaccessoires (`5496` ff., z. B. `5555` `Modeaccessoires > Tücher & Schals`) sowie `5523` (`Damen > Kleidung > Röcke`) unter IDs, die im öffentlichen Vinted-Suchkatalog (`/catalog?catalog_ids=…`) 0 Treffer liefern. Die neue Zuordnung übersetzt sie je Zielgruppe (Damen, Herren, Mädchen, Jungs) auf die wirksamen Suchkatalog-Quellen (z. B. `5555` + `Damen` → `89`, `Herren` → `87`, `Mädchen` → `1580`, `Jungs` → `1741`) und stellt laufende Feeds beim Ausrollen direkt um. Zusätzlich erkennt `splitItemDetails` im Sniper-Katalogparser zustandsreine `secondLine`-Werte größenloser Artikel (z. B. Schals mit nur `Sehr gut` / `Neu, mit Etikett`) nun korrekt als `condition` mit `size = null` statt als falsche Größe.
- **Leerer Feed beruhigt (`DealFeedSearchComponent`):** Doppelte Status-Pill `Live · geprüft …` im Leerzustand entfernt (steht bereits im Feed-Kopf) und die hektische `animate-ping`-Animation durch eine ruhige, schlichte Icon-Darstellung ersetzt.
- **Ansicht & Deal-Cards aufgeräumt (`DealMonitorComponent`, `DealCardComponent`, `DealFeedSearchComponent`, `feed-view.ts`):** Das redundante Auge-Icon im Spalten-Header sowie „Aus Ansicht ausblenden“ im `•••`-Menü entfernt (Ein-/Ausblenden läuft über die Feed-Leiste oben), den Fokus/Nebeneinander-Umschalter auf `<app-segmented-choice appearance="filter">` mit klar erkennbarem Aktiv-Zustand umgestellt und an die Höhe von `+ Neuer Feed` angeglichen. Neu hinzu kommt ein 1-Klick-Kartenstil-Umschalter oben rechts (gespeichert je Konto) zwischen **Foto-Karten** (Photo-Hero mit Preis-Pill samt `inkl. Schutz` unten links auf dem Foto, Vinted-Link + Favoriten-Herz oben rechts, darunter fest ausgerichteter Titel-, Marken- und Badge-Block) und **Kompakter Liste** (horizontaler Sniper-Streifen mit Foto links, Preis rechts, fester Badge-Reihe und kompakten Direktaktionen). Zustand-Badges sind farblich abgestuft (`Neu` grün, `Sehr gut` blau, `Gut` gelb, `Zufriedenstellend` rot), und Größen-Badges erscheinen nur bei Artikeln mit echter Größe.

## 2026-12-27 - Juna - eBay-Statistik behält bekannte Zahlen

- Beim Nachmessen von v0.605.1 verschwanden die Zahlen der eBay-Statistik gelegentlich zugunsten von „Trafficdaten nicht verfügbar“. Die Seite fragte Kennzahlen und Artikelauswertung gleichzeitig ab; der Server lässt je Kontoverbindung aber nur einen Abruf zu und lehnte bei zwei von drei gemessenen Öffnungen einen davon ab (409).
- `EbayAccountApiService` stellt die Statistikabrufe jetzt nacheinander und nutzt einen gleichen laufenden Abruf mit. Ist die Verbindung trotzdem beschäftigt, folgen bis zu drei Wiederholungen nach 1, 2 und 4 Sekunden. Der Server bleibt unverändert.
- Bei einer vorübergehenden Störung bleiben bekannte Zahlen stehen, darüber erscheint „Trafficdaten nicht aktualisiert“. Fehlende Rechte oder eine abgelaufene eBay-Freigabe entfernen die Zahlen weiterhin.

## 2026-12-27 - Juna - Letzte sichtbare Ladeeffekte beim Öffnen von Seiten behoben

- Nachmessung von v0.603.2 in der veröffentlichten App zeigte noch einzelne Stellen, die nach dem Öffnen nachrückten. Diese sind behoben: Marktplatz-Übersicht, Tarife, Abonnement, eBay, Versandscheine, Vinted-Übersicht, Vinted-Statistik, Inserate und Vinted Sniper.
- Eine Seite wartet beim Klick jetzt bis zu 1,5 s auf ihre Werte (vorher 0,7 s). Damit der Klick trotzdem sofort spürbar ist, markiert das Menü den gewählten Punkt schon währenddessen (`src/app/core/utils/selected-page-url.ts`), auch innerhalb der Einstellungen. Wird der Wechsel abgebrochen, springt die Markierung zurück.
- Die Marktplatz-Übersicht zeigt ihre Liste erst, wenn alle Konten geantwortet haben, spätestens zwei Sekunden nach dem Öffnen. Fällt nur eBays Abfrage der Aufrufe aus, bleibt der letzte bekannte Wert stehen.
- Bilder, die sich nicht laden ließen, zeigen fünf Minuten lang direkt den Platzhalter. Offline gilt das nicht.
- Ein Kleinanzeigen-Browserfall scheiterte unter Last gelegentlich, auch ohne diese Änderung: Der Test meldete den Auftrag als beendet, bevor er die nachgebildete Erweiterung erreicht hatte. Er wartet jetzt darauf.
- Messwerte und verbleibende Grenzen stehen in Etappe 7 im Plan `docs/implementation/app-start-and-public-pages-plan.md`.

## 2026-12-27 - Juna - Echter Rabatt je Verhandlungsschritt

- Ein Kunde meldete automatische Gegenangebote mit nur 32 Cent Nachlass. Die Automatik war eingeschaltet und rechnete richtig: 10 % Höchstnachlass und ein erster Schritt von 10 % ergeben 1 % vom Preis. Die Schritte wurden offenbar als Rabatt gelesen. Live wurde nur gelesen, keine Einstellung geändert.
- Unter „Verhandlung“ steht neben jedem Schritt jetzt der tatsächliche Rabatt. Bei festen Beträgen oder Preisgrenzen hängt er vom Artikelpreis ab und bezieht sich auf den Beispielpreis. Berechnung, Standardwerte und gespeicherte Einstellungen bleiben gleich.

## 2026-12-27 - Juna - Leerzustände im Vinted Sniper modernisiert

- Die bisherige verschachtelte dunkle `<app-card>` innerhalb leerer Feed-Spalten im **Vinted Sniper** (`DealFeedSearchComponent`) entfernt und durch zentrierte, rahmenlose Leerzustände direkt auf der Feed-Fläche ersetzt.
- Aktive leere Feeds zeigen ein ruhiges Live-Emblem mit sanftem Puls, klarer Typografie, Live-Status-Pill (`Live · geprüft …` / `Live-Suche aktiv`) und einem direkten Button **Filter anpassen**, der den Feed-Editor für den jeweiligen Feed öffnet.
- Startende Feeds, leere Live-Filter-Treffer, pausierte Feeds (mit direktem **Jetzt starten**-Button) sowie der Initialzustand **Noch keine Feeds** (mit **Ersten Feed anlegen**-Button) folgen nun derselben klaren, modernen Darstellung.

## 2026-12-27 - Juna - Seiten erst zeigen, wenn sie vollständig sind

- Alle Seiten der App samt Formularen, Detailseiten, Einstellungen und Adminbereich erscheinen erst, wenn ihre Werte und Bilder bereitliegen. Die Frist beträgt 0,7 s beim Klick und 1,5 s beim Neuladen; danach erscheint die Seite wie bisher mit Ladezustand (`src/app/layout/prepared-page.resolver.ts`).
- Guthaben, Zusatzzahlen, Versandscheine, Statistik, Rabattknopf und Cloud-Freigabe stehen beim erneuten Öffnen sofort da. `LastKnownValuesService` bindet diese Werte an Person, Konto, Rolle und Rechte. Tarifanzeige, Cloud-Freigabe und erkannte QR-Codes bleiben bis zu sieben Tage auf dem Gerät und werden beim Abmelden gelöscht.
- Zugeschnittene Fotos verschwinden bei einer Aktualisierung nicht mehr kurz, weil der fertige Ausschnitt erhalten bleibt.
- „Offene Entwürfe“ unter Verkäufe wechselte ohne Entwürfe alle 30 Sekunden kurz auf „…“. Der Stand bleibt jetzt während der Abfrage stehen.
- Jede Route bereitet nur vor, was die Seite beim Öffnen selbst liest. `PreparedReadService` reicht die Antwort genau einmal weiter; nach zehn Sekunden oder einem Wechsel von Konto, Rolle oder Betreiberrecht verfällt sie. Abrufe, die der Server als gelesen vermerkt, stellt weiterhin erst die geöffnete Seite.
- Lade- und Sperrzustände von „Aktualisieren“-Knöpfen erscheinen nur noch nach einem eigenen Klick, nicht bei automatischen Abfragen (`requestedLoading`).
- Das eBay-Logo wurde doppelt geladen, weil die Seitenleiste dieselbe Datei als Maske nutzte. Sie hat jetzt eine eigene Datei.
- Messwerte, Grenzen und bewusste Ausnahmen stehen als Etappe 7 im Plan `docs/implementation/app-start-and-public-pages-plan.md`.

## 2026-12-27 - Juna - Vinted Sniper neu gestaltet, schwebende Drawer und Kategorie-Zielgruppe

- Der bisherige Feed-Bot heißt einheitlich **Vinted Sniper** (Navigation: `Vinted Sniper` mit `Live-Feeds` und `Favoriten`). Die Seite nutzt standardmäßig die volle Bildschirmbreite über `PageLayoutService.setForceFullWidth(true)` ohne 88rem-Begrenzung.
- Auf Desktop lassen sich Feeds klar zwischen **Fokus** (ein Feed über die volle Breite) und **Nebeneinander** (per Klick ohne künstliche 3-Spalten-Grenze ein- und ausblendbar, ohne Feeds zu löschen) umschalten; ein 1-Klick-Fokus-Button zoomt in einen einzelnen Feed und kehrt mit einem Klick zur Spaltenansicht zurück. Auf Mobilgeräten (`< 768px`) ist ausschließlich der Fokus-Modus mit einer kompakten Feed-Select-Box aktiv; das Kartenraster zeigt zwei Inserate nebeneinander.
- Die Deal-Karten sind einheitlich aufgebaut (`4:5`-Bild, Zeit-Badge, Artikelpreis und Gesamtpreis inkl. Käuferschutz, deutliche Größe, Marke, Titel, Zustand und Vinted-Button); auch die Detailansicht zeigt den Gesamtpreis inkl. Käuferschutz.
- Alle `presentation="drawer"`-Dialoge in `ModalShellComponent` schweben nun anwendungsweit mit einheitlichem Randabstand und vier abgerundeten Ecken (einschließlich Feed-Editor und Aktionen-Drawer).
- Im Kategorie-Picker (`CategoryPickerComponent`) nutzen Hover und aktive Option jetzt `bg-fb-surface-hover` statt `bg-fb-surface-alt`, sodass der Hover-Kontrast im hellen und dunklen Design klar sichtbar ist.
- Im Feed-Editor erscheint bei Kategorien mit `accessory_department` (z. B. `Modeaccessoires > Tücher & Schals`) automatisch eine schlichte Select-Box **Zielgruppe** mit den gültigen Katalogoptionen; Migration `20261227060000_sniper_feed_accessory_audiences.sql` erweitert `sniper_watchlists.audience` und `save_sniper_watchlist` um `girls` und `boys`.

## 2026-12-27 - Juna - Vinted-Artikelkarten im Foto-Overlay-Design vereinheitlicht

- Neues gemeinsames Foto-Overlay (`app-vinted-card-photo-overlays`) nach dem Hybrid-Konzept umgesetzt: Auf Desktop stehen Kontoname oben links und Zeit/Status oben rechts in einer gemeinsamen Rasterzeile ohne Überlappung; auf Mobil nutzt der Kontoname oben die volle Breite und Zeit/Status sitzt unten rechts neben Zusatzhinweisen (`Gepusht`, `Reserviert`, `Konto gesperrt`).
- Einheitlich für die Rasterkarten im **Kleiderschrank**, in **Flipbase- und Vinted-Entwürfen** sowie in den **Verkäufen** eingesetzt; Listen- und Tabellenansichten sowie das deutsche Zeitformat (`Std.`, `Min.`, `Sek.`, `T`) bleiben unverändert.
- Preise nutzen durchgängig `whitespace-nowrap`, damit das `€`-Zeichen nicht allein umbricht. Auf Mobil (und bei laufender Preisübertragung) verteilen sich Aufrufe und Favoriten bzw. `Erstellt` und Datum unter dem Preis links-rechts über die volle Kartenbreite.
- Einheitliche Fußzeilen mit rechts abgesetzter Lösch- bzw. Verwerfen-Aktion (`ml-auto`). Im Kleiderschrank wird der Button „Rabatt anpassen“ nur noch gerendert, wenn Favoritenrabatte aktiv sind — dadurch entsteht keine leere Lücke mehr zwischen den Aktions-Icons.
- Bestehende Unit-Tests für Kleiderschrank, Verkäufe, Vinted-Entwürfe und Altersanzeige angepasst sowie Tests für `VintedCardPhotoOverlaysComponent` ergänzt.

## 2026-12-27 - Juna - Proportionen, KI-Buttons und Beschriftungen im KI-Fotostudio angepasst

- Die rechte Werkzeugspalte im KI-Fotostudio hat auf Desktop jetzt mehr Breite (`minmax(28rem, 33rem)`), während die Vorschau links etwas kompakter bleibt, damit Einstellungen und Vorlagen nicht mehr gequetscht wirken.
- Die Tabs sind auf einzeilige Kurzbezeichnungen gekürzt (**KI-Hintergrund**, **KI-Tragebild**, **Optik**); ebenso die Auswahl unter _Anwenden auf_ (**Alle**, **Auswählen**, **Dieses Foto** ohne Umbruch), der Modus-Umschalter im Tragebild (**Vorlagen**) und der Vorlagen-Button (**Speichern** mit unverändertem `aria-label`). Die Tragebild-Vorlagen stehen jetzt luftig untereinander statt in zwei schmalen Spalten.
- Für **KI-Hintergrund erstellen** und **KI-Tragebild erstellen** gibt es die eigenständige Button-Variante `ai-action` (sanfter violetter Verlauf mit dezentem Licht-Sweep ohne doppeltes äußeres Band), passend zum abgestimmten Mockup.
- Bestehende Button-, Studio- und E2E-Tests wurden auf die neuen Bezeichnungen und die neue Variante aktualisiert.

## 2026-12-26 - Juna - KI-Fotostudio überarbeitet

- Das KI-Fotostudio nutzt auf Desktop jetzt eine feste rechte Werkzeugspalte neben der großen Vorschau. Die Bereiche heißen einheitlich **KI-Hintergrund**, **KI-Tragebild** und **Optik & Zuschnitt**; die Hauptaktionen sind klar als KI-Aktionen gestaltet.
- Bei **KI-Hintergrund** und **KI-Tragebild** weichen die Einstellungen während der Erstellung einer ruhigen Prozessansicht mit Fortschrittsbalken, 3-Schritt-Anzeige, Abbrechen-Aktion und animierten Bild-Platzhaltern, die nacheinander als fertige Vorschauen erscheinen. Nach Abschluss erscheinen erst die Entscheidungsaktionen (**Übernehmen**, **Neu erstellen**, **Verwerfen**; bei Serien lassen sich einzelne fertige Bilder abwählen oder fehlgeschlagene gezielt wiederholen).
- Die Hintergrundstile und Muster bleiben klassische Dropdowns nebeneinander. **Optik & Zuschnitt** bündelt die Schnellwerkzeuge (90° drehen, Spiegeln, Zuschneiden) mit klaren Symbolen und teilt die Regler in **Licht & Farbe** sowie **Details & Ausrichtung** auf. Der Vorher/Nachher-Vergleich lässt sich zusätzlich direkt auf dem Foto ziehen.
- Bestehende Angular- und E2E-Tests wurden an die neuen Bezeichnungen und den 3-Phasen-Ablauf angepasst.

## 2026-12-26 - Juna - Seiten ohne sichtbares Nachladen

- Kleiderschrank, Entwürfe, Mediathek und Tabellen laden verkleinerte Bilder statt der Originale. Die kleinen Bilder bleiben auf dem Gerät und werden beim Abmelden gelöscht. Originale, Bearbeitung und Relist verwenden weiter die unveränderten Dateien.
- Einkäufe und Verkäufe zeigen beim erneuten Öffnen sofort den letzten Stand und aktualisieren ihn im Hintergrund; auch der Kontostatus im Kopf der Vinted-Seiten springt nicht mehr nach.
- Nach dem App-Start lädt `PagePreloadService` diese Seiten im Hintergrund vor, damit schon der erste Klick ohne Ladehinweis auskommt.
- Der Verbindungsaufbau mehrerer Live-Kanäle löst nur noch eine gemeinsame Abfrage der Kontoaktionen aus.
- Bildverkleinerung ist in der lokalen Supabase-Konfiguration und in den Browsertests der CI jetzt aktiv, wie auf dem Server. Ohne sie beantwortet er jede Vorschau mit 404 und die App lädt das Original.
- Messwerte vorher und nachher stehen als Etappe 6 im Plan `docs/implementation/app-start-and-public-pages-plan.md`.

## 2026-12-26 - Juna - Preisseite und Fehlerseite für flipbase.de

- `/preise/` zeigt die vier Cloud-Tarife mit denselben Karten wie die Startseite, dazu eine Vergleichstabelle und Fragen zu Kosten, Tarifwechsel, Kündigung und Credits. Ein Test gleicht Karten, Tabelle und strukturierte Daten mit `subscription-plans.ts` ab.
- Unbekannte Adressen lieferten eine leere Antwort. Sie zeigen jetzt `landing/404.html`, weiterhin mit Status 404. Die Regel steht im Caddyfile ohne `handle_errors`, weil dort die Sicherheits-Header der Seite fehlen würden.
- Die Auslieferungsprüfung verlangt die Preisseite in der Sitemap und die Fehlerseite bei einer unbekannten Adresse.
- SSR der Übersicht ist im Plan als zurückgestellt eingetragen.
- Ladezeiten von Kleiderschrank, Entwürfen, Mediathek, Einkäufen und Verkäufen in der veröffentlichten App gemessen; Ursachen und Reihenfolge stehen als Etappe 6 im Plan. Dafür wurde noch nichts geändert.

## 2026-12-26 - Juna - Reselling-Ratgeber-Hub und vier SEO-Ratgeber ergänzen

- Neuen öffentlichen Ratgeberbereich (`/ratgeber/`) samt vier praxisnahen Leitfäden für Suche und KI-Systeme angelegt: **Differenzbesteuerung (§ 25a UStG)** (`/ratgeber/differenzbesteuerung-reselling/`), **PStTG (DAC7) & Gewerbe** (`/ratgeber/psttg-dac7-gewerbe-reselling/`), **Schneller verkaufen auf Vinted** (`/ratgeber/vinted-schneller-verkaufen/`) und **Vinted-Deals zuerst finden** (`/ratgeber/vinted-deals-finden/`). Jeder Artikel enthält `BreadcrumbList`-, `Article`- und `FAQPage`-JSON-LD (je 5 FAQs), ein linkes Sticky-Inhaltsverzeichnis, klare Rechenbeispiele/Tabellen und Crosslinks auf Rechner und Produktseiten.
- Footer-Spalte **Werkzeuge** auf allen bestehenden Seiten (inkl. `en/` und ausschließlich im `<footer>` der Rechtsseiten) um `Reselling-Ratgeber` erweitert; veraltete Formulierung in FAQ #5 von `/reselling-buchhaltung/` auf `Gebühren- & Gewinnvergleich` aktualisiert.
- `landing/sitemap.xml` (14 URLs), `landing/llms.txt`, `deploy/Caddyfile` (`/ratgeber /ratgeber/*` mit `no-cache`), `landing/analytics-consent.js` (`topic_page_click` für `/ratgeber/...`), `scripts/verify-landing-deployment.mjs`, `scripts/deployment-metadata.test.mjs` und `scripts/landing-page.test.mjs` entsprechend aktualisiert.
- In Google Analytics 4 (`G-8ZMSVBRJPK`) die ereignisbezogene Dimension `Rechner Typ` (`calculator_type`) angelegt und in der Google Search Console die Sitemap (`9` erkannte Seiten) erfolgreich neu eingereicht.

## 2026-12-26 - Juna - App-Update bleibt nicht mehr am alten Service Worker hängen

- Ursache des seltenen Hängers nach „Jetzt aktualisieren“, mit Chromiums interner Ablaufspur belegt: Für den Wechsel beendet der Browser den bisherigen Service Worker. Kommt in diesem kurzen Moment eine API-Abfrage aus einem offenen Fenster, startet er ihn dafür neu und aktiviert den neuen nicht. Die laufenden Abfragen halten den alten danach wach, gemessen genau fünf Minuten lang. Gestreamte Antworten waren nicht beteiligt.
- API-Abfragen, andere fremde Adressen und `/marketplace-browser/` beantwortet der Worker nie. Er meldet sie jetzt beim Installieren als direkte Netzwerkrouten an. Der Browser startet ihn dafür nicht mehr. Browser ohne diese Funktion arbeiten wie bisher.
- Seit der vorherigen Änderung vom selben Tag öffnet der bisherige Worker die neue Version selbst. Das hilft nur dem ersten Fenster: Hängt die Übernahme im Hintergrund, friert das nächste Fenster beim Aktualisieren ein. Mit dichten Abfragen nachgestellt, hing die Übernahme ohne die neue Behebung in 13 von 20 Läufen und jedes Mal auch das zweite Fenster. Mit der Behebung wechselten beide Fenster in 20 von 20 Läufen.
- Ein neuer Browserfall prüft, dass API-Abfragen den Worker nicht mehr wecken und der Wechsel trotz dichter Abfragen gelingt. Ohne die Behebung scheitert er in 12 von 12 Läufen. Der ursprüngliche Fall lief unter CPU-Last 144-mal ohne Hänger, die Hälfte davon mit abgeschalteter Umgehung. Ohne beides hing er in 3 von 164 Läufen.
- Die Routen gelten ab dem Update, das auf das Release mit dieser Änderung folgt, weil sie zum dann bisherigen Worker gehören.

## 2026-12-26 - Juna - Private eBay-Auslandsverkäufe mit qualifiziertem eBay-Versand mit 0 % berechnen

- Rechenfehler im internen eBay-Gebührenrechner (`src/app/features/ebay-fee-calculator/ebay-fees.ts`) und im öffentlichen Rechner (`landing/calculators.js`, `landing/ebay-gebuehrenrechner/index.html`) behoben: Bei privaten Auslandsverkäufen gilt die Option für qualifizierten Versand über eBay jetzt ebenfalls (`0 %` statt pauschal `5 %` internationale Gebühr; Beispiel `100 € + 10 € Versand` ergibt `5,50 €` ohne bzw. `0,00 €` mit qualifiziertem Versand).
- Die Checkbox `useEbayInternationalShipping` / `#ebay-international-shipping` ist nun auch für private Auslandsverkäufe sichtbar (mit passender Beschriftung) und der FAQ-Eintrag (inkl. JSON-LD) sowie der private Hinweistext in der App sind aktualisiert.
- `ebay-fees.spec.ts` und `scripts/landing-page.test.mjs` testen den Fall `100 € + 10 €` explizit.

## 2026-12-26 - Juna - Letzten Stand der Übersicht sofort zeigen

- Beim Öffnen der App erscheint die Übersicht jetzt mit den zuletzt gezeigten Werten und ihrem Zeitpunkt („Stand …“), während Zugang und neue Werte im Hintergrund geprüft und geladen werden. Vom Nutzer am 26. Dezember freigegeben: Die Werte dürfen kurz vor der Serverprüfung sichtbar sein.
- Die Zugangsprüfungen selbst sind unverändert. Bis alle bestätigt sind und die Updateprüfung des Starts fertig ist, ist die Seite gesperrt. Geladen und gebucht wird erst danach. Lehnt eine Prüfung ab, verschwinden die Werte und werden gelöscht. Bleibt sie ohne Antwort, startet die App neu und wartet wie bisher.
- Gespeichert wird nur auf dem Gerät und nur, was die Übersicht beim Öffnen zeigt, ohne Bestellnummern. Der Stand gilt höchstens sieben Tage, nur für dieselbe Person mit demselben Konto, derselben Rolle und denselben Rechten und nur im selben Zeitraum. Abmeldung und Rechteänderung löschen ihn.
- Die Abrufe der persönlichen Übersichts- und Tabelleneinstellungen hielten alle anderen Datenbankabfragen an, bis ihre Antwort da war. Sie laufen jetzt daneben.
- Gemessen mit nachgebildeter API: Am nächsten Tag erscheint der erste Umsatz mobil nach 1016 statt 1731 ms und am Desktop nach 275 statt 414 ms. Beim direkten Neuladen ist der Gewinn klein, der bestätigte Umsatz kommt dort 48 bis 126 ms später.

## 2026-12-26 - Juna - Kostenlose Rechner und fehlende SEO-Themenseiten auf flipbase.de ergänzen

- Zwei ohne Anmeldung nutzbare Online-Werkzeuge ergänzt: **Gebühren- & Gewinnvergleich** (`/gebuehren-vergleich/`) mit direktem Nebeneinander von Vinted (inkl. Käuferschutz-Richtwert `0,70 € + 5 %`), eBay.de und Kleinanzeigen samt Steuerarten-Check (§ 25a Differenzbesteuerung, § 19 Kleinunternehmer, 19 % Regelbesteuerung) sowie **eBay-Gebührenrechner 2026** (`/ebay-gebuehrenrechner/`) als 1:1-Portierung aller 21 Kategorien, Re-Commerce-5-%-Regel, Sneaker-Sondertarif, Shop-Stufen, Auslandsgebühren und 19 % Gebühren-USt aus `src/app/features/ebay-fee-calculator/ebay-fees.ts`. Alle Berechnungen laufen lokal im Browser (`landing/calculators.js`).
- Zwei fehlende SEO-Themenseiten ergänzt: **Vinted-Automatisierung** (`/vinted-automatisierung/` mit interaktivem Verhandlungs-Chat, Favoriten- und Relisting-Tabs) und **Buchhaltung & Steuern** (`/reselling-buchhaltung/` mit Beleg-/Kostenaufteilung, drei Steuermodi, Bankabgleich, vorläufiger EÜR und automatischer Hell/Dunkel-Vorschau über `data-demo-key` in `landing/product-demo.js`).
- Footer auf allen Seiten (inkl. `en/`, bestehenden Themenseiten und Rechtsseiten — dort ausschließlich im `<footer>`) auf 4 ruhige Spalten entschlackt (**Marke**, **Produkt**, **Werkzeuge**, **Verträge**); **Rechtliches** liegt jetzt als schlanke horizontale Linkzeile unten neben `© 2026 Flipbase`. Crosslinks und ein kompakter Rechner-Block auf der Startseite sind ergänzt.
- `landing/sitemap.xml` (9 öffentliche URLs), `landing/llms.txt`, `deploy/Caddyfile` (`@seite` und `@rechtliches` mit `no-cache`), `landing/analytics-consent.js` (`calculator_used` mit `platform_compare` / `ebay_fees` und neue `topic_page_click`-Ziele), `scripts/verify-landing-deployment.mjs`, `scripts/deployment-metadata.test.mjs` und `scripts/landing-page.test.mjs` entsprechend aktualisiert.
- Alle verbleibenden `tel:`- und `mailto:`-Links in AGB (`landing/agb/index.html`) und Widerrufsbelehrung (`landing/widerrufsbelehrung/index.html`) entfernt, automatische Browser-Verlinkung über `<meta name="format-detection" content="telephone=no, email=no, address=no" />` auf allen vier Rechtsseiten sowie in `src/index.html` deaktiviert und `scripts/landing-page.test.mjs` entsprechend für alle vier Rechtsseiten verschärft.
- Hero-Browser-Vorschau auf `landing/index.html` und `landing/en/index.html` zu einer automatisch wechselnden, anklickbaren 4-Ansichten-Diashow ausgebaut (**Übersicht**, **Vinted-Inserate** in „Alle Konten“-Ansicht mit `vintage.studio` und `streetwear.de` inkl. Aufrufen, Favoriten und Rabatt-Aktion `%`, **Vinted Sniper** als füllende, live animierte Feed-Ansicht mit 3 unbeschnittenen Feed-Tabs, hochzählenden Sekundenzählern und neu einlaufenden Treffern, **Auswertungen** mit 1-Jahres-KPIs, Haltedauer, 5 unterschiedlichen Top-Verkäufen und Marktplatz-Balken) mit dynamischer Adresszeile, Fortschrittsbalken, automatischer Pause nur bei echtem Hover/Tastaturfokus/Hintergrundtab, `prefers-reduced-motion`-Unterstützung und automatischem Hell/Dunkel- sowie Desktop/Mobil-Wechsel (`landing/product-demo.js`, `landing/landing.css`, `scripts/landing-demo-capture.mjs`).

## 2026-12-26 - Juna - Vinteds Speicherantwort erkennen und Schals vollständig einlesen

- Seit Anfang Dezember erkannte der Worker bei keiner Veröffentlichung Vinteds direkte Antwort auf das Absenden. Er verlangte eine feste Adresse und zusätzlich ein Kennzeichen im Anfragekopf. Eine der beiden Bedingungen passt nicht mehr; welche, geben die bisherigen Protokolle nicht her.
- Der Worker erkennt die Neuanlage jetzt ohne das Kennzeichen, auf `www.vinted.de`, über das Gateway, auf `api.vinted.de` und über einen veröffentlichten Entwurf. Als Beleg zählt weiterhin nur eine erfolgreiche Antwort mit Artikelnummer, die danach gegen Konto, Fotos und Inhalt geprüft wird.
- Eine abgelaufene Anmeldung, eine Sicherheitsprüfung oder eine Drosselung gilt nicht als Ablehnung des Artikels. Sonst könnte Flipbase den Entwurf zum erneuten Senden freigeben, während Vinteds Seite selbst noch einmal sendet.
- Fehlt die Antwort trotzdem, protokolliert der Worker Dienst, Pfadmuster und Status der tatsächlichen Schreibanfragen ohne Kennungen und Inhalte, auch bei bestätigten Inseraten (`marketplace_listing_save_unrecognized`).
- Bei Schals der Kategorie „Tücher & Schals“ fehlten in Flipbase immer die vollständigen Artikelangaben. Sie haben als Zusatzmerkmal eine Zielgruppe. Auftrag 118 war am Auslesen genau dieses Menüs gescheitert, sobald ein Wert gesetzt war. Ist das Menü nicht lesbar, kommt die Zielgruppe jetzt aus Vinteds Artikelabfrage und dem sichtbaren Feld. Widersprechen sich beide, wird nichts übernommen.
- Eine so gelesene einzelne Zielgruppe ersetzt nie die gespeicherte vollständige Auswahl der Kategorie. Scheitert das Einlesen eines Inserats, steht der feste Schritt im Protokoll des Abgleichs (`listingReadFailures`).
- Geprüft mit simulierten Vinted-Antworten. Welche Adresse Vinted wirklich verwendet, zeigt erst die nächste echte Veröffentlichung.

## 2026-12-26 - Juna - Benachrichtigungen, Favoritennachrichten und App-Update zuverlässig machen

- Automatische Favoritennachrichten endeten mit „Fehler“, sobald im Vinted-Postfach ein bereits beantworteter Supportchat lag. Der Supportverlauf wird jetzt erkannt. Ein ungelesener Supportchat hält den Versand weiterhin an, mit verständlichem Grund im Verlauf. Dasselbe gilt für die Browser-Erweiterung (1.14.23).
- Nachrichten blieben auf „Wartet“, weil der automatische Abgleich nach Anmeldefehlern abgeschaltet und nach der neuen Anmeldung nicht wieder eingeschaltet wurde. Er startet jetzt nach einer bestätigten Anmeldung von selbst. Bewusst ausgeschaltete und gesperrte Konten bleiben aus. Automatische Nachrichten, die länger als einen Tag überfällig sind, werden ausgelassen statt verspätet gesendet.
- Die Migration schaltet den Abgleich für verbundene Cloud-Konten wieder ein, bei denen genau dieser Fehler ihn beendet hat.
- Push war nach einer Abmeldung dauerhaft aus. Nach erneuter Anmeldung am selben Gerät wird Push mit der bisherigen Auswahl wiederhergestellt, solange die Browserfreigabe besteht. Bewusstes Ausschalten bleibt bestehen.
- „Die Aktualisierung hat nicht geantwortet“ ist in Chromium nachgestellt: Der Browser aktiviert den neuen Service Worker nicht, solange der bisherige noch eine offene Anfrage hat. Der bisherige Worker öffnet jetzt selbst die vollständig geladene und geprüfte neue Version; die Übernahme folgt danach ohne weiteres Neuladen. Ein Klick wartet bei fertiger Version höchstens vier Sekunden auf ein langsames Netz. Weil dafür der bereits laufende Worker die Neuerung kennen muss, wirkt sie erst beim übernächsten Release.
- Die Seite Benachrichtigungen ist neu aufgebaut: Schalter statt Kästchen, Push links, Töne und Webhooks rechts, am Handy untereinander.
- Einstellungen hatten einen eigenen Scrollbereich im Inhalt. Jetzt scrollt auf allen Einstellungsseiten die Seite; das Menü bleibt stehen.

## 2026-12-26 - Juna - Veröffentlichte Relists nicht mehr als ungeklärt stehen lassen

- Auftrag 226 (Burberry-Schal) war nach fünf Sekunden auf Vinted veröffentlicht, blieb in Flipbase aber „ohne eindeutiges Ergebnis“ und bot nur „Relist fortsetzen“ an. Der nächste Abgleich hatte das neue Inserat mit gleichem Titel, Text und Preis schon importiert.
- Ursache: Der Einzelabruf eines neuen Inserats liefert kurz nach dem Speichern wechselnde Angaben. Der Worker beendete die Prüfung dann als unklar. Bei Artikeln mit Zusatzmerkmal, etwa der Zielgruppe eines Schals, verwarf er auch den passenden Treffer im eigenen Kleiderschrank. Ein nachgestellter Fall ergab mit dem alten Stand denselben Protokolleintrag wie Auftrag 226.
- Der Treffer im Kleiderschrank bestätigt jetzt sofort, wenn Konto, alle frisch hochgeladenen Fotos in richtiger Reihenfolge, Titel, Preis und Status stimmen. Bei schwankenden Angaben liest der Worker das Inserat noch einmal. Ein bleibender Widerspruch, zum Beispiel bei der Zielgruppe, hält den Auftrag weiter offen.
- Bleibt die Sofortprüfung trotzdem unklar, behält der Auftrag die Kennungen der hochgeladenen Fotos. Damit bestätigt ihn der nächste Kontoabgleich selbst.
- „Inserat zuordnen“ gilt jetzt auch für diesen Fall und verlangt Vinteds spätere Detailangaben nicht mehr. Fehlen sie, zählen Marke und Größe der Kleiderschrankkarte. Titel, Text, Preis, Fotozahl und Zeitfenster müssen weiterhin genau passen.
- „Relist fortsetzen“ sucht zuerst nach dem vorhandenen Inserat und bietet dann die Zuordnung an.
- Offen: Der Worker erkennt Vinteds direkte Antwort auf das Absenden nicht. Sie fehlt in allen ungeklärten Protokolleinträgen seit dem 12. Dezember. Die Bestätigung stützt sich deshalb auf die Abfragen danach.

## 2026-12-26 - Juna - Kennzahlen der Übersicht in der Datenbank berechnen

- Die Übersicht lud bisher alle Verkäufe und Einkäufe und rechnete im Browser. Jetzt liefert die Datenbank Kennzahlen, Vergleich, Verlauf und die ersten Verkaufszeilen fertig. Die Funktionen lesen nur, laufen mit den Rechten des Nutzers und verwenden dieselbe Kostenrechnung wie die Verkaufsliste.
- Ein Vergleichstest rechnet zufällig erzeugte Konten mit der bisherigen und der neuen Berechnung und verlangt gleiche Beträge auf den Cent, auch bei Erstattungen, Stornos und offenen Einkaufskosten. Er läuft in der CI mit.
- Fällige Serienausgaben werden getrennt vom Lesen einmal je Tag und Konto gebucht. Ladende Bereiche halten ihre Höhe frei. Eine Aktualisierung derselben Auswahl setzt die Ablesestelle im Verlauf nicht mehr zurück.
- Gemessen mit einer lokalen Datenbank und 1000 Verkäufen: 98 statt 270 ms und 55 statt 8981 KB. Mit einem kleinen Konto erscheint die erste Zahl mobil 121 bis 151 ms früher.

## 2026-12-26 - Juna - Reste des alten Designs entfernt

- Die Farben standen in drei Schichten: eine alte graue Grundpalette, eine zweite in der App-Hülle und eine dritte für Bedienelemente. Außerhalb der Hülle und im Startbildschirm kam deshalb das alte Grau durch. Es gibt jetzt eine Palette für alles in `flipbase-color-palette.css`. Unbenutzte Farbvariablen und wirkungslose Klassen sind entfernt.
- Nach einer Aktualisierung wechselt das Bild nicht mehr. Updatebildschirm und Startbildschirm teilen sich Aufbau, Farben und Text. Die Aufnahmen beider Bildschirme sind in Hell und Dunkel bei 1440 und 390 px pixelgleich.
- Discord-Schritt, „Beta beendet“ und KI-App-Freigabe nutzen den gemeinsamen Rahmen der Anmeldung. Kündigen, Widerrufen, abgelaufenes Abo, Push-Einstieg und Datenschutzanfragen sind angeglichen.
- Alle Seiten haben dieselbe kräftige Überschrift. Deal-Rechner, eBay-Gebührenrechner, Preisrecherche, Packtisch und Bildoptimierer verwenden den gemeinsamen Seitenkopf. Großbuchstaben-Überschriften und die wirkungslose Schreibmaschinenschrift sind entfernt.
- Beim Ändern des Passworts entfällt die Zeile mit AGB und Datenschutzerklärung. Bei Einladungen bleibt die Zustimmung.
- Shop, Belege und Etiketten behalten ihre eigenen festen Farben.

## 2026-12-26 - Juna - Kleinanzeigen in der kostenlosen Beta freigeschaltet

- Kleinanzeigen war ohne bezahltes Paket komplett gesperrt: verbinden, abgleichen, übernehmen und veröffentlichen. 19 Datenbankfunktionen verlangten dieselbe Berechtigung wie Vinted-Cloud-Konten. In der Übersicht stand deshalb „Konten nicht abrufbar“.
- Kleinanzeigen läuft über die Browser-Erweiterung und kostet keine Serverleistung. Es gilt jetzt dieselbe Regel wie für das lokale Vinted: ein gültiger Zugang als Inhaber oder Admin genügt. Team-Rechte, gesperrte Zugänge und kostenpflichtige Cloud-Konten bleiben unverändert.
- Alle elf Kleinanzeigen-Datenbanktests liefen bisher mit einem Plattform-Admin und konnten die Sperre nicht bemerken. Sie verwenden jetzt ein Beta-Konto ohne Paket.

## 2026-12-26 - Juna - Artikel und Einkäufe seitenweise laden

- Artikelübersicht und Einkaufsliste luden bisher alle Einträge mit allen Einzelheiten und zeigten höchstens die neuesten 1000 Zeilen je Tabelle. Die Datenbank sucht, filtert, sortiert und summiert jetzt alle Einträge und liefert je Seite 50. Beide Listen haben dieselbe Seitennavigation wie die Verkaufsliste.
- Auswertung, Buchhaltung, Übersicht und andere Ansichten, die mit allen Artikeln, Beständen oder Einkäufen rechnen, laden sie vollständig in Blöcken zu 500. Ein Prüfwert der Datenbank wird davor und danach verglichen. Hat sich dazwischen etwas geändert, wird neu gelesen. Ansichten ohne solche Berechnung laden diese Listen nicht mehr.
- In der gebauten App mit lokaler Datenbank gemessen, jeweils mittlerer von drei Läufen bis zur sichtbaren Anzeige:

| Ansicht       | Einkäufe | Vorher                                 | Nachher                    |
| ------------- | -------: | -------------------------------------- | -------------------------- |
| Artikel       |      500 | 2588 ms, 5650 KB, 5 Artikel fehlten    | 393 ms, 19 KB, vollständig |
| Artikel       |     1001 | 3055 ms, 7518 KB, 639 Artikel fehlten  | 407 ms, 18 KB, vollständig |
| Artikel       |     3000 | 3340 ms, 8511 KB, 3346 Artikel fehlten | 415 ms, 18 KB, vollständig |
| Einkaufsliste |      500 | 407 ms, 4851 KB                        | 300 ms, 34 KB              |
| Einkaufsliste |     1001 | 582 ms, 6640 KB, 1 Einkauf fehlte      | 308 ms, 34 KB, vollständig |
| Einkaufsliste |     3000 | 635 ms, 7622 KB, 1731 Einkäufe fehlten | 306 ms, 34 KB, vollständig |
| Auswertung    |      500 | 606 ms, 9988 KB                        | 607 ms, 11983 KB           |
| Auswertung    |     1001 | 654 ms, 10932 KB, unvollständig        | 688 ms, 16457 KB           |
| Auswertung    |     3000 | 1410 ms, 23329 KB, unvollständig       | 1565 ms, 45277 KB          |

- Die Datenbankwerte stimmen in 363.961 Vergleichen mit der bisherigen Berechnung überein, bis auf die Rundung des Bestandswerts eines Artikels um einen Cent.
- Große Konten laden in den Ansichten mit Gesamtrechnung mehr Daten als vorher, weil nichts mehr fehlt.

## 2026-12-26 - Juna - „Passwort festlegen“ an die Anmeldeseite angeglichen

- Einladung, Team-Beitritt, neues Passwort und ungültiger Link verwenden denselben Aufbau wie die Anmeldung. Der gemeinsame Rahmen mit Logo, Umschaltern, Karte und Fuß liegt jetzt in `auth-page-layout`.
- Meldungen stehen unter dem Knopf. Weder sie noch der Hinweis auf ungleiche Passwörter verschieben die Felder.
- Die Zustimmung zu den AGB bleibt bei Einladungen, weil sie dort für den Zugang nötig ist. Abläufe und Prüfungen sind unverändert.

## 2026-12-26 - Juna - Landingpage modern neu gestalten, zweisprachig ausliefern und für Suche & KI optimieren

- Die gesamte Startseite, Themenseiten und Rechtsseiten nutzen jetzt 1:1 die Farben und Formensprache des aktuellen Flipbase-Designs (`src/styles/flipbase-shell.css`): Schiefer-Dunkelmodus (`#14161b` / `#1e2129` / `#171a22` / `#343842`, Text `#f6f7fb` / `#b4bdce`), heller Modus (`#f6f7fa` / `#ffffff` / `#e6e8ed`, Text `#191c25` / `#586170`), vollflächiger Sticky-Header wie in der App, die vier ruhigen Bereichsfarben (`#89acff` Blau, `#61d6c3` Mint, `#be9aff` Violett, `#f08db6` Rose) sowie segmentierte Umschalter wie `.fb-page-tabs`. Gelb (`#fcc601`) bleibt gezielt den Hauptaktionen vorbehalten. Standard ist **Dunkel**; Darstellung (**Dunkel / Hell / System**) und Sprache (**DE / EN**) lassen sich über kompakte Header-Popovers umschalten.
- Der Hero zeigt eine einzelne fokussierte Dashboard-Aufnahme (`overview`) mit echten offenen Aufgaben in „Heute im Fokus“ (9 offen), „Marktplätze“, Kennzahlen und 12-Monats-Verlauf ohne „Letzte Verkäufe“. Darunter folgen das asymmetrische Produkt-Bento sowie die Bereiche **Vinted Sniper & Live-Monitor** (Live-Artikelraster mit Einblend-Animation und klarem Hinweis ohne Auto-Kauf), **KI-Fotostudio** (direkt im Bild ziehbarer Vorher-Nachher-Vergleich), **Automatisierung & Relisting** (interaktiver Flipbase-Vinted-Chat und Relisting-Karten), **Einkauf, Verkauf & Marktplätze**, **ChatGPT & Claude (MCP)** und der Vergleich „Ohne Flipbase vs. Mit Flipbase“.
- Die vier Cloud-Tarifkarten übernehmen `offer-header` und `app-premium-effect` 1:1 aus der App. Der Footer ist als kompakter 4-Spalten-Editorial-Footer mit dezentem `Flipbase`-Schriftzug im Hintergrund und `Cookie-Einstellungen`-Auslöser vereinheitlicht (ohne Sprachumschalter im Footer).
- Die vier Rechtsseiten (`Impressum`, `Datenschutz`, `AGB`, `Widerrufsbelehrung`) nutzen denselben kompakten Footer, das zweispaltige Editorial-Layout mit dauerhaft sichtbarem linkem Inhaltsverzeichnis (`position: sticky`), nicht klickbare Kontaktdaten auf Impressum und Datenschutz sowie `noindex, nofollow` (Meta-Tag und `X-Robots-Tag` im Caddyfile). Der Wortlaut innerhalb von `<main>` von Impressum, AGB und Widerrufsbelehrung bleibt unverändert für `generate-contract-documents.mjs --check`.
- Auf `/kuendigen` und `/widerrufen` (`PublicContractRequestComponent`) sind Hintergrund und ein Hell-/Dunkel-Umschalter im Kopfbereich ergänzt.
- Für Suche und KI-Systeme wurden getrennte kanonische URLs (`/` und `/en/`) mit `hreflang`, vollständige OpenGraph-/Twitter-Metadaten, `FAQPage`-/`SoftwareApplication`-/`BreadcrumbList`-JSON-LD, die drei ausführlichen SEO-Themenseiten (`/vinted-feed/`, `/ki-fotostudio/`, `/reselling-software/`), `landing/llms.txt`, eine erweiterte `landing/sitemap.xml` (mit `xhtml:link` `hreflang` und `lastmod`) sowie `Cache-Control "no-cache"` für `/llms.txt`, `/sitemap.xml` und `/robots.txt` im `deploy/Caddyfile` ergänzt.
- Das einwilligungsgebundene GA4-Tracking (`landing/analytics-consent.js`) wurde auf die aktuellen Abschnitts-IDs umgestellt, um `beta_cta_click`, `app_link_click` und `topic_page_click` erweitert und auf allen drei SEO-Themenseiten samt Cookie-Banner eingebunden; die Datenschutzerklärung wurde auf `flipbase.de` präzisiert. `scripts/landing-page.test.mjs`, `scripts/verify-landing-deployment.mjs`, `scripts/deployment-metadata.test.mjs` und `src/app/core/services/landing-template.spec.ts` decken den Stand ab.

## 2026-12-25 - Juna - Anmeldeseite an das neue Design angeglichen

- Anmeldung und „Passwort zurücksetzen“ verwenden denselben Aufbau wie die Seite nach dem Beta-Ende: Logo, Design- und Sprachumschalter im Kopf, eine ruhige Karte, „Zurück zur Startseite“ im Fuß.
- Kündigen, Widerrufen, AGB, Widerrufsbelehrung, Datenschutz, Impressum und Cookie-Einstellungen sind von der Anmeldeseite entfernt. Sie waren am 10. Dezember teilweise schon entfallen und kamen am 12. Dezember zurück. Die Entscheidung steht jetzt in der Gestaltungsrichtlinie. Im Fuß der Startseite bleiben die Links ohne Anmeldung erreichbar.
- Fehlermeldungen stehen unter dem Knopf und verschieben die Felder nicht mehr.
- Der neue Relist-Ablauf ist mit einem echten Inserat bestätigt: gelöscht und neu veröffentlicht im ersten Versuch. Die Bestätigung kam nach 60 Sekunden, nach 85 Sekunden war das Inserat aktiv.

## 2026-12-25 - Juna - Altes Design entfernt

- Das neue Design ist das einzige. Der Umschalter in der Kopfzeile, die gespeicherte Auswahl und die alte Darstellung von Menü, Übersicht, Marktplatzübersicht, Kontoseiten, Finanzen, Auswertung und Community sind entfernt. Damit entfallen auch das alte Umsatzdiagramm und die Widescreen-Spalten der beiden Übersichten, die es nur im alten Design gab.
- 180 Bildvergleiche des neuen Designs vor und nach dem Umbau (45 Seiten, hell und dunkel, 1440 und 390 px) zeigen außer dem fehlenden Umschalter nur Abweichungen einzelner Bildpunkte.
- Viele Browsertests liefen bisher im alten Design und prüfen jetzt das neue. Dabei fiel auf, dass gewählte Farben und Materialien im Vinted-Formular im hellen Design kaum erkennbar waren (Kontrast 1,06). Ihr Hintergrund ist jetzt kräftiger.
- Die Bilder der Übersicht auf der Startseite zeigen noch das alte Design. Das Aufnahmeskript ist angepasst, neue Aufnahmen stehen aus.

## 2026-12-25 - Juna - Verkaufsliste seitenweise laden

- Die Verkaufsliste lud bisher alle Verkäufe mit allen Einzelheiten. Ab 1001 Verkäufen fehlten ältere Einträge ohne Hinweis, auch in Auswertung, Steuer, Bankabgleich und CSV-Export. Die Datenbank sucht, filtert, sortiert und summiert jetzt alle Verkäufe und liefert je Seite 50. Einzelheiten lädt die App erst beim Öffnen eines Verkaufs.
- Ansichten, die mit allen Verkäufen rechnen, laden sie in Blöcken zu 500 und vergleichen sie danach mit Anzahl, Stornos, Erstattungssumme und jüngstem Verkauf in der Datenbank. Nach einer Änderung zwischen zwei Blöcken wird neu gelesen, höchstens dreimal. Bei einem Fehler erscheinen keine Teilsummen, und der CSV-Export und der Bankimport brechen ab.
- In der gebauten App mit lokaler Datenbank gemessen, jeweils mittlerer von drei Läufen bis zur sichtbaren Anzeige:

| Ansicht       | Verkäufe | Vorher                                 | Nachher                    |
| ------------- | -------: | -------------------------------------- | -------------------------- |
| Verkaufsliste |     1000 | 2078 ms, 5958 KB                       | 440 ms, 36 KB              |
| Verkaufsliste |     1001 | 2091 ms, 5940 KB, 1 Verkauf fehlte     | 426 ms, 35 KB, vollständig |
| Verkaufsliste |     3000 | 2309 ms, 5932 KB, 2000 fehlten         | 432 ms, 35 KB, vollständig |
| Auswertung    |     1000 | 527 ms, 5958 KB                        | 579 ms, 5958 KB            |
| Auswertung    |     1001 | 533 ms, 5940 KB, 1 Verkauf fehlte      | 632 ms, 5948 KB            |
| Auswertung    |     3000 | 693 ms, 5932 KB, 2000 Verkäufe fehlten | 1373 ms, 17728 KB          |

- Die Datenbankwerte stimmen in 71.945 Vergleichen mit der bisherigen Berechnung überein. Gesamtumsatz der Auswertung und CSV-Zeilenzahl sind bei 1000, 1001 und 3000 Verkäufen vollständig. Geprüft sind außerdem die Suche nach dem ältesten Verkauf, eine Buchung und eine Löschung zwischen zwei Blöcken, ein Fehler im zweiten Block und ein Kontowechsel während des Ladens.
- Große Konten laden in Auswertung, Buchhaltung und Übersicht mehr Daten als vorher, weil nichts mehr fehlt. Artikel und Einkäufe laden noch wie bisher.

## 2026-12-25 - Juna - Inserieren, Neu einstellen und Vinted-Schnittstellen überarbeitet

- Der Kleiderschrank bietet wieder zwei Aktionen. „Neu einstellen“ löscht das bisherige Inserat und veröffentlicht es im selben Konto neu. „Entwurf aus Inserat erstellen“ legt eine unabhängige Kopie an und lässt das Inserat online. Die Checkbox „Bisheriges Inserat löschen“ entfällt.
- Neu einstellen läuft in einem Durchgang. Die Vorbereitung wird höchstens einmal wiederholt, als unklar gilt ein Auftrag nur noch nach begonnener Veröffentlichung, und eine eindeutige Ablehnung durch Vinted beendet ihn als Fehler. Ein Foto zählt erst, wenn seine Kachel stabil angezeigt wird. Der Favoritenrabatt des bisherigen Inserats wird übernommen.
- Der alte Neueinstellweg, das Inserieren über die Erweiterung, die Simulationsseite für Vinted-Sitzungen und weitere nicht mehr erreichbare Funktionen sind in App, Worker, Erweiterung, Edge Functions und Datenbank entfernt.
- Vinted beantwortet die alte Gesprächsadresse seit dem 18. Dezember mit 404. Chats, Antworten und Kontoabgleich verwenden nur noch die Nachrichtenschnittstelle auf `api.vinted.de` und suchen ein Gespräch nur, wenn seine gespeicherte Kennung fehlt.
- Adminseite, Prüffunktion und Abgleich der Web-Skripte lesen eine gemeinsame Liste der Vinted-Schnittstellen. Ein Test vergleicht sie mit den im Code verwendeten Adressen. Vor der ersten Prüfung steht dort „Ungeprüft“; schreibende Aufrufe auf der Webseite löst die Prüfung nicht aus.
- Die Gesamtprüfung fand zwei Fehler aus dem Umbau, beide sind behoben: Die Entwurfsübersicht lud wegen eines nicht bereitgestellten Dienstes nicht, und der Zähler ungelesener Gespräche in der Seitenleiste blieb leer. Neue Tests decken beides sowie „Relist fortsetzen“ aus der Aktionsübersicht ab.
- Offen: Der neue Ablauf wurde noch nicht mit einem echten Inserat bei Vinted geprüft.

## 2026-12-25 - Juna - Zugriffsregeln der großen Listen einmal je Abfrage prüfen

- Die Leseregeln riefen Rechtefunktionen für jede einzelne Zeile auf. Bei 1000 Verkäufen brach die Verkaufsabfrage deshalb nach 8 Sekunden ab. `readable_workspace_ids` und `team_readable_workspace_ids` bestimmen die lesbaren Konten jetzt einmal je Abfrage mit denselben Rechtefunktionen wie bisher. Umgestellt sind 31 Tabellen, die mit dem Geschäft wachsen. Schreibregeln und Rechte bleiben unverändert.
- Mit lokaler Datenbank gemessen, je Liste 1000 geladene Zeilen: Verkäufe 0,22 bis 0,27 s statt Abbruch nach 8 s, Artikel 0,05 bis 0,08 s statt 5,5 s, Einkäufe 0,03 bis 0,05 s statt 2,8 s. Bei 160 Verkäufen lädt die Verkaufsliste in 0,07 bis 0,08 s statt 2,7 s.
- Unverändert bleibt die Grenze von 1000 Zeilen je Abfrage. Listen ohne Seitenaufteilung zeigen darüber nur die neuesten 1000 Einträge.
- Die Sichtbarkeit vor und nach der Umstellung stimmt in 2394 Vergleichen überein: 38 Personen mit allen Rollen und Freigaben, 12 Kontozustände, 63 Tabellen. Ein neuer Datenbanktest hält Rechtegleichheit und Abfrageform fest.

## 2026-12-24 - Juna - Benachrichtigungen direkt öffnen und Aufweck-Fehler am Handy beheben

Eine angetippte Benachrichtigung führt ohne Zwischenfenster zum Ziel. Bisher erschienen während der Prüfung zwei Hinweise gleichzeitig. Ein Hinweis erscheint nur noch, wenn eine offene Erfassung oder ein Fehler das Öffnen verhindert. Favoritenmeldungen öffnen genau den gemeldeten Favoriten statt des neuesten im Konto; dafür gibt es die lesende Datenbankfunktion `marketplace_read_favorite_push_target`.

Vier Einträge im Systemzustand vom 24.12. stammen von abgebrochenen Verbindungen der Handy-App (`http=0`), nicht vom Server. Leseabfragen werden nach einem Verbindungsabbruch jetzt bis zu zweimal wiederholt, schreibende Anfragen nie. Ein fehlgeschlagenes Laden von geplanten Inseraten, Entwürfen und Vorlagen meldet nicht mehr, dass Änderungen nicht gespeichert wurden.

## 2026-12-24 - Juna - App-Start verkürzt

- Die Zugangsprüfung läuft je Seitenwechsel einmal statt zweimal. Das Konto wird gleichzeitig gelesen, die Rolle kommt aus der Zugangsprüfung, und der Seitencode lädt schon während der Prüfung. Konto und Seite öffnen weiterhin erst nach bestätigtem Zugang.
- Der Erstbesuch wartet nicht mehr drei Sekunden auf die Installation des Service Workers. Installierte Stände prüfen beim Start weiterhin auf Updates.
- Mit nachgebildeter API gemessen: Der erste richtige Umsatz erscheint am Desktop nach 285 bis 462 ms statt 429 bis 3157 ms, mobil nach 1187 bis 4116 ms statt 1770 bis 4715 ms. Messablauf und Grenzen stehen in `docs/testing/app-start-measurement.md`.

## 2026-12-24 - Juna - SSR-Plan mit Code und Angular-Dokumentation abgeglichen

- Reine Analyse ohne Änderung an Anwendung oder Betrieb. Der überarbeitete Plan steht in `docs/implementation/app-start-and-public-pages-plan.md`.
- Empfehlung: zuerst die Startkette der App kürzen, die Übersicht in der Datenbank berechnen und den letzten Stand lokal zeigen. Sichtbarkeit in Suche und KI-Antworten über flipbase.de ausbauen. SSR der Übersicht erst nach einer Vergleichsmessung entscheiden.
- Die Zeilengrenze von 1000 je Abfrage gilt auch in Produktion. Lesend geprüft: Kein Konto erreicht sie bisher.

## 2026-12-24 - Juna - Rechnungen und E-Mail-Bestätigungen nicht mehr im Browser ablegen

- Flipbase legte Rechnungen und vorbereitete E-Mail-Bestätigungen ohne Zuordnung zu Nutzer und Konto im Browser ab. Nach dem Abmelden blieben sie dort lesbar. Beide werden aus der Datenbank geladen, die lokale Kopie entfällt deshalb ganz.
- Beim nächsten Start löscht die App die beiden alten Einträge, auch unter dem früheren Präfix `reflip_`. Seit dem 26. August 2026 überschrieb bereits jede Anmeldung diese Kopie. Nur in einem seitdem nicht mehr angemeldeten Browser können noch Einträge aus der Zeit davor liegen, die nie in der Datenbank ankamen.
- Tests prüfen Abmeldung, Nutzerwechsel mit und ohne vorherige Abmeldung, das Laden aus der Datenbank und die Bereinigung. Mit dem bisherigen Code schlagen die Prüfungen des Browser-Speichers fehl.

## 2026-12-23 - Juna - Vinted-Veröffentlichungen ohne Zwischenmeldung nachverfolgen

- Die Aktionsübersicht empfängt Änderungen bis zum Ende der Verarbeitung bei Vinted. Die Zwischenmeldung entfällt. Direkt bestätigte Veröffentlichungen melden den Erfolg weiterhin einmal.
- Nach einem direkten Abruf mit dem Ergebnis „in Verarbeitung“ weckt der Worker die Warteschlange zum bereits vorgesehenen nächsten Prüftermin. Die Datenbank bestimmt weiterhin Anzahl, Abstände und Freigabe der Abfragen. Ohne abrufbaren Termin bleibt der reguläre Takt erhalten.
- Tests prüfen den Zeitpunkt, fehlende Termine und die Anzeige bei gleichzeitigen Veröffentlichungen.

## 2026-12-23 - Juna - KI-Apps und globale Berechtigungen

- Unter KI-Apps führen vier Anleitungen zur Verbindung. Der Dialog für Rechte und die OAuth-Zustimmung verwenden dieselben Regeln für alle aktuellen und künftigen Konten. Frühere Kontenauswahlen werden beim Umstellen nicht auf neue Konten ausgedehnt. Einzelbestätigungen entfallen.
- Netcup veröffentlicht mcp.flipbase.de als Alias der API. Der eigene Proxy-Pfad bleibt von der Verwaltungsoberfläche getrennt. Bestehende Verbindungen über die bisherige Adresse bleiben erreichbar.
- Migration und Rechte mit einer frisch eingerichteten, isolierten Datenbank geprüft. Zusätzlich die Bedienung auf Desktop und Mobilgeräten mit den vorhandenen Browser-Fixtures getestet.

## 2026-12-23 - Juna - KI-Freigaben unabhängig von der App-Anmeldung erneuern

- Die ChatGPT-Sitzung wurde über 29 Tage wiederholt erneuert und erreichte anschließend die 30-Tage-Grenze der App. Die Anmeldedaten selbst wurden bei der Diagnose nicht gelesen.
- Der KI-Gateway verwendet für den Tokenaustausch denselben GoTrue-Stand im lokalen Netzwerk der Functions. Die Freigabe, der Client, die Signatur und die Rechte bleiben geprüft. Die 30-Tage-Grenze und die sieben Tage Inaktivität bleiben für die App erhalten.
- Mit isolierter Datenbank und künstlichem Konto beide Grenzen einzeln nachgestellt. Die App und der bisherige OAuth-Pfad wiesen die Erneuerung jeweils ab. Der neue Pfad erneuerte dieselbe KI-Sitzung und verweigerte einen wiederverwendeten Code, eine App-Sitzung und die widerrufene Freigabe. Der Zugang blieb nach einem Wechsel des Functionpakets erreichbar. Vor dem Release ist das aktualisierte Deploy-Skript auf dem Server erforderlich.

## 2026-12-23 - Juna - Anzeige der KI-Verbindung mit dem ChatGPT-Zugriff verglichen

- ChatGPT verlangt beim Abruf von `get_context` eine erneute Anmeldung. Die öffentliche OAuth-Konfiguration von Flipbase bietet die Erneuerung an. Der genaue Grund der Anmeldeaufforderung ist aus der Antwort nicht ersichtlich.
- Beide öffentlichen Adressen des Anmeldediensts nennen `offline_access` und `refresh_token`. Die MCP-Ressource nennt nur `email`. Bei der früheren Produktionsprüfung am 15. November wurde dieselbe Sitzung mehrfach erneuert. Welche Berechtigungen ChatGPT diesmal angefordert hat und ob ein Erneuerungsversuch den Server erreichte, bleibt offen.
- Die Einstellungen lesen Freigabe, Sitzung und letzten Zugriff. Auch ein erfolgreicher Werkzeugabruf aktualisiert den Zeitpunkt. Die Anzeige prüft die Anmeldedaten der KI-App nicht live. Eine erneute Anmeldung beginnt in der KI-App.
- 17 Tests für MCP und Tokenverarbeitung bestanden. Keine Freigabe geändert oder getrennt.

## 2026-12-23 - Juna - Vinted-Inserate nach dem Speichern erneut prüfen

- Bei widersprüchlichen Angaben im ersten Direktabruf liest Flipbase denselben Artikel nach 300 Millisekunden noch einmal. Das Formular wird nur einmal abgesendet. Ein eindeutiger erster Treffer bleibt schnell, ein fremdes Konto oder eine andere Artikelnummer sperrt die Bestätigung sofort.
- Für Schals erkennt der Abgleich die passende ältere Damen- oder Herrenkategorie an der eindeutigen Zielgruppe. Bei unvollständigen oder wechselnden Ergebnissen bleibt der Auftrag offen.
- Bei bestätigten Abweichungen nennen Kleiderschrank, Entwürfe, Aktionen und Fehlerprotokoll das betroffene Feld. Die Diagnose unterscheidet auch Anzahl, Reihenfolge und Zuordnung der Fotos, ohne private Inhalte zu protokollieren.
- Browserfälle prüfen verzögerte Antworten mit und ohne Erstellungsbeleg, echte Abweichungen, unlesbare Daten und die Darstellung der Meldungen.
- Beim erneuten Öffnen eines Zuschnitts verwirft der Editor verspätete Ergebnisse für einen anderen Bildrahmen. Ein unverändert übernommener Ausschnitt löst dadurch keinen neuen Speicherbedarf aus.

## 2026-12-23 - Juna - Kategorien im neuen Seitenmenü dauerhaft anzeigen

- Die neue Seitenleiste zeigt die freigegebenen Ziele in festen Gruppen mit Symbol, Trennlinie und eingerückten Links. Beim Öffnen und Seitenwechsel bleibt das aktive Ziel im sichtbaren Bereich. Die ganze Leiste bleibt einklappbar.
- Die Marktplatzzeichen links sind einfarbig. Gruppensymbole, Führungslinien und die aktive Markierung übernehmen die bisherigen Bereichsfarben im hellen und dunklen Design. Der Vinted-Monitor steht direkt unter dem Postfach. Das klassische Menü bleibt unverändert.
- Komponenten- und Browserfälle prüfen die Gruppierung, aktive Ziele, Tastaturbedienung und den Wechsel auf schmalen Bildschirmen.

## 2026-12-23 - Juna - Gespeicherte Vinted-Zuschnitte ersetzen das Inseratsfoto

- Ein gespeicherter Ausschnitt ist das neue lokale Original für Kleiderschrank, Editor, Vorlagen und Relists. Bei einem veröffentlichten Inserat wechselt die Datei nach Bestätigung durch Vinted.
- Alte Bilddateien werden nur entfernt, wenn sie ausdrücklich ersetzt wurden und kein anderer Entwurf, kein weiteres Inserat und kein laufender Auftrag sie benötigt. Ein abgebrochener Upload lässt das bisherige Foto bestehen.
- Bei älteren Zuschnitten mit getrennten Koordinaten zeigt Flipbase erst den fertig berechneten Ausschnitt. Die bisherige nachträgliche Vergrößerung und Maskierung per CSS entfällt. Es gibt keine automatische Änderung an Bestandsinseraten.

## 2026-12-23 - Juna - Vinted-Zuschnitte in Flipbase beibehalten und Fotoänderungen direkt prüfen

- Kleiderschrank, Editor und laufende Aktionen zeigen den Ausschnitt des Inserats. Beim erneuten Zuschneiden öffnet sich der gespeicherte Rahmen am vollständigen Flipbase-Foto. Bereits zugeschnittene Ausgaben werden nur einmal zugeschnitten.
- Der Worker ordnet auch lokale Vorschauen anhand der Vinted-Antwort zu. Vor dem Speichern sichert er die vorgesehenen Bildpositionen. Die Bestätigung verwendet die Speicherantwort oder den direkten Artikelabruf und liest das Formular nur bei Bedarf erneut.
- Für mehrere Ersetzungen prüft der Worker auch nach einer Unterbrechung jede Position. Nach einem sicheren Abbruch vor dem Speichern bleiben die Ausschnitte im selben Tab für eine bewusste Wiederholung erhalten.
- Browser- und Datenbankfälle prüfen die Wiederöffnung, mehrere Ersetzungen, fehlende Uploadbelege, vertauschte Fotos und die rein lesende Nachprüfung. Bestehende Inserate wurden bei der Diagnose nicht geändert.

## 2026-12-23 - Juna - Gespeicherte Flipbase-Fotos im Vinted-Editor verwenden

- Der Editor öffnet die privaten Flipbase-Fotos in ihrer gespeicherten Reihenfolge, auch direkt nach der Veröffentlichung ohne vollständige Vinted-Fotoliste. Zuschnitt und Fotostudio lesen das lokale Bild.
- Erst beim Speichern überträgt der Worker geänderte Bilddateien. Nach bestätigter Übernahme speichert Flipbase die neue Auswahl und Reihenfolge getrennt von den Originalen. Bei unklarer Zuordnung bleibt die bisherige Galerie erhalten.
- Camoucat konnte beim JPEG-Export statt des Fotos eine Farbfläche erzeugen. Neue und bestehende Profile erlauben wieder den Bildexport der Hauptseite. Vor der ersten Datei prüft der Worker den Export mit einem lokalen Schwarz-Weiß-Muster. Der Sitzungstest prüft zusätzlich die vier tatsächlich an die Testseite übertragenen JPEGs.
- Browser-, Worker- und Datenbanktests decken die Bearbeitung vor dem ersten Abgleich, die Wiederöffnung sowie vertauschte, fehlende und fremde Bilder ab.

## 2026-12-23 - Juna - Menü und Tageswerte im Vinted-Monitor korrigieren

- In beiden Seitenleisten verwendet der Vinted-Monitor die normalen Hintergrundfarben für inaktive, aktive und mit der Maus berührte Einträge.
- Die Tageswerte verwenden wie der Kleiderschrank einen abgerundeten Scrollbereich innerhalb der gemeinsamen Datentabelle. Der Browsertest prüft beide oberen Ecken und die Menüauswahl beim Seitenwechsel.

## 2026-12-22 - Juna - Vinted-Cloud auf Camoucat vereinheitlichen

- Die bisherige Browserwahl anhand alter Profilordner entfällt. Alle Vinted-Kontositzungen starten Camoucat. Bestehende Camoucat-Profile und Kontozuordnungen bleiben erhalten. Frühere Chrome-Profile benötigen beim ersten regulären Start eine neue Anmeldung. Ihre alten Daten bleiben unangetastet.
- Beim Veröffentlichen und Bearbeiten von Inseraten beobachtet Flipbase die Formularanfrage direkt über Playwright. Die vorherige Chrome-Schnittstelle konnte in Firefox bereits vor dem Klick abbrechen. Auch der lesende Direktabruf nutzt ausschließlich die Camoucat-Sitzung.
- Der Cloud-Container enthält nur Camoucat. Die Browserprüfungen verwenden Firefox. Im Sitzungsimage prüfen künstliche Daten den Fotoupload, die Einzelabfrage, die Anmeldung, getrennte Profile und den Neustart nach einem gestörten Stopp.

## 2026-12-22 - Juna - Vinted-Monitor vereinfachen und Statistik neu ordnen

- Der Menüpunkt unter „Automatisierungen“ hat in beiden Seitenleisten ein farbig hinterlegtes Symbol. Der Monitor zeigt vier kompakte Kennzahlen und den Sperrtrend mit einer vierfarbigen Skala. Die Bewertung bezieht sich auf 21 Tage einschließlich des gewählten Tages. Linien, Balken und die offene Tageswertetabelle teilen dieselbe Auswahl. Die Tabelle markiert die Höchstwerte für Sperren und Löschungen jeweils mit roter Zahl, rotem Balken und einem Pfeil neben „Spitze“. Rückmeldungen, CSV und Hilfelinks entfallen.
- Die Statistik trennt die Reichweite des gewählten Kontos von der Verkaufsanalyse aller Vinted-Konten im eigenen Arbeitsbereich. Zeitbalken lassen sich nach Wochentag und Ereignis filtern.
- Tests prüfen den Kontowechsel mit und ohne Messwerte, die Zuordnung der Zeitfenster und den getrennten Abruf der Verkaufsdaten.

## 2026-12-22 - Juna - Vinted-Fotos der Reihe nach übernehmen und Veröffentlichung direkt prüfen

- Vor jedem Foto prüft der Cloud-Worker, ob das Formular die nächste Datei annehmen kann. Er wartet nur bei einer Sperre und übergibt jedes Foto einmal. Fehlende Kacheln, eine ausstehende Bestätigung und Hinweise im Fotobereich erhalten eigene Meldungen.
- Vor dem Veröffentlichen und vor einer Relist-Löschung prüft der Worker, ob die Schaltfläche tatsächlich bedienbar ist. Bei einem verdeckenden Dialog nutzt er die vorhandene Schließen-Funktion und prüft die Schaltfläche erneut. Das Protokoll trennt Klick, beobachtete Anfrage, Antwort und Nachprüfung. Ein unklarer Versuch löst keinen zweiten Schreibaufruf aus.
- Mit Artikelnummer prüft Flipbase den einzelnen Artikel frisch per HTTP. Bei fehlender Nummer oder unvollständiger Bestätigung hilft die eigene Kleiderstange mit den neuen Fotos in genau derselben Reihenfolge. Widersprüche verhindern eine Bestätigung. Ein Teilabruf kann keine fehlende Veröffentlichung belegen.
- Lokale Chromium-Tests mit künstlichen Bildern prüfen die Reihenfolge bis 20 Fotos, vorübergehende Sperren, verlorene Antworten und widersprüchliche Artikeldaten. Die genaue Ursache früherer Versuche lässt sich aus den damaligen Protokollen nicht ableiten. Es gab keinen echten Upload und keine Veröffentlichung.

## 2026-12-22 - Juna - Vinted-Monitor für EU-Moderation und eigene Verkäufe

- Der Vinted-Monitor ist in beiden Seitenleisten direkt unter „Automatisierungen“ und vor dem Feed erreichbar. Die Gruppe darf dabei geschlossen bleiben.
- Der Monitor verbindet tägliche EU-Meldungen für Vinted UAB mit einem Störungs-Check für Deutschland. Er trennt Produktlöschungen von anderen Entfernungen und zeigt den Anteil vollautomatischer Entscheidungen für alle Meldungen sowie für Kontobeendigungen.
- Inhaber und Admins sehen Verkaufszahlen, Abverkauf und Aktivitätszeiten ihrer eigenen Vinted-Konten. Die App wertet keine externen Bewertungen oder privaten Nachrichten aus.
- 30 EU-Archive wurden importiert und die letzten 21 Tage mit der vorhandenen Auswertung abgeglichen. Der lokale Datenbanktest prüft Zugriffsgrenzen, ersetzbare Rückmeldungen, Stornos und Abverkauf. Der Browsertest deckt beide Reiter auf Desktop und Mobilgeräten ab.
- Die tägliche Aktualisierung benötigt nach der Migration die einmalige [Einrichtung des Importdienstes](development/vinted-monitor.md).

## 2026-12-22 - Juna - Vinted-Fotobestätigung ohne Kopie der Upload-Anfrage auswerten

- Chromium kann eine Datei vollständig senden und dem beobachtenden Worker dennoch keinen Anfragekörper bereitstellen. Die bisherigen Browsertests fingen den Upload ab und machten damit den Anfragekörper sichtbar. Mit einem lokalen HTTP-Server ohne Interception ließ sich die Ablehnung einer gültigen Antwort mit Status 200 reproduzieren.
- Ein fehlender Anfragekörper blockiert die Bestätigung nicht mehr. Der Worker prüft weiterhin den Uploadweg, die Antwort, die Zuordnung zum Formular und die Reihenfolge. Widersprüchliche sichtbare Formulardaten bleiben ein Abbruchgrund. Das Protokoll nennt bei fehlender Zuordnung nur eine feste Fehlerkategorie.
- Die Tests nutzen künstliche Bilder und einen lokalen Empfänger. Die Antwort des gemeldeten Versuchs wurde nicht gespeichert. Kein echter Upload oder Eingriff in ein Inserat.

## 2026-12-22 - Juna - Neue Fotos im Vinted-Inseratseditor vor dem Speichern verkleinern

- Dateiauswahl und Drag-and-drop bereiten neue Bilder einzeln und in Auswahlreihenfolge im Browser vor. Die längste Seite ist auf 2.560 Pixel begrenzt. Vorschau, Größenprüfung und Upload verwenden dieselbe vorbereitete Datei.
- Die Mediathek bleibt bei 1.600 Pixeln. Bereits gespeicherte Quellen werden bei Zuschnitt, Umbenennung und Relist nicht erneut komprimiert. Die ursprüngliche Kameradatei bleibt auf dem Gerät.
- Die Verarbeitung wurde offline mit einem Kamerafoto überprüft. Es wurden keine vorhandenen Bilder geändert oder an Vinted gesendet.

## 2026-12-22 - Juna - Direkten Bild-Upload im Vinted-Verkaufsformular erkennen

- Ein Abbruch beim ersten Foto ließ sich lokal nachstellen. Vinteds Formular kann den Bilderdienst direkt verwenden und nach dessen Antwort eine lokale Vorschau behalten. Die bisherige Beobachtung erfasste nur den älteren Fotodienst.
- Der Worker prüft je Foto die Übernahme durch Vinted und kontrolliert Anzahl und Reihenfolge vor und nach dem Absenden. Die Zuordnung erfolgt über die Bildkennungen und die Position im Formular. Vinted darf die Datei umbenennen oder umkodieren. Der Worker vergleicht weder Dateiinhalte noch Prüfsummen und startet keine zusätzlichen Uploads.
- Die Bildverarbeitung wurde am ursprünglichen Foto offline überprüft. Die Browserfälle verwenden künstliche Bilder und simulierte Vinted-Antworten. Die reale Antwort des fehlgeschlagenen Versuchs ist nicht gespeichert. Kein echtes Inserat geändert.

## 2026-12-22 - Juna - Ladeoptimierungen mit dem neuen Versandablauf zusammenführen

- Die Versandliste teilt laufende Kontoabfragen mit der Übersicht und verwirft verspätete Ergebnisse bei einem Wechsel des Arbeitsbereichs. Die neuen gemeinsamen Versandeinstellungen und die Meldungen zu Versandproblemen bleiben erhalten.

## 2026-12-22 - Juna - Vinted-Fotoupload und Kontoprüfung bei Inseraten unterscheiden

- Die erste fehlende Fotobestätigung trat schon vor der Korrektur abgelaufener Vorschaulinks auf. Gleiche Originale und Zuschnitte blieben über die Versuche erhalten. Die Ursache des konkreten Uploadabbruchs lässt sich aus dem alten Protokoll nicht bestimmen.
- Bei lokaler Fotovorschau unterscheidet Flipbase jetzt einen nicht erkannten Upload, eine ausstehende Bestätigung und eine andere Formularanfrage. Die Kontoprüfung trennt fehlende Anmeldung, verweigerte Auskunft und ein abweichendes Konto. Im Worker erscheinen nur die Position des zuletzt geladenen Fotos und der HTTP-Status, soweit bekannt.
- Im lokalen Browser mit künstlichen Bildern und simulierten Antworten geprüft. Keine weiteren Uploads, Wiederholungen oder Änderungen an der Freigabe für Veröffentlichungen.

## 2026-12-22 - Juna - Falsche Vinted-Anmeldedaten beim Hinzufügen eines Kontos erklären

- Bei abgelehnter Anmeldung erklärt Flipbase, dass Passwort und Mitgliedsname oder E-Mail-Adresse nicht zusammenpassen. Nach einer Sicherheitsprüfung kann der Nutzer die Eingaben direkt korrigieren. Das Passwort wird weder gespeichert noch automatisch erneut gesendet.
- Der Cloud-Browser erkennt weitere eindeutige deutsche und englische Hinweise auf der Anmeldeseite. Eine Gastantwort allein genügt dafür nicht. Bleibt die Anmeldung unbestätigt, fordert Flipbase zum Prüfen der Eingaben auf, ohne eine falsche Eingabe zu behaupten.
- Der Nutzerhinweis bleibt durch die gemeinsame Auswahl aus dem Systemzustand ausgeschlossen. Die Freigabe für manuelle Browsereingaben bleibt unverändert.

## 2026-12-22 - Juna - Nutzerhinweise aus dem Systemzustand herausfiltern

- Ein abgelehnter Vinted-Abgleich konnte als Kontofehler, Anmeldepause und zusätzlicher App-Hinweis erscheinen. Die Administration prüft jetzt die Ursache. Der letzte Schritt „Sitzung abschließen“ allein sagt nichts über den Fehler aus. Nutzer sehen weiterhin die Rückmeldung und den Verlauf am Konto.
- Dieselbe Auswahl gilt vor dem Protokollieren, für bisherige Einträge, Seitenzählung, ungelesene Meldungen, Stundenverlauf und die Abrufstatistik. Bestehende Daten bleiben bis zum regulären Ablauf erhalten.
- Die Anmeldung mit falschem Passwort, der manuelle Abruf bei Kontosperre und die wiederholte Anmeldeablehnung der Automatik sind mit Testdaten abgedeckt. Die lokal neu aufgebaute Datenbank bestand 409 Prüfungen in sieben betroffenen Testdateien.

| Bereich         | Entfällt im Systemzustand                                                                                               | Bleibt zum Beispiel sichtbar                                                                                                 |
| --------------- | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Flipbase        | Bekannte Passwort-, Eingabe-, Berechtigungs- und Sperrhinweise sowie der zweite Hinweis „Aktualisierung fehlgeschlagen“ | Unerwartete Ausnahmen, technische Diagnosen und unbekannte Fehlermeldungen                                                   |
| Vinted-Abrufe   | Fehlende oder abweichende Anmeldung, Anmeldepause, Sicherheitsprüfung und entzogene Freigabe                            | Browser- und Netzwerkfehler, unklare Ablehnung durch den Anbieter, Zeitüberschreitung und fehlgeschlagener Sitzungsabschluss |
| Vinted-Aktionen | Eindeutige Konto- und Anmeldeprobleme, unzulässige Antworten und ungültige Vorlagen                                     | Unklarer Ausgang eines Schreibvorgangs, fehlgeschlagene Übertragung und technische Formularprobleme                          |
| Kleinanzeigen   | Falsches Konto, fehlende Anmeldung, geänderte Freigabe oder Fassung, bestätigte Gebühren und ausgeschöpftes Kontingent  | Unbekanntes Antwortformat, unerreichbare Erweiterung und unbestätigte Veröffentlichung                                       |
| Push            | Entzogene Berechtigung und abgelaufenes Geräteabo                                                                       | Konfigurationsfehler, Zustellwiederholungen und ausgeschöpfte Versuche                                                       |
| Feed-Bot        | Keine Änderung                                                                                                          | Fehler im Suchzyklus, bei der Bereinigung und Anfragelimits                                                                  |

## 2026-12-22 - Juna - Vinted-Fotobestätigung und Freigabe von Entwürfen

- Der Worker prüft die vom Browser angezeigte Bildquelle. Bleibt die Vorschau lokal, braucht er eine eindeutige erfolgreiche Vinted-Antwort mit Foto-ID und Bildadresse sowie übereinstimmende Datei- und Vorschaudaten. Vor dem Absenden prüft er die Reihenfolge erneut. Gemeinsamer Fotoleser in Erweiterung 1.14.21.
- Eindeutige Fotoabbrüche vor dem Absenden einer Neuanlage sperren den Entwurf nicht mehr als möglicherweise veröffentlicht. Bei bestätigter Freigabe alter Aufträge kann Flipbase einmal das zugehörige Konto abgleichen. Der Server prüft danach erneut die Versionen und mögliche Doppelungen.
- Mit simulierten Vinted-Antworten geprüft. Für die gemeldeten Fälle fehlt die echte Uploadantwort. Keine echten Inserate geändert.

## 2026-12-22 - Juna - Diagnose der Vinted-Sitzungserneuerung ins Worker-Protokoll übertragen

- Bei vier Konten folgte die abgelehnte Profilabfrage auf das Verwerfen der Browseranmeldung. Die Antwort auf die vorangegangene Sitzungserneuerung fehlt. Der genaue Auslöser bleibt offen.
- Im ausgerollten Stand von #1027 verwirft der Browserdienst die Fehlerausgabe der Sitzungscontainer. Die Messung beginnt jetzt vor dem ersten Seitenaufruf. Der Browser übergibt ausschließlich geprüfte Statuswerte über den Sitzungskanal. Der Worker ordnet sie dem Abruf zu und protokolliert auch den numerischen Profilcode einer abgemeldeten Sitzung.
- Den Weg bis ins Tagesprotokoll mit nachgestellter Abmeldung geprüft. In Chromium die Ablehnung, einen Netzfehler, eine Wiederholung und eine angemeldete Sitzung lokal simuliert. Keine Änderung der Sperrentscheidung oder der Kontodaten.

## 2026-12-22 - Juna - Vinted-Meldungen zusammenführen und Favoritenversand absichern

- Die Glocke bevorzugt je Verkaufsschritt eine tatsächlich gemeldete Chatnachricht. Ohne passenden Chat bleiben Verkaufs- und Versandhinweise sichtbar. Vinted-Statusvarianten bei Zustellung, Stornierung und Rückerstattung werden zusammengeführt.
- Nach sicheren Verbindungs- und Lesefehlern wartet die Cloud-Automatik zwei Minuten und prüft die betroffene Phase einmal erneut. Unklare Schreibergebnisse, Anmeldeprobleme und manuelle Aufträge werden nicht automatisch wiederholt.
- Fehlermeldungen, Gast-Sitzungserkennung und Tests für Postfach, Teamglocke, Favoritennachrichten und Angebote ergänzt. Keine historischen Nachrichten oder Angebote erneut versendet.

## 2026-12-22 - Juna - Marketplace-Upload bei fehlenden Image-Layern erneut versuchen

- Nach dem Merge von #1026 meldete GHCR beim dritten Upload des Chromium-Sitzungsimages `unknown blob`. Der Rollout von #1027 hat den enthaltenen Stand von #1026 bereits in Produktion bestätigt.
- Bei dieser Meldung wartet der Publisher vor dem nächsten Versuch 10, 30 und 90 Sekunden. Erfolgreiche Images bleiben unberührt. Für andere Fehler bleibt es bei maximal drei Versuchen.
- Den Abbruch im Linux-Shellschritt mit simuliertem Upload reproduziert. Geprüft sind die Erholung beim vierten Versuch, der vollständige Veröffentlichungsbeleg und der Abbruch bei anhaltenden Fehlern.

## 2026-12-22 - Juna - Falsche Vinted-Kontosperren bei abgemeldeten Gast-Sitzungen (Code 106) beheben

- **Kein falscher Dauerbann bei `code: 106` (`vinted-account-restriction-probe.ts`, `vinted-account-restriction-codes.md`):** Am 22.12.2026 wurde belegt, dass Vinted nach einem fehlgeschlagenen `/session-refresh` (`/web/api/auth/expire-cookies`) Gast-Tokens (`scope: "public"`) setzt und `/api/v2/users/current` dann mit `HTTP 403 { code: 106, message_code: "access_denied" }` ablehnt — selbst bei gesunden Konten und beim ursprünglichen Referenzkonto vom 17.12.2026. `106` wurde deshalb aus `vintedPermanentBanCodes` entfernt und landet nur noch als Rohsignal in der Codeliste.
- **Gast-Tokens sauber als abgemeldet erkennen (`vinted-direct-request.ts`, `vinted-account-import.ts`):** `vintedAccessExpiresAt()` lehnt Gast-Tokens mit `scope !== 'user'` ab, damit Direktabrufe keine 24h-Gast-Cookies als gültige Anmeldung werten. Im Browser wird ein `HTTP 403` auf `/api/v2/users/current` bei fehlendem oder `scope: "public"`-`access_token_web` direkt in `unauthorized` (`needs_login`) umgewandelt statt als Kontosperre oder allgemeiner Profilfehler zu enden.
- **Datenfreie Diagnose bei `/session-refresh` (`vinted-session-renewal.ts`):** Schlägt Vinteds `/web/api/auth/refresh` mit `>= 400` fehl oder leitet auf `/web/api/auth/expire-cookies` um, protokolliert der Worker den HTTP-Status und das Ablauf-Flag ohne Tokens oder Inhalte als `vinted_session_refresh_outcome`.

## 2026-12-22 - Juna - KI-Hintergründe direkt als Foto-Ersatz übernehmen und Vinted-Fotovorschau-Diagnose verfeinern

- **Direkter KI-Foto-Ersatz (`vinted-listing-draft-photos.ts`, `vinted-listing-photo-studio.ts`, `vinted-listing-draft-writer.ts`, `vinted-listing-editor.component.ts`, `vinted-relisting-submission.service.ts`, `vinted-photo-studio.component.ts`):** Übernommene KI-Hintergründe ersetzen jetzt im Inserat-Editor und beim Relisting direkt die Foto-Datei im Entwurf (statt eine parallele Überlagerung im Bucket `marketplace-listing-backgrounds` anzulegen). Dadurch funktionieren Zuschneiden, Drehen, Filter, Rahmen und Ausgabegröße unmittelbar auch auf KI-Bildern; die Mediathek erhält weiterhin automatisch eine Kopie. Solange der Entwurf noch ungespeichert geöffnet ist, bleibt „KI-Hintergrund entfernen“ als lokales Rückgängig erhalten; bestehende Alt-Entwürfe mit `backgroundReplacements` bleiben abwärtskompatibel lesbar.
- **Vinted-Fotovorschau im Worker (`vinted-browser-listing-photos.ts`, `vinted-listing-read-error.ts`, `vinted-listing-job.ts`):** Das Standard-Wartefenster pro Foto-Upload wurde von 20 s auf 45 s erhöht (maximal 60 s). Schlägt die Bestätigung dennoch fehl, unterscheidet der Worker nun feste, datenfreie Diagnose-Schritte (`photo_preview_grid`, `photo_preview_timeout_empty`, `photo_preview_timeout_url`, `photo_preview_timeout_render`, `photo_preview_confirm`) mit verständlichen Klartext-Meldungen im Verlauf und Admin-Bereich.

## 2026-12-22 - Juna - Doppelmeldungen beim Vinted-Versand vermeiden

- Die Glocke bevorzugt „Sendung verschickt“ aus dem zugehörigen Chat. „Artikel verschickt“ bleibt als Ersatz sichtbar, wenn eine freigegebene Chatmeldung fehlt. Die Zuordnung prüft Arbeitsbereich, Verkäufer, Transaktion und Chat.
- Die Auswahl erfolgt vor der Begrenzung auf 50 Einträge. Sie greift auch für bestehende Meldungen, ohne Daten zu löschen oder den Lesestatus zu ändern. Versandprobleme bleiben eigenständige Meldungen.
- Mit zwei gleichzeitigen Verkäufen, einem stillen Import, nachträglich freigegebener Meldung, gelöschter Anzeige, früherem Versand im selben Chat und getrennten Zugriffsrechten geprüft.

## 2026-12-22 - Juna - QR-Versandscheine im PDF erkennen

- Das Vinted-Archiv und der Versand prüfen sichtbare PDFs ohne Typangabe auf einen großen QR-Code. Unklare Dateien bleiben einzeln als PDF verfügbar. Nur bestätigte Drucklabels gelangen in den Sammeldruck.
- Der Hinweis zur Aktualisierung beschreibt den letzten Kontoabgleich. Den QR-Fall mit einer vorhandenen GLS-Datei lokal nachvollzogen, für die Tests nur synthetische Dateien verwendet.

## 2026-12-22 - Juna - Kategorie-Dropdown stabilisieren, Standard-Artikeldetails immer anzeigen und Kleiderschrank-Kartenfooter bereinigen

- **Kleiderschrank-Karten (`vinted-listings.component.html`):** Bei vorbereiteten Entwürfen ohne verfügbare Aktionen entfällt der schmale graue Footer-Streifen; stattdessen reserviert ein unsichtbarer Platzhalter exakt dieselbe Höhe, damit Karten gleich hoch bleiben.
- **Stabiles Kategorie-Dropdown (`vinted-listing-draft-fields.ts`, `category-picker.component.ts`):** `categorySource` hängt nicht mehr direkt am Konto-Objekt `selectedAccount()`, sodass Hintergrund-Syncs (`lastSyncedAt`) keine neue Quellenreferenz erzeugen. Zusätzlich schließt `CategoryPickerComponent` eine geöffnete Auswahl bei einer Quellenaktualisierung nicht mehr, sondern aktualisiert den geöffneten Zustand.
- **Standard-Artikeldetails & Individueller Rabatt ohne Zielkonto (`vinted-listing-editor.component.html`, `vinted-listing-draft-fields.ts`, `vinted-listing-fields-dialog.component.ts`, `vinted-listing-favorite-discount.ts`, `vinted-listing-category.service.ts`, `vinted-category-field.store.ts`, `flipbase-vinted-listing-form.ts`):** Kategorie, Marke, Zustand, Farben, Paketgröße und Individueller Rabatt erscheinen sofort auch vor Wahl eines Zielkontos oder einer Kategorie; optionale/kategoriespezifische Felder (wie Größe, Materialien, Zielgruppe und Maße) erscheinen erst passend zur gewählten Kategorie aus dem zentralen Katalog.
- **Abgelaufene Foto-Vorschau-Links (`vinted-listing-image.service.ts`, `vinted-listing-draft-photos.ts`, `vinted-listing-photo-studio.ts`, `vinted-listing-photo-preview.component.ts`):** Schlägt das Laden einer signierten Entwurfs-URL beim Zuschneiden oder im KI-Fotostudio fehl (z. B. nach > 1 Stunde offenem Editor), wird das Original automatisch frisch über seinen Storage-Pfad nachgeladen.

## 2026-12-22 - Juna - Vinted-Versand für den gesamten Arbeitsbereich

- Drei gemeinsame Optionen steuern automatische Erstellung, Abruf und die Präferenz für ein druckfertiges Label. Bietet Vinted nur ein Format an, akzeptiert der Worker dieses in beiden Richtungen. Die Prüfung von Verkäufer, Sendung und Freigabe bleibt bestehen.
- Bei der Umstellung bleiben die ehemaligen Kontooptionen geschützt erhalten. Automatisches Erstellen erfordert eine neue Freigabe für den Arbeitsbereich. Bei abweichenden Werten haben ein abgeschalteter Abruf und die Druckpräferenz Vorrang. Bisher pausierte Versandstände werden aus den gespeicherten Verkäufen nachgezogen.
- Der Status folgt immer dem Kontoabgleich. Probleme erscheinen pro Sendung und Ursache in der persönlichen Glocke der berechtigten Mitglieder, auch bei stummgeschalteten Verkaufsnachrichten. Der Link öffnet die zu prüfenden Vinted-Sendungen. Zwei generierte Migrationen, die Anwendung und der Worker gehören zusammen.
- Lokal mit 7.633 Datenbanktests, einer Übernahmeprobe mit unterschiedlichen Kontooptionen, 74 Worker-Tests und den betroffenen Angular- und Modelltests geprüft. Es wurde kein echter Versandschein angefordert.

## 2026-12-22 - Juna - Durchgehendes Vinted-Einrichtungsmodal ohne Flackern, zentrierter Logo-Kopf und Schritt-Animationen

- **Durchgehendes Modal (`marketplace-accounts.component.ts`, `marketplace-accounts.component.html`):** Vorbereitung (`checkingCloud()`) und die eigentlichen Einrichtungsschritte (`create`, `login`, `local_login`) teilen sich jetzt eine einzige `<app-modal-shell>`-Instanz statt beim Schrittwechsel zerstört und neu eingeblendet zu werden.
- **Zentrierter Logo-Kopf & animierte Schritt-Leiste (`marketplace-accounts.component.html`, `flipbase-motion.css`, `marketplace-browser-test.component.html`):** In der linken Schritt-Leiste stehen Flipbase- und Vinted-Logo jetzt zentriert mit einem Verbindungs-Icon (`LucideLink2`) statt `×` und ohne überflüssigen „Vinted“-Text. Erledigte Schritte blenden ein animiertes SVG-Häkchen ein, füllen die vertikale Verbindungslinie nach unten zum nächsten Schritt auf, heben den aktiven Schritt mit einem sanften Brand-Ring hervor und blenden die jeweiligen Inhaltsflächen weich ein (vollständig respektiert unter `prefers-reduced-motion: reduce`).
- **Kontoeinstellungen-Dialog (`vinted-account-grid.component.html`):** Der überflüssige Hinweis „Benachrichtigungen gelten für alle Vinted-Konten gemeinsam“ samt Link wurde entfernt; die Gruppenboxen („Anmeldung & Verbindung“, „Betrieb“) nutzen jetzt `bg-fb-surface`, damit die Sekundär-Buttons sich kontrastreich von den Kacheln abheben.

## 2026-12-22 - Juna - Bestätigte Seiteninhalte bei der Rückkehr erhalten

- Tabellen und Datenquellen unterscheiden den Erstabruf von einer Aktualisierung. Laufende Lesezugriffe werden im selben Kontext geteilt. Ein Wechsel von Benutzer, Arbeitsbereich oder Rechten verwirft die betroffenen Ergebnisse.
- Die Übersicht behält Fokus, Marktplätze, Auswahl und Tabellenposition. Kennzahlen, Diagramm und letzte Verkäufe warten nur auf ihre fachlichen Voraussetzungen.
- Die Versandscheinliste behält bestätigte Zeilen bei Verbindungsfehlern. Der Shop trennt Warenkörbe nach Zugang und liest bei verbundenen Konten keine alten Bestellungen oder Warenkörbe ohne Kontozuordnung ein. Bestehende lokale Daten werden nicht gelöscht.
- Kleiderschrank, Entwürfe und Mediathek verwenden gültige Bildlinks erneut. Die Rabattaktion erhält einen festen Platz, während die Einstellungen geladen werden.
- Angular rendert die beiden öffentlichen Vertragsformulare beim Bau vor. Geschützte Bereiche und Offline-Navigation verwenden weiter die neutrale Anwendungshülle. Messungen und Betriebsgrenzen stehen in [Angular-Erstaufruf und Hydration](testing/hybrid-rendering.md).

## 2026-12-22 - Juna - Vinted-Sperrhinweise aus Systemzustand entfernen und Feedbot-Fehlerdiagnose präzisieren

- **Vinted-Statushinweise (`vinted-workspace.component.html`, `vinted-account-grid.component.html`, `marketplace-accounts.component.html`, `marketplace-browser-test.component.html`):** Reine Konto- und Verbindungshinweise (dauerhafte/befristete/abgelaufene Vinted-Sperren, Konto-Prüfung, Platzlimit, Profilbindung) verwenden jetzt `role="status"` statt `role="alert"`, sodass der globale `AppErrorReportService` sie nicht länger fälschlich als `visible_error` ins Admin-Fehlerprotokoll schreibt.
- **Datenbank-Bereinigung & -Schutz (`560_platform_error_log.sql`, Migration `20261222090000_clean_vinted_ban_and_feedbot_error_log.sql`):** Bereits gespeicherte Vinted-Sperrhinweise werden aus `platform_error_events` entfernt und auch serverseitig in `platform_report_app_error` für noch nicht aktualisierte PWA-Clients ignoriert. Fehler der Feedbot-Artikelbereinigung erhalten einen eigenen Fehlercode `listing_retention_failed` („Artikelbereinigung fehlgeschlagen“) statt des irreführenden `cycle_error`.
- **Feedbot-Fehlerdiagnose (`listing-retention.ts`, `listing.store.ts`, `scheduler.ts`, `cycle-error-summary.ts`, `index.ts`):** `ListingRetention` protokolliert sichere technische Fehlercodes (z. B. PostgreSQL-Code ohne Klartext-Leaks) und meldet erst ab 3 Fehlversuchen in Folge an den Systemzustand; Sammeldurchlauf-Fehler nennen nun die konkreten Fehlerarten (z. B. Zeitüberschreitung, Netzwerkfehler, Vinted-Serverfehler) statt des pauschalen Verweises auf das Dienstprotokoll.
- **Lokaler Vorabcheck (`scripts/preflight.mjs`, `scripts/preflight.test.mjs`, `AGENTS.md`):** Im lokalen `preflight` laufen Prettier und ESLint gezielt auf den geänderten Dateien (mit automatischem Rückfall auf die Vollprüfung bei Änderungen an globaler Format-, Lint- oder Paketkonfiguration), `lockfile:check` läuft lokal nur bei Paket-/Lockfile-Änderungen, und `selectLocalScriptTests` wertet nur echte Datei-/Import-Referenzen statt Beispielpfaden in Testdateien aus (ohne Test-zu-Test-Vererbung). CI-Vollprüfungen bleiben unverändert.

## 2026-12-22 - Juna - Automatischen Vinted-Submit-Klick stabilisieren, Textcursor ausblenden, Cloudbrowser vorauswählen und Setup-Toast unterdrücken

- **Automatische Vinted-Anmeldung (`vinted-desktop-input.ts`, `vinted-browser-login.ts`, `vinted-login-diagnostics.ts`):** Bei der nativen Mauskalibrierung in Camoucat/Firefox werden verspätete oder gebündelte `mousemove`-Ereignisse der vorigen Zeigerposition ignoriert, fehlgeschlagene Erstkalibrierungen bzw. Zieltreffer vor dem Klick sauber neu eingemessen (inkl. Zeiger-Versatz, falls der Zeiger bereits auf dem Button steht) und kurzzeitig noch einschwingende fokussierte Controls bis zu 300 ms abgewartet. Zusätzlich erhalten `abortKind: 'error'`-Diagnoseereignisse ein festes, datenfreies `detail`-Feld.
- **Textcursor (`flipbase-base-layer.css`):** Setzt `caret-color: transparent` auf nicht bearbeitbaren Flächen und `caret-color: auto` für echte Eingabefelder, damit bei aktiviertem Caret Browsing kein blinkender Textbalken auf Überschriften, Logos oder Dialogtiteln erscheint.
- **Cloudbrowser als Standard (`marketplace-accounts.component.ts`):** Der Dialog „Vinted-Konto hinzufügen“ wählt bei verfügbarer Cloud-Einrichtung automatisch „Cloudbrowser“ vorab aus (auch wenn die Verfügbarkeitsprüfung erst kurz nach dem Öffnen abschließt) und fällt ohne Cloud sauber auf „Lokale Erweiterung“ zurück; explizite Aufrufe mit `method: 'local'` bleiben unverändert.
- **Setup-Toast (`vinted-account-action.store.ts`):** Erfolgreiche `cloud_setup_open`- und `cloud_session_open`-Starts lösen unten rechts keinen überflüssigen „Vinted-Anmeldung vorbereiten erledigt“-Toast mehr aus, da der Fortschritt bereits direkt im geöffneten Einrichtungsdialog sichtbar ist.

## 2026-12-21 - Juna - Vinted-Versandscheine ohne Browserstart

- Manuelle und automatische Abrufe, Anforderungen und die lesende Nachprüfung unklarer Bestellungen laufen jetzt ausschließlich direkt über das gebundene Konto. Die Warteschlange nutzt dafür einen Direktplatz und behält Konto- und IP-Sperren bei. Der bisherige Browserbefehl entfällt.
- Ohne kompatibles Profil mit Konto-Proxy, gültige Anmeldung oder Vinted-Freigabe bricht der Auftrag ohne Browserstart ab. Der normale Kontoabgleich bleibt unverändert. Die Administration kennzeichnet direkte Versandscheinabrufe im bestehenden Abrufprotokoll ohne Adressen oder Dateilinks. Die Bestellung ist auf eine Transaktion, eine bestätigte Adresse und einen Schreibversuch begrenzt.
- Mit simulierten Vinted-Antworten einschließlich Fehlern und Widerruf null Browserstarts gemessen. Alle 7.627 Datenbanktests bestanden. Für den Direktzugriff gibt es keine Freigabeliste für einzelne Konten. Typprüfung, Worker-Bau und Migrationsprüfungen erfolgreich. Kein echter Versandschein angefordert. Für den Livebetrieb müssen Worker und Hostdienst zusammen mit der Migration ausgerollt werden.

## 2026-12-21 - Juna - Veraltete GoLogin-Reste vollständig aus Worker, Frontend, Deploy und Tests entfernen

- Alle ungenutzten GoLogin-Module (`gologin-api-limit.ts`, `gologin-cloud-browser.ts`, `gologin-profile-network.ts`, `gologin-profile-provisioner.ts`, `gologin-session-proxy.ts`, `migrate-chromium-profiles.ts` samt zugehörigen Tests und `deploy/docker-compose.marketplace-gologin-override.yml`) wurden entfernt und die gemeinsam genutzten Browser-Verträge sauber nach `services/marketplace-worker/src/cloud-browser-contracts.ts` ausgelagert.
- `chromium-host-broker` (inkl. Port-4181-Firewall-Bereinigung in `deploy/bootstrap-marketplace-chromium-pilot.sh`), `chromium-session.ts`, `chromium-container-launcher.ts`, `chromium-profile-provisioner.ts`, `chromium-account-profile-registry.ts`, `marketplace-profile-browser.ts`, `marketplace-browser-server-config.ts`, `main.ts` und `marketplace-browser-http-api.ts` akzeptieren bzw. verwalten nur noch private `chromium_`-Profile und lokale Testmodi ohne GoLogin-Codepfade oder `GOLOGIN_API_TOKEN`.
- Im Frontend (`marketplace-browser-errors.ts`, `marketplace-browser-test-api.service.ts`, `marketplace-browser-session.ts`), in `e2e/marketplace-accounts.spec.ts` sowie in `deploy/docker-compose.marketplace-worker.yml` und den Marketplace-Image-Prüfungen (`worker-budgets`) wurden die GoLogin-Fehlerklassen, -Texte und -Prüfungen bereinigt.

## 2026-12-21 - Juna - Automatische Vinted-Anmeldung, Favoriten-Chatabruf, PWA-Update und Onboarding-UI korrigieren

- **Automatische Vinted-Anmeldung (`vinted-browser-login.ts`):** Ein frisch eingeblendeter DataDome-Prüfrahmen (`challenge_frame`) erhält nach dem Absenden ein kurzes Einschwingfenster (3 s), damit der Unterframe seinen `device_check`-Text rendern kann, bevor abgebrochen wird; das `device_check`-Wartefenster wurde auf 20 s erweitert.
- **Favoriten-Chat mit gesendetem Angebot (`vinted-account-import.ts`):** Beim gezielten Gesprächsabruf (`conversations_read`) ohne zwischengespeicherte `messagingId` löst der Import jetzt neue Postfach-UUIDs (max. 5 Seiten / 10 Einträge, Abbruch sofort bei Treffer) auf, statt direkt mit `invalid_response` abzubrechen und den Chat auf „Wird aktualisiert“ hängen zu lassen.
- **PWA-Update (`sw.js`, `pwa-update.service.ts`, `flipbase-shell.css`):** Der Update-Screen nutzt jetzt die bläulichen Dunkel-Design-Tokens (`app-pwa-update-notice`); im Service Worker ruft `activate` `clients.claim()` und `PWA_ACTIVE_STATUS` vor der Cache-Bereinigung auf (und prüft vor dem Bereinigen von `CLIENT_CACHE` die aktuelle Fensterliste erneut), und `PwaUpdateService` wiederholt eine unbeantwortete Aktivierungsanfrage nach 2,5 s automatisch sowie schließt die Übergabe nach bestätigtem `PWA_UPDATE_RESULT (applied)` oder aktivem Ziel-Worker auch bei ausbleibendem mobilem `controllerchange` sauber per Reload ab.
- **Sync-Status & Onboarding-UI:** Abgeschlossene Sync-Schritte zeigen grüne Haken (`bg-fb-success-surface text-fb-success`) und fehlerfrei geprüfte Bereiche wie Nachrichten/Verkäufe stehen auf „Abgeschlossen“ statt „Teilweise“; die überflüssige „Neues Konto“-Vorschaukarte links unten im Einrichtungsdialog wurde entfernt und die 4 Schritte über die Höhe verteilt; technische Hinweise wie „Browser wird gestartet …“ wurden kundenfreundlich durch „Verbindung wird hergestellt …“ / „Sichere Verbindung zu Vinted wird eingerichtet …“ ersetzt.

## 2026-12-21 - Juna - Vinted-Inseratsalter auch beim direkten Abruf von der Artikelseite lesen

- Der direkte Vinted-Abruf (`VintedDirectReader` / `VintedDirectRequests`) darf jetzt rein lesend die eigene Artikelseite (`/items/<id>-<slug>` direkt aus dem Kleiderschrank-Pfad ohne Weiterleitung, mit HTML-Anfrageköpfen) abrufen und liest Vinteds offizielles `upload_date`-Feld (`parseVintedItemPagePublicationAgeLabel` mit strenger `canonical`-Prüfung) auch ohne Browser aus.
- Bestehende Inserate ohne Flipbase-Startzeit zeigen dadurch statt „Alter unbekannt“ ihr gerundetes Vinted-Alter in Tagen; sobald Flipbase selbst veröffentlicht oder neu einstellt, ersetzt der genaue Flipbase-Zeitpunkt die Angabe automatisch. Maximal 30 fehlende Artikel pro Abruf, strikt optional bei 403/429 ohne Browserstart.

## 2026-12-21 - Juna - CI- und Marketplace-Release-Laufzeiten drastisch verkürzen

- Die nativen Marketplace-Worker-Browsertests laufen im PR-CI jetzt gewichtet auf bis zu 4 parallelen Shards (`worker_browser_matrix`) mit Parallelität `2` und gecachtem Playwright-Chromium statt sequentiell in einem einzelnen 12-Minuten-Job; im manuellen Publisher ersetzt `install-ci-browsers.mjs` das langsame `playwright install --with-deps` und nutzt Browser-Cache sowie Parallelität `3`.
- Der Docker-Bau der drei Marketplace-Images (`worker`, `chromium-broker`, `chromium-session`) nutzt jetzt getrennte BuildKit-GHA-Cache-Scopes (`MARKETPLACE_IMAGE_CACHE=gha`), und der Publisher lädt alle drei Images parallel zu GHCR hoch, während die Push-Logs weiterhin getrennt und vollständig für `publicationReceipt` ausgegeben werden.
- `deploy-existing` in `scripts/marketplace-release.mjs` akzeptiert jetzt auch bereits geprüfte und veröffentlichte Hauptzweig-Images aus einem `ci.yml`-Lauf, bei dem `Required checks` und `Publish verified Marketplace images` bestanden haben und ausschließlich der finale `Deploy Marketplace to production`-Schritt durch einen neueren `master`-Commit überholt wurde.

## 2026-12-21 - Juna - Vinted-Geräteprüfung im DataDome-Iframe bei automatischer Anmeldung sauber abwarten

- `readVisibleVintedChallenge` prüft bei einem erkannten `challenge_frame` jetzt auch sichtbare `captcha-delivery.com`-Unterframes (analog zu `observeLoginPage`) und ordnet sowohl erkannten `device_check`-Text im Iframe als auch noch ladende `/interstitial/`-Frames korrekt als `device_check` statt `challenge_frame` ein; interaktive `/captcha/`-Frames bleiben sofort `interaction_required`.
- Dadurch greift das automatische Abwarten der Geräteprüfung nach dem Absenden in `submitVintedLogin` (Nachprüffenster 2 s, Geräteprüfungsfenster 15 s) endlich zuverlässig, ohne im automatischen Modus kurz das manuelle Browserfenster aufzublitzen.

## 2026-12-21 - Juna - Cloud-Browser-Pool und Live-Leistungsmessung im Admin-Systemzustand

- Der Host-Broker (`chromium-host-broker`) stellt Betreibern über `GET /metrics` bzw. den Worker-Endpunkt `POST /marketplace-browser/admin/browser-pool` datensparsame Live-Leistungsdaten bereit: Anzahl aktiver Browser, CPU- und RAM-Verbrauch pro laufendem Sitzungs-Container (`docker stats --no-stream`) sowie Host-RAM, CPU-Kerne und 1-Minuten-Last – ohne Profil-IDs oder Kontodaten.
- Unter „Administration → Systemzustand“ zeigt die neue Karte „Cloud-Browser-Pool & Leistung“ Auslastung, laufende Browser-Instanzen und Host-Ressourcen und erlaubt Betreibern, die aktiven Browserplätze live über `marketplace_set_browser_pool_size` (1 bis zur bestätigten Server-Kapazität) ohne Server-Neustart anzupassen.

## 2026-12-21 - Juna - Vinted-Vorbereitung animieren, Button-Flackern und unbestätigten Submit-Klick beheben

- In `vinted-desktop-input.ts` fährt `click()` den Zielbutton nach einem kleinen Layout-Versatz einmalig neu an, bevor abgebrochen wird. Bei einem trotzdem unbestätigten Absenden (`submission_unconfirmed`) lädt das Frontend jetzt sofort das Browserbild, statt 60 Sekunden blind vor dem Lade-Spinner zu warten.
- Während `showProgress()` aktiv ist, wird die alte „Bild laden / Anmeldung beenden“-Leiste unter dem Spinner ausgeblendet, sodass nichts mehr im 3-Sekunden-Takt flackert; unter dem Spinner steht stattdessen ein ruhiger „Anmeldung beenden“-Button.
- Die drei Schritte der Cloud-Vorbereitung („Cloud-Platz prüfen“, „Geschütztes Browserprofil starten“, „Vinted-Anmeldung öffnen“) laufen jetzt sichtbar nacheinander mit grünem Haken durch (bei `prefers-reduced-motion` ohne Verzögerung), bevor das Anmeldefenster erscheint.

## 2026-12-21 - Juna - Fehlende Vinted-Versandscheine nachholen

- Ein bestätigter Verkauf konnte ohne Versandschein bleiben, wenn der Kontoabgleich einen unveränderten Chat übersprang. Bei einem neuen erfolgreichen Abgleich prüft Flipbase auch bestehende offene Verkäufe des verbundenen Cloud-Kontos auf verfügbare Scheine. Die bestehende Warteschlange berücksichtigt die Abrufeinstellung und verhindert doppelte Aufträge. Die Nachprüfung bestellt keine neuen Scheine.
- Den Fehler in der isolierten Datenbank mit einem Verkauf vom Vortag reproduziert. Nach der Korrektur bestehen die 18 Versandprüfungen einschließlich zweier Abgleiche mit der Worker-Rolle, deaktiviertem Abruf, bereits gespeicherter Datei und Stornierung.

## 2026-12-21 - Juna - Doppelte Favoritenmeldungen, Mitarbeiter-Spam und Favoriten-Chat-Nutzerdaten beheben

- `notify_team_sale_activity()` leitet für Mitarbeiter jetzt nur noch tatsächlich freigegebene und aufgelöste `marketplace_message_notifications` (`notified_at IS NOT NULL`, `conversation_id IS NOT NULL`, `cleared_at IS NULL`) mit ihrem konkreten Titel (`marketplace_notification_title`) weiter statt stille Verlaufsimporte als „Neue Nachricht“-Serie einzutragen; zählerbasierte `marketplace_favorite_notifications` lösen keine doppelte Mitarbeiter-Benachrichtigung mehr aus.
- Bei Konten mit aktiver nativer Favoritenquelle erzeugt und zeigt Flipbase keine zweite zählerbasierte Favoriten-Benachrichtigung mehr an; neue native Favoriten lösen stattdessen direkt das Push-Ereignis (`vinted-native-favorite:<id>`) aus, und weder Glocken- noch Push-Klicks führen jemals in „Inserat bearbeiten“, sondern immer direkt in den Chat bzw. Chat-Entwurf.
- Der direkte lesende Vinted-Abruf (`VintedDirectReader` / `impit`) erlaubt jetzt `GET /api/v2/users/<id>` und reichert neue Favoriten fehlertolerant mit Benutzername, Profilbild, letzter Aktivität und Bewertungen an; der Favoriten-Chat-Entwurf und sofort angelegte Favoritenchats zeigen diese Nutzerdaten samt Profil-Link und „Angebot senden“ direkt im Kopf an.

## 2026-12-21 - Juna - Automatische Vinted-Anmeldung mit Camoucat glätten

- Nach dem Absenden der Zugangsdaten wartet `submitVintedLogin` eine kurzzeitige automatische Geräteprüfung (`device_check`) bis zu 10 Sekunden ab, statt sofort in das manuelle Browserfenster zu springen; echte Prüfungen (`human_check`, `challenge_frame`, Sperre) brechen weiterhin sofort ab.
- `camoucat-session.ts` deaktiviert Playwrights eigene Signal-Handler (`handleSIGTERM/SIGINT/SIGHUP: false`) und behandelt einen bereits geschlossenen Kontext beim Beenden sauber, sodass `docker stop` mit Exit-Code `0` statt fälschlichem `75` (`uncleanStop`) abschließt und `cookies.sqlite` zuverlässig ge-checkpointet wird.
- Lehnt der Server eine manuelle Browser-Eingabe per HTTP `403` ab (z. B. wenn das Konto bereits eingeloggt ist), zeigt das Frontend eine verständliche Meldung mit Hinweis auf „Anmeldung prüfen & verbinden“ und lädt das Browserbild automatisch nach.

## 2026-12-21 - Juna - Vinted-Versand in der Warenwirtschaft

- „Versand“ ersetzt die Vorschau. Die Seite zeigt bestätigte Vinted-Verkäufe aus dem Kontoabgleich, Fristen, Probleme und private Versandscheine. Sie bietet Einzelabruf, Sammel-PDF und Druckansicht. Der bisherige Packtisch bleibt erreichbar. „Heute im Fokus“ verlinkt auf die offenen Sendungen.
- Pro Cloud-Konto lassen sich Abruf, Anforderung, PDF-Vorrang, QR-Code, Statusübernahme und Hinweise in Flipbase einstellen. Die automatische Anforderung ist zunächst aus. Bei Aktivierung gilt sie auch für offene Verkäufe. Nach unklarem Ausgang erfolgt keine erneute automatische Anforderung. Stornos werden auch bei pausierter Statusübernahme berücksichtigt.
- Migration und 7.617 Datenbanktests lokal bestanden. 180 ausgewählte Frontendtests und 1.287 Worker-Tests bestanden. Acht umgebungsabhängige Worker-Tests übersprungen. Typprüfung, ESLint, Shared-UI-Prüfung und Angular-Build bestanden. Warnungen zu Startpaket und `pako`. Desktop und Mobilansicht, Speichern mit Neuladen, Einzel- und Sammeldownload sowie Druckansicht mit lokalen Testdaten geprüft. Kein Live-Abruf bei Vinted.

## 2026-12-21 - Juna - Lokale Versandvorschau

- Unter „Warenwirtschaft → Versand“ und über „Heute im Fokus“ lassen sich zwölf Beispielbestellungen von Vinted, eBay, Kleinanzeigen und dem Online-Shop bearbeiten. Die Vorschau benötigt im Entwicklungsmodus das HTML-Attribut `data-shipping-preview`. Beim Neuladen verfallen Änderungen. Es gibt keinen Portokauf und keine Übertragung an Marktplätze.
- In Chromium auf Desktop und Mobilgeräten mit simulierten Bildschirmgrößen geprüft. Filter, Adresskorrektur, Mustererstellung, manuelle Sendungsnummer, Statuswechsel, Abholung und Mehrfachdruck als PDF getestet. ESLint, Shared-UI-Prüfung und Angular-Build bestanden. Der Build warnt vor der Größe des Startpakets und dem CommonJS-Modul `pako`.

## 2026-12-21 - Juna - Camoucat-Fensterversatz beheben und Vinted-Onboarding verfeinern

- In `camoucat-session.ts` wurde der bisher ignorierte Optionsname `preset` auf `fingerprint_preset` korrigiert sowie die Fensterposition fest auf `(0, 0)` und eine zum 1280×900-Fenster passende Windows-Bildschirmgeometrie gesetzt. Dadurch verschiebt Camoucat das Fenster nach dem Start nicht mehr in einen schwarzen Rand, und die native Maus-/Tastatureingabe der automatischen Vinted-Anmeldung trifft Cookie-Banner und Felder wieder zuverlässig.
- Im Vinted-Onboarding ersetzen jetzt die echten Flipbase- und Vinted-Logos die bisherigen Text-Badges; die Sicherheitsbox „Sichere Verbindung“ ist als hervorgehobene grüne Schild-Karte gestaltet, und Schritt 2 verteilt Eingaben und Aktionsbereich ausgewogen über die volle Höhe des Split-Sheets.

## 2026-12-21 - Juna - Vinted-Anmeldeprozess, Kontoeinstellungen und Camoucat-Vollbild überarbeiten

- Das Camoucat-Sitzungsfenster startet jetzt mit eigener Openbox-Konfiguration (`decor=no`, `position=(0,0)`, `maximized=yes`) und `viewport: null` randlos im Vollbild ohne schwarzen Versatz und ohne verschiebbaren Fensterrahmen.
- Der Vinted-Anmeldeprozess läuft jetzt als durchgängiges Split-Sheet in einem einzigen Modal (Flipbase-Gelb statt altem Dropdown, feste Cloud-/Lokal-Karten ohne verzögertes Nachspringen, animierte Cloud-Vorbereitung, Theater-Browser mit leisem Hintergrund-Auto-Refresh, integrierter Datenabgleich ohne zweites Modal und Abschlussbildschirm mit grünem Haken und „Jetzt loslegen“).
- Das Kontoeinstellungen-Modal hinter den drei Punkten (`⋮`) wurde neu strukturiert und zeigt nur noch die Verwaltung des jeweiligen Kontos (Anmeldung & Verbindung, Betrieb, Gefahrenzone); die globalen Benachrichtigungen wurden dort entfernt und verweisen dezent auf die gemeinsamen Vinted-Einstellungen.

## 2026-12-21 - Juna - Plattformwahl im Vinted-Betatest

- Der Browserfall für lokale Vinted-Konten wählt in „Alle Inserate“ zuerst die Plattform aus. Die Prüfungen für Kontoauswahl, Rückweg und gesperrte Cloud-Einrichtung bleiben erhalten. Den bisherigen Fehler auf dem Telefon und dem Desktop lokal nachvollzogen.

## 2026-12-21 - Juna - Aufgaben und Verkaufszahlen in Flipbase

- Die Übersicht berücksichtigt offene Verkäufe, Einkäufe und Vinted-Inserate. Nachrichten, Verhandlungen und Marktplatzumsätze führen zu den passenden Filtern. Der Verkaufsgewinn ist als solcher benannt.
- Die Haltedauer unterscheidet den Verkauf am Einkaufstag von unbekannten Zeitangaben. Fehlt die Grundlage für den Kapitalumschlag, entfällt die Hochrechnung.
- Die [Produktrichtung](product/multichannel.md) beschreibt den nächsten Versandausbau, freiwillige Bestandsführung, Cross-Listing und Auszahlungen.
- Geprüft wurden die Dashboard-Wege im Browser, die Berechnungen und die vollständig migrierte, isolierte Datenbank.

## 2026-12-21 - Juna - Prüfung der Flipbase-Hauptanwendung

- Übersicht, Warenwirtschaft, Finanzen und Packtisch mit lokalen Beispieldaten auf Desktop und Mobilgeräten geprüft. Die Wege zu Inseraten, Gesprächen und Verkaufsentwürfen sowie die abweichenden Haltedauern bei Verkauf am Einkaufstag wurden nachvollzogen.
- Empfehlungen für die Hauptnavigation und die Verbindung von Bestand, Inseraten und Auszahlungen dokumentiert. Keine Änderung der Anwendungslogik.

## 2026-12-21 - Juna - Getrennte Finanzansichten

- Die Jahresübersicht bleibt bei Kleinunternehmern der Einstieg. Steuerjournal, DATEV-Export und Bankabgleich sind getrennt über die feste Navigation und eigene Adressen erreichbar. Der Bereichswechsel erhält offene Prüfentscheidungen.
- Das Steuerjournal enthält die Verkaufspositionen. Kanzleidaten, Zahlungen und Exportdateien sind im DATEV-Bereich gebündelt. Die Berechnungen und die Berechtigungen bleiben unverändert.
- Geprüft wurden die Navigation einschließlich Browser-Zurück, schmale und breite Ansichten sowie der Journal- und DATEV-Ablauf mit einer isolierten lokalen Datenbank.

## 2026-12-21 - Juna - Kompakte Seitenmenüs

- Im neuen Design nutzen Seitenreiter, verlinkte Bereiche und entsprechende Schaltergruppen eine gemeinsame kompakte Darstellung. Filter für Konten, Zeiträume und andere Auswahlkriterien sind kleiner. Das klassische Design bleibt erhalten.
- Die lokale Vorschau läuft ohne Variantenwahl. Geprüft wurden unter anderem Ausgaben, Auswertungen, Teamrollen, Stammdaten, Verwaltung und Vinted einschließlich schmaler Touch-Ansichten.

## 2026-12-21 - Juna - Einheitliche Kennzahlen und Menüvorschau

- Die Jahresübersicht zeigt Einnahmen, Ausgaben und Überschuss oder Fehlbetrag in derselben Kennzahlenkarte wie die Warenwirtschaft. Auf kleinen Bildschirmen erhält das Ergebnis eine eigene Zeile.
- Die lokale Vorschau vergleicht kompakte Seitenmenüs und eine durchgehende Leiste mit dem bisherigen Stand. Konto- und Zeitraumfilter bleiben kleiner. Der Vergleichsschalter gehört nur zur Vorschau.

## 2026-12-21 - Juna - Jahresübersicht für Kleinunternehmer

- Bei aktiver Kleinunternehmerregelung öffnet sich die Jahresansicht mit Einnahmen, Ausgaben, Ergebnis und der Prüfung fehlender Zahlungstage. Im Januar ist das Vorjahr ausgewählt. Steuerjournal, Bankabgleich und DATEV sind über „Weitere Funktionen“ erreichbar.
- Eine PDF bündelt Monats- und Jahressummen, Zahlungsdetails und separat die Vorgänge ohne Zahlungstag. Sie dient der Vorbereitung der Anlage EÜR. Ungespeicherte Eingaben oder ungeklärte Buchungen sperren den Download.

## 2026-12-21 - Juna - Finanzabschluss und Kanzleipaket

- Der lokale Abschluss trennt Zahlungstag, Verkaufsdatum, Rechnungseingang und Retouren. Er prüft Bankzuordnungen und berücksichtigt bestätigte Vorsteuer sowie Betriebsausgaben.
- Der Download enthält PDF, Zahlungsübersicht, Steuerjournal, Abstimmung, Kontierung, §-25a-Journal und bei Belegbuchungen den vollständigen Spaltenaufbau des DATEV-Stapels. Prüfentscheidungen und Kontierung werden über „Prüfung speichern“ pro Arbeitsbereich mit Versionsprüfung gesichert. Änderungen der Beleggrundlage erfordern eine erneute Prüfung. Die Exportbestätigung bleibt separat. Testimport und steuerliche Abnahme stehen aus. Siehe [Prüfbericht](audit/2026-12-21-finanzbereich.md).

## 2026-12-21 - Juna - Lokale Finanzvorschau

- Ausgaben lassen sich nach überfälligen Zahlungen filtern. Auswertungen trennen Verkaufsgewinn und Umsatz, sortieren die Top-Verkäufe und berücksichtigen Erstattungen. Das Steuerjournal startet im aktuellen Monat und verlinkt Prüffälle mit dem Verkauf.
- Der DATEV-Kopf übernimmt Kanzleidaten, Zeitstempel und Kontenrahmen. Ungültige Belegdaten und fehlende Kanzleinummern stoppen den Export. Die Berichtsvorbereitung wartet auf die Speicherung. Kein DATEV-Importnachweis und keine steuerliche Freigabe.

## 2026-12-21 - Juna - Vorschau für die Warenwirtschaft

- Einkäufe, Verkäufe und Bestand zeigen im neuen Design einheitliche Tabellen und Kennzahlen passend zur Suche und den Filtern. Auf kleinen Bildschirmen sind Einkäufe als Karten lesbar. Unter Verkäufe bleibt der aufklappbare Bereich „Entwürfe“ mit Anzahl auch ohne Einträge sichtbar.

## 2026-12-20 - Juna - Lokale Vorschau für den Tagesstart

- Fokus und Marktplätze stehen fest über dem Diagramm und den Verkäufen auf voller Breite. Die Zeitachse passt sich dem Platz an und zeigt beim Erkunden Tageswerte mit Vergleich. Die Bestandskarte entfällt im neuen Design.
- „Inserate“ steht unter „Warenwirtschaft“ und lädt für Suche, Filter und Sortierung automatisch alle Seiten der verbundenen Konten. Suche und Auswahlfelder sind gleich hoch. Zur Erstellung wählst du Plattform und Konto, die Kontoeinrichtung bleibt beim Marktplatz.
- „Heute im Fokus“ zeigt alle vier Aufgaben und kennzeichnet zuverlässig leere Bereiche mit einem grünen Haken.
- Die Marktplatzkarte trennt Umsatz und Verkaufszahl im gewählten Zeitraum von Kontohinweisen und führt direkt zur passenden Übersicht.

## 2026-12-21 - Juna - Camoucat als lizenzfreien Anti-Detect-Browser im Sitzungsimage ergänzen

- Das isolierte Browser-Sitzungsimage enthält jetzt zusätzlich zum bestehenden Chrome das per SHA-256 geprüfte Open-Source-Camoucat-Binary (`v159.0-beta.48`, `camoucat@0.5.12`) mit fester Windows-Geräteidentität je Profil (`/profile/camoucat-identity.json`).
- Bestehende Chrome-Profile (`/profile/Default`) laufen unverändert weiter auf Chrome; neue Profile starten bei `MARKETPLACE_SESSION_ENGINE=camoucat` automatisch mit Camoucat.
- Direkte lesende Vinted-Abrufe über `impit` erkennen jetzt auch Camoucat-/Firefox-Cookie-Datenbanken (`camoucat/cookies.sqlite`) und verwenden dafür den passenden Firefox-TLS-Fingerabdruck.

## 2026-12-21 - Juna - GoLogin für die Cloud-Kontoeinrichtung anbinden

- Der Worker reicht `MARKETPLACE_CLOUD_SETUP_PROVIDER` aus der Konfiguration an die Profileinrichtung weiter, sodass neue Cloud-Vinted-Konten wahlweise mit GoLogin-Windows-Profilen und reservierter IPRoyal-IP eingerichtet werden können.
- Bereits über GoLogin eingerichtete Cloud-Konten lassen sich ohne lokale Chromium-Registry wieder öffnen und beim Löschen sauber über die Cloud-Setup-Bereinigung inklusive IP-Freigabe entfernen.
- Datenbank-Constraint und `marketplace_cloud_setup_update` erlauben jetzt neben streng geprüften Chromium-UUIDs auch externe GoLogin-Profil-IDs; der automatische und administrative IP-Umzug bleibt vorerst auf lokale Chromium-Profile begrenzt.

## 2026-12-21 - Juna - Chromium-Profil-IDs in der Datenbank prüfen

- Die Cloud-Einrichtung prüft die Gruppierung der Chromium-Profil-ID in der Tabelle und bei der Zuordnung nach demselben Muster wie der Worker. Fehlerhafte Bestandswerte werden weder umgeschrieben noch gelöscht.

## 2026-12-21 - Juna - Bestehende Browserprofile und Proxy-Zugangsdaten schützen

- Die externe Profileinrichtung lehnt eine Herabstufung von HTTPS auf HTTP ab und lässt bestehende Profilzuordnungen unangetastet.
- Bei widersprüchlicher Zuordnung bleibt ein möglicherweise gebundenes Profil erhalten. Fehlgeschlagene Löschungen melden einen Bereinigungsfehler ohne vertrauliche Anbieterdetails.

## 2026-12-21 - Juna - Proxy-Zuordnung bei GoLogin absichern

- Der Worker prüft bei eigenen Proxys den bestätigten Host, Port und Proxy-Typ. Die Netzwerkkonfiguration lehnt HTTP-Weiterleitungen ab, damit Zugangsdaten beim vorgesehenen Empfänger bleiben.

## 2026-12-20 - Juna - Vorschau der überarbeiteten Übersicht

- Der neue Verlauf zeigt den Vergleichszeitraum mit Gesamtwert und beim Erkunden einzelne Datenpunkte. Der Filter enthält nur Plattformen mit Verkäufen im Konto.
- Die Verkaufszeilen zeigen Vorschaubild, Kurzansicht des Titels, Datum, Plattform, Versandstatus und Betrag. Die Umsatzanteile nutzen feste Plattformfarben. Das zusätzliche Detaildiagramm entfällt im neuen Design.

## 2026-12-20 - Juna - Übersicht und Navigation im neuen Design

- Die Übersicht zeigt auswählbare Kennzahlen mit Vergleichsverlauf, aktuelle Aufgaben, datierte Verkäufe und die aktivierten Marktplätze. Schnellaktionen stehen unter „Erstellen“ bereit.
- Die Untermenüs verwenden Symbole statt Seitenlinien. Im Kopfbereich öffnet das runde Profilbild das bestehende Benutzermenü. Die klassische Ansicht bleibt erhalten.

## 2026-12-20 - Juna - Fehlende Absenderadresse beim Versandschein erklären

Vinted forderte beim betroffenen Konto zur erstmaligen Angabe einer Adresse auf. Flipbase meldete dafür bisher dieselbe Ursache wie bei einer mehrdeutigen Auswahl. Der Worker erkennt jetzt eine leere Adressliste gesondert und bricht vor der Bestellung ab. Im Chat und unter Verkäufe nennt die Warnung das betroffene Konto und den Weg zur Adresse. Der Hinweis bleibt im Aktionsverlauf lesbar. Keine zusätzliche Abfrage, keine Kontodaten geändert und keinen Versandschein angefordert.

## 2026-12-20 - Juna - Proxy-IPs unter Server & System verwalten

Betreiber sehen in beiden Designs die Kundenbindung, Belegung und Vertragsdaten der IPRoyal-IPs. Die Kundenverwaltung öffnet den gefilterten Bestand. Kostenpflichtige Buchungen und Ersatzbestellungen erfordern einen aktuellen Preis und eine Bestätigung. Beim Wechsel bleiben die bisherige IP und die Profilbindung bis zur Bestätigung durch den Worker erhalten. Gesperrte Konten können nicht verschoben werden. Die Prüfung verwendet simulierte Anbieterantworten und eine isolierte lokale Datenbank.

## 2026-12-20 - Juna - Stammdaten in die Einstellungen verschieben

Im neuen Design stehen die Stammdaten unter „Einstellungen → Daten & Rechtliches“. Der eigene Eintrag in der Bereichsleiste entfällt. Auch beim direkten Aufruf einer Stammdatenseite bleibt das Einstellungsmenü aktiv. Die Menüsuche und die mobile Auswahl verwenden dieselben Ziele. Die klassische Navigation und die Zugriffsrechte bleiben unverändert.

## 2026-12-20 - Juna - Vinted-Verkäufe aus Bestellchats wieder zuordnen

Vinted liefert in Bestellchats eine Zahlungsreferenz statt der bisherigen Transaktionsnummer. Der Cloud-Abgleich prüft die Transaktion gegen Verkäufer, Käufer und beide Gesprächskennungen. Er prüft auch bereits gelesene Verkaufsvorschauen erneut, wenn der Verkauf bisher fehlte. Die Versandaktion prüft die aktuelle Transaktion und die zugehörige Bestellung vor dem Anfordern und Abholen. Die Glocke übernimmt das Artikelfoto aus dem zugehörigen Chat.

Die lesende Prüfung bestätigte einen bezahlten Verkauf mit digitalem und druckbarem Versandschein. Es wurde kein Schein angefordert. Lokale Testfälle decken Abgleich, Chatöffnung, widersprüchliche Zuordnungen und fehlende Bilder ab.

## 2026-12-20 - Juna - Menüs, Ticketfilter und mobile Kopfzeile angleichen

Die Menüsuche findet Einstellungen, Community und Shop auch von anderen Seiten aus und berücksichtigt die jeweilige Rolle. Stammdaten sind direkt in der Bereichsleiste erreichbar. Bei deaktiviertem Shop führt das Symbol zur Demo. Bestand bleibt ausgeblendet.

Die Hilfeseite zeigt Suche und Statusfilter bei vorhandenen Tickets oder gesetzten Filtern, auch ohne Treffer. Beim Designwechsel bleibt ein gezielt geöffnetes Ticket erhalten. Eine automatisch ausgewählte Tabellenzeile verdeckt die Hilfeseite nicht mehr.

Im neuen Design entfällt der doppelte Community-Link im mobilen Kopfbereich. In der klassischen Ansicht liegt der zusätzliche Support-Center-Zugang unter 384 Pixeln im Profilmenü. Die lokale Prüfung umfasste beide Designs mit laufenden Aktionen, Shop-Demo und Teamzugang sowie den Filterwechsel und eingeschränkte Rollen.

## 2026-12-20 - Juna - Cloud-Anmeldungen im Worker vergleichen

Die private Anmeldediagnose fasst Browser, Sitzungsimage, Profilzustand vor dem Start, vorhandene IP-Kennungen, Anbieter und Netznummer je Sitzung zusammen. Sie trennt die Auswahlseiten, Geräteprüfung, abgewiesene Eingaben und sichtbare Sperren. Die Bestätigung der Identität, eine bereits bestehende Anmeldung und der gespeicherte Abschluss der Cloud-Einrichtung bleiben unterscheidbar.

Chromium-Tests mit lokalen Antworten prüfen den Vergleich über die Prozessgrenze, einschließlich fehlgeschlagener Kontoübernahme, Netzwerkfehlern und geschützter Protokollausgabe. Fehlende Messungen werden nicht als fehlerfreier Verlauf gewertet. Keine echten Anmeldungen ausgelöst.

## 2026-12-20 - Juna - Anzeige von Favoritenmeldungen im Browsertest prüfen

Zweimal lieferte Chromium in der CI eine leere Liste offener Systemmeldungen. Der Favoritentest prüft nun wie der Aktualisierungstest das tatsächliche Anzeigeereignis mit Ursprung und Ereignis-ID. Er vergleicht Titel und Artikeltext und prüft weiterhin die Glocke und den Lesestatus. Das Verhalten der App bleibt unverändert. Die drei betroffenen Browserfälle für Desktop und emuliertes Android bestanden lokal.

## 2026-12-20 - Juna - FAQ-Einstieg in der Administration prüfen

Der Browsertest der Kundenverwaltung erwartete noch vier Links unter „Kunden & Vertrieb“. Er prüft jetzt alle fünf Einträge und das Ziel der neuen Support-FAQ. Die drei lokalen Browserfälle für Desktop, Tablet und Handy bestanden.

## 2026-12-20 - Juna - Zwischen bisherigem und neuem Design wechseln

Flipbase öffnet die bisherige Ansicht, bis jemand im Kopfbereich „Neues Design“ wählt. Die Auswahl gilt für diesen Browser und bleibt unabhängig vom hellen oder dunklen Modus erhalten. Bei gesperrtem Browserspeicher funktioniert der Wechsel für den laufenden Aufruf. Navigation, Dashboard, Einstellungen und Community wechseln innerhalb derselben Seite. Die Shop-Verwaltung nutzt in beiden Ansichten die bestehende Adresse unter den Einstellungen.

Im lokalen Browser blieben beim Wechsel die laufende Seite, die URL und eine ungespeicherte Eingabe im Unternehmensformular erhalten. Die FAQ-Migration wurde nach den Änderungen am Hauptzweig in einer frisch aufgebauten Vergleichsdatenbank geprüft. Acht Rechte- und Eingabeprüfungen bestanden.

Der lokale Vorabcheck einschließlich Anwendungsbau war erfolgreich. 74 Browserfälle und sechs weitere mit lokalen Testkonten bestanden. Drei plattformspezifische Prozessprüfungen wurden unter Windows übersprungen. Das Startpaket überschreitet die Warngrenze von 900 kB um 27,05 kB. Die CI steht aus.

## 2026-12-20 - Juna - Postfach-Zähler und Anpassung der Seitenleiste

Die Gruppensymbole nutzen die bunten Farben. Der Vinted-Postfach-Zähler verwendet Flipbase-Gelb und ist bei einer einzelnen Ziffer rund. Die schmale und die breite Seitenleiste merken sich getrennt, ob das Untermenü eingeblendet ist. Beim Aufklappen zeigt der Pfeil nach unten. Die Menüsuche zeigt „Strg + K“ beziehungsweise „⌘ + K“ auf Apple-Geräten.

72 gezielte Tests und 31 Browserfälle bestanden. Dazu kommen Prüfungen mit der lokalen Vorschau in beiden Designs, mit Rundmaß des Postfach-Zählers und dem Wechsel zwischen Handy-, Tablet- und Desktop-Breite. Die Stichprobe mit axe meldete keine Verstöße. Typprüfung, Lint, Format, Shared-UI-Prüfung und optimierter Build bestanden. Die vollständige CI steht aus.

## 2026-12-20 - Juna - Farbvergleich und mobile Navigation

In der lokalen Vorschau schalten „Bunt“ und „Gelb“ die Gruppensymbole im Seitenmenü um. Die Auswahl wird im Browser gespeichert. Der Burger oben links öffnet das bildschirmfüllende Menü mit den Bereichen links und dem jeweiligen Untermenü rechts. Die untere Leiste enthält ausschließlich Schnellziele. Die Suche und die Navigation nutzen die gemeinsame Fokussteuerung für Dialoge. In der unteren Leiste stehen im Vinted-Bereich Übersicht, Postfach, Kleiderschrank und Verkäufe. Im Finanzbereich sind Ausgaben, Steuern & DATEV sowie Auswertungen direkt erreichbar. Die App-Installation ist auch aus dem Einstellungsmenü erreichbar.

90 gezielte Tests und 72 Browserfälle bestanden. Den Farbwechsel in beiden Designs, das Vollbildmenü mit Tastatur und Touch sowie die untere Leiste bei 320 und 390 Pixeln zusätzlich im Browser geprüft. Die Stichproben mit axe meldeten keine Verstöße. Typprüfung, Lint, Format, Shared-UI-Prüfung und optimierter Build bestanden. Die vollständige CI steht aus.

## 2026-12-20 - Juna - Eigener Online-Shop-Bereich und gruppierte Einstellungen

Das Shop-Symbol öffnet den eigenen Bereich mit Übersicht, Shop & Zahlungen und Demo. Der Einstieg für einen pausierten Shop liegt unter Einstellungen. Bestand erscheint bei aktivem Shop in der Warenwirtschaft. Gestaltung und eigene Domain sind als geplant gekennzeichnet. Die Einstellungen nutzen die aufklappbaren Gruppen der Administration mit Unternehmen bei Konto und Rechtliches am Ende. Geteilte Eingabefelder, Auswahllisten, Dialoge und deaktivierte Primäraktionen verwenden kühle Farben. Beim Wechsel auf Tablet-Breite bleibt das Untermenü zunächst eingeklappt.

156 gezielte Tests und 40 Browserfälle bestanden. Dazu zählen das Aktivieren und Pausieren des Shops auf Desktop und Smartphone mit lokaler Datenbank, die Einstellungen, der Shop-Einstieg und die Community- und Support-Oberflächen. Die Stichproben mit axe meldeten keine Verstöße. Typprüfung, Lint, Format, Shared-UI-Prüfung und optimierter Build bestanden. Das Startpaket liegt mit 923,31 kB über der Warnschwelle von 900 kB. Die Änderungen laufen lokal.

## 2026-12-20 - Juna - Shop-Verwaltung und Marktplätze im Dashboard

Bei aktivem Shop führt „Online-Shop“ unter Warenwirtschaft zu den Bestellungen sowie zu Sortiment, Zahlungseinstellungen und Shop-Demo. Die Schaltfläche in der äußeren Leiste öffnet die Demo. Das Dashboard zeigt die sichtbaren Marktplätze unter den Schnellaktionen als Karten oder bei einer Plattform als kompakte Zeile. Sind alle ausgeblendet, entfällt der Abschnitt. Das Seitenpanel nutzt die bestehenden Konto- und Inseratabfragen. Nicht verfügbare Inseratzahlen werden als solche angezeigt. Die Detailübersicht öffnet auf der ausgewählten Plattform.

143 gezielte Tests und 13 Browserfälle zur Navigation, zum Dashboard und zu den Kontextmenüs bestanden. Touch, Tastatur, Hell- und Dunkelmodus sowie die lokale Vorschau mit drei, einem und keinem sichtbaren Marktplatz geprüft. Drei weitere Dashboard-Browserfälle bestanden mit der zur Vorschau passenden Herkunft und einem Nur-Vinted-Testkonto. Die ursprüngliche Einrichtung nutzt Port 4200 und der lokale Kleinanzeigen-Dienst lehnt die Abfrage ohne Freigabe mit 403 ab. Typprüfung, Lint, Format, Shared-UI-Prüfung und optimierter Build bestanden. Der Build meldet 922,28 kB bei einem Startbudget von 900 kB.

## 2026-12-20 - Juna - Mockup für Marktplätze im Dashboard

Ein eigenständiger HTML-Entwurf zeigt die Marktplätze direkt unter den Schnellaktionen. Die Plattformkarten zeigen den Verbindungsstatus, Konten und aktive Inserate. Ein Seitenpanel zeigt Konten und Inserate für die gewählte Plattform. Die HTML-Datei liegt neben der Anwendung und nutzt Beispieldaten.

In Chromium auf Desktop und Smartphone mit Hell- und Dunkelmodus, Tastatur und Touch geprüft. Der Browsercheck deckt die Kontofilter, Dialoge, Links und das direkte Öffnen der HTML-Datei ab. Die automatisierten Barrierefreiheitsprüfungen im Dashboard und in den getesteten Dialogansichten fanden keine Verstöße.

## 2026-12-20 - Juna - Marktplatzübersicht im Flipbase-Menü

„Marktplätze“ steht als direkter Link unter „Übersicht“ im Flipbase-Menü. Der zusätzliche Bereich mit der doppelten Liste der Kontoverbindungen entfällt. Aktivierte Plattformen bleiben in der äußeren Leiste einzeln erreichbar. Beim Online-Shop steht „Demo“ mittig unter dem Namen. Für berechtigte Konten steht „Admin“ hinter „Einstellungen“, auch in der Tastaturreihenfolge.

56 gezielte Tests und fünf Browserfälle bestanden nach Wiederherstellung der zugänglichen Linknamen für Vinted. Die lokale Vorschau wurde außerdem mit Desktop, Tablet, Smartphone und axe in hellen und dunklen Ansichten geprüft. Typprüfung, Lint, Format, Shared-UI-Prüfung und optimierter Build bestanden. Das Startpaket liegt mit 921,80 kB über der Warnschwelle von 900 kB. Keine vollständige CI und keine Veröffentlichung.

## 2026-12-20 - Juna - Support-FAQ verwalten und durchsuchen

Unter Administration → Support-FAQ können Plattform-Admins Fragen und Antworten anlegen, bearbeiten, Kategorien zuweisen und die Position innerhalb einer Kategorie festlegen. Die Hilfeseite und die Verwaltung nutzen dieselbe Liste mit Kategoriefilter und Wortsuche. Die Migration übernimmt die vier bisherigen Fragen. Die lokale Vorschau enthält außerdem ein beim Test angelegtes Beispiel zum Farbschema. Die Datenbank erlaubt angemeldeten Nutzern das Lesen und nur Plattform-Admins das Anlegen und Bearbeiten.

Lokal mit 51 Komponententests, fünf Browserfällen, acht Datenbankprüfungen und dem Abgleich der Migrationen geprüft. Zusätzlich die Speicherung mit lokaler Datenbank, die Suche nach einem Kategorienwechsel und den Fehlerfall auf dem Smartphone einschließlich axe kontrolliert. Der Test für die PostgreSQL-Startprüfung scheiterte beim Aufräumen unter Windows und bestand in einem isolierten Linux-Container. Schema-Registrierung, Typprüfung, Lint, Format und Shared-UI-Prüfung bestanden. Der optimierte Build war erfolgreich, das Startpaket liegt mit 921,83 kB über der Warnschwelle von 900 kB. Keine vollständige CI und keine Veröffentlichung.

## 2026-12-20 - Juna - Getrennte Einstiege für Community und Support

In der lokalen Navigationsvorschau hat der Support einen eigenen Menüpunkt. Die Hilfeseite zeigt vier aufklappbare Fragen, offene und gelöste Tickets sowie den Einstieg ins private Ticketformular. Die Fragen sind auch bei einem Ausfall der Ticketliste verfügbar. Die bisherige Adresse bleibt für verlinkte Unterhaltungen erhalten. Im Desktopmenü stehen die Tickets unter Hilfe & Kontakt und die Direktnachrichten unter Live-Chat. Bugs & Ideen verwendet die gemeinsamen Auswahlfelder für Art, Status und Sortierung. Die Teamansicht behält ihre Bearbeitungsfunktionen.

Die Aktionsübersicht wurde im lokalen Testkonto eingeschaltet. Beispielbeiträge, Nachrichten und Tickets liegen ausschließlich in der isolierten Testdatenbank. Die FAQ sind vorerst im Frontend hinterlegt.

111 gezielte Tests und zwölf Browserfälle bestanden nach Korrektur des Filtertests und des Kontrasts im hellen Design. Zusätzlich mit lokaler Datenbank Ticketanlage, Direktlinks, Direktnachrichten, Filter und die Hilfeseite bei simuliertem Ausfall geprüft. Touch, helle und dunkle Ansicht sowie axe einbezogen. Typprüfung, Lint, Format, Shared-UI-Prüfung und optimierter Build erfolgreich. Das Startpaket liegt mit 921,65 kB über der Warnschwelle von 900 kB. Keine vollständige CI und keine Veröffentlichung.

## 2026-12-20 - Juna - Warenwirtschaft und Finanzen im Flipbase-Menü

Die Flipbase-Übersicht steht direkt über den geöffneten Gruppen Warenwirtschaft und Finanzen. Die Marktplatzübersicht ist in der Bereichsleiste über den Plattformen erreichbar und zeigt die Kontoverbindungen der aktivierten Marktplätze im Seitenmenü. Die bekannten Berechtigungen bleiben erhalten. Tools steht unten bei den Stammdaten. Der bisherige Ideen-Bereich ist innerhalb von Tools und über die Suche erreichbar.

Lokal mit 77 gezielten Tests und acht Browserfällen geprüft, zusätzlich mit Touch, Tastatur und axe in hellen und dunklen Ansichten. Typprüfung, Format, Lint und Shared-UI-Prüfung ohne Fehler. Der optimierte Bau war erfolgreich. Das Startpaket liegt mit 920,96 kB über der Warnschwelle von 900 kB. Keine vollständige CI und keine Veröffentlichung.

## 2026-12-20 - Juna - Eigene Seitenmenüs für Einstellungen und Community

Einstellungen und Community & Support übergeben ihre jeweils verfügbaren Einträge und die aktive Seite an die linke Navigation. Die Suche findet auch die Einträge des geöffneten Bereichs. Bei ausgeklapptem Desktopmenü entfallen die doppelten Links im Inhalt. Bei eingeklapptem Menü und auf dem Smartphone bleiben die Bereichsauswahl und die Community-Tabs verfügbar. Die Team- und Administrationsansichten behalten ihre Navigation.

In der lokalen Vorschau mit 62 gezielten Tests und 13 Browserfällen geprüft, zusätzlich mit Touch auf Tablet und kleinem Smartphone sowie mit axe im Browser. Typprüfung, Lint, Format und Shared-UI-Prüfung ohne Fehler. Der optimierte Bau war erfolgreich. Das Startpaket liegt mit 920,79 kB weiterhin über der Warnschwelle von 900 kB. Keine vollständige CI und keine Veröffentlichung.

## 2026-12-20 - Juna - Direkte Zugänge in der lokalen Navigation

Einstellungen und Community & Support liegen am Desktop in der linken Bereichsleiste. Ungelesene Privatnachrichten werden dort angezeigt, auf dem Smartphone weiterhin in der Kopfzeile. Die aktive Fläche kommt ohne gelben Rand aus. Unter Flipbase stehen die Stammdaten separat unten. Inhaber erreichen „Tarife entdecken“ aus jedem Bereich, auch bei eingeklapptem Menü. Die Shop-Demo wechselt bei aktivem Shop von „Ideen“ zu den Marktplätzen.

Tools startet eingeklappt. Unter Vinted fasst „Feed-Bot“ Feed und Favoriten zusammen. Das Postfach schaltet bei wenig Platz neben dem Menü auf eine einzelne Spalte mit Rückweg zur Gesprächsliste um.

Lokal mit Beispieldaten auf Port 4277 geprüft. 171 gezielte Tests und 20 Browserfälle bestanden, einschließlich Hell- und Dunkelmodus, Touch, 200 % Zoom und axe im Browser. Typprüfung, Lint, Format und Shared-UI-Prüfung ohne Fehler. Der optimierte Bau war erfolgreich mit einer Warnung zum Startpaket von 920,97 kB bei 900 kB Warnschwelle. Keine vollständige CI und keine realen Marktplatzaktionen.

## 2026-12-20 - Juna - Lokale Vorschau der zweistufigen Navigation

Die Bereichsleiste bleibt beim Wechsel zwischen Flipbase, Finanzen, Marktplätzen und Administration sichtbar. Das Seitenmenü bündelt Aufgaben in aufklappbaren Gruppen. Die Suche mit Strg+K verwendet dieselben Rollen und Marktplatzeinstellungen. Die Admin-Detailseiten für Systemzustand und Systemprompts stehen im Inhaltsbereich. Die Verwaltungsoberfläche verwendet die neuen Kontraste im hellen und dunklen Design.

Nur lokal auf dem Zweig juna/navigation-preview. Die Vorschau läuft auf Port 4277 mit eigener Supabase auf Port 55671, Beispieldaten und abgeschaltetem Marktplatz-Worker. Keine produktiven Konten oder Aktionen.

Geprüft mit 70 gezielten Tests, acht Browserfällen, Bedienung mit Tastatur und Touch, axe, Typprüfung, Lint, Shared-UI-Prüfung und optimiertem Angular-Bau. Das Startpaket liegt mit 921,18 kB über der 900-kB-Warnschwelle. Die vollständige CI und reale Marktplatzaktionen waren nicht Teil des lokalen Tests.

## 2026-12-20 - Juna - Vinted-Favoriten beim Push sofort in der Glocke aktualisieren

Ein offener Flipbase-Tab erhielt beim Anzeigen einer Systemmeldung keinen eigenen Hinweis. Wenn der Echtzeitabruf ausblieb, erschien die bereits gespeicherte Favoritenmeldung erst beim nächsten Abruf. Der Service Worker meldet den Favoriten-Push jetzt mit der Konto-ID an offene Tabs. Die Glocke lädt die gespeicherten Meldungen für das aktuelle oder ein zugängliches Teamkonto neu.

Beim Vinted-Abgleich konnte selbst eine leere Antwort alle Meldungen eines Zeitraums ausblenden. Jetzt ersetzt eine Einzelmeldung nur den zugehörigen Artikel aus dem passenden Beobachtungszeitraum. Der Abgleich berücksichtigt die letzten 30 Minuten und übernimmt den Lesestatus. Ungelesene Einträge sind in beiden Designs zusätzlich zum Punkt hellblau hinterlegt.

Mit abgefangenen Backend-Antworten und einem Test-Push an Chromium geprüft. Vor der Korrektur erschien der Schneeanzug in der Systemmeldung, der Glockenzähler blieb leer. Danach erschien die Meldung im offenen Tab ohne Neuladen und der Zähler stieg auf eins. Die lokale Datenbankprüfung umfasst leere Antworten, teilweise und verspätet gelieferte Einzelmeldungen sowie einen späteren Anstieg beim selben Artikel.

## 2026-12-20 - Juna - Wechsel von der Registrierung zur Anmeldung ermöglichen

Nach dem Cookie-Dialog wechselte die manuelle Cloud-Einrichtung auf `/member/register/select_type`. Dort zeigte Vinted „Einloggen“ als Schaltfläche an. Bei HTTP 403 auf die private Kontoabfrage verwarf Flipbase den Klick. Der Worker erkennt nun auf den beiden Auswahlseiten die jeweils passenden sichtbaren Schaltflächen für den Wechsel und die E-Mail-Option. Die Prüfung der Berechtigung und die separate Bestätigung der Identität bleiben bestehen.

Den abgewiesenen Klick in Chromium nachgestellt und mit lokalen Testantworten über die Eingabeschnittstelle bis zum E-Mail-Formular geprüft. Die Registrierungsauswahl wurde in der laufenden Sitzung nur lesend geprüft. Der folgende Anmeldeschritt wurde simuliert.

## 2026-12-20 - Juna - Ersten Klick bei der manuellen Cloud-Anmeldung reparieren

Auf der öffentlichen Vinted-Startseite war der Anmeldelink sichtbar, während die private Kontoabfrage HTTP 403 lieferte. Dadurch verwarf der Worker bereits den Klick auf den nachträglich eingeblendeten Cookie-Banner. Für die manuelle Einrichtung unterscheidet der Worker diese Antwort jetzt von einer Störung. Eine Bedienung erfordert in diesem Fall eine bekannte öffentliche Seite mit sichtbaren Anmeldeelementen. Ein Cookie-Banner allein reicht nicht aus. Die Kontoauskunft bleibt verweigert und bestätigt keine Identität.

Mit abgefangenen Antworten und Chromium den Fehler vor der Korrektur reproduziert. Danach ließen sich Banner und Anmeldung über die Eingabeschnittstelle bedienen. Bei bestätigter Anmeldung, sichtbarer Sperre und Serverfehlern wurden die Testeingaben abgewiesen. Die Produktionssitzung wurde nur lesend geprüft. Keine echte Anmeldung oder Eingabe ausgelöst.

## 2026-12-20 - Juna - Neue Vinted-Inserate im Kleiderschrank verfolgen

Sofortaufträge führten erst zu den Entwürfen. Während Vinteds Prüfung landete die Karte am Ende des Kleiderschranks. Danach ersetzte der Veröffentlichungsstatus den Artikelzustand und beide Zähler blieben leer.

Der Kleiderschrank zeigt laufende Sofortaufträge zuerst und übernimmt anschließend die bestätigte Karte mit Zustand und zwei Startwerten von 0. Der bestätigte Eingang bestimmt während der Prüfung nur die Sortierung. Die Arbeitskopie bleibt bis zur aktiven Veröffentlichung in den Entwürfen sichtbar, auch bei Abbruch oder Fehler.

Die lokalen Tests prüfen Reihenfolge, Seitenwechsel, erneutes Laden, Fehlerfall und direkte Bestätigung mit Testdaten. Kein echtes Inserat angelegt.

## 2026-12-20 - Juna - Doppelte Kontoprüfungen bei manueller Cloud-Anmeldung reduzieren

Während der Cloud-Einrichtung kann der Browser eine bestätigte Gastansicht für weitere Eingaben auf derselben Seite nutzen. Sobald eine Eingabe die Anmeldung abschließen könnte, der Browser kommuniziert oder sich die Seite ändert, verfällt die Freigabe. Die Prüfung der Flipbase-Berechtigung bleibt für jede Eingabe bestehen. Bei sichtbarer Sperre, unklarer Kontoantwort oder bereits bestätigter Einrichtung lehnt Flipbase weitere Eingaben ab. Die endgültige Identitätsprüfung bleibt unverändert.

Mit abgefangenen Anfragen und Chromium geprüft. Text, Tab und Klick auf einer unveränderten Anmeldeseite führten zu einer statt drei Kontoabfragen. Ein weiterer Klick nach erfolgreicher Anmeldung wurde trotz stehen gebliebenem Formular abgewiesen. Keine echte Anmeldung ausgelöst. Die Zahl der Anfragen im Livebetrieb hängt von der Aktivität der Seite ab.

## 2026-12-20 - Juna - Kontoprüfungen bei manueller Cloud-Anmeldung untersucht

Bei einer neuen Cloud-Einrichtung prüft der Worker vor weitergeleiteten Eingaben, ob das Konto schon angemeldet ist. Ein gesendeter Textblock, die Tab-Taste und ein Klick verursachten auf der nachgestellten Anmeldeseite je eine Kontoprüfung bei Vinted. Bildabrufe und die Eingabe in einer normalen Sitzung ohne Einrichtung lösten keine solche Anfrage aus. Eine bestätigte Identität stoppte den nächsten Klick trotz sichtbarem Formular. Bei einer nicht verfügbaren Kontoantwort oder einer sichtbaren Sitzungssperre wurde er noch weitergeleitet.

Mit abgefangenen Anfragen in Chromium und nachgestellter Desktopsteuerung geprüft. 28 bestehende Tests der Cloud-Einrichtung und Anmeldediagnose bestanden. Keine echte Anmeldung oder Änderung am Anmeldeablauf. Ein Zusammenhang zwischen den Kontoprüfungen und der Sperre ist nicht nachgewiesen.

## 2026-12-20 - Juna - Vinted-Inserate nach der Veröffentlichung direkt nachprüfen

Beim untersuchten Inserat meldete Vinted nach 55 Sekunden zunächst eine laufende Prüfung. Die erste Nachprüfung wartete eine Minute und lieferte über Chrome keinen eindeutigen Status. Erst der direkte Kontoabgleich zeigte das Inserat nach insgesamt 4 Minuten und 16 Sekunden als aktiv. Eine weitere Browserprüfung lief sogar danach noch.

Die erste Nachprüfung ist nun sofort fällig und nutzt wie der Abgleich die eigene Konto-IP und den Kleiderschrank. Sie prüft Konto, Inseratnummer und Titel, ohne Nachrichten oder andere Kontobereiche zu laden. Auch Chrome nutzt zuerst den Kleiderschrank. Bleibt die Veröffentlichung offen, werden zwei weitere Prüfungen frühestens nach 5 und 15 Sekunden fällig. Bereits aktualisierte Karten brauchen keinen erneuten Vinted-Abruf. Bei Drosselung, Anmeldebedarf oder einer Sicherheitsprüfung entfallen schnelle Folgeaufträge.

Produktionsablauf nur lesend untersucht. Lokal mit nachgestellten Vinted-Antworten, Chromium und einer isolierten Datenbank geprüft. Die Dauer mit einem neuen echten Inserat ist noch offen.

## 2026-12-20 - Juna - Vinted-Anmeldungen in der Cloud nachvollziehen

Manuelle und automatische Anmeldungen erhalten eine gemeinsame Kennung je Browsersitzung. Der Worker erfasst Browseranbieter, Version, Anmeldeweg und die sichtbaren Prüfzustände getrennt. Bei Chromium vergleicht eine asynchrone Stichprobe über den verwendeten Proxy den Ausgang mit der konfigurierten IP. Nur der Betreiber kann die Bestandskennungen in der Kundeneinzelabfrage den Adressen zuordnen. Die Messung belegt weder die von Vinted gesehene Adresse noch den Sperrgrund.

Offline mit synthetischen Konten, abgefangenen Browserseiten und nachgestellten IP-Antworten geprüft. Die Prüfung umfasst die manuelle Geräteprüfung mit anschließender Sperre, einen automatischen Vorabstopp und die Sperre nach einmaligem Absenden. Keine echten Anmeldungen oder IP-Käufe ausgelöst.

## 2026-12-20 - Juna - IP-Zuordnung beim vierten Cloud-Konto nachvollzogen

Im passenden Bestand war die erste aktive IP voll und die zweite die einzige verfügbare eigene IP. Beim manuellen Versuch gab es keinen Nachkauf. Die Belegung vor der Umstellung auf mehrere Plätze je IP spricht für eine frühere Nutzung der heute freien IP. Nach der Bereinigung fehlt die direkte Verknüpfung zum abgebrochenen Versuch. Weder der tatsächliche Netzwerkausgang noch der Grund der Sperre sind damit nachgewiesen.

Das zusätzliche Tagesarchiv des Workers enthält für die vermutete Vergleichssitzung am 15.12. Start und Ende, aber keinen automatischen Absendeversuch. Beide Fälle lassen sich daher nicht als gesicherter Vergleich zwischen manueller und automatischer Anmeldung verwenden. Geprüft wurden Buchungen, Zuordnungsregeln und technische Ereignisse. Keine Konten, Netzwerke oder Dienste geändert.

## 2026-12-20 - Juna - Manuelle Sperre mit abgeschlossener Cloud-Einrichtung verglichen

Eine abgeschlossene Einrichtung vom 15.12. passt zur ungefähren Kontobezeichnung. Die Zuordnung zum Kollegen bleibt unbestätigt. Beide Sitzungen verwendeten den eigenen Chromium-Betrieb. Der produktive Dienst verlangt für diese Einrichtungen eine geprüfte deutsche Dedicated-ISP-IP. Die konkrete Zuordnung der abgebrochenen Einrichtung ist nicht mehr gespeichert. Der manuelle Versuch endete nach rund 111 Sekunden mit regulärem Browserstopp.

Der Vergleichsfall liegt vor den Änderungen an der automatischen Eingabe vom 15. und 19.12. Die damalige Eingabeart ist nicht mehr nachweisbar. Zwei spätere Einrichtungen ab dem 16.12. wurden ebenfalls abgeschlossen. Für den aktuellen Worker-Stand fehlt in den erhaltenen Daten ein erfolgreicher Vergleichsfall. Produktionsdaten lesend und ohne Browserinhalte geprüft. Der Sperrgrund bleibt offen.

## 2026-12-20 - Juna - Manuelle Anmeldung in der Flipbase-Cloud abgeglichen

Für die um 01:50:43 Uhr MEZ geöffnete Sitzung bestätigte die aktive Profilzuordnung direkt den eigenen Chrome-Container. Bis 01:52:27 Uhr protokollierte der Worker keinen automatischen Anmeldeversuch. Der Nutzer sah nach seinem manuellen Klick auf „Anmelden“ zuerst die Geräteprüfung und danach „Deine Sitzung wurde blockiert“. Diese Reihenfolge stammt aus seiner Beobachtung. Die automatische Formulareingabe ist damit keine notwendige Voraussetzung für die Sperre. Ursache und Bezug zum früheren Profil bleiben offen.

## 2026-12-20 - Juna - Aktuelle Vinted-Anmeldediagnose im laufenden Worker geprüft

Seit dem Containerstart am 19.12. um 20:37 Uhr MEZ bis zur Prüfung am 20.12. um 01:41 Uhr gab es einen protokollierten Anmeldeversuch. Am 20.12. um 00:02:03,835 Uhr begann der einzige Absendeversuch. Um 00:02:04,954 Uhr meldete die Formularprüfung erstmals eine sichtbare Prüfung oder Sperre. Die spätere Kontoprüfung bestätigte diesen Zustand. Der konkrete Typ und der Empfang der Anfrage bei Vinted bleiben offen.

Die einzige aktive Browsersitzung beim Absenden, der zeitgleiche Cloud-Einrichtungsdialog und die produktive Profilzuordnung sprechen für den eigenen Chrome-Container. Der Sitzungseintrag fehlt im aktuellen Datenbestand. Die Diagnose enthält weder Anbieter noch Sitzungsreferenz. Die Zuordnung ist daher indirekt. Worker-, System- und Proxyprotokolle, laufenden Programmstand und Sitzungsdaten nur lesend geprüft. Keine neue Anmeldung ausgelöst.

Der Abgleich mit der Oberfläche erklärt die Reihenfolge. Beim automatischen Login startet der Browser im Hintergrund. Bei einer sichtbaren Prüfung lädt Flipbase das erste Browserbild. Der berichtete Wechsel von der Prüfung zur Blockmeldung innerhalb der Vorschau ist im Protokoll nicht getrennt erfasst.

## 2026-12-20 - Juna - Empfehlungen zu Vinted-Anmeldesperren geprüft

Im Chromium-Betrieb nutzen neue Cloudkonten eigene Chrome-Profile mit einer zugeordneten Cloud-IP. Die GoLogin-Vorgaben für neue Profile gelten dort nicht. Beide Browserwege laden die Vinted-Startseite vor der Anmeldung. Die früher dokumentierte Prüfung nach dem Absenden erklärt keine Sperre beim ersten Seitenaufruf.

94 gezielte Tests bestanden. Ein zusätzlicher Offline-Versuch mit drei Überschriften zeigte, dass der Worker „VPN/Bot deaktivieren“ allein nicht erkennt und eine blockierte Sitzung und eine lösbare Prüfung gleich meldet. Der vollständige Seiteninhalt und der Browserweg der aktuell gemeldeten Fälle bleiben offen. Keine Änderung am Worker und kein Zugriff auf Kundenkonten oder laufende Systeme.

## 2026-12-19 - Juna - Neue Vinted-Inserate sofort im Kleiderschrank bestätigen

Nach dem Absenden öffnete der Worker weitere Vinted-Seiten, um das Inserat zu bestätigen. Fehlte die Speicherantwort, wartete er bis zum Zeitlimit und überließ die Klärung dem gesamten Kontoabgleich. Beim Relist 195 stand das neue Inserat aber schon zwei Sekunden nach Auftragsende im Kleiderschrank.

Jetzt liest der Worker direkt nach dem Absenden in der offenen Sitzung die Inserate im eigenen Kleiderschrank. Die Fotokennungen dieses Versuchs, Titel und Preis müssen genau zu einem offenen eigenen Inserat passen. Erscheint es verzögert, fragt er einige Sekunden nach; eine Ablehnung durch Vinted beendet die Suche sofort. Ohne Treffer gelten die bisherigen Prüfungen und der Kontoabgleich weiter. Nach der Weiterleitung wartet er nicht mehr bis zum Zeitlimit auf die Speicherantwort.

Geprüft mit nachgestellten Vinted-Antworten in Chromium und den Worker-Tests. Eine Messung mit einem echten Inserat steht aus.

## 2026-12-19 - Juna - Vinted-Löschen ohne Artikelseite, hängende Inserataufträge enden mit ihrem Schritt

Auf zwei Kundenkonten hat bisher kein Relist geklappt. Lesend auf dem Server gemessen: Zehn Aufträge liefen bis zum Sitzungsende nach zehn Minuten und belegten so lange den Chrome-Platz. Auch das normale Löschen hing auf einem dieser Konten, auf anderen dauert es 12 Sekunden. Die Meldung „Vinted-Konto konnte nicht geprüft werden“ entstand nur, weil nach dem Sitzungsende jede Freigabe scheitert. Welcher Aufruf auf der Artikelseite hängt, ist nicht belegt; die Entkopplung der Diagnose vom 16.12. hat es nicht behoben.

Das Löschen läuft jetzt über die bereits geöffnete Verkaufsmaske. Besitz, Entwurf, Verkauf und Reservierung belegt der eigene Kleiderschrank. Die Artikelseite dient nur noch als Ausweichweg über die Knöpfe, wenn Vinted den direkten Aufruf eindeutig ablehnt oder die Sitzungskennung fehlt. Jeder Schritt beim Löschen hat eine Zeitgrenze. Ein Inserat- oder Relistversuch ohne Fortschritt endet nach 90 Sekunden mit dem tatsächlich hängenden Schritt und schreibt danach nichts mehr. Endet die Sitzung doch, heißt die Meldung „Zeitlimit für den Vinted-Auftrag erreicht“. Ein unbestätigtes Löschen nennt jetzt ebenfalls seinen Schritt.

Ein einzelner Verbindungsabbruch beim Laden der Favoritenmeldungen kommt nicht mehr ins Fehlerprotokoll; erst der zweite in Folge wird gemeldet.

Ein Relist auf „#2 Flipbase“ blieb unbestätigt, obwohl das neue Inserat online und eingelesen war: Alle Fotos, Titel, Text und Preis stimmten, nur die Größe stand im Auftrag als „M“ und im Kontoabruf als „M / 38 / 10“. Fehlt die Größen-ID, genügt jetzt eine der angezeigten Ländergrößen. Warum der Worker die Speicherantwort nicht gesehen hat, ist offen.

Geprüft mit künstlichen Vinted-Antworten in Chromium, den Worker-Tests und den Datenbanktests zum Relist. Ein echter Relist auf den betroffenen Konten steht aus.

## 2026-12-19 - Juna - Direkte Vinted-Abrufe haben eigene Plätze neben Chrome

Alle Aufträge teilten sich bisher einen einzigen Platz, auch Abgleiche und geöffnete Chats, die gar keinen Browser brauchen. Lief gerade ein längerer Chrome-Auftrag, wartete jeder Chat auf dessen Ende.

Abgleiche und geöffnete Chats haben jetzt vier eigene Plätze (`max_direct_reads`). Die Zahl der Chrome-Plätze bleibt unverändert. Geöffnete Chats kommen vor wartenden Abgleichen an die Reihe, überholen aber keine früher angenommene Änderung am selben Konto.

Je IP läuft immer nur ein Konto, auch zwischen direkten Abrufen und Chrome. Während eines IP-Wechsels gelten beide Adressen als belegt. Konten ohne hinterlegte IP teilen sich die Serveradresse und laufen weiter nur mit Chrome.

Muss Chrome einen direkten Abruf übernehmen, fordert der Auftrag erst den Chrome-Platz an und wartet. Frei gewordene Plätze gehen in der Reihenfolge der Anforderung weiter, neue Chrome-Aufträge ziehen nicht vorbei. Solange jemand wartet, beginnt kein weiterer planmäßiger Abgleich, damit sich bei einer Ablehnung durch Vinted keine Abgleiche vor Nutzeraktionen stauen. Nach fünf Minuten ohne Platz endet der Auftrag mit einem Fehler, und das Profil wird freigegeben.

Die Migration muss vor dem neuen Worker laufen. Der bisherige Worker arbeitet mit der neuen Datenbank unverändert weiter, weil er nur einen Auftrag gleichzeitig annimmt.

## 2026-12-19 - Juna - Geöffnete Chats starten sofort statt mit dem nächsten Takt

Nach der Umstellung auf direktes Lesen dauerte der erste echte Chatabruf nur noch 1,4 Sekunden, wartete davor aber 10,7 Sekunden. Der Worker war in dieser Zeit frei. Er sah nur alle 15 Sekunden nach neuen Aufträgen; sofort geweckt wurde er bisher allein beim Bearbeiten eines Inserats.

Jetzt weckt jede über die Worker-Schnittstelle angenommene Kontoaktion den Worker, also auch ein geöffneter Chat. Geht ein Auftrag ein, während gerade eine Abholung läuft, folgt direkt danach eine weitere. Der regelmäßige Takt bleibt als Absicherung.

Die Zahl der Arbeitsplätze bleibt bei einem. Läuft bereits ein Auftrag, wartet der Chat weiter auf dessen Ende.

## 2026-12-19 - Juna - Chats werden direkt gelesen, schnelles Wechseln stapelt keine Abrufe

Beim Öffnen eines Vinted-Chats startete der Server bisher jedes Mal Chrome. Der Auftrag beginnt jetzt wie der Abgleich ohne Browser. Chrome übernimmt weiterhin, wenn Vinted ablehnt oder die Anmeldung bald abläuft. Nachrichten, Bilder und Angebote sendet unverändert Chrome.

Schon bisher lief je Ansicht nur ein Abruf, der neue Chat musste aber auf das Ende des alten warten. Jetzt gilt: Abgerufen wird nur ein Chat, der 300 ms ausgewählt bleibt. Ein in den letzten 15 Sekunden gelesener Chat wird beim Zurückwechseln nicht erneut abgerufen. Ein Wechsel beendet das Warten auf den vorherigen Chat, und ein neuer Auftrag ersetzt per Trigger die noch wartenden Chatabrufe derselben Person, auch bei anderen Konten. Laufende Abrufe werden nicht hart abgebrochen: Sie dauern nur kurz, und ihr Ergebnis wird gespeichert.

„Vinted-Abrufe“ zeigt geöffnete Chats mit dem Anlass „Chat geöffnet“. Sie zählen mit, verändern aber weder die mittlere Dauer der Abgleiche noch die Kontokarten.

## 2026-12-19 - Juna - Vinted-Anmeldung verliert keine Umlaute mehr, Vinted-Abrufe laufen live

Beim Eintippen der Vinted-Zugangsdaten ging gelegentlich ein Zeichen verloren. Betroffen waren nur Zeichen, die auf der eingestellten US-Tastatur fehlen: `xdotool` belegt dafür kurz eine freie Taste um, und ein ausgelasteter Chrome verpasst den Anschlag. Das hielt auch Auslieferungen auf. Die Cloud-Sitzung verwendet jetzt die deutsche Tastaturbelegung. Seltene fremde Buchstaben können weiter verloren gehen, deshalb tippt Flipbase ein abweichendes Feld bis zu dreimal statt einmal neu. Abgesendet wird weiterhin erst nach geprüften Feldern und höchstens einmal.

Gemessen im Sitzungsabbild mit zwei Kernen unter Last, je 100 Eingaben: mit US-Belegung 5 fehlerhafte Eingaben bei Umlauten, ß, € und Sonderzeichen, mit deutscher Belegung keine. Bei seltenen fremden Buchstaben sank die Zahl von 15 auf 5.

Die Administrationsseite „Vinted-Abrufe“ aktualisiert sich selbst. Neue Läufe lösen einen Hinweis ohne Messwerte aus, die Seite liest danach mit eigener Rechteprüfung nach. Zusätzlich gleicht sie jede Minute ab. „vor 12 Sek.“ zählt sekündlich weiter, und oben stehen Live-Status und letzter Stand wie in der Übersicht.

Auf Wunsch des Nutzers ist die Seite nach seinem gewählten Entwurf neu aufgebaut. „Leitstand“ zeigt vier Kennzahlen, den Verlauf über die Zeit und den Vergleich beider Wege, Blockaden nur bei Bedarf. „Konten“ zeigt je Konto die Restzeit bis zum nächsten Abgleich, laufende Aufträge und die letzten Läufe; Auffälliges steht vorn, ein Klick filtert die Liste. „Zeitachse“ zeigt alle Läufe der letzten Stunde je Konto mit ihren Einzelabrufen. Der planmäßige Wechsel zu Chrome bei bald ablaufender Anmeldung zählt dabei nicht als Problem. Solange ein Abgleich ansteht, liest die Seite den Kontostand alle drei Sekunden; am Ablauf der Abgleiche selbst ändert sich nichts.

## 2026-12-19 - Juna - Alle Vinted-Konten gleichen zuerst ohne Chrome ab

Der direkte Abgleich war auf zwei Konten begrenzt. Vom 18.12. abends bis zum 19.12. mittags liefen dort 170 von 196 Abgleichen direkt, keiner wurde von Vinted abgelehnt. Die übrigen 26 übernahm Chrome, weil die Anmeldung bald ablief.

Auf Wunsch des Nutzers gilt der Weg jetzt für alle Konten. Die Freigabeliste `MARKETPLACE_DIRECT_SYNC_CONNECTIONS` ist entfernt; ein noch gesetzter Wert hat keine Wirkung. Die Schutzregeln bleiben: Chrome übernimmt bei Ablehnung oder bald ablaufender Anmeldung, nur Chrome erneuert die Anmeldung, und nach vier Blockaden in Folge setzt der direkte Weg zwei Abgleiche aus. Inserate, Nachrichten und alle anderen Aktionen laufen unverändert über Chrome.

Einzelheiten eines Inserats, etwa Beschreibung und Merkmale, liest weiter nur Chrome. Sie werden dadurch nur noch bei dessen Läufen aufgefrischt, etwa stündlich je Konto.

Fünf Dateien des direkten Wegs trugen „Browser“ oder „Chromium“ im Namen, obwohl dabei kein Browser läuft, oder waren zu allgemein benannt. Sie heißen jetzt nach ihrer Aufgabe, zum Beispiel `vinted-direct-request.ts`. Am Verhalten ändert das nichts.

Geprüft: alle Tests des Marketplace-Workers, Typen und Bau.

## 2026-12-20 - Juna - Antwortgröße beim Einlesen begrenzen

Der Worker bricht Antworten über 3 MiB beim Lesen ab. Fehler beim Einrichten des Clients und abgebrochene Übertragungen geben weder interne Fehlerdetails noch Teilinhalte zurück. Die Tests verwenden einen lokalen HTTP-Server und künstliche Daten.

## 2026-12-19 - Juna - Browsertests für gepufferte Einkäufe vertragen erneutes Senden

Der Job „Production PWA“ schlug am 17., 18. und 19.12. an derselben Stelle fehl. Der Test erwartete nach einer verlorenen Antwort genau eine Speicheranfrage. Flipbase sendet den offenen Versuch aber erneut, sobald eine Zugangsprüfung zurückkommt. In der Aufzeichnung lagen 26 Millisekunden dazwischen, beide Anfragen hatten denselben Inhalt. An der Anwendung war nichts falsch.

Drei Fälle lassen jetzt jede Anfrage scheitern, bis der Test die Antwort freigibt, und erlauben davor beliebig viele Wiederholungen. Sie prüfen weiter, dass alle Anfragen denselben Auftrag enthalten, nur ein Einkauf entsteht und nach der Bestätigung nichts mehr gesendet wird. Im Fall mit zwei Fenstern darf nur das zweite Fenster bestätigen.

Geprüft: Mit absichtlich ausgelöstem Nachsenden scheitern die beiden Fälle mit zwei Fenstern in der alten Fassung und bestehen in der neuen (Chromium). WebKit läuft in der CI.

## 2026-12-19 - Juna - Neues Glockenfenster mit Filtern, ohne Sprünge und ohne bestätigte Inserate

Bei offener Glocke verschwanden Einträge kurz und kamen wieder. Alle 30 Sekunden prüft Flipbase die Kontozugänge. Danach lud die Glocke die Teammeldungen und Einladungen neu und zeigte bis zur Antwort eine leere Liste; ältere Meldungen rückten solange nach. Der letzte geladene Stand bleibt jetzt stehen, bis der neue da ist, auch nach einem Ladefehler. Beim Wechsel der angemeldeten Person wird er verworfen.

Beim Klick auf eine Meldung blieb das Fenster offen, bis die Meldung gespeichert, die Liste neu geladen und das Konto gewechselt war. Dabei tauchten kurz andere Meldungen auf. Das Fenster schließt jetzt sofort.

„Inserat bestätigt“ und „Inserat prüfen“ erzeugen keine Meldung mehr. Den Stand zeigen die laufenden Aktionen. Frühere Meldungen dieser Art sind ausgeblendet, aber nicht gelöscht. Fehlgeschlagene Inserate werden weiter gemeldet; die Einstellung heißt jetzt „Fehlgeschlagene Inserate“.

Das Fenster ist nach dem freigegebenen Entwurf neu aufgebaut. Oben lässt es sich nach Art, Konto und „Ungelesen“ filtern; die Auswahl zeigt je Art die Zahl der ungelesenen Meldungen. Die Liste ist nach Tagen gegliedert, jede Meldung trägt ein Symbol ihrer Art und das kleine Marktplatz-Logo. „Benachrichtigungen einstellen“ steht als schmaler Fuß unter der Liste. Gefiltert wird vor der Grenze von 50 Einträgen, damit viele Favoriten ältere Verkäufe nicht verdrängen. Verkaufs- und Versandstände aus Vinted-Gesprächen zählen zu „Verkäufe“.

„Gelesen“ und Leeren wirken bei gewählter Art oder gewähltem Konto nur auf diese Auswahl. „Ungelesen“ ändert nur die Ansicht; Leeren entfernt auch die ausgeblendeten gelesenen Meldungen der Auswahl.

Geprüft: Zwei neue Komponententests stellten das Springen und das offene Fenster mit der alten Fassung nach und bestehen jetzt. Der SQL-Test für Teamkonten besteht mit der neuen Funktion und schlägt mit der alten fehl. Weitere Tests decken Filter, Tagesgruppen, Zuordnung und die begrenzten Aktionen ab. 30 betroffene Browserfälle bestanden; das Fenster wurde in 1440, 390 und 320 Pixeln sowie hell und dunkel angesehen.

## 2026-12-19 - Juna - Vinted-Konten gehören dem Arbeitsbereich, Zielkonto wird bewusst gewählt

Mehrere Abläufe hingen noch an der Person, die sie ausgelöst hatte. Ein online gestelltes Inserat eines Mitarbeiters blieb auf „Wird geprüft“, weil die Bestätigung über die Fotos die Verwalterrechte des Auftraggebers verlangte. Chats, die Mitarbeiter öffneten, wurden abgerufen, aber nie gespeichert. Nachrichten und offene Foto-Uploads konnte nur ihr Urheber erneut senden oder verwerfen. Freigaben galten für weitere Verwalter nicht.

Inhaber, Verwalter und Verkäufer arbeiten jetzt gleichberechtigt am selben Konto. Verkäufer dürfen auch den Abgleich starten; er läuft wie der Zeitplan über den Inhaber. Zeitplan, Verbindung und Abo verwaltet weiter nur, wer das bisher durfte. Konten über die Erweiterung bleiben an den freigegebenen Browser gebunden. Wer ein Inserat erstellt hat, bleibt am Auftrag vermerkt.

Beim neuen Inserat übernahm die Maske still das zuletzt geöffnete Konto, auch unter „Alle Konten“. So kann ein Artikel auf dem falschen Konto landen. Das Zielkonto ist jetzt leer und muss gewählt werden. Gibt es nur ein Vinted-Konto, ist es das Ziel und das Auswahlfeld entfällt. Relist, Kopie und die Auswahl im Dialog der Marktplatz-Übersicht behalten ihr Konto.

Die Codeliste der Vinted-Sperren enthält zwei neu beobachtete Merkmale.

Geprüft: Neuer SQL-Test mit Inhaber, Verwalter, Verkäufer, Buchhaltung und Fremden; fünf Gegenproben mit den alten Funktionen schlagen wie erwartet fehl. Vollständige SQL-Suite (195 Dateien, 7.480 Prüfungen), alle Anwendungstests und der Bau bestanden. Neue Komponententests und angepasste Browserfälle prüfen ein und mehrere Konten.

## 2026-12-19 - Juna - Inserate von Mitarbeitern blockieren den Kontoabgleich nicht mehr

Bestätigt Vinted ein neues Inserat nicht, legt Flipbase einen Kontoabruf zur Kontrolle an. Bei Inseraten von Mitarbeitern lief dieser Abruf auf deren Namen. Mitarbeiter dürfen seit den Teamkonten inserieren, aber keinen Kontoabruf starten. Der Worker übersprang den Auftrag deshalb dauerhaft. Weil je Konto nur ein Abruf warten darf, stand danach der ganze Abgleich still, auch der Knopf „Synchronisieren“, und das Inserat blieb auf „Wird geprüft“. Im Betrieb waren am 18.12. zwei Konten betroffen.

Kontoabrufe laufen jetzt immer über den Inhaber, dem die Marktplatzkonten gehören. Mitarbeiter bedienen diese Konten nur. Das gilt für den Kontrollabruf nach einem Inserat, für die Prüfung, ob Vinted ein Inserat freigegeben hat, und für die automatische Klärung unklarer Ergebnisse. Die beiden letzten brach der Worker bei Mitarbeitern bisher ab. Wer ein Inserat eingestellt hat, bleibt am Inserat selbst gespeichert.

Zusätzlich beendet der Worker wartende Abrufe ohne gültige Berechtigung mit dem Fehler „access“. Bereits blockierte Konten lösen sich dadurch beim nächsten Lauf von selbst.

Geprüft: Ein neuer SQL-Test stellt den Stau und die automatischen Prüfungen nach. Er schlägt mit der alten Fassung fehl und besteht mit der neuen.

## 2026-12-18 - Juna - Freigegebene Vinted-Konten gleichen ohne Chrome ab

Der Kontoabgleich startete immer einen vollständigen Chrome, auch wenn nur Daten gelesen werden. Im Servertest mit zwei eigenen Konten liefen 24 direkte Runden je Konto ohne Blockade in ein bis zwei Sekunden statt 10 bis 24 Sekunden.

Für Verbindungen in `MARKETPLACE_DIRECT_SYNC_CONNECTIONS` liest der Worker jetzt zuerst direkt, beim Zeitplan und beim Knopf „Synchronisieren“, und speichert das Ergebnis wie bisher. Lehnt Vinted ab oder läuft die Anmeldung bald aus, beendet Chrome denselben Auftrag. Nach vier Blockaden in Folge setzt der direkte Weg zwei Abgleiche aus. Ohne Eintrag bleibt jedes Konto bei Chrome, ebenso alle Schreibaktionen.

Die Anmeldedaten bleiben im Browserdienst. Er liest weder das Erneuerungstoken noch Nachweise bestandener Browserprüfungen und gibt sich nicht als Browser aus. Artikelalter, Inseratdetails, Verkaufsbaum, Profilformular und Katalog liest weiter nur Chrome; die gespeicherten Werte bleiben dazwischen erhalten. Jeder Lauf erscheint unter „Vinted-Abrufe“.

Geprüft: Worker-Tests mit nachgestellten Vinted-Antworten, Typprüfung und Bau. Offen: Lauf mit echten Konten nach „Marketplace release“ und Eintrag der Freigabeliste auf dem Server.

## 2026-12-18 - Juna - Supabase CLI auf Version 3 angehoben

Die Supabase CLI steigt von 2.114.0 auf 3.7.0; die Dependabot-Sperre für neuere Versionen entfällt. Seit CLI 2.115.0 läuft jede Migrationsdatei ohne echten Transaktionsblock. Ein `lock table` auf oberster Ebene bricht deshalb mit SQLSTATE 25P01 ab. Betroffen waren genau zwei Migrationen: `20260920161424_remove_legacy_listing_drafts` und `20261214110716_retire_workspace_management`. Eine Einstellung dagegen bietet Supabase nicht. Nach ausdrücklicher Freigabe steht die Sperre dort nun in einem `do`-Block. `check-migration-changes.mjs` erlaubt ausschließlich diesen Inhalt über feste Prüfsummen; alle anderen bestehenden Migrationen bleiben unveränderlich. Der Server überspringt bereits angewandte Versionen.

Die Datenbanktypen sind mit CLI 3.7.0 neu erzeugt. Der neue Generator verlangt bei Pflichtspalten mit JSON einen Wert ungleich `null`; vier Zuweisungen sind entsprechend genauer typisiert, ohne geändertes Verhalten.

Geprüft auf einer isolierten Datenbank mit CLI 3.7.0: alle 443 Migrationen samt Seed, SQL-Suite (192 Dateien, 7.427 Prüfungen) und Abgleich der Migrationshistorie. In einer eigenen Probe hielten beide Sperren bis nach dem `do`-Block, und das Schema war identisch zur Variante mit `begin`/`commit`. Typprüfung, Bau, Lint, Format und die Tests der betroffenen Dienste bestanden.

Ein Browserfall zum Neuinserieren schlug in der CI zufällig fehl: Er öffnete „Laufende Aktionen“, bevor das Ergebnis vorlag, und suchte es dann im Reiter „Laufend“. Er wartet jetzt auf das Ergebnis. Mit künstlich verzögertem Nachladen scheiterte der alte Ablauf gleich, der neue bestand fünfmal; die App selbst ist unverändert.

## 2026-12-18 - Juna - Stand von Inserataufträgen aktualisiert sich wieder sofort

Die App durfte den Live-Kanal für Inserataufträge nie betreten. Realtime prüft den Beitritt mit einer leeren Zeile ohne Private-Kennzeichnung, die Zugriffsregel verlangte diese Kennzeichnung aber auch dort. Beim Sniper-Feed wurde derselbe Fehler am 22.11. behoben, dieser Kanal blieb übrig.

Kontoverwalter können den Kanal jetzt abonnieren. Öffentlich gesendete Nachrichten bleiben ausgeschlossen. Die ähnliche Regel für direkte Cloudaufträge bleibt unverändert: Ihre Nutzer erhalten den Beitritt bereits über die Regel für Kontoimporte.

Geprüft: echte Realtime-Verbindungen vor und nach der Migration, auch mit der Produktionsversion 2.177.1. Der Kontoverwalter tritt bei und empfängt die Statusmeldung; Mitglied ohne Kontoverwaltung, fremder Workspace und anonymer Zugriff bleiben gesperrt. Der erweiterte SQL-Test ist grün.

## 2026-12-18 - Juna - Administration zeigt direkte Vinted-Abrufe im Vergleich zu Chrome

Ein Test auf dem Server ruft zwei eigene Vinted-Konten alle fünf Minuten direkt ab, parallel zum normalen Abgleich mit Chrome. Ob sich der direkte Weg lohnt und wie lange Vinted ihn nach einer Blockade ablehnt, war bisher nur in einer Protokolldatei auf dem Server zu sehen.

Neu ist unter „Server & System“ die Seite „Vinted-Abrufe“. Sie zeigt jeden Lauf mit Zeitstempel, Konto, Weg, Ergebnis, Dauer, CPU-Zeit, Serverlast und Speicherspitze, dazu die Einzelabrufe. Darüber stehen der Vergleich beider Wege und alle Blockaden mit der Dauer bis zum nächsten Erfolg. Die Serverlast ist die verbrauchte CPU-Zeit im Verhältnis zur Laufzeit aller Kerne während des Laufs. Fehlende Messwerte erscheinen als „–“, nicht als 0.

Die Daten liegen in `vinted_request_runs` (30 Tage, ohne Inhalte oder Zugangsdaten). Nur Betreiber lesen, nur Serverdienste schreiben; wiederholtes Senden legt nichts doppelt an.

Geprüft: pgTAP-Test für Rechte und Auswertung gegen die lokale Datenbank, Modell- und Komponententests samt AXE, Ansicht im Browser in Hell, Dunkel und Handybreite mit Beispieldaten.

## 2026-12-18 - Juna - KI-Inserate: passende Kategorie, Grundfarbe und Verkäuferton

Der erste Praxistest mit einem Burberry-Schal zeigte Lücken der Änderung vom selben Tag. Die KI wählte „Sonstiges“, weil „Modeaccessoires“ in der mitgegebenen Kategorieauswahl fehlte. Das Farbfeld blieb leer, weil der Prompt Farbnamen nannte, die Vinteds Katalog nicht kennt („Mehrfarbig“ statt „Bunt“). Die Pflichtangabe Zielgruppe bei Accessoires schlug die KI gar nicht vor. Etikettfotos hinter dem fünften Foto wurden nicht gesendet. Die Beschreibung war nur eine Aufzählung.

Die KI erhält jetzt auch die Modeaccessoires und nennt die Grundfarbe statt „Bunt“. Abweichende Farb- und Materialnamen werden dem Katalog zugeordnet. Die Zielgruppe wird mit übernommen. Gesendet werden bis zu acht Fotos mit höherer Auflösung, bei mehr Fotos die ersten und letzten vier. Beschreibungen sind in der Ich-Form und enthalten einen Satz zum Zustand. Mängel stehen nur noch im Text, wenn der Verkäufer sie nennt; ein fester Filter setzt das durch. Titel nutzen mehr Suchbegriffe. Als Stilvergleich dienten lesend die Schal-Inserate auf Flipbase; deren Texte werden weder gespeichert noch an die KI gesendet.

Geprüft: Servertests mit einem Schal-Beispiel, Komponententests für Fotoauswahl, Feldzuordnung und Übernahme im Editor. Ein Lauf mit dem echten KI-Modell steht noch aus.

## 2026-12-18 - Juna - KI-Inserate halten sich an die Artikelangaben und klingen natürlich

Beim Relist nannte die KI andere Farben und Größen als die Artikelangaben, übernahm Sätze wie „Material konnte anhand der Bilder nicht zugeordnet werden“, schrieb „Größe L, Etikett XL“ und formulierte Werbesätze. Ursachen im Code: Alte Zeilen wie „Farbe: …“ aus der Beschreibung hatten Vorrang vor dem Artikelfeld, ein eigener Baustein hängte den Etikettvergleich an die Größe, und der Prompt verlangte verkaufsfördernde Texte samt fremdsprachiger Bezeichnungen im Fließtext. In der Produktionsdatenbank lag kein abweichender Systemprompt.

Die Artikelangaben gelten jetzt überall. Alte Materialanteile und Mängel hinter dem Zustand bleiben, wenn sie dazu passen. Ohne Foto zählt ein KI-Wert nur, wenn er im vorhandenen Text steht. Ein fester Textfilter (`listing-text-rules.ts`) entfernt unabhängig vom bearbeitbaren Prompt Modellkommentare, Vermutungen, Etikettvergleiche und typische Werbesätze; Sätze mit Mängeln bleiben. Nennt der Verkäufer die Etikettgröße selbst im Artikelhinweis, darf sie im Text stehen. Unter den Details folgt der Kurztitel auf Englisch, Französisch, Italienisch und Niederländisch.

Bei neuen Inseraten blieb die Kategorie oft leer, weil „Jacken“ bei Damen und Herren vorkommt. Damit fehlten auch Größe, Farbe und Material. Die App gibt der KI nun die auswählbaren Modekategorien mit. Neu sind ein Vorschlag für den Zustand, bis zu zwei Farben und drei Materialien sowie die Zuordnung von „M“ zu Vinteds „M / 38 / 10“.

Geprüft: Servertests mit den gemeldeten Beispielsätzen, Komponententest für die Feldübernahme. Ein Lauf mit dem echten KI-Modell steht noch aus.

## 2026-12-18 - Juna - Pakete gemeinsam aktualisiert, Vitest 5, strengere Angular-Regeln

Die offenen Dependabot-PRs ließen sich einzeln nicht sauber übernehmen: Vitest 5 fehlte das passende Coverage-Paket, und TypeScript 7 wird von Angular 22 und typescript-eslint nicht unterstützt (beide verlangen eine Version unter 6.1). Die Pakete steigen deshalb gemeinsam: Angular 22.3, Vitest 5.1, ESLint 10.17, Supabase-Client 2.120 und weitere kleine Updates. App und alle drei Dienste nutzen einheitlich TypeScript 6.0.3 und Node-24-Typen. Bau, CI und alle Dienstabbilder wechseln auf Node 24.24.0, ein Sicherheitsrelease mit vier als hoch eingestuften Lücken. Vite liegt nur einmal in der von Angular verlangten Fassung 8.3.8 vor, die auch die gemeldete kritische Lücke im Entwicklungsserver schließt.

Die Supabase CLI bleibt fest auf 2.114.0. Mit 2.122.1 bricht der Start einer frischen Datenbank nach 131 Migrationen bei `20260920161424` ab, weil die CLI Migrationen nicht mehr in einer Transaktion ausführt; mit 2.114.0 laufen alle 443 durch (beides isoliert gemessen).

Playwright bleibt überall auf 1.65.0. Version 1.66 schaltet auch bei `noDefaults` immer eine Fokus-Emulation ein; Seiten gelten dann dauerhaft als sichtbar. Der Marketplace-Worker verbindet sich genau so mit Chrome, das Update hätte also das Verhalten echter Vinted-Sitzungen verändert. Dieselbe Änderung ließ den PWA-Fall mit eingefrorener Hintergrundansicht scheitern. Dependabot schlägt Hauptversionen von TypeScript und den Node-Typen sowie Playwright 1.66 und neuere Supabase CLI nicht mehr vor und hebt Vitest und Coverage nur noch gemeinsam an. Die Sperre durch die exakte npm-Version in `devEngines` besteht weiter.

ESLint erzwingt jetzt sieben Regeln, die der Code bereits erfüllte, darunter `host` statt `@HostBinding`, `output()` statt `@Output()` sowie `class`- und `style`-Bindings statt `ngClass` und `ngStyle`. ApexCharts 7.9 beschreibt leere Werte genauer. Im eBay-Diagramm zeigen Tage ohne Werbedaten deshalb „–“ statt „0“.

Gemessen (je ein Lauf, lokal): Node-Tests 18 auf 12 s, DOM-Tests 21 auf 9 s, Angular-Tests 153 auf 148 s. Für die Angular-Tests bleibt `forks` die richtige Wahl: `threads` brauchte 325 s, `vmThreads` 437 s mit 21 Fehlern. Kein bestehender Test musste für Vitest 5 angepasst werden. Ein Landingpage-Test bildet jetzt die mobile Ansicht nach, weil jsdom 30.1 wie ein Browser keine ausgeblendeten Elemente mehr fokussiert.

Geprüft: alle 7.163 Vitest-Fälle, Tests, Typprüfung und Bau der drei Dienste, Produktionsbau der App sowie die PWA-Produktionstests: 49 bestanden mit Playwright 1.66.1, danach die Android-Gruppe mit dem zuvor roten Fall vollständig mit 1.65.0. Datenbank- und übrige Browserprüfungen laufen in der CI.

## 2026-12-18 - Juna - Chatbilder werden bestätigt, mehrere auf einmal, Relist hängt nicht mehr in der Prüfung

Drei Bilder vom 17.12. standen im Chat als „Versandstatus unklar“ und unter Aktionen als „Nachricht nicht bestätigt“, obwohl sie auf Vinted angekommen waren. Lesend auf dem Server gemessen: Alle vier bisher über die Cloud gesendeten Bilder endeten mit `reply_unconfirmed`, während die drei Nachrichten vom 17.12. mit Vinted-Nummer und Bild längst im eingelesenen Verlauf standen. Der Versand verlangte den Nachweis allein aus Vinteds direkter Antwort und las bei Bildern, anders als bei Text, nicht im Gespräch nach. Außerdem zeigte ein Relist vom 17.12. dauerhaft „Vinted prüft Dein Inserat“: Die Karte war nach dem Abgleich aktiv, der bestätigte Auftrag behielt aber für immer `provider_state = processing`.

Worker und Erweiterung (1.14.19) lesen nach einem Bild jetzt das Gespräch nach und bestätigen nur eine eindeutige neue eigene Bildnachricht. Als zweites Netz schließt die Datenbank ungeklärte Sendungen ab, sobald genau eine passende eigene Nachricht (Gespräch, Text, Bild, Zeitfenster des Versuchs) im Verlauf steht. Mehrdeutige Fälle bleiben unklar. Die Migration gleicht vorhandene Altfälle einmalig ab. Zeigt der Kontoabgleich oder die gezielte Statusprüfung ein Inserat veröffentlicht, wechselt auch der Auftrag auf aktiv. Dadurch entsteht bei solchen Inseraten erstmals auch der Eintrag für die Teamprovision.

Im Chat lassen sich bis zu zehn Bilder gleichzeitig auswählen. Jedes Bild geht als eigene Vinted-Nachricht hinaus, der Text begleitet das erste. Nach einem Fehler bleiben nur die noch nicht eingereihten Bilder im Entwurf. Wer den Chat während des Sendens verlässt, verliert nichts: Der Rest wird im Hintergrund eingereiht, ein Abbruch erscheint als Meldung. Die Migration nimmt zuerst die gemeinsame Sperre von Import und Versandabschluss, damit sie sich nicht mit einem laufenden Versand blockiert.

Geprüft: komplette SQL-Suite auf einer isolierten lokalen Datenbank mit der Migration, alle Worker-Tests samt Typprüfung und Bau, Erweiterungstests und Vitest für den Chat. Ein echter Bildversand wurde nach der Änderung noch nicht ausgeführt; der genaue Aufbau von Vinteds direkter Bildantwort ist weiterhin nicht gemessen.

## 2026-12-18 - Juna - Käuferangebote wieder mit Annehmen, Ablehnen und Gegenangebot

Bei eingehenden Vinted-Angeboten fehlten im Chat die Knöpfe „Annehmen“, „Ablehnen“ und „Gegenangebot“. Seit dem 15.12. war außerdem jeder Verhandlungsauftrag gescheitert (Angebot senden: neunmal `skipped`/`provider_unavailable`). Bis zum 14.12. hatten alle diese Aufträge funktioniert. In der Produktionsdatenbank trug keine einzige Angebotsnachricht mehr `negotiationOffer`. Die Ursache: Seit der Umstellung auf das neue Vinted-Postfach (`messaging/main`) nannte die Gesprächsantwort zur Transaktion nur noch Kennung und Seite. Die Angebotsprüfung verlangt aber Artikel, Anzahl, Käufer und Verkäufer und verwarf deshalb jedes Angebot. Die Ausführung las weiterhin `/api/v2/conversations/{id}`. Diesen Pfad beantwortet Vinted inzwischen mit 404 (`code 104`). Live lesend am 18.12. gemessen: Die neue Gesprächsantwort liefert die Angebotsnachricht vollständig, `/api/v2/transactions/{id}` liefert Parteien, Artikel und Bestellung.

`readMessagingConversation` ergänzt Gespräche mit offenem Käuferangebot jetzt um die Transaktionsdetails. Dafür müssen Transaktion, Bestellung und Artikelnummer aus dem Gespräch übereinstimmen. Worker-Abgleich und Erweiterung nutzen diesen Weg. Die gemeinsame Verhandlungslogik sucht die Messaging-UUID über das Postfach wie der Nachrichtenversand: Zwischenspeicher, höchstens 5 Seiten und 50 Gespräche, Bestätigung über `core_id_deprecated`. Danach prüft sie wie bisher mit den Transaktionsdetails. Alle bisherigen Gegenprüfungen bleiben erhalten. Die Erweiterung steigt auf 1.14.18.

Geprüft: alle Worker-Tests (1.212 bestanden) mit neuem Fall im live gemessenen Antwortformat, Worker-Typprüfung und Bau sowie die Erweiterungstests für Verhandlung, Laufzeit, Favoriten und Postfach. Annehmen oder Ablehnen eines echten Angebots wurde nach der Änderung noch nicht live ausgeführt.

## 2026-12-17 - Juna - Neues Vinted-Inserat sofort im Kleiderschrank bestätigen

Am 17.12. erschien ein frisch über die Cloud veröffentlichtes Inserat erst nach rund drei Minuten im Kleiderschrank. Vinted meldete nach dem Absenden „processing“ (Prüfung vor der Veröffentlichung). Flipbase legte selbst keine Karte an und wartete auf den nächsten vollständigen Kontoabgleich, der erst danach `active` las.

Der Abschluss eines bestätigten neuen Cloud-Inserats legt die Karte jetzt sofort aus dem gespeicherten Auftrag an: Titel, Beschreibung, Preis, Marke, Größe, Vinteds Status und, falls vorhanden, das erste von Vinted bestätigte Foto. Eine vorhandene Karte wird nicht überschrieben, ein Auftrag ohne Titel erzeugt keine. Ein Realtime-Ereignis lädt Einzelkonto und „Alle Konten“ sofort nach. Ein vollständiger Abgleich entfällt dadurch. Die Bestandsbereinigung lässt die frische Karte 15 Minuten stehen, falls Vinteds Inseratliste sie verzögert zeigt. Meldet Vinted „processing“, plant die Datenbank eine neue lesende Kontoaktion `listing_state_read` nur für dieses Inserat (nach 1, 3 und 10 Minuten, höchstens drei Versuche). Sie wartet in der Warteschlange statt in einem Browserplatz. Der Worker liest dafür den Artikel und bestätigt „aktiv“ nur über den eigenen Aktiv-Filter des Kleiderschranks. Erst dann wechselt die Karte auf aktiv. Die Anzeige heißt jetzt „Vinted prüft noch“ statt „Vorgang wird geprüft“. Die gemeinsame Ergebnisprüfung erlaubt das optionale Foto, deshalb steigt die Erweiterung auf 1.14.17.

Geprüft: neue pgTAP-Datei (36 Fälle) und die komplette SQL-Suite auf einer isolierten lokalen Datenbank mit der Migration (191 Dateien, 7407 Prüfungen); Worker-Typprüfung und betroffene Worker-Tests; Vitest für Store, API-Kanal und Inseratliste; App-Typprüfung. Ein echtes Inserat mit Vinteds Prüfstatus wurde nach der Änderung noch nicht live veröffentlicht.

## 2026-12-17 - Juna - Neustart der Edge Functions im Deploy repariert

Der erste Release mit Edge-Function-Abgleich spiegelte die Dateien, scheiterte aber beim Neustart des Funktionsdienstes mit „no such service: functions“. Ursache: Die App-Auslieferung exportiert vorher ein eigenes `COMPOSE_FILE`, das im Supabase-Ordner weiter galt. Der folgende Lauf fand keine geänderten Dateien mehr und startete deshalb nicht neu. `deploy.sh` entfernt nun `COMPOSE_FILE` und `COMPOSE_PROJECT_NAME` für den Funktionsdienst. Zusätzlich hält es nach erfolgreichem Neustart die Paketprüfsumme fest und holt einen fehlenden Neustart auch bei bereits gespiegelten Dateien nach.

Der Linux-Deploytest erhält ein nachgebildetes Docker, das wie der Server bei geerbtem `COMPOSE_FILE` abbricht, sowie den Fall eines abgebrochenen Neustarts. In WSL bestanden 15 Fälle mit echtem `rsync`; die alte Fassung scheitert dort wie auf dem Server.

## 2026-12-17 - Juna - Gescheiterter Browserstart reißt den Worker nicht mehr mit

Am 17.12.2026 um 17:51 endete beim Abgleich eines Cloud-Kontos ein Chromium-Container, bevor Chrome bereit war (`chromium_container_start_failed`, `browser_readiness`, Schritt `chrome`). Der Broker hatte den Container bereits sauber beendet und die Reservierung freigegeben. Trotzdem verlangte der Kontoabgleich eine Wiederherstellung. Der Dispatcher meldete `run_failed`, der ganze Marketplace-Worker beendete sich, und Docker startete ihn bis 17:53 zehnmal neu. So lange liefen für alle Konten keine Cloud-Abrufe. Der Fix vom 05.12. erkannte freigegebene Startfehler nur bei Nachrichten, Verhandlungen und Favoriten, nicht beim Kontoabgleich und beim Inserieren.

Beide Runner werten diesen Fehler jetzt ebenfalls aus. Ein freigegebener Startfehler beendet nur den betroffenen Abgleich (Fehler `browser`) beziehungsweise den Inseratversuch (`failed`, `provider_unavailable`, Schritt `browser`). Der Worker läuft weiter, ohne automatische Wiederholung. Ein ungeklärter Containerstopp, eine verlorene Freigabe und ein nicht gespeicherter Auftragsstatus verlangen weiter die Wiederherstellung. Warum Chromium selbst endete, bleibt offen.

Geprüft: neue Fälle mit dem echten Session-Broker für Abgleich und Inserieren, einschließlich der Gegenfälle. Ohne den Fix schlagen genau die freigegebenen Fälle fehl. Außerdem Worker-Typprüfung und alle Worker-Tests.

## 2026-12-17 - Juna - PR-Checkliste aus wiederkehrenden CI-Fehlern

Ausgewertet wurden alle roten CI-Läufe vom 25.11. bis 17.12.2026 (rund 80 Läufe, 169 fehlgeschlagene Schritte). Die häufigsten Ursachen waren bestehende Browserfälle, die geänderte Texte, Fokus- oder Layoutzustände noch erwarteten. Dazu kamen vergessene Einträge in `.dockerignore` und im Pushpaket, eine nicht registrierte Schemadatei, Rechteänderungen ohne angepasste pgTAP-Tests, ungültige Migrationen und eine strenge Typprüfung im Worker-Bau. Die neue `docs/development/pr-checklist.md` ordnet jeder Art von Änderung die nötigen Nachträge, eine gezielte lokale Prüfung und die Serverschritte zu, die kein Merge erledigt. `AGENTS.md` verweist im Vorabcheck darauf. Reine Dokumentationsänderung; geprüft wurden Format und Lint.

## 2026-12-17 - Juna - Edge Functions mit dem Digest-Release ausrollen

Ein Mitarbeiter bekam bei der Vinted-Markensuche „Vinted-Marken konnten nicht geladen werden“. Das Gateway zeigte für `vinted-brand-search` HTTP 403. Auf dem Server lag die Fassung vom 14.12., die noch Kontoverwaltung statt Vinted-Teamrecht prüfte. Ein Prüfsummenvergleich zeigte weitere veraltete Funktionen (`ai-connection`, `ebay-account`, `team-invite`, `webhook-dispatch`, zwei `_shared`-Dateien). Ursache: Migrationen liefen automatisch, die Edge Functions wurden von Hand übertragen.

Das Release-Abbild enthält jetzt alle Functionquellen ohne Tests samt Prüfsummenliste. `deploy.sh` spiegelt sie nach den Migrationen ordnerweise und lässt `main`, `hello` und unbekannte Serverordner unberührt. Danach prüft es jede Datei per SHA-256 und erzeugt den Funktionsdienst nur bei einer Änderung neu. Abweichungen, ungeprüfte Dateien oder ein Paket mit `main` stoppen den Lauf vor dem Webstart. Ältere Rückfallabbilder ohne Paket lassen die Serverfunktionen unverändert.

Geprüft: Paket- und Docker-Kontexttest unter Windows. Der Deploy-Ablauf lief in WSL mit echtem `rsync` und nachgebildetem Docker in 13 Fällen durch; der gleichwertige Linux-Knotentest läuft in CI. Lesend auf dem Server bestätigt: Compose-Hash des Funktionsdienstes stimmt mit der `.env`-Auswahl überein, das Pushgateway erreicht den Dienst. Für die Wirkung muss `/opt/flipbase/deploy.sh` einmalig mit Betreiberzugang installiert werden.

Nachgetragen: Die Schemadatei `751_team_photo_tryon_templates.sql` aus dem Mittags-PR fehlte in `schema_paths` von `supabase/config.toml`; der Workflowvertrag zur Schemaregistrierung schlug deshalb fehl.

## 2026-12-17 - Juna - Befristete und dauerhafte Vinted-Sperren erkennen, Codeliste

Die Messung vom selben Tag zeigte zwei Sperrarten: Bei einer befristeten Sperre liefert das Profil `action_restriction` mit `expiration_date` (`is_account_banned` bleibt false). Bei einer dauerhaften Sperre lehnt Vinted die Profilabfrage mit HTTP 403 und `code: 106` ab. Beides erkennt jetzt der Worker, die lokale Erweiterung liest die befristete Sperre ebenfalls (Version 1.14.16).

Eine befristete Sperre bekommt ihr Ende als `account_ban_until`. Abrufe laufen weiter, Inserate, Chats und Automatisierungen bleiben wie bisher deaktiviert, bis ein Abruf die Aufhebung zeigt. Konten und Inserate zeigen „Gesperrt · noch X Tage“ beziehungsweise „Konto gesperrt · noch X Tage“. Bei Code 106 meldet der Worker die Sperre trotz gescheitertem Abruf über die neue Funktion `marketplace_sync_report_account_ban`. Der Zeitplan überspringt dauerhaft gesperrte Konten, ein manueller Abruf bleibt möglich und hebt die Sperre nach einer Entsperrung wieder auf. Eine Sperre mustert keine Cloud-IP mehr aus, weder beim Erkennen noch beim Lösen des Kontos; ein IP-Wechsel ist bewusst zurückgestellt. Gesperrte Cloud-Konten können nicht mehr auf Lokal wechseln und behalten ihren Cloud-Platz: befristet bis zur Aufhebung, dauerhaft bis du das Konto entfernst. Alle Sperrsignale landen in der neuen, nur für Betreiber lesbaren Codeliste `marketplace_vinted_account_signals`; bekannte Bedeutungen stehen in `docs/features/vinted-account-restriction-codes.md`.

Geprüft: Worker-Typprüfung und alle Worker-Tests (1197 bestanden), komplette SQL-Suite auf einer frischen, isolierten Datenbank mit der neuen Migration (190 Dateien, 7370 Prüfungen), Vitest für die Sperrtexte und sechs betroffene Komponenten (225 Fälle) sowie die Erweiterungstests (134). Eine echte befristete oder dauerhafte Sperre wurde nach der Änderung noch nicht live abgerufen.

## 2026-12-17 - Juna - Messpunkt für nicht erkannte Vinted-Kontosperren

Zwei Cloud-Konten waren bei Vinted gesperrt, wurden aber nicht als gesperrt markiert: ZAVO Vintage dauerhaft, sina_marie23 für fünf Tage. Lesende Prüfungen auf dem Produktionsserver zeigten zwei verschiedene Ursachen. Bei ZAVO lehnt Vinted schon die Profilabfrage `/api/v2/users/current` mit HTTP 403 ab. Der Worker wertete das als reines `forbidden`, ohne die Antwort zu lesen, und der Abrufplan pausierte. Bei sina_marie23 läuft die Profilabfrage normal durch, meldet aber offenbar kein `is_account_banned: true`. Bisher war noch nie ein `account_ban_until` gefüllt.

Weil unklar ist, was Vinted bei diesen Sperren tatsächlich liefert, schreibt der Abgleich jetzt einen Messwert ins Worker-Protokoll (`vinted_account_restriction_probe`). Bei einer 403 auf die Profilabfrage enthält er Fehlercode und Text aus Vinteds Antwort (bei HTML nur Seitentitel und Datadome-Hinweis). Bei erfolgreicher Profilabfrage enthält er alle Felder, deren Name nach Sperre, Einschränkung oder Kontozustand klingt, mit einfachen Werten sowie die Feldnamen des Profils ohne Werte, einmal je Konto und erneut nur bei Änderung. Es gibt keine zusätzliche Anfrage bei Vinted, nichts wird in der Datenbank gespeichert, und die Sperrerkennung selbst bleibt unverändert. Eine Reparatur würde über den bestehenden Trigger sofort die Cloud-IP ausmustern; das soll erst nach der Messung entschieden werden.

Geprüft: Worker-`typecheck` und vollständige Worker-Tests (1199, davon 1191 bestanden, 8 übersprungen, 0 fehlgeschlagen) mit 8 neuen Fällen, darunter ein echter Durchlauf des Browser-Abrufcodes mit einer 403-Antwort, die Übergabe über die isolierte Browsergrenze und der Ausschluss des Messwerts aus dem Datenbankimport. Lokal außerdem Lockfile, Lint, Typen, Suite-Audit, Altlasten- und Shared-UI-Prüfung sowie 298 betroffene Skriptverträge. Format und Lint liefen ohne den fremden, nicht versionierten Ordner `.claude/worktrees/`, an dem `npm run preflight` sonst scheitert. Worker-Browserfälle, Images und die übrigen CI-Prüfungen stehen bis zur CI aus.

## 2026-12-17 - Juna - Bugs und Ideen neu gestaltet, Support-Arbeitsplatz

Nutzerliste und Beitragsdialog zeigen Autor mit Avatar, Datum mit Uhrzeit, eine größere Stimmenkachel, Statusfilter, „Von mir“, eine Markierung für neue Teamantworten und den Statusverlauf. Status und Teamformular sind aus dem Nutzerdialog entfernt. In der Administration ersetzt ein dreispaltiger Arbeitsplatz die alte Liste: Ansichten mit Zählern (neu für mich, mir zugewiesen, ohne Zuständigkeit, je Status, gemeldet, ausgeblendet), Lesestand je Teammitglied, Status mit einem Klick, Zuständigkeit, öffentliche Antwort, interne Notiz und Verlauf. Eine Ablehnung verlangt eine öffentliche Begründung.

Neue Tabellen `feedback_events` (Verlauf) und `feedback_views` (Lesestand) sowie `feedback_posts.assigned_to`. Sie sind nur über `community_request` erreichbar und in Aufbewahrung, Kontolöschung und Datenschutzprüfung einbezogen.

Geprüft: komplette lokale SQL-Suite (190 Dateien, 7.357 Prüfungen), gezielte Angular-Komponententests, Bau sowie Status, Zuweisung, Notiz und Nutzerverlauf im Browser gegen die lokale Datenbank.

## 2026-12-17 - Juna - Erweiterungshinweis bei Favoritennachrichten nur bei veralteter Version

Unter „Verbundene Konten“ stand der Hinweis auf Erweiterung 1.14.14 bei jedem lokalen Konto, auch mit aktueller Erweiterung. Die Seite prüft jetzt bei lokalen Konten den Erweiterungsstand und fordert nur dann zum Update auf, wenn eine installierte Erweiterung den Versand über die Kontoverbindung noch nicht unterstützt. Wie beim Nachrichtenbereich bleibt der Hinweis ohne erkannte Erweiterung aus. Ein Komponententest deckt veraltete, aktuelle und fehlende Erweiterung ab.

Ein Mitarbeiter meldete fehlende Rechte im KI-Fotostudio und bei der Markenauswahl. Auf dem Produktionsserver bestätigten lesende Prüfungen mit seiner Rolle `team_can_sell` und die Kontoliste. Die Tragebild-Vorlagen samt Speicherordner verlangten aber weiterhin Kontoverwaltung. Sie folgen jetzt der Vinted-Teamfreigabe (Schema 751 und Migration). Der Datenbanktest deckt Mitarbeiter mit und ohne Vinted-Freigabe ab; ohne Migration scheitern die Mitarbeiterfälle. Für die Markenauswahl fand sich keine mitarbeiterspezifische Ursache: Markensuche und Katalog sind freigegeben, die Suche antwortete erfolgreich. Offen bleibt eine Nachstellung mit dem genauen Bildschirmzustand.

## 2026-12-17 - Juna - PRs vom 16.12. gegengeprüft, Anmeldetest stabilisiert, Favoriten-Postfach blättert korrekt

Die PRs #937 bis #950 wurden auf Fehler, Rechte und Datenbankfunktionen durchgesehen. Gefunden wurde ein Fehler aus #940: Die Erweiterung blätterte das messaging/main-Postfach für Favoritenangebote mit einem falschen Parameter (`cursor` statt `next_cursor`) und fand Gespräche nur auf der ersten Seite. Sie nutzt jetzt den gemeinsamen Postfachleser. Version 1.14.15.

Seit #950 scheiterten zwei Marketplace-Releases am Image-Smoke `block_after_submit` mit zwei Ursachen, die auch echte Anmeldungen treffen: xdotool verlor gelegentlich ein Umlautzeichen im Passwort, und eine direkt nach dem Klick angezeigte Sperre wurde nur einmal sofort geprüft. Die Desktop-Anmeldung prüft den Feldwert jetzt vor dem Feldwechsel und gibt ihn bei Abweichung genau einmal neu ein, lange vor dem Absenden. Nach dem einzigen Absenden sucht sie bis zu einer Sekunde nach einer Sperre, solange das Formular offen ist. Neue Fälle: Unit-Test für die verzögerte Sperre, Erweiterungstest für Postfachseite 2 und Smoke-Fall mit einem gezielt verschluckten Zeichen.

Aufgeräumt wurden sieben erledigte Worktrees sowie zehn lokale und vierzehn entfernte Zweige, deren Stand nachweislich in `master` enthalten ist.

## 2026-12-16 - Juna - Vinted-Nachrichten an die Kontoverbindung binden

Die getrennte Versandoption verschwindet aus den Kontoeinstellungen. Der manuelle Chat verwendet die verifizierte Cloud- oder lokale Kontoverbindung. Unter Favoritennachrichten schließen Nutzer bei Bedarf einzelne Konten aus; verbundene und neu hinzugefügte Konten sind standardmäßig dabei. Beim Ausschalten stoppt Flipbase wartende automatische Nachrichten und Angebote dieses Kontos, ohne manuelle oder schon gestartete Versuche erneut auszuführen.

Die lokale Variante benötigt Erweiterung 1.14.14, wenn der Legacy-Schalter zuvor aus war. Kontozuordnung, Kontosperren, Rollenprüfung und die separate Verhandlungsautomatik bleiben wirksam. Kein Versand an echte Testempfänger.

In einer separaten lokalen Supabase-Testdatenbank mit allen Projektmigrationen bestanden 649 pgTAP-Prüfungen in elf Vinted-Testdateien.

## 2026-12-16 - Juna - Vinted-Löschen von Browserdiagnostik entkoppeln

Der Löschpfad nutzt vorhandene Browserereignisse für die optionale Messung. Er wartet nicht mehr auf den Aufbau oder das Schließen einer separaten Diagnoseverbindung. Der Löschweg, die Kontoprüfung, der Schreibbeginn und die anschließende Bestätigung bleiben unverändert. Mit künstlichen Vinted-Antworten deckt ein Chromium-Test auch einen blockierten Diagnosekanal ab.

## 2026-12-16 - Juna - Bestätigte Favoritenantworten ohne Konto-Sync anzeigen

Der konkrete Chat und seine bestätigte erste Nachricht werden aus dem Versandbeleg im Postfach ergänzt. Der echte Nachrichtenbezeichner verhindert Kopien beim nächsten Import. Bestehende Chatdaten, der Zeitpunkt des letzten Kontoabgleichs und der Versandauftrag bleiben unabhängig. Die private Kontomeldung aktualisiert nur Flipbases gespeicherte Ansicht. Die lokale Erweiterung übermittelt auch ohne Angebot die bestätigte Chat-ID; Wiederaufnahme sendet die Nachricht nicht erneut.

Ein vorerst fehlender Chat wird bis zu 15 Minuten nicht aus einer vollständigen Liste entfernt. Die Historie mit Angebotsdetails stammt weiter aus Vinted und wird beim Öffnen des Chats nachgeladen. Es wird kein aus dem Angebotspreis erratenes Ereignis erzeugt.

## 2026-12-16 - Juna - Vinted-Fortschritt und Beschreibungscache in Folgeläufen korrigiert

- Die isolierte Browsersitzung reicht Fortschrittszahlen bis zum zentralen Auftrag durch. Unplausible Gesamtzahlen werden als unbekannt behandelt.
- Fehlende Beschreibungen werden nach dem letzten Abrufversuch priorisiert. Fehlversuche werden eine Stunde zurückgestellt; bestätigte Texte bleiben erhalten. Die Obergrenze von 30 Beschreibungsabrufen pro Lauf bleibt bestehen.
- Bei bis zu 2.000 gelisteten Artikeln kann der Worker bis zu zwei kontogebundene Cache-Seiten lesen. Die dreiargumentige Funktion für ältere Worker bleibt verfügbar. Die Übersichtsseiten selbst werden weiterhin ab Seite 1 abgerufen; dies ist keine inkrementelle Synchronisierung.

## 2026-12-16 - Juna - Gestaffelter Vinted-Abgleich für große Konten und Live-Fortschrittszähler

Bei großen Vinted-Konten (>400 Artikel, ~2.000 Chats) lief der Erst-Abgleich bisher in Vinteds `429 rate_limited`, weil `vinted-account-import.ts` die Kleiderschrankliste auf 20 Seiten (400 Artikel) begrenzte, danach aber unbegrenzt alle fehlenden Altersangaben (`GET /items/{id}`) und Beschreibungen (`GET /api/v2/item_upload/items/{id}`) in einem Durchlauf abfragte und das Postfach ohne Erst-Limit durchlief.

- **Gestaffelter Abruf (`vinted-account-import.ts`):** Kleiderschrank-Seitenlimit auf 100 Seiten (bis 2.000 Artikel) erhöht, Detailabrufe für Alter und Beschreibungen auf je max. 30 pro Durchlauf begrenzt (Rest folgt in den nächsten regulären Abgleichen) und Erst-Postfachabruf auf 5 Seiten (~100 aktuellste Chats) begrenzt.
- **Live-Fortschritt (`marketplace_operations.stage_progress` + Migration `20261216161000_marketplace_operation_stage_progress.sql` + `MarketplaceSyncProgressComponent`):** Der Worker meldet laufende Zähler (`current` / `total`, gedrosselt auf 1,5 s), und der Synchronisieren-Dialog zeigt live z. B. `120 von 412` bzw. `60 geladen` mit `tabular-nums`.

Geprüft wurden Worker-Typecheck, `vinted-account-import.test.ts`, `marketplace-sync-progress`-Tests sowie `npm run preflight`; PostgreSQL-Migrations- und Linux-CI-Checks stehen im PR aus.

## 2026-12-16 - Juna - Vinted-Fotos über 9 MB im Editor markieren

Die Grenze gilt je Bilddatei, nicht für die Summe. Flipbase umrahmt betroffene Fotos bei bekannter Originalgröße rot, zeigt einen gemeinsamen Hinweis unter den Bildern und sperrt Veröffentlichung, Planung und Relisting. Entwürfe bleiben speicherbar. Bei übernommenen Relist-Fotos ohne Größenangabe prüft die bestehende Vorbereitung die geladenen Originale, bevor sie einen Auftrag anlegt. Die bestehenden Originale und die Komprimierung bleiben unverändert.

Gezielte Modell- und Editortests decken die Dateigrenze, den Rahmen und die Sperre ab. Keine Veröffentlichung auf Vinted durchgeführt.

## 2026-12-16 - Juna - Fehlerprotokoll bereinigt: Hintergrund-Abbrüche, Kontoanmeldefehler und laufende Inserat-Nachprüfung

1. **Hintergrund-Abbrüche (mobile PWA):** `MarketplaceFavoriteNotificationApiService` meldet abgebrochene Leseabrufe (`status === 0`) nicht mehr ans zentrale Admin-Protokoll, wenn der Tab/die PWA im Hintergrund liegt (`document.visibilityState === 'hidden'`).
2. **Kontoanmeldefehler klar zugeordnet:** `MarketplaceBrowserTestStore` meldet fehlgeschlagene Vinted-Kontoanmeldungen nun gezielt als `vinted_account_login_failed` („Vinted-Kontoanmeldung fehlgeschlagen“ in `platform-error-log.ts`).
3. **Keine vorzeitigen Inserat-Hinweise ohne Verlust bei Zeitablauf:** `platform_error_events_list` und `platform_error_events_summary` (`560_platform_error_log.sql` + Migration `20261216152000_skip_pending_listing_save_warning.sql`) blenden `provider_unconfirmed_save_response` leseseitig aus, solange die automatische Nachprüfung (`uploadedPhotoFolders`, 5 Min.) läuft oder das Inserat bestätigt wurde; läuft das Fenster ohne Bestätigung ab, erscheint der Hinweis automatisch im Protokoll.

Geprüft wurden `npm run preflight` (SQL-Migrationen, Format, Lint, Typen, betroffene Tests und Angular-Build); PostgreSQL-Migrations- und Datenbanktests stehen in der GitHub-CI aus.

## 2026-12-16 - Juna - Statement-Timeout (57014) bei Inserat-Änderungszahlen behoben

Die neue App-Diagnose zeigte für „Änderungszahlen konnten nicht vollständig geladen werden“ eindeutig `rpc=57014` (PostgreSQL Statement-Timeout). Ursache war, dass `marketplace_read_listing_metric_changes` im Gegensatz zu `marketplace_read_listing_statistics_overview` noch als `security invoker` lief, wodurch PostgreSQL die RLS-Policy `team_can_sell(workspace_id)` für jede einzelne gelesene Messzeile erneut auswertete — besonders bei Teammitgliedern und großen Konten lief die Abfrage dadurch regelmäßig ins 8-Sekunden-Limit.

`marketplace_read_listing_metric_changes` wurde in Schema (`340_marketplace_listing_statistics.sql`) und transaktionaler Migration (`20261216140500_marketplace_listing_metric_changes_definer.sql`) auf `security definer` umgestellt; die explizite Rechte- und Kontoprüfung (`team_can_sell` + `p_workspace_id`/`p_connection_id`) am Funktionsanfang bleibt unverändert.

Geprüft wurden `npm run preflight` (Format, Lint, Typen, SQL-Paket- und Migrationsprüfung); die Datenbank-CI-Tests stehen im PR aus.

## 2026-12-16 - Juna - App-Lese-Diagnose, Vinted-Farbabgleich nach Fotoupload und GHCR-Push-Retry

1. **App-Lese-Diagnose:** Bei fehlgeschlagenen Abrufen von Versandwarteschlange (`vinted-messaging.store.ts`) und Inserat-Änderungszahlen (`marketplace-listing-statistics.store.ts`) meldet `AppErrorReportService.reportReadDiagnostic` nun datenfrei den technischen Fehlercode (HTTP-Status, RPC-Code, Fehlerklasse, Quelle bzw. Zeitraum) ans zentrale Admin-Fehlerprotokoll, inklusive lesbarer Bezeichnungen in `platform-error-log.ts`. `VintedMessagingApiService` reicht dafür `status` und `code` an `MarketplaceApiError` weiter.
2. **Vinted-Farben nach Fotoupload:** Wenn Vinted nach dem Fotoupload per Bilderkennung automatisch eine Farbe (oder ein Material) im Formular vorauswählt, obwohl der Entwurf das Feld bewusst leer oder anders belegt hat, brach `vintedListingFormMismatch` bisher mit `verify_color` („Abweichung im Vinted-Formular bei Farben“) ab. `submitVintedListing` (`vinted-browser-listing-submit.ts`) stellt betroffene Mehrfachfelder nach dem Fotoupload vor der Endprüfung nun gezielt wieder auf den Entwurfsstand her.
3. **GHCR-Push-Retry:** In `.github/workflows/marketplace-image-publish.yml` werden alle drei `docker push`-Befehle nun bis zu dreimal mit 10 s Pause wiederholt, damit vorübergehende `unknown blob`-Fehler der GitHub Container Registry beim großen Chromium-Session-Image das Deployment nicht mehr abbrechen.

Geprüft wurden Worker-Typecheck, der neue Chromium-Test in `vinted-listing-submit.browser.test.ts`, `app-error-report.service.angular.spec.ts`, `marketplace-image-permissions.test.mjs` sowie `npm run preflight`; die Linux-CI-Pflichtprüfungen stehen im PR aus.

## 2026-12-16 - Juna - Normale Vinted-Chatnachrichten bei abgelöstem V2-Pfad über messaging/main senden

Normale Vinted-Chatantworten (`Vinted-Aktion · Nachricht`) im Cloud-Worker (`vinted-browser-messages.ts`) und in der Browser-Erweiterung (`vinted-local-messages.js`) riefen bisher ausschließlich die abgelösten V2-Endpunkte `/api/v2/conversations/{id}` und `/api/v2/conversations/{id}/replies` auf, wodurch 404/410-Antworten direkt als `provider_unavailable` („Die Verbindung zum Anbieter oder die Verarbeitung ist fehlgeschlagen“) abbrachen.

Bei HTTP 404/410 auf den Altpfaden lösen Worker und Erweiterung die Gesprächs-UUID nun automatisch über `GET https://api.vinted.de/messaging/main/inbox` + `GET .../conversations/{uuid}` (`core_id_deprecated`, mit prozesslokalem Cache und Zielprüfung) auf, senden über `POST .../conversations/{uuid}/replies` (Text und Bildanhänge ohne Doppelupload) und bestätigen Antworten direkt über `data.id` bzw. den bestehenden Lese-Fallback. Zusätzlich reicht `vinted-local-content.js` den `httpStatus` fehlgeschlagener GET-Abrufe und `messaging/main/inbox`-Pfade korrekt an die Erweiterungsmodule durch.

Geprüft wurden Worker-Typecheck, `vinted-browser-messages.test.ts`, `local-extension-runtime.test.mjs`, `local-extension-favorites.test.mjs` sowie `npm run preflight`; der Linux-CI-Nachweis und Live-Prüfung mit echtem Vinted-Konto stehen im PR aus.

## 2026-12-16 - Juna - Neue Vinted-Inserate direkt über frische Formularquittung bestätigen

Bisher nutzte der Cloud-Worker die frische `localStorage`-Quittung (`uploaded_item_id` + `upload_session_id`) nach dem Speichern nur bei Relists (`relistStage === 'publish'`), nicht bei regulären neuen Inseraten. Wenn Vinteds Speicherantwort nicht über `Fetch.requestPaused` als JSON-`item.id` ankam, meldete Flipbase daher zunächst `provider_unconfirmed_save_response` („Vinted hat das Speichern nicht sofort bestätigt“) samt Zwischenmeldung, bevor der Hintergrundabgleich das Inserat Sekunden später als bestätigt markierte.

`submitVintedListing` (`vinted-browser-listing-submit.ts`) nutzt die frische Formularquittung sowie eine direkte Artikel-Weiterleitung (`/items/{id}`) jetzt auch bei Neuanlagen, sofern vollständige Foto-Ordner (`photoReceipt`) vorliegen, und prüft Inhalt, Fotos und Aktivstatus unmittelbar im selben Lauf. Dadurch entfällt der unnötige Umweg über zwei Benachrichtigungen im Normalfall, während der Fotobeleg-Fallback bei echten Abbrüchen erhalten bleibt.

Geprüft wurden Worker-Typecheck, der betroffene Chromium-Browsertest (`vinted-listing-submit.browser.test.ts`) sowie `npm run preflight`; die Linux-CI-Prüfungen stehen im PR aus.

## 2026-12-16 - Juna - Favoriten-Angebot bei abgelöstem V2-Gesprächsabruf über messaging/main prüfen

Nach erfolgreichem Versand der Favoritennachricht schlug die Angebotsphase (`sendVintedFavoriteOffer`) mit `provider_rejected` fehl, weil Vinteds Altpfad `GET /api/v2/conversations/{id}` neue über `messaging/main/inquiries` angelegte Gespräche ablehnt, während `POST /api/v2/transactions/{id}/offers` unverändert funktioniert.

Cloud-Worker (`vinted-browser-favorites.ts`) und Browser-Erweiterung (`vinted-local-favorites.js`) fallen bei einer Ablehnung auf `/api/v2/conversations/{id}` nun automatisch auf `GET /messaging/main/inbox` und `GET /messaging/main/conversations/{uuid}` zurück (inkl. `reply_plain`-Nachrichtenformat) und behalten alle Sicherheitsprüfungen vor dem Angebotsversand unverändert bei.

Geprüft wurden Worker-Typecheck, Worker-Favoritentests, Erweiterungstests sowie `npm run preflight` (Format, Lint, Typen, betroffene Tests und Build); Live-Nachweis mit echtem Vinted-Konto und CI-Läufe stehen noch aus.

## 2026-12-16 - Juna - Favoriten-Antwort direkt über data.id von Vinteds Reply-Antwort bestätigen

Auf dem neuen Endpunkt `POST /messaging/main/conversations/{uuid}/replies` liefert Vinted kein `read_after_write_token` im JSON-Body (und gibt Response-Header per CORS nicht frei), enthält jedoch bereits die vollständige numerische `data.id` samt `conversation_id`, `sender_id`, `message_type: "reply_plain"` und `data.content`. Dadurch scheiterte bisher der nachgelagerte Leseabgleich an verzögerten Lesekopien mit `reply_unconfirmed`, obwohl die Nachricht zugestellt war, und stoppte den anschließenden Angebotsversand.

Cloud-Worker (`vinted-browser-favorites.ts`) und Browser-Erweiterung (`vinted-local-favorites.js`) bestätigen den Versand jetzt direkt über diese verbindliche Schreibantwort (`data.id` + `conversation_id`), behalten den Lese-Fallback (`500/1200/2500 ms` inkl. `reply_plain`) bei fehlender `data.id` bei und normalisieren Zeilenumbrüche auch im Angebots-Abgleich. Zusätzlich steht der abgelöste Alt-Pfad in der Admin-Schnittstellenliste am Ende der Vinted-Liste.

Geprüft wurden Worker-Typecheck, Worker-Favoritentests, Erweiterungstests sowie `npm run preflight` (Format, Lint, Typen, betroffene Tests und Angular-Bau); Live-Nachweis mit echtem Vinted-Konto und CI-Läufe stehen noch aus.

## 2026-12-16 - Juna - Live-Schnittstellenprüfung ins Produktions-Deployment einbinden

Die Edge Function `provider-interface-probe` für die Live- und Web-Skript-Prüfungen unter **Server & System → Schnittstellen** wird nun automatisch über das versionierte Funktionspaket (`push-functions`), den isolierten Router, `flipbase-push-gateway` (30 Anfragen/min, 256 KB Antwortlimit, 30 s Timeout) und die `Caddyfile`-Route ausgeliefert. Die Auswahl- und CI-Prüfungen umfassen jetzt ebenfalls Typprüfung, Smoke-Prüfung und Tests für `provider-interface-probe`.

Geprüft wurden das Funktionspaket (`package-push-functions.mjs`), `services/push-worker` (Build und Gateway-Tests), die Deno-Typ- und Funktionstests, die Deployment-/CI-Verträge sowie `preflight` (`format:check`, `lint`, `tsc`, betroffene Tests und Build); die containerisierten Linux-Smoke-Tests stehen mit dem CI-Lauf an.

## 2026-12-16 - Juna - Ordner-Dialog der Vinted-Mediathek ohne Seiten-Neuladen absenden

Beim Bestätigen des Ordner-Dialogs (`#vinted-media-folder-form`) in der Vinted-Mediathek fehlte `[formGroup]="folderForm"` am `<form>`, sodass Angular das native Submit-Ereignis nicht abfing und der Browser die Seite neu lud, statt den Ordner anzulegen oder umzubenennen. Die Formulargruppe ist jetzt gebunden und ein Regressionstest prüft `defaultPrevented` beim Absenden sowie den `createFolder`-Aufruf.

## 2026-12-15 - Juna - Fotos beim Wiederöffnen eines Vinted-Entwurfs geprüft

Im lokalen Chromium-Test blieb das gespeicherte Original nach dem Wechsel zur Entwurfsübersicht und dem Wiederöffnen verfügbar. Der Veröffentlichungsauftrag nutzte den gespeicherten Fotopfad. Nach bestätigtem Verwerfen fehlte das ungespeicherte Foto und der Editor verhinderte die Veröffentlichung. Eine simulierte fehlende Bildreferenz führte bereits beim Öffnen zu einer Meldung.

Drei Browserfälle mit Testdaten und 30 Tests zum Abruf der Originaldateien und zum Veröffentlichungsauftrag bestanden. Der gemeldete Kundenfall bleibt ohne Auftragsdaten offen.

## 2026-12-15 - Juna - Cloud-Konten-Geschenke ohne IP-Vorrat prüfen

In `public.grant_customer_extra` verhinderte die veraltete Prüfung gegen `public.account_beta_free_inventory()` das Verschenken weiterer Cloud-Konten, obwohl neue Cloud-Konten bei Bedarf eigene Proxy-IPs über `marketplace_cloud_ip_purchase` beziehen. Die Vergabe prüft jetzt wie bezahlte Zusatzkonten ausschließlich das aktive Abo, offene Paketwechsel und die Arbeitsplatzkapazität (`public.account_beta_checkout_capacity`, maximal 99.999 Plätze).

Zusätzlich liefert `public.partner_report` die verfügbare Cloud-Kapazität je Kunde mit, sodass die Kundenverwaltung im Dialog „Extra vergeben“ das Maximum anzeigt und ausgeschöpfte Kontingente vorab sperrt. Der Datenbanktest in `supabase/tests/customer-management.test.sql` prüft die Vergabe von 3 Cloud-Konten ohne IP-Vorrat sowie das Überschreiten der Arbeitsplatzkapazität; die lokale Datenbankausführung steht bis zur CI aus.

## 2026-12-15 - Juna - Ordner und kompakte Kacheln für die Vinted-Mediathek

Die Vinted-Mediathek und der Auswahldialog nutzen ab 640 px feste 164-px- bzw. 156-px-Kacheln, sodass beim Verbreitern des Fensters mehr Bilder nebeneinander passen. Neue Ordner (`vinted_media_folders` und `vinted_media_library.folder_id`) gruppieren Bilder mit einer 2×2-Vorschau, Suche, Breadcrumb-Navigation und Drag-and-Drop für lokale Dateien wie auch interne Mediathekbilder; beim Entfernen eines Ordners bleiben die enthaltenen Bilder lose erhalten. Wenn im Inserat-Fotostudio mehrere Bilder mit KI ersetzt werden, legt Flipbase automatisch einen passenden `ai_listing`-Ordner für das Inserat an und ordnet die erzeugten KI-Bilder (inkl. anschließender Tragebilder) dort ein.

Geprüft wurden Service- und Komponententests für Mediathek, Auswahldialog und KI-Ordnerzuordnung sowie Format, Lint, Shared-UI-Prüfung, Migrationsprüfung, betroffene Tests und der Angular-Bau. Datenbank-pgTAP-Tests und End-to-End-Browserläufe stehen bis zur CI aus.

## 2026-12-15 - Juna - Admin-Schnittstellenübersicht und Favoritennachrichten über Vinteds Verkäuferablauf

Der bisherige Endpunkt zum Anlegen von Favoritengesprächen liefert bei Vinted eine Ablehnung (`favorite_create_rejected`). Cloud-Worker und Browser-Erweiterung legen Gespräche aus Favoriten nun über `POST /messaging/main/inquiries` an, prüfen das angelegte Gespräch mit `Read-After-Write-Token` und senden die Antwort über `POST /messaging/main/conversations/{uuid}/replies`.

Die Bestätigung wartet verzögerte Lesekopien über das gelieferte `Read-After-Write-Token` und bis zu zwei kurze Lese-Retries ab, ohne `POST` zu wiederholen. Fachliche `403 FORBIDDEN`-JSON-Antworten auf den neuen Messaging-Endpunkten werden als Ablehnung statt als Kontosperre eingeordnet, Zeilenumbrüche normalisiert, `response.url`-Origins geprüft und fehlende Fehlertexte im Admin-Protokoll sowie in der Favoritenansicht ergänzt.

Ergänzend führt der Admin-Bereich unter „Server & System → Schnittstellen“ (`/admin/interfaces`) alle 14 überwachten Vinted-Endpunkte mit farblich getrennten Methoden-Badges, festen Spaltenbreiten ohne Ladesprung, Frühwarnungen zu Alt-APIs und `core_id_deprecated`, Detail-Drawer sowie einer betreibergeschützten Live-Preflight- und Web-Skript-Prüfung (`provider-interface-probe`) zusammen.

Geprüft wurden der Worker-Typecheck, die Worker-Favoritentests, die Erweiterungstests, die Edge-Function-Tests in Deno, die Shared-UI-Prüfung, der `preflight` sowie die betroffenen Angular- und Modelltests mit simulierten Antworten; der echte Live-Nachweis gegen ein angemeldetes Vinted-Konto und die CI-Läufe stehen noch aus.

## 2026-12-15 - Juna - KI-Verbindungen und einzelne Freigaben

Die Einrichtung zeigt den aktuellen Workspace und die Schritte für die gewählte KI-App. Neue Verbindungen verwenden einzelne Rechte je Bereich und Vinted-Konto. Die persönliche Bestätigung bindet den Auftrag an seinen Inhalt und seine Kennung. Der bisherige Zugriff bleibt bei einer unterbrochenen Neuanmeldung erhalten.

Mit isolierter Datenbank und synthetischem Konto wurden Registrierung, OAuth, Erneuerung, Wiederverbindung, Rechteprüfung und Widerruf geprüft. Die Browserprüfung deckt die Bearbeitung und eine Einzelbestätigung auf Desktop und Mobilgeräten ab. Keine produktiven Verbindungen verändert.

## 2026-12-15 - Juna - KI-Verbindung und Freigaben untersucht

Die [Analyse für Phase 2](implementation/ai-connection-review.md) trennt die Einrichtung im KI-Client von den wirksamen Rechten im Workspace. Öffentliche Anmeldepfade, produktiven Werkzeugstand und lokale Kataloge für vier Rollen verglichen. Alle 17 Funktionstests unter Deno bestanden. Die erneute persönliche Anmeldung und der Abschluss mit beiden KI-Clients stehen aus. Keine Freigaben, Produktivdaten oder Anwendung geändert.

## 2026-12-15 - Juna - Cloud-Anmeldung nach SMS-Unterbrechungen wiederaufnehmen

Die lesende Produktionsprüfung bestätigt eine abgebrochene Einrichtung an einer weiterhin gültigen eigenen IP. Die drei bereits verbundenen Konten liegen auf der ersten IP. Der vierte Browser erreichte die SMS-Abfrage und wurde 18 Sekunden später geschlossen; die Einrichtung wurde anschließend vor ihrer Ablaufzeit abgebrochen. Der erneute normale Login stellte die Zuordnung nicht wieder her.

Der neue Wiederaufnahmeweg verwendet dieselbe Kontoverbindung und ausschließlich ihre historische eigene IP. Kurze Verbindungsunterbrechungen während einer serverseitig bestätigten SMS-Abfrage erhalten die laufende Sitzung begrenzt; Eingaben bleiben bis zur erneuten bestätigten Präsenz gesperrt. Zugangsdaten und Codes werden nicht automatisch wiederholt. Prüfstand und Grenzen stehen in `docs/development/vinted-mobile-login-resume-2026-12-15.md`. Produktivdaten, Proxybestand und laufende Dienste wurden bei der Diagnose nicht verändert.

## 2026-12-15 - Juna - Vinted-Kontoübersicht im Team

Mitarbeiter mit Vinted-Freigabe sehen die vorhandene Kontokarte mit Guthaben, ausstehenden Beträgen und Bewertung sowie den Reiter Bewertungen. Die neue Leseabfrage prüft die aktuelle Kontobindung und die Teamrechte. Der direkte Zugriff auf die Geldbeuteltabelle bleibt gesperrt. Die Oberfläche erlaubt Mitarbeitern weder Auszahlungen noch Profiländerungen.

Mit zwei lokalen Vinted-Testkonten wurden die Einzelbeträge, die Summen, der Wechsel zu den Bewertungen und die gesperrte Auszahlroute geprüft. Die Kontokarte und die Gesamtansicht wurden auf Telefon- und Desktopbreite mit AXE geprüft. Datenbanktests decken auch fremde Konten, eine geänderte Vinted-Bindung und den Entzug der Freigabe ab.

## 2026-12-15 - Juna - Vinted-Systemgespräche und widersprüchliche Lesestände

Bei vier fehlgeschlagenen Abgleichen war die Sitzung bereits sauber geschlossen. Die Anzeige ordnet den Fehler dem betroffenen Abruf zu. Bei widersprüchlichen Angaben zu einem ungelesenen UUID-Gespräch bleibt der bisherige Verlauf erhalten. Der Abgleich übernimmt die bestätigten Daten als Teilstand und protokolliert die Art des Widerspruchs ohne Gesprächsinhalte.

Die Cloud-Prüfung vor Favoritennachrichten erkennt bereits gelesene reine Vinted-Systemverläufe ohne Gesprächspartner anhand ihrer Details. Unklare Verläufe sperren den Versand weiterhin. Neue Ablehnungen durch Vinted nennen im Admin-Protokoll den betroffenen Schritt. Die Fehler wurden mit simulierten Anbieterantworten nachgestellt. Die Betriebsprüfung war rein lesend. Keine Nachrichten nachgesendet, keine Automatik reaktiviert.

## 2026-12-15 - Juna - Bestehende Vinted-Inhalte im Teamkonto anzeigen

Mit Vinted-Freigabe sehen Mitarbeiter die vorhandenen Konten, Gespräche, Artikel, Verkäufe und Versandscheine ihres Teams. Die Dateiregeln berücksichtigen die Freigabe auch bei Mediathek und Inseratfotos. Verbindungsverwaltung und andere Marktplätze bleiben getrennt. Die drei Abfragen für Verkaufsaktionen können die Freigabe mit der erforderlichen Zeilensperre prüfen.

Im isolierten Test stieg die Zahl sichtbarer Vinted-Einträge beim Mitarbeiter von 0 auf dieselben 55 wie beim Inhaber. Nach interner Einladung und externer Einladung über das lokale Testpostfach wurden Annahme und Kontowechsel geprüft. Beide Mitarbeiter konnten Gespräche mit Versandstatus und bestehende Entwürfe öffnen sowie ein Mediathekbild in ein neues Inserat übernehmen. Datenbanktests decken auch fremde Konten und den Entzug der Freigabe ab. Live wurde der Einladungsdialog geprüft. Im Produktivsystem wurden keine Einladungen verschickt oder Mitgliedschaften geändert.

Im lokalen Vinted-Cloud-Test konnte ein Mitarbeiter Käufernachrichten beantworten, Angebote annehmen und ablehnen, ein Gegenangebot abgeben und selbst einen Preis vorschlagen. Die Versandprüfung sperrte alle vier Angebotsaktionen nach Entzug der Vinted- oder Nachrichtenfreigabe. Der externe Gesprächsabruf und die Vinted-Versandbestätigung wurden simuliert.

## 2026-12-15 - Juna - Vinted-Funde früher melden und offene Katalogseiten nachladen

Der Feed plant Abrufe zum nächsten zulässigen Start und prüft das gemeinsame Budget beim Start erneut. Offene Lücken und stark frequentierte Quellen erhalten einen begrenzten Vorsprung. Bis zu drei passende Marken teilen eine erste Seite mit eigener Anschlussprüfung und Rückfall auf Einzelabrufe. Bei unvollständiger Abdeckung bleibt der letzte bestätigte Stand erhalten. Der Dienst kann über mehrere Runden bis Seite 30 nachladen und meldet gespeicherte Treffer direkt je Quelle. Der Browser misst lokal die Zeit vom ersten Fund bis zur sichtbaren Karte. Keine Änderung an laufenden Diensten oder Produktivdaten.

## 2026-12-15 - Juna - Abrufabstände und Nachladen beim Vinted-Feed untersucht

Der Vergleich mit dem Discord-Dienst und 24 lokale Lastsimulationen zeigen, dass zusätzliche Tabs vor allem bei langsamen Antworten helfen. Bei schnellen Antworten lässt der noch unveröffentlichte Entwurf benötigte Folgeseiten aus, weil er das Minutenbudget vor dem nächsten zulässigen Start prüft. Eine getrennte Simulation konnte die Seiten unter demselben Limit nachladen. Zusätzlich wartet der Live-Hinweis auf das Ende der gesamten Abrufgruppe. Die Recherche änderte weder die Dienste noch den Laufzeitcode. Die Korrektur der Planung und der Nachweis im Betrieb stehen aus.

## 2026-12-15 - Juna - Vinted-Feed gleichmäßiger abrufen und kurze Aussetzer prüfen

Die lesende Prüfung ergab in vier Stunden 118 Vinted-Drosselungen und neun separate Fehlereinträge. Der Feed startet standardmäßig höchstens 24 Abrufe pro Minute im Abstand von 2,5 Sekunden. Ein fehlgeschlagenes Dokument oder eine HTTP-200-Seite ohne Katalogdaten wird im normalen Betrieb einmal nachgeprüft. Proben nach einer Pause bleiben auf einen Versuch begrenzt. Verschwundene Unterseiten und Abbrüche beim überwachten Browserneustart lösen keine zusätzliche Fehlersperre für die Quelle aus. Keine Änderung an Produktivdaten oder laufenden Diensten.

## 2026-12-15 - Juna - Teameinladungen und Mitgliederliste direkt aktualisieren

Die Glocke reagiert über einen privaten Nutzerkanal auf interne Einladungen und deren Erledigung. Der Kanal enthält keine Einladungsdaten. Bei offenen Einladungen aktualisiert die bestehende Zugangsprüfung die Mitgliederliste auch nach Annahme oder Ablehnung. Die regelmäßige Prüfung bleibt als Rückfall erhalten. Marktplatzmeldungen, persönliche eBay-Verkaufsentwürfe und Bestandsreservierungen werden entsprechend den Rechten des aktiven Kontos abgefragt.

Im isolierten Browserlauf mit getrennten Sitzungen erschienen Einladungen und angenommene Mitglieder ohne Neuladen. Geprüft wurden interne Suche, lokale E-Mail-Zustellung, Passwortvergabe, Anmeldung, Kontowechsel, gesperrte Links und die zuvor abgewiesenen Hintergrundabfragen. Keine Änderung an Produktivdaten.

## 2026-12-15 - Juna - Vinted-Originalfotos vor der Anbieteraktion prüfen

Der Cloud-Worker prüft alle Originalfotos und benötigten Zusatzdateien nacheinander, bevor der native Inseratablauf startet. Fehler beim Vorab-Lesen lösen weder einen Upload noch eine Löschung aus. Das interne Protokoll zeigt nur den festen Fehlergrund und die Bildposition. Der bestehende Upload und die Sperre bei einem unklaren Ergebnis nach Schreibbeginn bleiben unverändert. Kein Eingriff in Live-Inserate oder laufende Aufträge.

## 2026-12-15 - Juna - Administration und Systemzustand live aktualisiert

Die Übersicht, der Systemzustand und alle Protokollbereiche nutzen private Aktualisierungshinweise. Die Inhalte bleiben in betreibergeschützten Abfragen. Persönliche Lesemarken, ein optionaler Signalton und die Einblendung mit Direktlink helfen beim Beobachten. Beim Lesen einer Diagnose lassen sich neue Einträge gesammelt übernehmen. Fehlende Messwerte und leere Zeiträume bleiben unterscheidbar.

Die isolierte Datenbank nahm die vollständige Migrationsfolge an. Die Berechtigungsprüfung von Realtime verwendet eine leere Prüfzeile. Nach Anpassung der Richtlinie erhielten beide lokalen Testbetreiber den Hinweis, das normale Testkonto blieb ausgeschlossen. Die Datenbanktests prüfen unter anderem persönliche Lesemarken und die zeitliche Seitengrenze. Die Browserprüfung deckt den Weg von der Meldung zur Diagnose und die schmale Ansicht ab.

## 2026-12-15 - Juna - Live-Dashboard für Administration und Systemzustand geplant

Die Übersicht begrenzt die Abfrage auf sechs Meldungen und fasst erst danach Wiederholungen zusammen. Der Plan berücksichtigt deshalb sechs unterschiedliche Vorgänge, getrennte Zustände für aktuelle und fehlende Messwerte, persönliche Lesemarken und die Wiederaufnahme nach einem Verbindungsabbruch.

Eine separate Vorschau mit den vorhandenen Angular-Komponenten und Beispieldaten zeigt Übersicht, Systemzustand und alle sieben Protokollansichten. In Chromium wurden fünf Bildschirmbreiten sowie Testmeldung, Tonsteuerung, Filter, Detailansicht und Verbindungspause geprüft. Die Anwendung und die Datenbank blieben unverändert. Die tatsächliche Live-Zustellung und der Mehrbenutzerbetrieb stehen zur Umsetzung aus.

## 2026-12-15 - Juna - Interne und externe Teameinladungen im Browser geprüft

Auf Stand `5807efe22` führten drei interne und zwei per E-Mail angenommene Einladungen in zwei isolierten Testteams zu fünf passenden Mitgliedschaften. Geprüft wurden der Super-Admin ohne Tarif, die Suche über Nutzername und E-Mail, die Glocke, der lokale SMTP-Empfang, Passwortvergabe, erneute Anmeldung und Kontowechsel mit Neuladen. Ein verbrauchter und ein nach dem Öffnen widerrufener Link blieben gesperrt. Kein Versand an öffentliche Postfächer.

Beim Inhaber blieb die angenommene Einladung auf der geöffneten Teamseite auch nach 65 Sekunden sichtbar. Neuladen aktualisierte die Liste. Im Mitarbeiterkonto wurden Hintergrundabfragen für Marktplatzmeldungen und eBay-Reservierungen wiederholt mit HTTP 403 abgewiesen. Die Teamglocke blieb zugänglich. Keine Änderung am Anwendungscode oder an Produktivdaten.

## 2026-12-15 - Juna - Teamplätze für den Super-Admin freigeben und Einstellungen kompakter gestalten

Im eigenen Konto des Super-Admins entfällt die Platzgrenze für interne und externe Einladungen sowie bei Tarifwechseln. Die Datenbank prüft dafür die geschützte Inhaberzuordnung. In fremden Konten und für gewöhnliche Plattform- und Team-Admins gelten weiterhin die jeweiligen Tarifgrenzen.

Der Einladungsdialog übernimmt den kompakten Entwurf mit den gemeinsamen Flipbase-Bedienelementen. Die interne Suche verlangt eine ausdrückliche Auswahl und verwirft veraltete Treffer. Die Einstellungen verwenden auf dem Desktop kompakte Aktionen und behalten auf Touchgeräten die größeren Trefferflächen. Speichern bleibt beim Zurücknehmen von Änderungen deaktiviert. Ein Browserfall mit unvollständiger Konfiguration hat gezeigt, dass ausgeschaltete Benachrichtigungskanäle dafür einen eindeutigen Ausgangswert benötigen.

Bei der Aktionsübersicht zählt für den Speicherbutton der zuletzt bestätigte Wert. Nach einem Verbindungsfehler lässt sich derselbe Entwurf erneut speichern. Der Browsertest für den Shop prüft den Erhalt der bisherigen Bankdaten beim tatsächlichen Ändern einer Zahlungsmethode.

Bei vergrößerter Schrift und wenig Platz dürfen lange Aktionen weiterhin umbrechen. Der gemeinsame Button kombiniert dafür die kompakte Darstellung mit dem vorhandenen Textumbruch und mindestens 44 Pixeln Höhe auf schmalen Bildschirmen.

## 2026-12-15 - Juna - Vinted-Abgleich und Fortsetzung von Relists

Der Kategoriebaum wird täglich geprüft. Eindeutige Altverweise für Schals übernehmen die passende Abteilung. Bei der Formularauswahl werden verdeckende Dialoge und die verzögert erscheinende Option „Keine Marke“ berücksichtigt. Nach bestätigter Löschung führt eine fehlgeschlagene Veröffentlichung zur manuellen Fortsetzung. Unklare Ergebnisse bleiben zur Prüfung gesperrt. Die Administration fasst gleichartige Meldungen je Auftrag zusammen.

Der Postfachabgleich ordnet neue Gesprächskennungen über die bestätigte bisherige Nummer zu und behandelt unvollständige Abrufe als Teilstand. Die Glocke bündelt parallele Favoritenabfragen und wiederholt vorübergehend fehlgeschlagene Lesezugriffe einmal. Die technische Prüfung der Anbieterstruktur beschränkte sich auf die Liste und ein bereits gelesenes Gespräch im freigegebenen eigenen Konto.

## 2026-12-15 - Juna - Vinted-Kategorien und fehlgeschlagene Relists untersucht

Die Analyse trennt veraltete Kategorieverweise in Entwürfen von verdeckten Formularfeldern, dem Abgleich der Auswahl „Keine Marke“ und unbestätigten Aufträgen. Im Fehlerprotokoll kann der Auftragsstatus mit dem Artikelzustand verwechselt werden. Für Relists nach bestätigter Löschung muss sich die ausstehende Veröffentlichung sicher fortsetzen lassen.

Geprüft wurden der Katalogabgleich, die Formularsteuerung, der Ablauf von Löschung und Veröffentlichung sowie die Zuordnung von Ereignissen zu Aufträgen, Entwürfen und Bildverweisen. Ausschließlich lesende Diagnose. Keine Änderungen an Anwendung oder Produktivdaten und keine echten Veröffentlichungen.

## 2026-12-15 - Juna - Teamkonten, Rollen und Provisionen umsetzen

Die vollständige Datenbankprüfung hat Konflikte mit dem Archiv und bisherigen Leserechten aufgedeckt. Die Korrektur erhält den Archivzugriff für Inhaber, Administratoren und Steuerberater. Sie schützt Unternehmensdateien direkt im Speicher und beschränkt die nachgelagerte Zuordnung für Kleinanzeigen auf Verkäufe mit Inseratskennung.

Die Arbeit am [Teamplan](implementation/team-accounts-and-commissions.md) umfasst interne und externe Einladungen, Kontowahl, benannte Rollen, persönliche Meldungen und die Trennung von Verkauf und Kontoverwaltung. Provisionen verwenden den Satz der erfolgreichen Veröffentlichung und den tatsächlich erzielten Artikelpreis ohne Versand. Storno oder Rückgabe heben den Anspruch einmalig auf. Preisgutschriften ohne Rückgabe lassen ihn unverändert. Die Datenbankprüfungen laufen in einer eigenen lokalen Testinstanz.

## 2026-12-15 - Juna - Kontowechsel und Provisionen für Teams planen

Der [Umsetzungsplan für Team & Rollen](implementation/team-accounts-and-commissions.md) beschreibt interne und externe Einladungen, den Wechsel zwischen eigenen und fremden Konten sowie die Grenzen der Verkaufsrechte. Er hält Konflikte bei Steuerberaterzugriff, Marktplatzfreigaben, KI-Verbrauch und Benachrichtigungen fest und zeigt, wie bestätigte Inserate und Relists zu nachvollziehbaren Provisionen führen. Die vorgeschlagenen Abrechnungsregeln sind noch offen. Anwendung und Datenbank bleiben unverändert.

## 2026-12-15 - Juna - Gespeicherte Inseratvorlagen löschen

Im Vinted-Editor lässt sich eine gespeicherte Vorlage nach Bestätigung ihres Namens löschen. Die Änderung nutzt die bestehende Datenbankfunktion mit Versionsprüfung. Der aktuelle Entwurf und andere Vorlagen bleiben erhalten.

Separat gemeldet wurde ein gelegentlicher Bildfehler beim Veröffentlichen. Die Vorschau zeigt die Bilder, beim Veröffentlichen erscheint „Datei konnte nicht geladen werden“. Erneutes Hinzufügen hilft laut Kundenmeldung manchmal.

## 2026-12-15 - Juna - Automatischen Vinted-Login an die Desktop-Bedienung anbinden

Nach bestätigtem Erfolg der manuellen Anmeldung in derselben Cloud verwendet
die automatische Eingabe dort ebenfalls die vorhandene native Maus und Tastatur.
Der Adapter misst die Zuordnung zwischen Desktop- und Seitenkoordinaten anhand
echter Mausereignisse, prüft das getroffene Element und hält Zugangsdaten aus
Prozessargumenten heraus. Fokusverlust, Navigation und geänderte Felder brechen
den Vorgang ab; laufende Tastatureingaben erhalten ein Abbruchsignal. Auch
Cookie-Schaltfläche und Absenden verwenden diesen Kanal. Eine fehlgeschlagene
native Bedienung wechselt nicht auf eine zweite Eingabemethode.
Die Bereitschaftsprüfung liest den Seitenzustand ohne Playwright-Probeklick,
weil auch dieser intern Mausereignisse sendet. Späte Cookiebanner werden
ausdrücklich über die Desktop-Steuerung geschlossen.
Das Sitzungsimage erzeugt seine bereits konfigurierte deutsche UTF-8-Locale,
damit die native Texteingabe auch Umlaute und Sonderzeichen verarbeitet.
Eine feste, per Prüfsumme verifizierte Upstream-Version von `xdotool` ersetzt
das alte Paket mit fehlerhafter Shift-Maske für große Latin-1-Zeichen.
Die Imageprüfung vergleicht weiterhin die vollständigen Unicode-Feldwerte.
Die native Texteingabe behält den Standardtakt des Werkzeugs; die bisherige
Beschleunigung auf eine Millisekunde entfällt.
Der bestehende Veröffentlichungstest berücksichtigt bei seiner Diagnose jetzt
die zulässigen Momentaufnahmen während eines Seitenwechsels. Ungültige Antworten,
fremde Ziele und die Grenze eines Schreibvorgangs bleiben unverändert geprüft.

Die bestehende Freigabe und die Grenze von einem Absendeversuch bleiben erhalten.
Eine späte Änderung von Feldwerten wird bis unmittelbar vor dem nativen Klick
erneut geprüft. Der bestehende Imagecheck erhält einen gezielten Ablauf mit
echtem Chrome, Xvfb und Fensterleiste; alle Anbieterantworten sind synthetisch.
Er sperrt tatsächliche Playwright-Eingaben und prüft Unicode, vorbefüllte Felder,
Cookie-Fokus, Tabwechsel, Feldänderungen sowie bestehende und neue Prüfzustände.
Die erfolgreiche Annahme durch Vinted muss nach Veröffentlichung weiterhin mit
dem betroffenen Konto bestätigt werden.

## 2026-12-15 - Juna - Erneute Vinted-Sperre nach dem Login-Rollout geprüft

Der Produktionsrollout von PR 918 ist für 12:22 Uhr MEZ einschließlich Worker,
Broker und Sitzungs-Runtime nachgewiesen. Ein neuer automatischer Anmeldeversuch
um 12:59 Uhr erreichte nach einmaligem Absendeversuch die spätere Kontoprüfung;
dort wurde etwa 1,8 Sekunden nach Beginn des Klicks eine sichtbare Sperr- oder
Prüfseite erkannt. Der Betreiber bestätigt die Uhrzeit und eine erfolgreiche
manuelle Anmeldung in derselben Flipbase-Cloud; die direkte Kundenzuordnung
ist in den Ereigniszeilen weiterhin nicht enthalten.
Der später veröffentlichte Dashboard-Stand ersetzte die Worker-Runtime nicht.

Das kurz sichtbare Einrichtungsfenster endet regulär nach der Cloud-Bereitstellung,
bevor die Anmeldung beginnt. Automatische Playwright-Eingaben und manuelle
Desktop-Eingaben waren im untersuchten Produktionsstand unterschiedliche Wege; der konkrete Auslöser der Sperre
ist aus den bisherigen Phasenmeldungen nicht ableitbar. Der
[Diagnosebericht](development/vinted-login-repeat-block-2026-12-15.md) trennt
beobachteten Ablauf, technische Unterschiede und offene Nachweise. Keine
Produktionsänderung und keine zusätzliche Kundenanmeldung ausgelöst.

## 2026-12-15 - Juna - Erstattungen und Verkaufsgewinn in der Übersicht

Für den Vergleich mit früheren Zeiträumen berücksichtigt die Übersicht Teilgutschriften und vollständige Retouren ab ihrem Buchungstag. Bei fehlendem Wareneinsatz bleibt der Umsatz sichtbar, Verkaufsgewinn und Marge bleiben offen. Das Ergebnisdiagramm zeigt die Kosten getrennt nach Wareneinsatz, Verkaufskosten, Einkäufen und Betriebsausgaben. Bei Maus-, Touch- und Tastaturbedienung richtet sich die Einblendung nach der gewählten Balkengruppe und dem verfügbaren Platz. Bestehende Buchungen bleiben unverändert.

Die Übersicht verwendet auch bei gespeichertem Widescreen-Modus ihre normale Ansicht. Der Schalter entfällt auf dieser Seite. Die Einstellung für andere Seiten bleibt erhalten. Die Kennzahl heißt kurz „Gewinn“.

## 2026-12-15 - Juna - Originalfotos nach dem Bearbeiten im Inserat veröffentlichen

Nach dem Drehen oder Zuschneiden eines neu hinzugefügten Fotos im Vinted-Fotostudio konnte der Editor das Foto anzeigen, übersprang beim ersten Veröffentlichen aber den Upload des Originals. Das Fotostudio hält jetzt die unveränderte Datei fest. Drehung und Zuschnitt bleiben Einstellungen für die Ausgabe. Zwei Editor-Tests reproduzieren den Fehler vor der Korrektur und bestätigen den Upload danach. Ob die Kundenmeldung auf demselben Ablauf beruht, ist offen.

## 2026-12-15 - Juna - Kennzahlen und Ergebnisdiagramm geprüft

Die Analyse vergleicht Umsatz, Wareneinsatz, direkte Kosten, Betriebsausgaben und Marge für die Jahresübersicht und die Plattformfilter. Bei einer Erstattung nach dem Vergleichsstichtag wird der Umsatz bereits vermindert, während der Wareneinsatz noch enthalten ist. Die Position der Diagrammeinblendung verdeckt die gewählte Balkengruppe. Die Prüfung umfasst bestehende Tests, eine unabhängige Gegenrechnung und lokale Browserfälle mit Beispieldaten. Anwendungslogik und Buchungen bleiben unverändert.

## 2026-12-15 - Juna - Support-Center für Teammitglieder

Der Seitentitel und das Schild in der Kopfzeile heißen für Support-Mitarbeiter „Support-Center“. Die Administration für Plattformadministratoren und alle Berechtigungen bleiben unverändert.

## 2026-12-15 - Juna - Teameinladungen und Rückkehr aus dem Support

Offene Einladungen bleiben unabhängig vom Benachrichtigungsverlauf über der Liste angeheftet. Das X schließt die Einladung ohne Entscheidung. Nach der Annahme öffnet das Schild direkt die freigegebenen Aufgaben der Administration. Der Rückweg aus Team und persönlichem Support prüft den Kontozugang. Die Zugangsseite unterscheidet einen bestätigten Ablauf von fehlenden Kontodaten und leitet aktive Konten zur Übersicht. Supportrechte und Marktplatzfreigaben bleiben getrennt.

## 2026-12-15 - Juna - Zuletzt verwendete Emojis

Die Uhr am Anfang der Kategorieleiste öffnet den persönlichen Emoji-Verlauf. Chat und Ticketantworten verwenden pro Flipbase-Konto denselben Verlauf im jeweiligen Browser. Erfolgreich eingefügte Emojis erscheinen mit der gewählten Hautfarbe und ohne Dopplungen, die neuesten zuerst. Ohne Verlauf startet die Auswahl bei den Smileys.

## 2026-12-15 - Juna - Community-Zugang und kompakte Emoji-Auswahl

Community & Support bleibt in der Kopfzeile erreichbar. Der doppelte Eintrag in der Seitenleiste entfällt auf Desktop und Mobilgeräten. Die Administration behält ihren eigenen Zugang zu Teamtickets und Moderation. Im Chat und bei Ticketantworten öffnet sich die Emoji-Auswahl direkt am Eingabefeld mit Kategoriesymbolen, Suche und einem scrollbaren Raster. Hautfarben bleiben auswählbar.

## 2026-12-15 - Juna - Bestehende Konten für Teameinladungen auswählen

Die Mitgliederverwaltung zeigt beim Öffnen des Einladungsdialogs eine durchsuchbare Tabelle mit Namen und E-Mail-Adressen. Die Administration kann seitenweise durch bestätigte, einladbare Flipbase-Konten blättern. Eine neue Suche oder ein Seitenwechsel setzt die Auswahl zurück. Die bestehende Rollenprüfung und die Prüfung beim Versenden bleiben erhalten.

## 2026-12-15 - Juna - Community im Kopfbereich und direkte Benachrichtigungen

Community & Support ist im Kopfbereich der App und der eigenständigen Team- und Supportseiten erreichbar. Die Administration bleibt in der Seitenleiste. Der Zähler für private Nachrichten verwendet den persönlichen Lesestand unabhängig von der Glocke. Neue Hinweise führen zur konkreten Nachricht, Erwähnung oder Ticketantwort. Ältere Hinweise bleiben nutzbar. Tests decken unter anderem Nutzerwechsel, Teamrechte und die mobile Navigation ab.

## 2026-12-15 - Juna - Interne Flipbase-Betriebsmessung vorbereiten

Der private Host-Sampler erfasst CPU, RAM, belegten und freien Platz, Größen von Mediathek, Datenbank und Protokollen sowie Zustand von Worker und Feed. Er unterscheidet kurze Spitzen, wiederholt hohe Last, knappen Speicher und fehlende Messwerte. Bezahlte Zugangszeiträume und KI-Kostenschätzungen werden nur als Summen aufgenommen. Kunden-Schnittstellen und der öffentliche Deployment-Status bleiben unverändert. Host-Installation, Stripe-Abgleich und privater 10-Uhr-Versand folgen erst nach Prüfung der Live-Datenquellen.

## 2026-12-15 - Juna - Drawer-Fix für PR und Veröffentlichung vorbereiten

Nach der ausdrücklichen PR- und Merge-Freigabe wird der geprüfte Drawer-Fix mit dem aktuellen Hauptzweig einschließlich der Anmelde- und Artikelstatuskorrekturen zusammengeführt. Der lokale Vorabcheck wird am integrierten Stand ausgeführt; die ausgewählten GitHub-Prüfungen folgen vor dem Merge. Der gesonderte Entwurf zur Kontoeinrichtung gehört nicht zu diesem PR.

Im ersten Lauf von PR #908 las der Reduced-Motion-Browserfall den DOM vor Angulars Renderabschluss. Die lokal reproduzierte Messlücke ist behoben: Direkt beim Schließen dürfen weder Fläche noch Hintergrund eine Ausfahranimation starten; erst anschließend wartet der Test auf DOM-Abbau und Rückfokus. Fünf Wiederholungen bestehen. Eine absichtlich wieder aktivierte Ausfahrt wird zuverlässig erkannt. Der Anwendungscode bleibt unverändert.

## 2026-12-14 - Juna - Aktionen-Drawer ruhig öffnen und schließen

Nach Freigabe der Diagnose verhindert die äußere Fläche des rechtsbündigen Drawers den durch den Startfokus ausgelösten Scrollsprung. Beim Schließen fährt die Leiste von ihrer aktuellen Position aus und hält Fokusfalle und Hintergrundsperre bis zum Abschluss. Mehrfache Schließbefehle, schnelles Wiederöffnen und reduzierte Bewegung werden berücksichtigt. Die anderen Modalvarianten behalten ihr bisheriges Verhalten. Komponentenprüfungen und echte Zwischenframes im Browser sichern die Korrektur ab; der [Nachweis](development/actions-drawer-motion-analysis-2026-12-14.md) trennt lokale Prüfungen von der noch ausstehenden CI und Veröffentlichung.

## 2026-12-14 - Juna - Changelog-Konflikt in PR #906 auflösen

Den aktuellen Hauptzweig einschließlich der Anmeldekorrekturen aus PR #905 in den Prüfstatus-Zweig übernommen. Der einzige Konflikt betraf zwei neue Einträge am Anfang dieses Protokolls; beide Einträge bleiben vollständig erhalten. Die Code-, Test- und SQL-Änderungen ließen sich ohne Konflikt zusammenführen.

## 2026-12-14 - Juna - Vinted-Prüfstatus im Kleiderschrank mit Spinner darstellen

Eine lesende Stichprobe auf einer temporären Profilkopie für `#5 Nina Vintage` (Artikel `11218345806`) zeigte, dass Vinted geprüfte Inserate im Standard-Kleiderschrank mit `is_hidden: true`, `is_processing: false` und `item_alert_type: "delayed_publication"` sowie in der Bearbeitungsabfrage mit `item_alert.item_alert_type: "delayed_publication"` ausliefert. Der Kontoabruf von Worker und lokaler Erweiterung ordnet diesen Zustand jetzt vor `hidden` als `processing` ein und holt das Veröffentlichungsalter nach, sobald der Artikel auf `active` wechselt. Beim direkten Veröffentlichen bestätigt der Worker übereinstimmende `delayed_publication`-Inserate als `processing`.

Die neue Migration `20261214221500_vinted_processing_publication_state.sql` ergänzt die zugehörigen Datenbankfunktionen und Trigger, damit `processing` erhalten bleibt und unbestätigte Speicherversuche mit Fotobeleg oder Abgleich auch während der Prüfung abgeschlossen werden. Im Kleiderschrank werden geprüfte Artikel in Kachel- und Listenansicht ausgegraut, zeigen einen Spinner mit „Vorgang wird geprüft“ ohne doppeltes „Versteckt“-Badge und sperren Bearbeitungs-, Preis-, Rabatt-, Relist- und Löschaktionen bis zur Freigabe.

## 2026-12-14 - Juna - Login-Abbrüche und Diagnose mit PR 905 zusammenführen

Die vorbereiteten Abbrüche bei 2FA, Cookiefehlern und während der einmaligen
Sitzungswiederherstellung ergänzen den bereits gemergten PR 905. Dessen Phasenmeldungen,
Sperrerkennung und Pause wiederholter Kontoprüfungen bleiben erhalten. HTTP-API,
Browser-Adapter und isolierter Browserprozess verwenden dieselbe kurzlebige
Vorgangskennung. Relative Zeiten werden ohne prozessfremde Zeitstempel übergeben.

Der Beginn der Formularübermittlung wird vor dem Klick festgehalten und zusammen
mit den folgenden Phasen durch den vorhandenen Browserkanal zurückgemeldet. Dadurch
bleibt der Übermittlungsstand auch bei unmittelbar anschließender Challenge oder
Codeeingabe erhalten. Diagnosefelder werden eng geprüft; fehlerhafte Ausgaben
verändern weder Anmeldung noch Freigaben. Der öffentliche Statusvertrag und die
separate Bestätigung der Kontoidentität bleiben bestehen.

130 gezielte Workerfälle bestehen am zusammengeführten Stand, darunter der echte
JSON-Rundweg der Diagnose durch den isolierten Browserkanal. Worker-Typprüfung und
Worker-Bau sind erfolgreich. Die vier ergänzten Browserfälle werden in CI geprüft;
der reguläre Download des lokal fehlenden Chromium-Builds wurde mit HTTP 403
abgewiesen. Keine echten Vinted-Anmeldungen oder Anbieteranfragen.

Nach dem zwischenzeitlichen Merge von PR 906 wurde dessen Stand übernommen. Der
einzige Konflikt betraf die neuen Einträge am Anfang dieses Protokolls; beide Seiten
bleiben vollständig erhalten. Am Anmeldecode war keine Konfliktauflösung erforderlich.

Der bestehende Browserfall zur Sperre nach dem Absenden erwartet jetzt beide
Diagnosephasen (`submit_started`, `post_submit`) mit derselben Vorgangskennung.
Die Prüfung auf genau eine tatsächliche Formularübermittlung bleibt erhalten.

## 2026-12-15 - Juna - Kundenanmeldung anhand der Produktionsdiagnose prüfen

Die erfolgreiche Veröffentlichung von PR 907 ist über den Produktionslauf
49414246731 belegt: Worker, Broker und Sitzungs-Runtime wurden am 15. Dezember um
00:58:26 MEZ auf dem vorgesehenen Stand bestätigt. Die betreffenden
Anmeldebausteine sind im inzwischen aktuellen Hauptzweig unverändert.

Eine lesende Abfrage des Workerprotokolls im gemeldeten Supportzeitfenster liefert
einen Vorgang mit fünf zusammengehörigen Diagnoseereignissen. Beide Eingabeschritte
und der Anmeldeklick kehren erfolgreich zurück. Die anschließende Kontoprüfung
meldet zunächst ein unbekanntes Ergebnis und erkennt rund vier Sekunden nach dem
Beginn des einmaligen Übermittlungsversuchs einen sichtbaren Prüf- oder Sperrzustand.
Das belegt den erreichten Browserschritt, weder den Empfang eines Login-POSTs durch
Vinted noch dessen konkreten Sperrgrund. Der Kundeneintrag und die vorhandenen
App-/Abrufprotokolle wurden ebenfalls lesend geprüft. Kundendaten und vollständige
Produktionsereignisse werden hier nicht übernommen.

Als Ergänzung bleibt die eindeutige Supportzuordnung offen: Die Vorgangskennung
wird bisher weder mit einer Kunden-/Sitzungsreferenz dauerhaft verknüpft noch an
die Oberfläche zurückgegeben. Dadurch bleibt die Zuordnung dieses Vorgangs zum
gemeldeten Kunden eine zeitliche Korrelation. Der bestehende Diagnosewert fasst
sichtbare Sicherheitsprüfungen und blockierte Sitzungen zusammen; der konkrete
Prüftyp und die Antwort auf den Login werden nicht erfasst.

Zusätzlich fehlt der Kundenverwaltung eine kurze, feste Kundennummer. Als eigener
Folgepunkt ist eine serverseitig vergebene, unveränderliche Supportnummer für das
Flipbase-Konto mit Suche, Anzeige und Kopierfunktion festgehalten. Nutzerzugang,
Kontozuordnung, Abonnement und Stripe-Kennung bleiben getrennte Identitäten. Vor
einer Umsetzung muss die Betreiberabfrage das fachlich richtige Konto bestimmen;
die derzeitige Auswahl der zeitlich ersten Mitgliedschaft reicht dafür nicht
in jedem Altfall aus.

Reine Diagnose und Dokumentation: keine erneute Anmeldung, keine Anbieteraktion,
keine Änderung an Laufzeitkonfiguration, Authentifizierung oder Kundendaten.

## 2026-12-15 - Juna - Vinted-Anmeldedaten über Klicks und Tastatur eingeben

Nach dem gemeldeten Unterschied zwischen erfolgreicher manueller und erfolgloser
automatischer Eingabe verwendet die Anmeldung ein bereits geöffnetes, vertrauenswürdiges
Vinted-Loginformular weiter. Der bisherige bedingungslose Seitenaufruf entfällt in
diesem Fall. Sichtbare Prüfungen und Codeeingaben werden schon vor einer möglichen
Navigation erhalten.

Benutzername und Passwort werden angeklickt, vorhandener Inhalt über die Tastatur
entfernt und zeichenweise eingegeben. Der anschließende Feldwechsel löst auch die
Änderungsereignisse der Seite aus. Jede Tastaturaktion verwendet den konkreten
Feld-Locator und behält Freigabeprüfung und Abbruchsignal. Vor dem einmaligen
Anmeldeklick wird ohne Protokollierung der Eingabewerte geprüft, ob beide Felder
noch die vorgesehenen Werte enthalten. Die getrennte Bestätigung der Kontoidentität,
das Anhalten bei sichtbaren Prüfungen und die Grenze von einer Übermittlung bleiben
erhalten.

Gezielte Regressionen prüfen die Ereignisfolge eines vorbefüllten Formulars,
ausbleibende Neuladung, bereits sichtbare Prüfzustände und veränderte Eingabewerte.
Dies korrigiert die Unterschiede im Browserablauf; der konkrete Vinted-Sperrgrund
ist damit weiterhin nicht nachgewiesen. Es wurden keine Kundenanmeldungen ausgelöst.

## 2026-12-14 - Juna - Login-Korrektur mit PR 905 abgleichen

Der bereits gemergte PR 905 ergänzt Phasendiagnose, direkte Sperrerkennung und die
Pause wiederholter Kontoprüfungen. Die hier vorbereiteten Abbrüche bei 2FA,
Cookiefehlern und während der Wiederherstellung sind darin noch nicht enthalten.
Eine isolierte Gegenprobe am Merge `d2c1b44f` besteht dessen sieben Login-Unitfälle;
von unseren 15 Loginfällen bestehen dort sechs und scheitern neun. Auf unserem
Korrekturstand bestehen dieselben 15 Fälle. Alle Gegenproben verwenden synthetische
Seitenobjekte ohne Anbieteranfragen.

Die neue Diagnose erzeugt in HTTP-Schicht und Browser-Helper getrennte
Vorgangskennungen. Bei einer direkt nach dem Absenden erkannten Prüfung bleibt der
HTTP-Übermittlungszähler außerdem auf null. Bei der späteren Zusammenführung müssen
die Diagnoseexporte erhalten und die Kennung sowie der tatsächliche
Übermittlungsstand durchgängig verbunden werden. Eine Zusammenführungsprobe meldet
Konflikte in Login-Helper, dessen Unittests und diesem Protokoll. Reine Analyse;
keine Änderung am Anmeldecode und keine Veröffentlichung.

## 2026-12-14 - Juna - Vinted-Anmeldung bei Prüfungen sofort anhalten

Die Anmeldung stoppt bei einem Wechsel zur Codeeingabe auch dann, wenn das vorherige
Formular noch sichtbar ist. Ein bereits erkannter Prüfzustand bleibt bei einer
anschließend fehlgeschlagenen Seitendiagnose erhalten. Beim optionalen Cookiebanner
wird nur das Ausbleiben des Banners toleriert; Fehler beim Schließen beenden den Ablauf.
Ein Fehler im spät ausgelösten Cookiehandler bricht die wartende Playwright-Aktion
über ein Signal ab. Der ursprüngliche Grund bleibt ausschließlich im Speicher und
gelangt weder als Ereignisfehler noch als Abbruchnachricht nach außen.

Vor der einmaligen Wiederherstellung auf der Erneuerungsseite werden Berechtigung,
sichtbare Sicherheitsprüfung und aktuelle Route erneut geprüft. Die beiden
Anmeldecookies werden gemeinsam mit einem engen Namens- und Domainfilter entfernt.
`submitted` bestätigt weiterhin nur die Formularaktion; die separate Kontoprüfung
und der Schutz vor wiederholtem Absenden bleiben erhalten.

Sieben neue Unitfälle reproduzierten die Fehler am unveränderten Stand. Nach der
Korrektur bestehen alle 15 Login-Unitfälle einschließlich zweier zusätzlicher
Handlerfälle. Insgesamt bestehen 118 gezielte Worker-Tests sowie Typprüfung und
Worker-Bau. Vier ergänzte Browserfälle prüfen
sichtbare alte Formulare und Zustandswechsel während der Wiederherstellung. Ihre
Ausführung steht aus: Der passende Chromium-Build ist lokal nicht vorhanden und
sein regulärer Download wurde mit HTTP 403 abgewiesen. Keine echten Vinted-Anmeldungen.

## 2026-12-14 - Juna - Phasen-Diagnose, Polling-Pause und Offline-Tests für Vinted-Anmeldungen

Der Worker protokolliert für reguläre Vinted-Anmeldungen nun datensparsame Phasenmeldungen mit kurzlebiger Vorgangskennung, relativer Zeit, Phase, Anzahl der Übermittlungsversuche, Ergebnis (`unknown` bei unklarem Ausgang) und Abbruchart, ohne URLs, IPs, Seiteninhalte, Cookies oder Zugangsdaten. Die Sichtbarkeitsprüfung erkennt neben Prüffenstern auch direkte Sperrhinweise („Deine Sitzung wurde blockiert“) vor dem Formular. Im Anmeldedialog pausiert die Hintergrundprüfung nach einer unveränderten Sperr- oder Prüfseite ohne Nutzereingabe und läuft nach einer Eingabe in der Vorschau wieder an. Neue Offline-Tests prüfen manuellen und automatischen Einstieg, Sperren vor und nach dem Absenden, lösbare Prüfungen sowie Verbindungs- und Benutzerabbrüche.

## 2026-12-14 - Juna - Bilder und Vinted-Ansichten zwischenspeichern

Signierte Bildadressen für Vinted-Entwürfe, Originalfotos, Mediathek und Tragebild-Vorlagen laufen nun über einen gemeinsamen Sitzungs-Cache (`MarketplaceSignedUrlCacheService`), sodass der Browser-Cache Fotos über Seitenwechsel hinweg wiederverwendet statt jedes Mal neue Tokens anzufordern. Der allgemeine `MediaService` trennt seinen Zwischenspeicher jetzt über die Nutzer-ID statt das kurzlebige Zugriffstoken, damit stille Token-Erneuerungen den Bildcache nicht leeren.

Ein neuer Sitzungs-Cache für Vinted-Ansichten (`VintedWorkspaceCacheService`) bewahrt Kontoliste, Konto-Snapshots, Gesprächsverläufe, Cloud-Kapazität, Cloud-Einrichtungsstatus, Kontovorschauen sowie Entwurfs- und Mediathek-Listen über Seiten- und Kontowechsel hinweg auf und leert sich bei Abmeldung oder Nutzerwechsel vollständig. Der Vorababruf im Vinted-Bereich berücksichtigt nun auch ausgeblendete gesperrte Konten und das Postfach, gespeicherte Erstseiten werden sofort angezeigt und still im Hintergrund abgeglichen, und sichtbare Vorschaubilder oberhalb der Falte laden priorisiert.

## 2026-12-14 - Juna - Aufspringen des Aktionen-Drawers untersucht

Der Startfokus scrollt die äußere Drawer-Fläche während ihrer Einfahranimation. Eine isolierte Chromium-Gegenprobe bestätigt den Sprung bei sofortigen und nachladenden Inhalten sowie beim Wiederöffnen. Sieben gezielte Szenarien in der echten Angular-Ansicht belegen zusätzlich die Ursache und eine auf den Aktionen-Drawer begrenzte Gegenprobe mit `overflow: clip`; Escape und Rückfokus bleiben dabei intakt. Die bisherigen Bewegungstests betrachten nur den Start-Keyframe und die Endposition. Der [Umsetzungsvorschlag](development/actions-drawer-motion-analysis-2026-12-14.md) berücksichtigt auch das bisher sofortige Schließen. Die Anwendungsdateien bleiben bis zur Freigabe der Umsetzung unverändert.

## 2026-12-14 - Juna - Dialog nach erfolgreicher Cloud-Einrichtung schließen

Wer nach dem ersten erfolgreichen Datenabruf den Fortschrittsdialog schließt, kehrt direkt zur Kontenliste zurück. Flipbase gibt die abgeschlossene Einrichtung ohne Abbruch frei. Bei laufendem oder fehlgeschlagenem Abruf bleibt der Anmeldedialog erhalten.

## 2026-12-14 - Juna - Eingaben im Cloud-Browser begrenzen

Eine Ziehbewegung wird verworfen, sobald sie das Browserbild verlässt oder sich die Vorschau während der Eingabe verschiebt. Der Anmeldedialog unterscheidet einen erkannten Verbindungsabbruch von einem allgemeinen Sitzungsende. Der Hinweis berücksichtigt, dass Vinted im Prüffenster auch eine blockierte Sitzung anzeigen kann. Der Auslöser einer externen Sicherheitsprüfung lässt sich aus den Sitzungsdaten allein nicht bestimmen.

## 2026-12-14 - Juna - Abbruch einer Cloud-Anmeldung untersucht

Die Analyse trennt die externe Sicherheitsmeldung, den gemeldeten Seitenwechsel und das Ende des Anmeldedialogs. Ein isolierter Test der Eingabeübertragung bestätigt, dass Ziehbewegungen über den oberen Vorschaurand am oberen Rand des Serverbildschirms enden. Ob das den Seitenwechsel ausgelöst hat, ist offen. Keine Änderung an der Anmeldung oder an Konten.

## 2026-12-14 - Juna - Durchgehende Tarifanimationen, gemeinsamer Footer und Cloud-Konten-Ansicht

Die Partikel im „Tarife entdecken“-Link der Seitenleiste und in allen Tarifköpfen laufen ohne Einmalstopp durchgehend über die volle Höhe und achten weiterhin auf „Bewegung reduzieren“. Der Hinweistext „Wähle eine Leistung für mehr Details.“ und sämtliche Pause-Schaltflächen unter FlipBase-Tarife, KI-Credits und Vinted Sniper sowie der zugehörige Pausenzustand entfallen.

Alle vier Tarifbereiche zeigen darunter denselben Hinweisblock mit Zahlungsarten, Stripe-Hinweis und Rechtstexten. Der Bereich „Cloud-Konten“ nutzt ein zweispaltiges Layout mit Funktions- und Tarifübersicht neben der Buchungskarte statt einer einzelnen Box.

## 2026-12-14 - Juna - Cloud-Konten in der Kundenverwaltung

Die Kundenverwaltung zeigt in der sortierbaren Spalte „Aktive Konten“ ohne Abo nur die Zahl aktiver Cloud-Konten. Bei Abos erscheint zusätzlich die Gesamtzahl der Plätze einschließlich Zusatzplätzen und Geschenken. Erst beim Öffnen der Details liefert der Worker nach Betreiberprüfung verifizierte Adressen und die zugeordneten Konten. Es entsteht keine zusätzliche Kopie der IP-Adressen in der Datenbank.

## 2026-12-14 - Juna - Begrenzte Einführung der Cloud-Zuordnung

Die Migration stellt keine bestehenden Konten automatisch um. Eine private Freigabe je Inhaber steuert die Kapazität, den Nachkauf und die Zusammenlegung. Ohne Freigabe bleibt die bisherige Einzelzuordnung bestehen. Bei einem Entzug vor Abschluss kehrt ein laufender Wechsel zur bisherigen Zuordnung zurück.

## 2026-12-14 - Juna - Bestandsprüfung und Zahlungswechsel

Die Bestandsprüfung vergleicht Cloud-Zuordnungen, Profile und Mietstatus vor der Umstellung. Der neue Worker kann eine ausschließlich vom Betreiber hinterlegte Zahlungsänderung beim Start übernehmen. Der bisherige Dienst bleibt bis zur Veröffentlichung unverändert.

## 2026-12-14 - Juna - Cloud-Plätze und Laufzeiten

Die Cloud-Einrichtung nutzt den Bestand des jeweiligen Inhabers. Die Datenbank schützt die Platzvergabe bei parallelen Anfragen. Ein Wechsel hält die bisherige Verbindung bis zur bestätigten Profilzuordnung fest. Nach Ende eines Zusatzplatzes kann ein freier Tarifplatz das Konto übernehmen.

Der Verlängerungsdienst prüft den Anbieterstand nach Änderungen. Ausgemusterte Verbindungen werden nicht reaktiviert. Paketbeschreibungen, Bestellbestätigungen und Kontodialoge nennen den gebuchten Leistungsumfang. Bestehende Vertragsdokumente bleiben unverändert.

## 2026-12-14 - Juna - Detailanalyse der Cloud-Anbindung

Für Phase 1 des internen Umsetzungsplans sind die Kontoeinrichtung, Verlängerung, Profilbereinigung und Paketbeschreibungen geprüft. Ein lesender Bestandsvergleich und ein Probelauf mit abgefangenen Änderungen ergänzen die Codeanalyse. Der vertrauliche Bericht bleibt außerhalb des Repositorys.

Keine Änderung an Anwendung, Produktionsdaten, Profilen oder Bestellungen. Die Umsetzung wartet auf Freigabe.

## 2026-12-14 - Juna - Phasenplan nach dem Umbau

Der interne Umsetzungsplan ordnet acht Themen nach dem Abschluss von PR #898. Die erste Phase prüft Cloud-Konten, Schnittstellen und bestehende Leistungszusagen. Die Analyse trennt Codebefunde von offenen Fehlerursachen. Vor der Umsetzung jeder Phase steht die Freigabe ihres Detailplans.

Grundlage sind Quellcode, Datenbankschema und vorhandene Dokumentation. Keine Änderungen an Anwendung, Verträgen oder Produktivdaten. Keine Live- oder Anwendungstests.

## 2026-12-14 - Juna - Paralleltests mit geschützter Inhaberrolle

Die Cloud- und Galerietests entfernen beim Aufräumen das Testkonto mitsamt seiner Mitgliedschaft. Die Galerie verwendet ein Testkonto mit aktiver Bestandsführung. Der Push-Test verwendet für die Favoriteneinstellung die zulässige Adminrolle. Inhaberschutz und Produktivdaten bleiben unverändert.

Der erste GitHub-Lauf bestand alle 7.104 SQL-Fälle und scheiterte anschließend beim Aufräumen der Cloud-Reservierung. Der Fehler und der unzulässige Rollenwechsel im Push-Test waren lokal reproduzierbar. Nach der Korrektur bestanden alle neun nachgelagerten Datenbankprüfungen und der gesonderte Galerietest in einer isolierten Datenbank.

## 2026-12-14 - Juna - Testumfang und GitHub-Prüfungen

Die [Nachprüfung von Phase 1](cleanup/phase-1-tests-and-pipeline.md#abschluss-am-14-dezember-2026) bündelt wiederholte Prüfungen für Farben und Bediengrößen. Alle neun Einstellungsseiten prüfen auch die Telefonbreite. Nach einem Designwechsel misst AXE die endgültigen Farben. 28 doppelte Einkaufsfälle und acht reine Erzeugungstests entfallen. Die reguläre Browserliste sinkt von 564 auf 494 Fälle.

Der Cleanup-Zweig verteilt 434 ausgewählte Browserfälle auf acht Jobs, davon drei mit Datenbank. Der SQL-Test der Referenzbibliothek bleibt separat. Das zusätzliche Entwicklungspaket entsteht auf Anforderung. Die Auswahl unterscheidet neue lokale npm-Befehle von Änderungen am Bau oder an Abhängigkeiten. Die Aufräumkennzahlen verarbeiten auch noch nicht vorgemerkte Löschungen.

## 2026-12-14 - Juna - CSS und Bauwarnungen

Tailwind liest die Anwendungsvorlagen und ihren TypeScript-Code. Vier leere Stildateien, ungenutzte Farbvariablen und die letzten Selektoren des Kontowechslers entfallen. Der Packtisch nutzt den gemeinsamen Druckdialog für A6-Etiketten und A4-Lieferscheine. Beim Einkauf entfallen die Abstände der App im Druck. Die fünf verbleibenden `!important`-Regeln schützen reduzierte Bewegung und das Scrollen am Ziehgriff.

Ungenutzte Übersetzungsgruppen entfallen in beiden Sprachen. Die Marktplatzübersicht behandelt leere Plattformlisten explizit. Für Eigenbelege wird der ESM-Build von pdf-lib nachgeladen. Das Startpaket und der Premium-Effekt bleiben unter den unveränderten Warnschwellen. Der [Größenvergleich](cleanup/result-2026-12-14.md#stand-nach-den-vier-nacharbeiten) nennt auch den Mehrbedarf für PDF-Dateien.

## 2026-12-14 - Juna - Shared-UI-Prüfung für Angular-`@switch`

Die Prüfung verwendet den Vorlagendurchlauf von Angular. Sie erfasst gruppierte und verschachtelte Fälle sowie `@default` und prüft wechselnde Beschriftungen und Icons in gemeinsamen Buttons. Beide Qualitätsläufe prüfen auch die echten Projektvorlagen. Die Tests sichern Zeilennummern, Tabellenbereiche, erlaubte Ausnahmen und die einmalige Meldung je Verstoß ab.

Die Kontrollbeispiele haben die Lücke vor der Änderung bestätigt. Der anschließende Lauf über 356 Projektdateien mit 45 `@switch`-Blöcken fand keine Verstöße.

## 2026-12-14 - Juna - Gemeinsame Bedienelemente in den Fachseiten

24 der 53 markierten Einzelbuttons verwenden jetzt gemeinsame Bausteine, unter anderem beim Druck, in der Bildbearbeitung und am Packtisch. Die übrigen 29 haben eigene Aufgaben wie Bildauswahl, Navigation oder Aufklappen. Beschriftungen sind mit den zugehörigen Feldern verbunden. Bei Retouren gehört der Grund jetzt zur richtigen Auswahl. 16 Bestätigungen verwenden den Flipbase-Dialog.

Die Fachbereiche stellen der Marken- und Kategorieauswahl die Datenzugriffe bereit. Diagramme und Artikelplatzhalter verwenden die Farben des aktiven Designs. In der Bildliste bleibt der Status auch bei abgedunkelter Vorschau lesbar.

## 2026-12-14 - Juna - Einzelkonto und Schutz bestehender Zugriffe

Die Verwaltung zusätzlicher Konten und die alten Tarifgrenzen dafür entfallen. Entfällt die Mitgliedschaft zwischen Zugangsprüfung und Rollenabfrage, bleibt das Konto geschlossen. Das gilt auch bei fehlender oder unbekannter Rolle. Kontonummern, Teamrechte, Archive und Belegschutz bleiben erhalten. Die Umstellung stoppt bei mehreren aktiven Konten desselben Inhabers. Die Browsertests verwenden je Fall ein eigenes lokales Konto.

Zwei isolierte Probeläufe bestätigten den Abbruch im Konfliktfall und unveränderte Daten und Zugriffe für fünf Testnutzer beim regulären Umstieg. Alle 7.104 Datenbanktests bestanden. Eine Browserprobe mit fremder gespeicherter Konto-ID bestätigte nach Anmeldung und Neuladen die eigene Kontozuordnung. [Details zur Umstellung](cleanup/phase-2-one-account.md)

## 2026-12-14 - Juna - Bilanz der Aufräumaktion

Drei isolierte Produktionsbauten und eine gemeinsame Quellcodezählung vergleichen den Startstand, den aktuellen Master und Phase 8. Die [Bilanz](cleanup/result-2026-12-14.md) trennt die kleinere Startmenge vom Gesamtumfang und benennt die verbliebenen Servertexte, Kontofunktionen und CSS-Warnungen. Eine zusätzliche Kontrollprobe zeigt eine Lücke der Shared-UI-Prüfung bei Angular-`@switch`. Die erweiterte Prüfung im Speicher fand in den 354 Projektdateien keine Verstöße. Anwendung und Prüfskripte blieben unverändert.

## 2026-12-14 - Juna - Phase 8 der Aufräumaktion

18 Fachdienste und ihre Tests liegen bei den zugehörigen Funktionen. Die 27 großen Programm- und Vorlagendateien sind fachlich aufgeteilt. Die Testauswahl folgt den neuen Pfaden und berücksichtigt die getrennten Marktplatzfunktionen. Der Kleinanzeigen-Katalog bleibt über seine Prüfsumme abgesichert.

Beim direkten Aufruf einer Einkaufsdruckansicht konnte die Liste den angeforderten Einkauf verwerfen. Ein Regressionstest prüft paralleles Laden und den Kontowechsel. Die Browserfälle unterscheiden Listen- und Einzelantworten, prüfen den Abstand der Kategorieauswahl und warten vor dem Neuladen auf die bestätigte Bildspeicherung.

## 2026-12-14 - Juna - Gemeinsame Dialoge und Fachbausteine in Block F

Rechnung, Etikettendruck und Fotoscanner verwenden den gemeinsamen Dialog und seine Bedienelemente. Beim Drucken bleiben die App und die Dialogaktionen ausgeblendet. Standard- und Boxetiketten enthalten jetzt die Artikelnummer als Barcode und QR-Code. Die fachbezogenen Komponenten und Hilfsfunktionen liegen bei ihren Einsatzstellen, der Schutz vor ungespeicherten Änderungen bei den zentralen Guards.

36 bestehende Browserfälle bestanden mit lokalen Testdaten. Die drei Dialoge wurden zusätzlich auf Desktop und Mobilgeräten in Hell und Dunkel mit Tastatur, Touch und automatischer Barrierefreiheitsprüfung geprüft. Im PDF waren alle 200 Codes lesbar und die mehrseitige Rechnung vollständig. Der Fotoscanner wurde separat geprüft, weil die Artikelmaske ihn bislang nicht öffnet.

## 2026-12-14 - Juna - Team beim Tarifwechsel auswählen und nach Beta-Ende buchen

Reichen die Plätze des kleineren Tarifs für das Team und offene Einladungen aus, bleibt der Wechsel unverändert. Sonst wählt der Inhaber ausdrücklich, welche Mitgliedschaften und Einladungen enden sollen. Sein eigener Platz bleibt belegt, die Steuerberatung zählt nicht mit. Vorschau und Bestätigung prüfen die Auswahl. Die Vormerkung sperrt ausgewählte Einladungen und reserviert die künftige Grenze. Ein Abbruch hebt beides auf.

Erst die passende bezahlte Folgeperiode beendet die ausgewählten Zugänge. Konten und Geschäftsdaten bleiben erhalten. Ein externer Wechsel ohne Auswahl beendet keine bestehenden Mitgliedschaften. Bei einem Teambeitritt laufen Anmeldung und Annahme der Einladung in derselben Datenbanktransaktion. Scheitert die Annahme, bleiben auch bestehende Anmeldedaten unverändert.

Berechtigte Inhaber können nach Beta-Ende Tarife und die Zahlungsrückkehr öffnen. Für Geschäftsdaten ist weiterhin ein bestätigter aktiver Zugang erforderlich. Die neuen Tests prüfen die Tarifwahl, die Rückkehr, geänderte Teams und die Rücknahme einer Vormerkung.

## 2026-12-14 - Juna - Aktuellen Hauptzweig in die Aufräumaktion übernommen

Community, Support, Plattformrollen und das neue Admin-Dashboard sind mit der Kontoverwaltung der Aufräumaktion zusammengeführt. Bei einer Teameinladung bleiben die Vertragsbestätigung und der direkte Kontozugang erhalten. Technische Kontonamen verschwinden aus der Nutzerübersicht und dem Fehlerprotokoll. Die Kontogrenzen für Daten und Berechtigungen bleiben bestehen.

Die Datenschutzlisten und die Teamverwaltung verwenden die gemeinsame Tabelle. Neue Filter, Bezahlabläufe und responsive Ansichten bleiben erhalten. Beim Tarifwechsel verweist die Meldung für ältere Konten an den Support. Die Datenschutzhinweise verwenden die Bezeichnungen der Anwendung.

Die Schreibsperre für die Steuerberatung lässt persönliche Anfragen an Support und Datenschutz zu. Beide Dienste prüfen die Plattformrechte selbst. Zwei neue Tests reproduzierten die vorherige Sperre. Nach der neuen Migration bestanden auf einer getrennten, leeren lokalen Datenbank 7.035 SQL-Prüfungen, die Anwendungstypen wurden neu erzeugt. Auch die 622 Tests der Edge Functions bestanden.

Der Schemaaufbau legt die Ausführungsspalten vor ihrer Verwendung an und verknüpft Tarifrechnungen erst nach Anlage der Gutschriften. Die deklarative Kontosperre enthält wieder den bereits migrierten Schutz vor Wiedervergabe der IP. Der Gesamtabgleich läuft dadurch wieder durch. Weitere bestehende Unterschiede aus der technischen Vergleichsdatei wurden nicht eingespielt.

## 2026-12-14 - Juna - Favoritennachrichten und automatische Abrufe korrigiert

Flipbase entfernt Leerzeichen und Zeilenumbrüche am Rand neuer automatischer Favoritennachrichten vor dem Versand. Nachricht und Folgeangebot verwenden denselben Text. Die Bestätigung durch Vinted bleibt erforderlich. Frühere Aufträge werden nicht erneut versendet.

Vinted-Abrufe unterscheiden Lesefehler im Postfach, Zeitüberschreitungen, Browserprobleme und Netzwerkfehler. Ein einzelner Lesefehler ohne Verbindungsbefund sperrt den manuellen Versand nicht mehr. Die Erweiterung 1.14.12 unterscheidet bei Kleinanzeigen eine ausstehende Anmeldung, eine zu spät geladene Liste, ein unbekanntes Format und einen nicht erreichbaren Arbeitstab.

## 2026-12-14 - Juna - Kleinanzeigen-Abgleich und Vinted-Automatik untersucht

Die Produktionsprüfung erfolgte rein lesend. Bei Kleinanzeigen scheiterten die betroffenen Abrufe vor der ersten übernommenen Seite. Im lokalen Test melden sowohl eine noch nicht lesbare Seite als auch eine ausstehende Anmeldung nach Ablauf der Wartezeit `schema_changed`. Die konkrete Ursache im damaligen Browser lässt sich nicht mehr unterscheiden.

Bei Vinted kann auch ein Abbruch während der Postfachprüfung ohne genaueren Fehlercode eine Netzwerkpause auslösen. Während der Pause wartet der Versand. Bei einer Favoritenvorlage mit abschließendem Zeilenumbruch blieb die Nachricht unbestätigt und der Angebotsschritt aus. Der lokale Test mit einer um diesen Umbruch gekürzten Antwort reproduziert das Verhalten. Der gespeicherte Chatverlauf entfernt Randzeichen beim Import und belegt daher die ursprüngliche Antwort nicht vollständig. Es wurden keine Nachrichten oder Angebote erneut ausgelöst.

## 2026-12-14 - Juna - Testkonto für die Fotosuche im Artikelbereich

Im Tablet-Test zur KI-Fotosuche lieferte die simulierte Betreiberabfrage Adminrechte, während der Posteingang die Rechte des regulären Testkontos meldete. Der Test simuliert nun beide Antworten für dieselbe Seite konsistent und prüft vor dem Öffnen ausdrücklich, dass die Fotosuche aktiv ist. Das gemeinsame Testkonto und die Berechtigungen der Anwendung bleiben unverändert.

## 2026-12-14 - Juna - Teamverwaltung und Rollen im Community-Chat

Unter „Team & Rechte“ können Plattform-Admins bestätigte Konten per Glocke einladen, Zuständigkeiten verwalten und Änderungen nachvollziehen. Nur der geschützte Super-Admin darf weitere Admins ernennen, abberufen und eigene Fachrollen definieren. Bei uneindeutiger Ausgangslage sind Änderungen gesperrt.

Der Teameingang und die Datenbank trennen öffentliche Moderation, gemeldete Direktnachrichten, Supporttickets und Feedback. Bei Rechteentzug werden Zuständigkeiten und Hinweise bereinigt. Chat-Abzeichen stammen aus den aktuellen Berechtigungen. Die Datenschutzhinweise beschreiben die Verarbeitung und Fristen. Die Datenbanktests decken Kontoschutz, Rollengrenzen und Bereinigung ab. Browserfälle prüfen unter anderem das Rollenformular und den eingeschränkten Teameingang.

## 2026-12-14 - Juna - Mobile Benachrichtigungen und ausstehende Updates

Flipbase prüft beim Start und vor dem bestätigten Versionswechsel, ob inzwischen eine weitere Version verfügbar ist. Eine Bestätigung gilt auch für den neueren Download. Offene Eingaben bleiben geschützt. Ein Browserfall mit drei App-Ständen prüft die Zielversion und die Anzahl der Neustarts.

Beim Wechsel der Push-Adresse verwendet der aktive Service Worker das vom Browser gemeldete neue Abo. Nach einem kurzen Netzausfall wiederholt er den Abgleich auch bei fehlender oder verweigerter Hintergrundsynchronisierung. Eine veraltete Adresse bestätigt den Wechsel nicht. Die App nimmt bereits freigegebene Töne nach einer Pause wieder auf und lädt fehlgeschlagene Toneinstellungen bei der Rückkehr erneut. Allgemeine Meldungen unterbrechen den Kassenton nicht mehr. Bei geschlossener App bestimmt das Gerät den Ton der Systemmeldung.

Beim Vinted-Cloudabruf konnten Verkäufe aus dem laufenden Abruf als zukünftig verworfen werden. Maßgeblich ist jetzt der Empfangszeitpunkt der jeweiligen Gesprächsantwort. Der Abrufrhythmus bleibt unverändert. Die lokalen Tests prüfen die Verarbeitung im Browser und im Marktplatzdienst. Die Zustellung auf einem konkreten Handy bleibt offen.

## 2026-12-13 - Juna - Entwurf für Teamrechte und Rollen im Chat

Die Prüfung der Administration zeigt, dass Betreiberrechte heute auch Moderation, Ticketzuweisung und Benachrichtigungen steuern. Der Entwurf trennt den geschützten Haupt-Admin, weitere Admins, Support und Moderation von Kundenkonten und Arbeitsbereichsrollen. Für neue interne Rollen stehen einzelne Aufgaben zur Auswahl. Im Chat erscheinen ausschließlich festgelegte öffentliche Bezeichnungen.

Im lokalen Entwurf wurden die Badge-Varianten und der Ablauf von der Einladung bis zum Entzug des Teamzugriffs mit Beispielkonten geprüft. Die Anwendung, Zugriffsrechte und Konten blieben unverändert.

## 2026-12-13 - Juna - Community-Beitritt, aktive Chats und Sprechblasen

Beim Beitritt genügt der Anzeigename. Flipbase erzeugt das Kürzel für Erwähnungen automatisch und ergänzt bei bereits vergebenen Kürzeln eine zufällige Endung. Bestehende Profile behalten ihr Kürzel. Die Suche nach Personen über @ berücksichtigt auch Namen mit Umlauten und anderen Schriften. Die Datenschutzerklärung beschreibt die automatische Vergabe.

In der Chatliste markiert eine durchgehende Fläche mit gelbem Streifen den aktuellen Kanal oder die aktive Direktnachricht. Im Dunkelmodus entfällt die zusätzliche schwarze Fläche im Button. Der Browserfall prüft den Beitritt mit einem bereits vergebenen Kürzel und die Markierung im Dunkelmodus.

Im Live-Chat und in Direktnachrichten stehen eigene Sprechblasen rechts und empfangene links. Im Ticketverlauf wechselt die Anordnung mit der Kunden- oder Supportansicht. Die Nachrichtenzeile bleibt über die gesamte Breite per Rechtsklick bedienbar.

## 2026-12-13 - Juna - Favoritenmeldungen, Inseratprüfung und Administration

Der Abruf der Favoritenmeldungen prüft die Gespräche der beteiligten Konten einmal pro Abruf. Im rein lesenden Vergleich lieferte die neue Abfrage dieselben 50 Meldungen im Zeitlimit. Der Versand von Favoritennachrichten ist davon unabhängig.

Die Veröffentlichung berücksichtigt eine ausdrücklich gemeldete Farb- oder Materialpflicht je Kategorie. Der Cloud-Browser prüft auch die sichtbaren Pflichtmerkmale. Bei Abweichungen protokolliert Flipbase den Prüfschritt und die Belegung der Inseratfelder ohne Freitexte und Fotos.

Die Administration stellt Server und System nach oben. Die Übersicht verlinkt offene Bewerbungen und Support-Tickets, Fehler und Hinweise. Die gemeinsamen Tabellen bieten Suche, Filter, Sortierung und eine aufklappbare Diagnose einschließlich nachträglicher Bestätigungen.

## 2026-12-13 - Juna - Farbe bei Vinted-Inseraten für Schals geprüft

Flipbase empfiehlt eine Farbe und erlaubt eine leere Auswahl. Zwei lokale Browsertests mit leerer Farbauswahl in „Tücher & Schals“ bestätigten die Formularprüfung und die simulierte Veröffentlichung.

Der gemeldete Fall betraf die andere Kategorie „Activewear > Accessoires > Schals“. Laut Serverprotokoll brach die Prüfung vor dem Absenden ab. Beim bestätigten Folgeauftrag unterschied sich ausschließlich die Farbauswahl. Der Katalog weist für diese Kategorie keine eindeutige Farbpflicht aus. Das Protokoll nennt keinen einzelnen fehlgeschlagenen Feldvergleich. Die Untersuchung erfolgte rein lesend.

## 2026-12-13 - Juna - Datenschutzanfragen und Löschfristen

Flipbase bearbeitet Datenschutzanfragen unabhängig vom Abo. Die Administration prüft Ticketnachweise, befristete Löschsperren, fällige Moderationsfälle und den täglichen Lauf. Eine bestätigte Community-Löschung lässt Buchungsdaten und Anmeldekonto bestehen. Der Server holt ausgefallene Bereinigungen nach. Der Dialog für private Meldungen benennt die übermittelten Daten.

Die Datenschutzerklärung, das [Löschkonzept](privacy-retention.md) und die [Wiederherstellungsprüfung](privacy-restore.md) unterscheiden reguläre Fristen, einzelne Nachweise und die manuell zu prüfenden Ausnahmen. Datenbankfälle prüfen unter anderem den Ausfall und die Nachholung, Rollen, Fristgrenzen, Abos und das erneute Einspielen eines älteren Stands.

## 2026-12-13 - Juna - Rechtliche Vorprüfung der Speicherfristen

Die veröffentlichten Datenschutztexte auf Website und in der App wurden mit dem Projektstand und amtlichen Rechtsquellen abgeglichen. Der [Prüfbericht](audit/2026-12-13-community-privacy-review.md) trennt die aktuell hinterlegten Fristen von Empfehlungen und offenen Rechtsfragen. Im Mittelpunkt stehen die Aufbewahrung geschäftsrelevanter Ticketinhalte, der nutzungsabhängige Löschlauf, die Kontolöschung und der Schutz privater Nachrichten.

Die Prüfung war rein dokumentarisch. An Kundendaten, Löschregeln und veröffentlichten Texten wurde nichts geändert.

## 2026-12-13 - Juna - Datenschutz für Community und Support

Die Datenschutzerklärung erläutert, wer Chatnachrichten, Meldungen, öffentliche Beiträge und private Tickets sehen kann. Die Speicherfristen und ihre Auslöser wurden mit der ausgelieferten Datenbankmigration abgeglichen. Der Text unterscheidet den Ablauf der Sichtbarkeit von der anschließenden Bereinigung und nennt die Ausnahmen bei offenen Fällen, Sperren und Kontolöschung.

Website und App verwenden denselben Text. Die Vertragsunterlagen und die technischen Löschregeln bleiben unverändert.

## 2026-12-13 - Juna - Eingabe und Karten in Community und Support

Live-Chat, Direktnachrichten und private Ticketantworten haben einen gemeinsamen Eingaberahmen. Emoji, Erwähnung, Anhang und Senden stehen mittig neben dem Text. Der gelbe Fokusrahmen umschließt die ganze Eingabe. Lange Nachrichten lassen sich vor dem Senden im Feld durchscrollen.

Der Live-Status zeigt wieder den grünen Punkt. Die Community verwendet die gemeinsamen Karten und gleich hohe Such- und Auswahlfelder. Die Stimmen bei beliebten Ideen und in der Administration erscheinen einheitlich. Der Browsertest prüft die Ausrichtung, den Fokus und die Bedienung der Emoji-Auswahl per Tastatur und Touch.

## 2026-12-13 - Juna - Unbestätigte Zahlungen nach 30 Minuten abbrechen

Flipbase prüft offene Tarifwechsel und Cloud-Nachbuchungen jede Minute auf dem Server. Ab 30 Minuten nach Erstellung der Stripe-Rechnung wird ein weiterhin unbestätigter Auftrag auch bei geschlossenem Browser abgebrochen. Fortsetzen verlängert die Frist nicht. Laufende und bereits bestätigte Zahlungen bleiben geschützt. Offene Ansichten laden den Zahlungsstand bei Rückkehr und minütlich nach.

Tests mit simulierten Stripe-Antworten prüfen die Zeitgrenze, gleichzeitige Zahlung, wiederholte Aufrufe und die Erholung nach einem Ausfall. Die Browserfälle prüfen, dass der offene Abbruchdialog verschwindet und eine neue Buchung möglich ist.

## 2026-12-13 - Juna - Community und Support in Flipbase

Mitglieder öffnen die Chataktionen per Rechtsklick auf die gesamte Nachricht oder über den Namen. Der lokal geladene Emoji-Katalog bietet eine deutsche Suche, Kategorien und Hauttöne. Wer ein bezahltes Abo hat, kann im gemeinsamen Raum schreiben, Personen erwähnen und nach angenommener Anfrage privat chatten. Chatmaßnahmen lassen Abo, Forum und Support unverändert.

Unter „Administration → Community & Support“ bearbeitet das Team private Tickets samt Screenshots, prüft Meldungen und antwortet auf Bugs und Ideen. Die Glocke führt zum jeweiligen Fall. Eigene Tickets bleiben ohne aktiven Arbeitsbereich erreichbar. Zugriffsgrenzen, Mitteilungen und Aufbewahrung sind im [Umsetzungsplan](implementation/community-support.md) dokumentiert.

In der isolierten lokalen Datenbank und im Browser mit getrennten Konten wurden unter anderem der Austausch von Bildern, die Zustellung der Benachrichtigungen, der private Chat, Abstimmungen und eine siebentägige Stummschaltung geprüft.

## 2026-12-13 - Juna - Community und Support als Klickentwurf

Der [Umsetzungsplan](implementation/community-support.md) und die [interaktiven Ansichten](design/community-support-mockup.html) zeigen einen gemeinsamen Chat für zahlende Konten, Erwähnungen, Direktnachrichten mit Anfragen, Bugs und Ideen mit Stimmen sowie private Tickets. Die Moderation sieht bei einer gemeldeten Direktnachricht nur die freigegebene Nachricht und den Meldetext. Rollen, Zugang ohne aktives Abo und Löschfristen stehen zur Entscheidung.

Die überarbeitete Vorschau zeigt die Ticketlösung für beide Seiten im Kopf, öffnet Beiträge über die ganze Zeile und bietet Emojis in allen drei Gesprächsarten. Auswahllisten folgen dem Flipbase-Design. Die Projektregel für Dialogaktionen stimmt wieder mit der Gestaltungsrichtlinie überein. Alle Dialogaktionen stehen unten rechts im Fuß.

Die Abläufe mit Beispieldaten wurden in Chromium, Firefox und WebKit geprüft, einschließlich Rollenwechsel, Meldungen, Sperren, Ticketantworten und Bildanhang. Automatisierte Barrierefreiheitsprüfungen liefen in Chromium bei vier Breiten in Hell und Dunkel. Anwendung, Datenbank und laufender Betrieb bleiben unverändert.

## 2026-12-13 - Juna - Offene Tarifwechsel und Cloud-Nachbuchungen abbrechen

Die gemeldete Zahlung gehörte zu einem anteiligen Tarifwechsel. Der Abgleich mit Stripe und Flipbase erfolgte ausschließlich lesend. Beim Schließen der Zahlungsseite blieb der Wechsel offen und blockierte weitere Buchungen. Die Tarifauswahl, die Cloud-Konten und das Abonnement zeigen jetzt den Auftrag mit Betrag und bieten neben dem Fortsetzen einen bestätigten Abbruch an.

Der Server prüft die Rechnung und den Zahlungsstand bei Stripe. Die Sperre entfällt erst nach dem Abgleich. Tests mit simulierten Stripe-Antworten prüfen auch parallele Zahlungen, abgelaufene Vorgänge, fremde Aufträge und geschützte Monatsrechnungen. Im Browser wurden Abbrechen, Fortsetzen und erneutes Buchen mit Maus und Touch geprüft.

## 2026-12-13 - Juna - Laufende Aktionen und ungelesene Vinted-Gespräche

Der Zähler oben und der Reiter „Laufend“ verwenden dieselbe Liste. Wenn eine direkte Aktion die Übersicht einblendet, lädt sie auch bei ausgeschalteter Daueransicht die laufenden Inserataufträge. So erscheinen eine wartende Preisänderung, eine laufende Veröffentlichungsprüfung und ein vorbereitetes Relisting zusammen.

Beim Öffnen verschwindet die Ungelesen-Markierung sofort. Flipbase bestätigt die geöffnete Gesprächsversion nach dem Laden der gespeicherten Nachrichten unabhängig vom Vinted-Abgleich. Scheitert das Lesen, wird die Anzeige korrigiert. „Alle gelesen“ an der Glocke erfasst auch ältere Gespräche ohne eigene Meldung im Arbeitsbereich. Im Einzelkonto findet „Ungelesen“ auch Treffer hinter der ersten Seite. Der Lesestatus gilt intern und eine neue Nachricht erhält eine eigene Version.

Die Browserfälle prüfen gemischte Aktionen und das Lesen bei angehaltenem Abgleich für Cloud und Erweiterung. Beim Bearbeiten eines Inserats ließ sich der in der CI gemeldete Fehler lokal nachstellen. Die gemeinsamen Testdaten liefern leere Auftragslisten jetzt im Format der Datenbankfunktion. Die Migration wurde in einer isolierten Datenbank neu aufgebaut und mit der vollständigen Datenbanktestsuite geprüft.

Zwei weitere Browserprüfungen folgen jetzt dem tatsächlichen Bedienablauf. Die Schriftprüfung öffnet bei Bedarf die Gruppe „Finanzen“. Der Buchungstest wartet auf das geladene Konto ohne Abonnement, bevor er die Zahlung bestätigt.

## 2026-12-13 - Juna - Finanzen und Tools in der Seitenleiste

Finanzen und Tools lassen sich wie Ideen unabhängig aufklappen. Tools steht direkt über Ideen. Beim Aufruf einer zugehörigen Seite öffnet sich ihre Gruppe. Manuelles Zuklappen bleibt bis zum nächsten passenden Seitenwechsel erhalten. Die Navigation in der Administration und auf Marktplätzen bleibt getrennt.

## 2026-12-13 - Juna - Tabellenköpfe in Flipbase vereinheitlicht

Die Bedienleiste folgt in der gesamten Anwendung den Einkäufen. Auf die Hauptauswahl und die Suche folgen zusätzliche Filter, Aktionen und bei konfigurierbaren Tabellen das Spaltenmenü. Die rechte Gruppe bricht auf schmalen Flächen gemeinsam um. Der Bankabgleich behält die Anzahlen je Status. Ausgaben zeigen den Status links und den Zeitraum mit Monatswechsel neben der Kategorie.

Alle 35 Einsatzstellen der gemeinsamen Tabelle wurden durchgesehen. Bestehende Browserprüfungen kontrollieren auch die Reihenfolge, die Position des Spaltenmenüs und Überläufe zwischen 320 und 1440 Pixeln. Weitere Fälle prüfen unter anderem die Filter der Kundenverwaltung, die Bankansicht, die Spaltenauswahl und das Zurücksetzen der Ansicht.

## 2026-12-13 - Juna - Spaltenlayout für Kunden und Partner

In der Kundenverwaltung und bei Partner & Rabatte hat jede Tabelle ein eigenes Spaltenmenü wie bei den Einkäufen. Sichtbarkeit, Reihenfolge und Sortierung bleiben je Reiter gespeichert. Die Bewerbungen nutzen weiterhin ihr bestehendes Menü. Beim Verschieben per Tastatur bleibt der Fokus auf der verschobenen Spalte, sodass Escape das Menü auch am Listenrand schließt.

## 2026-12-13 - Juna - Administration gruppiert und Kundentabellen vereinheitlicht

Die Administration gliedert sich in Kunden und Vertrieb, Anwendung sowie Server und System. Die Kundenliste nutzt bis zur Auswahl die ganze Breite. Details öffnen rechts oder auf kleineren Geräten als Dialog. Die Hauptfilter der betroffenen Tabellen stehen wie bei den Einkäufen links vor der Suche. Geprüft wurden unter anderem Wiederholen nach Ladefehlern, Bedienung per Maus und Touch sowie die Vergabe von KI-Credits über die Weiterleitung mit einem lokalen Testkonto.

Die bereits in PR #880 veröffentlichte Korrektur der Weiterleitung samt zusätzlicher Tests für zu große Anfragen und Antworten bleibt unverändert. Die öffentliche Browser-Voranfrage für die Partnerverwaltung liefert wieder HTTP 200.

## 2026-12-13 - Juna - KI-Inserate aus PR #881 auf dem Funktionsserver aktiviert

Nach dem Web-Release liefen der gemeinsame Standardprompt und der Titelaufbau noch mit den Prüfsummen vor PR #881. Es gab keine abweichenden Inseratprompts in der Administration. Beide Dateien wurden gesichert, aus dem freigegebenen Merge übernommen und nach Neustart im laufenden Funktionscontainer geprüft.

Die öffentlichen Endpunkte für Text und Foto sowie beide Standardtexte in der angemeldeten Administration wurden geprüft. Ein echter Textvorschlag mit nachgestellten EA7-Daten kostete einen Credit. Er enthielt „Gr. M“, Versand und Zahlung und ließ die technischen Codes weg. Der Vorschlag wurde verworfen. Für den dabei beobachteten Klammerzusatz „Blau (Slate Blue)“ verschiebt die Folgeänderung den englischen Farbton im Titel hinter das Material.

## 2026-12-13 - Juna - Weiterleitung für die Partnerverwaltung

Die Browser-Voranfrage an `cloud-billing/partners` scheiterte live und im lokalen Test mit HTTP 404. Die Korrektur aus der parallelen Arbeit zur Kundenverwaltung ist hier auf die Weiterleitung und ihre Tests begrenzt. Nur erfolgreiche Berichtsabfragen mit Anmeldedaten erhalten das höhere Antwortlimit. Die Prüfung der Betreiberrolle bleibt in der Zahlungsfunktion. Die Tests prüfen auch zu große Schreibanfragen und Antworten sowie die Weiterleitung eines Berichts mit 400 Testkunden.

## 2026-12-13 - Juna - Rabatt in der Vertragsbestätigung

Die Bestätigung ergänzt die regulären Tarifkonditionen um den tatsächlichen Rabatt und den Gesamtpreis der ersten Stripe-Rechnung. Soweit verfügbar nennt sie auch Code und Laufzeit. Guthaben bleibt vom Rabatt getrennt. Bei erneutem Mailversand bleibt der ursprüngliche Preisnachweis erhalten.

In der Live-Kasse für Standard hat ein temporärer Stripe-Code den Preis einmalig von 19,99 € auf 9,99 € reduziert. Ab dem zweiten Monat zeigte Stripe 19,99 €. Keine Bestellung oder Zahlung ausgelöst. Den Code aus der Kasse entfernt und in Stripe archiviert, Status inaktiv bei null Einlösungen. Versand lokal mit nachgebildeten Rechnungen geprüft. Die Partnerübersicht meldete beim Laden einen Fehler.

## 2026-12-13 - Juna - KI-Inserate mit klarer Größe und internationalen Suchbegriffen

Der Titel beginnt auch beim erneuten Optimieren mit Marke, Artikelart und abgekürzter Größe („Gr. M“). In den Details bleibt „Größe“ ausgeschrieben. Im Titel folgen Zielgruppe, Farbe, Hauptmaterial und passende internationale Suchbegriffe. Prompt und Textaufbereitung schließen technische Kennzeichnungen aus. Die Tests unterscheiden typische Etikettcodes von EA7, Air Max 97, Größen und Maßen.

Beim Optimieren ergänzt Flipbase systemweit den Versand innerhalb eines Tages und die Zahlung per Überweisung oder PayPal vor den Hashtags. Bereits vorhandene abweichende Detailzeilen bleiben erhalten.

## 2026-12-13 - Juna - Deutsche Stripe-Kasse mit kürzerer Zusammenfassung

Nach der Zusammenführung mit der Partnerverwaltung kennzeichnet die Kasse den angegebenen Tarifpreis als regulären Monatspreis. Stripe berechnet den fälligen Betrag mit dem eingelösten Rabatt. Beim Wiedereinstieg prüft Flipbase weiterhin auch den Rabattcode.

Neue Stripe-Kassen für Abos, Pilotzugänge und Credit-Pakete geben Deutsch vor. Beim erneuten Einstieg prüft Flipbase auch die Sprache der offenen Abo-Kasse. Der Tariftext nennt den Monatspreis einmal und zählt Zusatzkonten mit. Die Vertragsbestätigung enthält weiterhin die Preisaufteilung.

Die Abo-Kasse verlinkt AGB, Datenschutz mit Impressum und die beiden öffentlichen Vertragsformulare. Bei Einmalzahlungen entfällt der Kündigungslink. Die Belehrung mit Musterformular bleibt vor der Weiterleitung erreichbar. Die Datenschutzseite verlinkt das Impressum direkt neben dem Stand des Dokuments.

## 2026-12-13 - Juna - Live-Prüfung der Stripe-Kasse für Standard

Standard ohne Zusatzkonten bis zur letzten Schaltfläche geprüft. Stripe zeigte 19,99 € heute und monatlich. Die Flipbase-Hinweise und sechs Rechtslinks waren deutsch, die Stripe-Oberfläche und die Schaltfläche „Subscribe with obligation to pay“ englisch. Die Sitzung gibt keine Sprache vor. Karte, PayPal und Klarna im Formular geprüft. Keine Zahlungsdaten eingegeben, keine Bestellung abgeschickt und keine Einstellungen geändert.

## 2026-12-13 - Juna - Auslieferung der Partnerverwaltung in PR #877

Die GitHub-Prüfung hat drei fehlende Zahlungsdateien im Docker-Kontext erkannt. Die Freigabeliste enthält jetzt auch die Rabattprüfung, die Partnerverwaltung und die Erfassung der Tarifzahlungen. Der betroffene Test für das vollständige Auslieferungspaket hat den Fehler lokal reproduziert und besteht nach der Korrektur.

## 2026-12-13 - Juna - Kunden, Empfehlungen und Partnerabrechnungen

Die Administration trennt Abonnenten, kostenlose Beta, Bewerbungen und Konten ohne Abo. Zusätzliche Cloud-Konten und KI-Credits haben eine eigene Vergabehistorie. Die neue Partnerverwaltung verknüpft Stripe-Aktionscodes mit dem ersten bezahlten Tarifabschluss und führt monatliche Auswertungen sowie manuell bestätigte Auszahlungen. Die Wartefrist beträgt standardmäßig 14 Tage. Tarifwechsel und Nachbuchungen erzeugen keine weitere Erstprovision.

Lokale Prüfungen verwenden getrennte Testdaten und nachgebildete Stripe-Antworten. Die Migration wurde in einer isolierten Datenbank angewendet. Abgedeckt sind unter anderem Berechtigungen, erneute Zustellung, Erstattungen und der Erhalt bezahlter Kontingente. Keine echten Rabattcodes oder Auszahlungen wurden ausgelöst.

## 2026-12-13 - Juna - Stripe-Rabattcodes für die Partnerverwaltung geprüft

Die Stripe-Dokumentation zu [Rabatten](https://docs.stripe.com/api/coupons/create), [Aktionscodes](https://docs.stripe.com/api/promotion_codes/create) und [Checkout](https://docs.stripe.com/payments/checkout/discounts?ui=full-page) wurde mit dem Abo-Kauf in Flipbase abgeglichen. Der Checkout bietet bisher keine Codeeingabe an. Für eine Partnerverwaltung lassen sich Codes über Stripe anlegen und deaktivieren. Die Zuordnung zum ersten bezahlten Tarifabschluss und die Partnervergütung gehören in Flipbase. Reine Analyse ohne Änderungen an der Anwendung oder am Stripe-Konto.

## 2026-12-13 - Juna - Empfehlungen und mobile Kundendetails im Entwurf

Im [Entwurf der Kundenverwaltung](design/customer-panel-mockup.html) lassen sich Rabattcodes und Werbepartner suchen. Die Auswertung trennt bestätigte, abgerechnete und erstattete Erstkäufe und exportiert Summen ohne Kundendaten. Auf kleinen Bildschirmen öffnen sich Details auf einer eigenen Seite. Die [fachlichen Vorschläge](design/customer-panel.md) beschreiben die einmalige Zuordnung zum Partner.

Die lokale Offline-Vorschau mit der gemeinsamen Flipbase-Tabelle wurde bei acht Breiten mit Maus und Touch geprüft, einschließlich Rücksprung, CSV und Vergabe. 26 automatisierte Prüfungen in hellen und dunklen Ansichten meldeten keine Barrierefreiheitsverstöße. Die vereinfachte HTML-Fassung und die Offline-Vorschau wurden auch per Tastatur geprüft. Keine produktiven Kundendaten oder Zahlungsabläufe wurden verändert.

## 2026-12-13 - Juna - Entwurf der Kundenverwaltung

Der [klickbare Entwurf](design/customer-panel-mockup.html) trennt Abonnenten, kostenlose Beta, Bewerbungen und Konten ohne Abo. Er zeigt Zahlungen und Kontingente nach Herkunft. Gratis-Cloud-Konten und einmalige KI-Credits lassen sich mit Beispieldaten vergeben. Die [fachlichen Vorschläge](design/customer-panel.md) beschreiben den Schutz bezahlter Leistungen und das Vergabeprotokoll.

Im Browser wurden Suche, Filter, Vergabe, Bestätigung und Navigation bei sechs Breiten mit Maus und Touch geprüft. Die automatisierten Barrierefreiheitsprüfungen deckten helle und dunkle Ansichten ab. Der Entwurf hat keine Verbindung zu Kundenkonten oder Zahlungsdiensten.

## 2026-12-13 - Juna - Cookie-Auswahl und Rechtstexte in Website und App

Die Cookie-Auswahl ist kompakter und über die Datenschutzerklärung erneut erreichbar. Die öffentlichen Rechtstexte verwenden die Farben und den Umschalter der Startseite. Der Footer trennt Dokumente von Kündigung und Widerruf.

Im Profil führt „Rechtliches“ zu aufklappbaren Dokumenten. Auch in den öffentlichen Formularen bleiben Eingaben und Nachweise beim Lesen erhalten. Die unabhängige Gegenprüfung und die Browserfälle decken diese Wege ab. Die Vertragstexte bleiben unverändert. Unter dem Tarifvergleich stehen Hinweise und Links zentriert. Die Leistungsdetails öffnen sich auf Wunsch im Dialog. Die Übersicht zeigt Beispiele für die in Stripe aktivierten Zahlungsarten. Der Vinted-Hinweis bleibt in den AGB und bei der Kontoverbindung. Die Tarifbuttons tragen die Kartenfarbe. Bei Erstbuchungen steht ein verlinkter AGB-Hinweis vor der Zahlung. Beim Sofortstart schließt das Kästchen oben mit dem ersten Großbuchstaben ab. Ein Klick oder Tipp auf den gesamten Zustimmungstext schaltet es um. Die Widerrufsbelehrung ist separat verlinkt. Bei der Auswahl der Cloud-Konten sind Minus, Zahlenfeld und Plus auf Touchgeräten 34 Pixel hoch und behalten je 44 Pixel hohe Tippflächen. Der Server unterscheidet den neuen Hinweis von bisherigen AGB-Bestätigungen.

## 2026-12-12 - Juna - Favoritennachrichten auch bei großen Konten

Favoritennachrichten scheiterten auf großen Konten mit `source_partial`. Vor dem
Senden sucht der Worker das Inserat im Kleiderschrank und prüft im Postfach, ob mit
dem Käufer schon ein Gespräch besteht. Beide Suchen brachen nach 25 Seiten
(500 Einträgen) ab; die Konten haben 750 bis 1200 Einträge. Die Suche läuft jetzt
bis zum bestätigten Listenende, höchstens 150 Seiten (3000 Einträge) als Schutz vor
einer endlosen Abfrage. Vinteds Postfach kündigt bei vollen Seiten immer eine
weitere Seite an; eine leere Seite gilt deshalb wie beim Kontoabgleich als Ende.
Die Prüfregeln (kein Senden in bestehende Gespräche, nur aktive Inserate) bleiben
unverändert. Bei sehr großen Konten kostet eine Nachricht dadurch mehr Abrufe
(bei 1200 Gesprächen rund 60 Postfachseiten).

Geprüft: Worker-Tests der Favoritenaktionen (21/21), darunter ein neuer Fall mit
60 Kleiderschrank- und 60 Postfachseiten sowie der Abbruch nach 150 Seiten.

## 2026-12-12 - Juna - Rechtstexte und Vertragswege für Flipbase

Die [Gegenüberstellung mit Vintz](research/2026-12-12-vintz-legal-review.md) und der frühere Rechtsentwurf wurden mit den aktuellen Tarifen und Nachbuchungen abgeglichen. Die Website und App verlinken AGB, Widerrufsbelehrung, Datenschutz und Impressum. Öffentliche Formulare erfassen Kündigung und Widerruf getrennt. Buchungen enthalten die Preisübersicht, getrennte Erklärungen und einen gespeicherten Vertragsstand für die E-Mail.

Unabhängige Gegenprüfungen führten zu Korrekturen bei offenen Zahlungen, der Zuordnung von Vertragsnachweisen und dem Mailversand. Die Migration wurde in einer isolierten Datenbank eingespielt. SQL-, Funktions- und Browserprüfungen verwenden Testdaten. Die [Hinweise zur Freigabe und Bearbeitung](implementation/flipbase-legal-and-contracts.md) beschreiben die offenen fachlichen Prüfungen und den getrennten Rollout der Beta-Funktionen.

## 2026-12-12 - Juna - Favoritennachrichten und Verhandlung übersichtlicher

Beide Seiten sind nach dem abgestimmten Entwurf neu aufgeteilt. Favoritennachrichten
haben die Bereiche „Einstellungen“ und „Verlauf“. Die Verhandlung hat „Preise“,
„Nachrichten“ und „Verlauf“. Der Verlauf nutzt die gemeinsame Tabelle mit Seiten,
Filter (Alle/Gesendet bzw. Ausgeführt/Fehler) und aufklappbaren Details.
„Speichern“ bleibt immer sichtbar und ist nur bei Änderungen aktiv. „Verwerfen“
setzt den gespeicherten Stand zurück. Regeln lassen sich auf- und zuklappen.
Wochentage sind Umschaltknöpfe; dafür hat `app-button` die Variante `toggle`
bekommen. Platzhalter erscheinen deutsch als `{Artikel}`, `{Rabatt}`, `{Preis}`
und `{Originalpreis}`. Gespeichert werden weiter die bisherigen englischen Namen,
Worker und Datenbank bleiben unverändert. Die nicht verfügbare Karte „Käufer nimmt
Gegenangebot an“ entfällt aus der Oberfläche; ihr gespeicherter Wert bleibt erhalten.

Ursache der gemeldeten Fehler bei mehreren Textvarianten: Die Texte selbst waren es
nicht. In der Produktionsdatenbank schlagen Favoritennachrichten auf allen drei
Konten mit `source_partial` fehl, auch ohne geänderte Texte. Der Worker durchsucht
Kleiderschrank und Postfach höchstens 500 Einträge tief; größere Konten laufen
darüber hinaus. Das ist ein eigener Folgefix. Im Verlauf steht der Grund jetzt
lesbar. Mehrere Texte bleiben eine Auswahl: Je Favorit wird einer davon gesendet.

Vorab untersucht (ohne Codeänderung): Webshare-„Dedicated Static Residential“ als
Alternative zu IPRoyal. Eigene IPs kosten dort 2,10 $ je IP, mindestens 20 IPs. Der
API-Kauf verlangt ein reCAPTCHA, die Verlängerung gilt nur für den ganzen Tarif.
IPRoyal bleibt vorerst passender.

Geprüft: Typprüfung, Angular-Bau, Shared-UI-Prüfung, die Angular-Tests beider
Seiten und des Buttons, neue Tests der Platzhalterumrechnung sowie lokal die
Browserfälle beider Seiten (1440–320 px, hell/dunkel, axe, kein Überlauf).

## 2026-12-12 - Juna - Cloud-Konten zum vollen Monatspreis nachbuchen

Unter „Tarife → Cloud-Konten“ können zahlende Abonnenten weitere Konten
für je 9,99 € buchen. Jede Nachbuchung hat ihren eigenen monatlichen
Zahlungstermin. Der gemeinsame Erstkauf bleibt möglich. Die Vorschau zeigt
den vollen Betrag für heute und die nächste Zahlung. Die Plätze werden erst
nach Zahlung freigeschaltet.

Tarifwechsel und zurückgenommene Kündigungen erhalten die Extras.
Bei tatsächlichem Vertragsende laufen alle zugehörigen Extras mit aus.
Vor der Kündigung und bei der Nachbuchung gibt es dazu einen kurzen Hinweis.

Das Kaufbudget für eigene IPs zählt bezahlte Nachbuchungen mit. Auch wenn
alle ursprünglichen Plätze belegt sind, kann das nächste Cloud-Konto seine
IP erhalten. Die bestehende Zuordnung für wiederverwendbare IPs bleibt erhalten.

Die Tests prüfen unter anderem offene Zahlungen, wiederholte Bestätigungen,
Bestandsverträge, Kapazitätsgrenzen, Kündigung, Rücknahme und Bedienung
am Handy und Desktop. Die Stripe-Antworten werden simuliert.

## 2026-12-13 - Juna - Kontrolllauf der Aufräumaktion bis Phase 7 E

Den abgeschlossenen Stand `36144dcc` separat von Block F geprüft und mit
`origin/master` auf `f2831f56` verglichen. Die lokale Zusammenführungsprobe
ergab 42 Konfliktdateien. Der [Prüfbericht](cleanup/review-2026-12-13.md)
dokumentiert die Befunde zu Tarifwechsel und Teamgrenze, Buchung nach
Beta-Ende, Steuerberater-Anmeldung und Abgleich mit den neuen Zahlungsabläufen.

Lokaler Vorabcheck mit 5.042 Anwendungstests und Bau bestanden. Alle 6.743
Datenbankprüfungen liefen nach dem Upgrade der isolierten Testdatenbank durch.
Zusätzliche Browser- und Datenbankfälle belegten Lücken trotz der bestandenen
Standardtests. Drei unter Windows fehlgeschlagene Skriptfälle und die
ausgelassenen Fälle bestanden separat unter Linux. Die Edge-Tests benötigten
die Deno-Auflösung der CI. Kein Merge, keine Anwendungsänderung und keine
echte Zahlung. Die uncommitteten Verschiebungen aus Block F blieben erhalten.

## 2026-12-13 - Juna - Übergabe für Phase 7 Block F geprüft

Die neun verschobenen Bausteine und die Übergabedatei liegen uncommittet im
Worktree `flipbase-cleanup-baseline`. Nach dem Abgleich hat der Zweig 31 eigene
Commits und `origin/master` 59 weitere. Node 24.22.3 und npm 11.13.0 sind verfügbar.

`git diff --check HEAD` und `npm run cleanup:check` bestanden.
`node scripts/check-admin-shared-ui.mjs` meldet drei eigene Dialograhmen und
acht eigene Knöpfe in Fotoscan, Etikettendruck und Rechnung (Exitcode 1).
Wie die drei Dialoge behandelt werden, bleibt offen. Der Anwendungscode und
die vorgemerkten Änderungen blieben unverändert.

## 2026-12-13 - Juna - Aufräumaktion Phase 7 Block E: Restfarben

Die letzten 136 festen Farben (59 Tailwind-Standardfarben, 77 Hex-Werte)
laufen über Theme-Farben. Sichtbar: Fehlertexte und rote Warnkästen nutzen
einheitlich das Theme-Rot, KI-Guthaben „fast leer“ ist dunkelgrau statt oliv,
das Tarif-Symbol der Seitenleiste hat echtes Logo-Gelb. Behobene Fehler:
„Verkauft“ war im hellen Design fast unsichtbar, die Striche des simulierten
Versandetiketts ebenso, der T-Shirt-Platzhalter im dunklen. Neu: eine
gemeinsame Vinted-Akzentfarbe (Blau wie bisher, Nutzerentscheidung), feste
Medien- und Kontofarben bei den Tailwind-Farben sowie
`flipbase-plan-colors.css` für Tarif- und Marktplatzfarben; die Werte dort
bleiben gleich. Die eBay-Legende liest die Diagrammfarben aus einer Stelle.

Nebenbefund behoben: `dark:`-Klassen folgten bisher dem Betriebssystem statt
dem in Flipbase gewählten Design; jetzt folgen sie der Klasse `dark` am html.
Die Farbzählung ignoriert `&#123;` (HTML-Zeichen) nicht mehr als Farbe.
Ungenutzte Symbol-Importe aus Block D entfernt. Der Vorabcheck scheiterte
einmal an einem Zeitlimit in `purchase-detail-table`: 34 Komponententests
durchsuchten für jede Vorlage den ganzen `src/app`-Baum. Ein gemeinsamer
Helfer (`src/test-support/test-component-resources.ts`) liest den Baum jetzt
einmal je Testdatei mit einem einzigen Verzeichnislesen. Eine erste Fassung mit
asynchroner Einzelsuche war unter Last langsamer (12 Zeitlimits) und ist verworfen.

Geprüft: Farbvergleichstafel (hell/dunkel) vor der Umsetzung; Vorher-/
Nachher-Bilder von Seitenleiste, Benutzermenü, leeren Favoriten und
Abo-Seite (Abo-Seite höchstens 3/255 Abweichung); betroffene Komponententests,
Bau, Shared-UI-Prüfung, Vorabcheck.

## 2026-12-13 - Juna - Aufräumaktion Phase 7 Block D, Teil 3: Spezialflächen

Die 53 verbliebenen eigenen Knöpfe außerhalb von `shared/` und Shop sind
Spezialflächen, die `app-button` nicht sinnvoll abbildet: Bildsteuerung und
Vorschaubilder, ganze Karten, Ablageflächen, Menü- und Navigationseinträge,
Auf-/Zuklappzeilen, Mehrfachauswahl-Chips, Textlinks, Druckleiste und die
Preiskarten-Details. Jeder trägt jetzt `data-shared-ui-exception` mit seiner
Art. `check-admin-shared-ui` prüft nun auch `layout/` und meldet jeden
eigenen Knopf ohne oder mit unbekannter Art; die Kennzahl zählt nur noch
ungeregelte Knöpfe (74 → 0). Der Shop behält sein eigenes Design und bleibt
ausgenommen. Die Gestaltungsrichtlinie nennt den neuen Umschalter und die
Ausnahmeregel.

Geprüft: Skripttests der Prüfung und Kennzahlen, Shared-UI-Prüfung,
Vorabcheck. Keine sichtbare Änderung, daher keine Bildvergleiche.

## 2026-12-13 - Juna - Aufräumaktion Phase 7 Block D, Teil 2: Umschalter

Neuer gemeinsamer Baustein `app-segmented-choice` für Knopfreihen, in denen
genau eine Möglichkeit gilt: benannte Gruppe, jede Möglichkeit ein Schalter
mit „gedrückt“-Zustand, Optik wie die bestehenden Reiter (graue Leiste, Wahl
weiß). Darauf laufen jetzt Sprache (Anmeldung, Passwort setzen, Beta-Ende,
Benutzermenü), Seitenbreite, Erstattungsart im Verkauf, Recherche-Bereich und
Plattformfilter, Versandfilter, Mediathek-Filter (Seite und Auswahlfenster),
Anmeldeweg im Browser-Test und die Bereiche des Fotoguides. Das KI-Fotostudio
mit echten Inhaltsflächen nutzt `app-segmented-tabs`, das dafür einen
Sperrzustand bekommen hat. Mehrfachauswahlen (Größenchips, Feed-Reiter) bleiben
für Teil 3. Die Erstattungsart war zuvor als Radiogruppe ausgezeichnet; der
Browsertest fragt jetzt die Schalter ab.

Geprüft: Vorher-/Nachher-Bilder (hell/dunkel) von Anmeldung, Benutzermenü,
Recherche, Versand und Fotoguide; betroffene Komponententests, Bau,
Shared-UI-Prüfung, Vorabcheck.

## 2026-12-13 - Juna - Aufräumaktion Phase 7 Block D, Teil 1: normale Knöpfe

30 eigene Aktions- und Symbolknöpfe laufen jetzt über `app-button`
(Kopfzeile, Seitenleiste, Bildoptimierer, Recherche, Deal-Rechner, Deal-Feed,
Belege, Artikel-Galerie, Fotostudio, Verlauf, Browser-Anmeldung). Fehlende
Namen für Vorlesesoftware sind dabei ergänzt. Die Zahl der Glocke liegt jetzt
neben statt im Knopf. Der Kopf des Bildoptimierers bricht den Knopf bei wenig
Platz um, statt die Überschrift zu quetschen. Nebenbei behoben: Seit Block A
lehnte Vitest gemeinsame Läufe aller Projekte (`test:coverage`) wegen der
abweichenden Prozesszahl ab; das Angular-Projekt läuft dort jetzt als eigene
Gruppe.

Geprüft: Vorher-/Nachher-Bilder von Kopfzeile, Meldungen, Recherche,
Deal-Rechner, Bildoptimierer (hell/dunkel) und mobiler Seitenleiste;
betroffene Komponententests, Shared-UI-Prüfung, Vorabcheck.

## 2026-12-13 - Juna - Aufräumaktion Phase 7 Block C: Tabellen

Die 11 Vorlagen mit eigener `<table>` sind feste Tabellen: Belege und Druck
(Einkaufsdruck, Rechnung, Lieferschein), Textalternativen zu Diagrammen,
Positionseditoren und kleine Auswertungen. Eine Umstellung auf
`app-data-table` brächte Suche und Spaltenwahl, die dort nicht gewünscht sind.
Die gemeinsame Optik kommt bereits aus `flipbase-data-tables.css`. Deshalb:
die zwei ungekennzeichneten Tabellen (Umsatzdiagramm, Rechnung) als
freigegebene Ausnahme markiert, die Tabellenprüfung gilt jetzt auch für
`shared/`, die Kennzahl zählt nur noch ungeregelte Tabellen (11 → 0), und
der 15-fach wiederholte Tabellenselektor steht nur noch einmal (CSS-Nesting).

Geprüft: Mustertabellen aller Varianten vorher/nachher (Maus hell/dunkel,
Touch, schmale Breite) mit identischen berechneten Stilen aller 131 Elemente
und pixelgleichen Bildern, Skripttests, Vorabcheck.

Nachtrag Block A: Der Marktplatz-Test riss im Vorabcheck trotz halber
Prozesszahl einmal erneut sein Limit. Die Testvorbereitung liest ihre Dateien
jetzt gleichzeitig und zerlegt Quelltext ohne Elternverweise; unter Volllast
sinkt die langsamste Vorbereitung von 465–484 ms auf 238–327 ms.

## 2026-12-13 - Juna - Aufräumaktion Phase 7 Block B: Auswahlbausteine

Die Plattformauswahl des Bildoptimierers war eine eigene Kopie der gemeinsamen
Marktplatzauswahl. `app-marketplace-platform-picker` hat jetzt die Darstellung
`chips` mit sichtbarer Beschriftung, Zusatzangabe je Plattform (Bildformat) und
optionalem Hilfeknopf; der Bildoptimierer nutzt sie, `platform-selector` ist
entfernt. Die Artikelauswahl bleibt getrennt: `purchase-product-picker` ist
nur ein Einkaufs-Adapter um den gemeinsamen `article-picker` und ergänzt die
einkaufsspezifische Variantenanlage. Die in der Planung genannte KPI-Karte gibt
es nicht mehr.

Geprüft: Bildoptimierer vorher/nachher hell und dunkel pixelgleich, neuer
Komponententest für die Chips, Lint, Typen, Vorabcheck.

## 2026-12-13 - Juna - Aufräumaktion Phase 7 Block A: wackelnder Angular-Test

Die Vorbereitung großer Marktplatztests (`vinted-workspace` und andere) riss
im lokalen Vorabcheck immer wieder das 10-s-Limit. Messung: Sie liest und zerlegt
162 Quelldateien, allein in 0,3 s, im Gesamtlauf bis 8,5 s. Ursache ist die
Überbuchung: Vitest startet lokal einen Prozess je Hardware-Thread (32 auf 16
Kernen), Speicher war genug frei. Lokal läuft das Angular-Projekt jetzt mit
höchstens der Hälfte der Threads; die CI behält ihre Verteilung. Zeitlimits
und Prüfungen bleiben unverändert.

Geprüft: Gesamtlauf aller 309 Angular-Testdateien mit und ohne Begrenzung
(langsamste Vorbereitung 1,5–2,3 s statt bis 11 s), Vorabcheck.

## 2026-12-13 - Juna - Aufräumaktion Phase 6: gemeinsamer Premium-Effekt

Ringe, Punktraster und Funkeln waren dreimal einzeln gebaut: im Tarifkopf, im
KI-Band des Inserat-Editors und im Tarif-Link der Seitenleiste. Jetzt gibt es
dafür `app-premium-effect` mit Schaltern für Farbton, Größe, Intensität, Funken,
Ringe und Wiederholung. „Bewegung reduzieren“ und die gemeinsame Pause gelten
überall, auch im KI-Band, das bisher nicht pausierte. `app-button` hat die
Variante `premium`; die Kaufknöpfe für Tarife und Credits nutzen sie. Der Dienst
für die Pause heißt jetzt `PremiumEffectMotionService`; der gespeicherte
Schlüssel bleibt, damit vorhandene Pausen erhalten bleiben.

Geprüft: Vorher-/Nachher-Bilder (Tarifköpfe, Sniper, Tarif-Link, KI-Band; hell
und dunkel), Browsertests zu Tarifen, Credits, Sniper und Seitenleiste (13),
neue Komponententests für den Effekt, Farbwerte je Ton gemessen, Produktionsbau.
Im Vorabcheck liefen Format, Lint, Typen, Node- und DOM-Tests grün; der
Marktplatz-Test `vinted-workspace` überschritt im Gesamtlauf wie schon in Phase 5
das 10-s-Limit seiner Vorbereitung und läuft einzeln grün (54 Tests).

## 2026-12-13 - Juna - Aufräumaktion Phase 5: Farben aus dem Theme

Tailwind-Standardfarben in Komponenten sind von 1298 auf 59 Treffer gesunken.
Die Verwaltung nutzt Flipbase-Rollen (`fb-*`), der Shop eigene `shop-*`-Namen,
Druckansichten `paper-*`, Flächen über Fotos `media-*` und Abdunklungen
`fb-scrim`. Wo eine Rolle exakt dieselbe Farbe ergibt, wurde das für jede
Klasse in acht Kontexten gemessen (hell/dunkel × App, Verwaltung, öffentlich,
Shop). Nach Nutzerfreigabe ändern sich sichtbar nur Kleinigkeiten: einige
Gewinn-, Verlust- und Akzentfarben im Dunkelmodus sowie gemeinsame Bausteine
im Shop und in Hinweisen, die jetzt Flipbase-Farben zeigen. Die alte
Sonderregel für Indigo-Flächen und ihr Browsertest entfallen; die
Formatknöpfe im Etikettendialog nutzen direkt die Akzentfarbe. Offen bleiben
Farben mit eigener Bedeutung (Himmelblau, Türkis, Violett, Grau) für Phase 7.

Geprüft: Farbmessung aller ersetzten Klassen, Suche nach konkurrierenden
Farbklassen und nach Tests mit geänderten Farbwerten, Tests der betroffenen
Komponenten (162 Dateien), Vorabcheck mit Format, Lint, Typen, Node- und DOM-Tests; alle Angular-Tests einzeln gestartet grün, im Gesamtlauf überschritt ein Marktplatz-Test unter Last das 10-s-Limit seiner Vorbereitung.

## 2026-12-13 - Juna - Aufräumaktion Phase 5: Schriftskala und Stildateien

Alle 829 festen Schriftgrößen wie `text-[13px]` nutzen jetzt eine benannte
Skala aus `src/styles.css` (`text-badge` bis `text-page-title`, festgehalten in
der UI-Richtlinie). Die Klassen setzen wie vorher nur die Größe, das gebaute CSS
ist bis auf die Namen gleich. `src/styles.css` ist in elf Themendateien unter
`src/styles/` aufgeteilt und bindet sie in der bisherigen Reihenfolge ein; nur
der Kacheln-Block steht jetzt bei den Karten, ohne sich mit anderen Regeln zu
überschneiden. Die Kennzahl für globale Stilzeilen zählt jetzt alle diese
Dateien.

Geprüft: gebautes CSS vor und nach der Umstellung verglichen, betroffene
Stiltests, Browsertest zum Verkäuferdialog aus Phase 4 auf eigener lokaler
Supabase (4 Varianten), Vorabcheck mit Format, Lint, Typen, Node- und DOM-Tests; alle Angular-Tests einzeln gestartet grün, im Gesamtlauf überschritt ein Marktplatz-Test unter Last das 10-s-Limit seiner Vorbereitung.

## 2026-12-13 - Juna - Aufräumaktion Phase 4: schnellerer Start

Der Startteil der App ist von 1,04 MB (243 kB übertragen) auf 910 kB
(211 kB übertragen) geschrumpft. Die Übertragung von Offline-Einkäufen,
die Push-Anmeldung und die englischen Texte laden erst, wenn sie gebraucht
werden. Der Kopfbereich zog
über die Kleinanzeigen-Erweiterung die komplette Kategorietabelle (255 kB) auf
jede Seite; sie lädt jetzt erst beim Neueinstellen. Der Verkäuferdialog bringt
die Telefonnummern-Bibliothek (379 kB) mit und lädt erst beim Öffnen.
Geprüft und belassen: Diagramme, Barcode-Scanner und PDF laden schon bei
Bedarf; das Iconpaket enthält nur die rund 170 genutzten Icons. Die
Offline-Einkaufsablage bleibt im Start, weil die Abmeldung sie sofort sperren
muss. Das Budget von 900 kB ist damit noch um 10 kB überschritten.

Geprüft: betroffene Tests (19 Dateien, 200 Tests), Bau mit Größenauswertung,
`npm run preflight`.

## 2026-12-13 - Juna - Aufräumaktion Phase 3: Cloud-Pilot entfernt

Die alte Cloud-Pilot-Abrechnung je Arbeitsplatz ist entfernt: die Pilotanzeige
unter „Abo“, die Seite „Cloud-Abo“, die Arbeitsplatz-Aktionen und die
Pilotübernahme in `cloud-billing`, die Pilot-Funktionen und Pilot-Spalten in
der Datenbank (Migration `20261213110000_remove_cloud_pilot_billing`). Eine
lesende Prüfung der Produktion zeigte vorher keinen Pilotvertrag und keine
gesetzten Pilotfelder. Die Arbeitsplatz-Zweige in den Cloud-Rechteprüfungen
bleiben vorerst, weil sie in zentrale Vinted-Cloud-Funktionen verwoben sind.
In der Produktion sind außerdem 5 leere Konten ohne Mitglieder und Daten
gelöscht; das archivierte Konto mit Geschäftsdaten bleibt.

Geprüft: komplette Datenbank-Testsuite (177 Dateien, 6666 Tests), Deno-Tests
der Abrechnung (41), `npm run preflight`.

## 2026-12-13 - Juna - Aufräumaktion Phase 3: ungenutzter Code

Nicht mehr erreichbare Bausteine sind entfernt, darunter die alte Inventarseite,
die alte Registrierungsseite, Bearbeiten- und Anlegen-Seiten, die über
Umleitungen ersetzt waren, Produkt- und Markendialoge, zwei Dashboard-Karten
und die drei ungenutzten Shared Components. Die Suche lief über alle Imports
in drei Durchgängen, bis nichts mehr übrig war. `WorkspaceContextLockService`
heißt jetzt `UnsavedEntryLockService`, weil er nur ungespeicherte Eingaben
schützt. Die Kennzahlen zählen keine lokalen Zwischendateien mehr.
Aus `docs/superpowers` sind 165 abgeschlossene Pläne und Entwürfe gelöscht;
die 28, auf die andere Dokumente noch verlinken (etwa die
Verfahrensdokumentation), bleiben. Eine nur lesende Abfrage der Produktion ergab:
kein Pilotvertrag mehr, 5 leere Konten ohne Mitglieder und 1 archiviertes Konto
mit Geschäftsdaten.

Geprüft: `npm run preflight` bestanden (Format, Lint, Typen, Skripttests 355,
Node 1301, DOM 228, Angular 3121, Bau).

## 2026-12-13 - Juna - Aufräumaktion Phase 2b: Steuerberater nur lesend

Steuerberater konnten bisher alles ändern, was Mitarbeiter ändern dürfen. Jetzt
prüft PostgREST vor jeder Anfrage zentral (`guard_accountant_writes`): Lesen
bleibt erlaubt, jede Änderung eines Steuerberaters wird abgelehnt. Datei-Uploads
sperrt ein Trigger an `storage.objects`, eBay-Verbindungen verlangen
Schreibrecht, KI-Verbindungen eines Steuerberaters sind immer lesend. In der App
sieht er nur Steuern & DATEV, Auswertungen und persönliche Einstellungen.

Geprüft: neuer SQL-Test, angepasster KI-Verbindungstest, ganze lokale SQL-Suite,
echte PostgREST-Anfragen (Version 14 und 16) gegen die lokale Datenbank,
KI-Edge-Tests, betroffene Angular-Specs und der Bau. Auf Steuern & DATEV sind
Import-, Buchungs- und Versandknöpfe für Steuerberater ausgeblendet.

## 2026-12-13 - Juna - Aufräumaktion Phase 2b: echte Team-Einladungen

Team-Einladungen waren bisher nur eine lokale Liste ohne Versand. Jetzt lädt
die Edge Function `team-invite` per E-Mail ein, die Datenbank prüft die
Personengrenze des Tarifs (Beta und Standard 1, Pro 3, Ultra 5, Steuerberater
zählen nicht) und verbindet die Person beim Annehmen mit dem Konto, ohne ein
eigenes Konto anzulegen. Wer schon ein Flipbase-Konto hat, wird nicht
eingeladen. Rollen sind auf Administrator, Mitarbeiter und Steuerberater
reduziert; die Inhaberrolle ist geschützt, direkte Mitgliedereinträge durch
Administratoren sind gesperrt. Tarifkarten und Landingpage nennen die Grenze.

Geprüft: neue SQL-Tests (40) und die ganze lokale SQL-Suite, Edge-Tests (10),
Typen, Lint, betroffene Angular-Specs, Landingpage-Tests und `ng build`. Der
echte Mailversand und die Annahme im Browser sind lokal nicht durchgespielt.

## 2026-12-12 - Juna - Aufräumaktion Phase 2: ein Konto je Nutzer

Die Oberfläche für mehrere Arbeitsbereiche ist entfernt: Namensseite in der
Registrierung (jetzt Passwort → Discord), Auswahl und Erstellen-Dialog im
Header, die Seite „Workspace“ in den Einstellungen, die Holding-Auswertung, das
Tarifmerkmal „Getrennte Arbeitsbereiche“ und alle Landingpage-Texte dazu.
Mindest-ROI und Mindest-Reingewinn stehen als „Deal-Kriterien“ unter
„Unternehmen“. Meldungen sprechen vom Konto. `workspace_id`, die RPC
`create_workspace` (Testtrennung der Browsertests) und die Teamfunktion bleiben;
offene Reste stehen in `docs/cleanup/phase-2-one-account.md`. In der Produktion
hat jeder Nutzer genau ein Konto, ein Datenumzug war nicht nötig.

Geprüft: `npm run preflight` auf dem Endstand bestanden (Format, Lint, Typen,
Skripttests 354, Landingpage 58, Node 1237, DOM 216, Angular 2907, Bau). Das
Demobild der Auswertung ist neu aufgenommen. Browser- und Datenbankläufe stehen
noch in der CI aus.

## 2026-12-12 - Juna - Aufräumaktion Phase 1: Browsertests ausgedünnt

Breiten- und Farbschema-Varianten desselben Ablaufs sind auf höchstens eine
Telefon- und eine Desktopvariante reduziert; das Farbschema wechselt zwischen
beiden. Die Varianten stehen jetzt direkt im Test, 36 Einträge der Filterliste
`representativeBrowserFamilies` sind entfallen. Die Stripe-Abläufe liegen in der
eigenen Datei `subscription-checkout.spec.ts`, die Tarifänderungen gezielt
auswählen. Style- und Positionsprüfungen werden erst in Phase 5 und 7 ersetzt,
wenn Theme und Shared Components ohnehin umgebaut werden.

Geprüft: 722 → 533 Browserfälle insgesamt, bei einem vollen UI-Lauf 332 → 244
ausgewählte Fälle. Alle 254 UI-Fälle einschließlich der Stripe-Datei liefen
lokal mit drei Fenstern grün (6,7 statt 8,3 min, Testzeit −19 %). Auswahl- und
Registrierungstests sind angepasst; `npm run preflight` ist bestanden.

## 2026-12-12 - Juna - Aufräumaktion Phase 1: schnellere Browserjobs

Die langsamen PR-Läufe kamen vor allem von `playwright install --with-deps`,
das am Ubuntu-Paketspiegel 8–15 Minuten hängen konnte. Auf dem Runner fehlten
dabei nur Zusatzschriften. `scripts/install-ci-browsers.mjs` lädt jetzt nur den
Browser und ruft apt nur noch auf, wenn ein echter Browserstart scheitert. UI-
Browsertests mit eigenen Mocks laufen mit bis zu sechs Dateien und drei
Browserfenstern je Job, also 3 statt 9 Jobs für 17 Dateien. Die lokale Supabase
startet im CI ohne ungenutzte Dienste. `cleanup:check` bewertet nur noch die
Änderungen gegenüber der PR-Basis.

Geprüft: Alle 332 UI-Fälle liefen lokal mit drei Fenstern grün (8,3 min).
Der wiederholte Einstellungsfall lief 80 von 80 Mal grün, mit drei Fenstern in
3,3 statt 8,6 Minuten. Ein erster Komplettlauf hatte einmal einen Neustart der
Seite beim Start. Außerdem bestand `npm run preflight` mit actionlint. Die
tatsächliche CI-Zeitersparnis zeigt erst der PR-Lauf.

## 2026-12-11 - Juna - Aufräumaktion geplant, Messbasis angelegt

Mit dem Nutzer ist ein Plan für eine große Aufräumaktion in Phasen abgestimmt
(`docs/cleanup/README.md`). Festgelegt sind: Arbeitsbereiche entfallen
vollständig, und die Teamverwaltung wird als Tarif-Merkmal mit 1, 3 und 5
Personen angeboten. Tests sollen klug statt zahlreich sein, mit einer
Schutzliste für kritische Abläufe und kürzeren GitHub-Prüfungen. Vor der
Planung wurden Code, Styles, Tests, CI-Laufzeiten und aktuelle Testempfehlungen
untersucht.

Phase 0 legt die Messbasis an. `npm run cleanup:metrics` zählt Altlasten in
Oberfläche und Styles, Arbeitsbereich-Fundstellen sowie Testumfang. Die
Startwerte stehen in `docs/cleanup/baseline-2026-12-11.md`, zusammen mit
CI-Laufzeiten und Bundlegrößen. `npm run cleanup:check` läuft im Quality-Job
und im Vorabcheck. Er scheitert, sobald eine Schuld-Kennzahl über ihren
Startwert steigt.

## 2026-12-12 - Juna - Cloud-IP bei Kontowechsel weiterverwenden

Freie Restlaufzeiten bleiben beim bisherigen Flipbase-Konto. Die neue Migration
ordnet vorhandene IPs anhand der Einrichtung oder Bestellung zu. Bis zum Ablauf
zählen auch gesperrte IPs zum Kaufbudget. Beim Entfernen löscht der Browserhost
das gestoppte Chromium-Profil. Der Worker gibt die IP erst nach bestätigter
Bereinigung frei. Vorhandene Archive werden nicht rückwirkend gelöscht.

Lokal mit isolierter Datenbank und nachgebildetem Anbieter geprüft, darunter
30 Kontowechsel, fremde Konten, Ablauf, Sperre und Wiederholung nach Löschfehler.
Keine produktiven Bestellungen oder Änderungen am Anbieter.

Die Integration berücksichtigt den aktuellen Hauptzweig mit der Anzeige für
ungelesene Nachrichten. Worker und Browserdienst wurden zusätzlich über eine
lokale Verbindung mit simuliertem Prozessstatus geprüft.

## 2026-12-11 - Juna - Ungelesen-Zahl am Vinted-Postfach

Der Punkt „Postfach“ in der Vinted-Seitenleiste zeigt rechts einen gelben Kreis
mit der Zahl ungelesener Gespräche (ab 100 als „99+“). Anders als die Glocke, die
alle Meldungen sammelt, zählt er nur ungelesene Chats. Die Zahl folgt derselben
Kontoauswahl wie das Postfach: in der Gesamtansicht über alle Konten, sonst für
das gewählte Konto. Sie stammt aus dem vorhandenen Datenbankzähler von
`marketplace_read_vinted_list`; eine Migration ist nicht nötig.

Geladen wird sie in der Vinted-Arbeitsfläche, weil der Konten-Store nur dort
bereitsteht; die Seitenleiste liest sie aus einem kleinen app-weiten Store. Neu
gelesen wird bei neuen Nachrichtenmeldungen, nach einem Kontoabgleich und nach
jedem bestätigten Gelesen-Vermerk. Beim Verlassen des Vinted-Bereichs fällt sie
auf null. Ein Lesefehler lässt die letzte bekannte Zahl stehen.

Geprüft: neue Angular-Tests für Ladelogik und Seitenleiste, die angepassten
Tests der Vinted-Arbeitsfläche sowie lokal die Browserfälle aus Postfach,
Vinted-Oberfläche, Verhandlung, Favoritennachrichten und Kontoübersicht. Der
Postfach-Browserfall prüft jetzt, dass der Kreis „1“ zeigt und nach dem Lesen
verschwindet.

## 2026-12-12 - Juna - Layoutwahl im Profilmenü nur am Desktop

Die Auswahl „Layout“ (Normal, Volle Breite, Widescreen-Modus) im Profilmenü ist
auf Handy und Tablet ohne Nutzen und wird dort ausgeblendet. Maßgeblich sind wie
in der Designrichtlinie die Eingabeart und die Breite: Bei primärer
Touchbedienung oder unter 1024 Pixeln Breite entfällt der Bereich, die
Sprachwahl bleibt. Gespeicherte Layouteinstellungen bleiben unverändert.

Der bisherige Browserfall, der die Layoutknöpfe bei 320, 390 und 768 Pixeln per
Touch bediente, prüft jetzt, dass der Bereich dort fehlt. Hinzu kommen ein
Tablet im Querformat (1180 Pixel, Touch) und ein schmales Mausfenster
(900 Pixel). Die Desktopfälle mit Layoutwahl bleiben unverändert.

Geprüft: lokal alle 18 Browserfälle aus „Einheitliche Seitenbreite“ sowie
`npm run preflight`; Aufnahmen für Tablet und Desktop visuell kontrolliert.

## 2026-12-12 - Juna - Bezahlte Abos unabhängig von der kostenlosen Beta verlängern

Der Abgleich setzte bei kurzer Beta-Restzeit selbst eine Kündigung in Stripe.
Kontopakete und frühere Arbeitsplatz-Abos übernehmen jetzt das Vertragsende
aus Stripe. Ab der ersten bestätigten Zahlung gilt die bezahlte Laufzeit.
Die Gratiszeit lebt nach Aboende nicht wieder auf. Echte Kündigungen und
Sperren bleiben wirksam. Vor einem noch ausstehenden Verlängerungsabgleich
bleiben die zugeordneten Cloud-IPs erhalten.

Geprüft mit simulierten Stripe-Antworten für Erstzahlung, Upgrade, Kündigung,
Rücknahme und alte Pilotaufträge sowie einer isolierten Supabase-Datenbank
mit der bisherigen Migrationshistorie. Die erzeugte Migration ändert sechs
Funktionen. Der Abgleich mit dem Zielschema ergab keinen Unterschied.
Keine bestehenden Stripe-Verträge geändert.

Nachprüfung auf Wunsch des Nutzers. Auch ohne den ursprünglichen Testeintrag
oder nach Umstellung der Lizenz auf einen normalen Abozugang gelten der
bezahlte Tarif und sein Vertragsende. Der Abostatus zeigt nach der ersten
Zahlung kein kostenloses Restdatum mehr. Die Kundenverwaltung folgt separat.

## 2026-12-11 - Juna - Angebotsbutton für bestehende Chats veröffentlichen

Nach ausdrücklichem Auftrag den vorhandenen Angebotszweig bis zum Merge und zur
Veröffentlichung fortgesetzt. Lokaler und veröffentlichter Zweig hatten einen
identischen Dateistand bei unterschiedlicher Historie; beide Historien wurden
ohne Überschreiben zusammengeführt. Der aktuelle Hauptzweig einschließlich
Tarifkorrektur #865 ist übernommen. Der einzige Konflikt betraf dieses Protokoll;
alle Einträge bleiben erhalten. Unabhängige Reviews prüfen SQL und Versand sowie
Dialog und Zustandswechsel. Die Abschlussprüfungen laufen am integrierten Stand.

Der erste GitHub-Lauf zeigte eine fehlende Antwort in der gemeinsamen
Browserfixture: Der neue Angebotsabruf erhielt das allgemeine leere Array und
zeigte deshalb einen Fehler mit zusätzlichem Tab-Stopp. Der unveränderte
Tastaturtest schlug lokal ebenso fehl; die Aufnahme zeigt den Fokus auf
„Erneut versuchen“. Die Fixture liefert für ihren Chat ohne Artikelbindung
jetzt den gültigen nicht verfügbaren Angebotskontext. Die Fokus-, Scroll- und
Barrierefreiheitsprüfungen bleiben unverändert; der Anwendungscode bleibt gleich.

Auch der zweite fehlgeschlagene CI-Fall, der mobile Einstieg über die
Benachrichtigungsglocke, verwendet diese gemeinsame Fixture und besteht nach der
Korrektur unverändert. Sieben gezielte Browserfälle bestehen: manuelles Angebot
bei 1440 und 390 Pixeln, nicht verfügbarer Artikel, bestehendes Gegenangebot,
Chatlayout mit Tastatur- und Scrollprüfung in beiden Größen sowie der mobile
Benachrichtigungseinstieg. Nach einem beendeten Entwicklungsserver liefen die
Chatprüfungen gegen den bereits erfolgreich gebauten, unveränderten Stand.

Der vollständige lokale Preflight am integrierten Anwendungsstand bestand mit
Node 24.24.0 und npm 11.13.0: Format, Lint, Typen, Suite-Audit, 343 Skriptprüfungen,
11 Orchestrierungsfälle, 4.442 Anwendungstests und Produktionsbau. Für die reine
Fixture-Korrektur werden diese unveränderten Nachweise wiederverwendet; Prüfplan,
Format, Lint und betroffene Browserfälle wurden erneut geprüft.

Während der CI wurde Profil-/Einstellungs-PR #866 veröffentlicht. Dessen
Hauptzweigstand ist ebenfalls übernommen; nur dieses Protokoll erforderte eine
Zusammenführung. Beide vollständigen Einträge bleiben erhalten. Angebotslogik
und Versand sind unverändert, die gemeinsamen Navigations- und Chatabläufe
werden am integrierten Stand nochmals geprüft.

Die breitere Browserauswahl fand zusätzlich veraltete Farbwerte im Sidebar-Test
und im Admin-Akzentfall. Design-PR #829 hatte aktive Flächen und Icons bereits auf neutrale
Grautöne umgestellt; der bestehende Einstellungs-Designfall prüft genau diese
Werte. Der separate Sidebar-Fall ist nun daran angeglichen. Textfarben, Fokus,
mobile Auswahlfarbe und AXE-Prüfung bleiben unverändert. Produktcode
und Styles werden dafür nicht geändert.

Die Überlaufprüfung des Tarifbuttons zählte außerdem seine absichtlich
abgeschnittenen Orbitflächen mit. Eine Browsermessung bestätigt 262 statt 207
Pixel Scrollbreite; ohne die Orbitdekoration sind beide Breiten 207 Pixel.
Beschriftung und Icon liegen vollständig innerhalb der Linkfläche. Normale
Navigationslinks behalten die bisherige Überlaufprüfung; beim dekorierten Button
prüft der Test jetzt die vollständigen Text- und Icongrenzen, die aktive
Beschneidung sowie eine Navigation ohne horizontalen Überlauf.

Am integrierten Stand mit #866 bestehen Format, Lint, App-/Testtypen und ein
neuer Produktionsbau. Alle 17 betroffenen Browserfälle sind erfolgreich:
sieben Angebots-/Chatfälle, vier Sidebar-Fälle und sechs Admin-Akzentfälle.
Der zuletzt korrigierte Sidebar-Fall wurde vollständig einschließlich Fokus
und AXE erneut erfolgreich ausgeführt. Die unveränderten Anwendungs-, SQL-,
Worker- und Erweiterungsnachweise bleiben erhalten; GitHub prüft den gemeinsamen
Stand vor dem Merge erneut.

## 2026-12-11 - Juna - Angebots-PR nach Chatfortsetzung abschließen

Den vorbereiteten Angebotszweig nach der Freigabe zur PR-Erstellung fortgesetzt.
Der aktuelle Hauptzweig einschließlich Postfachkorrektur #864 ist übernommen;
beide Änderungsprotokolle und die ergänzten Nachrichtentests bleiben erhalten.
Unveränderte Nachweise des Angebotsstands werden weiterverwendet. Der gemeinsame
Chatablauf und die seitdem geänderten Abhängigkeiten werden am integrierten Stand
nochmals geprüft; der vollständige Freigabeumfang folgt auf GitHub.

Das Abschlussreview fand zwei zusätzliche Randfälle. Die Angebotsfreigabe erkennt
jetzt auch die tatsächlich importierten deutschen Endstatuswerte eines Chats,
wenn der Artikelabgleich noch einen älteren aktiven Stand enthält. Sechs neue
Datenbankfälle schlugen vor der Korrektur fehl; nach der aus dem Datenbankdiff
neu erzeugten Migration bestehen 81/81 Angebotsfälle. Schema, Funktionsrechte
und generierte Typen sind gegenüber dem korrigierten Zielstand identisch.

Die lokale Erweiterung erhält Version 1.14.11 und meldet ihre Unterstützung für
Verkäuferangebote ausdrücklich an die Anwendung. Ältere Erweiterungen erhalten
am deaktivierten Einstieg einen knappen Aktualisierungshinweis. Vor dem Versand
prüft die bestehende Identitätsabfrage auch den tatsächlichen Seitenskriptstand;
ein veralteter eigener Arbeitstab wird über die vorhandene Wiederherstellung
ersetzt. Fremde Nutzertabs bleiben erhalten, Cloud-Konten bleiben unabhängig.

## 2026-12-11 - Juna - Angebote aus bestehenden Vinted-Chats senden

PR #842 ergänzte Angebote nur beim Start eines neuen Favoriten-Chats. In bereits
vorhandenen Gesprächen fehlte der Einstieg, auch wenn die Favoriten-Automatik
zuvor nur eine Nachricht verschickt hatte. Bei einem eigenen verfügbaren Artikel
steht deshalb jetzt rechts im Artikelbereich des Chats „Angebot senden“. Der
kompakte Dialog zeigt Artikelpreis, Betragseingabe und die beiden Aktionen.
Verkaufte, reservierte und nicht mehr angebotene Artikel erhalten keinen Einstieg.

Der manuelle Auftrag benötigt weder ein Käuferangebot noch eine automatische
Favoritenantwort und versendet keine zusätzliche Nachricht. Er läuft über die
vorhandene Warteschlange und „Laufende Aktionen“, sowohl lokal als auch im
Cloud-Worker. Rechte, Artikel, Preis, Käufer und aktuelle Transaktion werden vor
dem Versand erneut geprüft. Gleichzeitige Preisaktionen und unklare Antworten
dürfen keinen zweiten Versand auslösen. Nach vorübergehend fehlgeschlagenen
Statusabrufen wird ein bekannter laufender Auftrag weiter abgeglichen; nach
Abschluss endet diese Abfrage.

Die deklarativen Schemata sind angepasst. Die Migration wurde aus dem tatsächlichen
Datenbankunterschied erzeugt, auf einen unveränderten Migrationsstand angewendet
und danach einschließlich Funktionsrechten ohne verbleibenden Unterschied geprüft.
Die gezielten Datenbankfälle bestanden mit 552/552 Tests auf PostgreSQL 17;
der neue Angebotsablauf zusätzlich mit 75/75 direkt nach der Migration. Lokal
nachgebildet waren ausschließlich Supabase-Infrastrukturschemata. Die vollständige
Supabase-Prüfung bleibt Teil der CI. Die gemeinsamen Versand- und Transporttests
bestanden mit 62/62 Fällen; es wurden keine echten Vinted-Angebote versendet.

Der lokale Prüfumfang ist mit Formatierung, Lint, Typprüfung, Suite-Audit,
183 Skriptprüfungen und 4.378 Anwendungstests abgedeckt. Der Sammellauf wurde
durch zwei unerwartet beendete Angular-Testprozesse unterbrochen; die genau
fehlenden Dateien bestanden anschließend ohne Parallelität mit 11/11 Fällen.
Der Anwendungsbuild sowie Produktionsbuild und Typprüfung des Workers bestanden.
Vier Browserfälle mit Testdaten prüfen den neuen Ablauf bei 1440 und 390 Pixeln,
einen nicht verfügbaren Artikel und den bestehenden Gegenangebot-Dialog.
Der Stand enthält auch den inzwischen gemergten Tarif-PR #858.

## 2026-12-11 - Juna - Profilbilder, getrenntes Scrollen und Marktplatznavigation

Im Profil öffnet der Stift am Avatar die Bildauswahl. PNG, JPEG und WebP werden
zunächst lokal geprüft und als Vorschau gezeigt. Erst „Änderungen speichern“ lädt
das Bild in den privaten Bucket `profile-avatars` und speichert Anzeigename und
Bildpfad zusammen. Der Kopfbereich übernimmt das gespeicherte Bild unmittelbar;
ohne geladenes Bild bleiben die Initialen sichtbar. Fehlgeschlagene Profilupdates
räumen ihren neuen Upload auf. Nutzerwechsel verwerfen lokale Auswahl und
verspätete Antworten. Speicherrechte gelten ausschließlich für eigene
Nutzerordner; das aktuell verwendete Bild ist vor Löschung geschützt.

Die Einstellungen verwenden die vorhandene Viewport-Begrenzung mit unabhängigen
Scrollbereichen für Menü und Inhalt. Links zu scrollen verändert den rechten
Inhalt nicht und umgekehrt. Bei einem Bereichswechsel beginnt nur der neue Inhalt
oben. Die mobile Bereichsauswahl bleibt erreichbar. Die Druckansicht des
Prüfprotokolls ist ausdrücklich von der Höhenbegrenzung ausgenommen.

Der eBay-Gebührenrechner steht in der eBay-Navigation direkt unter Statistiken.
Der Vinted Feed besitzt einen eigenen Abschnitt mit Feed und Favoriten. Die
beiden bisherigen Tool-Einträge entfallen; alte URLs erhalten ihre Suchparameter
und Fragmente beim Weiterleiten. Feed und Rechner behalten ihre bisherigen
eigenständigen Zugriffsrechte. Der Vinted-Menüeinstieg führt Nutzer ohne
Kontoverwaltung zum Feed, die weiterhin geschützten Kontoseiten bleiben getrennt.
Bei abgeschalteter eBay-Integration führt deren Einstieg zum Gebührenrechner.
Bewusst ausgeblendete Plattformen bleiben im Hauptmenü ausgeblendet.

Die Migration wurde aus zwei isolierten PostgreSQL-Schemata erzeugt, nach allen
388 Vorgängermigrationen angewendet und mit dem deklarativen Ziel abgeglichen.
Die generierten öffentlichen TypeScript-Typen sind vor und nach der Änderung
identisch. Die ergänzten Storage-Tests prüfen eigene und fremde Nutzer,
anonymen Zugriff, unveränderliche Dateien und den Schutz des aktuellen Avatars.
Alle 16 Datenbankfälle bestehen in der isolierten PostgreSQL-Instanz mit
vereinfachtem Auth-/Storage-Unterbau; die vollständige Supabase-CI bleibt offen.

Lokale Nachweise: `npm run preflight:plan` und `npm run preflight` mit gezielter
Fortsetzung nach korrigierten Routenannahmen in zwei bestehenden Tests. Format,
Lint, Anwendungs- und Testtypen, Migrationsstruktur, Lockfiles, Suite-Audit,
163 Skriptverträge und 11 Orchestrierungsfälle sind erfolgreich. Die ausgewählten
Anwendungssuiten umfassen 785 Node-, 195 DOM- und 2.620 Angular-Tests. Der zuletzt
korrigierte eBay-Test wurde mit seiner vollständigen Datei erneut geprüft
(26/26); bestandene Prüfungen unveränderter Teile wurden weiterverwendet.
`npm run build` ist erfolgreich. Warnungen betreffen unveränderte Vorlagen,
das initiale Bundlebudget und die bestehende CommonJS-Abhängigkeit pako.

Sechs gezielte Chromium-Fälle mit simuliertem Backend bestehen: unabhängiges
Scrollen einschließlich Bereichswechsel, mobile Bereichsauswahl, Profilbild
auswählen/speichern/neuladen, mehrseitiger Druck sowie die vorhandenen
Kontoprüfungen bei 390 und 1280 Pixeln einschließlich AXE. Der Downloadmock wurde
an den tatsächlich verwendeten authentifizierten Storage-GET angepasst; der
Avatarfall ist anschließend einzeln erfolgreich. Screenshots wurden visuell
kontrolliert. PR, GitHub-Pflichtprüfungen und Veröffentlichung stehen noch aus.

Die zwischenzeitlich gemergte Tarifänderung #865 wurde vor dem Abschluss aus
`origin/master` übernommen. Nur das Änderungsprotokoll hatte einen Konflikt;
beide Einträge sind erhalten. Der Vergleich der Änderungssätze bestätigt
unveränderten eigenen Produktcode. Am zusammengeführten Stand sind aktualisierter
Prüfplan, Testtypen, Formatprüfung der zusammengeführten Dateien,
Produktionsbau und alle sechs Browserfälle erneut erfolgreich. Der lokale
Prüfumfang bleibt bei 73 Node-, 25 DOM- und 200 Angular-Testdateien.

Im ersten Lauf von PR #866 bestanden 29 der 30 ausgewählten Prüfjobs, darunter
alle Anwendungssuiten, Quality, Produktions-PWA und die vollständige Datenbank-
Suite mit 175 Dateien und 6.550 Tests. Die Profilbildmigration wurde angewendet;
`profile-avatars.test.sql` ist im erfolgreichen Ergebnis enthalten.
Der verbleibende Browserfehler war eine alte exakte Vinted-Menüliste: Die
beauftragten Einträge „Feed“ und „Favoriten“ fehlten in der Testerwartung.
Beide wurden ergänzt, die vollständige Reihenfolge bleibt geprüft. Der zuvor
fehlgeschlagene Fall und alle vier durch `maxFailures` abgebrochenen Fälle
bestehen anschließend gezielt (5/5). Produktcode und ruhender Build sind dabei
unverändert geblieben. Format und dateibezogenes Lint sind erfolgreich; der
abschließende CI-Lauf folgt auf den Korrekturpush.

## 2026-12-11 - Juna - Tariftexte, Credit-Header und Sniper-Vorschau präzisiert

Zusätzliche Cloud-Konten werden auf allen Tarifkarten ausdrücklich mit ihrem
monatlichen Preis angezeigt. Die drei Credit-Pakete verwenden dieselben blauen,
grünen und violetten Kopfbereiche wie Standard, Pro und Ultra. Ihre bisher fest
pausierten Animationen laufen jetzt und folgen der gemeinsamen Bewegungseinstellung.

Das Sniper-Einzelabo bekommt einen eigenen petrolfarbenen Kopf mit endloser
Radaranimation. Beide Angebotsbereiche bieten Pause und Fortsetzen und beachten
reduzierte Bewegung. Preis und Leistungen sind als fertige Produktbeschreibung
formuliert; nur die deaktivierte Buchungsaktion nennt „Bald einzeln buchbar“.
Der bereits enthaltene Feed in Beta, Pro und Ultra bleibt genannt.

„Dein Vinted Feed“ zeigt gekennzeichnete Beispieldaten als kompakte Artikelkacheln
mit dem Raster, Bildformat, Preis, Eigenschaftsbadges und Aktionen des aktuellen
Feeds. Die Vorschau verwendet vorhandene Shared Components und startet keine
echten Feed- oder Favoritenabfragen. Der vorhandene Browserfall wird auf Farben,
Bewegung, Produkttexte und Kachelanordnung angepasst.

Geprüft: `npm run preflight:plan` und `npm run preflight` mit Node 24 und npm
11.13.0 erfolgreich, einschließlich Format, Lint, Typen, Suite-Audit, 155
Skriptverträgen, 11 Orchestrierungsfällen, 4 Logiktests, 16 Angular-Tests und
Produktionsbau. Fünf gezielte Browserfälle am ruhenden Produktionsbau bestehen:
Tarifvergleich bei 390 und 1280 px, Credit-Kauf mit simulierter Zahlung sowie
Credit-/Sniper-Darstellung in 1280 px hell und 390 px dunkel. Die Fälle prüfen
auch AXE, laufende Animationen, Pause/Fortsetzen und reduzierte Bewegung. Die
Aufnahmen wurden zusätzlich visuell kontrolliert.

Lokal lief Chromium 158.0.8127.0; die gesperrte Playwright-Version sieht
158.0.8127.18 vor. Der Bau meldet Warnungen in unveränderten Einkaufs- und
Marktplatzdateien sowie zum initialen Bundlebudget und zur CommonJS-Abhängigkeit
pako. Die zusätzlichen GitHub-Pflichtprüfungen stehen vor PR und Merge noch aus.

Der anschließend gemergte Postfach-Fix #864 wurde aus dem aktuellen Hauptzweig
übernommen. Nur das Änderungsprotokoll hatte einen Konflikt; beide Einträge bleiben
erhalten. Die Tarifdateien und ihre Tests sind dabei unverändert geblieben.
Am zusammengeführten Stand sind Typprüfung, Produktionsbau und dieselben fünf
Browserfälle erneut erfolgreich. Der aktualisierte Prüfplan hat denselben
Auswahlnachweis; bestandene Prüfungen unveränderter Teile werden weiterverwendet.

## 2026-12-11 - Juna - Gemeinsames Vinted-Postfach beschleunigen und geladene Gespräche erhalten

Nach einem Angebots-Direktlink sowie beim normalen Einstieg oder Neuladen schlug
die Liste unter „Alle Konten“ fehl, während das Einzelkonto und der geöffnete Chat
bereits verfügbar waren. Der zusätzliche gemeinsame Abruf liest gespeicherte
Flipbase-Daten; er braucht keinen neuen Vinted-Abgleich. Der ursprüngliche
Produktionsfehlercode war nicht verfügbar. Der folgende Datenbankengpass ist
lokal nachgewiesen, aber dem konkreten Produktionsereignis nicht rückwirkend
als alleinige Ursache zugeordnet.

Der bisherige gemeinsame RPC berechnete Gesprächsversionen vor der Seitengrenze
für den gesamten Bestand, teilweise doppelt. Dabei wiederholten sich die gleichen
Workspace-Rechteprüfungen für viele einzelne Nachrichtenzeilen. Bereits lokal
gelesene Chats können bei Vinted weiter als ungelesen gemeldet bleiben, weil Flipbase
beim Öffnen nur seine lokale Lesebestätigung aktualisiert. Dieser gewachsene
Bestand gehört deshalb ausdrücklich zum geprüften Lastfall.

`marketplace_read_vinted_list` prüft die Verwaltungsberechtigung weiterhin vor
dem Datenzugriff und führt seine vollständig auf diesen Workspace begrenzte
Abfrage jetzt als Security Definer aus. Diese Anfangsprüfung entspricht den
aktuellen SELECT-Policies der drei gelesenen Tabellen. Die Tabellen-RLS, fachlichen
View-Filter, Kontogrenzen, Ausführungsrechte und der leere Suchpfad bleiben bestehen.
Versionen für den Ungelesenvergleich werden nur bei vorhandener Lesebestätigung
berechnet und wiederverwendet; zusätzlich erhalten die höchstens 50 ausgegebenen
Chats ihre vollständige Version. Cursor, Suche und globale Filteranzahlen bleiben
inhaltlich gleich.

Die gemeinsame Ansicht erhält beim Aktualisieren jetzt die letzte erfolgreiche
Cache-Seite. Auch nach fehlgeschlagenem Abruf und erneutem Bereichswechsel bleibt
sie sichtbar, während ein neuer Abruf läuft. Abmeldung, Nutzerwechsel und
entzogene Berechtigung leeren den Cache weiterhin. Bekannte vorübergehende
Verbindungs-, Pool- und Gatewayfehler werden höchstens zweimal mit Abstand
wiederholt. SQL-Abbrüche mit Code `57014`, Rechtefehler, fehlende Funktionen und
ungültige Antworten werden nicht automatisch wiederholt. Kontextwechsel,
manueller Neuabruf und Zerstörung verwerfen ausstehende Wiederholungen.
Servercode und HTTP-Status bleiben am API-Fehler erhalten; protokolliert werden
nur Fehlerkennung, Listenart und Versuchszahl, keine Gesprächsinhalte oder Suche.

Nachweise: 127 gezielte Frontendtests bestehen. Cache-Verlust, fehlende
Wiederaufnahme und die ungeeignete Wiederholung eines SQL-Abbruchs wurden vor
der jeweiligen Korrektur als fehlschlagende Regression nachgestellt. Der
Nachrichten-Komponententest deckt den Angebots-Direktlink zum zweiten Konto,
fertigen Chat und die zunächst fehlgeschlagene gemeinsame Liste ab.

Auf isoliertem PostgreSQL 17.11 bestehen 46 Datenbankprüfungen einschließlich
Suche, Folgeseite, Lesebestätigungen, globalem Ungelesenzähler sowie fremden
Workspaces, einfachen Mitgliedern, anonymem Zugriff, Lizenzablauf und Archivierung.
Der neue Lastfall mit 1.000 Chats und je zehn Eingängen überschreitet mit dem
Original das Zwei-Sekunden-Limit; die Korrektur braucht rund 380 ms. Bei jeweils
vollständig lokal bestätigtem Bestand sinkt der Median für 500 Chats von 4.438 auf
193 ms und für 2.000 Chats von 17.028 auf 839 ms. Vollständige JSON-Antworten für
erste und zweite Seite, Ungelesenfilter und Suche stimmen in drei verschiedenen
500er-Beständen zwischen Original und Korrektur überein. Das sind synthetische
lokale Messwerte, keine Produktionslaufzeiten.

Die Datenbankfixture verwendet originale Marktplatztabellen, Indizes, Funktionen
und Policies mit vereinfachtem Auth-Unterbau. Der Lizenzzweig stammt aus Schema
355 und bildet die getesteten Zustände ohne Abo ab; der vollständige aktuelle
Billing- und Migrationsstand bleibt Teil der Supabase-CI. Die neue Migration wurde
aus echten PostgreSQL-Schemata mit migra erzeugt und ersetzt nur diesen RPC.
Nach Anwendung ist der Schema- und Rechte-Diff leer; die über postgres-meta
erzeugten Typen sind vor und nach der Änderung identisch.

Unabhängige Frontend- und SQL-Sicherheitsprüfung ohne offenen Befund. Der aktuelle
Hauptstand einschließlich Studio-Entfernung, mobilem Sperrfilter, Tarifnavigation
(#858), Gegenangebot-Dialog (#862) und Fotostudio-Begrenzung (#863) wurde integriert;
beim Zusammenführen wurden beide Änderungsprotokolle erhalten. Der abschließende
lokale Vorabcheck mit Node 24 und npm 11.13.0 besteht: Migrationsumfang/-paket,
Lockfiles, Format, Lint, Anwendungs-/Testtypen, Suite-Audit, 155 Skripttests,
11 Orchestrierungsfälle, 25 Logiktests, 1.142 Angular-Tests und Produktionsbau.
Im ersten Angular-Durchlauf brachen neun Testprozesse unerwartet ab, ohne einen
fehlgeschlagenen Testfall. Die vollständige unveränderte Auswahl von 60 Dateien
wurde daraufhin mit zwei parallelen Prozessen erfolgreich ausgeführt; bereits
bestandene unveränderte Prüfungen wurden wiederverwendet. Der Bau meldet die
bestehenden Hinweise zur Bundlegröße, CommonJS-Abhängigkeit und unveränderten
Vorlagen. Die tatsächliche neue Migrationsdatei wurde zusätzlich
gegen den Originalstand angewendet und ergibt denselben leeren Schema-/Rechte-Diff;
eine anschließende Entfernung der Leerzeile am Dateiende lässt alle SQL-Statements
unverändert. GitHub-/Browsernachweise, PR und Veröffentlichung stehen noch aus.

## 2026-12-11 - Juna - Tarif-PR mit dem abgeschlossenen Serverumbau zusammenführen

Nach erneuter Freigabe den aktuellen master einschließlich #859, #860, #862
und #863 in den Tarif-PR #858 übernommen. Damit enthält das Release bereits
Caddy und Supabase-Konfiguration ohne Studio und Authelia. Die aktuelle
Credit-Begrenzung des Fotostudios aus #863 bleibt erhalten; sie verändert
keine Schnittstelle des Credit-Kaufs. Nur das Änderungsprotokoll hatte einen
Konflikt, sämtliche Einträge beider Seiten bleiben erhalten.

Die vorherigen fachlichen und visuellen Nachweise gelten für unveränderte
Tarifdateien weiter. Der Entwicklungscheck wird am zusammengeführten Stand
wiederholt; die ausgewählten GitHub-Pflichtprüfungen müssen vor dem Merge
bestehen. Der frühere rote Browser-Kernjob brach beim Supabase-Start ab,
bevor Browserfälle ausgeführt wurden. Ergebnisse werden im PR festgehalten.

## 2026-12-11 - Juna - Gegenangebot-Dialog vereinfacht

Der Gegenangebot-Dialog zeigt nach dem freigegebenen Mockup nur noch Artikelpreis
und Käuferangebot nebeneinander, das Feld „Dein Gegenangebot“ und die Aktionen
„Abbrechen“ und „Senden“. Doppelte Preisregeln, Rabattberechnung und Vorschautexte
entfallen. Ungültige Beträge erhalten erst beim Absenden einen konkreten Hinweis
direkt am gemeinsamen Zahlenfeld. Technische Fehler bleiben davon getrennt.

„Senden“ und die Eingabetaste starten den vorhandenen Versandauftrag. Die
Preisgrenzen, Centprüfung, Kontobindung und Absicherung gegen doppelte Anfragen
bleiben bestehen. Der vorhandene Browserfall prüft die kompakte Darstellung,
Feldfehler, Abbrechen mit Rückfokus und den Versandstatus mit gemockten Antworten.

## 2026-12-11 - Juna - KI-Fotostudio nach Credits statt Stundenlimit begrenzen

Neue OpenAI-Hintergrundbearbeitungen sind nicht mehr zusätzlich auf 24
Anfragen pro Stunde oder 48 in 24 Stunden begrenzt. Es gilt die vorhandene
Credit-Prüfung vor dem Anbieteraufruf. Cache-Treffer, Originalfotos, Sperren
für laufende Aufträge und Anbieterlimits bleiben unverändert.

Untergrund glätten entfällt in „Optik & Zuschnitt“ und kann auch von
älteren Clients nicht mehr neu beauftragt werden. Zuschnitt, Drehung
und weitere Regler bleiben. Vorhandene Masken bleiben in Vorschau und
Relist nutzbar; Originale und gespeicherte Dateien werden nicht verändert.

Fehlermeldungen stehen mit Abstand unter den Aktionen innerhalb der Karte.
Der 390-Pixel-Browsertest prüft den Warnkasten und die Wiederholung im
Fotostudio. Die Datenbanktests decken beide früheren Grenzen, die Sperre
für laufende Aufträge und die Wiederverwendung einer fertigen Bearbeitung ab.

## 2026-12-11 - Juna - Supabase Studio und Authelia entfernt

Die grafische Supabase-Verwaltung wurde nie genutzt. Die Datenbank wird über
Migrationen und `psql` gepflegt, eine eigene Nutzerverwaltung entsteht später
im Admin-Bereich. Deshalb entfallen Studio, postgres-meta und Authelia samt
`auth.flipbase.de`. Unter `api.flipbase.de` antworten alle Pfade außerhalb der
API jetzt mit 404. `deploy/docker-compose.without-studio.yml` hält Studio und
postgres-meta auf dem Server aus und ersetzt die Abhängigkeiten von API-Gateway
und Caddy auf Studio. Lokal ist Studio in `supabase/config.toml` abgeschaltet;
`supabase gen types` startet postgres-meta weiterhin nur kurz für die Typen.
Die Studio-Variablen in der Server-`.env` und die Studio-Routen im Envoy des
offiziellen Pakets bleiben unverändert: Ohne die Variablen warnt Compose bei
jedem Lauf, und Envoy ist nur intern erreichbar.

Gemessen am 11.12.2026: Die drei Container belegten zusammen etwa 205 MB RAM,
ihre Abbilder etwa 2,3 GB Platz. Geprüft wurde die neue Compose-Zusammenstellung
auf dem Server mit `docker compose config`; dabei fallen genau Studio, Meta und
Authelia weg. Das Entfernen der Container und Abbilder auf dem Server folgt
nach dem Merge.

## 2026-12-11 - Juna - Sperrfilter auf dem Handy neben der Ansicht

Der Knopf „Gesperrte“ steht unter 768 px rechts neben Raster- und
Listenansicht statt als dritte Spalte in der Filterreihe. Dort wurde die Anzahl
bei 320 und 390 px abgeschnitten, und der Knopf überschrieb die gemeinsame
Button-Komponente per Nachfahrenselektor (Verstoß gegen die Shared-UI-Prüfung,
der jeden PR mit Workflowprüfung blockierte). Konto und Zeitraum teilen sich auf
dem Handy jetzt die Filterreihe. Ab 768 px bleibt die Anordnung unverändert.
Der Knopf ist einmal als Vorlage definiert und wird je nach Breite eingeblendet.

Geprüft: Shared-UI-Prüfung ohne Befund. Der erweiterte Browsertest
„Kleiderschrank-Kontofilter“ prüft bei 320, 390 und 700 px die Position neben
der Ansicht, das sichtbare Icon und ungekürzten Text samt Anzahl, außerdem den
unveränderten Desktop. Lokal gegen eine frische Supabase mit allen Migrationen.

## 2026-12-11 - Juna - Neue Tarifbereiche an die freigegebenen Kartenköpfe angleichen

Nach der Freigabe zur Veröffentlichung den aktuellen master einschließlich PR
#857 übernommen. Der einzige Konflikt lag im Änderungsprotokoll; beide Einträge
bleiben erhalten. Die Headeroptik der App-Tarife wird als gemeinsamer
OfferHeader für App-Tarife, Credit-Pakete und Sniper-Einzelabo verwendet.
Credit-Angebote nutzen Violett und das KI-Symbol, der Sniper Grün und das
Bot-Symbol. Die neuen Angebotstitel erhalten Platz für Umbruch und Abstand
zur dekorativen Kachel. Verläufe, Ringe und Punktraster kommen in Hell und
Dunkel aus derselben Gestaltung wie die App-Tarife.

Der vorhandene Browserablauf prüft die tatsächlichen Headerfarben gegen die
zugehörigen Tarifköpfe, freie Titel-/Symbolflächen sowie die neuen Angebote
mit AXE. Der Sniper bleibt ein für alle gesperrtes zukünftiges Einzelabo.

Geprüft am zusammengeführten Stand: `npm run preflight:plan` und
`npm run preflight` mit Node 24/npm 11.13.0 erfolgreich, einschließlich Format,
Lint, Typen, 181 Skriptverträgen, 11 Orchestrierungsfällen, 41 Logiktests,
70 Angular-Tests und Produktionsbau. Fünf Browserfälle mit simuliertem Backend
bestehen in 1280px hell und 390px dunkel; die Aufnahmen wurden zusätzlich
visuell geprüft. Die GitHub-Pflichtprüfungen folgen im freigegebenen PR.

## 2026-12-11 - Juna - Tarife, KI-Credits und Sniper-Vorschau bündeln

„Tarife entdecken“ erhält die Bereiche FlipBase-Tarife, KI-Credits und Vinted
Sniper mit eigenen URLs. Die Credit-Pakete sind direkt sichtbar; der schmale
Button unter dem KI-Verbrauch im Profilmenü und die Stripe-Rückkehr führen
dorthin. Auf Nutzerwunsch entfällt der Kaufbutton unter Einstellungen →
Abonnement, die Guthabenübersicht bleibt dort erhalten. Der Profileinstieg
schließt das Menü und bleibt unabhängig von Guthabenabruf und Adminstatus erreichbar. Die
Guthabenanzeige lädt bei identischen Abo-Daten nicht erneut und behält ihre
Werte während einer tatsächlichen Aktualisierung. Konto- und Checkoutwechsel
entfernen vorheriges Guthaben und offene Kaufdialoge.

Der Server zeigt den Credit-Katalog auch bei gesperrtem Kauf und unterscheidet
die Live-Adminsperre von fehlender Zahlungskonfiguration. Die bestehende Sperre
bleibt im Checkout wirksam. „Kontoweites Abo verwalten“ heißt jetzt „Abonnement
verwalten“ und kennzeichnet das externe Stripe-Kundenportal.

Der Vinted Sniper wird auf ausdrücklichen Nutzerwunsch nur als zukünftiges
Einzelprodukt präsentiert: beschreibende Texte, gekennzeichnete Feed-Beispiele
und eine deaktivierte Buchungskarte mit geplantem Preis von 9,99 € pro Monat.
Es wird kein neues zahlbares Produkt aktiviert und kein bestehender Zugang
verändert.

Geprüft: lokaler Vorabcheck mit Node 24 und npm 11.13.0 erfolgreich, einschließlich
Format, Lint, TypeScript, Suite-Zuordnung, 181 Skriptverträgen, 11
Orchestrierungsfällen, 41 Logiktests, 70 Angular-Tests und Produktionsbau.
Die beiden neuen Flackerregressionen schlugen vor der Korrektur reproduzierbar
fehl und bestehen danach. Sechs Credit-/Zahlungstests bestehen mit Deno-Typprüfung
und simulierten Stripe-Antworten; lokal lief Deno 2.9.9 statt der hier nicht
verfügbaren 2.9.7 mit exakt versionierten echten npm-Typdefinitionen.

Fünf gezielte Browserfälle mit simulierten Backend-/Stripe-Antworten bestehen
am lokalen Produktionsbau: Buchung und Kundenportal, Credit-Kauf über das
Profilmenü und Gutschrift sowie Tarifnavigation und gesperrter
Sniper in 1280px hell und 390px dunkel. Tastaturwechsel, Browser-Zurück,
Menüschließen, Bildschirmbreite und AXE-Prüfungen sind enthalten. Verwendet wurde Chromium
158.0.8127.0; der vorgesehene Playwright-Browser 158.0.8127.18 war im lokalen
Download nicht erreichbar. Die zusätzlichen GitHub-Pflichtprüfungen stehen
vor PR-Freigabe und Veröffentlichung noch aus.

## 2026-12-11 - Juna - Liegengebliebene Zweige geprüft und aufgeräumt

Alle Zweige und Arbeitsordner ohne Stand im master gegen gemergte PRs, Commits
und vorhandene Funktionen geprüft. Überholt waren unter anderem persönliche
Vinted-Feeds (#726), Vinted-Verkaufsentwürfe (#695, #733), der
Veröffentlichen-Fix mit Accessoire-Migration (#767), das Konto-Flackern (#844)
und die KI-Guthaben je Abo-Monat (#852). Diese Stände sowie Preisdialog-Haken
und Einkaufspreis in der Verkaufsauswahl wurden auf Wunsch verworfen. Vor dem
Löschen wurden alle Zweigstände und nicht committeten Änderungen außerhalb des
Repositorys gesichert. Gemergte lokale und entfernte Aufgabenzweige wurden
entfernt. Offen bleiben Rechtstexte, Artikelbilder in Glocken-Meldungen,
Kleinanzeigen-Arbeitstab, eBay-GraphQL-Abgleich und der Veröffentlichungsstatus
im Kleiderschrank.

## 2026-12-11 - Juna - Kleiderschrankfilter gleichmäßig verteilen

Der gelbe Rand bei „Alle Konten“ und beim Änderungszeitraum liegt jetzt innen
im Filterchip, damit er an den Kanten des Kleiderschranks sichtbar bleibt.
Auf Handys teilen Konto und Änderungszeitraum die Inhaltsbreite gleichmäßig.
Gibt es gesperrte Konten, sind alle drei Filter gleich breit. Auf besonders
schmalen Geräten bleibt beim Sperrfilter Platz für Text und Anzahl. Desktop
und die Werkzeuge eines einzelnen Kontos behalten ihre bisherige Anordnung.

Der Browsertest prüft beide Handyaufteilungen, die unveränderte kompakte
Desktopansicht, den Auswahlzustand und die vier Kanten des Fokusrings.

## 2026-12-10 - Juna - Passwort-zurücksetzen-Mail im Flipbase-Stil

„Passwort vergessen?“ verschickt künftig eine deutsche HTML-Mail im Stil der
Beta-Einladung statt des englischen Supabase-Standards. Die Vorlage liegt wie
die übrigen unter `landing/templates/` und `public/templates/`; Betreff und
Vorlagenadresse stehen fest in `deploy/docker-compose.beta-application.yml`.
Die Compose-Datei wird auf dem Server von Hand nach `/opt/supabase/` kopiert und
der Anmeldedienst danach neu erstellt.

Geprüft: Vorlage gegen die Beta-Einladung verglichen (nur Texte geändert),
Vorabcheck. Die tatsächliche Mail ist erst nach Auslieferung und Neustart des
Anmeldedienstes prüfbar.

## 2026-12-10 - Juna - Kopfzeile, Fokusring und Zahlungsarten der Kasse

Der Knopf „Laufende Aktionen“ steht ohne Fläche in der Kopfzeile und zeigt beim
Überfahren einen runden Hintergrund wie Glocke und Design-Umschalter. Der
Administrationsknopf steht links in der Kopfzeile, wo sonst der Workspace steht.
Eingabe- und Auswahlfelder tragen beim Fokus nur noch den gelben Ring; die
dunkle Außenkante und das kurze dunkle Aufblitzen des Umrisses sind entfernt.
Die Stripe-Kasse für Abos ist nicht mehr auf Karte beschränkt und zeigt die im
Stripe-Dashboard aktiven, abofähigen Zahlungsarten. Google Pay ist dort noch
ausgeschaltet.

Geprüft: Vorabcheck erfolgreich, Kopfzeilentest angepasst; Optik als
vorübergehende Vorschau auf der Live-Seite angesehen, da lokal ohne Docker
keine Anmeldung möglich war. Die Kasse mit den neuen Zahlungsarten ist erst nach
der Auslieferung sichtbar.

## 2026-12-10 - Juna - Login-Seite vervollständigt

Die Anmeldeseite zeigt keinen Kündigungslink und keinen Beta-Einladungshinweis
mehr; der Kündigungsweg bleibt über Startseite und Aboverwaltung erreichbar.
Das Passwortfeld hat ein Auge zum Ein- und Ausblenden. „Passwort vergessen?“
schickt über Supabase einen Link auf `/auth/set-password`; ein bereits
registriertes Konto sieht dort „Neues Passwort festlegen“ ohne erneute
AGB-Zustimmung und landet danach in der Übersicht. Textfelder tragen beim
Fokus wie Auswahlfelder den gelben Markenring, markierter Text ist gelb statt
grün.

Lokal geprüft: Vorabcheck (Format, Lint, Typen, Suite-Audit, node-, dom- und
angular-Tests, Bau) erfolgreich; Login, Auge, Fokusring und Markierung im
Browser hell und dunkel; Rücksetzanfrage erreicht `/auth/v1/recover` mit dem
richtigen Ziel. Der Versand der E-Mail ist mangels lokaler Supabase nicht
durchgespielt; die Browsertests laufen in CI.

## 2026-12-10 - Juna - Abo-Pakete in Stripe freigeschaltet

Standard (19,99 €), Pro (35,99 €) und Ultra (59,99 €) sind in Stripe im Live-
und im Testmodus als monatliche Pauschalpreise inklusive Steuer angelegt. Die
Live-Preis-IDs und der vorhandene Zusatzplatzpreis (9,99 €) stehen in der
Serverkonfiguration des Abrechnungsdienstes, der mit dem unveränderten Release
neu gestartet wurde. Die Tarifseite bietet alle drei Pakete zur Buchung an.
Ein echter Kauf wurde nicht ausgelöst; der gemergte Abo-Zweig ist entfernt.

## 2026-12-10 - Juna - Neuer Kopfbereich im Vinted-Kleiderschrank

Umgesetzt ist die vom Nutzer gewählte Mockup-Variante D
(`docs/design/wardrobe-toolbar-mockup.html`). Der Kleiderschrank zeigt Titel,
Artikelanzahl und Kontozustand in einer Zeile, rechts daneben die Raster- und
Listenumschaltung. Darunter liegt eine Chipreihe mit Kontoauswahl, Aktualisieren,
Kontoeinstellungen, Zeitraum für Änderungen und der Umschaltung für gesperrte
Konten. Alle Chips sind gleich hoch. Auf dem Handy lässt sich die Reihe seitlich
wischen, Konto- und Zeitraumauswahl öffnen als Blatt von unten, die
Kontoeinstellungen ebenfalls.

Ergänzt in gemeinsamen Komponenten statt lokaler Varianten: Chip-Auswahl mit
Symbol, Profilbild, Präfix und Touch-Blatt (`app-custom-select`), Dialog als
Blatt auf dem Handy (`app-modal-shell`, `adaptive`), Knopfgröße `inset` für
Segmentleisten, gedrückter kritischer Zweitknopf und ein Kopfplatz neben dem
Titel (`app-page-header`). Abweichend vom Mockup zeigt „Alle Konten“ ein
Personen-Symbol statt gestapelter Profilbilder, weil diese Seite nicht alle
Profilbilder lädt; das Ladensymbol der Seite bleibt.

Geprüft: Angular-Bau, betroffene Komponententests. Der Browserlauf mit lokaler
Datenbank wurde nicht ausgeführt; er bleibt für die CI im PR.

## 2026-12-10 - Juna - Vinted-Kleiderschrank füllt die Inhaltsbreite

Volle Kachelreihen enden bündig unter den Bedienelementen. Die vorhandenen
Spalten teilen sich die Breite und behalten ihre gleichmäßigen Abstände.
Auch bei wenigen Inseraten bleibt die Kachelgröße dieselbe wie bei einer
gefüllten Reihe. Auf Smartphones bleibt das zweispaltige Raster unverändert.

## 2026-12-10 - Juna - Kontoweite Pakete und laufende Tarifwechsel umsetzen

Die abschließende Nutzerentscheidung ersetzt die unten dokumentierten
Zwischenvorschläge mit einem neuen Abrechnungsmonat: Ein Upgrade erfolgt
innerhalb der bezahlten Periode, der bisherige Zahlungstermin bleibt bestehen.
Der Standardpreis ist ausdrücklich auf **19,99 Euro** korrigiert.
Ein Downgrade gilt erst zum nächsten regulären Termin und ist vorher aufhebbar.

Vorbereitet sind Beta / Standard / Pro / Ultra mit 250 / 500 / 1.500 / 3.000
Monatscredits und 1 / 1 / 3 / 6 Inklusivplätzen. Beim Upgrade bleibt der
ungenutzte Creditrest erhalten; nur die zeitanteilige Differenz zum größeren
Kontingent wird zusätzlich gutgeschrieben. Abo-Credits verfallen beim regulären
Periodenende. Separat gekaufte Credits bleiben erhalten. Die Startstaffel und
Berechnungsregel sind als konkrete Flipbase-Umsetzung vorbereitet; die
Vintz-Hilfe belegt keine genaue Studio-Creditformel.

Die Kasse zeigt alte Restlaufzeitgutschrift, neue anteilige Kosten, verrechnetes
Stripe-Geldguthaben, Zahlbetrag, Creditänderung und unveränderten Folgetermin.
Zahlung und tatsächlich angewandter Tarif müssen bestätigt sein, bevor neue
Rechte entstehen. Wiederholte Anfragen und Webhooks buchen denselben Wechsel
weiter. Bestehende Inklusiv- und Zusatzplätze erhalten ihre IP-, Verbindungs-
und Profilzuordnung; historische Zusatzpreise bleiben bestehen.

Die Umsetzung umfasst Tarifansicht, Landing, Buchungsdialog, Zahlungsabgleich,
Creditverbrauch, periodische Kontingente und die Sperre neuer Cloud-Einrichtungen
über einem vorgemerkten Downgradelimit. Der Hinweis führt zur Aufhebung in der
Aboverwaltung. Details und Konfigurationswerte stehen in
`docs/implementation/account-subscription-plans.md`.

Lokale Vorbereitung auf dem aktuellen Hauptzweig; keine Live-Abrechnung,
Produktivmigration oder Veröffentlichung ausgelöst. Der Stand ist lokal für
die Freigabe des PR vorbereitet; die verpflichtenden CI-Nachweise sind offen.

Die Integration übernimmt eindeutig eigene Einzel-Pilotverträge unter derselben
Stripe- und Buchungs-ID. Eine dauerhaft reservierte Pilotmutation verhindert,
dass ein alter Kündigungsabgleich ein inzwischen übernommenes Abo beendet.
Geteilte oder mehrdeutige Altverträge werden vor Doppelbuchungen geschützt.
Pro und Ultra können weitere an das bezahlte Abo gebundene Bereiche anlegen;
fremde Adminrechte oder archivierte Bereiche erweitern den eigenen Tarif nicht.
Die bestehende Feedstaffel wird auf Server und Oberfläche durchgesetzt, ohne
gespeicherte Filter zu löschen.

Die vollständige bisherige Migrationshistorie (385 Dateien) wurde in isoliertem
PostgreSQL 17.12 angewandt. Die beiden neuen Schemadateien laden mit aktivierter
Funktionskörperprüfung. Echtes pgTAP 1.3.3 bestätigt 224 Fachprüfungen über
Credits, Pilotübernahme, Bereichsrechte, Feed, Verlängerungen und Cloud-Zuordnung.
Die Plattformdienste Auth/Storage/Realtime sind dabei lokale SQL-Fixtures;
dieser Nachweis ersetzt nicht die vollständige Supabase-Integration in CI.
Zusätzlich bestehen 42 gezielte Edge- und Credit-Tests einschließlich
Zahlungswiederholung, verlorenen Antworten, beiden Pilot-/Mutationsreihenfolgen
und Beta-Laufzeit.

Die generierte Migration `20261210144932_account_subscription_plans.sql` wurde
atomar auf die bisherige Migrationshistorie angewandt. Der anschließende
Schemaabgleich mit dem deklarativen Ziel ist leer; die Supabase-Typen sind
aus diesem Stand neu erzeugt. Der lokale Preflight ist erfolgreich: Format,
Lint, TypeScript, Suite-Audit, 250 Skriptverträge, 58 Landingprüfungen,
11 Orchestrierungstests sowie 825 Node-, 217 DOM- und 2.991 Angular-Tests.
Auch Produktionsbuild und PWA-Dateierzeugung sind erfolgreich. Die letzten
beiden Browser-Fixtures wurden gezielt auf Typen, Lint, Format und ladbare
Playwright-Auswahl geprüft; die Anwendungsauswahl des Preflight bleibt gleich.
Tatsächliche Browserausführung, vollständige Supabase-Integration und die
weiteren CI-Gates bleiben offen. Vor Live-Freigabe ist außerdem der reale
Stripe-Testmodusablauf mit konfigurierten Preisen erforderlich.

Nach der PR-/Merge-Freigabe wurde der aktuelle Hauptzweig einschließlich der
Kleiderschrankbreitenkorrektur übernommen. Beide Änderungsprotokolle bleiben
erhalten; der integrierte Produktionsbuild ist erfolgreich. Die Prüfung des
Releasewegs deckte außerdem fehlende Einträge für die drei neuen
Abrechnungsmodule in Paketliste und Docker-Kontext auf. Diese sind ergänzt;
der Pakettest prüft nun auch die relativen Importziele der ausgelieferten
Funktionen.

Die drei neuen Abrechnungs- und Credittests sind außerdem ausdrücklich in der
festen Edge-Testliste des verpflichtenden CI-Prüfschritts registriert.

## 2026-12-10 - Juna - Vintz-Tarifwechsel anhand der offiziellen Hilfe geprüft

Die aktuelle Vintz-Hilfe beschreibt für bestehende Stripe-Kartenabos ein
sofortiges Upgrade gegen Zahlung der Preisdifferenz für den Rest des laufenden
Monats. Ein neuer voller Abrechnungsmonat wird dort nicht beschrieben.
Downgrades gelten zur nächsten Verlängerung; bei PayPal greifen Tarifwechsel
nach Zustimmung und Zahlung zur nächsten Verlängerung. Quellen am 10. Dezember:
https://docs.vintz.ai/accounts/billing und
https://docs.vintz.ai/credits-and-plans.

Abo-Credits verfallen am Ende ihres Abrechnungszeitraums und werden vor
gekauften Credits verbraucht. Gekaufte Credits verfallen nicht. Die konkrete
Anpassung alter Restcredits und neuer Studio-Credits beim Upgrade bleibt in
diesen Hilfeseiten, FAQ und AGB offen. Die Aussage zum fortbestehenden
Verbrauch von Verkaufskontingenten belegt keine Formel für Studio-Credits.
Die öffentliche Demo bestätigt im Tarifdialog nur Reset und Nichtverfall
gekaufter Credits; sie zeigt keine konkrete Upgradeabrechnung.

Die zuvor vorgeschlagene Flipbase-Formel zur Kürzung um gutgeschriebene
Restlaufzeit bleibt ein eigener, noch nicht bestätigter Vorschlag und wird
nicht als Vintz-Verhalten ausgegeben. Kein Tarifwechsel, keine Zahlung,
keine Supportnachricht und keine Anwendungsänderung ausgeführt.

## 2026-12-10 - Juna - Neuer Abrechnungsmonat und Creditkorrektur zur Gutschrift

Die Nutzerpräzisierung ersetzt den vorherigen Vorschlag mit unverändertem
Abrechnungstermin: Ein sofortiger Paketwechsel beginnt einen vollständigen
neuen Abrechnungsmonat. Abgerechnet wird der volle neue Monatspreis abzüglich
der Gutschrift für die ungenutzte alte Laufzeit. Das gesamte neue
Monatskontingent wird bereitgestellt. Separat gekaufte Creditpakete verfallen
ausdrücklich nicht. Die zwischenzeitlich vorgeschlagene vollständige Mitnahme
alter Restcredits wurde vom Nutzer wegen der gleichzeitigen Geldgutschrift
wieder infrage gestellt und wird nicht als endgültige Regel behandelt.
Bei der nächsten regulären Verlängerung verfallen verbliebene Abo-Credits
einschließlich dieses Übertrags; anschließend gilt das neue volle Kontingent.

Neuer Vorschlag für die Gegenrechnung: Aus dem tatsächlich ungenutzten alten
Monatsbudget den Creditanteil der gutgeschriebenen Restlaufzeit entfernen.
Übertrag = max(0, alter Rest - altes Monatskontingent * verbleibender Zeitanteil).
Beispiel: 500 Monatscredits, 400 übrig und 50 Prozent Restlaufzeit ergeben
150 übertragene Credits; mit neuem Pro-Kontingent von 1.500 insgesamt 1.650.
Bei nur 200 übrigen Credits entsteht kein Übertrag und kein negativer Bestand.
Diese Formel ist eine Empfehlung, noch keine ausdrücklich bestätigte Festlegung.
Gekaufte Credits gehören nicht in diese Berechnung. Bereits verbrauchte Credits
werden nicht rückwirkend zurückgeholt; diese verbleibende wirtschaftliche
Grenze ist von einer doppelten Gutschrift zu unterscheiden. Wiederholte
Zahlungsereignisse dürfen keinen zweiten Creditgrant auslösen. Keine
Anwendungs- oder Produktionsänderung vorgenommen.

## 2026-12-10 - Juna - Aktuelle Vintz-Credits und Guthabenwechsel verglichen

Die offizielle Vintz-Preisseite am 10. Dezember erneut gelesen: Starter
9,90 Euro / 250 Studio-Credits / 1 Cloudkonto, Pro 27,90 Euro / 1.000 Credits /
3 Konten, Scale 49,90 Euro / 3.000 Credits / 10 Konten. Vintz nennt für
reguläre Bildausgaben 10 Credits in 2K und 20 in 4K. Abo-Credits verfallen
laut Preis-FAQ und AGB am Ende des Abrechnungsmonats; gekaufte Credits bleiben.
Quellen: https://vintz.ai/de/pricing und https://vintz.ai/terms.

Nutzerentscheidung für Flipbase: Ungenutzte Abo-Credits bei einem Wechsel
innerhalb der laufenden Periode erhalten. Zum regulären Abrechnungstermin
verfallen alle verbliebenen Abo-Credits; das Guthaben wird durch das neue
Monatskontingent ersetzt und nicht angespart. Der Checkout muss die Gutschrift
der alten Restlaufzeit, den neuen anteiligen Preis und den fälligen Betrag
vor der Bestätigung einzeln zeigen.

Als noch nicht freigegebene Startstaffel vorgeschlagen: Beta 250, Standard
500, Pro 1.500 und Ultra 3.000 Credits. Bei einem sofortigen Upgrade lautet
der Vorschlag: bestehenden Rest erhalten und nur die zeitanteilige Differenz
der Paketkontingente ergänzen. Das ist eine Ergänzung zur Nutzerentscheidung,
keine bereits ausdrücklich beschlossene Berechnungsformel. Bekannte Kosten
einzelner Freistellungen sind keine vollständige Kostenbasis aller Bildaktionen.
Keine Anwendungslogik, Tarifpreise oder Produktionsdaten verändert.

## 2026-12-10 - Juna - Paketwechsel, KI-Kontingente und Zusatzplätze geprüft

Lesende Prüfung des Hauptzweigs `9a99febaeadd45f20f93f96c2faec056cbeb568c`,
der gespeicherten Abo-Planung und der aktuellen Stripe-Dokumentation. Die
Tarifkarten nennen Beta 9,99 Euro / 1 Platz / 250 Credits, Standard 19 Euro /
1 Platz / 100 Credits, Pro 35,99 Euro / 3 Plätze / 300 Credits und Ultra
59,99 Euro / 6 Plätze / 500 Credits. Serverseitig ist bislang nur der
kontoweite Beta-Tarif mit 9,99 Euro je Platz umgesetzt. Das Kundenportal
verlangt deaktivierte Tarifwechsel; der Rechnungsabgleich akzeptiert keine
anteiligen Upgrade-Rechnungen. Eine Freischaltung der Karten allein genügt
deshalb nicht.

Die gewünschte Übernahme bestehender IPs erfordert dieselbe Abo- und
Kontozuordnung. Inklusivplätze und separat bezahlte Zusatzplätze müssen als
unabhängige Ansprüche geführt werden; diese Unterscheidung fehlt bisher.
Ein bezahlter Wechsel soll den ungenutzten alten Paketanteil mit dem neuen
verrechnen, den Verbrauch erhalten und nur die zeitanteilige Credit-Differenz
einmalig ergänzen. Zusatzplätze und gekaufte Credits behalten ihre Zuordnung.
Die bisherigen Beta-Mengen und historische Zusatzpreise sind bei einer
Migration zu erhalten.

Für endgültige Paketcredits fehlt eine vollständige aktuelle Kostenbasis aller
Bildaktionen. Die gespeicherte November-Planung lässt diese Mengen ausdrücklich
offen. Zusätzlich existiert ein persönliches, über eine Umgebungsvariable
gesteuertes Beta-Budget mit 1.000 Credits als Code-Standard; dessen produktiver
Wert wurde nicht ausgelesen. Keine neue Creditstaffel als kalkuliert freigegeben.
Keine Anwendungslogik, Stripe-Konfiguration oder Produktionsdaten verändert;
keine Anwendungstests ausgeführt. Nur diese Analyse lokal protokolliert.

## 2026-12-10 - Juna - Gleichmäßige Abstände im Vinted-Kleiderschrank

Im Kleiderschrank haben die Artikelkarten horizontal und vertikal denselben
Abstand wie bei den Verkäufen. Auf breiten Bildschirmen passen weiterhin mehr
Karten nebeneinander; die maximale Kartenbreite bleibt unverändert.

## 2026-12-10 - Juna - Alle Artikelfotos als Standard für KI-Hintergründe

Beim Öffnen des Fotostudios wählt „Anwenden auf“ alle Artikelfotos vor und zeigt
den passenden Credit-Bedarf. Mehrere Artikelfotos können weiterhin den bereits
bearbeiteten Titelhintergrund als Vorlage nutzen. Wenn nur ein Artikelfoto
vorhanden ist, lässt sich direkt ein neuer Hintergrund erstellen.

## 2026-12-10 - Juna - Fotostudio-Umschalter und Betonboden

Original, Vorschau und Vergleich stehen im Fotostudio in einer eingefassten
Gruppe mit sichtbarer Auswahl. Unter „Anwenden auf“ stehen zuerst alle
Artikelfotos, dann die Fotoauswahl und dann das einzelne Foto. Steinboden
ohne Muster verwendet eine durchgehende Natursteinfläche. Fugenloser Betonboden
mit leichter Struktur steht als eigener, speicherbarer Hintergrundstil bereit.

## 2026-12-10 - Juna - Tragebilder nach Hintergrundtausch und offene Fransenzwischenräume

Das Fotostudio verwendet beim Tragebild das bereits geladene Original des
ausgewählten Fotos. So kann das Tragebild auch entstehen, wenn sich das Foto
nach einem Hintergrundtausch nicht erneut abrufen lässt. Beim automatischen
Hintergrundtausch bleiben erkannte schmale Öffnungen beim Glätten der Kanten
und Retuschieren des neuen Hintergrunds frei.

## 2026-12-09 - Juna - Leisere Tarifkarten im Stil des KI-Bands

Die Köpfe der Tarifkarten verwenden statt kräftiger Pastellflächen mit dunkler
Schrift nur noch einen angehauchten Verlauf der Tariffarbe mit Ringen,
Punktraster und weniger Funkeln. Der Tarifname steht in normaler Schriftfarbe,
Kacheln und Kartenrand sind gedämpft getönt. Im Dunkelmodus bleibt die
Beta-Fläche fast neutral, weil Gelb dort zu Oliv mischt; die Beta-Kachel bleibt
im Logo-Gelb. Der gelbe Leuchtrand und der Ultra-Lichtschimmer entfallen.

## 2026-12-09 - Juna - Wiederholten Checkout nach Statusabfragen absichern

Im Live-Browser öffnete der erste Credit-Checkout. Der zweite erhielt HTTP 429,
weil mehrere Statusabfragen der Abo-Seite das gemeinsame Anfragelimit
verbrauchten. Die drei lesenden Abrechnungsaktionen verwenden jetzt ein
eigenes Limit. Käufe, Stripe-Ereignisse und Kündigungen behalten ihre
bisherige Begrenzung. Der Gateway-Test bildet die Reihenfolge aus dem Browser
ab und prüft, dass Statusabfragen und Käufe weiter begrenzt werden.

## 2026-12-09 - Juna - Credit-Kasse mit Kundenrolle live geprüft

Im veröffentlichten Flipbase zeigte ein temporäres Konto ohne Betreiberrechte
und ohne Abo unter Einstellungen → Abonnement alle drei Einmalpakete.
Die einzelnen Käufe öffneten Stripe Checkout mit 500 Credits für 9,90 €,
1.200 für 19,90 € und 3.000 für 39,90 €. Ein Versuch mit mehreren unmittelbar
aufeinanderfolgenden Checkouts erreichte beim zweiten Aufruf zunächst keine
Weiterleitung. Die Einzelprüfungen zeigten alle drei Beträge, und Stripe
bestätigte den Status „unpaid“. Die Prüfsitzungen wurden geschlossen und
die temporären Konten samt Arbeitsbereichen entfernt.

## 2026-12-09 - Juna - Bestätigte Vinted-Aufträge anzeigen und Aktionsverlauf leeren

Die Aktionsübersicht entfernte bestätigte Inserate nach dem Erfolgstoast
und blendete sie beim Neuladen aus. Fertige Veröffentlichungen und Relists
bleiben unter „Vergangen“ sichtbar. Die Erfolgsmeldung erscheint einmalig.
Eine weitere Prüfung durch Vinted bleibt am bestätigten Auftrag erkennbar.
Normale Verlaufsmeldungen bleiben sieben Tage sichtbar. „Verlauf leeren“
blendet sie für die aktuelle Person und ihren Workspace in diesem Browser
aus. Laufende Aufträge und Einträge mit offenen Prüfschritten bleiben erreichbar.

## 2026-12-09 - Juna - Stripe-Credit-Pakete und Abrechnungsdienst

Die drei einmaligen Stripe-Preise für 500, 1.200 und 3.000 Credits sind angelegt.
Ein Stripe-Sandboxkauf über 9,90 € schrieb dem vorgesehenen Flipbase-Konto
500 Credits gut. Eine erneute Zustellung desselben Stripe-Ereignisses änderte
das Guthaben nicht. Das Releasepaket enthält jetzt die beiden fehlenden
Abrechnungsmodule. Container- und Deployment-Prüfung rufen die Abrechnung
selbst auf.

## 2026-12-09 - Juna - Flackern der Cloud-Plätze auf der Vinted-Kontoseite beheben

Die Anzeige „0 frei“ der Cloud-Plätze verschwand immer wieder kurz. Die
Cloud-Belegung lud bei jeder Aktualisierung der Kontoliste neu, weil dabei eine
neue Liste entsteht, und war während des Ladens leer. Die Belegung lädt jetzt
nur noch neu, wenn sich Konto, Ausführungsart, Status oder Sperre ändern.
Während des Neuladens bleibt die letzte Belegung desselben Arbeitsplatzes stehen.

## 2026-12-09 - Juna - Vinted-Schalprüfung, Bestätigung und Kategorieauswahl korrigieren

Beim Burberry-Schal setzt der gespeicherte Kategoriepfad weiterhin die Zielgruppe
Damen. Der Abbruch lag beim erneuten Auslesen des vollständigen Menüs nach dem
Fotoupload. Im Browsertest löst eine unlesbare Option nach dem dritten Upload
denselben Fehlerschritt wie Auftrag 118 aus. Der Worker prüft nach dem Upload
den sichtbaren Formularwert gegen die zuvor eindeutig bestätigte Auswahl.
Ein veränderter Wert stoppt das Absenden.

Mit Erstellungs- oder Fotobeleg bleibt die Veröffentlichungsprüfung bei einem
aktiven Kontozeitplan auch zwischen dem ersten und nächsten vollständigen
Abgleich offen. Nach zwei vollständigen Abgleichen ohne Treffer oder nach
Ablauf des Zeitfensters erscheint der ungeklärte Status. Die Kategorieauswahl
öffnet unter dem Feld oder weicht bei Platzmangel nach oben aus.

## 2026-12-09 - Juna - Vinted-Zielgruppe und verspätete Relist-Bestätigung untersucht

Auftrag 118 für den Burberry-Schal brach um 18:47 Uhr nach dem Fotoupload
beim erneuten Auslesen der Vinted-Zielgruppe ab. Die Prüfung liegt vor dem
Absenden. Die konkrete Abweichung im Auswahlmenü ist in den Produktionsdaten
dieses Versuchs nicht erfasst. Der folgende vollständige Kontoabgleich fand
kein passendes Inserat.

Der Relist der Nike-Barcelona-Jacke hatte um 11:26 Uhr noch keine bestätigte
Vinted-Inseratsnummer. Der daraufhin automatisch gestartete vollständige
Abgleich konnte den Auftrag noch nicht bestätigen. Der nächste geplante
Abgleich bestätigte die Jacke um 11:29 Uhr als aktiv. Zwischen beiden Abrufen
konnte die Oberfläche bereits „Veröffentlichung nicht bestätigt“ anzeigen,
weil der Status nur einen gerade wartenden oder laufenden Abgleich berücksichtigt.

## 2026-12-09 - Juna - Chat-Entwurf und Angebot zu Vinted-Favoriten

Ein Klick auf eine Favoritenmeldung ohne bestehendes Gespräch öffnete bisher
vinted.de; auf dem Handy startete dadurch die Vinted-App. Die Meldung öffnet jetzt
einen Chat-Entwurf in Flipbase. Auf Vinted entsteht erst mit der ersten Nachricht
oder mit „Angebot senden“ ein Gespräch. Das Angebot muss mindestens die Hälfte
und weniger als den vollen Artikelpreis betragen und folgt nach der Nachricht.

Der Versand nutzt die vorhandenen Favoritenaufträge mit der Herkunft „manuell“.
Er folgt der Nachrichtenfreigabe der anfragenden Person, nicht der Automatik.
Automatik-Verlauf, Einstellungsänderungen und das Bot-Kennzeichen im Chat
betreffen nur automatische Aufträge.

## 2026-12-09 - Juna - Beta-Sperren aufheben und verbliebene Sperren markieren

Ein Beta-Tester konnte auf einem Xiaomi-Handy Push nicht einschalten. Ursache war
kein Gerätefehler: Push war serverseitig nur für ein Pilotkonto freigegeben. Auf
dem Server gilt jetzt `WEB_PUSH_ALLOW_ALL=true`; Push-Funktionen und Worker
wurden mit der gespeicherten Freigabe neu erzeugt (`/healthz`: `scope: global`).
Die Labelbibliothek ließ sich noch nicht für Leser freischalten, weil kein Label
veröffentlicht ist.

KI-Verbindungen dürfen Vinted-Preise jetzt für alle Konten mit gebuchtem
Cloud-Abo ändern und sehen deren Abrufläufe, nicht mehr nur Betreiber. Gesperrt
bleiben die Barcode-KI-Suche (Tokenkosten) und die Vinted-Registrierung über die
Cloud (funktioniert noch nicht). Beide Aktionen sind für Nutzer sichtbar, aber
deaktiviert und als „Noch gesperrt“ markiert; Admins sehen „Nur Admin“.

## 2026-12-09 - Juna - Beta-Credits und Credit-Pakete

Sunburst 2.5 rendert Hintergrundwechsel auf „Hoch“. Die beiden automatischen
Bildschritte kosten jeweils 10 Credits, der einzelne Hintergrundwechsel per
Maske kostet 20 und ein Tragebild 10. Das kontoweite Beta-Abo stellt in jeder
bezahlten Periode 250 Credits bereit. Die Abonnement-Einstellungen zeigen Abo-,
persönliche und gekaufte Credits. Einmalpakete mit 500, 1.200 oder 3.000 Credits
werden nach einer bestätigten Stripe-Zahlung einmalig gutgeschrieben und bleiben
über den Monatswechsel verfügbar. Erstattungen werden dem zugehörigen Kauf
zugeordnet.

## 2026-12-09 - Juna - Sunburst 2.6 an vier Artikelfotos geprüft

Die Freistellungen aus Sunburst 2.5 „Hoch“ und Sunburst 2.6 „Sehr hoch“ jeweils
mit derselben Hintergrundvorlage pro Motiv im unveränderten Flipbase-Worker
zusammengesetzt. 2.5 verarbeitete alle vier Fotos, 2.6 drei. Bei der Strickjacke
lehnte der Worker die Zuordnung mit 2.6 erneut ab. Am Spitzenkragen ließ 2.6
den neuen Hintergrund viel deutlicher durch die Maschen erkennen. Das T-Shirt
hatte mit 2.6 weniger Saum vom alten Hintergrund, die Jeans zeigte keinen
vergleichbaren Vorteil. Die Freistellung kostete nach API-Token 0,048 bis
0,062 USD mit 2.5 und 0,080 bis 0,103 USD mit 2.6. Es wurde keine neue
Qualitätsstufe veröffentlicht.

[Spitzenkragen aus der Sammlung des Auckland Museum, CC BY 4.0](<https://commons.wikimedia.org/wiki/File:Collar,_crochet_(AM_2017.103.8-1).jpg>).

## 2026-12-09 - Juna - Sunburst 2.6 für die Freistellung verglichen

Die rote Strickjacke mit Sunburst 2.6 auf „Hoch“ und „Sehr hoch“ bei
1024 × 1024 Pixeln und identischem Prompt freigestellt. Der unveränderte
Flipbase-Worker verwendete für beide Versuche den vorhandenen Hintergrund
auf „Mittel“. Bei 2.6 „Hoch“ blieb mehr alter Untergrund an der Kante als
bei 2.5 „Hoch“. Das transparente Ergebnis auf „Sehr hoch“ hatte sichtbar
sauberere Kanten, wurde beim Zusammensetzen jedoch wegen unsicherer
Artikelzuordnung abgelehnt. Die aus den API-Token berechneten Kosten der
Freistellung lagen bei 0,061817 USD für „Hoch“ und 0,102797 USD für „Sehr hoch“.
Für diesen Vergleich wurde ein Motiv geprüft. Die Anwendung wurde nicht geändert.

## 2026-12-09 - Juna - Kantenprüfung für die Bildqualität Mittel

Drei echte, frei nutzbare Artikelfotos durch Sunburst 2.5 auf „Mittel“ und den
unveränderten Flipbase-Worker für den automatischen Hintergrundtausch geschickt.
Die Konturen von T-Shirt und Jeans waren sauber. An der roten Strickjacke blieb
entlang Schulter und Ärmel ein sichtbarer Saum des alten Untergrunds. Die
Kontrollkombinationen trennten die Qualitätsstufe der Freistellung von der
Qualitätsstufe des neuen Hintergrunds. „Hoch“ für die Freistellung und
„Mittel“ für den Hintergrund ergab an der Strickjacke nahezu dieselbe
Kante wie „Hoch“ für beide Schritte.

Mit präziserer Kantenanweisung auf „Mittel“ blieb bei einem Versuch der Saum
sichtbar. Der Worker wies den zweiten Versuch wegen unsicherer Zuordnung zurück.
Die Qualitätsbedingung für die Credit-Umstellung ist damit noch offen.

Testfotos von Wikimedia Commons. [T-Shirt von Elkagye, gemeinfrei](https://commons.wikimedia.org/wiki/File:T-shirt2.jpg),
[Strickjacke von Rovdyr, CC BY 2.5](https://commons.wikimedia.org/wiki/File:Cardigan,_sweater.JPG)
und [Jeans von Oktaeder, gemeinfrei](https://commons.wikimedia.org/wiki/File:Jeans.jpg).

## 2026-12-09 - Juna - Vinted-Abbrüche dokumentieren und Entwurf freigeben

Cloud-Aufträge halten den Prüfschritt auch nach Beginn des Fotouploads fest.
Die Entwurfs- und Auftragsübersichten zeigen, ob Fotos, Formular, Löschen des
alten Relist-Inserats oder die Bestätigung betroffen sind.

Ein beendeter, ungeklärter Auftrag für eine Neuveröffentlichung ohne bekannte
Vinted-ID kann nach einem vollständigen Kontoabgleich und eigener Kontrolle
beendet werden. Bei einem möglichen Treffer bleibt der Auftrag gesperrt. Der
Entwurf und seine Originalfotos bleiben für einen neuen Versuch erhalten.

## 2026-12-09 - Juna - Unbestätigten Vinted-Inseratsversuch untersucht

Auftrag 110 für den Burberry-Schal kam durch die Kategorieprüfung. Der Worker
lud alle drei Originalfotos aus Flipbase. Da er jedes nächste Original erst
nach einer bestätigten Vorschau im Vinted-Formular lädt, sind die ersten beiden
Vorschauen belegt. Für das dritte Foto und das Absenden des Formulars fehlt der
Nachweis. Fehler nach Beginn des Uploads werden ohne Fehlerschritt als
`provider_unavailable` gespeichert.

Auch der vollständige Abgleich des Kleiderschranks auf dem Zielkonto um
00:22 Uhr MEZ fand kein passendes neues Inserat. Der Auftrag bleibt offen.

## 2026-12-09 - Juna - KI-Werkzeuge beim Bearbeiten eines Vinted-Inserats

Der Vinted-Bearbeitungsmodus zeigt rechts dieselben Einstiege für KI-Texte und
Bilder wie beim Anlegen. Der Inserats-Check steht in beiden Ansichten unter der
Bilderstellung und bewertet die aktuellen Eingaben. KI-Texte werden erst nach
ausdrücklicher Auswahl in die Maske übernommen; erst Speichern gibt eine Änderung
an Vinted weiter. KI-Bilder aus einem bestehenden Inserat lassen sich getrennt in
der Flipbase-Mediathek speichern und ändern keine veröffentlichten Fotos.

Vor dem Update erzeugte Favoritenzähler enthalten keine Person. Ihr Ziel bleibt
das Inserat. Die Chat-Zuordnung bleibt auf native Meldungen mit nachweisbarer
Zuordnung beschränkt; bestehende Meldungen werden nicht pauschal umgedeutet.

## 2026-12-09 - Juna - Artikelbilder in Vinted-Favoritenmeldungen

Einzelne Favoritenmeldungen in der Flipbase-Glocke verwenden das vorhandene
Artikelbild aus demselben Vinted-Konto. Ohne Bildadresse und bei Sammelmeldungen
bleibt das Logo; nicht ladbare Bilder haben einen neutralen Platzhalter. Ein
belegter Einzelfavorit öffnet das zugeordnete Gespräch in Flipbase oder die
native Chat-Ansicht im passenden Vinted-Konto. Der Klick sendet nichts.
Zählermeldungen bleiben der Rückfall, wo kein aktueller Einzelabruf vorliegt;
System-Push und automatische Favoritennachrichten bleiben getrennt. Für lokale
Konten gehört die Browsererweiterung 1.14.10 zum Update.

## 2026-12-08 - Juna - Stripe-Kündigung und öffentlicher Eingang

Unter Abonnement öffnet Flipbase direkt den Kündigungsdialog für den kontoweiten Vertrag in Stripe. Die öffentliche Seite akzeptiert Kündigungen ohne Anmeldung. Sie speichert den Eingangszeitpunkt und bietet einen Download an. Eingangsbestätigung und Nachricht an den Support werden per E-Mail zugestellt.

## 2026-12-08 - Juna - Neuer Inserat-Leitfaden und Admin-Reiter Systemprompts

Die KI-Inseratstexte folgen dem neuen Reseller-Leitfaden: Marke, Artikelart,
Farbe und belegtes Hauptmaterial stehen vorn im Titel, die Beschreibung klingt
nach echtem Verkäufer und nennt die Artikelart einmal auch für Käufer aus
England, Frankreich, Italien, Spanien und den Niederlanden. Statt 24–30 gibt es
5–10 konkrete Hashtags.

Unter Administration > Systemprompts lassen sich die Inseratregeln und die
festen Regeln der Bild-KI (Freistellen, Hintergründe, Anprobe) bearbeiten und
auf den Standard zurücksetzen. Eigene Fassungen liegen in `ai_system_prompts`
und gelten ohne Deployment. Ohne Eintrag oder bei Lesefehlern nutzt die KI den
Standard aus dem Code. Die Standardtexte der Bild-KI sind byte-gleich geblieben,
damit bereits erzeugte Bilder ihren Zwischenspeicher behalten.

## 2026-12-08 - Juna - Gespeicherte Schalkategorien beim Inserieren zuordnen

Ein Kategorieabruf mit demselben Cloud-Konto reproduzierte den Abbruch ohne
Entwurfsdaten. Im echten Verkaufsformular fehlt „Damen > Accessoires“ für Schals.
Vinted bietet dort „Modeaccessoires > Tücher & Schals“ an und fragt die Zielgruppe
separat ab. Im öffentlichen Katalog und im gespeicherten Entwurf existiert die
bisherige Damen-Kategorie 89 weiterhin.

Der Worker bevorzugt den im Entwurf gespeicherten Pfad, solange das
Verkaufsformular ihn anbietet. Ist er entfallen, prüft der Worker beim
Veröffentlichen die gemeinsame Schalkategorie 5555 im geöffneten Formular und
übernimmt die Zielgruppe aus dem bisherigen Pfad. Widersprüchliche Angaben oder
eine abweichende Anbieterkennung führen zum Abbruch vor dem Upload. Der
gespeicherte Entwurf und seine Originalfotos werden dabei nicht verändert.

## 2026-12-08 - Juna - Vinted-Abbruch bei der Kategorieprüfung untersucht

Produktionsdaten und Workerprotokoll belegen einen Abbruch um 22:24 Uhr MEZ
bei der Prüfung von „Damen > Accessoires > Tücher & Schals“ im Vinted-Formular.
Das Zielkonto war verbunden und ungesperrt. Auf demselben Konto war am Vortag
ein Inserat mit derselben Kategorie erfolgreich. Der gespeicherte Kategoriepfad
ist vollständig. Der Worker erfasste nur `provider_unavailable` und `category`.
Der konkrete Auslöser innerhalb der Kategorieprüfung bleibt offen.

Der Entwurf ist erhalten. Der Auftrag erreichte weder Fotoupload noch
Veröffentlichung. Die Diagnose las ausschließlich vorhandene Daten und
Protokolle. Es gab keinen erneuten Inseratsversuch und keine Codeänderung.

## 2026-12-08 - Juna - Violettes KI-Band im Vinted-Inserat-Editor

Die Buttons „Inserat mit KI optimieren“ und „KI-Verbrauch“ liegen auf einem
leisen violetten Band mit Ringen, Punktraster und Funkeln nach Art der
Tarifköpfe. Die Karte „KI-Bild erstellen & bearbeiten“ bekommt denselben
Effekt als Verlauf nach rechts und einen violetten Rand. Ohne Bewegungswunsch
bleibt das Funkeln still. Dafür gibt es die Rollen `ai-feature` im
gemeinsamen Button und in der Karte sowie `--fb-ai-*`-Farben im Theme. Die
halbtransparenten KI-Buttons sind gleich hoch, „KI-Verbrauch“ zeigt eine Anzeige
mit Zeiger.
Die Buttons klebten am Inserats-Check, weil die KI-Komponente als Inline-Element
den Kartenabstand der Seitenleiste ignorierte; sie rendert jetzt als Block.

## 2026-12-08 - Juna - Gezielte Hintergrundserie im Vinted-Fotostudio

Unter „Fotos auswählen“ lassen sich einzelne Artikelfotos über die Fotoleiste
für einen KI-Hintergrund markieren. Die Credit-Anzeige zählt sofort die noch zu
bearbeitenden Fotos. Vorschau und Reihenfolge verwenden weiterhin dieselben
Fotos. Die Serie verarbeitet und speichert nur die markierten Artikelfotos.

## 2026-12-08 - Juna - Beta-Checkout für alle aktiven Beta-Konten

Der kontoweite Stripe-Checkout braucht eine aktive Beta-Lizenz und die gemeinsame Stripe-Konfiguration. Die individuelle Verkaufsliste und die zusätzliche Mindestrestlaufzeit entfallen. Abgelaufene Beta-Zugänge bleiben gesperrt.

## 2026-12-08 - Juna - Proxy-IPs beim Einrichten eines Cloud-Kontos buchen

Der Abo-Kauf gibt Plätze und KI-Credits auch bei leerem IP-Bestand frei. Erst eine konkrete Vinted-Cloud-Einrichtung nutzt eine freie IP oder fordert eine einzelne Nachbestellung an. Der Worker prüft das kontoweite Limit des Käufers unmittelbar vor der Bestellung. Bei zehn Vinted-Verbindungen bleibt der bestehende Datenbankfehler für weitere Einrichtungen erhalten. Die Datenbanktests begleiten drei Einrichtungen über zwei Arbeitsbereiche und prüfen die Grenze je Arbeitsbereich.

## 2026-12-08 - Juna - Vorschau und Werkzeuge im Vinted-Fotostudio

Die Vorschau behält ihren Kopf mit Fotozählung, Original, Vorschau und
Vergleich. Auf breiten Bildschirmen liegt die scrollbare Fotoleiste links
daneben und die Werkzeugkarte mit drei Tabs rechts. Auf schmalen Bildschirmen
läuft die Fotoleiste horizontal. Ziehen am Foto und Tastaturkürzel sortieren
die Bilder direkt.

Der Bereich KI-Hintergrund zeigt den Umfang in einer zusammenhängenden Auswahl
mit zwei Segmenten. Die aktive Auswahl ist durch eine eigene Fläche erkennbar.
Neben dem Hintergrundstil ist ein dazu passendes Muster wählbar. Stil, Muster
und Zusatzbeschreibung gehen gemeinsam an die KI. Die automatische Erkennung
und die Bildkontrolle bleiben auf dieser Seite. Die manuelle Pinselbearbeitung
entfällt. Vorschauen einer Hintergrundserie lassen sich über die Fotoleiste
prüfen. Der Schutz von KI-Tragebildern bei Serien bleibt erhalten.

Tragebild steht vor Optik & Zuschnitt. Das Glätten eines vorhandenen Untergrunds
liegt als aufklappbare Funktion unter Optik & Zuschnitt. Die lokale Vorschau
wendet die Optik-Regler mit derselben Bildverarbeitung wie das Inserat an.

Stil, Muster und Beschreibung lassen sich direkt im Fotostudio als benannte
Hintergrundvorlage im Arbeitsbereich speichern. Die Auswahl einer Vorlage füllt
die drei Felder. Bildauswahl und Hintergrundgenerierung bleiben eigene Aktionen.

Die Aktionen zur Hintergrunderstellung und Übernahme teilen sich die Kartenbreite.
Die Vorschau der Credit-Kosten zählt die noch ausstehenden Artikelfotos und
berücksichtigt beim Serienlauf wiederverwendete Titelbilder.

## 2026-12-08 - Juna - Ruhige Sidebar und einheitlicher Preis für Cloud-Konten

Seitennavigation und Hover verwenden neutrale Grautöne in Hell und Dunkel. „Tarife entdecken“ bleibt auf der Tarifseite in Flipbase-Gelb sichtbar. Die Glanzpartikel im Link und in den Tarifköpfen lassen sich gemeinsam pausieren.

Der Beta-Tarif kostet bei neuen Buchungen je Cloud-Konto 9,99 Euro im Monat. Stripe rechnet die gewählte Menge mit dem vorhandenen Monatspreis ab. Rechnungen bereits abgeschlossener Abos mit dem bisherigen Zusatzpreis werden weiterhin erkannt.

## 2026-12-08 - Juna - Apple-Vorgaben für Navigationszustände

Die Apple-Hinweise zu [Fokus und Auswahl](https://developer.apple.com/design/human-interface-guidelines/focus-and-selection/), [Seitenleisten](https://developer.apple.com/design/human-interface-guidelines/sidebars) und [Dunkelmodus](https://developer.apple.com/design/human-interface-guidelines/dark-mode) wurden mit dem Flipbase-Webvertrag abgeglichen. Ruhiges Grau verwendet für Hover und die aktive Seite unterschiedlich starke neutrale Flächen. Gelb bleibt für hervorgehobene Aktionen vorgesehen.

## 2026-12-08 - Juna - Varianten für die Navigation

Drei klickbare Menüausschnitte zeigen eine dezente graue Fläche, eine schmale gelbe Markierung oder einen neutralen Punkt zur Kennzeichnung der aktiven Seite. Die Icons behalten in allen Varianten ihre neutrale Farbe. Die Vorschau zeigt die Zustände für Hover und Auswahl in Hell und Dunkel.

## 2026-12-08 - Juna - Vorschau für aktive Navigation und Tarifpartikel

Der klickbare Entwurf zeigt aktive Menüpunkte auf grauer Fläche mit einem Icon in Flipbase-Gelb. Der aktive Tariflink bleibt gelb. Die Partikel im Tariflink und in den Tarifköpfen sind sichtbarer. Die Buchungsvorschau rechnet je Zusatzkonto mit 9,99 Euro im Monat. Der Entwurf liegt bei den Vorschauen dieses Chats.

## 2026-12-08 - Juna - Tarifnavigation und KI-Verbrauch im Profil

„Tarife entdecken“ steht in Flipbase-Gelb direkt unter „Ideen“. Die Tarifseite verwendet in allen Layoutmodi die Standardbreite. Das Profilmenü zeigt den KI-Verbrauch und das Gesamtkontingent des Kontos. Nur die Verbrauchszahl wechselt ab 50 Prozent zu Gelb und ab 90 Prozent zu Rot. Bei Plattform-Admins steht der laufende Monatsverbrauch neben einem Unendlichzeichen.

## 2026-12-08 - Juna - Originaltreue und Artikelhinweise für Vinted-KI

Der Prompt für Tragebilder mit und ohne Vorlage gibt den Originalfarben, der
tatsächlichen Stoffstruktur, unregelmäßigen Kanten und vorhandenen
Gebrauchsspuren Vorrang. Styling und Beleuchtung richten sich nach dem Artikel.
Der bereits verwendete Upload des Originalfotos bleibt die Bildquelle.

„Inserat mit KI optimieren“ öffnet zuerst ein optionales Hinweisfeld. Erst die
Aktion im Dialog startet die Anfrage. Hinweise wie Etikettgröße, Flecken und
Beschädigungen fließen als Artikeldaten in den Vorschlag ein. Die Vorschau
erlaubt weiterhin, die vorgeschlagenen Felder einzeln zu übernehmen. Das
Hinweisfeld ist sechs Zeilen hoch. Optimieren und Übernehmen stehen unten
rechts, das Schließen-X bleibt rechts oben.

KI-Tragebilder mit erhaltener Herkunft im Dateinamen bleiben beim Erstellen
einer Hintergrundserie und beim gemeinsamen Beruhigen des Untergrunds außen vor.
Die Mediathek vergibt diesen Dateinamen anhand ihrer gespeicherten Bildquelle.
Das freigegebene Fotostudio zeigt Hintergrundbearbeitung, Zuschnitt und
Tragebildvorschau auf derselben Seite. Die Fotoleiste am unteren Rand sortiert
per Ziehen mit Maus oder Touch sowie über die Tastatur. Das erste Foto ist das
Titelbild. Die Auswahl und die gespeicherten Anpassungen bleiben beim Sortieren
am jeweiligen Foto.

## 2026-12-08 - Juna - Kontoweiten Beta-Tarif buchen

Die Tarifauswahl übergibt Grundpreis und zusätzliche Plätze an Stripe. Eine bezahlte Monatsrechnung schaltet das gemeinsame Platzkontingent und 100 KI-Credits frei. Bestehende Pilotverträge behalten ihre Zuordnung. Datenbank- und Zahlungsfälle prüfen Reservierung, Belegung über mehrere Arbeitsbereiche, Monatswechsel und wiederholte Zahlungsbestätigungen.

Für die Veröffentlichung enthält der Docker-Kontext die neue Abofunktion. Der Browsertest für Beta-Konten prüft die direkte Vinted-Kontowahl und den Rückweg zur Plattformauswahl.

## 2026-12-08 - Juna - Tarifauswahl in Flipbase

Die Tarifseite übernimmt den freigegebenen Vergleich mit vier Tarifen, Funktionsdetails und einer Buchungsübersicht für zusätzliche Vinted-Cloud-Konten. Unter Abonnement bleiben bestehende Cloud-Pilotverträge verwaltbar. Für den bestehenden Pilot zugelassene Tester erreichen ihr Angebot weiterhin über Abonnement. Der neue kontoweite Tarif wartet auf die zugehörige Zahlungs- und Leistungsfreischaltung. Browserfälle prüfen die Tarifauswahl bei 320, 390, 1024, 1280 und 1440 Pixeln, Preisänderungen, Funktionsdetails, Hell- und Dunkelansicht sowie den getrennten Pilotablauf.

## 2026-12-08 - Juna - Marktplatzübersicht mit Raster- und Listenansicht

Die Marktplatzseite verwendet die freigegebene Listenaufteilung und drei umschaltbare Plattformen entsprechend der Sichtbarkeit im Arbeitsbereich. Konten, Filter, Seitennavigation und Auswahl bleiben beim Wechsel zwischen Liste und Galerie erhalten. Gesperrte Vinted-Konten sind als Quelle sichtbar und als Ziel bei der Erstellung ausgeschlossen. Die Übersicht übernimmt Vinted-Artikeldetails aus der gespeicherten Lesekopie und ergänzt optionale eBay-Statistiken für die aktuelle Seite. Kontoinformationen werden getrennt von Artikeldaten übergeben.

Auf Nutzerwunsch sitzen die beiden Ansichtssymbole wie im Vinted-Kleiderschrank direkt bei den Inseraten. Der Wechsel erhält Plattform und Kontoauswahl. Der globale Header ist im Entwurf ausgespart.

Die Listenansicht nutzt die Breite für beschriftete Spalten. Je nach Marktplatz stehen dort Marke und Zustand, Einstelldatum oder Angebotsart und Stückzahl, Kennzahlen sowie Preis und Aktion. Auf schmalen Bildschirmen verteilen sich die Werte unter dem Artikeltitel.

Der Papierflieger „Auch woanders anbieten“ öffnet den Entwurf für ein anderes Konto oder einen anderen Marktplatz. Liste und Raster zeigen im Vinted-Beispiel unter anderem Marke, Zustand, Aufrufe und Favoriten. Bei eBay ergänzen Angebotsart, Menge, Beobachter und Aufrufe über 30 Tage die Grunddaten. Grundlage sind die bestehenden Fachansichten. Welche weiteren Angaben Kleinanzeigen liefert, bleibt zur Prüfung vorgemerkt.

Die [klickbaren Mockups](design/marketplace-overview/README.md) zeigen Kontenliste und Inseratgalerie mit Tabs für Vinted, eBay und Kleinanzeigen. Ein Schuhinserat veranschaulicht den Transfer mit Originalbildern, Beschreibung, Kategorie, Preisart und Zielkonto. Gesperrte Beispielkonten bleiben als Quelle sichtbar. Beide Zielauswahlen blenden sie aus. Store-Veröffentlichung der Erweiterung und Prüfung des echten Inserierens sind als offene Aufgaben festgehalten.

## 2026-12-08 - Juna - Entwurf für die Vinted-Kontoübersicht mit Bewertungen

Der klickbare Entwurf bündelt Übersicht und Bewertungen unter einem gemeinsamen Profilkopf. Guthaben, ausstehender Betrag, Bewertung und Verbindung nutzen die volle Breite. Profilbild und Profilbeschreibung sind im Beispiel bearbeitbar. Der bestehende Cloud-Editor unterstützt den Bildwechsel, wenn Vinted den Upload freigibt. Der Entwurf verwendet fiktive Kontodaten und Beispielbilder.

Im Browser bei 320, 390 und 1280 Pixeln geprüft, darunter Hell- und Dunkelansicht, Tabwechsel per Tastatur, Bewertungsfilter und die Bildauswahl mit Vorschau, Abbrechen und lokalem Speichern. Die automatisierten Barrierefreiheitsprüfungen für Übersicht, Bewertungen und Editor meldeten keine Verstöße. Mockup und Ansichten wurden im Chat bereitgestellt.

**Umsetzung.** Kontoübersicht und Bewertungen teilen sich den Profilkopf und die direkte Profilbearbeitung. Die Kontodaten und die Bedienelemente für Kontowechsel, Aktualisierung und Einstellungen bleiben in beiden Bereichen erreichbar. Vorhandene Bewertungslinks öffnen den passenden Verlauf. Das Kamerasymbol führt zum Bildupload für bearbeitbare Cloud-Konten. Die Beträge verwenden die gespeicherten Geldbeutelstände. „Neues Inserat“ übergibt das ausgewählte Konto an den Inserateditor.

22 Browserfälle mit Testkonten bestanden. Übersicht, Bewertungen und Editor wurden bei 320, 390 und 1440 Pixeln im Hell- und Dunkelmodus mit axe geprüft. Der Profiltest prüft außerdem die Touchflächen, den Bildwechsel mit Vorschau und den Speichervorgang mit simulierter Vinted-Bestätigung.

**Mobile Überarbeitung.** Der Profileditor zeigt Beschreibung, Sprache und Standort untereinander. Die Stadtsuche übernimmt nur ausgewählte Vinted-Treffer. „Ändern“ öffnet Vinteds eigenen Namensdialog in der verbundenen Cloud-Sitzung. Der Dienst gleicht vorher die Vinted-Konto-ID ab. Beim Zurückkehren bleiben die übrigen Formulareingaben erhalten. Die gemeinsamen Standardbuttons und Auswahlknöpfe bekommen auf Touchgeräten eine kompaktere sichtbare Fläche. Die Größen für Handy und Tablet sind mit Apple, Android und WCAG im Maßvertrag dokumentiert.

57 Browserfälle mit Testkonten bestanden. Der Profileditor wurde bei 320, 390, 834 und 1440 Pixeln in Hell und Dunkel mit axe geprüft. Handy und Tablet decken die Eingabe im simulierten Vinted-Dialog, beide Schließwege, den aktualisierten Namen und den erhaltenen Profilentwurf ab. Der Worker-Browsertest prüft außerdem, dass ein abweichendes Vinted-Konto den Namensdialog nicht öffnen kann. Im Einkauf deckt die Browserprüfung den sichtbaren Radius von sechs Pixeln und die transparente Touchfläche für Verkäuferfilter und Hauptaktion ab. Auf der Kontoübersicht öffnet sich die feste Statusanzeige auch für den Fortschritt und die Bestätigung eines lokalen Abrufs.

## 2026-12-08 - Juna - Kontokarten auf schmalen Handys entzerren

Bei sehr schmalen Karten verteilen sich die vier Kennzahlen auf zwei Zeilen. Der Verbindungsstatus bleibt rechts, und die Anzahl der Bewertungen steht platzsparend in Klammern. Die Tests prüfen die Anordnung bei 320, 390, 834 und 1440 Pixeln.

## 2026-12-08 - Juna - Kompakte Übersicht aller Vinted-Konten

Die freigegebene Übersicht zeigt links Profil und Bewertung, rechts Verbindungsart und Status. Gesperrte Konten bleiben an ihrem Platz, zeigen vorhandene Werte und werden durch Schloss und roten Statustext gekennzeichnet. Die Karten öffnen flächig die Einzelübersicht. Zurück im Browser stellt die Gesamtübersicht wieder her. Beschreibungen und die bisherige Auszahlungsmöglichkeit sind über die Einzelübersicht erreichbar. Die gemeinsame Bewertungsansicht bleibt als Tab verfügbar.

## 2026-12-08 - Juna - Mockup für die Übersicht aller Vinted-Konten

Der klickbare Entwurf überträgt den Aufbau des einzelnen Profils auf die Ansicht „Alle Konten“. Im Kartenkopf stehen Profil und Bewertung links und der Verbindungsstatus rechts. Inserate, Verkäufe und Geldbeutelbeträge verteilen sich über die Kartenbreite. Die Beschreibung steht in der Detailübersicht. Ein Klick auf die Karte wechselt in die Übersicht des ausgewählten Kontos. Bewertungen bleiben als Tab erreichbar.

Der eigenständige Entwurf verwendet Beispieldaten. Getestet wurden Kartenklick, Touch, Tastatur, Rücknavigation und axe bei 320, 390, 834 und 1440 Pixeln in Hell und Dunkel. Im Beispiel bleibt ein bei Vinted gesperrtes Konto sichtbar und zur Detailübersicht anklickbar. Rechts kennzeichnen Schloss und roter Text die Sperre. Die gespeicherten Kennzahlen bleiben sichtbar. Die Darstellung der Sperre und die Detailnavigation wurden bei denselben vier Breiten in Hell und Dunkel geprüft.

## 2026-12-08 - Juna - Profilbeschreibung im Kontokopf und schneller Profileditor

Die Beschreibung steht im Profilkopf neben dem Namen und auf kleinen Geräten darunter. Der breitere Editor zeigt die gespeicherte Beschreibung sofort. Der Cloud-Abgleich übernimmt die bearbeitbaren Einstellungen. Ältere Profilstände werden beim ersten Öffnen ergänzt. Die Stadtsuche schließt auch bei Klicks auf freie Dialogflächen. Der Cloud-Dienst öffnet den Vinted-Namensdialog unter dem laufenden Auftrag, bevor er den Browser an den Benutzer übergibt. Teilabrufe erhalten die gespeicherten Einstellungen unter derselben Konto-ID.

Die Browserprüfung mit Testkonten deckt vier Breiten von 320 bis 1440 Pixeln, beide Farbschemata, das Öffnen ohne Vinted-Anfrage und das Schließen der Stadtsuche ab. Ein zusätzlicher Browserfall bestätigt bei verzögertem Erstabruf, dass der Entwurf erhalten bleibt, der zweite Aufruf die gespeicherten Werte nutzt und sich lange Beschreibungen im Kopf ausklappen lassen. Die Namensänderung wurde mit simuliertem Anbieter geprüft.

## 2026-12-07 - Juna - Vinted-Kontenliste nach dem freigegebenen Entwurf

Der Bildentwurf zeigt vier gleich hohe Kontozeilen mit Verbindungsart, Status und letztem Abruf. Bei gesperrten Cloud-Konten bleibt der Hinweis auf die weiterlaufende IP in einer zweiten Statuszeile sichtbar. Eine kompakte Synchronisationsaktion und das Kontomenü sitzen am rechten Rand. Oberhalb der Liste sind freie Kontoplätze und freie Cloud-Plätze getrennt ausgewiesen. Namen, Status und Cloud-Kapazität sind Beispieldaten. Der Entwurf wurde mit der bestehenden Kontenansicht, dem Limit von zehn Konten und der Gestaltungsrichtlinie abgeglichen und als Bild im Chat bereitgestellt.

**Umsetzung.** Die Kontenübersicht übernimmt den Entwurf mit reservierter Statuszeile, direkt erreichbarem Kostenhinweis, Synchronisieren als Symbol und Kontoeinstellungen hinter den drei Punkten. Der Arbeitsbereich kann freie und belegte Cloud-Plätze über eine lesende Datenbankfunktion abfragen. Die Zahl berücksichtigt verwendbare deutsche IPs, laufende Reservierungen, Arbeitsplatzgrenze und bezahlten Einzelplatz. Ein Abruffehler wird als unbekannte Belegung angezeigt. Die bestehenden Konto-, Anmelde-, Reparatur- und Sortierabläufe bleiben erreichbar.

Auf dem Handy sitzen Name und Benutzername neben dem Avatar mit Verbindungszeichen. Status, letzter Abruf und der aufrufbare IP-Kostenhinweis teilen sich eine zweite Zeile. Die Kopfaktionen stehen nebeneinander, die Platzanzeige bleibt zweispaltig. Vier gleich hohe Beispielkonten wurden bei 320, 390 und 1440 Pixeln im Browser geprüft, auf dem Handy einschließlich mindestens 44 Pixel großer Sync-Fläche. Die beiden betroffenen Angular-Komponenten bestanden 84 Tests, die Datenbankprüfungen für Cloud-Einrichtung und Abo 97.

## 2026-12-07 - Juna - „Neu einstellen“ in der vollen Inseratmaske, gesperrte Konten ausblendbar

„Relisten“ und „Als Vorlage verwenden“ taten fast dasselbe, aber Relisten öffnete eine Kurzmaske mit festen „Übernommenen Artikeldetails“. Im Kleiderschrank gibt es jetzt nur noch „Neu einstellen“. Es öffnet immer die volle Maske wie beim Erstellen, vorausgefüllt aus der gespeicherten Lesekopie. Zielkonto und alle Angaben sind änderbar. Im selben, verbundenen Konto ist „Bisheriges Inserat löschen“ vorausgewählt, dazu eine Wartezeit nach dem Löschen. Dann entsteht ein Relist-Entwurf, und der bestehende Auftrag löscht das alte Inserat und stellt neu ein. Ohne Haken oder in einem anderen Konto entsteht ein unabhängiger Entwurf. „Planung bearbeiten“ bleibt in der Kurzmaske. Abwägung: Beim Veröffentlichen wird Vinted nicht mehr erneut gelesen; die Pflichtfeldprüfung der Maske deckt fehlende Angaben ab.

In „Alle Konten“ sind Inserate gesperrter Konten zunächst ausgeblendet. Der Knopf „Gesperrte Konten einblenden/ausblenden“ erscheint nur, wenn ein Konto gesperrt ist. Ein direkt gewähltes gesperrtes Konto zeigt seine Inserate weiter. Wird ein Inserat eines gesperrten Kontos in einem anderen Konto neu eingestellt, wird es als neu eingestellt markiert (`marketplace_reposted_account_entries`) und ausgeblendet. Gelöscht wird nichts. Nach einer Entsperrung synchronisiert der Abgleich das Konto wieder.

Geprüft: pgTAP `marketplace-vinted-combined-lists.test.sql` 25/25 auf einer eigenen lokalen Datenbank mit allen Migrationen, Angular-Tests für Editor, Kleiderschrank und Listenversion 160/160. Diese Browsertests liefen lokal gegen den bestehenden Stack:

- Beschreibungscache;
- Preisdialog 390 hell;
- Relist-Editor in vier Varianten;
- KI-Hintergrund;
- KI-Textvorschlag;
- Relist-Auftrag.

Den eBay-Testanbieter ersetzte dabei ein Platzhalter. Eine Sichtprüfung der neuen Maske erfolgte bei 1440 px dunkel und 390 px hell. Ein echter Vinted-Lauf steht aus.

## 2026-12-07 - Juna - Vinted-Veröffentlichung: verdeckendes Pop-up neuer Konten schließen

Das erste Inserat des heute angelegten Vinted-Kontos (Auftrag 105) scheiterte nach 28 s mit `provider_unavailable` in der Stufe `brand_open_covered`: Direkt nach der Kategoriewahl fing ein anderes Element den Klick auf die Markenauswahl ab. Der Worker verwarf dabei, welches Element das war. Gemeldet ist, dass Vinted neuen Konten nach der Registrierung ein Werbe-Pop-up („Behalte 100 % deiner Einnahmen …“) zeigt, das im Cloud-Browser niemand wegklickt. Belegt ist das Pop-up als Ursache nicht.

Fängt beim Öffnen eines Auswahlfelds etwas den Klick ab, schließt der Worker jetzt einen sichtbaren Vinted-Dialog außerhalb der Maske über Escape oder dessen eigenen Schließen-Knopf, nie über eine Aktion im Dialog, und öffnet das Feld einmal erneut. Ohne Schließen-Knopf bleibt es beim festen Fehler. Zusätzlich protokolliert `vinted_listing_choice_covered` Tag, Rolle, Test-ID und CSS-Klassen des verdeckenden Elements, ohne Seitentext.

Geprüft: `test/browser/vinted-listing-choices.browser.test.ts` 30/30 (neu: Werbedialog wird geschlossen, Dialog ohne Schließen-Knopf bleibt Fehler, Beschreibung ohne Seitentext). Ein echter Lauf gegen das neue Konto steht nach dem Deployment aus.

## 2026-12-07 - Juna - „Entwurf verwerfen“ statt „Entwurf verlassen“, Weiterbearbeiten als Hauptaktion

Beim Zurückgehen aus dem Vinted-Inserat hieß die Rückfrage „Entwurf verlassen?“, obwohl die Eingaben dabei verworfen werden. Außerdem war die gelbe Hauptaktion rechts das Verwerfen und bekam damit die Aufmerksamkeit; „Weiter bearbeiten“ stand grau links und hatte nur zufällig den Fokus.

Vinted- und eBay-Erstellen fragen jetzt „Entwurf verwerfen?“ mit der Schaltfläche „Entwurf verwerfen“. Alle Rückfragen mit „Weiter bearbeiten“ (Inseratseditoren, Übertragung, Einkauf, Feed-Editor, Seitenwechsel-Wächter, Stammdaten) zeigen das Verwerfen links und „Weiter bearbeiten“ rechts als gelbe, fokussierte Hauptaktion. Der gemeinsame Dialog erhält dafür `keepEditingPrimary`; die Dialogdirektive fokussiert ein mit `data-initial-focus` markiertes Element zuerst. Andere Rückfragen bleiben unverändert.

Geprüft: neuer Komponententest des Bestätigungsdialogs (Reihenfolge, Fokus, Antwort), `npm run preflight` mit Exitcode 0 (u. a. Angular 1719/1719), Feed-Browsertest bei 390 und 1440 px hell/dunkel mit Fokusprüfung auf „Weiter bearbeiten“ und Sichtprüfung der Screenshots.

## 2026-12-07 - Juna - Cloud-Beta über Stripe im Arbeitsplatz buchen

Das optionale Abo für 9,99 Euro pro Monat verbindet eine deutsche IP mit einem Vinted-Konto. Die Startseite und die bestehende Anwendung führen zur Abo-Verwaltung. Stripe-Zahlungsbestätigung, Arbeitsplatzrechte und die tatsächliche bezahlte Laufzeit steuern die Freischaltung und die IP-Verlängerung. Der Pilot wird über freigegebene Arbeitsplätze und getrennte Stripe-Testdaten konfiguriert. Eine mit der Stripe-Testkarte gezahlte Monatsrechnung schaltete in der isolierten Flipbase-Instanz genau einen Platz frei. Die wiederholte Zustellung und ein zweiter Arbeitsplatz desselben Inhabers wurden geprüft. Der Produktionsbau des Marketplace-Workers und 53 HTTP-Tests bestätigen die Korrektur der Routenprüfung. Beide Registrierungsrouten erfordern auch bei einer eigenen Sitzung Operatorrechte. Das Releasepaket enthält die drei benötigten Quelldateien für die Abrechnung. Die Prüfung des Docker-Kontexts wurde mit dem erzeugten Paket wiederholt.

## 2026-12-07 - Juna - Stripe-Umsetzung für die Cloud-Beta geplant

Der [Umsetzungsplan](implementation/cloud-beta-subscription.md) beschreibt ein Cloud-Abo für 9,99 Euro pro Monat mit einem Vinted-Konto und einer deutschen IP. Öffentliche Startseite, Übersicht, Vinted-Konten und Einstellungen führen zur selben Buchung. Stripe Checkout, Freischaltung pro Arbeitsplatz, Kündigung sowie die unterschiedlichen Laufzeiten von Beta, Abo und IP sind anhand des Hauptzweigs und der Stripe-Dokumentation abgeglichen.

## 2026-12-07 - Juna - Cloud-Abo für einen Betatester kalkuliert

Für den ersten Tester wurde ein optionaler Zugang für 9,99 Euro je 30 Tage mit einer deutschen IP für ein Vinted-Konto betrachtet. Der dokumentierte IPRoyal-Kauf kostete 4 USD. Die IP-Grenze je Arbeitsplatz ist vorhanden, die Cloud-Einrichtung setzt im Hauptzweig jedoch die Plattformbetreiberrolle voraus. Ein befristetes Cloud-Recht für den Arbeitsplatz wäre der erste Umsetzungsschritt. Vor einem Verkauf sind die Kostenlos-Aussage der Betaseite und die Einordnung der Kontosynchronisierung durch Whop zu klären. Grundlage waren der SQL-Zugriffsschutz, die Kaufdokumentation, die Betaseite und die aktuellen Whop-Bedingungen.

## 2026-12-07 - Juna - Vinted-Mediathek (500 MB, WebP) und sofortige KI-Bildvorschau in der Galerie

Um bereits erzeugte KI-Bilder (Hintergründe und Tragebilder) auch bei Abbrüchen oder für spätere Inserate zuverlässig zu bewahren und hochgeladene Artikelfotos vorab sammeln zu können, erhält der Vinted-Bereich eine eigene Mediathek sowie eine direkte Vorschau aktiver KI-Bilder in der Inseratsgalerie.

- **Datenbank, Storage & 500-MiB-Kontingent (`611_vinted_media_library.sql`, Migration `20261207182000_vinted_media_library.sql`, `vinted_media_library.test.sql`):** Neue mandantengetrennte Tabelle `public.vinted_media_library` (`upload`, `ai_background`, `ai_tryon`), privater Bucket `vinted-media-library` (RLS über `marketplace_can_manage`), Trigger-Kontingentprüfung `enforce_vinted_media_library_quota()` mit hartem 500-MiB-Limit pro Arbeitsbereich und Verbrauchs-RPC `vinted_media_library_usage`.
- **Mediathek-Service mit WebP-Optimierung (`vinted-media-library.ts`, `vinted-media-library.service.ts`):** Automatische speicherschonende Komprimierung beim Speichern (WebP, Qualität 88 %, max. 1600 px, JPEG-Fallback), automatisches Best-Effort-Sichern neuer KI-Hintergründe und KI-Tragebilder sowie sauberes Aufräumen bei Kontingentfehlern oder Löschung.
- **Vinted-Hauptmenü & Mediathek-Ansicht (`vinted-workspace-navigation.ts`, `vinted-media-library`):** Neuer Menüpunkt **Mediathek** (`/marketplaces/vinted/media`) direkt links in der Vinted-Hauptmenüleiste mit Speicherbalken, Filter-Tabs (_Alle_, _KI-Bilder_, _Hochgeladen_), Drag-&-Drop-Upload, Mehrfach-Löschen und _„Inserat erstellen“_ aus der Auswahl.
- **Inserats-Editor (`vinted-listing-editor`, `vinted-listing-media`, `vinted-media-picker-modal`, `vinted-photo-studio-tryon`):** Neuer Button **„Aus Mediathek wählen“** direkt im Foto-Bereich, automatisches Sichern erzeugter KI-Bilder in der Mediathek sowie **sofortige Anzeige übernommener KI-Hintergründe in der Foto-Galerie** über `previewOverrides` (Originale bleiben im Hintergrund erhalten).
- **Prüfungen:** Neue Unit- und Angular-Tests (`vinted-media-library.service.angular.spec.ts`, `vinted-media-library.component.angular.spec.ts`, `vinted-listing-editor.component.angular.spec.ts`), neuer pgTAP-Test `supabase/tests/vinted_media_library.test.sql`, Prettier-Formatierung und lokaler `npm run preflight`.

## 2026-12-07 - Juna - Vinted-Kategoriewechsel: Farben/Materialien erhalten und Auswahlfelder stabil halten

Beim Wechsel einer Vinted-Kategorie (z. B. von Fleecejacken auf Hoodies & Sweater) wurden mehrere Farben/Materialien geleert; wählte man anschließend eine Farbe neu aus, verschwanden alle Auswahlfelder unterhalb von Marke und beim Veröffentlichen erschien „Die Vinted-Auswahl passt nicht mehr zu diesem Entwurf. Lade die Angaben erneut.“.

- **Trennzeichen in `syncCategoryControls` (`vinted-listing-editor.component.ts`):** `colors` und `materials` werden nach einem Kategoriewechsel nun konsistent mit `, ` statt `·` in die Formularfelder geschrieben, und `labels()` trennt defensiv an Komma und Mittelpunkt, sodass Mehrfachwerte nicht mehr zu einem ungültigen Einzellabel verschmelzen.
- **Teilauswahl in `selectFields` (`vinted-listing-editor.component.ts`):** `selectedFields.values` speichert nun ausschließlich Werte der tatsächlich ausgewählten Felder (`mergedFields`), statt unberührte oder noch unaufgelöste Alt-Labels (mit leeren IDs) mitzuführen. Dadurch wirft `applyVintedListingFieldSelection` keinen falschen Auswahlfehler mehr, `content()` fällt nicht auf die alte Kategorie zurück und `categorySchema()` bleibt stabil auf der gewählten Zielkategorie.
- **Prüfungen:** Neuer Regressionstest in `vinted-listing-editor.component.angular.spec.ts` sowie lokaler `npm run preflight`.

## 2026-12-07 - Juna - Sidebar-Layout im Vinted-Editor, zentriertes Foto-Ladeoverlay und verifizierter Hintergrund-Fallback

Beim Live-Test im Vinted-Editor fielen drei Punkte auf: Die beiden KI-Buttons oben rechts sollten als gleichwertige volle Breite über dem Inserats-Check stehen, „KI-Bild erstellen & bearbeiten“ als eigene klickbare Card darunter, und der automatische KI-Hintergrundtausch brach bei gemusterten Hintergründen (z. B. geblümter Bettwäsche) oder glatten Artikeln im OpenCV-Worker mit „Der Artikel konnte auf diesem Foto nicht sicher zugeordnet werden.“ ab.

- **Sidebar-Struktur (`vinted-listing-ai`, `vinted-listing-editor`, `vinted-listing-health-card`):** Die beiden Aktionen „Inserat mit KI optimieren/vervollständigen“ und „KI-Verbrauch“ sitzen nun als zwei gleich breite Buttons oberhalb des Inserats-Checks. Darunter folgt die eigenständige Inserats-Check-Card und darunter „KI-Bild erstellen & bearbeiten“ als eigene klickbare Card im gleichen Stil wie der Inserats-Check.
- **Zentriertes Lade- & Fehler-Overlay (`relist-photo-background-editor`):** Während „Artikel wird erkannt …“ und „Hintergrund wird erstellt …“ wird das Bild leicht ausgegraut (`grayscale`) und der Status zentriert mit `LoadingIndicatorComponent` in der Mitte des Bildbereichs eingeblendet (analog zu den Kleinanzeigen-Aktionen).
- **Verifizierter Fallback bei der automatischen Hintergrund-Zuordnung (`automatic-relist-photo-fallback.ts`, `automatic-relist-photo-composite.worker.ts`):** Scheitert der strenge GrabCut-/ORB-Primärpfad an stark gemusterten Hintergründen, glatten Stoffen ohne genügend ORB-Keypoints oder Randkontakt, greift ein geprüfter Ausweichpfad mit texturunabhängiger Translationsschätzung, Vordergrund-Farb-/Quadranten-/Block-Konsistenzprüfung und Masken-Überdeckung auf Basis der registrierten OpenAI-Freistellung. Übermalte oder stark verschobene Artikelteile werden weiterhin sicher abgewiesen.
- **Prüfungen:** Neue OpenCV-Tests (`automatic-relist-photo-fallback.spec.ts`), aktualisierte Angular-Tests (`vinted-listing-editor`, `relist-photo-background-editor`, `vinted-listing-ai`, `vinted-listing-health-card`), Prettier-Formatierung und lokaler `npm run preflight`.

## 2026-12-07 - Juna - Vinted Feed: höchstens drei Feeds nebeneinander, Handyansicht entschlackt

Alle Feeds lagen bisher als Kacheln im Raster und rutschten ab dem dritten untereinander. Auf dem Handy belegten Kopfzeile, eigene „Neuer Feed“-Zeile, Feed-Leiste, Feed-Kopf und die offenen Live-Filter fast den ganzen Bildschirm.

Jetzt stehen höchstens drei Feeds nebeneinander (ab 1200 px drei, ab 768 px zwei, darunter einer), jeweils über die volle Höhe. Welche Feeds sichtbar sind, merkt sich der Browser je Arbeitsbereich. Ein Klick auf einen ausgeblendeten Feed in der Leiste füllt eine freie Spalte; sind alle belegt, erscheint „X anzeigen statt …“ mit den sichtbaren Feeds zur Auswahl. Jede Spalte hat zusätzlich ein Tauschmenü mit „Aus Ansicht nehmen“. Die Umschaltung „Nebeneinander/Einzelansicht“ entfällt. Auf dem Handy steht immer ein Feed, die Leiste wechselt ihn, die Filter liegen hinter „Filtern“, der doppelte Feedname im Spaltenkopf ist nur noch für Screenreader da und „Neuer Feed“ sitzt neben dem Titel.

Geprüft: Angular-Tests `src/app/features/deal-monitor` (61/61, neu: Höchstzahl, Tauschen, Ausblenden, gespeicherte Ansicht, Handy-Wechsel, neuer Feed bei voller Ansicht) und `e2e/deal-monitor.spec.ts` gegen Mocks bei 390 und 1440 px, hell/dunkel inkl. axe (alle bestanden); Sichtprüfung per Screenshot mit vier Feeds.

## 2026-12-07 - Juna - Push-Abos bei Adresswechseln auf Android erneuern

Nach einer vom Anbieter abgelehnten Geräteadresse fehlte ein aktives Zustellziel. Der Service Worker meldet einen vom Browser ausgelösten Adresswechsel auch bei geschlossener App. Bei vorübergehenden Verbindungsfehlern puffert er die Erneuerung. Bereits aktivierte Geräte gleichen ihr Abo zusätzlich beim App-Start und bei der Rückkehr ab. Die Datenbank behält die gewählten Kategorien und stellt noch gültige Aufträge nach der Erneuerung wieder zu. Ein Sitzungsentzug oder bewusster Widerruf bleibt wirksam. Der Linux-Browsertest prüft eine Bestellung bei wartendem Update und eine Nachricht nach dem Versionswechsel bei geschlossenem App-Fenster, auch mit emuliertem Android.

## 2026-12-07 - Juna - KI-Tragebilder und wiederverwendbare Tragebild-Vorlagen im KI-Fotostudio

Zusätzlich zu Optik/Zuschnitt und KI-Hintergrundtausch sollen Verkäufer im KI-Fotostudio realistische Tragebilder für ihre Artikel erstellen und einmal angelegte Tragebild-Szenen (z. B. Regenmantel draußen mit austauschbarem Schal) als Vorlage für weitere Artikel wiederverwenden können.

- **Datenbank, Storage & Credits (`596_listing_ai_usage.sql`, `610_marketplace_photo_tryon_templates.sql`, Migration `20261207143000_vinted_photo_tryon_templates.sql`):** Neue mandantengetrennte Tabelle `public.marketplace_photo_tryon_templates` und privater Bucket `marketplace-listing-tryon-templates` (RLS über `marketplace_can_manage(workspace_id)`). `listing_ai_usage` erlaubt die neue Operation `generate-tryon` (25 Credits, Betreiber weiterhin ohne Monatslimit).
- **Tragebild-KI & System-Prompts (`supabase/functions/vinted-photo-background-mask/tryon-edit.ts`, `index.ts`):** Neue Aktion `generate-tryon` über OpenAI `/v1/images/edits` (`image[]`) mit zwei dedizierten Modi: **Modus A (Vorlage wiederverwenden)** behält Person, Pose, übrige Kleidung, Licht und Umgebung aus Bild 1 bei und tauscht gezielt nur den gewählten Artikeltyp gegen das echte Produkt aus Bild 2; **Modus B (Nach Optionen)** erzeugt ein neues Tragebild nach Artikeltyp, Bildausschnitt, Darstellung (inkl. neutral ohne Gesicht) und Umgebung bei strikter Produkt-Treue.
- **Tab 3 „Tragebilder (KI)“ im KI-Fotostudio (`vinted-photo-studio-tryon`, `vinted-photo-studio`, `vinted-listing-editor`, `vinted-relisting-submission`):** Verwaltung eigener Tragebild-Vorlagen (hochladen, auswählen, löschen, oder ein erzeugtes Tragebild direkt als Vorlage speichern), Vorher/Nachher-Vorschau vor Übernahme und Übernahme als zusätzliches Artikelfoto in allen Inseratsmodi (Neu, Entwurf, Vorlage, Relisten) ohne Veränderung der Originalfotos.
- **Prüfungen:** Deno-Typprüfung und 20/20 Deno-Tests (`tryon-edit.test.ts`, `index.test.ts`, `provider.test.ts`, registriert in `scripts/ci-checks.mjs`), neue pgTAP-Datei `supabase/tests/marketplace_photo_tryon_templates.test.sql`, neue Angular-Tests (`vinted-photo-tryon.service.angular.spec.ts`, `vinted-photo-studio-tryon.component.angular.spec.ts`, `vinted-photo-studio.component.angular.spec.ts`) sowie lokaler `npm run preflight`. Datenbank-pgTAP, Edge-Deployment und Browser-Checks laufen regulär in der CI.

## 2026-12-07 - Juna - Relisten als Vollseite und KI-Fotostudio-Unteransicht für alle Inseratsmodi

Relisten und das Bearbeiten geplanter Relistings liefen bisher in einem engen `<app-modal-shell>`-Dialog mit einem separaten Layout, und die Bildbearbeitung inklusive KI-Hintergrundtausch war auf den Relist-Modus beschränkt.

- **Vollseiten-Routen für Relisten & Planung (`marketplaces.routes.ts`, `vinted-listings`, `vinted-listing-source.ts`):** Neue Routen `/marketplaces/vinted/listings/relist/:connectionId/:entryId` und `/marketplaces/vinted/listings/relist-plan/:jobId` (mit `vintedListingEditorGuard` und sofortiger Navigationsübergabe ohne Zusatzabruf). Die beiden Relist-Modals im Kleiderschrank entfallen vollständig.
- **Vollseiten-Unteransicht KI-Fotostudio (`vinted-photo-studio`):** Eigene Unteransicht innerhalb des Editors (`Zurück zum Inserat` ohne Verlust ungespeicherter Formulardaten) mit den Tabs **Hintergrund (KI)** (KI-Hintergrund für 1 oder alle Fotos austauschen, KI-Hintergrund entfernen, Untergrund beruhigen) und **Optik & Zuschnitt** (Alle/Einzelfoto, 90° drehen, spiegeln, zuschneiden, Auflösung, Filter, weißer Rahmen, Regler, Zurücksetzen) samt Live-Vorschau.
- **Einheitlicher Editor & zweiter Sidebar-Button (`vinted-listing-editor`, `vinted-listing-health`):** Alle Modi (Neu-Inserat, Entwurf, Vorlage, Relisten, geplantes Relisting) nutzen nun das gemeinsame 2-Spalten-Layout mit Health-Check, KI-Textbutton und darunter dem neuen Button **„KI-Bild erstellen & bearbeiten“** direkt über „Preis und Versand“ bzw. „Veröffentlichung“. KI-Hintergrundbearbeitung steht jetzt auch bei neuen Inseraten, Vorlagen und Entwürfen zur Verfügung.
- **Prüfungen:** Aktualisierte Unit-, Angular- und E2E-Tests (`vinted-listing-health.spec.ts`, `vinted-photo-studio.component.angular.spec.ts`, `vinted-listings.component.angular.spec.ts`, `vinted-listing-editor.component.angular.spec.ts`, `e2e/vinted-listing-edge-cases.spec.ts`) sowie lokaler `npm run preflight`.

## 2026-12-07 - Juna - Monatliches KI-Kontingent für Plattformbetreiber aufgehoben

Bei der Credit-Reservierung prüft die Datenbank die bestehende Betreiberrolle. Text- und Fotoaktionen werden weiterhin vollständig gebucht. Der Monatsbericht weist das unbegrenzte Kontingent aus. Rollentzug, Kontingentgrenze und Schutz vor Doppelbuchungen sind im SQL-Test erfasst.

## 2026-12-05 - Juna - Grund eines unklaren Vinted-Speicherversuchs protokollieren

Ein neues Schal-Inserat aus „Als Vorlage verwenden“ (Auftrag 98) endete mit „Ergebnis unklar“ und war auf Vinted weder aktiv noch Entwurf. Der Worker hielt nur den Schritt `save_response` fest, nicht ob Vinted keine Antwort, eine Antwort ohne Artikelnummer oder eine Ablehnung geschickt hatte. Die vorhandenen Browserfälle für Neuinserate (Weiterleitung zum Profil, Bestätigung über den Aktiv-Filter) bestehen weiterhin; der echte Grund bei Auftrag 98 bleibt ungeklärt.

Bei jedem unbestätigten Speicherversuch schreibt der Worker jetzt eine feste Zeile `marketplace_listing_save_unconfirmed` mit Auftragsnummer, Prüfschritt, Relist ja/nein, ob der Speicherknopf geklickt wurde, der Art der Speicherantwort (keine, mit/ohne Artikelnummer, abgelehnt, Serverfehler, abgebrochen) samt HTTP-Status, der Art der Zielseite (Profil, Artikel, andere) und der Zahl als ungültig markierter Formularfelder. Adressen, Texte und Kennungen werden nicht protokolliert. Weil der isolierte Browser-Container keine eigenen Logs behält, reist die Diagnose als geprüftes Zusatzfeld neben dem Ergebnis zum Worker; ältere Worker ignorieren es, das Ergebnis selbst bleibt unverändert. Ob Vinted ungültige Felder mit `aria-invalid` markiert, ist am echten Formular noch nicht belegt.

## 2026-12-07 - Juna - Inserats-Check mit Fortschrittsring und KI-Block über „Preis und Versand“

Im Vinted-Inserateditor gab es bislang keine kompakte Übersicht, welche Pflichtangaben und empfohlenen Verkaufsdetails noch fehlen; außerdem stand die KI-Steuerung lose oberhalb des Formulars statt thematisch gebündelt in der rechten Spalte.

- **Health-Check-Modell (`vinted-listing-health.ts`):** Pure Live-Bewertung `evaluateVintedListingHealth` (0–100 %, gedeckelt auf höchstens 95 % bei offenen Pflichtangaben) mit klarer Einordnung in fehlende Pflichtangaben (rot: Zielkonto, mindestens 1 Foto, Titel, Beschreibung, Verkaufspreis, Kategorie sowie kategorieabhängig Paketgröße, Zustand, Größe), empfohlene Details (gelb/orange: mindestens 4 Fotos, Marke, Farbe, Material, ausführliche Beschreibung, Hashtags) und erledigte Punkte (grün).
- **Kompakte Health-Check-Karte (`vinted-listing-health-card`):** Zeigt rechts einen animierten SVG-Fortschrittsring (`0–100 %`), klappt per Klick die sortierte Checkliste auf und springt beim Klick auf einen offenen Punkt über `focusPublicationField` direkt ins betroffene Formularfeld.
- **Editor-Seitenleiste (`vinted-listing-editor`):** Platziert `<app-vinted-listing-health-card>` samt eingebetteter KI-Steuerung („Inserat mit KI vervollständigen“ / „Inserat mit KI optimieren“ + „KI-Verbrauch“) direkt über „Preis und Versand“, damit beide Aktionen sofort sichtbar bleiben.
- **Prüfungen:** Neue Unit- und Angular-Tests (`vinted-listing-health.spec.ts` 3/3, `vinted-listing-health-card.component.angular.spec.ts` 2/2, erweiterter Integrationstest in `vinted-listing-editor.component.angular.spec.ts` 91/91) sowie lokaler `npm run preflight`.

## 2026-12-07 - Juna - Kleiderschrankfotos in Vorlagen und Sperrkennzeichnung am Zielkonto

Bei einer bestätigten Vinted-Bilderliste ohne gespeicherten Flipbase-Bildsatz verwendet die Vorlage die vorhandenen Inseratfotos. Bei einem Fehler beim Lesen eines gespeicherten Originalsatzes bleibt die Fehlermeldung erhalten. Der Inserats-Check zählt verknüpfte Quellfotos bereits vor dem Download. Beim Speichern werden die tatsächlichen Dateien geprüft. Die Zielkontoauswahl kennzeichnet gesperrte Konten im Feld und im Menü mit einem roten Badge.

Die KI-Funktion auf dem Produktionsserver kannte nur die alten Aktionen. Auf Freigabe wurde die in PR #808 integrierte Version ausgerollt. Elf Vorschlagstests, Bündelung mit der eingesetzten Edge Runtime, Dateiabgleich und öffentliche Antworten auf OPTIONS (200) und unangemeldetes POST (401) geprüft.

## 2026-12-07 - Juna - KI-System-Prompts für Inserat vervollständigen und optimieren nachgeschärft

Bei „Als Vorlage verwenden“ und vorbefüllten Entwürfen verwarf der bisherige `details`-Pfad Titel, Beschreibung und belegte Attribute nach dem OpenAI-Aufruf und meldete fälschlich „Die KI hat keine passenden Ergänzungen gefunden“. Zudem fehlte für das Optimieren beim Relisten/Kopieren eine gezielte Variation gegen 1:1-Textduplikate bei gleichzeitigem Erhalt eigener Icon-Detailzeilen und Hashtags.

- **Dedizierte System-Prompts (`supabase/functions/vinted-listing-ai/prompts.ts`):** Sauber getrennte Prompts für `complete` („Inserat mit KI vervollständigen“ – arbeitet mit Fotos und/oder Text als Anhaltspunkt) und `optimize` („Inserat mit KI optimieren“ – variiert Titel und Beschreibung leicht, behält Kerninhalte, Mängel und alle Icon-Detailzeilen bei, erhält vorhandene Verkäufer-Hashtags und ordnet sie gezielt neu an).
- **Nachbearbeitung & Abwärtskompatibilität (`listing-copy.ts`, `listing-suggestion.ts`, `index.ts`):** Zusätzliche Emoji-Detailzeilen (z. B. `🏷️ Marke`, `📐 Maße`, `📦 Versand`) bleiben erhalten und werden nicht im Intro dupliziert; identische Titel und unveränderte Hashtag-Reihenfolgen werden im Optimierungsmodus deterministisch variiert. Credits buchen ohne Datenbankmigration weiter sauber als `details` (mit Fotos) bzw. `rewrite` (nur Text); ältere `details`/`rewrite`-Aufrufe bleiben kompatibel.
- **Editor & Vorschau (`vinted-listing-ai`, `vinted-listing-editor`):** Kontextabhängige Wahl zwischen „Inserat mit KI vervollständigen“ (Neu-Inserat) und „Inserat mit KI optimieren“ (Relist, Vorlage, vorbefüllter Entwurf). Keine stillen Leer-Patches mehr für vorbefüllte Texte; im Vorschlagsmodal lassen sich vorgeschlagene Felder einzeln ab- und anwählen.
- **Prüfungen:** `deno test` (11/11), `deno check` auf `prompts.ts`/`listing-copy.ts`/`listing-suggestion.ts`, neue Angular-Suite `vinted-listing-ai.component.angular.spec.ts` (2/2), aktualisierte E2E-Selektoren in `e2e/vinted-listing-drafts.spec.ts` und `e2e/vinted-listing-edge-cases.spec.ts` sowie lokaler `npm run preflight`. Live-Sichtung der Prompt-Ausgaben gegen `gpt-6-luna` erfolgt direkt nach dem Server-Rollout, da `OPENAI_API_KEY` ausschließlich serverseitig vorliegt.

## 2026-12-07 - Juna - Cloud-Browser läuft auf Deutsch

Im Cloud-Browser zeigte Vinted die Seiten auf Englisch, obwohl die IP in Deutschland liegt. Ursache: Chrome unter Linux ignoriert den Startschalter `--lang=de-DE` und nimmt die Sprache aus der Systemumgebung, und dort war keine gesetzt. Die bestehenden Profile auf dem Server haben deshalb „en-US, en“ als Sprachliste gespeichert, und Chrome schickt das bei jedem Seitenaufruf an Vinted.

- **Sitzungsabbild:** `LANG=de_DE.UTF-8` und `LANGUAGE=de_DE:de` gesetzt, im Abbild und beim Start der Sitzung. Neue Profile starten damit auf Deutsch.
- **Chrome-Richtlinie:** `ForcedLanguages` mit „de-DE, de, en-US, en“ unter `/etc/opt/chrome/policies/managed/`. Laut Chromium-Richtliniendefinition gilt sie auch unter Linux (seit Chrome 91) und je Profil. Damit senden auch schon angelegte Profile Deutsch als bevorzugte Sprache.
- **Vorab gemessen:** Wegwerf-Container ohne Netzwerk aus dem aktuellen Sitzungsabbild auf dem Server. `navigator.languages` ergab ohne Änderung `en-US|en`, mit Umgebung, mit Richtlinie und mit beidem jeweils `de-DE|de|en-US|en`.
- **Prüfungen:** Neuer Test in `chrome-session-config.test.ts` sichert beide Einstellungen im Dockerfile ab, Worker-Typprüfung, Preflight.
- **Offen:** Wirkt erst nach Bau und Auslieferung des neuen Sitzungsabbilds. Die Bildprüfung des Abbilds läuft nur in der GitHub-CI.

## 2026-12-07 - Juna - Codes und Handynummer nach der Vinted-Registrierung direkt in Flipbase eingeben

Nach dem Absenden einer Registrierung verlangt Vinted zuerst einen Code aus der E-Mail und dann die Handynummer mit einem SMS-Code. Das hat der Nutzer am 07.12.2026 bei einer echten Registrierung beobachtet. Bisher ging das nur über „Text in aktives Feld senden“: zuerst ins Bild klicken, dann tippen.

- **Gemessen statt geraten:** Die Felder stammen aus Vinteds öffentlich ausgelieferten Seitendateien (nur gelesen). E-Mail-Code auf `/users/verification/email_code` mit `autocomplete="one-time-code"` und Absendeknopf. SMS-Code als ein überlagertes `one-time-code`-Feld, das bei voller Länge selbst absendet. Handynummer in `input[name="number"]` (nur Ziffern), die Vorwahl wählt Vinted nach Standort.
- **Worker:** Neuer Schritt `registration-step` (`code` oder `phone_number`). Er füllt nur, wenn auf einer `www.vinted.de`-Seite genau ein passendes Feld steht. Gibt es einen eindeutigen Absendeknopf, klickt er ihn, ohne Knopf meldet er bei der Nummer `filled`. Werte werden nie gespeichert oder protokolliert, Fehlversuche nur mit Schritt, Seitenpfad und Grund. Nichts wird automatisch wiederholt.
- **App:** In der Registrierungs-Browseransicht stehen die Felder „Code von Vinted“ und „Handynummer“. Die Nummer wird ohne +49/0049 und ohne führende 0 übergeben.
- **Prüfungen:** 4 neue Worker-Browserfälle mit Nachbildungen der Felder, HTTP-Test für Gültigkeit und Kontobindung, Store-, Masken- und axe-Tests.
- **Offen:** Mit einer echten Vinted-Registrierung noch nicht durchgespielt.

## 2026-12-07 - Juna - Browseransicht lädt das Bild nach Eingaben selbst nach

Beim Registrieren in der Cloud-Browseransicht zeigte das Bild nach Tippen oder Klicken oft noch den alten Stand. Man musste jedes Mal „Bild aktualisieren“ drücken. Ursache: Flipbase holte das Bild sofort nach der bestätigten Eingabe, der Cloud-Browser zeichnete die Seite aber erst kurz danach neu.

- **App:** Nach jeder bestätigten Eingabe wird das Bild nach 0,7 und nach 2 Sekunden noch einmal geladen. Beginnt vorher eine neue Eingabe oder ein manuelles Aktualisieren, entfallen die alten Nachladungen.
- **Prüfungen:** Store-Tests der Browseransicht (69 bestanden, neu: Nachladen nach einer Eingabe und Abbruch durch eine neuere Aktion).

## 2026-12-07 - Juna - Kontosperre beim ersten Nachtabruf sichern und Sync-Fortschrittsmodal in der Kontenübersicht ergänzen

Nach einer nächtlichen Vinted-Kontosperre (`Maike Vintage`, Sperrnachricht um 04:31 Uhr) brachen alle vier folgenden Abrufe (drei geplante Nachtläufe sowie ein manueller Abruf aus der Kontenübersicht) mit `error_code: "messages"` ab. Dadurch lief der Zeitplan in `retry_limit` („Abruf angehalten“), während `account_banned` erst nach dem Lesen der Sperrnachricht übernommen wurde. Zusätzlich öffnete „Synchronisieren“ in der Kontenübersicht bisher kein Fortschrittsmodal, sodass Fehler dort unsichtbar blieben.

- **Worker (`services/marketplace-worker/src/vinted-account-import.ts`):** Ursache war die strikte Unread-Gegenprüfung (`read_by_current_user === false` / `opposite_user`) für ungelesene Gespräche, die bei Vinteds `portal_message`-Sperrnachricht außerhalb des Fehlerfangs abbrach und den gesamten Import inklusive `accountBan: { banned: true }` verwarf. Systemnachrichten (`portal_message`) mit weiterhin ungelesenem Posteingangseintrag und gesperrte Konten brechen den Abruf nicht mehr ab: Bei `isAccountBanned` bleiben `accountBan`, Profil, Postfach und Geldbeutel auch bei gestörter Unread-Gegenprüfung erhalten (weitere ungelesene Chats werden dann in diesem Lauf nicht angefasst).
- **Kontenübersicht (`vinted-account-grid`):** Beim Klick auf „Synchronisieren“ an einem Cloud-Konto öffnet sich nun dasselbe `<app-marketplace-sync-progress>`-Modal wie im geöffneten Konto, schließt bei fehler- und warnungsfreiem Abschluss nach 1,5 Sekunden automatisch und bleibt bei Fehlern oder Teilwarnungen bis zum Schließen offen.
- **Prüfungen:** `services/marketplace-worker` (`npm run typecheck`, `npm run build`, `npm test` inklusive 3 neuer Fälle in `vinted-account-import.test.ts`), `vinted-account-grid.component.angular.spec.ts` (29/29 inkl. 2 neuer Fälle für das Sync-Modal) sowie lokaler `npm run preflight`.

## 2026-12-07 - Juna - Neues Vinted-Konto auch direkt im Browser registrieren

Bei einem Registrierungsversuch über die neue Cloud-IP zeigte Vinted „Your session has been blocked … unusual or automated activity“. Je IP einmal die Vinted-Startseite abzurufen (nur gelesen) brachte bei allen vier IPs die volle Seite. Die neue IP läuft aber über das Netz „NTT America“, die funktionierenden über Telekom und 1&1. Um zu prüfen, ob die Sperre an der IP oder am automatischen Ausfüllen liegt, soll man sich auch selbst registrieren können.

- **App:** Der Registrierungsschritt bietet jetzt dieselbe Auswahl wie die Anmeldung: „Daten eingeben“ (bisheriges Formular) oder „Direkt im Browser“. Der Browser-Weg öffnet das Cloud-Fenster mit der IP des Kontos. Die Person registriert sich dort selbst und verbindet das Konto danach wie bei der Anmeldung mit „Anmeldung prüfen & verbinden“.
- **IPRoyal (nur gelesen):** Für „ISP Dedicated“ in Deutschland lassen sich Städte wählen, lieferbar ist derzeit aber nur Frankfurt. Den Netzbetreiber kann man über die Schnittstelle nicht wählen. Die Kaufauswahl bleibt deshalb unverändert.
- **Prüfungen:** Angular-Tests der Browser-Anmeldemaske (29 bestanden, neu: Auswahl „Direkt im Browser“ bei der Registrierung).

## 2026-12-07 - Juna - Lesendes MCP-Werkzeug für Vinted-Synchronisations- und Sperrstatus

Über die bestehende MCP-Anbindung ließen sich bisher nur gespeicherte Kontodaten (`read_vinted_entries`), Entwürfe und Inserataufträge abrufen, jedoch weder der Synchronisationszeitplan (`paused_reason`, Fehlerzähler), noch bereichsbezogene Quellenstände oder die letzten Abrufläufe (`stage`, `error_code`, `source_results`). Bei Störungen (z. B. angehaltenen Nachtabrufen nach einer Kontosperre) fehlte dadurch die direkte Diagnose.

- **MCP & SQL:** Neues rein lesendes Werkzeug `read_vinted_sync_status` in `supabase/functions/ai-connection/tools.ts` und `public.ai_connection_call` (`supabase/schemas/580_ai_connections.sql`, Migration `20261207082000_ai_connection_vinted_sync_status.sql`). Liefert für ein ausdrücklich freigegebenes Vinted-Konto den Kontostand inklusive Sperrstatus, den Abrufzeitplan, die Quellenstände je Bereich sowie – nur für Cloud-Berechtigte entsprechend der bestehenden RLS-Grenze – die letzten Abrufläufe (1..50, Standard 20) ohne interne Worker-/Sitzungskennungen oder Betreibergeheimnisse.
- **Prüfungen:** `node --test supabase/functions/ai-connection/handler.test.ts` (11/11 bestanden, inkl. neuem Test für Nur-lesen-Verhalten, Rollenbegrenzung und `limit`-Validierung), neue pgTAP-Prüfung in `supabase/tests/ai_connections.test.sql` (Kontofreigabe, interne Feldausschlüsse, Betreiber- und Rollengrenzen) sowie lokaler `npm run preflight`. Datenbank-pgTAP und Edge-Deployment-Prüfung laufen regulär in der CI.

## 2026-12-07 - Juna - Vinted-Registrierung und -Anmeldung auch auf englischer Vinted-Seite

Beim ersten echten Registrierungsversuch zeigte der Cloud-Browser Vinted auf Englisch („Sign up with email“). Der Worker suchte den deutschen Knopf „Weiter“, brach vor dem Ausfüllen ab und die App verlangte, den ganzen Versuch neu zu starten.

- **Worker:** Registrierung und Anmeldung finden den Absendeknopf jetzt sprachunabhängig als Absendeknopf des Formulars mit dem jeweiligen Namensfeld. Am 07.12.2026 auf den öffentlichen Seiten `/member/register/email` und `/member/login/email` geprüft (nur gelesen): beide Formulare haben genau einen `type="submit"`-Knopf, die Feldnamen hängen nicht von der Sprache ab.
- **App:** Scheitert das Ausfüllen, bevor etwas abgeschickt wurde, bleibt das Fenster offen und die Registrierung lässt sich direkt erneut absenden. Nach einem abgeschickten, unbestätigten Versuch bleibt es beim Beenden.
- **Prüfungen:** Worker-Typen, `npm test` 1033 bestanden, alle 234 Worker-Browserfälle (neu: Registrierung und Anmeldung auf englischer Seite; eine alte Login-Testseite ohne Formular an das echte Vorbild angepasst), Store-Test für den neuen Versuch im selben Fenster.

## 2026-12-07 - Juna - Frisch gekaufte Cloud-IP abwarten statt Fehler melden

Nach einem bestätigten IPRoyal-Kauf meldete die Einrichtung oft „Die Cloud-IP-Verfügbarkeit konnte nicht geprüft werden“; erst ein späterer Versuch übernahm die IP. Ursache: Der Bestandsabgleich verlangte für jede bestätigte Bestellung sofort vollständige Zugangsdaten und eine antwortende IP und brach sonst insgesamt ab.

- **Bestandsabgleich:** Bestätigte Bestellungen ohne ausgelieferte Zugangsdaten und neue IPs, deren Probeabruf noch scheitert, werden übersprungen und beim nächsten Abgleich übernommen. Bereits eingetragene IPs bleiben streng; falsche IP oder falsches Land bleiben Fehler.
- **Einrichtung:** Fehlt die bezahlte IP nach dem Kauf noch im Bestand, meldet der Worker `purchase_pending`. Die App wartet damit selbstständig weiter; ein zweiter Kauf entsteht nicht, weil die bestehende Bestellung wiederverwendet wird.
- **Prüfungen:** Neue Worker-Tests für fehlende Zugangsdaten, eine noch nicht antwortende IP, eine verschwundene bestehende IP und das Weiterwarten nach dem Kauf; die drei Ablauf-Tests schlagen auf dem alten Stand fehl.

## 2026-12-06 - Juna - Gesperrte Vinted-Inserate nachgeschärft und Cloud-IP nach Sperre vor Wiederverwendung geschützt

Im Kleiderschrank werden Inserate eines bei Vinted gesperrten Kontos (`account_banned = true`) jetzt in Kachel- und Listenansicht klar als nicht bearbeitbar hervorgehoben:

- **Kleiderschrank-UI:** Konto-Badge und Status-/Sperr-Badge liegen in der Kachelansicht in einem gemeinsamen Flex-Container (`flex flex-wrap items-center gap-1.5`) ohne gegeneinander versetzte Abstände. Kacheln und Tabellenzeilen gesperrter Konten sind abgeblendet (`opacity-60`), nicht mehr anklickbar (`routerLink = null`, `aria-disabled="true"`), tragen den Hinweis „Gehört zu einem gesperrten Konto“ und bieten ausschließlich noch „Als Vorlage verwenden“ („Relisten“ und „Auf Vinted ansehen“ entfallen).
- **Cloud-IP-Schutz & Kostenhinweis:** `public.marketplace_cloud_ips` führt die neue Spalte `retired_after_ban_at`. Sobald ein Cloud-Konto als gesperrt markiert wird (sowie rückwirkend für bereits gesperrte Cloud-Konten), wird die zugehörige IP vorgemerkt, bleibt für das laufende Konto (Postfach, Geldbeutel, Statusabruf) aber nutzbar. Nach Freigabe durch Wechsel auf Lokal oder Entfernen deaktiviert `marketplace_cloud_setup_update(..., 'cleanup')` die IP; `marketplace_cloud_setup_begin` und `marketplace_cloud_ip_purchase` schließen sie dauerhaft von Neuvergaben aus und blockieren Cloud-Wechsel für gesperrte lokale Konten, sodass die IP bei IPRoyal ohne Verlängerung ausläuft. Kontokarten, Kontoeinstellungen, Arbeitsbereich und der Wechsel-Dialog auf Lokal weisen entsprechend auf laufende Cloud-IP-Kosten und die fehlende Wiederverwendung hin.

Geprüft: `npm run preflight` (Migrationsumfang, SQL-Paket mit 363 Migrationen, `lockfile:check`, `format:check`, `lint`, `typecheck`, `test:audit`, 5 Skriptverträge, Testorchestrierung, 1 Node- und 6 Angular-Testdateien mit 172/172 Tests einschließlich neuer DOM-Prüfungen für Kachel-/Listenansicht und Kontokarte sowie Produktionsbau einschließlich Angular-Vorlagen). Datenbank-pgTAP (`supabase/tests/marketplace-account-ban.test.sql`) und Browserprüfungen stehen regulär bis zur CI aus.

## 2026-12-06 - Juna - Neues Vinted-Konto über die eigene Cloud-IP registrieren

Wer noch kein Vinted-Konto hat oder zum Beispiel das Konto eines Familienmitglieds mitverwalten will, kann es jetzt in Flipbase anlegen. Neben „Konto hinzufügen“ steht „Neues Konto registrieren“ (nur mit Cloud-Einrichtung). Der Dialog prüft und reserviert zuerst wie beim Cloudwechsel eine freie Cloud-IP oder bucht sie im Rahmen der vorhandenen Grenzen nach. Danach gibt die Person Mitgliedsname, E-Mail und Passwort ein und bestätigt selbst Vinted-AGB, Datenschutzhinweise und Mindestalter.

- **Worker:** `submitVintedRegistration` füllt Vinteds eigenes Formular `/member/register/email` genau einmal aus. Die Felder wurden am 06.12.2026 öffentlich ausgelesen, abgeschickt wurde dabei nichts. Der Newsletter bleibt aus. Ohne ausdrückliche AGB-Zustimmung lehnen HTTP-Endpunkt, isolierter Transport und Formularfunktion ab. Angaben werden nicht gespeichert.
- **Weiterer Ablauf:** Nach dem Absenden bleibt die Browseransicht offen. Mensch-Prüfungen, E-Mail-Bestätigung oder Fehlermeldungen von Vinted erledigt die Person dort selbst. Flipbase verbindet das Konto, sobald Vinted es angemeldet zeigt. Eine automatische Umgehung von Prüfungen gibt es bewusst nicht.
- **Prüfungen:** Worker-Einheitentests, ein Browsertest gegen eine eigene Nachbildung des Formulars (durchsichtige Kästchen wie bei Vinted), Endpunkt- und Transportprüfungen Angular-Tests für Maske, Store, Dialog und Kontenraster einschließlich axe sowie ein Playwright-Ablauf bei 1440 und 390 px (Knopf, IP-Reservierung, Pflichtprüfung des AGB-Hakens, offene Browseransicht, Verbindung nach Bestätigung).
- **Offen:** Die erste echte Registrierung ist noch nicht live gemessen. Welche Bestätigung Vinted danach verlangt, ist unbekannt und wird in der Browseransicht bedient.

## 2026-12-06 - Juna - Vinted-Kontosperre beim Abruf erkennen

Beim Abruf von `/api/v2/users/current` werten Cloud-Worker und lokale Erweiterung jetzt das von Vinted gelieferte Feld `is_account_banned` (samt optionalem `account_ban_date`) aus. Bei einem gesperrten Konto überspringt der Abgleich die von Vinted mit HTTP 403 (`code: 10`) abgewiesenen Bereiche Kleiderschrank, Artikeldetails, Bewertungen, Favoriten, Verkaufsbaum und Katalog, hält aber Postfach, Gesprächsverläufe und Geldbeutel weiterhin aktuell. Sobald Vinted `is_account_banned: false` meldet, wird die Sperrmarkierung beim nächsten Abruf automatisch wieder aufgehoben.

In `public.marketplace_connections` speichern die neuen Spalten `account_banned`, `account_banned_at` und `account_ban_until` den Zustand getrennt vom Verbindungsstatus. Schreib- und Automatikpfade (Inserate, Relistings, Preisänderungen, Profilbearbeitung, Nachrichtenversand, Favoritennachrichten und Verhandlungen) werden bei gesetzter Sperre blockiert und wartende Schreibaufträge abgebrochen; Gesprächsabruf, Geldbeutel und Live-Browser bleiben nutzbar. Die Oberfläche kennzeichnet gesperrte Konten mit dem roten Hinweis „Bei Vinted gesperrt“ bzw. „Konto gesperrt“ an Kontokarten, Inseraten (Kachel- und Listenansicht), Flipbase- und Vinted-Entwürfen, Chats (Liste und Gesprächskopf) sowie in der Leseansicht des Inserats. In der Zielkonto-Auswahl beim Erstellen, Bearbeiten von Entwürfen und beim Relisten werden gesperrte Konten als „(Konto gesperrt)“ markiert und fürs Veröffentlichen blockiert; beim Relisten lässt sich ein anderes aktives Zielkonto wählen, um den Artikel als neues Inserat dorthin zu veröffentlichen, ohne das gesperrte Quellkonto anzutasten.

Geprüft: `npm run preflight` (Migrationsumfang, SQL-Paket mit 362 Migrationen, `lockfile:check`, `format:check`, `lint`, `typecheck`, `test:audit`, 13 Skriptverträge, 36 Node-, 1 DOM- und 108 Angular-Testdateien sowie Produktionsbau einschließlich Angular-Vorlagen); zusätzlich `node --test` für Worker-Import/Sync-Runner/Isolation (182/182 bestanden) und `node --experimental-transform-types --test` für `marketplace-local-extension/handler.test.ts` (25/25 bestanden, 1 Deno-Fall übersprungen). Datenbank-pgTAP (`supabase/tests/marketplace-account-ban.test.sql`), Worker-Browserfälle und E2E-Prüfungen stehen regulär bis zur CI aus.

## 2026-12-06 - Juna - End-to-End-Prüfung der Vinted-Inseratformulare und Übergabe abgeschlossen

Beim Bearbeiten und Erstellen von Vinted-Inseraten sowie bei der Übergabe an den Marketplace-Worker wurden Datenverluste und Randfälle in Auswahlfeldern, Kategoriewechseln und Zusatzangaben behoben:

- **Auswahlfelder & Eingaben:** Durchsuchbare Auswahlfelder (`CustomSelect`) behalten in Inseratmasken und Zusatzfeldern ihre bestehende Auswahl während der Suche und beim Abbruch (`Escape`/Außenklick). `AttributePicker` verhindert `Enter`-Submits bei null Treffern, öffnet per `ArrowDown` beim ersten Eintrag, begrenzt den Fokusindex bei kürzeren Trefferlisten und stoppt `Escape`-Bubbling (ebenso `CategoryPicker`). Die Markenauswahl bestätigt bekannte gespeicherte Marken auch während laufender Suchen; in der Bearbeiten-Maske sperrt das Leeren einer Markensuche bei ursprünglich markenlosen Inseraten das Speichern nicht mehr, und Verkaufspreise mit Randleerzeichen werden akzeptiert und vor dem Speichern getrimmt.
- **Kategoriewechsel (Bearbeiten & Erstellen):** Im Inserateditor bleibt der Ausgangsstand auch nach dem Leeren der Kategorie und bei mehrstufigen Wechseln konsistent, sodass weder alte Kleidergrößen zu Schuhgrößen noch veraltete Marken, Farben oder Zielgruppen (`accessory_department`) in die Zielkategorie übernommen werden. In der Bearbeiten-Maske bleiben automatisch entfallene Größen und Maße auch nach Rückkehr über mehrere Zwischenkategorien erhalten, während bewusst geleerte Pflichtfelder das Speichern sperren. Gespeicherte Zielgruppen werden mit Katalog auch per Kennung aufgelöst; entfallene Zusatzoptionen bleiben als Hinweis sichtbar und werden im Speicherdialog gegen Konflikte geprüft.
- **Worker-Übergabe & Nachprüfung:** Beim Bearbeiten und Veröffentlichen werden gesuchte Marken und mehrgruppige Größen (`sizeId`) beim Gegenlesen und Nachlesen berücksichtigt, `<input name="isbn">` ohne `id` wird zugelassen, Zusatzangaben (Maße, ISBN, Mehrfach-Extras) werden getrimmt, sauber geleert und nach dem Speichern am Formular bestätigt.

## 2026-12-06 - Juna - Markensuche, Farbpunkte und Fokus in Auswahlfeldern

Beim Bearbeiten öffnet das Markenfeld die zur aktuellen Marke passenden Treffer. Das X leert die Auswahl, hält den Fokus im Feld und öffnet die ungefilterten Vorschläge von Vinted. Farbfelder im Inserat zeigen die Farbe im Menü und bei ausgewählten Werten. Katalogfarbwerte haben Vorrang. Aktive Auswahlfelder erhalten den gelben Flipbase-Rahmen. Der Browsertest deckt die Suche, das Zurücksetzen, die Tastaturauswahl und die gerenderten Farbpunkte in der Bearbeiten-Maske ab.

## 2026-12-06 - Juna - Passende Angaben beim Wechsel der Vinted-Kategorie erhalten

Die Bearbeiten-Maske ordnet die aktuelle Auswahl den erlaubten Werten der neuen Kategorie zu. Eine bekannte Marke bleibt auch dann gewählt, wenn sie erst über die Markensuche verfügbar ist. Gesperrte Werte entfallen. Fehlende Pflichtangaben stehen vor der Auftragsannahme am jeweiligen Feld und sperren das Speichern. Der Worker setzt übernommene Zusatzangaben in der neuen Kategorie erneut, auch wenn sie mit dem früheren Inserat übereinstimmen.

Der nachgestellte Wechsel von „Windbreaker“ auf „Trainingsanzüge“ prüft den Auftrag mit übernommener Marke, Größe, Zustand, Paketgröße, KI-Fotokennzeichnung und geändertem Maß. Eine gesperrte Farbe entfällt. Eine lokale Chromium-Testmaske leert das Maß beim Kategoriewechsel und prüft den tatsächlich gespeicherten Wert. Die Browsertests prüfen auf Smartphone und Desktop, dass die fehlende Größe direkt am Feld steht und das Speichern erst nach Auswahl möglich ist.

## 2026-12-06 - Juna - Fehlgeschlagene Kategorieänderung eines Vinted-Inserats untersucht

Bei einer Kategorieänderung von „Windbreaker“ auf „Trainingsanzüge“ leerte die Bearbeiten-Maske die vorhandenen Merkmale und nahm den unvollständigen Auftrag an. Die lokale Prüfung mit den gespeicherten Angaben und den Auswahlfeldern der Zielkategorie meldete fehlende Marke, Größe, Zustand und Paketgröße. Der produktive Auftrag brach im Schritt „Merkmale wählen“ vor dem Speichern bei Vinted ab. Das Protokoll nennt kein einzelnes auslösendes Feld. Die Aktionsübersicht zeigt für den gespeicherten Fehlercode `provider_failed` nur „Fehlgeschlagen“. Zur Diagnose wurden die Meldung, der Auftrag und das Workerprotokoll gelesen und die Feldprüfung lokal ausgeführt.

## 2026-12-06 - Juna - Kleiderschrank-Liste kompakter

Die Aktionsspalte der Listenansicht ist auf das Drei-Punkte-Menü zugeschnitten (5 statt 12 rem). Jede Zeile hat nur noch zwei Textzeilen: Unter dem Titel stehen Konto, Veröffentlichungsstatus, „Gepusht“, Marke · Größe und Zustand nebeneinander; laufende oder geplante Aktionen ersetzen dort die Artikelangaben. Das Vorschaubild ist dafür kleiner (40 statt 56 px).

Die feste Aktionszelle blieb in gestreiften Zeilen weiß. Sie übernimmt jetzt den Zeilenstreifen als deckende Ebene über der Kartenfarbe und den Hover nur dort, wo ihn auch die Zeile zeigt.

Geprüft: Vitest für Kleiderschrank und Arbeitsbereich; Chromium-Browsertests für Vinted-Inserate, Favoriten, Kontenraster und Arbeitsbereich (84 bestanden) einschließlich neuer Prüfung, dass das Konto in der Liste direkt unter dem Titel steht; Bildschirmfotos und gemessene Zellfarben bei 390 und 1440 px.

## 2026-12-06 - Juna - Kleiderschrank-Aktionen und Zuschnitt-Dialog nachgeschärft

Der gemeinsame Zuschnitt-Dialog hat keine Knöpfe „90° drehen“ und „Anderes Bild wählen“ mehr; der Bestätigungsknopf heißt jetzt „Bild zuschneiden“. Ausschnitte tragen damit immer die Drehung 0. Die Ablagefläche für ein erstes Bild bleibt.

Die Symbolknöpfe unter den Kacheln im Kleiderschrank waren seit dem Handy-Auswahlfenster linksbündig, weil dessen linksbündige Ausrichtung auch für die Symbolleiste galt. Sie gilt jetzt nur noch im Auswahlfenster. In der Listenansicht liegen die Aktionen beschriftet hinter einem Drei-Punkte-Menü je Zeile (gemeinsames Aktionsmenü). Neu ist „Auf Vinted ansehen“: Der Link öffnet `vinted.de/items/<Artikelnummer>` in einem neuen Tab, auch für Mitglieder ohne Verwaltungsrecht; Entwürfe und geplante Relistings haben keinen.

Zum Vinted-Hinweis „gefragt“ gibt es keine offizielle Schwelle; Nutzerberichte deuten auf Nachfrage in der Kategorie statt auf Favoriten des einzelnen Artikels. Ein eigenes Kennzeichen ist deshalb nicht gebaut.

Der eBay-Smoke-Test erwartete nach „Gelesen“ noch die offene Glocke; seit „Alle gelesen“ das Fenster schließt, öffnet er sie zum Leeren neu (dieser Test lief im PR der Glockenänderung nicht mit).

Geprüft: Vitest für Zuschnitt-Dialog, Medieneditor, Bearbeiten-Seite und Kleiderschrank; Chromium-Browsertests für Vinted-Inserate, Favoriten, Entwürfe und den Produkteditor gegen die lokale Supabase (115 bestanden), einschließlich Position des Drei-Punkte-Menüs.

## 2026-12-05 - Juna - Inseratalter, mobile Aktionen und direkte Bearbeiten-Maske

„Alle gelesen“ in der Benachrichtigungsglocke schließt das Fenster jetzt nach erfolgreichem Markieren; bei einem Fehler bleibt es für einen neuen Versuch offen.

Das Altersbadge zeigt bei bekanntem Veröffentlichungszeitpunkt kein „Neu“ mehr. Grundlage bleibt der schon serverseitig gespeicherte Zeitpunkt der bestätigten Veröffentlichung. Angezeigt werden in der ersten Minute Sekunden, danach Minuten, ab einer Stunde nur volle Stunden, ab einem Tag Tage und Stunden („1 T 12 Std.“) und ab sieben Tagen nur noch Tage. Die gemeinsame Uhr tickt nur sekündlich, solange ein Badge Sekunden zeigt. Gerundete Vinted-Angaben und reine Datumswerte bleiben tagesgenau.

Unter 640 px ersetzt ein breiter „Aktionen“-Knopf die Symbolleiste jeder Kachel. Er öffnet ein Auswahlfenster mit allen Aktionen untereinander in voller Breite. Die Listenansicht und breitere Bildschirme behalten die Symbolknöpfe.

Ein Klick auf ein Inserat im Kleiderschrank öffnet direkt die Bearbeiten-Maske; Abbrechen und Speichern führen zurück zum Kleiderschrank beziehungsweise zu den Entwürfen. Der Knopf „Inserat bearbeiten“ entfällt. Die frühere Detailansicht mit Großansicht und eigenem Preisdialog bleibt nur noch als Leseansicht für Konten, die sich hier nicht bearbeiten lassen (lokal ausgeführt oder nicht verbunden).

Ausgewählte Werte in der gemeinsamen Merkmalsauswahl, etwa Farben und Material, nutzen jetzt die eigene Chipfarbe `--fb-field-chip`. Bisher entsprach ihr Hintergrund im Dunkelmodus fast der Kartenfläche, sodass sie im Feld nicht als Chips erkennbar waren. Beschreibungsfelder in Bearbeiten-Maske und Relist-Editor wachsen über den neuen Eingang `autoGrow` des gemeinsamen Textfelds mit ihrem Text und zeigen ihn ohne Scrollen vollständig. Zuschneiden in der Bearbeiten-Maske bestehender Inserate war nie angebunden, weil der Worker beim Bearbeiten nur vorhandene Fotos umordnen oder entfernen konnte.

Die Bearbeiten-Maske kann vorhandene Fotos jetzt zuschneiden. Der Dialog lädt dafür die bei Vinted gespeicherte Fassung über den bestehenden Fotoleser, denn nur auf sie passt der Ausschnitt beim Ersetzen; das Original in Flipbase bleibt unverändert. Übergeben wird je Fotoadresse nur der normierte Ausschnitt (`photos.crops`), keine Bilddatei. Der Cloud-Worker lädt das Vinted-Foto, schneidet es mit demselben Renderer wie beim Veröffentlichen zu, entfernt das alte Foto in der Maske, lädt die Kopie hoch und zieht sie an dieselbe Stelle. Schnitt und Download laufen vor jeder Änderung an der Maske; als bestätigt gilt das Speichern nur, wenn an zugeschnittenen Stellen ein neues Foto mit neuer Kennung steht und alle übrigen Fotos wie gewünscht stehen. Danach liest der Worker den Stand neu, damit der Inseratcache die neuen Fotoadressen statt der alten speichert. Ob die echte Vinted-Bearbeitungsmaske das Dateifeld `photos` und neue Kacheln wie die Testmaske anbietet, ist nicht live gemessen; vor dem ersten Einsatz ist eine echte Abnahme nötig.

Geprüft: Vitest für Altersformat, Uhr, Badge, Glocke, Kleiderschrank, Textfeld und Bearbeiten-Seite; Chromium-Browsertests für Vinted-Inserate, Arbeitsbereich, Favoriten, Entwürfe und Posteingang gegen die lokale Supabase, einschließlich Handybreiten mit Bildschirmfotos des Aktionsfensters.

## 2026-12-05 - Juna - Ungeklärte Vinted-Veröffentlichung direkt am Entwurf klären

Auch wenn ein alter Auftrag aus „Laufende Aktionen“ verschwunden oder ausgeblendet ist, lässt sich ein aktives Inserat direkt an seinem Entwurf zuordnen. Bei einem beendeten ungeklärten Versuch kann der Nutzer nach einem separaten Warnhinweis stattdessen nur den Flipbase-Entwurf löschen. Der Server beendet diesen konkreten Auftrag und löscht den Entwurf in einer Transaktion. Laufende und inzwischen geänderte Aufträge bleiben geschützt. Eine bereits veröffentlichte Vinted-Anzeige bleibt in beiden Fällen unangetastet.

## 2026-12-05 - Juna - Aktives Vinted-Inserat einem alten Auftrag zuordnen

Fehlen bei einer bereits veröffentlichten Cloud-Neuanlage sowohl die Artikelnummer im Auftrag als auch der Uploadbeleg, kann der Auftrag in „Laufende Aktionen“ anhand eines eindeutigen Treffers im eigenen Kleiderschrank ausdrücklich bestätigt werden. Der Server prüft Konto, Zeitpunkt, Artikelmerkmale und Bildanzahl beim Vorschlag und bei der Bestätigung. Unklare oder widersprüchliche Treffer bleiben offen. Die Zuordnung startet weder einen neuen Vinted-Auftrag noch eine Veröffentlichung.

## 2026-12-05 - Juna - Neue Vinted-Inserate nach unklarer Speicherantwort abgleichen

Bricht die Antwort nach dem Abschicken eines neuen Cloud-Inserats ab, kann Vinted es trotzdem veröffentlichen. Flipbase merkt sich jetzt auch bei einer regulären Neuanlage die Kennungen der für diesen Versuch angenommenen Fotos und fordert einen lesenden Kontoabgleich an. Ein vollständiger Abgleich bestätigt den Auftrag nur, wenn auf demselben Konto genau ein neuer aktiver Treffer mit derselben Fotoreihenfolge und passenden gespeicherten Angaben erscheint. Bei zusammengesetzten Größenangaben wie „L / 40 / 12“ zählt, wenn vorhanden, die ausgewählte Größen-ID statt des Anzeigetexts. Der Vorgang speichert kein zweites Inserat. Alte Aufträge ohne Fotobeleg werden nicht geraten oder nachträglich automatisch umgestellt.

## 2026-12-05 - Juna - Ein nicht mehr lesbares Vinted-Gespräch färbt den Abruf nicht mehr rot

Bei einem Vinted-Konto meldeten „Nachrichten laden“ und „Verkäufe abgleichen“ seit dem 21.11. bei fast jedem Abruf einen Fehler. Ursache war ein einziges von 237 Gesprächen: Vinted listet es weiter im Posteingang, beantwortet die Detailabfrage aber dauerhaft mit 404. Flipbase wertete das als unsicheren Abruf und markierte beide Bereiche, obwohl alle anderen Gespräche und Verkäufe gelesen wurden.

Bestätigt die vollständige zweite Posteingangsliste, dass Vinted ein Gespräch weiter führt, dessen Details aber mit 404 oder 410 fehlen, überspringt der Abruf jetzt nur dieses Gespräch. Seine bisherigen Daten bleiben stehen, nichts wird gelöscht, und die feste Diagnose (Bereich, Fehlerart, Status) bleibt im Abrufprotokoll. Andere ungültige Antworten wie Serverfehler oder falsche Antwortformate sowie eine unvollständige Bestätigungsliste melden weiterhin einen Fehler.

Der Chromium-Test unterscheidet den bestätigten 404/410-Fall vom weiterhin fehlerhaften HTTP-Status 422 und von ungültigen Antwortformaten. Er prüft die erhaltene Posteingangszeile und die Diagnose ohne Anbieterinhalte.

## 2026-12-05 - Juna - Reine Worker-Änderungen wählen keine Anwendungstests mehr aus

Die Pflichtprüfung von PR #785 scheiterte mit „Gezielte Testauswahl widerspricht dem Anwendungsumfang“, obwohl alle Tests bestanden. Der E2E-Test für Vinted-Inserate importierte die Payload-Prüfung aus der kompletten Kontoaktionsdatei des Workers und damit über Laufzeitimporte auch Broker-, Abruf- und Browsercode. Jede Änderung daran wählte den UI-Browsertest aus, während die Änderungserkennung die Dateien weiterhin als reine Worker-Dateien einstufte.

Die Payload-Prüfung liegt jetzt in `marketplace-account-action-payload.ts`. Die Liste der von der Anwendung genutzten Worker-Dateien enthält zusätzlich alle Dateien, die Anwendungscode und -tests über Laufzeitimporte erreichen, darunter die schon vorher fehlenden `vinted-listing-form-mapping.ts` und `vinted-listing-photo-variants.ts`. Ein neuer Test wertet das echte Repository aus und belegt, dass keine andere Worker-Datei Anwendungs-, Browser- oder PWA-Tests auswählt; ohne die Listenergänzung schlägt er fehl.

## 2026-12-05 - Juna - Gescheiterter Browserstart hält den Vinted-Worker nicht mehr an

Am 04.12.2026 um 23:51 UTC schlug „Angebot annehmen“ mit `provider_unavailable` fehl. Der Chromium-Container wurde 60 Sekunden lang nicht bereit und endete mit Exitcode 75; an Vinted ging nichts. Danach beendete sich der ganze Marketplace-Worker (`marketplace_runtime_lost`, `run_failed`) und startete erst rund zwei Minuten später neu. In dieser Zeit lief für kein Konto ein Auftrag; eine direkt folgende Chatnachricht wartete 153 Sekunden, das Senden selbst dauerte drei Sekunden.

Die Reservierung war in diesem Fall bereits bestätigt freigegeben. Der Neustart war also nicht nötig. Der Broker kennzeichnet solche Startfehler jetzt eigens. Läufer für Nachrichten, Verhandlungen und Favoriten schließen den Auftrag dann ohne Neustart ab. Beim ersten Fehlschlag bleibt der Auftrag beansprucht; die Datenbank reiht ihn beim nächsten Claim wie bisher selbst wieder ein. Der zweite Fehlschlag wird regulär als fehlgeschlagen gespeichert. Der Zähler lebt nur im Arbeitsspeicher. Ein unsauberer Profilabschluss bleibt ein `CloudBrowserStoppedUncleanlyError`, damit der Abgleich den Zeitplan des Kontos weiter pausiert. Ungeklärte Starts verlangen weiterhin die Wiederherstellung per Neustart.

Der Grund des Hängens war nicht feststellbar, weil Startfehler bewusst ohne Details protokolliert werden. Die Chromium-Sitzung schreibt deshalb ihre zuletzt erreichte Startstufe in eine Datei. Der Container-Starter liest sie vor dem Abbruch und protokolliert nur Werte aus einer festen Liste. Ein unsauberer Abbruch erscheint im Worker-Protokoll als `unclean_stop`.

Geprüft: Typprüfung des Workers und alle Worker-Tests mit Node 24.22.3. Neue Tests decken die einmalige Wiederholung, den weiterhin nötigen Neustart bei ungeklärtem Start, den echten Broker mit unsauberem Start und das Auslesen der Startstufe ab. Die eigentliche Ursache des hängenden Starts ist noch offen; die neue Protokollzeile soll sie beim nächsten Auftreten zeigen.

## 2026-12-04 - Juna - Vinted-Inseratstexte mit Artikelmerkmalen und Hashtags aufbauen

Die Inserate-KI liefert einzelne Textbausteine. Flipbase setzt daraus Marke, Artikelart, Zielgruppe, Farbe und Inseratsgröße zusammen und hängt passende Suchbegriffe an. Unterschiede zwischen Etikett und Passform gehören in die Beschreibung. Der Emoji-Detailblock übernimmt vorhandene Angaben zu Größe, Farbe, Material und Zustand. Am Schluss stehen 20 bis 30 unterschiedliche, artikelbezogene Hashtags. Ein Live-Ranking der Vinted-Suchbegriffe ist nicht angebunden.

Beim Hintergrundwechsel verarbeitet die Serie die Originale nacheinander. Die Wiederholung eines abgelehnten Fotos behält die Titelbildreferenz und die fertigen Ergebnisse. Eine verworfene Zuordnung löst beim erneuten Versuch eine neue Generierung für das betroffene Foto aus.

## 2026-12-04 - Juna - Marketplace-Auslieferung übernimmt grüne PR-Prüfungen

Jede Auslieferung mit Worker-Änderungen brauchte 19 bis 25 Minuten. Davon entfielen rund 15 Minuten auf einen Schritt vor dem Veröffentlichen der Abbilder, der alle 221 nativen Worker-Browsertests und die Erweiterungsprüfung vollständig wiederholte. Das geschah auch dann, wenn der Hauptzweiglauf die PR-Prüfungen für denselben Dateibaum bereits übernommen hatte; bei PR #779 war der ausgelieferte Stand Datei für Datei mit dem geprüften PR-Stand identisch.

Die CI gibt ihren bestehenden Übernahmenachweis jetzt an den Abbild-Publisher weiter. Nur bei einem Push-Aufruf mit diesem Nachweis überspringt der Prüfschritt die Wiederholung und vermerkt das in der Laufzusammenfassung. Manuelle Läufe und Pushes ohne passenden Nachweis prüfen unverändert vollständig. Der Schrittname bleibt erhalten, damit der Veröffentlichungsnachweis für `deploy-existing` gültig bleibt; Abbild-Bau und -Prüfung vor dem Push laufen immer.

Die Workflowtests liefen unter Windows und im Linux-Container (Node 24.22.3); der neue Shelltest belegt, dass mit Nachweis kein Prüfbefehl startet und ohne Nachweis sofort `npm ci` folgt.

## 2026-12-04 - Juna - Vinted-Erstellungsnummer nach dem Speichern übernehmen

Bei Auftrag 97 hatte das Vinted-Formular die neue Artikelnummer vor der Weiterleitung zum eigenen Profil hinterlegt. Flipbase las bisher nur die HTTP-Antwort. Beim Relist berücksichtigt der Worker jetzt auch die frische Formularquittung und prüft das eigene Konto, den gespeicherten Artikel, seine Fotos und den Aktivstatus. Fehlt ein eindeutiger Beleg, zeigt Flipbase während des zugehörigen Kontoabrufs „Veröffentlichung wird geprüft“ an.

## 2026-12-04 - Juna - Vinted-Guthaben auszahlen über Vinteds eigene Seite

Bei einem verbundenen Cloud-Konto mit verfügbarem Guthaben und hinterlegtem Bankkonto steht unter dem Geldbeutel jetzt „Auszahlen“. Der Knopf öffnet dasselbe Vinted-Fenster wie die Anmeldung, springt nach dem Öffnen aber direkt auf `https://www.vinted.de/wallet/payouts/new`. Betrag, Inhaberprüfung und eine mögliche Freigabe in der Vinted-App bestätigt der Nutzer dort selbst; Flipbase schickt keine Auszahlung ab. „Fertig“ schließt die Sitzung und startet einen Kontoabgleich, der den Geldbeutel neu einliest.

Das Ziel ist ein fester Name (`wallet_payout`), keine freie Adresse. Es bleibt im Worker beim verbundenen Dialog und gelangt nicht in den gespeicherten Auftrag; deshalb ist keine Datenbankänderung nötig. Scheitert nur der Seitenwechsel, bleibt die Sitzung auf der Vinted-Startseite nutzbar. Ein älterer Worker ignoriert das Ziel und öffnet die normale Sitzung. Umgesetzt ist damit Stufe 2a aus `docs/implementation/vinted-wallet-balance-plan.md`; die direkte Auszahlung aus Flipbase (2b) und lokale Konten bleiben offen.

## 2026-12-04 - Juna - KI-Verbrauch und Textvorschläge im Relist prüfen

Der öffentliche Einstieg für die Inserate-KI fehlte nach dem Web-Release. Bereits die Browser-Vorabfrage scheiterte mit HTTP 500, bevor die Funktion den Verbrauch lesen oder einen Vorschlag erstellen konnte. Die Betriebsanleitung enthält jetzt die öffentliche Funktionsprüfung für beide KI-Endpunkte.

Beim Schließen des Verbrauchsdialogs starteten zwei Einblendeffekte des darunterliegenden Relist-Editors erneut. Die Einblendung beginnt jetzt beim Einfügen eines Dialogs. Der Browsertest prüft den Rückfokus und den Erhalt eines geänderten Titels bei Touchbedienung und beim Schließen mit Escape.

## 2026-12-04 - Juna - Breite und Länge bei Vinted-Relists erkennen

Das Vinted-Formular für Pullover verwendete neue Feldnamen für Breite und Länge. Selbst leere, freiwillige Maßfelder stoppten den Relist bei der Vorbereitung. Flipbase erkennt beide Namensvarianten für alle Kategorien, liest vorhandene Maße mit und prüft sie vor dem Löschen des Originals sowie beim Bestätigen des neuen Inserats. Der Browsertest bildet den gemeldeten Pullover mit drei Fotos und hinterlegten Hintergründen nach.

Bei der Freigabe fiel ein bestehender Test für den Fehlerschritt beim Profilabruf auf. Eine parallele Anfrage konnte die nach Aufrufreihenfolge vorbereitete Statusantwort verbrauchen. Der Test ordnet die Antworten nun den beiden Sync-Endpunkten zu. Die zusätzliche Anfrage hat den CI-Fehler lokal reproduziert und mit der Korrektur bestanden.

## 2026-12-04 - Juna - KI-Vorschläge und Monatskontingent für Vinted-Inserate

Neue Inserate und Entwürfe erhalten Vorschläge aus bis zu fünf Originalfotos. Beim Relisten kann der vorhandene Text umformuliert werden. Vorschläge werden im Editor geprüft und übernommen. Fehlgeschlagene Serienfotos lassen sich einzeln wiederholen.

Flipbase reserviert vor jedem neuen OpenAI-Aufruf für diese Aktionen persönliche Beta-Credits und erfasst die zurückgemeldeten Tokens, die Anfragekennung und die geschätzten USD-Kosten. Der Editor zeigt Monatsverbrauch und die geschätzten Kosten je Aktion. Die Schritte einer Fotoserie werden zusammengezählt. Frühere Bildaufrufe ohne Verbrauchsdaten bleiben unbeziffert.

## 2026-12-04 - Juna - Vinted-Geldbeutel je Konto anzeigen

Wer mehrere Vinted-Konten pflegt, sieht in der Vinted-Übersicht jetzt je Konto das verfügbare Guthaben und den ausstehenden Betrag, bei mehreren Konten zusätzlich die Summe. Grundlage ist eine Live-Messung am eigenen Konto: Vinteds Geldbeutelseite liest beide Beträge aus `GET /api/v2/wallet/invoices/current`.

Der Cloud-Abgleich liest diesen Stand als letzten Abruf und speichert nur Beträge in Cent, Währung und Bankkontohinweis in der neuen Tabelle `marketplace_wallet_balances`, nie Buchungen oder Bankdaten. Der Geldbeutel ist bewusst kein Abrufbereich: Ein abgelehnter Geldbeutelabruf pausiert keinen Zeitplan und bricht keinen Abgleich ab; der letzte Stand bleibt stehen. Lokale Konten (Erweiterung) und der Auszahlen-Knopf folgen getrennt. Plan, Messbefund und unabhängige Gegenprüfung stehen in `docs/implementation/vinted-wallet-balance-plan.md`.

## 2026-12-04 - Juna - Relist bei verlorener Vinted-Speicherantwort bestätigen

Ein aktives Inserat blieb nach dem Relisten mit „Ergebnis unklar“ im Kleiderschrank. Die Antwort mit der neuen Artikelnummer fehlte. Nach Freigabe wurde die bereits eingelesene Anzeige der ursprünglichen Karte zugeordnet.

Für diesen Fall übermittelt der Cloud-Worker die geordneten Vinted-Kennungen der gerade hochgeladenen Fotos. Ein vollständiger Kontoabruf kann die ursprüngliche Karte mit dem neuen aktiven Inserat zusammenführen, wenn die Bilder und Artikeldaten passen. Zwei passende Anzeigen sperren die automatische Zuordnung auch für spätere Abrufe. Der Abgleich löst ausschließlich einen Leseauftrag aus.

## 2026-12-04 - Juna - Aktionsstatus beim Relisten und Kartenbreite im Kleiderschrank

Beim betroffenen Relist lief die Flipbase-Anmeldung während der Wartezeit ab. Der Browser fragte mit dem alten Token weiter. Der Server konnte das Inserat später einlesen, die Oberfläche legte aber keinen Relist-Auftrag an. Bei einer abgewiesenen Statusabfrage verwendet sie jetzt die erneuerte Sitzung desselben Nutzers und liest denselben Auftrag erneut.

Die Mindestbreite der Karten ab Tabletgröße steigt von 224 auf 248 Pixel. Der Browsertest prüft die sechs Aktionen in einer Zeile und den Artikelrabatt in beiden Einzelkonten sowie in „Alle Konten“.

Die Datenmigration übernimmt frühere Favoriten-, Verhandlungs- und Kaufnachrichtenregeln für den jeweiligen Arbeitsbereich. Bei mehreren aktiven Vorlagen übernimmt sie je Automatisierung die jüngste aktive. Bereits gemeinsam gespeicherte Einstellungen bleiben maßgeblich. Alle dafür freigegebenen Konten verwenden die Regel, auch später hinzugefügte. Im gemeldeten Arbeitsbereich wurde die Favoritenregel über die Oberfläche gespeichert und auf allen drei Konten bestätigt.

Vinted-Benachrichtigungen werden einmal je Arbeitsbereich eingestellt, auch vor dem ersten Konto. Die Kontodialoge bearbeiten dieselbe Auswahl. Bei unterschiedlichen bisherigen Filtern bleibt eine ausgeschaltete Kategorie für alle Konten aus. Beim erneuten Aktivieren beginnt die Erfassung je Konto mit der passenden Zeitgrenze bzw. Favoritenbasis.

## 2026-12-03 - Juna - Responsive Breiten für Kleiderschrank und Feeds

Normal ist etwas breiter, die volle Breite hat mehr Platz am Rand. Die frühere Wahl „Schmal“ fällt auf Normal zurück. Im Kleiderschrank kommen bei ausreichend Platz Spalten statt übergroßer Karten hinzu. Mehrere persönliche Vinted-Feeds ordnen sich in jeder Layoutbreite nebeneinander oder untereinander an. Die Einzelansicht und der separate Widescreen-Modus bleiben verfügbar.

## 2026-12-03 - Juna - Aktionsleiste seitlich öffnen

„Laufende Aktionen“ schiebt sich von rechts ins Fenster. Die rechte Außenkante endet bündig ohne Rundung, links bleibt sie abgerundet. Bei reduzierter Bewegung öffnet die Leiste ohne Schiebeeffekt. Andere Dialoge und Drawer behalten ihr bisheriges Verhalten.

## 2026-12-03 - Juna - Vinted-Feeds prüfen geänderte Artikel erneut

**Anlass:** Im Feed „Fleecejacke TNF“ (Fleecejacken, The North Face, bis 30 €, XXL) fehlte eine rote Fleecejacke (Vinted-Artikel 11076577840, XXL, 28,90 €). Die lesende Prüfung auf dem Server am Abend zeigte einen gesunden Abruf: 6 Stunden, rund 6.000 Zyklen, längste Pause 18 Sekunden, ein einzelner Netzwerkfehler. Der Dienst hatte den Artikel um 21:27 Uhr gesehen, aber nicht in den Feed übernommen. Welche Angabe beim ersten Abruf abwich, war nicht mehr feststellbar. Nebenbefund: Das Sniper-Abbild aus PR #768 wurde nie ausgeliefert, weil der Master-Lauf an einem Verbindungsabbruch zu `ghcr.io` scheiterte; produktiv läuft weiter das Abbild vom 27.11.

**Ursache:** Über einen Artikel wurde nur beim ersten Fund entschieden. Der Dienst schickte nur Artikel, die im vorigen Abruf nicht auf der Seite standen, und speicherte mit `ignoreDuplicates`. Eine unpassende Karte löscht die Bereinigung nach 15 Minuten, danach sperrt `ignore_expired_sniper_listing` die Nummer drei Tage. Änderte der Verkäufer später Preis oder Größe, erreichte der Artikel nie einen Feed.

**Änderung:** Der Dienst merkt sich je Quelle Titel, Preis, Marke, Größe und Zustand aus dem letzten bestätigten Abruf und meldet Abweichungen an die neue Funktion `refresh_changed_sniper_listings`. Sie aktualisiert eine noch gespeicherte Karte oder stellt eine bereits bereinigte aus der gemerkten Kennung wieder her, ergänzt die Quellzuordnung und setzt `first_seen_at` neu. Der Artikel steht dadurch oben im Feed und kommt über das vorhandene Nachladen auch in offene Feeds. Bilder, Verkäuferangaben und der Kaufstatus lösen kein neues Einreihen aus. Gescheiterte Meldungen werden im nächsten Abruf wiederholt. Grenzen: Verglichen wird nur, solange der Artikel auf den abgerufenen Seiten steht (in der Fleecekategorie rund 20 Minuten), und nach einem Dienstneustart erst ab dem zweiten Abruf.

**Prüfung:** Siehe PR.

## 2026-12-03 - Juna - Eindeutige Vinted-Kategorie-IDs beim Katalogabgleich umstellen

Der zentrale Katalog vergleicht vollständige Kategoriepfade vor dem Ersetzen. Eindeutige ID-Wechsel übernehmen Entwürfe, Vorlagen, lokale Inseratdaten und aktive Feed-Quellen; mehrdeutige Wechsel bleiben in der Katalogverwaltung zur Prüfung. Vinteds ursprünglich gelesene ID und bestehende Auftragsaufnahmen bleiben erhalten.

## 2026-12-03 - Juna - Schal-Entwürfe dem Kategoriebaum des Vinted-Kontos zuordnen

Auftrag 92 für Entwurf 57 brach um 13:02 Uhr MEZ vor dem ersten Foto-Upload ab. Der Editor bot „Modeaccessoires > Tücher & Schals“ mit separater Zielgruppe an. Im leeren Verkaufsformular des Zielkontos ließ sich „Damen > Accessoires > Tücher & Schals“ auswählen. Anschließend zeigte Vinted Marke, Zustand, Farbe und Material an.

Der Worker verwendet den gemeinsamen Schal-Eintrag, wenn das Verkaufsformular ihn anbietet. Andernfalls liest er anhand der gespeicherten Zielgruppe den eindeutigen Damen- oder Herrenpfad und verwendet die Kennungen des Formulars für die Vorbereitung und die Kontrolle nach dem Speichern. Der Browsertest deckt beide Pfade mit simuliertem Upload und Rücklesen ab. Gegen den bisherigen Worker brach derselbe Test bei der Kategorieauswahl ab.

## 2026-12-02 - Juna - Sniper-Neustarts behoben, Neustart-Nachladung ergänzt und 5-Mio.-Altersgrenze durch Positionsfilter ersetzt

Die Auswertung der Server- und Kernel-Protokolle von `flipbase-sniper` zeigte 28 Container-Neustarts durch OOM-Kills hochgewachsener Chrome-Renderer (bis 1,14 GB bei 150 Abrufen pro Tab), ständiges CDP-Neuverbinden nach jedem Zyklus (`connectOverCDP`-Timeouts), ein zu enges 2-Sekunden-Aufräumlimit selbst nach erfolgreichen Abrufen sowie anschließende 30-Sekunden-Strafpausen je Quelle. `ChromeVintedBrowser` hält seine CDP-Steuerverbindung jetzt über Zyklen hinweg offen, nutzt 5 Sekunden Aufräumfrist, toleriert einen einzelnen transienten Verbindungsfehler, wechselt Tabs standardmäßig nach 40 statt 150 Abrufen und wirft bei ausstehendem Neustart `BrowserRestartPendingError`, sodass `QueryScheduler` und die Hauptschleife keine 30-Sekunden-Pausen mehr in die Datenbank schreiben; der Watchdog prüft alle 2 statt 15 Sekunden. Gleichzeitig entfällt die starre 5-Mio.-Artikelnummer-Altersgrenze in `scheduler.ts` und `complete_sniper_search_filter_run`: Neu auftauchende Artikel oberhalb des letzten bekannten Eintrags (auch spät veröffentlichte Entwürfe mit älterer ID) werden übernommen, bloße Nachrücker am unteren Seitenende dagegen verworfen. Die zuletzt abgerufenen Artikelnummern einer Quelle werden über `sniper_queries.last_source_external_ids` (Migration `20261202172500_sniper_persistent_checkpoint_and_position_filter.sql`) über Neustarts hinweg gespeichert, sodass nach einem Neustart sofort fehlende Seiten nachgeladen werden.

## 2026-12-02 - Juna - TNF-Feed mit Vintz verglichen und nächtliche Trefferlücke geprüft

Vintz meldete eine Fleecejacke rund 20 Sekunden vor Flipbase und entfernte die Vorschau wieder. Flipbase erfasste den Artikel in Größe M. Für den geprüften XXL-Feed kam im Messfenster kein neuer bestätigter Treffer hinzu. Die frühere Lücke um Mitternacht ließ sich zeitlich eingrenzen. Der [Messbericht zum TNF-Feed](research/2026-12-02-vinted-tnf-feed-comparison.md) enthält die Artikelzuordnung, die Abrufzeiten und die offenen Fragen zur Altersprüfung und zur Vintz-Quelle.

## 2026-12-02 - Juna - „Jetzt veröffentlichen“ meldet fehlende Angaben und Accessoire-Felder zurückholen

**Anlass:** „Jetzt veröffentlichen“ wirkte im Vinted-Inserateditor wirkungslos. Ein angefangener, nie gesicherter Fix vom 16.11.2026 (Arbeitsordner `flipbase-publish-fix`) lag 184 Commits hinter `master`; beide Ursachen bestanden dort weiterhin. Die Änderungen auf den neuen Zweig `juna/vinted-publish-button-feedback` vom aktuellen `origin/master` übernommen. Der alte Ordner bleibt unverändert.

**Ursachen und Änderungen:** Beim normalen Erstellen brach der Knopf bei fehlenden Angaben ohne Meldung ab, sichtbar war nur ein Feldfehler, falls das Feld überhaupt angezeigt wurde. Ist kein Feld sichtbar markiert, erscheint jetzt die erste fehlende Angabe (oder „Wähle eine Vinted-Kategorie aus.“) als Meldung; am Feld sichtbare Fehler werden nicht doppelt angezeigt. Ein gescheitertes Speichern vor dem Auftrag meldet sich ebenfalls. Der neue Kategorie-Korrekturweg von `master` bleibt erhalten. Zweitens hatte der Katalogabgleich vom 14.11.2026 bei 20 Modeaccessoire-Kategorien Zielgruppe, Zustand und Material verloren, ohne Zustand war keine Veröffentlichung möglich. Migration `20261202161629_vinted_accessory_category_fields` ergänzt nur fehlende Felder; `marketplace_save_vinted_listing_category_fields` verwirft künftig eine Antwort ohne Zustand, wenn vollständige Felder vorliegen. Terminplanung: Uhrzeit als Zeitfeld, Termin vorbelegt, Zeitzone folgt dem Gerät; die Auswahl von Zeitzone, Vorkommen bei der Zeitumstellung und Verspätungsregel sowie der Erklärtext entfallen.

**Prüfung:** Neuer Komponententest zuerst gegen den `master`-Stand rot (keine Meldung), danach grün. Der erste PR-Lauf scheiterte im Browserfall „Größerer alter Entwurf“, weil der Fotofehler doppelt erschien; daraufhin erscheint die Meldung nur ohne sichtbar markiertes Feld, mit eigenem Gegentest. Die CI-Browserauswahl (changed-ui, ui, ui-layout) lokal gegen einen ruhenden Entwicklungsserver: 83 Fälle bestanden. Vollständige SQL-Suite auf eigener lokaler Datenbank: 157 Dateien, 6019 Fälle bestanden. Weitere Nachweise im PR.

## 2026-12-02 - Juna - Gespeicherte Fotos beim Zuschneiden am HTTP-Cache vorbei laden

Beim Zuschneiden bereits gespeicherter Fotos (etwa aus Vinted-Entwürfen oder dem Artikelstamm) konnte der Zuschnitt-Dialog mit „Das Bild konnte nicht geladen werden. Bitte wähle eine andere Bilddatei.“ abbrechen: Die Vorschau hatte die signierte Storage-Adresse zuvor über `<img>` ohne `Origin`-Header und damit ohne CORS-Header in den Browser-Cache gelegt, woraufhin `ngx-image-cropper` beim anschließenden `fetch` einen Cache-CORS-Fehler erhielt. `ImageCropperModalComponent` lädt externe `http(s)://`-Bildadressen jetzt vorab mit `credentials: 'omit'` und `cache: 'no-store'` als Datei nach, zeigt währenddessen einen Ladehinweis, bricht veraltete Abrufe sauber ab und behält `sourceUrl`/`sourceFile` unverändert bei, damit bereits gespeicherte Originale nicht unnötig neu hochgeladen werden.

## 2026-12-01 - Juna - Direkte Bildaktionen, kompakte Zieh-Vorschau und zufällige Vinted-Dateinamen

Die Fotogalerie im Editor zeigt beim Überfahren oder Fokussieren eines Bilds direkt oben rechts kompakte Symbole für Zuschneiden, Löschen und Verschieben. Beim Ziehen erscheint jetzt eine kompakte, abgerundete Vorschaukachel mit deutlichem Rahmen und sichtbarer Ziel-Markierung statt einer unbeschnittenen Großkopie. Im Vinted-Bereich (Entwürfe, neues Inserat, Relisting, Vorlage und Inseratbearbeitung) entfällt das separate „Bilddetails“-Fenster. Beim Hochladen zu Vinted erzeugt der Worker für jedes Foto und jeden Vorgang automatisch einen frischen, zufälligen 16-stelligen Ziffern-Dateinamen passend zum Bildformat, sodass keine ursprünglichen Bildnamen übermittelt oder wiederholt werden.

## 2026-12-01 - Juna - Kleiderschrank in „Alle Konten“ sofort aus dem Einstiegscache anzeigen

Der Einstiegscache für „Alle Konten“ (`VintedListFirstPages`) bleibt über Bereichswechsel und Abrufe hinweg erhalten, statt nach 60 Sekunden oder einer neuen Synchronisierungszeit verworfen zu werden, und wird beim Verlassen des Vinted-Bereichs nicht mehr geleert. Bei Abmeldung, Nutzerwechsel, fehlenden Rechten oder Löschungen wird er weiterhin geleert. Zudem lädt der Vinted-Arbeitsbereich den kombinierten Kleiderschrank in „Alle Konten“ bereits im Hintergrund vor (mit Bündelung paralleler Anfragen), sodass der Wechsel in den Kleiderschrank wie beim Einzelkonto ohne „Artikel werden geladen …“ sofort den letzten Stand zeigt.

## 2026-12-01 - Juna - Bildsprung und Flackern im Vinted-Kleiderschrank beheben

In der Ansicht „Alle Konten“ wartet der Kleiderschrank beim ersten Laden wieder auf die Zuordnung der gesicherten Originalfotos, statt vorab kurz die beim Relisting veränderten Vinted-Bilder einzublenden und danach zurückzuwechseln. `VintedListingOriginalPhotoService` behält signierte Originalfoto-Adressen für 45 Minuten stabil, bündelt parallele Anfragen und leert den Cache bei Abmeldung oder Nutzerwechsel, damit Hintergrundabgleiche und Seitenwechsel keine neuen Bildadressen und kein Bildflackern auslösen. Ohne aktive Relisting-Pläne löst der 5-Sekunden-Takt keine unnötigen Plan-Aktualisierungen mehr aus.

## 2026-12-01 - Juna - Glatten Stoff im Relist-Titelbild zuverlässig zuordnen

Beim beigen Nike-Pullover hatte die Modellantwort für den neuen Teppich kaum wiedererkennbare Merkmale in der unteren Hälfte. Die bisherige Prüfung brach deshalb ab, obwohl die Modellantwort den Pullover fast an derselben Stelle zeigte. Mit dem Originalfoto und den beiden echten Modellantworten ließ sich der Abbruch lokal wiederholen.

Wenn sich die Szene präzise ausrichten lässt und die ermittelte Verschiebung am Artikel sehr klein ist, prüft Flipbase die beiden getrennt ermittelten Konturen in engen Suchbereichen. Ein deutlich verschobener Ärmel führt weiterhin zum Abbruch. Die Vorschau verwendet die Pixel des Originalfotos für den Pullover.

## 2026-12-01 - Juna - KI-Hintergründe beim Vinted-Relisting übernehmen

Der Kleiderschrank und das Vinted-Bearbeitungsformular können dasselbe Foto als JPEG und WebP liefern. Beim Relisting mit KI-Hintergrund lädt Flipbase in diesem Fall die zuvor bearbeitete Bildversion, wenn beide Adressen am selben Platz eindeutig zum selben Foto gehören. Vor dem Anlegen des Auftrags vergleicht Flipbase die Bildbytes erneut mit der beim Bearbeiten geprüften Quelle. Andere Fotos und veränderte Bilddateien lösen weiterhin einen Abbruch aus.
