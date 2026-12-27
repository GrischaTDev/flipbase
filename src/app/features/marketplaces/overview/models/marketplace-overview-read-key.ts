import type { MarketplaceId } from '../../../../core/services/marketplace-settings.service';
import type { MarketplaceOverviewAccount } from './marketplace-overview.models';

export function overviewAccountsReadKey(workspaceId: string, platform: MarketplaceId): string {
  return `marketplace-overview-accounts:${JSON.stringify([workspaceId, platform])}`;
}

/** Ein neu verbundenes, gesperrtes oder getrenntes Konto zeigt keinen früheren Bestand. */
export function overviewListingsReadKey(
  account: MarketplaceOverviewAccount,
  allPages: boolean,
): string {
  return `marketplace-overview-listings:${JSON.stringify([
    account.workspaceId,
    account.platform,
    account.connectionId,
    account.externalAccountId,
    account.authorizationVersion,
    account.status,
    !!account.accountBanned,
    allPages,
  ])}`;
}

export function kleinanzeigenAccountsReadKey(workspaceId: string): string {
  return `kleinanzeigen-accounts:${workspaceId}`;
}

/** Zuletzt gezeigter Stand, getrennt vom einmalig vorbereiteten Abruf. */
export function lastReadKey(key: string): string {
  return `last-${key}`;
}
