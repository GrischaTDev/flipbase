/** Vinted-Geldbeutelstand eines Kontos; nur Beträge, keine Buchungen oder Bankdaten. */
export interface VintedWalletBalance {
  readonly availableCents: number;
  readonly pendingCents: number;
  readonly currency: string;
  readonly hasBankAccount: boolean;
  readonly observedAt: string;
}

/** Gemessen am 04.12.2026: Vinteds Geldbeutelseite liest genau diesen Stand. */
export const vintedWalletBalancePath = '/api/v2/wallet/invoices/current';

const maxCents = 100_000_000_000;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Betrag als Dezimaltext exakt in Cent; Gleitkommarechnung würde Cent verfälschen. */
function cents(value: unknown): { cents: number; currency: string } | null {
  const money = record(value);
  const currency = money?.['currency_code'];
  const raw = money?.['amount'];
  const amount = typeof raw === 'number' && Number.isFinite(raw) ? String(raw) : raw;
  const match =
    typeof amount === 'string' ? /^([0-9]{1,9})(?:\.([0-9]{1,2}))?$/.exec(amount.trim()) : null;
  if (!match || typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return null;
  const total = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0') || '0');
  return Number.isSafeInteger(total) && total <= maxCents ? { cents: total, currency } : null;
}

/** Liest nur verfügbares Guthaben, ausstehenden Betrag und den Bankkontohinweis. */
export function parseVintedWalletBalance(
  value: unknown,
  observedAt: string,
): VintedWalletBalance | null {
  const body = record(value);
  const available = cents(body?.['balance']);
  const pending = cents(body?.['pending_balance']);
  const hasBankAccount = body?.['has_bank_account'];
  if (
    !available ||
    !pending ||
    available.currency !== pending.currency ||
    typeof hasBankAccount !== 'boolean' ||
    !Number.isFinite(Date.parse(observedAt))
  )
    return null;
  return {
    availableCents: available.cents,
    pendingCents: pending.cents,
    currency: available.currency,
    hasBankAccount,
    observedAt: new Date(observedAt).toISOString(),
  };
}

/** Prüft einen bereits geparsten Stand an Prozessgrenzen erneut, ohne Zusatzfelder. */
export function isVintedWalletBalance(value: unknown): value is VintedWalletBalance {
  const wallet = record(value);
  const amount = (entry: unknown) =>
    typeof entry === 'number' && Number.isSafeInteger(entry) && entry >= 0 && entry <= maxCents;
  return (
    wallet !== null &&
    Object.keys(wallet).length === 5 &&
    amount(wallet['availableCents']) &&
    amount(wallet['pendingCents']) &&
    typeof wallet['currency'] === 'string' &&
    /^[A-Z]{3}$/.test(wallet['currency']) &&
    typeof wallet['hasBankAccount'] === 'boolean' &&
    typeof wallet['observedAt'] === 'string' &&
    Number.isFinite(Date.parse(wallet['observedAt']))
  );
}
