import { describe, expect, it } from 'vitest';
import {
  archiveLastDay,
  archiveYear,
  berlinDate,
  safeEvidenceImage,
  validUntil,
} from './privacy-dates';
import { positiveId, validBody } from './privacy-contracts';

describe('Fristen und Eingaben der Datenschutzanfragen', () => {
  it('bewertet Kalendergrenzen in Berlin', () => {
    expect(archiveYear('2026-12-31T23:12:00Z')).toBe(2027);
    expect(archiveLastDay('2033-01-01T00:00:00+01:00')).toBe('31.12.2032');
    expect(berlinDate('2026-07-14T22:15:00Z')).toBe('2026-07-15');
  });
  it('erlaubt heute bis einschließlich 365 Kalendertage', () => {
    const today = '2027-03-01';
    expect(validUntil('2027-02-28', today)).toBe(false);
    expect(validUntil(today, today)).toBe(true);
    expect(validUntil('2028-02-29', today)).toBe(true);
    expect(validUntil('2028-03-01', today)).toBe(false);
    expect(validUntil('2027-04-31', today)).toBe(false);
  });
  it('weist Fremdquellen und ausführbare Bildformate zurück', () => {
    expect(() => safeEvidenceImage('https://example.invalid/a.webp')).toThrow();
    expect(() => safeEvidenceImage('data:image/svg+xml;base64,QQ==')).toThrow();
  });
  it('validiert Texte nach sichtbaren Unicode-Codepunkten und nur sichere Fallnummern', () => {
    expect(validBody('  ' + '😀'.repeat(9))).toBe(false);
    expect(validBody('😀'.repeat(10))).toBe(true);
    expect(validBody('a'.repeat(2001))).toBe(false);
    expect(positiveId('5e2')).toBeNull();
    expect(positiveId('9999999999999999999')).toBeNull();
  });
});
