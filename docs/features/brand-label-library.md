# Marken-, Label- und Größenreferenzen

Stand: 08.10.2026. Assistent: Juna.

Unter `/tools/brand-labels` vergleichen Nutzer veröffentlichte Bekleidungslabels.
`/tools/brand-labels/sizes` zeigt quellengebundene Größenreferenzen für Hosen,
Oberteile, Schuhe und weitere Kleidung. Die Sammlung enthält keine erfundenen
Markenbelege oder pauschalen Größenumrechnungen. Sie liefert Vergleichsmaterial,
kein automatisches Echtheitsurteil.

Plattformbetreiber pflegen globale Referenzmarken und Linien, Bilder mit
Bildrechten, Labels und Größentabellen unter `/tools/brand-labels/admin`.
Workspace-Stammdaten bleiben getrennt. Die Redaktion öffnet den Leserzugang
nach einer gültigen Label- oder Größenveröffentlichung ausdrücklich.
Leser benötigen einen gültigen Workspacezugang.

Die Schemata `430` bis `440` sind registriert; die erzeugte Migration enthält
Startzeilen und eingeschränkte Rollenrechte. Die API-Typen stammen aus der
frisch migrierten lokalen Supabase. Der CLI-Abgleich allein erfasst weder
Startzeilen noch sämtliche geerbten Supabase-Rechte. Der tatsächliche
Migrationspfad wird zusätzlich über
`supabase/tests/reference-library-permissions.test.sql` geprüft.

Die Edge Function `brand-label-media` muss vor der Leserfreigabe mit den
übrigen Funktionsordnern bereitgestellt werden, siehe
[Deployment](../../deploy/README.md). Bilder bleiben privat. Der Endpunkt prüft
die aktuelle Anmeldung und Freigabe und erstellt Links mit 60 Sekunden Laufzeit.
Browser erhalten keine direkte Storage-Lesepolicy.

Redaktionelle Inhalte und Bilder werden über die Oberfläche eingepflegt.

## Leseransichten

Die Lazy-Routen sind an Tools und Hauptnavigation angebunden. Die Labelgalerie
verwendet dynamische Referenzmarken, URL-Filter für Suchtext, Marke, Labelart und
Jahrzehnt sowie versionierte Pagination. Der Rückweg vom Detail erhält die Filter.
Detailseiten zeigen private Referenzbilder mit Vergrößerung, Bildnachweise,
Datierungen, Merkmale, Prüfhilfen, Grenzen und Quellen. Datierungen und Prüfhilfen
verweisen unmittelbar auf ihre hinterlegten Quellen.

Die Größenansicht filtert nach Marke, Kategorie, Zielgruppe und Suchtext.
Tabellen benennen Maßart, Einheiten und Quelle ausdrücklich. Breite Tabellen
sind auch per Tastatur erreichbar. Neue Entwürfe ersetzen veröffentlichte
Tabellenwerte erst nach erneuter Veröffentlichung.

Nutzer-, Rollen- und Workspacewechsel entfernen alte Inhalte und Bildlinks
sofort. Verspätete Antworten überschreiben keinen neuen Kontext. Bildlinks
werden über den authentifizierten Medien-Endpunkt erneuert; direkte
Storage-Signierung mit selbst gewählter Laufzeit ist ausgeschlossen.
Widerrufene Bildrechte entfernen die betroffenen Labels aus der Leseransicht.

Der Chromium-Test `e2e/brand-label-library.spec.ts` verwendet reale lokale
Anmeldung, Datenbank und Medienverarbeitung mit synthetischen Referenzen.
Er prüft Veröffentlichung, Leseröffnung, Bildanzeige, Filter, mobile AXE-Prüfung
und Bildwiderruf. Er ersetzt keine redaktionelle Prüfung tatsächlicher Markenbelege.

## Redaktion

Nur Plattformbetreiber verwenden die geschützten Redaktionsrouten:

- `/tools/brand-labels/admin`: Labelsuche, Statusfilter, Neuanlage und Leseröffnung.
- `/tools/brand-labels/admin/brands`: Referenzmarken und Markenlinien einschließlich Archiv/Wiederherstellung.
- `/tools/brand-labels/admin/images`: Upload, Bildnachweis, erlaubte Verwendung und Widerruf.
- `/tools/brand-labels/admin/labels/:id`: Inhalte, Quellen, Datierungen, Prüfhilfen, Grenzen, Verweise und Bildreihenfolge.
- `/tools/brand-labels/admin/sizes`: Größentabellen mit getrenntem Entwurf und veröffentlichtem Stand.

Labels durchlaufen Entwurf, Prüfung und Veröffentlichung. Veröffentlichte
Revisionen bleiben unveränderlich. Die Redaktion kann Bearbeitungen verwerfen,
Referenzen archivieren und wiederherstellen. Marken-/Linienumbenennungen ändern
bereits veröffentlichte Labeltexte nicht rückwirkend.

Schreibaktionen prüfen Rolle, Versionsnummer und Vorgangskennung in der
Datenbank. Eine unklare Antwort wird nach ausdrücklicher Aktion mit demselben
unveränderlichen Auftrag wiederholt. Bestätigte Validierungsfehler geben die
erhaltenen Eingaben zur Korrektur frei. Versionskonflikte überschreiben keine
neueren Daten. Ungespeicherte Werte sind bei Navigation und Fensterschluss
geschützt; Rechteentzug und Kontextwechsel entfernen lokale private Inhalte.

Uploads akzeptieren JPEG, PNG und WebP bis 10 MB. Der Browser begrenzt die
Anzeige auf 1200 × 1200 Pixel. Der Server prüft die normalisierte PNG
einschließlich Prüfsummen und entpackter Scanlines und entfernt Metadaten.
Originale und Anzeigen liegen privat. Ausschließlich die interne Medienaktion
darf den erfolgreichen Abschluss bestätigen.
