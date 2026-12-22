import { describe, expect, it } from 'vitest';
import { snapshot } from './vinted-dsa-snapshot';
import {
  continuousDays,
  feedback,
  level,
  banLevel,
  percent,
  change,
  reason,
} from './vinted-monitor';
import { isMemberPage } from '../../../../core/config/member-pages';

describe('Vinted-Monitor', () => {
  it('vergleicht sieben volle Vortage und trennt Automatisierungsquoten', () => {
    const days = continuousDays([...snapshot]);
    expect(days).toHaveLength(30);
    const last = days[29];
    expect(reason(last)).toBe('Betrug und Täuschung');
    expect(banLevel(days, last)).toBe(2);
    expect(banLevel(days, days[6])).toBeNull();
    const series = days.slice(0, 8).map((d, i) => ({ ...d, bans: i === 7 ? 180 : 100 }));
    expect(banLevel(series, series[7])).toBe(3);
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
  it('wertet eine kleine Stichprobe nicht als stabilen Betrieb', () => {
    const votes = [{ category: 'stable', mine: true, votes: 9 }];
    expect(feedback(votes).status).toBe('Zu wenig Daten');
    expect(feedback([...votes, { category: 'shipping', mine: false, votes: 3 }])).toMatchObject({
      total: 12,
      stable: 9,
      mine: 'stable',
      status: 'Mehrere Problemhinweise',
    });
  });
  it('zeigt den Monitor nur bei Vinted-Berechtigung im Teammenü', () => {
    expect(isMemberPage('/marketplaces/vinted/monitor', ['vinted'])).toBe(true);
    expect(isMemberPage('/marketplaces/vinted/monitor', ['finance'])).toBe(false);
  });
});
