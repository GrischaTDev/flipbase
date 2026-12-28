import type { BrowserInfo } from './cloud-browser-contracts.ts';
import type { BrowserSessionScope } from './marketplace-browser-session-broker.ts';
import {
  type AccountActionStoreOptions,
  type AccountActionTarget,
  SupabaseMarketplaceAccountActionStore,
} from './supabase-marketplace-account-action-store.ts';
import { SupabaseShippingLabelStore } from './supabase-shipping-label-store.ts';
import { SupabaseVintedImportWriter } from './supabase-vinted-import-writer.ts';
import { SupabaseVintedListingCache } from './supabase-vinted-listing-cache.ts';
import { SupabaseVintedProfileCache } from './supabase-vinted-profile-cache.ts';

export class AccountActionAuthorizationError extends Error {}

export function required<T>(method: T | undefined): T {
  if (!method) throw new Error('Browserfunktion nicht verfügbar');
  return method;
}
/** Wechselt vor dem ersten Schreibschritt in den verbindlich begonnenen Auftrag. */
export type AccountActionAuthorization = (() => Promise<void>) & {
  beforeWrite: () => Promise<void>;
};

export interface AccountActionStores {
  readonly options: AccountActionStoreOptions & { store: SupabaseMarketplaceAccountActionStore };
  readonly listings: SupabaseVintedListingCache;
  readonly profiles: SupabaseVintedProfileCache;
  readonly imports: SupabaseVintedImportWriter;
  readonly labels: SupabaseShippingLabelStore;
}

/** Alles, was eine einzelne Kontoaktion zum Ausführen braucht. */
export interface AccountActionRun extends AccountActionStores {
  readonly actionId: string;
  readonly scope: BrowserSessionScope;
  readonly target: AccountActionTarget;
  readonly payload: Record<string, unknown>;
  readonly account: string;
  readonly external: string;
  readonly sessionId: string;
  readonly browser: BrowserInfo;
  readonly authorize: AccountActionAuthorization;
}
export type AccountActionHandlers = Readonly<
  Record<string, (run: AccountActionRun) => Promise<Record<string, unknown>>>
>;

/** Eine unklare Schreibaktion, deren Ausgang bei Vinted nachgelesen wird. */
export interface AccountActionOutcomeCheck extends AccountActionStores {
  readonly scope: BrowserSessionScope;
  /** Der ursprüngliche Auftrag, dessen Ausgang offen ist. */
  readonly parent: Record<string, unknown>;
  readonly target: AccountActionTarget;
  readonly payload: Record<string, unknown>;
  readonly account: string;
  readonly external: string;
  readonly browser: BrowserInfo;
  readonly authorize: () => Promise<void>;
}
export interface AccountActionOutcome {
  readonly resolution: 'succeeded' | 'failed' | null;
  readonly providerResult: Record<string, unknown> | null;
  readonly cacheCommit?: () => Promise<unknown>;
}
export type AccountActionOutcomeChecks = Readonly<
  Record<string, (check: AccountActionOutcomeCheck) => Promise<AccountActionOutcome>>
>;
export const unresolvedOutcome: AccountActionOutcome = { resolution: null, providerResult: null };

/** Übernimmt eine bestätigte Änderung in den Zwischenspeicher; ein Fehler dort ändert das Ergebnis nicht. */
export async function updateCache(
  authorize: () => Promise<void>,
  result: Record<string, unknown>,
  action: () => Promise<unknown>,
): Promise<Record<string, unknown>> {
  if (result.status === 'confirmed') {
    try {
      await authorize();
      if ((await action()) === false) result.cache = 'pending';
    } catch {
      result.cache = 'pending';
    }
  }
  return result;
}
