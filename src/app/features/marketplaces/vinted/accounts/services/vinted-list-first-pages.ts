import { DestroyRef, Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import type {
  MarketplaceEntry,
  MarketplaceSnapshot,
} from '../../../shared/models/marketplace-read.models';
import type { MarketplaceConnection } from '../../../shared/models/marketplace.models';
import {
  vintedAccountEntryKey,
  type VintedAccountListPage,
  type VintedAccountListRequest,
} from '../models/vinted-account-list';

export interface VintedAccountListVersion {
  readonly key: string;
  readonly freshness: string;
}

const maxRememberedPages = 12;

export function vintedAccountListVersion(
  userId: string,
  connections: readonly MarketplaceConnection[],
  input: Omit<VintedAccountListRequest, 'connectionId' | 'cursor' | 'entryId'>,
): VintedAccountListVersion {
  return {
    key: JSON.stringify([
      userId,
      input.workspaceId,
      input.kind,
      input.query ?? '',
      input.filter ?? 'all',
      input.oldestFirst ?? false,
      connections.map((account) => [account.connectionId, account.externalAccountId]),
      ...(input.includeBanned === false ? ['without-banned'] : []),
    ]),
    freshness: JSON.stringify(
      connections.map((account) => [
        account.lastSyncedAt,
        account.accountBanned === true,
        account.status,
      ]),
    ),
  };
}

/**
 * Bewahrt die letzte Einstiegseite je „Alle Konten“-Ansicht auf, damit Bereichswechsel
 * sofort den bekannten Stand zeigen und im Hintergrund ohne Flackern abgleichen.
 */
export class VintedListFirstPages {
  private readonly pages = new Map<
    string,
    { readonly freshness: string | null; readonly page: VintedAccountListPage }
  >();
  private readonly inFlight = new Map<
    string,
    { readonly key: string; readonly promise: Promise<VintedAccountListPage> }
  >();
  private generation = 0;
  private readonly pendingReads = new Set<Map<string, MarketplaceEntry>>();

  /** Bereits gestartete Abfragen dürfen eine später bestätigte Bildänderung nicht verdrängen. */
  async readWithPublicationUpdates<T extends MarketplaceSnapshot | VintedAccountListPage>(
    read: () => Promise<T>,
  ): Promise<T> {
    const updates = new Map<string, MarketplaceEntry>();
    this.pendingReads.add(updates);
    try {
      const result = await read();
      if (!updates.size) return result;
      const current = (entry: MarketplaceEntry) =>
        updates.get(vintedAccountEntryKey(entry)) ?? entry;
      if ('publications' in result) {
        const page = result.publications;
        return { ...result, publications: { ...page, items: page.items.map(current) } };
      }
      if ('items' in result) return { ...result, items: result.items.map(current) };
      return result;
    } finally {
      this.pendingReads.delete(updates);
    }
  }

  updatePublication(entry: MarketplaceEntry): void {
    const key = vintedAccountEntryKey(entry);
    for (const updates of this.pendingReads) updates.set(key, entry);
    for (const pageKey of [...this.pages.keys()]) this.updateEntry(pageKey, entry);
  }

  get({ key }: Pick<VintedAccountListVersion, 'key'>): VintedAccountListPage | null {
    const cached = this.pages.get(key);
    if (!cached) return null;
    this.pages.delete(key);
    this.pages.set(key, cached);
    return cached.page;
  }

  isFresh({ key, freshness }: VintedAccountListVersion): boolean {
    return this.pages.get(key)?.freshness === freshness;
  }

  remember({ key, freshness }: VintedAccountListVersion, page: VintedAccountListPage): void {
    this.pages.delete(key);
    this.pages.set(key, { freshness, page });
    if (this.pages.size <= maxRememberedPages) return;
    const oldestKey = this.pages.keys().next().value;
    if (oldestKey !== undefined) this.pages.delete(oldestKey);
  }

  loadFirstPage(
    version: VintedAccountListVersion,
    read: () => Promise<VintedAccountListPage>,
  ): Promise<VintedAccountListPage> {
    const requestKey = JSON.stringify([version.key, version.freshness]);
    const running = this.inFlight.get(requestKey);
    if (running) return running.promise;
    const generation = this.generation;
    const promise = this.readWithPublicationUpdates(read);
    const entry = { key: version.key, promise };
    this.inFlight.set(requestKey, entry);
    promise.then(
      (page) => {
        if (this.inFlight.get(requestKey) === entry) this.inFlight.delete(requestKey);
        if (generation === this.generation) this.remember(version, page);
      },
      () => {
        if (this.inFlight.get(requestKey) === entry) this.inFlight.delete(requestKey);
      },
    );
    return promise;
  }

  updateEntry(key: string, entry: MarketplaceEntry): void {
    const cached = this.pages.get(key);
    if (!cached) return;
    const targetKey = vintedAccountEntryKey(entry);
    if (!cached.page.items.some((item) => vintedAccountEntryKey(item) === targetKey)) return;
    this.pages.delete(key);
    this.pages.set(key, {
      freshness: cached.freshness,
      page: {
        ...cached.page,
        items: cached.page.items.map((item) =>
          vintedAccountEntryKey(item) === targetKey ? entry : item,
        ),
      },
    });
  }

  invalidate(key: string): void {
    this.generation++;
    const cached = this.pages.get(key);
    // Beim Neuabruf bleibt der letzte lesbare Stand auch für einen späteren Bereichswechsel erhalten.
    if (cached) this.pages.set(key, { freshness: null, page: cached.page });
    for (const [requestKey, entry] of this.inFlight) {
      if (entry.key === key) this.inFlight.delete(requestKey);
    }
  }

  clear(): void {
    this.generation++;
    this.pendingReads.clear();
    this.pages.clear();
    this.inFlight.clear();
  }
}

/** Appweiter Einstiegsseiten-Cache für „Alle Konten“; leert sich bei Abmeldung und Nutzerwechsel. */
@Injectable({ providedIn: 'root' })
export class VintedListFirstPageCacheService {
  private readonly client = inject(SupabaseService, { optional: true })?.client;
  readonly pages = new VintedListFirstPages();
  private userId: string | null = null;

  constructor() {
    const subscription = this.client?.auth?.onAuthStateChange?.((event, session) => {
      const nextUserId = session?.user?.id ?? null;
      if (event === 'INITIAL_SESSION' && this.userId === null && nextUserId !== null) {
        this.userId = nextUserId;
        return;
      }
      if (event === 'SIGNED_OUT' || nextUserId !== this.userId) {
        this.userId = nextUserId;
        this.pages.clear();
      }
    });
    inject(DestroyRef).onDestroy(() => {
      subscription?.data?.subscription?.unsubscribe();
      this.pages.clear();
    });
  }
}
