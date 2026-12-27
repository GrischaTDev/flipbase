import { describe, expect, it } from 'vitest';
import { formatVintedSyncAge, readVintedWardrobeHeaderData } from './vinted-wardrobe-header';

describe('Kleiderschrank-Kopf', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');

  it('nennt das Alter der letzten Aktualisierung knapp', () => {
    expect(formatVintedSyncAge('2026-12-10T11:59:40Z', now)).toBe('gerade eben');
    expect(formatVintedSyncAge('2026-12-10T11:57:00Z', now)).toBe('vor 3 Min');
    expect(formatVintedSyncAge('2026-12-10T10:00:00Z', now)).toBe('vor 2 Std');
    expect(formatVintedSyncAge('2026-12-08T12:00:00', now)).toBe('am 08.12.');
  });

  it('behandelt Zukunft als gerade eben und verwirft ungültige Zeiten', () => {
    expect(formatVintedSyncAge('2026-12-10T12:05:00Z', now)).toBe('gerade eben');
    expect(formatVintedSyncAge('kaputt', now)).toBe('');
  });

  it('liest nur Daten der Vinted-Seite als Kopfdaten', () => {
    expect(readVintedWardrobeHeaderData(undefined)).toBeNull();
    expect(readVintedWardrobeHeaderData({ section: 'listings' })).toBeNull();
    const data = { accountChips: null, accountStatus: null };
    expect(readVintedWardrobeHeaderData(data)).toBe(data);
  });
});
