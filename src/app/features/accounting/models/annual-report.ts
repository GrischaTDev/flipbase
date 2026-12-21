import { kinds, type Close } from './financial-close';

export function annualSummary(report: Close) {
  const months = new Map<string, { name: string; income: number; spending: number }>();
  for (const row of report.cash) {
    const month = row.paid.slice(0, 7);
    let entry = months.get(month);
    if (!entry) {
      entry = {
        name: new Date(month + '-01T12:00:00').toLocaleString('de-DE', { month: 'long' }),
        income: 0,
        spending: 0,
      };
      months.set(month, entry);
    }
    entry.income += Math.max(0, row.gross);
    entry.spending += Math.max(0, -row.gross);
  }
  return [...months.keys()].sort().map((key) => months.get(key)!);
}

const money = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
export async function annualPdf(report: Close, year: number, workspace: string) {
  if (
    report.issues.length ||
    !report.cash.length ||
    report.cash.some((r) => !r.paid.startsWith(year + '-'))
  ) {
    throw new Error('Zuerst die Zahlungen für das Steuerjahr prüfen.');
  }
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const normal = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const supported = new Set(normal.getCharacterSet());
  const ink = rgb(0.08, 0.13, 0.21),
    muted = rgb(0.31, 0.38, 0.48),
    teal = rgb(0.01, 0.44, 0.38),
    tint = rgb(0.94, 0.96, 0.98);
  const amount = (value: number) => money.format(value / 100);
  const title = 'EÜR-Jahresübersicht ' + year;
  doc.setTitle(title);
  let page = doc.addPage([595, 842]);
  function text(
    value: string,
    x: number,
    y: number,
    size = 10,
    weight = false,
    right = false,
    width = 510,
    color = ink,
  ) {
    const font = weight ? bold : normal;
    let line = Array.from(value.slice(0, 200), (c) => (supported.has(c.codePointAt(0)!) ? c : ' '))
      .join('')
      .trim();
    if (font.widthOfTextAtSize(line, size) > width) {
      while (line.length && font.widthOfTextAtSize(line + '…', size) > width)
        line = line.slice(0, -1);
      line += '…';
    }
    page.drawText(line, {
      x: right ? x - font.widthOfTextAtSize(line, size) : x,
      y,
      size,
      font,
      color,
    });
  }
  function header(heading: string) {
    text('Flipbase', 40, 793, 14, true);
    text(workspace, 555, 793, 10, false, true, 400, muted);
    text(heading, 40, 744, 23, true);
  }
  header(title);
  text(
    'Erfasste Zahlungen nach Zahlungstag  /  Stand ' + new Date().toLocaleDateString('de-DE'),
    40,
    718,
    10,
    false,
    false,
    510,
    muted,
  );
  page.drawRectangle({ x: 40, y: 613, width: 515, height: 82, color: tint });
  const totals = [
    ['Einnahmen', report.income],
    ['Ausgaben', report.spending],
    [report.result < 0 ? 'Fehlbetrag' : 'Überschuss', report.result],
  ] as const;
  totals.forEach(([label, value], i) => {
    text(label, 55 + i * 170, 669, 10, false, false, 145, muted);
    text(
      amount(value),
      55 + i * 170,
      638,
      15,
      true,
      false,
      154,
      i === 2 && value >= 0 ? teal : ink,
    );
  });
  const monthly = annualSummary(report);
  const cols = [40, 276, 414, 555];
  ['Monat', 'Einnahmen', 'Ausgaben', 'Ergebnis'].forEach((label, i) =>
    text(label, cols[i], 576, 10, true, i > 0),
  );
  monthly.forEach((m, index) => {
    const y = 550 - index * 22;
    text(m.name, 40, y);
    [m.income, m.spending, m.income - m.spending].forEach((v, i) =>
      text(amount(v), cols[i + 1], y, 10, false, true),
    );
  });
  const groupTop = 530 - monthly.length * 22;
  text('Ausgaben nach Art', 40, groupTop, 12, true);
  const groups = new Map<string, number>();
  for (const r of report.cash)
    if (r.gross < 0) {
      const name = {
        credit: 'Erstattungen',
        fee: 'Gebühren',
        shipping: 'Versand',
        purchase: 'Wareneinkäufe',
        expense: 'Betriebsausgaben',
        extra: 'Verkaufskosten',
        sale: 'Verkäufe',
      }[r.kind];
      groups.set(name, (groups.get(name) ?? 0) - r.gross);
    }
  if (!groups.size) text('Keine Ausgaben erfasst.', 40, groupTop - 25);
  [...groups].forEach(([name, value], i) => {
    text(name, 40, groupTop - 25 - i * 18);
    text(amount(value), 555, groupTop - 25 - i * 18, 10, false, true);
  });
  text(
    report.missing.length
      ? 'Ohne Zahlungstag und nicht eingerechnet: ' +
          report.missing.length +
          ' Positionen (siehe Anhang).'
      : 'Alle erfassten Positionen im Belegjahr haben einen Zahlungstag.',
    40,
    110,
    10,
    true,
  );
  text(
    'Arbeitshilfe für die Anlage EÜR. Prüfe Belege, weitere Kosten und steuerliche Sonderfälle.',
    40,
    87,
    10,
    false,
    false,
    515,
    muted,
  );
  text(
    'Diese Übersicht ersetzt keine Steuererklärung und wird nicht ans Finanzamt gesendet.',
    40,
    72,
    10,
    false,
    false,
    515,
    muted,
  );
  for (const [heading, rows, missing] of [
    ['Zahlungen ' + year, report.cash, false],
    ['Ohne Zahlungstag ' + year, report.missing, true],
  ] as const) {
    const sorted = [...rows].sort((a, b) =>
      (missing ? a.date : a.paid).localeCompare(missing ? b.date : b.paid),
    );
    sorted.forEach((row, i) => {
      const index = i % 17;
      if (index === 0) {
        page = doc.addPage([595, 842]);
        header(heading);
        text(
          missing
            ? 'Diese Beträge sind in den Jahressummen nicht enthalten.'
            : 'Einnahmen positiv, Ausgaben und Erstattungen negativ.',
          40,
          718,
          10,
          false,
          false,
          515,
          muted,
        );
        text(missing ? 'Belegdatum' : 'Zahlungstag', 40, 684, 10, true);
        text('Vorgang und Beleg', 130, 684, 10, true);
        text('Betrag', 555, 684, 10, true, true);
      }
      const y = 654 - index * 36;
      text((missing ? row.date : row.paid).split('-').reverse().join('.'), 40, y);
      text(row.title, 130, y, 10, true, false, 295);
      text(kinds[row.kind] + '  /  ' + row.reference, 130, y - 13, 9, false, false, 295, muted);
      text(amount(row.gross), 555, y, 10, false, true);
    });
  }
  doc.getPages().forEach((p, i) => {
    page = p;
    text(title, 40, 34, 9, false, false, 400, muted);
    text(i + 1 + ' / ' + doc.getPageCount(), 555, 34, 9, false, true, 85, muted);
  });
  return new Blob([new Uint8Array(await doc.save())], { type: 'application/pdf' });
}
