import type { Accounts } from './close-export';
import { validDay, type Decision, type Posting } from './financial-close';

export type AccountSets = Partial<Record<'SKR03' | 'SKR04', Accounts>>;
export interface Review {
  revision: number;
  decisions: Record<
    string,
    { basis: string; paid?: string; invoiceDate?: string; deductible?: boolean; exclude?: boolean }
  >;
  accounts: AccountSets;
}

// Nur dieselbe Beleggrundlage darf eine frühere Prüfung übernehmen.
function basis(r: Posting) {
  return JSON.stringify([
    r.lineId,
    r.date,
    r.gross,
    r.vat,
    r.mode,
    r.inputRate,
    r.invoiceId,
    r.original,
    r.paid,
    r.evidence,
    r.conflictDates,
    r.issue,
  ]);
}
export function restoreDecisions(rows: Posting[], review: Review) {
  const values = new Map<string, Decision>();
  for (const r of rows) {
    const saved = review.decisions[r.key];
    if (!saved) continue;
    const { basis: expected, ...decision } = saved;
    const staleDates = [decision.paid, decision.invoiceDate].filter(
      (date): date is string => !!date,
    );
    values.set(r.key, expected === basis(r) ? decision : { staleDates });
  }
  return values;
}

export function prepareReview(
  rows: Posting[],
  saved: Review,
  values: ReadonlyMap<string, Decision>,
  accounts: AccountSets,
) {
  const decisions = { ...saved.decisions };
  let changed = false;
  for (const r of rows) {
    const d = values.get(r.key);
    if (d?.staleDates) continue;
    const old = saved.decisions[r.key];
    const paid = d?.paid === r.paid ? undefined : d?.paid;
    const invoiceDate = d?.deductible && !d.exclude ? d.invoiceDate : undefined;
    if (
      (paid !== undefined && !validDay(paid)) ||
      (d?.deductible &&
        !d.exclude &&
        (!r.invoiceId || !r.inputRate || !invoiceDate || !validDay(invoiceDate)))
    )
      return null;
    if (!paid && !d?.exclude && !invoiceDate) {
      if (old) {
        delete decisions[r.key];
        changed = true;
      }
      continue;
    }
    const next = {
      basis: basis(r),
      ...(paid ? { paid } : {}),
      ...(d?.exclude ? { exclude: true } : {}),
      ...(invoiceDate ? { invoiceDate, deductible: true } : {}),
    };
    if (
      old?.basis !== next.basis ||
      old.paid !== paid ||
      old.exclude !== next.exclude ||
      old.invoiceDate !== invoiceDate
    ) {
      decisions[r.key] = next;
      changed = true;
    }
  }
  for (const chart of ['SKR03', 'SKR04'] as const) {
    const entries = Object.entries(accounts[chart] ?? {});
    const numbers = entries.map(([, v]) => v);
    if (numbers.some((v) => !/^[1-9]\d{3}$/.test(v)) || new Set(numbers).size !== numbers.length)
      return null;
    const original = saved.accounts[chart] ?? {};
    if (
      entries.length !== Object.keys(original).length ||
      entries.some(([k, v]) => original[k as keyof Accounts] !== v)
    )
      changed = true;
  }
  return changed ? { revision: saved.revision + 1, decisions, accounts } : saved;
}
