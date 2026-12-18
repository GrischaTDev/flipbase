import { describe, expect, it } from 'vitest';
import {
  formatBlockDuration,
  formatPercent,
  formatSeconds,
  parseVintedRequestRuns,
  parseVintedRequestSummary,
  savingFactor,
} from './vinted-request-runs';

const row = {
  id: 1,
  started_at: '2026-12-18T14:20:52Z',
  account_label: 'Konto A',
  method: 'direct',
  result: 'blocked',
  duration_ms: 2000,
  cpu_ms: 800,
  memory_bytes: 1048576,
  server_cores: 4,
  requests: [{ label: 'schrank2', status: 403, ms: 120, mitigated: 'challenge' }],
  detail: { lauf: 3, at: 'konto' },
};

describe('vinted-request-runs', () => {
  it('rechnet die Serverlast über alle Kerne und erkennt abgewiesene Einzelabrufe', () => {
    const [run] = parseVintedRequestRuns([row]);
    expect(run.serverLoadPercent).toBe(10);
    expect(run.steps).toEqual([
      { label: 'Kleiderschrank 2', status: 403, durationMs: 120, blocked: true },
    ]);
    expect(run.detail).toEqual([
      { label: 'Lauf', value: '3' },
      { label: 'Abgewiesen bei', value: 'Konto' },
    ]);
  });

  it('zeigt fehlende Messwerte als unbekannt statt als null', () => {
    const [run] = parseVintedRequestRuns([{ ...row, cpu_ms: null, duration_ms: null }]);
    expect([run.cpuMs, run.serverLoadPercent]).toEqual([null, null]);
    expect([formatSeconds(null), formatPercent(null), savingFactor(null, 5)]).toEqual([
      '–',
      '–',
      '–',
    ]);
  });

  it('verwirft Zeilen mit unbekanntem Weg', () => {
    expect(parseVintedRequestRuns([{ ...row, method: 'other' }, null])).toEqual([]);
  });

  it('wertet Blockaden mit und ohne Ende aus', () => {
    const { blocks, browser } = parseVintedRequestSummary({
      methods: {},
      blocks: [
        {
          accountLabel: 'Konto A',
          startedAt: '2026-12-18T11:00:00Z',
          endedAt: '2026-12-18T12:05:00Z',
          attempts: 4,
        },
        { accountLabel: 'Konto B', startedAt: '2026-12-18T11:00:00Z', endedAt: null, attempts: 1 },
      ],
    });
    expect(blocks.map(formatBlockDuration)).toEqual(['1 Std. 5 Min.', 'Noch blockiert']);
    expect(browser.runs).toBe(0);
    expect(() => parseVintedRequestSummary(null)).toThrow();
  });

  it('nennt die Ersparnis nur bei echtem Gewinn', () => {
    expect(savingFactor(2000, 24000)).toBe('12× weniger');
    expect(savingFactor(24000, 2000)).toBe('–');
  });
});
