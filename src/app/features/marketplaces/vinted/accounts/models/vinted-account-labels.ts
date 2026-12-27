import type { MarketplaceConnection } from '../../../shared/models/marketplace.models';

type NamedAccount = Pick<MarketplaceConnection, 'connectionId' | 'displayName'>;

export function vintedAccountLabels(
  accounts: readonly NamedAccount[],
): ReadonlyMap<string, string> {
  const accountsByName = new Map<string, NamedAccount[]>();
  const nameKey = (account: NamedAccount) =>
    account.displayName.trim().normalize('NFKC').toLocaleLowerCase('de-DE');
  for (const account of accounts) {
    const key = nameKey(account);
    const matchingAccounts = accountsByName.get(key);
    if (matchingAccounts) matchingAccounts.push(account);
    else accountsByName.set(key, [account]);
  }

  return new Map(
    accounts.map((account) => {
      const matchingAccounts = accountsByName.get(nameKey(account)) ?? [];
      if (matchingAccounts.length < 2) return [account.connectionId, account.displayName];

      let suffixLength = 6;
      while (
        suffixLength < account.connectionId.length &&
        matchingAccounts.some(
          (other) =>
            other.connectionId !== account.connectionId &&
            other.connectionId.endsWith(account.connectionId.slice(-suffixLength)),
        )
      )
        suffixLength++;
      return [
        account.connectionId,
        `${account.displayName} · ${account.connectionId.slice(-suffixLength)}`,
      ];
    }),
  );
}

export function vintedAccountInitials(label: string): string {
  return label
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word.charAt(0))
    .join('')
    .toLocaleUpperCase('de-DE');
}

/** Liefert den stabilen Farbindex (0–3) eines Kontos innerhalb der Kontoliste. */
export function vintedAccountColorIndex(
  connectionId: string | null | undefined,
  accounts: readonly Pick<MarketplaceConnection, 'connectionId'>[],
): number {
  if (!connectionId) return 0;
  const index = accounts.findIndex((account) => account.connectionId === connectionId);
  return index >= 0 ? index % 4 : 0;
}
