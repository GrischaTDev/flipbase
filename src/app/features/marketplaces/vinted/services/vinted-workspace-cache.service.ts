import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { LastKnownValuesService } from '../../../../core/services/last-known-values.service';
import { SupabaseService } from '../../../../core/services/supabase.service';
import type { MarketplaceSyncSchedule } from '../accounts/models/marketplace-sync-schedule';
import type { MarketplaceConnection } from '../../shared/models/marketplace.models';
import type {
  MarketplaceAccountPreview,
  MarketplaceEntry,
  MarketplacePage,
  MarketplaceSnapshot,
} from '../../shared/models/marketplace-read.models';
import type { MarketplaceOverviewListing } from '../../overview/models/marketplace-overview.models';
import type {
  VintedListingDraftCursor,
  VintedListingDraftOverview,
} from '../listings/services/vinted-listing-draft.service';
import type { VintedMediaLibrarySnapshot } from '../photos/services/vinted-media-library.service';
import type { VintedMediaAsset } from '../photos/models/vinted-media-library';
import type { FavoriteMessageSettings } from '../messages/models/vinted-favorite-messages';

export type CachedDiscountSettings = Pick<
  FavoriteMessageSettings,
  'workspaceId' | 'legacy' | 'legacyEnabledConnectionIds' | 'enabled'
>;

export interface CachedVintedConnections {
  readonly connections: readonly MarketplaceConnection[];
  readonly canManage: boolean;
}

export interface CachedVintedSnapshot {
  readonly lastSyncedAt: string | null;
  readonly snapshot: MarketplaceSnapshot;
}

export interface CachedVintedAccountPreview {
  readonly lastSyncedAt: string | null;
  readonly preview: MarketplaceAccountPreview;
}

export interface CachedVintedCloudCapacity {
  readonly used: number;
  readonly free: number;
}

export interface CachedVintedListingDrafts {
  readonly rows: readonly VintedListingDraftOverview[];
  readonly cursor: VintedListingDraftCursor | null;
  readonly pages: number;
  readonly scrollY?: number;
  readonly viewMode?: 'grid' | 'list';
}

export interface CachedVintedProviderDrafts {
  readonly rows: readonly MarketplaceOverviewListing[];
  readonly cursor: string | null;
  readonly pages: number;
}

const CLOUD_SETUP_AVAILABILITY = 'vinted-cloud-setup-availability:';
const MAX_CACHED_CONNECTIONS = 10;
const MAX_CACHED_SNAPSHOTS = 15;
const MAX_CACHED_CONVERSATIONS = 50;
const MAX_CACHED_PREVIEWS = 50;
const MAX_CACHED_CAPACITIES = 10;
const MAX_CACHED_DRAFTS = 10;
const MAX_CACHED_PROVIDER_DRAFTS = 10;
const MAX_CACHED_MEDIA_LIBRARIES = 5;

function setLru<K, V>(map: Map<K, V>, key: K, value: V, limit: number): void {
  map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function getLru<K, V>(map: Map<K, V>, key: K): V | null {
  const value = map.get(key);
  if (value === undefined) return null;
  map.delete(key);
  map.set(key, value);
  return value;
}

/**
 * Hält gelesene Vinted-Ansichtsdaten innerhalb derselben Nutzersitzung bereit,
 * damit Seiten- und Kontowechsel sofort den letzten bekannten Stand ohne leere
 * Ladezustände zeigen. Leert sich vollständig bei Abmeldung oder Nutzerwechsel.
 */
function syncScheduleKey(account: MarketplaceConnection): string {
  return JSON.stringify([
    account.workspaceId,
    account.connectionId,
    account.externalAccountId,
    account.status,
  ]);
}

@Injectable({ providedIn: 'root' })
export class VintedWorkspaceCacheService {
  private readonly pending = new Map<string, Promise<unknown>>();
  private readContext: object | null | undefined;
  private readonly revision = signal(0);
  readonly connectionRevision = this.revision.asReadonly();
  readonly discountSettings = new Map<string, CachedDiscountSettings>();
  private readonly syncSchedules = new Map<string, MarketplaceSyncSchedule>();
  stagedMedia: readonly VintedMediaAsset[] = [];
  private readonly client = inject(SupabaseService, { optional: true })?.client;
  private readonly connections = new Map<string, CachedVintedConnections>();
  private readonly snapshots = new Map<string, CachedVintedSnapshot>();
  private readonly conversationPages = new Map<string, MarketplacePage<MarketplaceEntry>>();
  private readonly accountPreviews = new Map<string, CachedVintedAccountPreview>();
  private readonly cloudCapacities = new Map<string, CachedVintedCloudCapacity>();
  private readonly lastKnown = inject(LastKnownValuesService);
  private readonly listingDrafts = new Map<string, CachedVintedListingDrafts>();
  private readonly providerDrafts = new Map<string, CachedVintedProviderDrafts>();
  private readonly mediaLibraries = new Map<string, VintedMediaLibrarySnapshot>();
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
        this.clear();
      }
    });
    inject(DestroyRef).onDestroy(() => {
      subscription?.data?.subscription?.unsubscribe();
      this.clear();
    });
  }

  clear(): void {
    this.stagedMedia = [];
    this.revision.update((value) => value + 1);
    this.pending.clear();
    this.discountSettings.clear();
    this.syncSchedules.clear();
    this.connections.clear();
    this.snapshots.clear();
    this.conversationPages.clear();
    this.accountPreviews.clear();
    this.cloudCapacities.clear();
    this.listingDrafts.clear();
    this.providerDrafts.clear();
    this.mediaLibraries.clear();
  }

  clearContext(contextKey: string): void {
    for (const account of this.connections.get(contextKey)?.connections ?? []) {
      this.invalidateAccountPreview(account.workspaceId, account.connectionId);
    }
    this.stagedMedia = [];
    this.revision.update((value) => value + 1);
    this.pending.clear();
    this.discountSettings.clear();
    this.syncSchedules.clear();
    this.mediaLibraries.clear();
    this.listingDrafts.clear();
    this.providerDrafts.clear();
    this.connections.delete(contextKey);
    const prefix = `${contextKey}\0`;
    for (const key of [...this.snapshots.keys()]) {
      if (key.startsWith(prefix)) this.snapshots.delete(key);
    }
    for (const key of [...this.conversationPages.keys()]) {
      if (key.startsWith(prefix)) this.conversationPages.delete(key);
    }
    this.deleteCloudSetupAvailability(contextKey);
  }

  /** Zuletzt bestätigter Zeitplan; ein anderer Verbindungszustand kann ihn geändert haben. */
  getSyncSchedule(account: MarketplaceConnection): MarketplaceSyncSchedule | null {
    return this.syncSchedules.get(syncScheduleKey(account)) ?? null;
  }

  setSyncSchedule(account: MarketplaceConnection, schedule: MarketplaceSyncSchedule | null): void {
    if (schedule) this.syncSchedules.set(syncScheduleKey(account), schedule);
    else this.syncSchedules.delete(syncScheduleKey(account));
  }

  getConnections(contextKey: string): CachedVintedConnections | null {
    return getLru(this.connections, contextKey);
  }

  setConnections(contextKey: string, value: CachedVintedConnections): void {
    const previous = this.connections.get(contextKey);
    for (const account of previous?.connections ?? []) {
      if (
        !value.connections.some(
          (next) =>
            next.connectionId === account.connectionId &&
            next.externalAccountId === account.externalAccountId,
        )
      ) {
        this.deleteSnapshot(contextKey, account.connectionId);
        this.clearConnectionConversations(contextKey, account.connectionId);
        this.invalidateAccountPreview(account.workspaceId, account.connectionId);
      }
    }
    setLru(this.connections, contextKey, value, MAX_CACHED_CONNECTIONS);
    if (
      !previous ||
      previous.canManage !== value.canManage ||
      previous.connections.length !== value.connections.length ||
      value.connections.some((item, index) => {
        const old = previous.connections[index];
        return (
          old.connectionId !== item.connectionId ||
          old.externalAccountId !== item.externalAccountId ||
          old.lastSyncedAt !== item.lastSyncedAt ||
          old.status !== item.status ||
          old.accountBanned !== item.accountBanned
        );
      })
    )
      this.revision.update((version) => version + 1);
  }

  bindReadContext(context: object | null): boolean {
    if (this.readContext === context) return false;
    const changed = this.readContext !== undefined;
    this.readContext = context;
    if (changed) this.clear();
    return changed;
  }

  readOnce<T>(key: readonly unknown[], read: () => Promise<T>): Promise<T> {
    const id = JSON.stringify(key);
    const running = this.pending.get(id);
    if (running) return running as Promise<T>;
    const request = read();
    const done = () => {
      if (this.pending.get(id) === request) this.pending.delete(id);
    };
    this.pending.set(id, request);
    request.then(done, done);
    return request;
  }

  invalidateRead(key: readonly unknown[]): void {
    this.pending.delete(JSON.stringify(key));
  }

  forgetDraft(id: string): void {
    for (const [key, cached] of this.listingDrafts) {
      if (cached.rows.some((row) => row.id === id))
        this.listingDrafts.set(key, {
          ...cached,
          rows: cached.rows.filter((row) => row.id !== id),
        });
    }
  }

  getSnapshot(contextKey: string, connectionId: string): CachedVintedSnapshot | null {
    return getLru(this.snapshots, `${contextKey}\0${connectionId}`);
  }

  setSnapshot(
    contextKey: string,
    connectionId: string,
    lastSyncedAt: string | null,
    snapshot: MarketplaceSnapshot,
  ): void {
    setLru(
      this.snapshots,
      `${contextKey}\0${connectionId}`,
      { lastSyncedAt, snapshot },
      MAX_CACHED_SNAPSHOTS,
    );
  }

  deleteSnapshot(contextKey: string, connectionId: string): void {
    this.snapshots.delete(`${contextKey}\0${connectionId}`);
  }

  getConversationPage(
    contextKey: string,
    connectionId: string,
    conversationId: string,
  ): MarketplacePage<MarketplaceEntry> | null {
    return getLru(this.conversationPages, `${contextKey}\0${connectionId}\0${conversationId}`);
  }

  setConversationPage(
    contextKey: string,
    connectionId: string,
    conversationId: string,
    page: MarketplacePage<MarketplaceEntry>,
  ): void {
    setLru(
      this.conversationPages,
      `${contextKey}\0${connectionId}\0${conversationId}`,
      page,
      MAX_CACHED_CONVERSATIONS,
    );
  }

  clearConnectionConversations(contextKey: string, connectionId: string): void {
    const prefix = `${contextKey}\0${connectionId}\0`;
    for (const key of [...this.conversationPages.keys()]) {
      if (key.startsWith(prefix)) this.conversationPages.delete(key);
    }
  }

  getAccountPreview(
    userId: string,
    workspaceId: string,
    connectionId: string,
  ): CachedVintedAccountPreview | null {
    return getLru(this.accountPreviews, `${userId}\0${workspaceId}\0${connectionId}`);
  }

  setAccountPreview(
    userId: string,
    workspaceId: string,
    connectionId: string,
    lastSyncedAt: string | null,
    preview: MarketplaceAccountPreview,
  ): void {
    setLru(
      this.accountPreviews,
      `${userId}\0${workspaceId}\0${connectionId}`,
      { lastSyncedAt, preview },
      MAX_CACHED_PREVIEWS,
    );
  }

  invalidateAccountPreview(workspaceId: string, connectionId: string): void {
    const suffix = `\0${workspaceId}\0${connectionId}`;
    for (const key of [...this.accountPreviews.keys()]) {
      if (key.endsWith(suffix)) this.accountPreviews.delete(key);
    }
  }

  getCloudCapacity(userId: string, workspaceId: string): CachedVintedCloudCapacity | null {
    return getLru(this.cloudCapacities, `${userId}\0${workspaceId}`);
  }

  setCloudCapacity(userId: string, workspaceId: string, capacity: CachedVintedCloudCapacity): void {
    setLru(this.cloudCapacities, `${userId}\0${workspaceId}`, capacity, MAX_CACHED_CAPACITIES);
  }

  getCloudSetupAvailability(contextKey: string): boolean | null {
    return this.lastKnown.readFromDevice<boolean>(CLOUD_SETUP_AVAILABILITY + contextKey);
  }

  setCloudSetupAvailability(contextKey: string, allowed: boolean): void {
    this.lastKnown.storeOnDevice(CLOUD_SETUP_AVAILABILITY + contextKey, allowed);
  }

  deleteCloudSetupAvailability(contextKey: string): void {
    this.lastKnown.forget(CLOUD_SETUP_AVAILABILITY + contextKey);
  }

  getListingDrafts(contextKey: string): CachedVintedListingDrafts | null {
    return getLru(this.listingDrafts, contextKey);
  }

  setListingDrafts(contextKey: string, value: CachedVintedListingDrafts): void {
    setLru(this.listingDrafts, contextKey, value, MAX_CACHED_DRAFTS);
  }

  getProviderDrafts(contextKey: string): CachedVintedProviderDrafts | null {
    return getLru(this.providerDrafts, contextKey);
  }

  setProviderDrafts(contextKey: string, value: CachedVintedProviderDrafts): void {
    setLru(this.providerDrafts, contextKey, value, MAX_CACHED_PROVIDER_DRAFTS);
  }

  getMediaLibrary(userId: string, workspaceId: string): VintedMediaLibrarySnapshot | null {
    return getLru(this.mediaLibraries, `${userId}\0${workspaceId}`);
  }

  setMediaLibrary(userId: string, workspaceId: string, snapshot: VintedMediaLibrarySnapshot): void {
    setLru(this.mediaLibraries, `${userId}\0${workspaceId}`, snapshot, MAX_CACHED_MEDIA_LIBRARIES);
  }
}
