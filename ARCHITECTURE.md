# Aufbau von Flipbase

Überblick über die Bestandteile und ihre Zuständigkeiten. Verbindliche Regeln stehen in
[`AGENTS.md`](AGENTS.md).

## Bestandteile

```mermaid
graph LR
    Browser[Angular-App] --> Supabase[(Supabase)]
    Extension[Browser-Erweiterung] --> Supabase
    Worker[Marketplace-Worker] --> Supabase
    Sniper[Sniper] --> Supabase
    Push[Push-Worker] --> Supabase
    Browser --> Worker
    Extension --> Marketplaces[Vinted und Kleinanzeigen]
    Worker --> Vinted[Vinted]
    Sniper --> Vinted
```

- **Angular-App (`src/`).** Oberfläche für Reseller und die Plattformverwaltung. Sie wird als statische Dateien
  ausgeliefert. Nur zwei öffentliche Formulare sind vorgerendert, siehe
  [Erstaufruf und Hydration](docs/testing/hybrid-rendering.md).
- **Supabase (`supabase/`).** Datenbank, Anmeldung, Dateien und Edge Functions. Zugriffsregeln je Zeile (RLS)
  trennen die Konten. Mehrschrittige Buchungen laufen als Datenbankfunktion in einer Transaktion.
- **Marketplace-Worker.** Verbindet Vinted-Konten in der Cloud, gleicht sie ab und führt Aufträge wie
  Inserieren, Relisten und Antworten aus.
- **Sniper.** Liest laufend neue Vinted-Artikel für den Feed und die Suchaufträge.
- **Push-Worker.** Verschickt eingereihte Benachrichtigungen an angemeldete Geräte.
- **Browser-Erweiterung.** Führt Vinted und Kleinanzeigen direkt im Browser des Nutzers aus.
- **Webseite (`landing/`).** Statische Seiten von flipbase.de, unabhängig von der App.

## Angular-App

```text
src/app/
├── core/      Dienste, Modelle, Berechnungen, Guards; keine Oberfläche
├── features/  Fachbereiche mit eigenen Seiten, Komponenten und Diensten
├── layout/    Rahmen der App: Kopfzeile, Seitenleiste, Seitenvorbereitung
└── shared/    Wiederverwendbare Bausteine ohne eigene Serverabfragen
```

- **Zustand.** Signals ohne Zone.js. Dienste halten Daten, Komponenten zeigen sie an.
- **Datenbankzugriff.** Nur `core/services/supabase.service.ts` erzeugt den Supabase-Client. Abfragen stehen in
  Diensten, nie in Komponenten.
- **Seiten öffnen.** `layout/prepared-page.resolver.ts` lädt Code und Daten einer Seite, bevor sie erscheint.
  Dadurch gibt es beim Öffnen kein sichtbares Nachladen. Bekannte Werte bleiben stehen, bis neue da sind.
- **Geld und Steuern.** Berechnungen liegen in `core/utils/` als reine Funktionen mit eigenen Tests, zum Beispiel
  `cost-basis.ts`, `lot-cost.ts` und `sale-metrics.ts`. DATEV und Steuerauswertungen liegen in
  `features/accounting/`.
- **Offline und Updates.** `public/sw.js` hält die App-Hülle verfügbar und spielt neue Versionen ein.
- **Gestaltung.** `src/styles.css` bindet die Dateien aus `src/styles/` in fester Reihenfolge ein. Farben und
  Schriftgrößen kommen aus `flipbase-theme.css`.

Ein Nutzer hat ein Konto. In der Datenbank heißt es aus historischen Gründen `workspace`, die Zuordnung läuft
über `workspace_id`.

## Vom Einkauf zur Buchhaltung

```mermaid
graph LR
    Purchase[Einkauf] -->|Kosten verteilen| Stock[Bestand]
    Stock --> Listing[Inserat]
    Listing --> Sale[Verkauf]
    Sale --> Shipping[Versand]
    Sale --> Tax[Steuer und DATEV]
    Sale -->|Retoure| Stock
```

Beim Abschluss eines Einkaufs verteilt die Datenbank die Gesamtkosten auf die Artikel. Aus diesen Kosten und dem
Verkaufspreis entstehen Gewinn und Differenzbesteuerung. Die Regeln stehen in der
[Verfahrensdokumentation](docs/compliance/flipbase-verfahrensdokumentation.md).

## Prüfung und Veröffentlichung

Ein Pull Request prüft die betroffenen Bereiche. Nach dem Merge sichert der Server die Datenbank, führt neue
Migrationen aus und tauscht die App aus. Einzelheiten:
[Prüfumfang](docs/testing/lean-ci.md), [Release-Ablauf](deploy/RELEASE-PIPELINE.md) und
[was ein Merge nicht ausrollt](docs/development/pr-checklist.md#2-was-ein-merge-nicht-auf-den-server-bringt).
