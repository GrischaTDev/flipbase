import type { MarketplaceConnection } from '../../../shared/models/marketplace.models';

export interface VintedDraftListScope {
  readonly userId: string;
  readonly workspaceId: string;
  /** Ohne Konto umfasst die Liste alle verbundenen Konten. */
  readonly connectionId?: string;
  readonly query: string;
  readonly connections: readonly MarketplaceConnection[];
}

/** Schlüssel des letzten Stands der Flipbase-Entwürfe. */
export function vintedListingDraftsContext(scope: VintedDraftListScope): string {
  return JSON.stringify([
    JSON.stringify([scope.userId, scope.workspaceId]),
    scope.query,
    scope.connectionId,
    accountIds(scope),
  ]);
}

/** Schlüssel des letzten Stands der bei Vinted gespeicherten Entwürfe. */
export function vintedProviderDraftsContext(scope: VintedDraftListScope): string {
  return JSON.stringify([
    scope.userId,
    scope.workspaceId,
    scope.connectionId ?? null,
    scope.query,
    accountIds(scope),
  ]);
}

function accountIds({ connections, connectionId }: VintedDraftListScope) {
  return connections
    .filter((account) => !connectionId || account.connectionId === connectionId)
    .map((account) => [account.connectionId, account.externalAccountId]);
}
