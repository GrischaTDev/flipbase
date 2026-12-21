import type { Close, Posting } from './financial-close';
import { kinds } from './financial-close';

export const accountLabels = {
  settlement: 'Verrechnung',
  regular_19: 'Erlöse 19 %',
  kleinunternehmer_19: 'Erlöse § 19',
  diff_25a: 'Erlöse § 25a',
  output: 'Umsatzsteuer',
  input: 'Vorsteuer',
  purchase: 'Wareneinkauf',
  expense: 'Betriebsausgaben',
  shipping: 'Versand',
  fee: 'Gebühren',
  extra: 'Verkaufskosten',
};
export type Account = keyof typeof accountLabels;
export type Accounts = Partial<Record<Account, string>>;
export function closingEntries(close: Close) {
  if (close.issues.length) throw new Error('Zuerst die Prüffälle klären.');
  const entries: {
    date: string;
    id: string;
    amount: number;
    debit: Account;
    credit: Account;
    text: string;
  }[] = [];
  function post(row: Posting, amount: number, debit: Account, credit: Account, date = row.date) {
    if (!amount) return;
    const text = kinds[row.kind] + ' ' + row.reference + ' ' + row.title;
    entries.push({
      id: row.id,
      date,
      amount: Math.abs(amount),
      debit: amount < 0 ? credit : debit,
      credit: amount < 0 ? debit : credit,
      text,
    });
  }
  for (const r of close.journal) {
    if (r.kind === 'sale' || r.kind === 'credit') {
      if (!r.mode) throw new Error('Steuerart fehlt.');
      post(r, r.gross - r.vat, 'settlement', r.mode);
      post(r, r.vat, 'settlement', 'output');
    } else post(r, -r.gross, r.kind, 'settlement');
  }
  // Rechnungseingang kann später als die Ausgabe liegen.
  for (const r of close.inputRows) post(r, r.input, 'input', 'expense', r.inputDay);
  return entries;
}
export function mapAccounts(close: Close, accounts: Accounts) {
  return closingEntries(close).map((r) => ({
    ...r,
    debit: accounts[r.debit] ?? '',
    credit: accounts[r.credit] ?? '',
  }));
}
export function euro(cents: number) {
  return (cents / 100).toFixed(2).replace('.', ',');
}
function csv(rows: string[][]) {
  return (
    '\uFEFF' +
    rows
      .map((row) =>
        row
          .map((cell) => {
            const clean = cell.replace(/[\p{Cc}]/gu, ' ').replace(/"/g, '""');
            return (
              '"' +
              (/^\s*[=+@-]/.test(clean) && !/^-\d+,\d{2}$/.test(clean) ? "'" : '') +
              clean +
              '"'
            );
          })
          .join(';'),
      )
      .join('\r\n') +
    '\r\n'
  );
}
export function cashCsv(close: Close) {
  return csv([
    [
      'Zahlungstag',
      'Vorgang',
      'Beleg',
      'Beschreibung',
      'Einnahme EUR',
      'Ausgabe EUR',
      'Quelle',
      'ID',
    ],
    ...close.cash.map((r) => [
      r.paid,
      kinds[r.kind],
      r.reference,
      r.title,
      euro(Math.max(0, r.gross)),
      euro(Math.max(0, -r.gross)),
      r.evidence,
      r.id,
    ]),
    ['', 'Summe', '', '', euro(close.income), euro(close.spending), '', ''],
    ['', 'Überschuss', '', '', euro(close.result), '', '', ''],
  ]);
}
export function taxCsv(close: Close) {
  return csv([
    [
      'Steuertag',
      'Vorgang',
      'Beleg',
      'Ursprungsverkauf',
      'Steuerart',
      'Brutto EUR',
      'USt EUR',
      'Vorsteuer EUR',
      'ID',
    ],
    ...close.journal
      .filter((r) => r.mode)
      .map((r) => [
        r.date,
        kinds[r.kind],
        r.reference,
        r.original ?? '',
        r.mode ?? '',
        euro(r.gross),
        euro(r.vat),
        '',
        r.id,
      ]),
    ...close.inputRows.map((r) => [
      r.inputDay,
      'Vorsteuer',
      r.reference,
      '',
      r.inputRate + ' %',
      euro(-r.gross),
      '',
      euro(r.input),
      r.id,
    ]),
  ]);
}
export async function makePackage(
  close: Close,
  period: string,
  datev: string,
  difference: string,
  accounts: Accounts,
) {
  if (close.issues.length) throw new Error('Ungeklärte Buchungen im Zeitraum.');
  const [{ default: JSZip }, { PDFDocument }] = await Promise.all([
    import('jszip'),
    import('pdf-lib'),
  ]);
  const zip = new JSZip();
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const lines = [
    'Flipbase  /  ' + period,
    'Finanzübersicht zur Prüfung',
    '',
    'Zahlungen in EUR',
    'Einnahmen     ' + euro(close.income),
    'Ausgaben     ' + euro(close.spending),
    'Überschuss     ' + euro(close.result),
    '',
    'Steuerjournal in EUR',
    'Umsatzsteuer nach Korrekturen     ' + euro(close.output),
    'Bestätigte Vorsteuer     ' + euro(close.input),
    'Saldo     ' + euro(close.output - close.input),
    '',
    'Prüfumfang',
    close.missing.length + ' Vorgänge ohne Zahlungsdatum im Belegzeitraum.',
    'Nur dokumentierte Zahlungen sind in der EÜR enthalten.',
    'Konten ohne Steuerautomatik. DATEV mit Festschreibung.',
    'Zahlungsausgleich und Sonderfälle mit der Kanzlei prüfen.',
    'Keine Steuererklärung. Keine Belegdateien enthalten.',
  ];
  lines.forEach((text, i) =>
    page.drawText(text, { x: 46, y: 790 - i * 31, size: i === 1 ? 22 : 12 }),
  );
  zip.file('Uebersicht.pdf', await pdf.save());
  if (datev) zip.file('EXTF_Buchungsstapel_' + period + '.csv', '\uFEFF' + datev);
  zip.file('EUER_Zahlungen.csv', cashCsv(close));
  zip.file('Steuerjournal.csv', taxCsv(close));
  zip.file('Differenzbesteuerung.csv', '\uFEFF' + difference);
  zip.file(
    'Konten.csv',
    csv([
      ['Verwendung', 'Konto'],
      ...Object.entries(accounts).map(([key, v]) => [accountLabels[key as Account], v]),
    ]),
  );
  zip.file(
    'Abstimmung.csv',
    csv([
      [
        'Belegdatum',
        'ID',
        'Beleg',
        'Beschreibung',
        'Betrag EUR',
        'Zahlung',
        'Abgleich',
        'Rechnungseingang',
        'Vorsteuer EUR',
      ],
      ...close.scoped.map((r) => [
        r.date,
        r.id,
        r.reference,
        r.title,
        euro(r.gross),
        r.paid,
        r.evidence,
        r.invoiceDate,
        euro(r.input),
      ]),
    ]),
  );
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}
