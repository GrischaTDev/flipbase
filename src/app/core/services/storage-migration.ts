/**
 * Uebernimmt den Browser-Speicher aus der Zeit vor der Umbenennung.
 *
 * Bis zur Umbenennung auf Flipbase trugen alle Schluessel im Browser das
 * Praefix `reflip_`. Wuerden wir sie einfach umbenennen, verloere jeder
 * bestehende Nutzer beim naechsten Aufruf seine Einstellungen - Design,
 * aktiver Arbeitsbereich, Warenkorb - und, deutlich schlimmer, die auf dem
 * Flohmarkt offline erfassten und noch nicht uebertragenen Eintraege.
 *
 * Deshalb wird beim Start einmalig umgezogen: kopieren, dann den alten
 * Schluessel entfernen. Ein bereits vorhandener neuer Wert wird nie
 * ueberschrieben - er ist der juengere.
 *
 * Der Umzug laeuft bewusst vor dem Start der Anwendung (siehe `main.ts`).
 * Die Dienste lesen ihre Werte teils schon im Konstruktor; liefe der Umzug
 * erst danach, saehen sie einen leeren Speicher.
 */

const OLD_PREFIX = 'reflip_';
const NEW_PREFIX = 'flipbase_';

/** Merkzeichen, damit der Umzug nur ein einziges Mal laeuft. */
const MIGRATION_DONE_KEY = 'flipbase_umzug_erledigt';

export function migrateOldBrowserStorage(storage: Storage): number {
  if (storage.getItem(MIGRATION_DONE_KEY)) return 0;

  // Erst alle Schluessel einsammeln: Waehrend des Umzugs veraendert sich der
  // Speicher, und ueber einen sich aendernden Bestand zu laufen ueberspringt
  // Eintraege.
  const oldKeys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key && key.startsWith(OLD_PREFIX)) {
      oldKeys.push(key);
    }
  }

  let migratedCount = 0;
  for (const alt of oldKeys) {
    const value = storage.getItem(alt);
    if (value === null) continue;

    const newKey = NEW_PREFIX + alt.slice(OLD_PREFIX.length);
    if (storage.getItem(newKey) === null) {
      storage.setItem(newKey, value);
      migratedCount++;
    }
    storage.removeItem(alt);
  }

  storage.setItem(MIGRATION_DONE_KEY, new Date().toISOString());
  return migratedCount;
}

/**
 * Startet den Umzug, sofern es ueberhaupt einen Browser-Speicher gibt.
 *
 * Faellt still aus, wenn keiner vorhanden ist (Serverseitiges Rendern) oder
 * wenn er gesperrt ist (privater Modus, blockierte Cookies). Ein
 * fehlgeschlagener Umzug darf den Start der Anwendung nie verhindern.
 */
export function migrateOldBrowserStorageIfAvailable(): void {
  try {
    if (typeof localStorage === 'undefined' || !localStorage) return;
    migrateOldBrowserStorage(localStorage);
  } catch {
    // Ohne Speicher startet die Anwendung trotzdem.
  }
}
