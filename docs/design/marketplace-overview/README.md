# Marktplatzübersicht

[Listenansicht öffnen](index.html#liste) · [Rasteransicht öffnen](index.html#galerie)

Der klickbare Entwurf zeigt den Inhaltsbereich der Marktplatzseite mit fiktiven Konten und Artikeln. Die HTML-Datei lässt sich lokal im Browser öffnen. Globaler Header, Seitenmenü und Verwaltungsdialoge liegen außerhalb des Ausschnitts.

- **Konten und Inserate.** Jede Plattform hat ihren eigenen Tab. Die Kontozeilen zeigen Avatar, Verbindungsart und Kontostatus wie in der modernisierten Vinted-Ansicht. Das erste Konto ist aufgeklappt. Auch gespeicherte Artikel gesperrter Konten lassen sich als Vorlage öffnen. „Alle aktiven Inserate“ fasst die Artikel verwendbarer Konten einer Plattform zusammen.
- **Darstellung.** Rechts neben „Inserate“ schalten die Raster- und Listensymbole wie im Vinted-Kleiderschrank die Darstellung derselben Artikel um. Konto, Plattform und Auswahl bleiben dabei erhalten.
- **Angaben je Inserat.** Vinted zeigt vorhandene Marke, Größe, Zustand, Einstelldatum, Aufrufe und Favoriten wie im Kleiderschrank. eBay zeigt Angebotsart, verfügbare Menge, aktuelle Beobachter und Aufrufe der letzten 30 Tage. Liste und Raster nutzen dieselben Werte. Fehlende Angaben entfallen, gemeldete Nullwerte sind sichtbar. Alle Zahlen im Entwurf sind Beispieldaten.
- **Beispiel ausprobieren.** Bei Vinted die Fußballschuhe öffnen, den Papierflieger „Auch woanders anbieten“ wählen und als Ziel Kleinanzeigen mit „Nordstudio Lokal“ angeben. Zwei Beispielbilder, Beschreibung und 18 € sind übernommen. Eine Beispielkategorie und „Verhandlungsbasis“ wählen, dann die Vorschau prüfen. „Inserat erstellen“ öffnet eine leere Maske für die aktive Plattform. Beide Wege bieten ausschließlich verwendbare Zielkonten an.

## Umsetzungsstand

- [x] Sperrstatus in der produktiven Marktplatzübersicht und in beiden Zielkonto-Auswahlen vereinheitlichen. Gesperrte Konten als Quelle kennzeichnen und als Veröffentlichungsziel ausschließen.
- [x] Die zusätzlichen Inseratdaten aus Vinted-Kleiderschrank und eBay-Konto für die Marktplatzübersicht bereitstellen.
- [ ] Bei Kleinanzeigen später am echten Konto prüfen, welche zusätzlichen Artikeldetails und Kennzahlen zuverlässig verfügbar sind.
- [ ] Transfer aus einem vorhandenen Inserat im echten Ablauf prüfen. Originalbilder und Beschreibung übernehmen, Zielkategorien sowie Pflichtfelder vom Zielmarktplatz beziehen und Preisart und 18 € bis zur Bestätigung auf dem Zielkonto prüfen. Die Kategorien im Mockup sind Beispieldaten.
- [ ] eBay-Veröffentlichung aus Flipbase ausarbeiten. Die Zielauswahl im Entwurf veranschaulicht den gewünschten Ablauf. Der aktuelle Erstellen-Dialog verweist auf die fehlende Unterstützung.
- [ ] **Flipbase-Erweiterung öffentlich veröffentlichen.** Store-Eintrag, Paket und Freigabe vorbereiten. Anschließend auf einem zweiten Gerät die Erstinstallation und das Update über den Store testen. In Flipbase bei fehlender oder veralteter Erweiterung einen erreichbaren Installations- oder Updateweg anbieten.
- [x] Die übrigen bestehenden Aktionen einordnen, insbesondere Konto hinzufügen, Marktplätze verwalten, Suche, Mehrfachauswahl und den Transfer per Drag-and-drop.

Die Vorschau arbeitet vollständig lokal und sendet nichts an Marktplätze. Die Kleinanzeigen-Rückmeldung simuliert den beschriebenen Laptop ohne einsatzbereite Erweiterung.
