import { describe, expect, it } from 'vitest';
import {
  applyProbeResults,
  filterInterfaces,
  methodBadgeTone,
  parseBundleScanResult,
  parseProbeResponse,
  PROVIDER_INTERFACES,
  summarizeInterfaces,
} from './provider-interfaces';

describe('Schnittstellen-Modell', () => {
  it('unterscheidet HTTP-Methoden farblich über Badge-Töne', () => {
    expect(methodBadgeTone('GET')).toBe('neutral');
    expect(methodBadgeTone('POST')).toBe('brand');
    expect(methodBadgeTone('PUT')).toBe('brand');
    expect(methodBadgeTone('DELETE')).toBe('critical');
  });

  it('fasst Statuswerte zusammen und filtert nach Plattform, Status, Bereich und Suche', () => {
    const summary = summarizeInterfaces(PROVIDER_INTERFACES);
    expect(summary.total).toBe(14);
    expect(summary.ok).toBe(10);
    expect(summary.warn).toBe(3);
    expect(summary.error).toBe(1);
    expect(summary.primaryErrorPath).toContain('/api/v2/conversations');

    const warnings = filterInterfaces(PROVIDER_INTERFACES, {
      platform: 'vinted',
      status: 'warn',
      area: 'all',
      query: 'core_id',
    });
    expect(warnings.map((entry) => entry.id)).toEqual([]);

    const uuidDetail = filterInterfaces(PROVIDER_INTERFACES, {
      platform: 'vinted',
      status: 'warn',
      area: 'Postfach & Chat',
      query: 'uuid',
    });
    expect(uuidDetail.map((entry) => entry.id)).toEqual(['vinted-messaging-conversation-detail']);
  });

  it('übernimmt Live-Proben inkl. Latenzverlauf und lehnt ungültige Antworten ab', () => {
    const parsed = parseProbeResponse({
      checkedAt: '2026-12-15T22:00:00.000Z',
      results: [
        {
          id: 'vinted-favorite-inquiries',
          status: 'ok',
          httpStatus: 200,
          latencyMs: 118,
          checkedAt: '2026-12-15T22:00:00.000Z',
          summary: 'OPTIONS 200 · CORS bestätigt',
          steps: ['OPTIONS https://api.vinted.de/messaging/main/inquiries', 'HTTP 200 (118 ms)'],
        },
      ],
    });
    const updated = applyProbeResults(PROVIDER_INTERFACES, parsed.results);
    const entry = updated.find((item) => item.id === 'vinted-favorite-inquiries')!;
    expect(entry.latencyMs).toBe(118);
    expect(entry.latencyHistory).toEqual([118]);
    expect(entry.history).toHaveLength(1);
    expect(entry.liveSteps).toHaveLength(2);

    expect(() => parseProbeResponse(null)).toThrow();
    expect(() =>
      parseBundleScanResult({
        checkedAt: '2026-12-15T22:00:00.000Z',
        status: 'ok',
        scannedScripts: 2,
        knownPathsFound: ['/messaging/main/inquiries'],
        unknownPaths: [],
        note: 'Keine neuen Pfade',
      }),
    ).not.toThrow();
  });
});
