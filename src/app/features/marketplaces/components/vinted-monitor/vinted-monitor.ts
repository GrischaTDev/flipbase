import type { Database, Tables } from '../../../../core/models/supabase.types';

export type DsaDay = Omit<Tables<'vinted_dsa_days'>, 'id'>;
export type MarketRow = Database['public']['Functions']['vinted_monitor_market']['Returns'][number];
export type Vote = Database['public']['Functions']['vinted_monitor_feedback']['Returns'][number];
export const categories = [
  { value: 'stable', label: 'Läuft stabil' },
  { value: 'shipping', label: 'Versandscheine' },
  { value: 'visibility', label: 'Sichtbarkeit / 0 Aufrufe' },
  { value: 'login', label: 'Anmeldung' },
  { value: 'messages', label: 'Nachrichten' },
  { value: 'payouts', label: 'Auszahlungen' },
];
const reasons: Record<string, string> = {
  STATEMENT_CATEGORY_SCAMS_AND_FRAUD: 'Betrug und Täuschung',
  STATEMENT_CATEGORY_UNSAFE_AND_PROHIBITED_PRODUCTS: 'Unsichere oder verbotene Produkte',
  STATEMENT_CATEGORY_OTHER_VIOLATION_TC: 'Sonstiger AGB-Verstoß',
  STATEMENT_CATEGORY_INTELLECTUAL_PROPERTY_INFRINGEMENTS: 'Geistiges Eigentum',
  STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH: 'Unzulässige Äußerungen',
  UNKNOWN: 'Keine Angabe',
};
export const reason = (day: DsaDay) => reasons[day.top_category] ?? day.top_category;
export const number = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 0 });
export const date = (day: string) => day.split('-').reverse().join('.');
export const percent = (n: number, base: number) =>
  base > 0
    ? (n / base).toLocaleString('de-DE', { style: 'percent', maximumFractionDigits: 1 })
    : '–';
export const change = (n: number, base: number) =>
  base > 0
    ? ((n - base) / base).toLocaleString('de-DE', {
        style: 'percent',
        maximumFractionDigits: 1,
        signDisplay: 'exceptZero',
      })
    : '–';
export const levels = ['Ruhig', 'Normal', 'Erhöht', 'Ausreißer'];
export function level(bans: number, mean: number) {
  const ratio = bans / mean;
  return ratio < 0.8 ? 0 : ratio < 1.2 ? 1 : ratio < 1.8 ? 2 : 3;
}
export function feedback(votes: Vote[]) {
  const total = votes.reduce((sum, v) => sum + v.votes, 0);
  const stable = votes.find((v) => v.category === 'stable')?.votes ?? 0;
  return {
    total,
    stable,
    mine: votes.find((v) => v.mine)?.category,
    status:
      total < 10
        ? 'Zu wenig Daten'
        : (total - stable) / total >= 0.25
          ? 'Mehrere Problemhinweise'
          : 'Überwiegend stabil',
    issues: categories
      .slice(1)
      .map((c) => ({ ...c, count: votes.find((v) => v.category === c.value)?.votes ?? 0 })),
  };
}

// Bei einer Lücke beginnt die Vergleichsreihe neu. Ein fehlender Tag ist keine Null.
export function continuousDays(rows: DsaDay[]) {
  const sorted = [...new Map(rows.map((d) => [d.day, d])).values()].sort((a, b) =>
    b.day.localeCompare(a.day),
  );
  const first = sorted[0];
  if (!first) return [];
  const gap = sorted.findIndex(
    (d, i) => Date.parse(first.day) - Date.parse(d.day) !== i * 86400000,
  );
  return sorted.slice(0, gap < 0 ? 30 : Math.min(30, gap)).reverse();
}
export const mean = (days: DsaDay[], key: 'bans' | 'products') =>
  days.reduce((sum, d) => sum + d[key], 0) / days.length;

export function activity(rows: MarketRow[], kind: string) {
  const cells = Array<number>(56).fill(0);
  for (const row of rows) if (row.kind === kind) cells[Number(row.label)] = row.recent;
  return { cells, peak: Math.max(...cells), total: cells.reduce((sum, n) => sum + n, 0) };
}
