import { describe, expect, it } from 'vitest';
import type { EvidenceMessage } from '../privacy-contracts';
import { evidenceChange } from './evidence-change';

const message: EvidenceMessage = {
  id: 1,
  body: 'Zusage',
  staff: true,
  createdAt: '2019-12-31T23:30:00Z',
  imageId: 'a',
  archived: false,
  archiveKind: null,
  archiveYear: null,
  archivedImage: false,
};

describe('Archivänderungen', () => {
  it('prüft das letzte gültige Bezugsjahr am Berliner Jahreswechsel', () => {
    expect(evidenceChange(message, 'receipt', '2018', false, 2026).change?.year).toBe(2018);
    expect(evidenceChange(message, 'receipt', '2018', false, 2027).change).toBeNull();
    expect(evidenceChange(message, 'business', '', false, 2026).change?.year).toBe(2020);
    expect(evidenceChange(message, 'business', '', false, 2027).change).toBeNull();
    for (const year of ['2017', '2027', '0000', '2e03', ''])
      expect(evidenceChange(message, 'receipt', year, false, 2026).change).toBeNull();
  });
  it('verhindert die Herabstufung und Verkürzung auch bei neuem Bild', () => {
    const record: EvidenceMessage = {
      ...message,
      archived: true,
      archiveKind: 'receipt',
      archiveYear: 2018,
    };
    expect(evidenceChange(record, 'business', '', true, 2026).change).toBeNull();
    expect(
      evidenceChange({ ...record, archiveYear: 2020 }, 'receipt', '2019', true, 2026).change,
    ).toBeNull();
    expect(
      evidenceChange({ ...record, archivedImage: true }, 'receipt', '2018', true, 2026).change,
    ).toBeNull();
  });
});
