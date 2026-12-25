import { describe, expect, it } from 'vitest';
import {
  applyProbeResults,
  filterInterfaces,
  interfaceChannels,
  interfaceFiles,
  methodBadgeTone,
  parseBundleScanResult,
  parseProbeResponse,
  PROVIDER_INTERFACES,
  statusBadgePresentation,
  summarizeInterfaces,
} from './provider-interfaces';

describe('Schnittstellen-Modell', () => {
  it('unterscheidet HTTP-Methoden farblich über Badge-Töne', () => {
    expect(methodBadgeTone('GET')).toBe('neutral');
    expect(methodBadgeTone('POST')).toBe('brand');
    expect(methodBadgeTone('PUT')).toBe('brand');
  });

  it('fasst Statuswerte zusammen und filtert nach Plattform, Status, Bereich und Suche', () => {
    const summary = summarizeInterfaces(PROVIDER_INTERFACES);
    expect(summary).toMatchObject({
      total: PROVIDER_INTERFACES.length,
      ok: 0,
      warn: 1,
      error: 0,
      firstWarning: 'Gesprächsverlauf',
      firstError: null,
    });

    const uuidDetail = filterInterfaces(PROVIDER_INTERFACES, {
      platform: 'vinted',
      status: 'warn',
      area: 'Postfach & Chat',
      query: 'uuid',
    });
    expect(uuidDetail.map((entry) => entry.id)).toEqual(['messaging-conversation']);
  });

  it('zeigt vor der ersten Prüfung keine Erreichbarkeit an', () => {
    const entry = PROVIDER_INTERFACES.find((item) => item.id === 'current-user')!;
    expect(statusBadgePresentation(entry)).toEqual({ tone: 'neutral', label: 'Ungeprüft' });
    expect(interfaceChannels(entry)).toEqual(['Cloud-Worker']);
    expect(interfaceFiles(entry)).toContain('vinted-account-import.ts');
  });

  it('übernimmt Live-Proben inkl. Latenzverlauf und lehnt ungültige Antworten ab', () => {
    const parsed = parseProbeResponse({
      checkedAt: '2026-12-15T22:00:00.000Z',
      results: [
        {
          id: 'favorite-inquiry',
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
    const entry = updated.find((item) => item.id === 'favorite-inquiry')!;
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
