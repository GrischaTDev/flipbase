import { describe, it, expect } from 'vitest';
import type { Sale, TaxCalculationResult, Purchase } from '../../../core/models/flipbase.models';
import type { Expense } from '../../../core/models/expense.models';
import {
  buildPostings,
  closePeriod,
  type CloseSources,
  type Decision,
  type Payment,
} from './financial-close';
import { cashCsv, closingEntries, taxCsv, mapAccounts, makePackage } from './close-export';
import { prepareReview, restoreDecisions, type Review } from './close-review';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { annualPdf, annualSummary } from './annual-report';

const sale = {
  id: 's',
  sale_date: '2026-01-30',
  sale_price: 219,
  platform: 'ebay',
  shipping_cost: 4,
  platform_fee: 5,
} as Sale;
const tax = {
  sale_id: 's',
  gross_revenue: 219,
  tax_mode: 'diff_25a',
  tax_purchase_cost: 100,
  vat_amount: 19,
  calculation_status: 'complete',
  item_title: '=ABC',
} as TaxCalculationResult;
const expense = {
  id: 'e',
  expense_date: '2026-01-03',
  payment_date: '2026-03-01',
  status: 'paid',
  gross_amount: 119,
  vat_rate: 19,
  title: '-Büro',
} as Expense;
const tx = {
  id: 'bank',
  amount: 219,
  currency: 'EUR',
  bookingDate: '2026-02-01',
  status: 'booked',
  match: { targetType: 'sale', targetId: 's' },
} as Payment;
const credits = [
  {
    id: 'g',
    sale_id: 's',
    refund_amount: 119,
    return_date: '2026-02-03',
    credit_note_number: 'GS-1',
  },
];
const base: CloseSources = {
  sales: [sale],
  taxes: [tax],
  expenses: [expense],
  purchases: [],
  mode: 'diff_25a',
  credits,
  invoices: new Map([['e', 'invoice']]),
  bank: [tx],
};
const choices = new Map<string, Decision>([
  ['expense:e', { deductible: true, invoiceDate: '2026-02-18' }],
  ['credit:g', { paid: '2026-02-04' }],
]);
function run(period: string, data: Partial<CloseSources> = {}, edits = choices) {
  return closePeriod(buildPostings({ ...base, ...data }), 2026, period, edits);
}
describe('Finanzabschluss', () => {
  it('trennt Leistung, Rechnungseingang, Erstattung und Zahlungsfluss', () => {
    expect(run('01')).toMatchObject({ output: 1900, input: 0, result: 0 });
    expect(run('02')).toMatchObject({ output: -1900, input: 1900, result: 10000 });
    expect(run('03')).toMatchObject({ output: 0, input: 0, result: -11900 });
    expect(run('Q1').result).toBe(-1900);
    expect(taxCsv(run('02'))).toContain('"GS-1";"s"');
    expect(cashCsv(run('03'))).toContain("'-Büro");
  });
  it('gleicht nur exakt gebuchte Zahlungen ab und zählt sie einmal je Position', () => {
    const ambiguous = { bank: [tx, { ...tx, id: 'b2' }] };
    const feb = run('02', ambiguous);
    expect(feb.issues).toHaveLength(1);
    expect(feb.scoped).toContain(feb.issues[0]);
    expect(run('03', ambiguous).issues).toHaveLength(0);
    const resolved = new Map(choices).set('sale:s', { paid: '2026-02-02' });
    expect(run('02', ambiguous, resolved).income).toBe(21900);
    expect(run('02', ambiguous, resolved).issues).toHaveLength(0);
    expect(run('02', {}, new Map([['sale:s', { paid: '' }]])).issues).toHaveLength(1);
    expect(run('02', { bank: [{ ...tx, status: 'matched' }] }).income).toBe(0);
    const report = run('02', {
      taxes: [
        { ...tax, gross_revenue: 100, vat_amount: 0 },
        { ...tax, gross_revenue: 119 },
      ],
      credits: [],
    });
    expect(report.income).toBe(21900);
    expect(report.cash).toHaveLength(2);
  });
  it('berücksichtigt Ausgaben, Gebühren, Versand und bezahlte Einkäufe ohne doppelten Wareneinsatz', () => {
    const edits = new Map(choices);
    for (const k of ['purchase:p', 'fee:s', 'shipping:s']) edits.set(k, { paid: '2026-03-05' });
    const purchase = {
      id: 'p',
      title: 'Artikel',
      purchase_date: '2026-01-01',
      purchase_price: 100,
    } as Purchase;
    const report = run(
      '03',
      { purchases: [purchase, { ...purchase, id: 'draft', entry_status: 'draft' }] },
      edits,
    );
    expect(report.spending).toBe(22800);
    expect(report.cash).toHaveLength(4);
    edits.set('expense:e', { exclude: true });
    expect(run('03', {}, edits).spending).toBe(900);
  });
  it('berechnet Vorsteuer nur bei Bestätigung mit Beleg und zulässigem Modus', () => {
    expect(run('02', { mode: 'kleinunternehmer_19' }).input).toBe(0);
    expect(run('02', { invoices: new Map() }).input).toBe(0);
    expect(run('02', {}, new Map()).input).toBe(0);
    expect(run('02', { expenses: [{ ...expense, gross_amount: 10.7, vat_rate: 7 }] }).input).toBe(
      70,
    );
    expect(run('01', {}, new Map([['expense:e', { deductible: true }]])).issues).toHaveLength(1);
  });
  it('bucht bei einer Regelbesteuerung nur die Steueränderung und gleicht Rundungsreste aus', () => {
    const report = run('all', {
      taxes: [{ ...tax, tax_mode: 'regular_19', vat_amount: 34.97 }],
      credits: [
        ...credits,
        { ...credits[0], id: 'g2', refund_amount: 100, return_date: '2026-03-02' },
      ],
    });
    expect(report.output).toBe(0);
    expect(report.issues).toHaveLength(0);
    expect(
      closingEntries(report)
        .filter((r) => r.id === 'g')
        .map((r) => r.amount),
    ).toEqual([10000, 1900]);
  });
  it('kehrt vollständig erstattete Positionen nach ursprünglicher Steuerart um', () => {
    const report = run('02', {
      taxes: [
        { ...tax, gross_revenue: 119, tax_mode: 'regular_19' },
        { ...tax, gross_revenue: 100, vat_amount: 0 },
      ],
      credits: [{ ...credits[0], refund_amount: 219 }],
    });
    expect(report.issues).toHaveLength(0);
    expect(report.output).toBe(-1900);
    expect(report.journal.map((r) => [r.mode, r.gross])).toEqual([
      ['regular_19', -11900],
      ['diff_25a', -10000],
    ]);
  });
  it('sperrt ungeklärte Teilgutschriften und unvollständige Quellen', () => {
    expect(() =>
      closingEntries(run('02', { sales: [{ ...sale, lines: [{ quantity: 2 }] } as Sale] })),
    ).toThrow('Prüffälle');
    expect(() => run('02', { sales: [{ ...sale, refund_amount: 10 }] })).toThrow('unvollständig');
    expect(() => run('02', { sales: [] })).toThrow('Ursprungsverkauf');
  });
  it('erzeugt getrennte Gegenbuchungen und ein lesbares ZIP', async () => {
    const close = run('02');
    const accounts = {
      diff_25a: '8200',
      settlement: '1200',
      input: '1576',
      output: '1776',
      expense: '4900',
    };
    expect(mapAccounts(close, accounts).map((r) => [r.debit, r.credit, r.amount])).toEqual([
      ['8200', '1200', 10000],
      ['1776', '1200', 1900],
      ['1576', '4900', 1900],
    ]);
    const zip = await makePackage(close, '2026-02', 'EXTF', 'Journal', accounts);
    const result = await JSZip.loadAsync(await zip.arrayBuffer());
    expect(await result.file('Steuerjournal.csv')?.async('string')).toContain('GS-1');
    expect(await result.file('Uebersicht.pdf')?.async('string')).toMatch(/^%PDF/);
    expect(await result.file('Abstimmung.csv')?.async('string')).toContain('2026-02-18');
  });
});

describe('Gespeicherte Finanzprüfung', () => {
  const empty: Review = { revision: 0, decisions: {}, accounts: {} };
  const rows = buildPostings(base);
  const charts = { SKR03: { expense: '4900' }, SKR04: { expense: '6300' } };
  it('übernimmt Beleg und Zahlung monatsübergreifend und erkennt unveränderte Werte', () => {
    const saved = prepareReview(rows, empty, choices, charts)!;
    expect(saved.revision).toBe(1);
    const restored = restoreDecisions(rows, JSON.parse(JSON.stringify(saved)));
    expect(closePeriod(rows, 2026, '02', restored)).toMatchObject({ input: 1900, result: 10000 });
    expect(prepareReview(rows, saved, restored, charts)).toBe(saved);
    expect(prepareReview(rows, empty, new Map([['sale:s', { paid: tx.bookingDate }]]), {})).toBe(
      empty,
    );
    restored.delete('expense:e');
    const reset = prepareReview(rows, saved, restored, charts)!;
    expect(reset.decisions['expense:e']).toBeUndefined();
    expect(reset.decisions['credit:g'].paid).toBe('2026-02-04');
  });
  it('setzt die ursprüngliche Freigabe bei geänderten Rechnungen oder Beträgen aus', () => {
    const saved = prepareReview(rows, empty, choices, charts)!;
    for (const changed of [
      buildPostings({ ...base, invoices: new Map([['e', 'replacement']]) }),
      buildPostings({ ...base, expenses: [{ ...expense, gross_amount: 120 }] }),
    ]) {
      const decisions = restoreDecisions(changed, saved);
      expect(decisions.get('expense:e')).toEqual({ staleDates: ['2026-02-18'] });
      expect(closePeriod(changed, 2026, '02', decisions).issues).toHaveLength(1);
      expect(closePeriod(changed, 2026, '02', decisions).input).toBe(0);
      expect(closePeriod(changed, 2026, '01', decisions).issues).toHaveLength(1);
      expect(prepareReview(changed, saved, decisions, charts)).toBe(saved);
    }
  });
  it('speichert weder ungültige Tage noch unvollständige Vorsteuer oder doppelte Konten', () => {
    for (const decision of [{ paid: '2026-02-31' }, { deductible: true }]) {
      expect(prepareReview(rows, empty, new Map([['expense:e', decision]]), {})).toBeNull();
    }
    expect(
      prepareReview(rows, empty, choices, { SKR03: { expense: '4900', input: '4900' } }),
    ).toBeNull();
    expect(prepareReview(rows, empty, choices, { SKR03: { expense: '49' } })).toBeNull();
  });
});

describe('Jahresübersicht für Kleinunternehmer', () => {
  it('gruppiert ausschließlich Zahlungen, einschließlich Erstattungen und zeitversetzter Kosten', async () => {
    const report = run('all', { mode: 'kleinunternehmer_19' });
    expect(annualSummary(report)).toEqual([
      { name: 'Februar', income: 21900, spending: 11900 },
      { name: 'März', income: 0, spending: 11900 },
    ]);
    const file = await annualPdf(report, 2026, 'Laden 👕');
    const pdf = await PDFDocument.load(await file.arrayBuffer());
    expect(pdf.getTitle()).toBe('EÜR-Jahresübersicht 2026');
    expect(pdf.getPageCount()).toBe(3);
  });
  it('stoppt für leere Jahre, unklare Zuordnungen oder jahresfremde Zahlungen', async () => {
    for (const [report, year] of [
      [run('01'), 2026],
      [run('all', { bank: [tx, tx] }), 2026],
      [run('all'), 2025],
    ] as const) {
      await expect(annualPdf(report, year, 'Firma')).rejects.toThrow('Zahlungen');
    }
  });
});
