/** Letzter gelesener Vinted-Geldbeutelstand eines Kontos, Beträge in Cent. */
export interface VintedWalletBalance {
  readonly connectionId: string;
  readonly availableCents: number;
  readonly pendingCents: number;
  readonly currency: string;
  readonly hasBankAccount: boolean;
  readonly observedAt: string;
}

/** Summe je Währung; verschiedene Währungen werden nie zusammengerechnet. */
export interface VintedWalletTotal {
  readonly currency: string;
  readonly availableCents: number;
  readonly pendingCents: number;
}

const maxCents = 100_000_000_000;

function cents(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maxCents
    ? value
    : null;
}

/** Prüft eine Tabellenzeile; unbekannte oder unvollständige Zeilen werden verworfen. */
export function parseVintedWalletBalanceRow(row: unknown): VintedWalletBalance | null {
  if (!row || typeof row !== 'object') return null;
  const value = row as Record<string, unknown>;
  const availableCents = cents(value['available_cents']);
  const pendingCents = cents(value['pending_cents']);
  const { connection_id: connectionId, currency, has_bank_account: hasBankAccount } = value;
  const observedAt = value['observed_at'];
  if (
    typeof connectionId !== 'string' ||
    availableCents === null ||
    pendingCents === null ||
    typeof currency !== 'string' ||
    !/^[A-Z]{3}$/.test(currency) ||
    typeof hasBankAccount !== 'boolean' ||
    typeof observedAt !== 'string' ||
    !Number.isFinite(Date.parse(observedAt))
  )
    return null;
  return { connectionId, availableCents, pendingCents, currency, hasBankAccount, observedAt };
}

export function vintedWalletTotals(
  balances: readonly VintedWalletBalance[],
): readonly VintedWalletTotal[] {
  const totals = new Map<string, VintedWalletTotal>();
  for (const balance of balances) {
    const previous = totals.get(balance.currency);
    totals.set(balance.currency, {
      currency: balance.currency,
      availableCents: (previous?.availableCents ?? 0) + balance.availableCents,
      pendingCents: (previous?.pendingCents ?? 0) + balance.pendingCents,
    });
  }
  return [...totals.values()].sort((first, second) =>
    first.currency.localeCompare(second.currency),
  );
}
