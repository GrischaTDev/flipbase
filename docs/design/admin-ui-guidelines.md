# Verbindliche Gestaltungsrichtlinie für Flipbase

Stand: 19.10.2026. Diese Fassung ersetzt widersprüchliche ältere Gestaltungsregeln. Sie gilt für die Verwaltungsoberfläche und ihre gemeinsamen Bausteine. Frühere Fassungen und Messungen stehen nur noch im Git-Verlauf.

## Grundlage und Rangfolge

1. Ausdrückliche aktuelle Nutzerentscheidungen.
2. Diese Richtlinie und der [Apple-Rollenvertrag](apple-ui-reference.md).
3. Gemeinsame Komponenten und zentrale Flipbase-Variablen.

Die Richtung ist Apple-orientiert. AppKit/macOS, UIKit/iPadOS und SwiftUI-Formularstile sind unterschiedliche Referenzen. Es gibt keinen nachgewiesenen allgemeinen Apple-Web-UI-Kit-Standard. Herkunft immer kennzeichnen: **A** dokumentierte Apple-Aussage, **K** konkretes Kit-Beispiel, **M** native Gerätemessung, **F** Flipbase-Webentscheidung. Siehe [Rollenvertrag](apple-ui-reference.md). Keine geschätzten Webmaße als Apple-Original ausgeben.

## Bestehende Anordnung erhalten

Designarbeiten ändern die Darstellung gemeinsamer Bausteine: Schrift, Farben, Konturen, Radien, Abstände und Zustände. Bestehende Spaltenzuordnung, Reihenfolge der Abschnitte und Funktionen bleiben erhalten. Eine Umordnung benötigt einen gesonderten Auftrag; eine allgemeine Apple-Empfehlung zur Gruppierung ist dafür keine Freigabe.

Im Produkteditor bleiben Eigenschaften auf Desktop in der rechten Spalte. Grunddaten, Bilder, Varianten und Suchmaschineneintrag bleiben in der Hauptspalte. Auf schmalen Ansichten gilt die vorhandene gestapelte Aufteilung. Vorher-/Nachhervergleiche zeigen alle betroffenen Abschnitte; Ausschnitte müssen ausdrücklich als Ausschnitte erkennbar sein.

**Freigegebene Ausnahme Finanzen:** Ausgaben, Steuer/DATEV einschließlich Bankabgleich und Auswertung dürfen nach dem ausdrücklichen Nutzerauftrag vom 19.10.2026 auch in ihrer Anordnung grundlegend überarbeitet werden. Diese Freigabe hebt die Layoutgrenze für andere Bereiche nicht auf.

## Gemeinsame Bausteine sind verbindlich

- Aktionen: `app-button`; Navigation als Link über dessen `link`/`href`, wenn sie wie ein Button dargestellt wird.
- Einfachauswahl in einer Knopfreihe (Sprache, Filter, Erstattungsart): `app-segmented-choice`; Ansichten mit eigener Inhaltsfläche: `app-segmented-tabs`.
- Eigene `<button>` außerhalb von `shared/` und Shop nur als freigegebene Spezialfläche mit `data-shared-ui-exception` (Arten in `scripts/check-admin-shared-ui.mjs`, z. B. `media-control`, `card-action`, `menu-item`).
- Text und längere Beschreibung: `app-text-field`; Zahl/Betrag: `app-number-input`; Suche: `app-custom-search-input`.
- Einfache Auswahl: `app-custom-select`; Kategoriebaum: `app-category-picker`; Marke: `app-brand-picker`; Vorschläge/Mehrfachwerte: `app-attribute-picker`.
- Beschriftung, Pflichtangabe, Hinweis und Fehler: `app-form-field`. Die Feldkomponenten verwenden ihn intern. Bei extern zusammengesetzten Feldern denselben Rahmen nutzen, ohne ein zweites Label zu erzeugen.
- Dialog: `app-modal-shell`, Bestätigungen: `app-confirm-dialog`; Tabellen mit gemeinsamen Tabellen-/Sortier-/Aktionsbausteinen entsprechend ihrer bestehenden Rolle; Inhaltsabschnitte: `app-card variant="section"`.

Normale Buttonicons werden über den vorhandenen `icon`-Eingang gesetzt. Kein SVG gemeinsam mit Text in den normalen Inhaltsbereich projizieren. Größere oder mehrteilige Inhalte benötigen eine ausdrücklich passende Rolle. Touch-Lösch-/Zusatzflächen erhalten im Feld den vollständig belegten Innenabstand; sie dürfen keinen Eingabetext überlagern.

Vor jeder neuen UI zunächst den vorhandenen Baustein und seine unterstützten Varianten prüfen. Fehlende wiederverwendbare Rolle dort ergänzen. Keine parallel gestalteten Standardbuttons, Inputs, Selects oder Modalrahmen pro Fachseite anlegen. Shared Components laden selbst keine neuen Fachdaten; bestehende historische Datenanbindungen werden durch Gestaltungsarbeit nicht erweitert.

**Erlaubte native Elemente:** Interna dieser Shared Components, technische versteckte Datei-Inputs, semantische Links im Fließtext, native Details/Summary und fachliche Spezialflächen wie Bildzuschnitt, Diagramm oder Drag-and-drop. Ein klickbarer Menüeintrag oder eine Bildfläche wird nicht allein wegen des HTML-Tags zu einem neuen Formularbutton. Ausnahmen müssen ihrer Funktion entsprechen; normale Aktionen nicht als Ausnahme tarnen. Bereits vorhandene Spezialflächen erhalten bei ihrer jeweiligen Migration einen eigenen überprüften gemeinsamen Baustein.

## Stilzuständigkeit: eine Quelle je Eigenschaft

- Farben, Fokus, Zustände und gemeinsame Controlmaße liegen in `src/styles/flipbase-theme.css`; die vorhandenen zentralen Controlregeln in `src/styles.css` wenden diese an.
- Layout und rollenbezogene Details stehen als Tailwind-Klassen im Template des zuständigen Shared Component.
- Fachseiten dürfen Platzierung, Breite, Raster und Abstände **um** einen Baustein steuern. Sie dürfen keine inneren Inputs/Buttons per Nachfahrenselektor, `::ng-deep`, Inline-Stil oder `!important` umgestalten.
- Keine allgemeinen `form input`-/`form label`-Regeln ergänzen. Keine zweite Stilregel über eine widersprüchliche alte Regel legen: Ursache entfernen oder in eine ausdrücklich benannte Rolle überführen.
- Eigene CSS-/SCSS-Dateien nur für technisch nötige Ausnahmen wie Popoverpositionierung, Scrollbars, Druck, komplexe Animationen oder vorhandene zentrale Rollen. Keine neue lokale Kopie der Formularoptik.
- Hell/Dunkel verwenden dieselben Rollen mit unterschiedlichen Farbwerten. Die gewählte App-Einstellung gilt auch dann, wenn das Betriebssystem das andere Farbschema nutzt.

## Aktuelle Formularmaße

Die folgenden Zahlen sind **F**, bewusst festgelegte Webmaße und keine universellen Apple-Originalmaße.

| Rolle                          | Maus/Desktop             | Touch                              |
| ------------------------------ | ------------------------ | ---------------------------------- |
| Standardfeld                   | mindestens 28px          | 40px sichtbar, 44px Touchfläche    |
| Eingabetext, Select-Auslöser   | 13px / 16px Zeile        | 16px / 20px Zeile                  |
| Feldlabel                      | 13px / 20px, Gewicht 500 | gleich                             |
| Label zum Feld                 | 6px                      | gleich                             |
| Felder einer Gruppe            | 16px                     | gleich                             |
| Abschnitte                     | 20px                     | gleich                             |
| Regulärer Innenabstand im Feld | 12px horizontal          | gleich; Icon-/Löschraum zusätzlich |
| Feldradius                     | 7px                      | gleich                             |
| Inhaltsbutton                  | 6px Radius, regulär 28px | 40px sichtbar, 44px Touchfläche    |
| Aktionsgruppe                  | 8px Abstand              | bei Bedarf umbrechen               |

Mehrzeilige Felder und Mehrfachwerte dürfen mit dem Inhalt wachsen. Größere ausdrücklich unterstützte Rollen für Anmeldung, Suche oder besondere Aktionen bleiben möglich. Tablets bekommen ihre Touchgrößen über den Eingabemodus, nicht durch versehentlich globale Desktopvergrößerung.

### Standardfelder und Aktionen auf Handy und Tablet (30.12.2026)

Bei primärer Touchbedienung sind normale einzeilige Text-, Zahlen- und Auswahlfelder sowie einzeilige Standardbuttons in Flipbase sichtbar 40 CSS-Pixel hoch. Oben und unten bleiben jeweils 2 transparente CSS-Pixel Teil des Bedienelements. So bleiben im Layout 44 CSS-Pixel für die Touchfläche reserviert. Benachbarte Aktionen trennt ein Abstand von 8 CSS-Pixeln. Eingaben und ausgewählte Feldwerte haben 16 CSS-Pixel Schriftgröße. Die Größe richtet sich auf Handy und Tablet nach der primären Eingabeart.

Das Maß gilt auch für Shop und Kasse, Reiter, Filter, Symbolbuttons, Kalender und die KI-Aktionen im Inserat. Bei geteilten Bedienelementen hat jede Aktion eine eigene Trefferfläche. Uploadflächen, mehrzeilige Textfelder und anklickbare Karten behalten ihre eigenen Maße.

Das Löschen einer Marke, Farbe oder eines Materials hat eine eigene Trefferfläche von mindestens 44 × 44 CSS-Pixeln innerhalb der Feldzeile. Die Fläche darf den Eingabetext nicht überdecken. Leere und gefüllte Felder bleiben gleich hoch, solange alle Werte und die Eingabe in eine Zeile passen. Zusätzliche Zeilen bei mehreren Werten, längeren Beschriftungen oder vergrößerter Schrift bekommen den benötigten Platz.

Für Trefferflächen empfiehlt [Apple](https://developer.apple.com/design/human-interface-guidelines/buttons) allgemein 44 × 44 pt. [Android](https://support.google.com/accessibility/android/answer/7101858?hl=de) empfiehlt 48 × 48 dp mit 8 dp Abstand. Im Web verlangt [WCAG 2.2 AA](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) grundsätzlich 24 × 24 CSS-Pixel mit definierten Ausnahmen. Flipbase orientiert sich für Standardfelder am erweiterten Ziel von [44 × 44 CSS-Pixeln](https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html). Die sichtbare Höhe ist eine eigene Entscheidung für Flipbase.

### Mobile Dialoge und Navigation (30.12.2026)

Unter 40 rem öffnet `app-modal-shell` lange Formulare, Bildauswahlen und mehrstufige Abläufe im Vollbild. Kleine Dialoge der Größe `sm` öffnen von unten. Für abweichende Inhalte legt `mobileLayout` die mobile Rolle fest. Kurze Eingaben und Filter verwenden `sheet`, Bestätigungen `center` und umfangreiche Inhalte `fullscreen`. Kopf und Aktionen behalten ihren Platz, der Inhalt scrollt. Bei Platzmangel dürfen die Aktionen umbrechen. Der seitliche Aktionsverlauf bleibt ein eigener Bereich.

Unter 48 rem hält `app-mobile-save-bar` auf langen Bearbeitungsseiten die vorhandene Speicheraktion beim Scrollen unter dem App-Kopf erreichbar. Aktionen einzelner Abschnitte bleiben ihrem Formular zugeordnet. In der unteren Schnellnavigation teilen sich Symbol und Beschriftung des aktiven Ziels eine gelbe Fläche mit dunkler Schrift.

## Schriftskala (13.12.2026)

Schriftgrößen der Verwaltung kommen aus der Skala in `src/styles.css` (`@theme`),
nicht aus freien Werten wie `text-[13px]`. Die Klassen setzen nur die Größe; die
Zeilenhöhe kommt wie bisher aus der Umgebung oder einem `leading-*`-Wert.

| Klasse                    | Größe | Verwendung                          |
| ------------------------- | ----- | ----------------------------------- |
| `text-badge`              | 9px   | Kennzeichen auf Bildern             |
| `text-micro`              | 10px  | sehr kleine Status- und Zusatzwerte |
| `text-caption`            | 11px  | Hilfs- und Metatexte                |
| `text-label`              | 12px  | kleine Beschriftungen               |
| `text-body`               | 13px  | Standardtext, Felder, Tabellen      |
| `text-title`              | 15px  | Abschnittsüberschriften             |
| `text-dialog-title`       | 17px  | Dialogtitel                         |
| `text-page-title-compact` | 26px  | Seitentitel im Standardkopf         |
| `text-page-title`         | 28px  | Seitentitel und große Kennzahlen    |

Seitentitel kommen aus `app-page-header`: `overview` für die Hauptbereiche mit
großem Symbol, sonst der Standardkopf. Überschriften und Beschriftungen stehen
nicht in Großbuchstaben und nicht gesperrt.

## Farbnamen (13.12.2026)

Komponenten verwenden keine Tailwind-Standardfarben wie `text-emerald-600` oder
`bg-slate-900`. Die Farben kommen aus `src/styles/flipbase-tailwind-tokens.css`:

| Präfix     | Wofür                                                                      |
| ---------- | -------------------------------------------------------------------------- |
| `fb-*`     | Verwaltung: Flächen, Text, Status (`fb-success`, `fb-critical`, `fb-info`) |
| `fb-scrim` | Abdunklung über Fotos und hinter Seitenleisten, mit Deckkraft (`/60`)      |
| `shop-*`   | öffentlicher Shop, dauerhaft hell                                          |
| `paper-*`  | Druck-, Beleg- und Etikettenansichten, unabhängig vom Design               |
| `media-*`  | Flächen über Kamerabild und Fotos                                          |

Die Farbwerte für Hell und Dunkel stehen einmal in
`src/styles/flipbase-color-palette.css` und gelten in der App, auf den Seiten vor
der Anmeldung und im Startbildschirm gleich. Keine eigenen Werte je Bereich.

Offen sind noch wenige Farben mit eigener Bedeutung (Himmelblau, Türkis,
Violett, Grau); sie bekommen in Phase 7 eigene Statusrollen.

## Premium-Effekt (13.12.2026)

Ringe, Punktraster und Funkeln gibt es nur über `app-premium-effect`
(`src/app/shared/components/premium-effect/`). Er liegt als dekorative Ebene im
positionierten Element; Inhalte darüber bekommen `relative`.

| Eingang     | Werte                                                                    |
| ----------- | ------------------------------------------------------------------------ |
| `tone`      | `yellow`, `blue`, `green`, `purple`, `sniper` (Radar), `ai`, `on-accent` |
| `size`      | `regular` für Kopfzeilen und Bänder, `compact` für Knöpfe und Links      |
| `intensity` | `normal` oder `subtle` (etwa 60 % der Funken)                            |
| `sparkles`  | Funken an oder aus                                                       |
| `rings`     | Ringe und Raster an oder aus                                             |
| `loop`      | ohne Wiederholung läuft das Funkeln einmal durch                         |

Bewegung läuft nur ohne „Bewegung reduzieren“ und folgt der gemeinsamen Pause
(`PremiumEffectMotionService`). Kaufknöpfe nutzen `app-button` mit
`variant="premium"`.

## Formulare und Aktionen

**Dateneditor:** dauerhafte Labels oberhalb der Felder, kurze zusammengehörige Angaben bei genügend Platz nebeneinander, lange Texte über die verfügbare Breite. Die bestehende Anordnung bleibt erhalten; innerhalb dieser Struktur gilt eine verständliche Feldfolge. DOM-, Lese- und Tastaturreihenfolge bleiben auch bei eingeklappter Spaltenansicht sinnvoll. Kein CSS-`order` als Ersatz für eine falsche DOM-Reihenfolge.

**Einstellungen:** inhaltlich zusammengehörige Gruppen; Bezeichnung und Steuerung dürfen als beschriftete Zeile nebeneinander stehen und bei wenig Platz umbrechen. Kein pauschaler Nachbau von SwiftUI Columns oder Grouped für alle Aufgaben.

**Formulardialog:** eine zusammenhängende Fensterfläche mit verständlichem Titel, wenig Erklärung, passender Inhaltsbreite und internem Scrollbereich. Eine Hauptaktion; sekundäre Aktion davor, Hauptaktion am Ende der Aktionsgruppe. Ein reiner Info-/Kontodialog benötigt keinen zusätzlichen leeren Fußbereich. Escape, Fokusfalle und Rückfokus bleiben erhalten.

**Keine Cards in Cards:** Innerhalb eines Modals keine weiteren Card-Flächen für Formularabschnitte verschachteln. Gruppen mit Überschriften, Abständen und bei Bedarf dezenten Trennlinien gliedern. Diese Nutzerentscheidung vom 02.11.2026 ist verbindlich.

**Seiten und Modale:** Bei vollständigen Formularseiten stehen die Aktionen oben im gemeinsamen Kopfbereich. In Modalen stehen die Aktionen unten rechts im gemeinsamen Dialogfuß; die Hauptaktion steht am Ende der Gruppe. Das gilt auch für große und mehrstufige Formularmodale. Diese präzisierte Nutzerentscheidung vom 02.11.2026 ersetzt die frühere pauschale Kopfbereichsregel für Modale.

**Vinted lokal zuerst:** Ansichten und Formulare zuerst aus den bereits gespeicherten Daten öffnen. Das Öffnen allein startet keine Anbieterabfrage und keine vorgelagerte Anbieterprüfung. Nötige Vinted-Kommunikation beginnt mit der ausdrücklich ausgelösten Aktion; deren Fortschritt und Fehler gehören in die laufenden Aktionen. Diese Nutzerentscheidung vom 02.11.2026 ist verbindlich.

Beschriftungen erscheinen genau einmal und sind mit der tatsächlichen Eingabe verknüpft. Placeholder ersetzt kein Label. Pflichtangabe nicht allein über Farbe vermitteln. Keine ungefragten Info-, Warn- oder Erklärtexte ergänzen; Hilfetexte nur auf ausdrücklichen Nutzerauftrag. Labels und Badges nicht zusätzlich erklären. Konkrete Fehler und notwendige Eingabevalidierung stehen am Feld und werden über `aria-describedby` zugeordnet. Vorhandene Werte, Speicherabläufe, Such-/Baum-/Mehrfachauswahlsemantik und Tastaturbedienung bleiben erhalten.

Eine Listbox enthält Auswahloptionen. Ergänzende Aktionen wie „Verkäufer erstellen“ stehen semantisch außerhalb der Liste, innerhalb desselben Popovers. Dessen Positionierung, Tastatursteuerung und Rückfokus bleiben erhalten. Fensterregeln dürfen die gemeinsame Labelrolle nicht überschreiben.

**Anmeldeseite:** Kündigung, Widerruf, AGB, Datenschutz, Impressum und Cookie-Einstellungen gehören nicht auf die Anmeldeseite. Sie stehen im Fuß der Startseite, die von dort verlinkt ist und ohne Anmeldung erreichbar bleibt. Diese Nutzerentscheidung vom 25.12.2026 ist verbindlich. Anmeldung und „Passwort festlegen“ nutzen den gemeinsamen Rahmen `app-auth-page-layout`.

## Farben und Zustände

Das Logo-Gelb **#fcc601** bleibt der primäre Markenakzent. Keine ungefragte Ersetzung durch Orange/Goldbraun. Warnungen verwenden Markengelb mit neutralem gut lesbarem Text; kein Braun/Orange als alter Warnakzent. Normale Kennzahlen wie offene Ausgaben und Haltedauer sind neutral. Auswahlflächen sind neutral grau hervorgehoben; Menüs haben feine Kontur und ruhigen Schatten. Aktive Eingabe- und Auswahlfelder erhalten nur einen gelben Fokusring, ohne zusätzliche dunkle Kante (Nutzerentscheidung vom 10.12.2026). Markierter Text verwendet ebenfalls das Markengelb. Andere Bedienelemente verwenden ihren bisherigen Fokus. Normale Inhaltsbuttons sind keine Kapseln. Fehler besitzen zusätzlich eine sichtbare Meldung. Eigene Buttons unterscheiden Normal, Hover, Gedrückt, Fokus, deaktiviert und Laden. Gedrückt darf keinen Layoutsprung verursachen.

## Bewusst erhaltene Sonderrollen

Die Übersicht zeigt Fokus, Marktplätze, Kennzahlen mit Verlauf und letzte Verkäufe untereinander. Der Verlauf ist eine Linie in der Bereichsfarbe `--fb-nav-0`, der Vorzeitraum eine gestrichelte graue Linie. Gedämpfte Kleidungsplatzhalter und kompakte Plattformlogos bleiben erhalten.

Papier-/Belegansichten behalten ihre Druckgestaltung. Der Nutzerauftrag vom 19.10.2026 erweitert den Umfang auf die vollständigen Oberflächen von Ausgaben, Steuer/DATEV einschließlich Bankabgleich und Auswertung samt ihren Dialogen. Die frühere Begrenzung auf Steuertabellen ist damit aufgehoben. Für diese drei Finanzbereiche ist auch die grundlegende Neuordnung ausdrücklich freigegeben: Filter, Summen, Navigation und Aktionen werden gemeinsam überarbeitet. Berechnungen und Speicher-/Exportabläufe bleiben erhalten. Diese Ausnahme gilt nicht für den Artikelbereich.

## Verbindliche Prüfung

Vor Abschluss die geänderten Shared Components **und ihre tatsächlichen Verbraucher** prüfen: berechnete Stile statt nur Klassennamen, Hell/Dunkel, Maus/Touch, schmaler Bildschirm, Tastatur, Fehler, deaktiviert, Laden und gedrückter Zustand. AXE/WCAG AA sowie die vorhandene Formular-/Speicheranbindung erhalten. Gegen ruhende Vorschau testen; danach Angular-Bau einschließlich Vorlagenprüfung.

`node scripts/check-admin-shared-ui.mjs` verhindert alte native Standardaktionen, normale native Formularfelder und lokale Shared-Control-Überschreibungen im erfassten Adminbereich, auch in Angular-Kontrollblöcken. Zulässige Tabellenausnahmen stehen mit Zweck in dessen Liste. Diese statische Prüfung ersetzt keinen visuellen Browsernachweis. Neue oder verschobene Tests müssen in der bestehenden Testauswahl ankommen. [Prüfumfang](../testing/affected-test-selection.md).

**Abnahmegrenze:** Dieser Vertrag beschreibt verbindliche Regeln, keine Behauptung einer bereits vollständigen visuellen Abnahme aller Fachseiten. Native Safari-/iPad-Prüfung und die vollständige CI-/Produktionsmatrix bleiben gesonderte Freigabeschritte.

## Messnachweis der gemeinsamen Grundlagen

[Gerenderte Werte nach der Umsetzung](apple-form-implementation-measurements.json) dokumentieren die Feld-, Label- und gedrückten Buttonzustände für1440px Maus/834px Touch, jeweils Hell/Dunkel. Gemessen unter Windows/Chromium; keine native Gerätemessung.

## Einheitliche Tabellen in Flipbase

Die gemeinsame `app-data-table` ordnet die Bedienleiste wie bei den Einkäufen an. Für die Bedienung mit Tastatur, Maus und Touch gilt dieselbe Reihenfolge.

1. Links steht in `table-view` die Hauptauswahl, etwa Status oder Ansicht. Dafür dient `app-custom-select` mit `variant="toolbar"`.
2. Die gemeinsame Suche füllt den verfügbaren Platz. Ihr zugänglicher Name benennt die durchsuchte Liste.
3. Weitere Filter wie Verkäufer, Tarif oder Kategorie folgen in `table-filters`. Aktionen wie Aktualisieren oder Exportieren gehören in `table-actions`.
4. Bei konfigurierbaren Tabellen steht das gemeinsame Spaltenmenü mit Sortierung und Zurücksetzen ganz rechts.

Auf schmalen Flächen bricht die rechte Gruppe gemeinsam um und behält die Reihenfolge bei. Fehlende Funktionen hinterlassen keine leeren Felder. Reine Detail-, Beleg- und Untertabellen ohne eigene Bedienelemente benötigen keine zusätzliche Leiste. Für Sortierung und Seitenwechsel gelten die gemeinsamen Tabellenbausteine.

In der Kundenverwaltung belegt die Detailspalte erst nach Auswahl eines Datensatzes Platz. Auf kleinen Bildschirmen öffnen sich Kundendetails im Dialog.

## Tabellen und Kennzahlen: Nutzerentscheidung vom 23.10.2026

Einkäufe schalten die Rentabilität mit einem einzelnen beschrifteten Ein-/Aus-Button. Der dauerhafte erklärende Hilfstext entfällt; Ladefehler und Wiederholen bleiben sichtbar, wenn erforderlich.

Artikelzeilen öffnen über freie Flächen dasselbe Detailziel wie der Artikellink. Eingebettete Bedienelemente behalten ihre eigene Aktion. Artikel und Verkäufe bündeln die Zeilenaktionen in `app-table-action-menu`: ein Drei-Punkte-Button, kompakte beschriftete Einträge, Schließen außerhalb und mit Escape sowie Rückfokus. Desktop und mobile Darstellung verwenden dieselben Aktionen.

Verkaufstitel werden mit Auslassungspunkten gekürzt. Verkaufsnummer und Plattform haben eigene Spalten und werden beim Ausblenden nicht in die Artikelzelle verschoben. Bekannte Plattformen erscheinen als Logo mit zugänglichem Namen; eigene Plattformen ohne Logo als Text. Gewinn und Verkäufe übernehmen die Kennzahlendarstellung der Übersicht über `app-summary-metric` und dieselbe gemeinsame Kartenvariante. Dies sind Flipbase-Webentscheidungen, keine neuen Apple-Originalmaße.

Ergänzung vom 23.10.2026: Die Warenwirtschaft heißt und folgt auf Desktop und Mobil **Einkäufe → Verkäufe → Bestand**. Bestand verwendet das Paket-Icon. Artikel bleiben die verwalteten Objekte, daher bleiben fachliche Aktionen wie „Artikel erstellen“ bestehen.

Verkaufserfassung: Neue Verkäufe starten ohne ausgewählte Plattform; vor dem Speichern ist eine Auswahl erforderlich. Erst die Auswahl zeigt den passenden Versandbereich. Vinted zeigt einen kurzen Hinweis zur Abwicklung über Vinted, ohne Eingaben zu Versand und Plattformgebühr. Direktverkauf, Shop und „Andere“ bieten bei eigenem Versand ausschließlich erhaltenes Käuferporto und tatsächliche Versandkosten; bei Abholung entfallen diese Felder. Euro-Einheiten stehen im Betragsfeld, nicht zusätzlich im sichtbaren Label. Bereits gespeicherte Beträge bleiben beim Bearbeiten sichtbar; importierte eBay-Bestellungen behalten ihre ausdrückliche Kostenbestätigung.
