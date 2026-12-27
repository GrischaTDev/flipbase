import { VERSION } from '../version';

const PREFIX = 'flipbase_last_value:';
const APP_VERSION = `${VERSION.nummer}:${VERSION.commit}`;
const MAX_AGE = 7 * 24 * 60 * 60 * 1000;

interface StoredValue {
  readonly owner: string;
  readonly version: string;
  readonly savedAt: number;
  readonly value: unknown;
}

/** `owner` enthält Person, Konto und Leserechte. Weicht davon etwas ab, gilt der Wert nicht. */
export function saveLastKnownValue(owner: string, key: string, value: unknown): void {
  try {
    const stored: StoredValue = { owner, version: APP_VERSION, savedAt: Date.now(), value };
    localStorage.setItem(PREFIX + key, JSON.stringify(stored));
  } catch {
    // Ohne Gerätespeicher erscheint der Wert wie bisher erst mit der Antwort des Servers.
  }
}

/** Werte einer anderen App-Version können anders aufgebaut sein und werden nicht gelesen. */
export function readLastKnownValue(owner: string, key: string): unknown {
  try {
    const stored = JSON.parse(localStorage.getItem(PREFIX + key) ?? 'null') as StoredValue | null;
    const age = stored ? Date.now() - stored.savedAt : -1;
    return stored?.owner === owner && stored.version === APP_VERSION && age >= 0 && age <= MAX_AGE
      ? stored.value
      : null;
  } catch {
    return null;
  }
}

export function removeLastKnownValue(owner: string, key: string): void {
  try {
    const stored = JSON.parse(localStorage.getItem(PREFIX + key) ?? 'null') as StoredValue | null;
    if (stored?.owner === owner) localStorage.removeItem(PREFIX + key);
  } catch {
    // Ohne Gerätespeicher gibt es nichts zu löschen.
  }
}

export function clearLastKnownValues(): void {
  try {
    // Erst sammeln, weil sich die Nummern beim Löschen verschieben.
    const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
    for (const key of keys) if (key?.startsWith(PREFIX)) localStorage.removeItem(key);
  } catch {
    // Ohne Gerätespeicher gibt es nichts zu löschen.
  }
}
