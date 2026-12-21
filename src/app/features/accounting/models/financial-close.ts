import type { Expense } from '../../../core/models/expense.models';
import type {
  Purchase,
  Sale,
  TaxCalculationResult,
  TaxMode,
} from '../../../core/models/flipbase.models';
import type { ReturnRecord } from '../../../core/models/return.models';
import type { BankTransaction } from '../../../core/models/bank-reconciliation.models';
import { totalPurchaseCost } from '../../purchases/utils/purchase-presentation';

export type Credit = Pick<
  ReturnRecord,
  'id' | 'sale_id' | 'credit_note_number' | 'refund_amount' | 'return_date'
>;
export type Payment = Pick<
  BankTransaction,
  'id' | 'match' | 'amount' | 'bookingDate' | 'currency' | 'status'
>;
export interface CloseSources {
  sales: readonly Sale[];
  taxes: readonly TaxCalculationResult[];
  purchases: readonly Purchase[];
  expenses: readonly Expense[];
  invoices: ReadonlyMap<string, string>;
  credits: readonly Credit[];
  bank: readonly Payment[];
  mode: TaxMode;
}
export const kinds = {
  sale: 'Verkauf',
  credit: 'Gutschrift',
  purchase: 'Wareneinkauf',
  expense: 'Betriebsausgabe',
  fee: 'Plattformgebühr',
  shipping: 'Versand',
  extra: 'Verkaufskosten',
};
export type Kind = keyof typeof kinds;
export interface Posting {
  key: string;
  kind: Kind;
  id: string;
  reference: string;
  title: string;
  date: string;
  paid: string;
  evidence: string;
  conflictDates?: string[];
  gross: number;
  vat: number;
  mode?: TaxMode;
  issue?: string;
  inputRate?: 7 | 19;
  invoiceId?: string;
  original?: string;
  lineId?: string;
}
export interface Decision {
  paid?: string;
  invoiceDate?: string;
  deductible?: boolean;
  exclude?: boolean;
  staleDates?: string[];
}
export function validDay(date: string): boolean {
  return (
    /^20\d\d-\d\d-\d\d$/.test(date) &&
    Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0, 10) === date
  );
}
function cents(value: number | null | undefined): number {
  if (
    value == null ||
    !Number.isFinite(value) ||
    value < 0 ||
    !Number.isSafeInteger(Math.round(value * 100)) ||
    Math.abs(value * 100 - Math.round(value * 100)) > 0.00001
  )
    throw new Error('Ein Betrag fehlt oder ist ungültig. Bitte die Buchungsdaten prüfen.');
  return Math.round(value * 100);
}
export function periodContains(date: string, year: number, period: string) {
  if (!validDay(date) || Number(date.slice(0, 4)) !== year) return false;
  const month = Number(date.slice(5, 7));
  return period === 'all' || period === date.slice(5, 7) || period === 'Q' + Math.ceil(month / 3);
}
export function buildPostings(data: CloseSources): Posting[] {
  const rows: Posting[] = [];
  const transactions = new Map<string, Payment[]>();
  for (const tx of data.bank) {
    if (tx.status !== 'booked' || !tx.match) continue;
    const key = tx.match.targetType + ':' + tx.match.targetId;
    const group = transactions.get(key) ?? [];
    group.push(tx);
    transactions.set(key, group);
  }
  function add(
    row: Omit<Posting, 'key' | 'paid' | 'evidence'>,
    paid = '',
    suffix = '',
    bankAmount = row.gross,
  ) {
    const key = row.kind + ':' + row.id + suffix;
    const bank =
      transactions.get((row.kind === 'expense' ? 'operating_expense' : row.kind) + ':' + row.id) ??
      [];
    const exact =
      bank.length === 1 &&
      bank[0].currency === 'EUR' &&
      Math.round(bank[0].amount * 100) === bankAmount;
    const bankDay = exact ? bank[0].bookingDate : '';
    if (
      !validDay(row.date) ||
      (paid && !validDay(paid)) ||
      bank.some((tx) => !validDay(tx.bookingDate))
    )
      throw new Error('Ungültiges Belegdatum bei ' + row.reference);
    const conflict = bank.length > 0 && (!exact || (!!paid && paid !== bankDay));
    rows.push({
      ...row,
      key,
      conflictDates: conflict
        ? [...bank.map((tx) => tx.bookingDate), ...(paid ? [paid] : [])]
        : undefined,
      paid: conflict ? '' : paid || bankDay,
      evidence: conflict
        ? 'Bankzuordnung prüfen'
        : bankDay
          ? 'Bank ' + bank[0].id
          : paid
            ? 'Zahlung erfasst'
            : 'Offen',
    });
  }
  const lines = new Map<string, TaxCalculationResult[]>();
  for (const tax of data.taxes) {
    const group = lines.get(tax.sale_id) ?? [];
    group.push(tax);
    lines.set(tax.sale_id, group);
  }
  const credits = new Map<string, Credit[]>();
  for (const credit of [...data.credits].sort(
    (a, b) => a.return_date.localeCompare(b.return_date) || a.id.localeCompare(b.id),
  )) {
    const group = credits.get(credit.sale_id) ?? [];
    group.push(credit);
    credits.set(credit.sale_id, group);
  }
  for (const sale of data.sales) {
    if (sale.voided_at) continue;
    const sales = lines.get(sale.id) ?? [];
    const gross = sales.reduce((n, t) => n + cents(t.gross_revenue), 0);
    const tax = sales.reduce((n, t) => n + cents(t.vat_amount), 0);
    const mode = sales[0]?.tax_mode;
    const source = {
      id: sale.id,
      reference: sale.record_number || sale.id,
      date: sale.sale_date,
      title: sales[0]?.item_title || sale.platform,
    };
    const issue =
      !sales.length || sales.some((t) => t.calculation_status !== 'complete')
        ? 'Kosten prüfen'
        : gross !== cents(sale.sale_price_total ?? sale.sale_price)
          ? 'Verkaufsbetrag prüfen'
          : undefined;
    sales.forEach((t, index) =>
      add(
        {
          ...source,
          title: t.item_title,
          lineId: sale.lines?.[index]?.id,
          kind: 'sale',
          gross: cents(t.gross_revenue),
          vat: cents(t.vat_amount),
          mode: t.tax_mode,
          issue,
        },
        '',
        sales.length === 1 ? '' : ':' + index,
        gross,
      ),
    );
    if (!sales.length) add({ ...source, kind: 'sale', gross: 0, vat: 0, issue });
    const fees: [Kind, number][] = [
      ['fee', cents(sale.platform_fee ?? 0)],
      ['shipping', cents(sale.shipping_cost ?? 0)],
      [
        'extra',
        sale.cost_entries?.length
          ? sale.cost_entries.reduce((n, c) => n + cents(c.amount), 0)
          : cents(sale.packaging_cost ?? 0) + cents(sale.other_costs ?? 0),
      ],
    ];
    for (const [kind, cost] of fees) if (cost) add({ ...source, kind, gross: -cost, vat: 0 });
    let refunded = 0,
      remainingTax = tax;
    const refunds = credits.get(sale.id) ?? [];
    credits.delete(sale.id);
    let ambiguous = false;
    for (const credit of refunds) {
      const amount = cents(credit.refund_amount);
      refunded += amount;
      const full = refunded === gross;
      // Bei einer einzigen vollständigen Erstattung ist jede Ursprungsposition eindeutig.
      if (
        full &&
        refunds.length === 1 &&
        sales.length > 1 &&
        amount &&
        credit.credit_note_number &&
        credit.return_date >= sale.sale_date
      ) {
        sales.forEach((line, index) =>
          add(
            {
              kind: 'credit',
              id: credit.id,
              reference: credit.credit_note_number,
              original: sale.id,
              title: 'Zu ' + source.reference + ' · ' + line.item_title,
              lineId: sale.lines?.[index]?.id,
              date: credit.return_date,
              gross: -cents(line.gross_revenue),
              vat: -cents(line.vat_amount),
              mode: line.tax_mode,
              issue,
            },
            '',
            ':' + index,
          ),
        );
        continue;
      }
      const multi = sales.length !== 1 || (sale.lines?.[0]?.quantity ?? 1) !== 1;
      const marginCost = mode === 'diff_25a' ? cents(sales[0]?.tax_purchase_cost ?? 0) : 0;
      const after =
        full || mode === 'kleinunternehmer_19'
          ? 0
          : Math.round((Math.max(0, gross - refunded - marginCost) * 19) / 119);
      ambiguous =
        ambiguous ||
        sales.some((t) => t.tax_mode !== mode) ||
        credit.return_date < sale.sale_date ||
        refunded > gross ||
        !amount ||
        !credit.credit_note_number ||
        (!full && multi) ||
        after > remainingTax;
      add({
        kind: 'credit',
        id: credit.id,
        reference: credit.credit_note_number,
        original: sale.id,
        title: 'Zu ' + source.reference,
        date: credit.return_date,
        gross: -amount,
        vat: after - remainingTax,
        mode,
        issue: issue || (ambiguous ? 'Gutschrift oder Positionszuordnung prüfen' : undefined),
      });
      remainingTax = after;
    }
    if (
      (sale.returned_at && !refunds.length) ||
      (sale.refund_amount != null && cents(sale.refund_amount) !== refunded)
    )
      throw new Error('Gutschriften für ' + source.reference + ' sind unvollständig.');
  }
  if (credits.size)
    throw new Error('Mindestens eine Gutschrift hat keinen aktiven Ursprungsverkauf.');
  for (const p of data.purchases) {
    if (p.entry_status && p.entry_status !== 'finalized') continue;
    const cost = totalPurchaseCost(p);
    add({
      kind: 'purchase',
      id: p.id,
      reference: p.record_number || p.id,
      date: p.purchase_date,
      title: p.title,
      gross: -cents(cost ?? 0),
      vat: 0,
      issue: cost == null ? 'Einkaufspreis fehlt' : undefined,
    });
  }
  for (const e of data.expenses) {
    if (e.deleted_at) continue;
    const inputRate =
      data.mode !== 'kleinunternehmer_19' && (e.vat_rate === 7 || e.vat_rate === 19)
        ? e.vat_rate
        : undefined;
    add(
      {
        kind: 'expense',
        id: e.id,
        reference: e.id,
        date: e.expense_date,
        title: e.title,
        gross: -cents(e.gross_amount),
        vat: 0,
        inputRate,
        invoiceId: data.invoices.get(e.id),
        issue: e.status === 'paid' && !e.payment_date ? 'Zahlungsdatum fehlt' : undefined,
      },
      e.status === 'paid' ? (e.payment_date ?? '') : '',
    );
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date) || a.key.localeCompare(b.key));
}
export function closePeriod(
  rows: Posting[],
  year: number,
  period: string,
  decisions: ReadonlyMap<string, Decision>,
) {
  const includes = (date: string) => periodContains(date, year, period);
  const reviewed = rows.map((row) => {
    const d = decisions.get(row.key);
    const paid = d?.paid ?? row.paid;
    const exclude = !!d?.exclude && row.kind !== 'sale' && row.kind !== 'credit';
    const invoiceDate = d?.invoiceDate ?? '';
    const deductible = !!(d?.deductible && row.invoiceId && row.inputRate && !exclude);
    const inputDay =
      deductible && validDay(invoiceDate) ? (row.date > invoiceDate ? row.date : invoiceDate) : '';
    const input = inputDay
      ? Math.round((-row.gross * (row.inputRate ?? 0)) / (100 + (row.inputRate ?? 0)))
      : 0;
    const issue = d?.staleDates
      ? 'Beleg geändert. Prüfung zurücksetzen oder neu erfassen.'
      : !paid && (row.conflictDates || row.paid)
        ? 'Zahlungszuordnung prüfen'
        : deductible && !inputDay
          ? 'Rechnungseingang fehlt'
          : paid && !validDay(paid)
            ? 'Zahlungsdatum prüfen'
            : row.issue === 'Zahlungsdatum fehlt' && paid
              ? undefined
              : row.issue;
    return {
      ...row,
      originalPayment: row.paid,
      staleDates: d?.staleDates,
      paid,
      invoiceDate,
      exclude,
      inputDay,
      input,
      issue,
      evidence: exclude
        ? 'Doppelerfassung ausgeschlossen'
        : d?.paid !== undefined
          ? 'Manuell geprüft'
          : row.evidence,
    };
  });
  const active = reviewed.filter((r) => !r.exclude);
  const scoped = reviewed.filter(
    (r) =>
      includes(r.date) ||
      includes(r.paid) ||
      includes(r.originalPayment) ||
      includes(r.inputDay) ||
      r.conflictDates?.some(includes) ||
      r.staleDates?.some(includes),
  );
  const journal = active.filter((r) => includes(r.date));
  const cash = active.filter((r) => includes(r.paid));
  const inputRows = active.filter((r) => r.input && includes(r.inputDay));
  const output = journal.reduce((n, r) => n + r.vat, 0);
  const input = inputRows.reduce((n, r) => n + r.input, 0);
  const income = cash.filter((r) => r.gross > 0).reduce((n, r) => n + r.gross, 0);
  const spending = cash.filter((r) => r.gross < 0).reduce((n, r) => n - r.gross, 0);
  const issues = scoped.filter((r) => !r.exclude && r.issue);
  const missing = active.filter((r) => !r.paid && r.gross && includes(r.date));
  return {
    reviewed,
    scoped,
    journal,
    cash,
    inputRows,
    issues,
    missing,
    output,
    input,
    income,
    spending,
    result: income - spending,
  };
}
export type Close = ReturnType<typeof closePeriod>;
