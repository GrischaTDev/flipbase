# Originalfotos für Vinted-Inserate

Stand: 22.12.2026. Umsetzung: Juna.

## Speicherung und Anzeige

Neue Fotos aus Dateiauswahl und Drag-and-drop im Inseratseditor werden vor
der Vorschau und dem Upload im Browser verarbeitet. Die längste Seite wird
auf höchstens 2.560 Pixel begrenzt. Flipbase berücksichtigt die Ausrichtung
und speichert bevorzugt WebP mit Qualität 0,88. Ohne WebP-Encoder bleiben
transparente Bilder als PNG erhalten, JPEG wird mit Qualität 0,9 kodiert.
Bei passender Auflösung bleibt die Eingabedatei erhalten, wenn die neue Datei
mindestens genauso groß wäre. Die Mediathek behält ihr Limit von 1.600 Pixeln.

Die so vorbereitete Datei ist das Original im privaten Bucket
`marketplace-listing-media`. Die Kameradatei wird nicht zusätzlich gespeichert.
Die 9-MB-Grenze für die Veröffentlichung gilt für das gespeicherte Original.
Bestandsbilder, Vorlagen und Mediathekfotos durchlaufen beim Übernehmen keine
erneute Komprimierung. Ein manueller Zuschnitt behält das gespeicherte Original
und speichert Ausschnitt und Drehung getrennt in `photo_options`. Die
Auflösung ist ebenfalls eine Ausgabeoption. Bearbeitete Vorschauen ersetzen
keine gespeicherten Originaldateien.

Beim Beauftragen eines Relists wird die Quelle mit den unveränderten Bilddaten
gesichert. Nach bestätigter Veröffentlichung wird auch die neue Vinted-Kennung
mit diesem Bildsatz verbunden. `marketplace_listing_photo_sources` hält diese
Zuordnung unabhängig von späteren Änderungen am Arbeitsentwurf fest. Die
Kontobindung berücksichtigt auch die externe Vinted-Kontokennung.

Kleiderschrank, Detailgalerie und Übersicht verwenden diese Originale, auch nach
einem neuen Anbieterimport. Ein weiterer Relist oder eine Vorlage lädt bevorzugt
diese Dateien. Früher bestätigte Aufträge werden beim ersten Abruf zugeordnet;
bei erstmals importierten Artikeln sind die verfügbaren Anbieterdateien die
früheste Quelle. Bereits früher verlorene Kameradateien lassen sich dadurch
nicht wiederherstellen.

Wurden Fotos einer bestehenden Anzeige über Flipbase entfernt oder umsortiert,
zeigen Kleiderschrank, Detailgalerie und Übersicht die bestätigte Bilderliste
der Anzeige. Gesicherte Originale bleiben für spätere Relists verfügbar.

## Veröffentlichung

Ein Auftrag enthält einen unveränderlichen Bildsatz und getrennte Ausgabeoptionen.
Der Worker lädt die Originaldatei, prüft sie gegen den Auftrag und erzeugt die
Vinted-Ausgabe erst unmittelbar vor dem nativen Upload. Zuschnitt, Vierteldrehung
und optionale Größenänderung werden gemeinsam auf die Originalquelle angewendet.
Es gibt genau eine abschließende JPEG-Kodierung; ursprüngliche EXIF-Daten werden
nicht übernommen. Die Ausgabedatei bleibt im Arbeitsspeicher und wird weder als
neues Original hochgeladen noch zurück in den Flipbase-Bildsatz geschrieben.

Beim nächsten Relist beginnt die Verarbeitung wieder mit dem Original. Spätere
Bildoptionen müssen dieselbe Trennung verwenden. Rahmen- oder KI-Funktionen sind
mit dieser Änderung nicht ergänzt worden.

## Zugriff und Nachweise

Nur der Auftragsweg darf Originalzuordnungen anlegen. Clients können diese weder
überschreiben noch löschen oder leeren. Der Lesezugriff prüft Arbeitsbereich und
Kontobindung; private Dateien werden mit befristeten URLs geladen. Ein Fehler
beim Laden einer bekannten Originaldatei ersetzt sie nicht stillschweigend durch
ein bearbeitetes Anbieterbild.

Die Migration wurde aus zwei isolierten Schemakopien desselben vollständigen
Ausgangsmigrationsstands erzeugt; nur die beauftragten Fotodefinitionen wurden
auf die Arbeitskopie angewendet. Der zusätzliche
automatisch erzeugte Rechteabgleich berücksichtigt die beim Anlegen einer
Tabelle wirksamen Supabase-Standardrechte. Die vollständige Migration wurde
anschließend transaktional auf eine frische Ausgangskopie angewendet.

Regressionen prüfen unveränderte Uploadquellen nach Zuschnitt, getrennte
Ausgabeparameter, metadatenfreie JPEG-Ausgabe, identische Ergebnisse wiederholter
Verarbeitung derselben Quelle, Originalgalerien und erneutes Relisten. Native
Browserfälle verwenden synthetische Anbieterformulare; echte Inserate wurden
dafür weder gelöscht noch veröffentlicht.
