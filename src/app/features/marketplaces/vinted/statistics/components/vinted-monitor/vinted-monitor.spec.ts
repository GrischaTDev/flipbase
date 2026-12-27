import { describe, expect, it } from 'vitest';
import { snapshot } from './vinted-dsa-snapshot';
import { continuousDays, level, banTrend, percent, change, reason } from './vinted-monitor';
import { isMemberPage } from '../../../../../../core/config/member-pages';

describe('Vinted-Monitor', () => {
  it('vergleicht 21 Tage einschließlich des gewählten Tages und trennt Automatisierungsquoten', () => {
    const days = continuousDays([...snapshot]);
    expect(days).toHaveLength(30);
    const last = days[29];
    expect(reason(last)).toBe('Betrug und Täuschung');
    expect(banTrend(days, last)).toEqual({ level: 2, mean: 938053 / 21 });
    expect(banTrend(days, days[19])).toBeNull();
    expect(change(last.bans, days[28].bans)).toMatch(/^\+145,3/);
    expect(percent(last.automated, last.total)).toMatch(/^26,9/);
    expect(percent(last.automated_bans, last.bans)).toMatch(/^1,1/);
    expect(change(2, 0)).toBe('–');
  });
  it('ersetzt korrigierte Archive und zählt Lücken nicht als Null', () => {
    const corrected = { ...snapshot[2], bans: 42 };
    expect(continuousDays([snapshot[0], snapshot[2], corrected, snapshot[3]])).toEqual([
      corrected,
      snapshot[3],
    ]);
  });
  it('grenzt ruhige, normale, erhöhte und außergewöhnliche Meldemengen ab', () => {
    expect([79, 80, 120, 180].map((n) => level(n, 100))).toEqual([0, 1, 2, 3]);
  });
  it('vergleicht nur bis zum gewählten Tag und stuft einen leeren Zeitraum nicht ein', () => {
    const days = snapshot.map((day) => ({ ...day, bans: 0 }));
    expect(banTrend(days, days[20])).toBeNull();
    days[21].bans = 210;
    days[22].bans = 9999;
    expect(banTrend(days, days[21])).toEqual({ mean: 10, level: 3 });
  });
  it('zeigt den Monitor nur bei Vinted-Berechtigung im Teammenü', () => {
    expect(isMemberPage('/marketplaces/vinted/monitor', ['vinted'])).toBe(true);
    expect(isMemberPage('/marketplaces/vinted/monitor', ['finance'])).toBe(false);
  });
});
