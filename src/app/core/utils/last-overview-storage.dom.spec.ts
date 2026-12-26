import { beforeEach, describe, expect, it } from 'vitest';
import {
  type LastOverview,
  clearLastOverviews,
  isCheckRequiredFirst,
  readLastOverview,
  requireCheckFirst,
  saveLastOverview,
} from './last-overview-storage';

const savedAt = new Date(2026, 11, 26, 18, 42).getTime();
const period = {
  sales: 1,
  salesWithoutCost: 0,
  revenue: 10,
  grossProfit: 5,
  buckets: [],
  platforms: [],
};
function overview(change: Partial<LastOverview> = {}): LastOverview {
  return {
    userId: 'user-1',
    workspaceId: 'workspace-1',
    role: 'owner',
    permissions: '[]',
    shop: false,
    savedAt,
    range: 'month',
    platform: 'all',
    today: '2026-12-26',
    marketplaces: ['vinted'],
    data: {
      current: period,
      previous: period,
      rows: [],
      hasSales: true,
      soldPlatforms: ['vinted'],
      purchaseDrafts: 0,
      openPackages: [],
    },
    ...change,
  };
}
const read = (year: number, month: number, day: number, userId = 'user-1') =>
  readLastOverview(userId, new Date(year, month - 1, day, 19));

describe('Letzter Stand der Übersicht auf dem Gerät', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('gibt den Stand nur derselben Person zurück', () => {
    saveLastOverview(overview());
    expect(read(2026, 12, 26)).toMatchObject(overview());
    expect(read(2026, 12, 26, 'user-2')).toBeNull();
  });

  it('entfernt beim Speichern die Stände anderer Personen', () => {
    saveLastOverview(overview());
    saveLastOverview(overview({ userId: 'user-2' }));
    expect(localStorage).toHaveLength(1);
    expect(read(2026, 12, 26)).toBeNull();
  });

  it('trennt Fenster mit eigener Kontoauswahl vom Standardkonto', () => {
    saveLastOverview(overview());
    sessionStorage.setItem('flipbase_workspace:user-1', 'workspace-2');
    expect(read(2026, 12, 26)).toBeNull();
    saveLastOverview(overview({ workspaceId: 'workspace-2' }));
    expect(read(2026, 12, 26)?.workspaceId).toBe('workspace-2');
    sessionStorage.clear();
    expect(read(2026, 12, 26)?.workspaceId).toBe('workspace-1');
  });

  it('löscht einen Stand nach sieben Tagen und einen aus der Zukunft', () => {
    saveLastOverview(overview({ range: 'year' }));
    expect(read(2027, 1, 3)).toBeNull();
    expect(localStorage).toHaveLength(0);
    saveLastOverview(overview());
    expect(read(2026, 12, 25)).toBeNull();
    expect(localStorage).toHaveLength(0);
  });

  it.each([
    ['today', '2026-12-26', [2026, 12, 27], false],
    ['last_7_days', '2026-12-26', [2026, 12, 28], true],
    ['month', '2026-12-26', [2026, 12, 31], true],
    ['month', '2026-12-26', [2027, 1, 1], false],
    ['year', '2026-12-26', [2027, 1, 1], false],
  ] as const)('zeigt %s vom %s am %j: %s', (range, today, [year, month, day], shown) => {
    saveLastOverview(overview({ range, today }));
    expect(read(year, month, day) !== null).toBe(shown);
  });

  it('verwirft unlesbare Stände und solche in einem anderen Aufbau', () => {
    saveLastOverview(overview());
    const key = localStorage.key(0)!;
    const stored = JSON.parse(localStorage.getItem(key)!);
    for (const value of [
      { ...stored, format: 0 },
      { ...stored, range: 'decade' },
      { ...stored, data: { ...stored.data, current: { sales: 1 } } },
    ]) {
      localStorage.setItem(key, JSON.stringify(value));
      expect(read(2026, 12, 26)).toBeNull();
      expect(localStorage).toHaveLength(0);
    }
    for (const value of ['{', 'null', '{}']) {
      localStorage.setItem(key, value);
      expect(read(2026, 12, 26)).toBeNull();
    }
  });

  it('löscht nur die eigenen Einträge', () => {
    localStorage.setItem('flipbase_theme', 'dark');
    saveLastOverview(overview());
    clearLastOverviews();
    expect(localStorage).toHaveLength(1);
  });

  it('verlangt nach einer gescheiterten Prüfung zuerst wieder bestätigte Werte', () => {
    expect(isCheckRequiredFirst()).toBe(false);
    expect(requireCheckFirst()).toBe(true);
    expect(isCheckRequiredFirst()).toBe(true);
    saveLastOverview(overview());
    expect(isCheckRequiredFirst()).toBe(false);
  });
});
