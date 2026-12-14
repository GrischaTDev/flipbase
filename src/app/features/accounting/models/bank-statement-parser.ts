import { BankTransaction } from '../../../core/models/bank-reconciliation.models';
import { createSecureClientUuid } from '../../../core/utils/client-identity';

export const MAX_BANK_FILE_BYTES = 10 * 1024 * 1024;

export const MAX_BANK_TRANSACTIONS = 5000;

export function assertBankTextSize(text: string): void {
  if (
    text.length > MAX_BANK_FILE_BYTES ||
    new TextEncoder().encode(text).byteLength > MAX_BANK_FILE_BYTES
  )
    throw new Error('Kontoauszüge dürfen höchstens 10 MiB groß sein.');
}

function assertBankTransactionCount(count: number): void {
  if (count > MAX_BANK_TRANSACTIONS)
    throw new Error('Ein Kontoauszug darf höchstens 5000 Transaktionen enthalten.');
}

/**
 * Parses German bank CSV formats (Sparkasse, DKB, Volksbank, N26, Commerzbank, PayPal).
 */
export function parseCsv(content: string): BankTransaction[] {
  assertBankTextSize(content);
  const lines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) return [];

  // Detect delimiter
  const firstLine = lines[0];
  const delimiter = firstLine.includes(';') ? ';' : ',';

  const headers = parseCsvLine(lines[0], delimiter).map((h) => h.toLowerCase().trim());

  // Detect column indexes
  let dateIdx = headers.findIndex(
    (h) =>
      h.includes('datum') ||
      h.includes('buchungstag') ||
      h.includes('wertstellung') ||
      h.includes('date'),
  );
  let purposeIdx = headers.findIndex(
    (h) =>
      h.includes('verwendungszweck') ||
      h.includes('buchungstext') ||
      h.includes('beschreibung') ||
      h.includes('description') ||
      h.includes('details'),
  );
  let nameIdx = headers.findIndex(
    (h) =>
      h.includes('beguenstigter') ||
      h.includes('begünstigter') ||
      h.includes('zahlungsempfänger') ||
      h.includes('zahlungspflichtiger') ||
      h.includes('auftraggeber') ||
      h.includes('name') ||
      h.includes('partner'),
  );
  const ibanIdx = headers.findIndex((h) => h.includes('iban') || h.includes('kontonummer'));
  let amountIdx = headers.findIndex(
    (h) =>
      h.includes('betrag') || h.includes('umsatz') || h.includes('amount') || h.includes('wert'),
  );

  // Fallbacks if header matching fails
  if (dateIdx === -1) dateIdx = 0;
  if (nameIdx === -1) nameIdx = 1;
  if (purposeIdx === -1) purposeIdx = 2;
  if (amountIdx === -1) amountIdx = headers.length - 1;

  const results: BankTransaction[] = [];

  for (let i = 1; i < lines.length; i++) {
    const row = parseCsvLine(lines[i], delimiter);
    if (row.length <= 1) continue;

    const rawDate = row[dateIdx] || '';
    const rawPurpose = row[purposeIdx] || '';
    const rawName = row[nameIdx] || 'Unbekannter Partner';
    const rawIban = ibanIdx !== -1 ? row[ibanIdx] : undefined;
    const rawAmount = row[amountIdx] || '0';

    const bookingDate = normalizeDate(rawDate);
    const amount = normalizeAmount(rawAmount);

    if (!bookingDate || isNaN(amount)) continue;

    assertBankTransactionCount(results.length + 1);
    results.push({
      id: createSecureClientUuid(),
      bookingDate,
      counterpartyName: rawName.trim(),
      counterpartyIban: rawIban?.trim(),
      purpose: rawPurpose.trim(),
      amount,
      currency: 'EUR',
      sourceFormat: 'csv_sparkasse',
      status: 'pending',
    });
  }

  return results;
}

/**
 * Parses standard MT940 SWIFT bank statement text files.
 */
export function parseMt940(content: string): BankTransaction[] {
  assertBankTextSize(content);
  const results: BankTransaction[] = [];
  const blocks = content.split(':61:');
  assertBankTransactionCount(blocks.length - 1);

  for (let i = 1; i < blocks.length; i++) {
    const block = blocks[i];
    const lines = block.split(/\r?\n/);
    const headerLine = lines[0];

    // Parse :61: YYMMDD[MMDD]C/D Amount
    // Example: 2608150815CR149,99NTRFNONREF
    const dateMatch = headerLine.match(/^(\d{6})/);
    let bookingDate = new Date().toISOString().split('T')[0];
    if (dateMatch) {
      const yy = '20' + dateMatch[1].substring(0, 2);
      const mm = dateMatch[1].substring(2, 4);
      const dd = dateMatch[1].substring(4, 6);
      bookingDate = `${yy}-${mm}-${dd}`;
    }

    const isCredit = headerLine.includes('CR') || headerLine.includes('C');
    const amountMatch = headerLine.match(/[CD]R?([0-9]+[,.][0-9]{2})/);
    let amount = 0;
    if (amountMatch) {
      amount = parseFloat(amountMatch[1].replace(',', '.'));
      if (!isCredit) amount = -amount;
    }

    // Parse :86: Purpose and counterparty
    let purpose = '';
    let counterpartyName = 'SEPA Überweisung';

    const tag86Idx = block.indexOf(':86:');
    if (tag86Idx !== -1) {
      const raw86 = block
        .substring(tag86Idx + 4)
        .replace(/\r?\n/g, ' ')
        .trim();
      purpose = raw86;

      // Try extracting sub-tags (e.g. ?20, ?32)
      const nameMatch = raw86.match(/\?32([^?]+)/) || raw86.match(/NAME:([^,]+)/);
      if (nameMatch) {
        counterpartyName = nameMatch[1].trim();
      }
    }

    assertBankTransactionCount(results.length + 1);
    results.push({
      id: createSecureClientUuid(),
      bookingDate,
      counterpartyName,
      purpose,
      amount,
      currency: 'EUR',
      sourceFormat: 'mt940',
      status: 'pending',
    });
  }

  return results;
}

/**
 * Parses CAMT.053 XML standard ISO 20022 bank statements.
 */
export function parseCamt053Xml(xmlString: string): BankTransaction[] {
  assertBankTextSize(xmlString);
  const results: BankTransaction[] = [];
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlString, 'text/xml');
  const entries = xmlDoc.getElementsByTagName('Ntry');
  assertBankTransactionCount(entries.length);

  for (const ntry of Array.from(entries)) {
    // Date
    const dtElement = ntry.getElementsByTagName('Dt')[0];
    const rawDate = dtElement?.textContent || new Date().toISOString().split('T')[0];

    // Amount & Indicator
    const amtElement = ntry.getElementsByTagName('Amt')[0];
    const cdtDbtInd = ntry.getElementsByTagName('CdtDbtInd')[0]?.textContent || 'CRDT';
    let amount = parseFloat(amtElement?.textContent || '0');
    if (cdtDbtInd === 'DBIT') amount = -amount;

    // Currency
    const currency = amtElement?.getAttribute('Ccy') || 'EUR';

    // Counterparty & Purpose
    const dbtrNm = ntry.getElementsByTagName('Dbtr')[0]?.getElementsByTagName('Nm')[0]?.textContent;
    const cdtrNm = ntry.getElementsByTagName('Cdtr')[0]?.getElementsByTagName('Nm')[0]?.textContent;
    const counterpartyName = (amount > 0 ? dbtrNm : cdtrNm) || 'Bankkunde';

    const iban = ntry.getElementsByTagName('IBAN')[0]?.textContent;
    const ustrd = ntry.getElementsByTagName('Ustrd')[0]?.textContent || 'SEPA Zahlung';

    results.push({
      id: createSecureClientUuid(),
      bookingDate: rawDate,
      counterpartyName,
      counterpartyIban: iban,
      purpose: ustrd,
      amount,
      currency,
      sourceFormat: 'camt053',
      status: 'pending',
    });
  }
  return results;
}

// --- Helper Methods ---

function parseCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (const char of line) {
    if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  result.push(current.trim());
  return result;
}

function normalizeDate(dateStr: string): string {
  const clean = dateStr.replace(/['"]/g, '').trim();
  // Format: DD.MM.YYYY or DD.MM.YY
  const deMatch = clean.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})/);
  if (deMatch) {
    const day = deMatch[1].padStart(2, '0');
    const month = deMatch[2].padStart(2, '0');
    let year = deMatch[3];
    if (year.length === 2) year = '20' + year;
    return `${year}-${month}-${day}`;
  }

  // Format: YYYY-MM-DD
  const isoMatch = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return clean;

  return '';
}

function normalizeAmount(amountStr: string): number {
  const clean = amountStr.replace(/['"€\s]/g, '').trim();

  // Check if format is German: 1.234,56
  if (clean.includes(',') && !clean.includes('.')) {
    return parseFloat(clean.replace(',', '.'));
  }
  if (clean.includes('.') && clean.includes(',')) {
    // 1.234,56 -> 1234.56
    return parseFloat(clean.replace(/\./g, '').replace(',', '.'));
  }
  return parseFloat(clean);
}
