# Originalfotos für Vinted-Inserate

Stand: 01.01.2027. Umsetzung: Juna.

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
erneute Komprimierung.

Beim Speichern wird der manuelle Zuschnitt zum neuen Original des Inserats.
Der Entwurf ersetzt das Foto nach erfolgreichem Upload und Revisionsprüfung.
Bei veröffentlichten Inseraten geschieht das erst nach der Bestätigung durch
Vinted. Ein bereits anderweitig geänderter Entwurf bleibt dabei erhalten.
Die neue Datei bekommt einen eigenen Speicherpfad, damit der Browser sofort
den aktuellen Stand lädt. Die Cloud-Wartung entfernt ersetzte Dateien erst,
wenn kein Entwurf, anderes Inserat oder offener Auftrag sie mehr braucht.
Es gibt keine Versionsauswahl oder Wiederherstellung des alten Ausschnitts.

Bei früheren Einträgen mit reinen Zuschnittdaten bereitet Flipbase die Ansicht
im Browser vor, bevor das Bild sichtbar wird. Das Öffnen schreibt keine Fotos.
Bereits fertig zugeschnittene Dateien erscheinen direkt und werden beim
erneuten Bearbeiten als Ausgangsbild verwendet.

Beim Beauftragen eines Relists wird die Quelle mit den aktuellen Bilddaten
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
der Anzeige. Spätere Relists verwenden den zuletzt gespeicherten Zuschnitt.

## Veröffentlichung

Ein Auftrag enthält einen unveränderlichen Bildsatz und getrennte Ausgabeoptionen.
Der Worker lädt die Originaldatei, prüft sie gegen den Auftrag und erzeugt die
Vinted-Ausgabe erst unmittelbar vor dem nativen Upload. Der Worker wendet
verbleibende Ausgabeoptionen an. Bei Altaufträgen können diese auch einen
Zuschnitt enthalten. Neue, fertig zugeschnittene Fotos werden kein zweites
Mal zugeschnitten. Ursprüngliche EXIF-Daten werden
nicht übernommen. Die Ausgabedatei bleibt im Arbeitsspeicher und wird weder als
neues Original hochgeladen noch zurück in den Flipbase-Bildsatz geschrieben.

Rahmen, Farbänderungen und Ausgabegröße ändern das gespeicherte Foto nicht.

### Optik beim Bearbeiten und Farbangleich

Der Reiter „Optik“ gilt auch für veröffentlichte Inserate. Beim Speichern entsteht
je betroffenem Foto eine fertige Ausgabe für Vinted (`edit_look`). Kommt ein neuer
Zuschnitt hinzu, wird er ohne Farben als neues Original abgelegt und mit der Ausgabe
verbunden (`edit_original_id`). Nach der Bestätigung durch Vinted hält
`saved_photo_options` die Einstellungen fest; die Ausgabedatei wird freigegeben.
Importierte Vinted-Fotos ohne eigenes Original bearbeitet der Worker beim Speichern.

## KI-Bilder

Das KI-Fotostudio steht beim Erstellen und beim Bearbeiten eines Inserats bereit.

- **KI-Studiolicht** kostet 10 Credits je Foto. Die Bild-KI entwirft nur die neue
  Beleuchtung. Flipbase misst daraus die Helligkeits- und Farbänderung und wendet sie
  im Browser auf das Originalfoto an. Form, Schrift und Muster des Artikels stammen
  deshalb immer aus dem Original. Ein Referenzfoto ist freiwillig; ohne Auswahl gibt
  das erste Ergebnis das Licht der übrigen Fotos vor.
- **KI-Hintergrund** und **KI-Studiolicht** ersetzen das jeweilige Foto.
  Beim Hintergrundwechsel zeigt „KI-Ergebnis“ standardmäßig das vollständige
  generierte Bild. Hier können auch kleine Details wie Etiketten abweichen.
  „Originalgetreu“ setzt die Originalpixel des Artikels in den neuen Hintergrund
  ein. Die Wahl gilt für die gesamte Vorschau einschließlich der ausgewählten
  Serienfotos. Der Wechsel löst keinen weiteren KI-Aufruf aus. In der Mediathek
  landet automatisch das KI-Ergebnis, im Inserat die übernommene Variante.
  Jedes zur Bearbeitung ausgewählte Foto kostet 20 Credits, auch bei einem
  Cachetreffer oder wenn kein Hintergrund erkennbar ist. Eine vorab abgewählte
  Aufnahme kostet nichts. Die Erkennung bucht den vollen Preis einmal. Die
  zugehörige Szene wird unter derselben Serienkennung mit 0 Credits erfasst.
  Bedeckt der erkannte Artikel mindestens 95 Prozent des Fotos, überspringt
  Flipbase das Foto und behält das Original. Die Serie nutzt das erste geeignete
  Foto als Vorlage. Bei einem erneuten Versuch bleiben übersprungene Fotos außen vor.
- Ein **KI-Tragebild** kommt als zusätzliches Foto hinzu, höchstens bis zu 20 Fotos.

Jedes fertige KI-Bild liegt sofort in der Mediathek. Wer das Studio mit einem offenen
Ergebnis verlässt, wird vorher gefragt.

Ein zusätzliches Foto trägt bis zum Speichern einen Schlüssel `added:<uuid>`. Bei
Flipbase-Inseraten wird es beim Speichern als Bild des Entwurfs reserviert und steht mit
seiner Kennung `fb:<id>` in `desired`. Bei Inseraten, deren Fotos nur bei Vinted liegen,
verweist `assets` auf eine fertige JPEG-Datei im privaten Bereich
`marketplace-listing-backgrounds`. Zuschnitt und Farben sind darin schon enthalten.

## Zugriff und Nachweise

Nur der Auftragsweg darf Originalzuordnungen anlegen und bestätigte Ersetzungen
übernehmen. Der Lesezugriff prüft Arbeitsbereich und Kontobindung.
Private Dateien werden mit befristeten URLs geladen. Ein Fehler
beim Laden einer bekannten Originaldatei ersetzt sie nicht stillschweigend durch
ein bearbeitetes Anbieterbild.

Die Migration wurde aus zwei isolierten Schemakopien desselben vollständigen
Ausgangsmigrationsstands erzeugt; nur die beauftragten Fotodefinitionen wurden
auf die Arbeitskopie angewendet. Der zusätzliche
automatisch erzeugte Rechteabgleich berücksichtigt die beim Anlegen einer
Tabelle wirksamen Supabase-Standardrechte. Die vollständige Migration wurde
anschließend transaktional auf eine frische Ausgangskopie angewendet.

Regressionen prüfen den Austausch der Datei nach dem Zuschneiden, getrennte
Ausgabeparameter, metadatenfreie JPEG-Ausgabe, identische Ergebnisse wiederholter
Verarbeitung derselben Quelle, Originalgalerien und erneutes Relisten. Native
Browserfälle verwenden synthetische Anbieterformulare; echte Inserate wurden
dafür weder gelöscht noch veröffentlicht.
