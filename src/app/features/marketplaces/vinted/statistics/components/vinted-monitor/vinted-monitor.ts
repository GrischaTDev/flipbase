import type { Database, Tables } from '../../../../../../core/models/supabase.types';

export type DsaDay = Omit<Tables<'vinted_dsa_days'>, 'id'>;
export type MarketRow = Database['public']['Functions']['vinted_monitor_market']['Returns'][number];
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
  return sorted.slice(0, gap < 0 ? sorted.length : gap).reverse();
}

export function banTrend(days: DsaDay[], day: DsaDay) {
  const end = days.indexOf(day) + 1;
  if (end < 21) return null;
  const mean = days.slice(end - 21, end).reduce((sum, d) => sum + d.bans, 0) / 21;
  return mean ? { mean, level: level(day.bans, mean) } : null;
}
