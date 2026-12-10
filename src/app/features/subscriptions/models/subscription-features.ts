import {
  LucideStore,
  LucideRepeat,
  LucideMessageCircle,
  LucideTag,
  LucideBox,
  LucideReceipt,
  LucideImage,
  LucideSparkles,
  LucidePlug,
  LucideZap,
  LucideLayers,
  LucideCloud,
} from '@lucide/angular';

export const features = {
  finance: {
    name: 'Vorbereitende Buchhaltung',
    title: 'Zahlen für deine Steuerkanzlei vorbereiten',
    body: 'Prüfe deine Verkäufe im gewählten Monat und exportiere die Buchungen als DATEV-Buchungsstapel. Für differenzbesteuerte Ware kannst du ein separates Journal exportieren.',
    benefit:
      'Die vorläufige Einnahmenüberschussrechnung (EÜR) gibt dir eine Monatsübersicht zur weiteren Prüfung.',
    caption: 'EÜR-Monatsübersicht und DATEV-Export',
    icon: LucideReceipt,
  },
  offers: {
    name: 'Automatische Preisangebote',
    title: 'Nach einer Favorisierung einen Rabatt anbieten',
    body: 'Schalte das Preisangebot bei deinen Favoritennachrichten ein. Nach der Nachricht sendet Flipbase ein Vinted-Angebot mit deinem Nachlass in Euro oder Prozent.',
    benefit: 'Bei einem Artikel für 40 € ergibt ein Nachlass von 10 % ein Angebot über 36 €.',
    caption: '',
    icon: LucideTag,
  },
  listings: {
    name: 'Unbegrenzte Listings',
    title: 'Inserate für deinen Warenbestand erstellen',
    body: 'Lege ein Listing mit Titel, Preis, Beschreibung und Fotos an. Für die Veröffentlichung gelten die Vorgaben des jeweiligen Marktplatzes.',
    benefit:
      'Ob du im Monat 20 oder 200 Listings in Flipbase erstellst, dein Tarifpreis bleibt gleich.',
    caption: '',
    icon: LucideStore,
  },
  areas: {
    name: 'Getrennte Arbeitsbereiche',
    title: 'Bestände und Verkäufe getrennt führen',
    body: 'Ab Pro kannst du eigene Bereiche anlegen, zum Beispiel für Winterware oder einen zweiten Verkaufskanal. Jeder Bereich hat seinen eigenen Bestand und eigene Verkäufe.',
    benefit:
      'Die Zahl freier Vinted-Cloud-Plätze ist in allen deinen Bereichen gleich. Nur eine Vinted-Cloud-Verbindung belegt einen Platz.',
    caption: '',
    icon: LucideLayers,
  },
  vinted: {
    name: 'Vinted',
    title: 'Dein Vinted-Konto in Flipbase',
    body: 'Öffne deinen Kleiderschrank, bearbeite Inserate und beantworte Nachrichten im Postfach. Über die Verbindung siehst du, zu welchem Konto ein Inserat oder Gespräch gehört.',
    benefit: 'Du behältst den Überblick, wenn du mehrere Vinted-Konten verwaltest.',
    caption: '',
    icon: LucideStore,
  },
  ebay: {
    name: 'eBay',
    title: 'eBay-Bestellungen mit deinem Bestand verbinden',
    body: 'Verbinde dein eBay-Konto und gleiche Bestellungen und aktive Angebote ab. Eine Bestellung kannst du einem vorhandenen Verkauf zuordnen oder für die Erfassung vorbereiten.',
    benefit:
      'Verkauf und Lagerbestand lassen sich zusammenführen, ohne dieselbe Bestellung zweimal zu erfassen.',
    caption: '',
    icon: LucideTag,
  },
  kleinanzeigen: {
    name: 'Kleinanzeigen',
    title: 'Vinted-Anzeigen für Kleinanzeigen übernehmen',
    body: 'Übernimm Text und Originalfotos eines eigenen Vinted-Inserats in einen Kleinanzeigen-Entwurf. Prüfe Zielkonto, Kategorie und Pflichtfelder vor der Veröffentlichung. Für diesen Weg brauchst du eine verbundene Erweiterung und ein unterstütztes privates Zielkonto.',
    benefit:
      'Deine Fotos und Beschreibung sind schon da, wenn du den Artikel auf einem zweiten Marktplatz anbietest.',
    caption: '',
    icon: LucideStore,
  },
  cloud: {
    name: 'Cloud-Konten mit Proxy',
    title: 'Ein eigener Proxy für jedes Vinted-Cloud-Konto',
    body: 'Wähle die Anzahl der Vinted-Konten, die Flipbase in der Cloud verbinden soll. Jeder gebuchte Platz umfasst eine eigene Proxy-IP.',
    benefit:
      'Ein Platz wird beim Verbinden eines Vinted-Cloud-Kontos belegt. Für eBay und Kleinanzeigen brauchst du keinen dieser Plätze.',
    caption: '',
    icon: LucideCloud,
  },
  relist: {
    name: 'Vinted-Relistings planen',
    title: 'Vinted-Listings zum Wunschtermin veröffentlichen',
    body: 'Wähle ein bestehendes Inserat und den Termin für das Relisting. Fotos, Beschreibung und Preis werden übernommen. Vor der Veröffentlichung kannst du sie anpassen.',
    benefit: 'Du kannst die Listings für die Woche in einem Durchgang vorbereiten.',
    caption: '',
    icon: LucideRepeat,
  },
  automation: {
    name: 'Automatische Favoritennachrichten',
    title: 'Interessenten nach einer Favorisierung anschreiben',
    body: 'Speichert jemand deinen Vinted-Artikel als Favoriten, verschickt Flipbase eine deiner Textvorlagen. Du legst fest, wann die Nachricht ankommt.',
    benefit: 'Frühere Favorisierungen und bestehende Gespräche werden ausgelassen.',
    caption: '',
    icon: LucideMessageCircle,
  },
  inventory: {
    name: 'Warenwirtschaftssystem',
    title: 'Einkauf, Lagerbestand und Verkauf verwalten',
    body: 'Erfasse den Einkaufspreis deiner Ware, finde Artikel über ihre SKU und ordne den Verkauf dem passenden Einzelstück zu.',
    benefit:
      'So siehst du, was noch auf Lager liegt und welchen Erlös du für einen Artikel erzielt hast.',
    caption: '',
    icon: LucideBox,
  },
  photos: {
    name: 'KI-Fotostudio',
    title: 'Aus deinem Artikelfoto ein Modelbild erstellen',
    body: 'Fotografiere zum Beispiel eine Jacke auf dem Bügel. Die Bild-KI zeigt sie an einem Model. Du kannst auch den Hintergrund eines vorhandenen Fotos austauschen.',
    benefit: 'Du wählst das Bild für dein Inserat aus. Das Original bleibt erhalten.',
    caption: '',
    icon: LucideImage,
  },
  credits: {
    name: 'KI-Credits im Monat',
    title: 'Das monatliche KI-Guthaben deines Abos',
    body: 'Die monatlichen Credits gehören zu deinem Abo und verfallen am Ende des Abrechnungszeitraums. Separat gekaufte Credits bleiben erhalten. Ein Tragebild kostet 10 Credits, ein Hintergrundwechsel bis zu 20 Credits.',
    benefit: 'Du kannst dein Guthaben dort einsetzen, wo es für deine Artikel am meisten bringt.',
    caption: '',
    icon: LucideSparkles,
  },
  mcp: {
    name: 'ChatGPT oder Claude verbinden',
    title: 'Bestand und Verkäufe aus deiner KI-App verwalten',
    body: 'Verbinde eine kompatible KI-App über MCP mit Flipbase. Frage etwa Bestandsdaten ab oder erfasse bei erteilter Schreibfreigabe einen Verkauf. Du bestimmst, auf welche Daten und Konten deine KI-App zugreifen darf.',
    benefit:
      'Du kannst Geschäftsfragen in deiner vertrauten KI-App stellen und mit denselben Daten weiterarbeiten wie in Flipbase.',
    caption: '',
    icon: LucidePlug,
  },
  feed: {
    name: 'Vinted-Live-Feed',
    title: 'Neue Vinted-Angebote für deinen Einkauf finden',
    body: 'Lege deinen Suchbereich fest und verfolge neu eingehende Angebote im Feed. Öffne interessante Treffer, um den Artikel genauer zu prüfen.',
    benefit:
      'Du siehst passende neue Angebote an einem Ort und musst dieselbe Suche seltener von Hand wiederholen.',
    caption: '',
    icon: LucideZap,
  },
} as const;
export type FeatureKey = keyof typeof features;
export const featureOrder = [
  'listings',
  'relist',
  'automation',
  'offers',
  'inventory',
  'finance',
  'photos',
  'credits',
  'mcp',
  'feed',
  'areas',
] as const;
