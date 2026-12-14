import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import type {
  VintedProfileChanges,
  VintedProfileDetails,
} from '../models/vinted-profile-edit.models';
import type { VintedListingPhotoArrangement } from '../models/vinted-listing-edit-form';
import { AuthService } from '../../../core/services/auth.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import type {
  AccountScope,
  MarketplaceConnection,
  MarketplaceMetrics,
} from '../models/marketplace.models';
import type { VintedListingDescription } from '../models/vinted-listing-description';
import type {
  VintedListingContent,
  VintedListingCurrentContent,
} from '../../../../../supabase/functions/_shared/marketplace-listing-contracts';
import {
  observeVintedListingMetrics,
  type VintedListingMetricChange,
  type VintedListingMetricChanges,
} from '../models/vinted-listing-metric-change';
import type {
  MarketplaceEntry,
  MarketplaceEntryKind,
  MarketplacePage,
  MarketplaceSnapshot,
} from '../models/marketplace-read.models';
import { VintedListingClockService } from './vinted-listing-clock.service';
import { VintedListFirstPageCacheService } from './vinted-list-first-pages';
import { vintedAccountEntryKey } from '../models/vinted-account-list';
import { MarketplaceResponseError } from '../models/marketplace-response';
import { MarketplaceApiError, MarketplaceApiService } from './marketplace-api.service';
import {
  MarketplaceBrowserTestApiService,
  MarketplaceConnectionRemovalError,
  MarketplaceWorkerOutdatedError,
  MarketplaceImportError,
  VintedListingPriceChangedError,
  type MarketplaceSyncProgress,
  type VintedListingEditFields,
} from './marketplace-browser-test-api.service';
import type { VintedListingEditIntent } from '../../../../../supabase/functions/_shared/vinted-listing-edit-intent.mjs';

// Eine Cloud-Synchronisierung belegt den Browser des Kontos meist unter einer Minute.

const snapshotPages = {
  publication: 'publications',
  conversation: 'conversations',
  sale: 'sales',
  activity: 'activity',
} as const;
function errorMessage(error: unknown): string {
  return error instanceof MarketplaceApiError ||
    error instanceof MarketplaceResponseError ||
    error instanceof MarketplaceConnectionRemovalError ||
    error instanceof MarketplaceWorkerOutdatedError ||
    error instanceof MarketplaceImportError
    ? error.message
    : 'Die Kontodaten konnten nicht geladen werden. Bitte versuche es erneut.';
}

/** Ein eigener Zustand je geöffneter Marktplatz-/Einstellungsseite, kein globales aktives Konto. */
@Injectable()
export class MarketplaceAccountStore {
  private readonly api = inject(MarketplaceApiService);
  private readonly browserApi = inject(MarketplaceBrowserTestApiService);
  private readonly listingClock = inject(VintedListingClockService);
  private readonly workspace = inject(WorkspaceService);
  private readonly auth = inject(AuthService);
  private readonly contextKey = computed(() => {
    const userId = this.auth.currentUser()?.id;
    const workspace = this.workspace.currentWorkspace();
    return userId && workspace && !workspace.archived_at
      ? JSON.stringify([userId, workspace.id])
      : null;
  });
  private readonly loadedContext = signal<string | null>(null);
  private readonly current = computed(
    () => this.contextKey() !== null && this.loadedContext() === this.contextKey(),
  );
  private readonly accountList = signal<readonly MarketplaceConnection[]>([]);
  private readonly activeId = signal<string | null>(null);
  readonly hasExplicitConnectionSelection = signal(false);
  private readonly selectionEpoch = signal(0);
  private pendingProfileRead?: {
    key: string | null;
    selection: number;
    connectionId: string;
    result: Promise<VintedProfileDetails>;
  };
  private readonly readConversations = signal(0);
  /** Steigt nach jedem bestätigten Gelesen-Vermerk, damit Zähler neu laden können. */
  readonly conversationReadRevision = this.readConversations.asReadonly();
  private readonly readVersions = signal(new Map<string, string>());
  private readonly openingRead = signal<MarketplaceEntry | null>(null);
  private readonly accountSnapshot = signal<MarketplaceSnapshot | null>(null);
  private readonly conversationId = signal<string | null>(null);
  private readonly messagePage = signal<MarketplacePage<MarketplaceEntry> | null>(null);
  private readonly conversationPages = new Map<string, MarketplacePage<MarketplaceEntry>>();
  readonly vintedListFirstPages = inject(VintedListFirstPageCacheService).pages;
  private readonly access = signal(false);
  private readonly fetching = signal(false);
  private readonly fetchingSnapshot = signal(false);
  private readonly fetchingMessages = signal(false);
  private readonly fetchingPage = signal<MarketplaceEntryKind | null>(null);
  private readonly writing = signal(false);
  private readonly loadError = signal<string | null>(null);
  private readonly writeError = signal<string | null>(null);
  private readonly syncStatus = signal<MarketplaceSyncProgress | null>(null);
  private syncConnectionId: string | null = null;
  private connectionsRevision = 0;
  private selectionRevision = 0;
  private conversationRevision = 0;
  private mutationRevision = 0;
  private destroyed = false;
  private disconnectImports: (() => void) | null = null;
  private readonly backgroundFetching = signal(false);
  private readonly pendingImport = signal<{
    scope: AccountScope;
    lastSyncedAt: string | null;
    force?: boolean;
  } | null>(null);
  private checkingImport = false;
  private forceImportCheck = false;
  private pageRevision = 0;
  private readonly descriptions = new Map<string, VintedListingDescription>();
  private readonly descriptionRequests = new Map<string, Promise<VintedListingDescription>>();
  private readonly contentRequests = new Map<string, Promise<VintedListingCurrentContent>>();
  private readonly publicationRefreshes = new Map<string, Promise<void>>();
  private metricConnectionId: string | null = null;
  private readonly metricBaselines = new Map<string, MarketplaceMetrics>();
  private readonly displayedMetricObservations = new Map<string, string>();
  private readonly metricChanges = signal<Readonly<Record<string, VintedListingMetricChange>>>({});
  readonly listingMetricChanges = computed<VintedListingMetricChanges>(() =>
    this.current() && this.activeId() === this.metricConnectionId ? this.metricChanges() : {},
  );

  readonly connections = computed(() => (this.current() ? this.accountList() : []));
  readonly accountLimit = 10;
  readonly remainingSlots = computed(() =>
    Math.max(0, this.accountLimit - this.connections().length),
  );
  readonly canManage = computed(() => this.current() && this.access());
  readonly selectedConnection = computed(
    () => this.connections().find((item) => item.connectionId === this.activeId()) ?? null,
  );
  readonly localInboxUnavailable = computed(() => {
    const connection = this.selectedConnection();
    return (
      connection?.executionMode === 'local' &&
      connection.capabilities['conversations.read'] !== 'verified'
    );
  });
  readonly localSalesUnavailable = computed(() => {
    const connection = this.selectedConnection();
    return (
      connection?.executionMode === 'local' && connection.capabilities['sales.read'] !== 'verified'
    );
  });
  readonly selectionVersion = this.selectionEpoch.asReadonly();
  readonly snapshot = computed(() =>
    this.current() && this.canManage() ? this.accountSnapshot() : null,
  );
  readonly messages = computed(() =>
    this.current() && this.canManage() ? this.messagePage() : null,
  );
  readonly selectedConversationId = computed(() => (this.current() ? this.conversationId() : null));
  private readonly addressedConversation = signal<MarketplaceEntry | null>(null);
  private addressedConversationRevision = 0;
  readonly selectedConversationEntry = computed(() => {
    const id = this.selectedConversationId();
    return id ? this.storedConversation(id) : null;
  });
  readonly loading = computed(
    () => this.contextKey() !== null && (!this.current() || this.fetching()),
  );
  readonly loadingSnapshot = computed(() => this.current() && this.fetchingSnapshot());
  readonly loadingMessages = computed(() => this.current() && this.fetchingMessages());
  readonly loadingPage = computed(() => (this.current() ? this.fetchingPage() : null));
  readonly busy = computed(() => this.current() && this.writing());
  readonly error = computed(() => (this.current() ? this.loadError() : null));
  readonly mutationError = computed(() => (this.current() ? this.writeError() : null));
  readonly syncProgress = computed(() => (this.current() ? this.syncStatus() : null));
  private readonly importChannelKey = computed(() => {
    const connection = this.selectedConnection();
    return connection && this.canManage()
      ? JSON.stringify([this.contextKey(), connection.workspaceId, connection.connectionId])
      : null;
  });
  private readonly combinedImportObservers = signal(0);
  private readonly combinedImportConnectionIds = computed(() =>
    this.combinedImportObservers() && this.canManage()
      ? JSON.stringify(
          this.connections()
            .filter((account) => account.connectionId !== this.selectedConnection()?.connectionId)
            .map((account) => [
              account.workspaceId,
              account.connectionId,
              account.externalAccountId,
            ]),
        )
      : null,
  );

  constructor() {
    effect(() => {
      const key = this.contextKey();
      untracked(() => {
        this.connectionsRevision++;
        this.selectionRevision++;
        this.conversationRevision++;
        this.mutationRevision++;
        this.reset();
        this.loadedContext.set(key);
        if (key) void this.reloadConnections();
      });
    });
    effect(() => {
      const key = this.importChannelKey();
      untracked(() => {
        const connection = this.selectedConnection();
        this.disconnectImports?.();
        this.disconnectImports = null;
        if (!key || !connection) return;
        const scope = this.scope(connection);
        try {
          this.disconnectImports = this.api.listenAccountImports(
            scope,
            (lastSyncedAt) => {
              void this.refreshImportedSnapshot(scope, lastSyncedAt);
            },
            () => {
              void this.checkLatestImport();
            },
          );
        } catch {
          /* Die Kontrollabfrage bleibt bei fehlendem Livekanal aktiv. */
        }
      });
    });
    effect((onCleanup) => {
      const key = this.combinedImportConnectionIds();
      if (!key) return;
      const connections = untracked(() => this.connections());
      const selectedId = untracked(() => this.selectedConnection()?.connectionId);
      for (const connection of connections) {
        if (connection.connectionId === selectedId) continue;
        try {
          const remove = this.api.listenAccountImports(
            this.scope(connection),
            (lastSyncedAt) => {
              if (this.combinedImportConnectionIds() !== key) return;
              this.accountList.update((accounts) =>
                accounts.map((account) =>
                  account.workspaceId === connection.workspaceId &&
                  account.connectionId === connection.connectionId &&
                  account.externalAccountId === connection.externalAccountId &&
                  (!account.lastSyncedAt ||
                    Date.parse(lastSyncedAt) > Date.parse(account.lastSyncedAt))
                    ? { ...account, lastSyncedAt }
                    : account,
                ),
              );
            },
            () => void this.checkLatestImport(),
          );
          onCleanup(remove);
        } catch {
          // Die vorhandene Kontrollabfrage hält den gespeicherten Stand auch ohne Livekanal aktuell.
        }
      }
    });
    effect(() => {
      const token = this.auth.session()?.access_token;
      if (token && this.canManage()) this.api.authenticateImports?.(token);
    });
    effect(() => {
      const pending = this.pendingImport();
      const blocked =
        this.loading() ||
        this.loadingSnapshot() ||
        this.loadingMessages() ||
        this.loadingPage() ||
        this.busy() ||
        this.backgroundFetching();
      if (pending && !blocked)
        untracked(() => {
          void this.drainPendingImport();
        });
    });
    const importTimer = setInterval(() => {
      void this.checkLatestImport();
    }, 30_000);
    // Mobile Browser halten Takt und Livekanal im Hintergrund an. Beim Zurückkehren
    // sofort den Serverstand holen, statt bis zum nächsten Takt alte Daten zu zeigen.
    const checkOnReturn = () => {
      if (document.visibilityState === 'visible') void this.checkLatestImport(true);
    };
    document.addEventListener('visibilitychange', checkOnReturn);
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      clearInterval(importTimer);
      document.removeEventListener('visibilitychange', checkOnReturn);
      this.disconnectImports?.();
      this.disconnectImports = null;
      this.pendingImport.set(null);
      this.reset();
    });
  }

  observeCombinedImports(): () => void {
    this.combinedImportObservers.update((value) => value + 1);
    return () => this.combinedImportObservers.update((value) => value - 1);
  }

  private readSavedConnection(context: string): string | null {
    try {
      return localStorage.getItem(`flipbase:vinted:last-account:${context}`);
    } catch {
      return null;
    }
  }

  private saveConnection(context: string, connectionId: string): void {
    try {
      // Ausschließlich die Konto-ID speichern; keine Profildaten oder Zugangsdaten.
      localStorage.setItem(`flipbase:vinted:last-account:${context}`, connectionId);
    } catch {
      // Kontowechsel bleiben auch bei gesperrtem Browserspeicher möglich.
    }
  }

  async reloadConnections(preferredId?: string): Promise<void> {
    const key = this.contextKey();
    const workspaceId = this.workspace.currentWorkspace()?.id;
    if (!key || !workspaceId || !this.current()) return;
    const savedId = this.readSavedConnection(key);
    const previousId = preferredId ?? this.activeId() ?? savedId;
    const wasExplicit = this.hasExplicitConnectionSelection();
    const revision = ++this.connectionsRevision;
    this.selectionRevision++;
    this.clearDescriptions();
    this.conversationPages.clear();
    this.selectionEpoch.update((value) => value + 1);
    this.conversationRevision++;
    this.accountList.set([]);
    this.activeId.set(null);
    this.accountSnapshot.set(null);
    this.messagePage.set(null);
    this.conversationId.set(null);
    this.access.set(false);
    this.fetching.set(true);
    this.fetchingSnapshot.set(false);
    this.openingRead.set(null);
    this.fetchingMessages.set(false);
    this.fetchingPage.set(null);
    this.loadError.set(null);
    try {
      const result = await this.api.listConnections(workspaceId);
      if (!this.isCurrent(key) || revision !== this.connectionsRevision) return;
      this.accountList.set(result.connections);
      this.access.set(result.canManage);
      this.fetching.set(false);
      if (!result.canManage) {
        this.clearListingMetrics();
        this.loadError.set('Du hast keinen Verwaltungszugriff auf diese Marktplatzkonten.');
        return;
      }
      const selected =
        result.connections.find((item) => item.connectionId === previousId) ??
        result.connections[0];
      if (selected) {
        this.hasExplicitConnectionSelection.set(
          (wasExplicit && selected.connectionId === previousId) ||
            (savedId !== null && selected.connectionId === savedId) ||
            (preferredId !== undefined && selected.connectionId === preferredId),
        );
        await this.selectConnection(selected.connectionId, false);
      } else this.clearListingMetrics();
    } catch (error) {
      if (this.isCurrent(key) && revision === this.connectionsRevision) this.handleError(error);
    } finally {
      if (this.isCurrent(key) && revision === this.connectionsRevision) this.fetching.set(false);
    }
  }

  async suggestConnection(connectionId: string): Promise<void> {
    if (
      this.hasExplicitConnectionSelection() ||
      this.selectedConnection()?.connectionId === connectionId
    )
      return;
    await this.selectConnection(connectionId, false);
  }

  async selectConnection(connectionId: string | null, rememberSelection = true): Promise<void> {
    const connection = this.connections().find((item) => item.connectionId === connectionId);
    const key = this.contextKey();
    if (!connection || !key || !this.canManage()) return;
    this.clearDescriptions();
    this.conversationPages.clear();
    this.addressedConversation.set(null);
    this.addressedConversationRevision++;
    if (this.metricConnectionId !== connection.connectionId) {
      this.clearListingMetrics();
      this.metricConnectionId = connection.connectionId;
    }
    if (this.syncConnectionId !== connectionId) {
      this.syncConnectionId = null;
      this.syncStatus.set(null);
    }
    const revision = ++this.selectionRevision;
    this.selectionEpoch.update((value) => value + 1);
    this.conversationRevision++;
    this.activeId.set(connection.connectionId);
    if (rememberSelection) {
      this.hasExplicitConnectionSelection.set(true);
      this.saveConnection(key, connection.connectionId);
    }
    this.accountSnapshot.set(null);
    this.messagePage.set(null);
    this.conversationId.set(null);
    this.fetchingSnapshot.set(true);
    this.openingRead.set(null);
    this.fetchingMessages.set(false);
    this.fetchingPage.set(null);
    this.loadError.set(null);
    try {
      const scope = this.scope(connection);
      const result = await this.api.readSnapshot(scope);
      if (this.isCurrent(key) && revision === this.selectionRevision) this.acceptSnapshot(result);
    } catch (error) {
      if (this.isCurrent(key) && revision === this.selectionRevision) this.handleError(error);
    } finally {
      if (this.isCurrent(key) && revision === this.selectionRevision)
        this.fetchingSnapshot.set(false);
    }
  }

  async refreshImportedSnapshot(scope: AccountScope, lastSyncedAt: string | null): Promise<void> {
    const connection = this.selectedConnection();
    const key = this.contextKey();
    if (
      !key ||
      !lastSyncedAt ||
      !Number.isFinite(Date.parse(lastSyncedAt)) ||
      !this.canManage() ||
      connection?.connectionId !== scope.connectionId ||
      connection.workspaceId !== scope.workspaceId ||
      connection.status !== 'connected' ||
      (connection.lastSyncedAt !== null &&
        Date.parse(lastSyncedAt) <= Date.parse(connection.lastSyncedAt))
    )
      return;
    const pending = this.pendingImport();
    if (
      !pending ||
      pending.scope.connectionId !== scope.connectionId ||
      Date.parse(lastSyncedAt) > Date.parse(pending.lastSyncedAt ?? '')
    ) {
      this.pendingImport.set({ scope, lastSyncedAt });
    }
    if (
      this.loading() ||
      this.loadingSnapshot() ||
      this.loadingMessages() ||
      this.loadingPage() ||
      this.busy() ||
      this.backgroundFetching()
    )
      return;
    await this.drainPendingImport();
  }

  async reloadImportedSnapshot(scope: AccountScope): Promise<boolean> {
    const connection = this.selectedConnection();
    const selection = this.selectionRevision;
    if (
      !this.canManage() ||
      this.destroyed ||
      !connection ||
      connection.workspaceId !== scope.workspaceId ||
      connection.connectionId !== scope.connectionId ||
      this.loading() ||
      this.loadingSnapshot() ||
      this.loadingMessages() ||
      this.loadingPage() ||
      this.busy() ||
      this.backgroundFetching()
    )
      return false;
    const previous = this.snapshot();
    this.pendingImport.set({ scope, lastSyncedAt: connection.lastSyncedAt, force: true });
    await this.drainPendingImport();
    return (
      selection === this.selectionRevision &&
      !this.destroyed &&
      !this.loadError() &&
      !this.pendingImport() &&
      this.snapshot() !== previous
    );
  }

  private async drainPendingImport(): Promise<void> {
    const pending = this.pendingImport();
    if (!pending || this.destroyed || this.backgroundFetching()) return;
    this.pendingImport.set(null);
    const { scope, lastSyncedAt } = pending;
    const connection = this.selectedConnection();
    const key = this.contextKey();
    if (
      !key ||
      !connection ||
      !this.canManage() ||
      connection.connectionId !== scope.connectionId ||
      connection.workspaceId !== scope.workspaceId
    )
      return;
    if (
      !pending.force &&
      connection.lastSyncedAt &&
      Date.parse(lastSyncedAt ?? '') <= Date.parse(connection.lastSyncedAt)
    )
      return;
    const selection = this.selectionRevision;
    const pageRevision = this.pageRevision;
    const conversation = this.conversationId();
    const conversationRevision = this.conversationRevision;
    const isCurrent = () => this.isCurrent(key) && selection === this.selectionRevision;
    this.backgroundFetching.set(true);
    try {
      const previous = this.snapshot();
      let result = await this.api.readSnapshot(this.scope(connection));
      // Bereits geladene Listenlänge behalten; die sichtbaren Karten bleiben stehen.
      for (const kind of ['publication', 'conversation', 'sale', 'activity'] as const) {
        const pageKey = snapshotPages[kind];
        const target = previous?.[pageKey].items.length ?? 0;
        const seen = new Set<string>();
        while (isCurrent() && result[pageKey].items.length < target && result[pageKey].nextCursor) {
          const cursor = result[pageKey].nextCursor!;
          if (seen.has(cursor) || seen.size >= 100) throw new MarketplaceResponseError();
          seen.add(cursor);
          const next = await this.api.readPage(this.scope(connection), kind, cursor);
          result = {
            ...result,
            [pageKey]: {
              ...next,
              items: [
                ...new Map(
                  [...result[pageKey].items, ...next.items].map((item) => [item.id, item]),
                ).values(),
              ],
            },
          };
        }
      }
      if (!isCurrent()) return;
      if (
        pageRevision !== this.pageRevision ||
        this.loadingPage() ||
        previous?.profile !== this.snapshot()?.profile
      ) {
        // Während des Abrufs nachgeladene Seiten oder bestätigte Profiländerungen frisch einlesen.
        const queued = this.pendingImport();
        if (!queued || Date.parse(queued.lastSyncedAt ?? '') < Date.parse(lastSyncedAt ?? ''))
          this.pendingImport.set(pending);
        return;
      }
      this.acceptSnapshot(result);
      this.loadError.set(null);
      this.accountList.update((connections) =>
        connections.map((account) =>
          account.connectionId === scope.connectionId ? { ...account, lastSyncedAt } : account,
        ),
      );
      // Nur bereits gespeicherte Nachrichten lesen; keine Vinted-Lesebestätigung.
      if (
        conversation &&
        conversation === this.conversationId() &&
        conversationRevision === this.conversationRevision
      ) {
        const messages = await this.readConversationMessages(
          this.scope(connection),
          conversation,
          () =>
            isCurrent() &&
            conversation === this.conversationId() &&
            conversationRevision === this.conversationRevision,
        );
        if (
          isCurrent() &&
          conversation === this.conversationId() &&
          conversationRevision === this.conversationRevision
        )
          this.acceptConversationMessages(conversation, messages);
      }
    } catch (error) {
      if (isCurrent()) this.handleError(error);
    } finally {
      this.backgroundFetching.set(false);
    }
  }

  private async checkLatestImport(force = false): Promise<void> {
    const connection = this.selectedConnection();
    const key = this.contextKey();
    const selection = this.selectionRevision;
    if (!key || !connection || !this.canManage() || this.destroyed) return;
    if (this.checkingImport) {
      this.forceImportCheck ||= force;
      return;
    }
    this.checkingImport = true;
    try {
      const result = await this.api.listConnections(connection.workspaceId);
      if (!this.isCurrent(key) || selection !== this.selectionRevision) return;
      if (!result.canManage) throw new MarketplaceApiError('forbidden');
      const latest = result.connections.find(
        (account) => account.connectionId === connection.connectionId,
      );
      if (!latest) {
        await this.reloadConnections();
        return;
      }
      this.accountList.update((accounts) =>
        result.connections.map((account) =>
          account.connectionId === latest.connectionId
            ? {
                ...account,
                lastSyncedAt:
                  accounts.find((previous) => previous.connectionId === account.connectionId)
                    ?.lastSyncedAt ?? null,
              }
            : account,
        ),
      );
      if (force) {
        this.pendingImport.set({
          scope: this.scope(latest),
          lastSyncedAt: latest.lastSyncedAt,
          force: true,
        });
        if (
          !this.loading() &&
          !this.loadingSnapshot() &&
          !this.loadingMessages() &&
          !this.loadingPage() &&
          !this.busy()
        )
          await this.drainPendingImport();
      } else await this.refreshImportedSnapshot(latest, latest.lastSyncedAt);
    } catch (error) {
      if (
        this.isCurrent(key) &&
        selection === this.selectionRevision &&
        error instanceof MarketplaceApiError &&
        error.code === 'forbidden'
      )
        this.handleError(error);
    } finally {
      this.checkingImport = false;
      if (this.forceImportCheck) {
        this.forceImportCheck = false;
        void this.checkLatestImport(true);
      }
    }
  }

  async refreshCloudConversation(
    id: string,
    isCurrent: () => boolean,
  ): Promise<
    | { status: 'success'; observedAt: string }
    | { status: 'failed'; error: string }
    | { status: 'cancelled' }
  > {
    const connection = this.selectedConnection();
    const key = this.contextKey();
    const selection = this.selectionRevision;
    const token = this.auth.session()?.access_token;
    const valid = () =>
      !!key &&
      this.isCurrent(key) &&
      selection === this.selectionRevision &&
      this.canManage() &&
      this.selectedConnection()?.executionMode === 'cloud' &&
      this.selectedConnection()?.status === 'connected' &&
      this.selectedConnection()?.externalAccountId === connection?.externalAccountId &&
      this.selectedConversationId() === id &&
      isCurrent();
    if (
      !connection ||
      connection.executionMode !== 'cloud' ||
      connection.status !== 'connected' ||
      !token ||
      !valid() ||
      !this.storedConversation(id)
    )
      return { status: 'cancelled' };
    try {
      const observedAt = await this.browserApi.readConversation(this.scope(connection), id, token);
      if (!valid()) return { status: 'cancelled' };
      await this.checkLatestImport(true);
      if (valid() && !this.snapshot()?.conversations.items.some((entry) => entry.id === id))
        await this.readStoredConversation(id, true);
      if (!valid()) return { status: 'cancelled' };
      return { status: 'success', observedAt };
    } catch (error) {
      return valid()
        ? {
            status: 'failed',
            error:
              error instanceof Error
                ? error.message
                : 'Das Gespräch konnte nicht aktualisiert werden.',
          }
        : { status: 'cancelled' };
    }
  }

  /** Derselbe Stand kann noch in der Kontoliste, im Direktlink und im Zähler stehen. */
  withConversationReadState(entry: MarketplaceEntry): MarketplaceEntry {
    if (!entry.unread || !entry.readVersion) return entry;
    const opening = this.openingRead();
    const key = vintedAccountEntryKey(entry);
    const pending =
      opening?.readVersion === entry.readVersion && vintedAccountEntryKey(opening) === key;
    return pending || this.readVersions().get(key) === entry.readVersion
      ? { ...entry, unread: false }
      : entry;
  }

  refreshInbox(): void {
    const connection = this.selectedConnection();
    if (!connection || !this.canManage()) return;
    this.pendingImport.update((pending) => ({
      scope: this.scope(connection),
      lastSyncedAt:
        pending?.scope.connectionId === connection.connectionId
          ? pending.lastSyncedAt
          : connection.lastSyncedAt,
      force: true,
    }));
  }

  async markConversationRead(
    id: string,
    observedAt: string | undefined,
    isCurrent: () => boolean,
  ): Promise<void> {
    const connection = this.selectedConnection();
    const key = this.contextKey();
    const selection = this.selectionRevision;
    const entry = this.storedConversation(id);
    const version = entry?.readVersion;
    const valid = () =>
      !!key &&
      this.isCurrent(key) &&
      selection === this.selectionRevision &&
      this.selectedConversationId() === id &&
      isCurrent();
    if (
      !key ||
      !connection ||
      !version ||
      (observedAt === undefined
        ? !entry.unread
        : !entry.detailCheckedAt || Date.parse(entry.detailCheckedAt) < Date.parse(observedAt)) ||
      !this.messages() ||
      this.error() ||
      !valid()
    )
      return;
    const entryKey = vintedAccountEntryKey(entry);
    if (this.readVersions().get(entryKey) === version) return;
    try {
      const marked = await this.api.markConversationRead(
        this.scope(connection),
        id,
        version,
        observedAt,
      );
      if (!marked || !this.isCurrent(key)) return;
      this.readVersions.update((versions) => new Map(versions).set(entryKey, version));
      this.readConversations.update((count) => count + 1);
      if (!valid()) return;
      this.addressedConversation.update((item) =>
        item?.id === id && item.readVersion === version ? { ...item, unread: false } : item,
      );
      this.accountSnapshot.update((snapshot) =>
        snapshot
          ? {
              ...snapshot,
              conversations: {
                ...snapshot.conversations,
                items: snapshot.conversations.items.map((item) =>
                  item.id === id && item.readVersion === version
                    ? { ...item, unread: false }
                    : item,
                ),
              },
            }
          : snapshot,
      );
    } catch (error) {
      if (valid()) this.handleError(error);
    }
  }

  private storedConversation(id: string): MarketplaceEntry | null {
    const account = this.selectedConnection();
    const addressed = this.addressedConversation();
    return (
      this.snapshot()?.conversations.items.find((item) => item.id === id) ??
      (addressed?.id === id &&
      addressed.workspaceId === account?.workspaceId &&
      addressed.connectionId === account.connectionId
        ? addressed
        : null)
    );
  }

  async readStoredConversation(id: string, refresh = false): Promise<MarketplaceEntry | null> {
    const account = this.selectedConnection();
    const key = this.contextKey();
    const selection = this.selectionRevision;
    if (!account || !key || !this.canManage()) return null;
    const known = this.storedConversation(id);
    if (known && !refresh) return known;
    const revision = ++this.addressedConversationRevision;
    try {
      const page = await this.api.readVintedList({
        ...this.scope(account),
        kind: 'conversation',
        entryId: id,
      });
      if (
        !this.isCurrent(key) ||
        selection !== this.selectionRevision ||
        revision !== this.addressedConversationRevision
      )
        return null;
      const entry = page.items.find((item) => item.id === id) ?? null;
      this.addressedConversation.set(entry);
      return entry;
    } catch {
      return null;
    }
  }

  async openConversation(id: string, markReadIfCurrent?: () => boolean): Promise<void> {
    const connection = this.selectedConnection();
    const key = this.contextKey();
    const alreadySelected = this.conversationId() === id;
    if (
      !key ||
      !connection ||
      !this.canManage() ||
      (!alreadySelected && !this.storedConversation(id))
    )
      return;
    const revision = ++this.conversationRevision;
    const selection = this.selectionRevision;
    if (this.fetchingPage() === 'message') this.fetchingPage.set(null);
    this.conversationId.set(id);
    // Beim Klick sofort anzeigen, aber erst nach dem Laden genau diese gespeicherte Version bestätigen.
    const opening = markReadIfCurrent ? this.storedConversation(id) : null;
    this.openingRead.set(opening);
    if (!alreadySelected) this.messagePage.set(this.conversationPages.get(id) ?? null);
    this.fetchingMessages.set(true);
    this.loadError.set(null);
    try {
      const result = await this.readConversationMessages(
        this.scope(connection),
        id,
        () =>
          this.isCurrent(key) &&
          revision === this.conversationRevision &&
          selection === this.selectionRevision,
      );
      if (
        this.isCurrent(key) &&
        revision === this.conversationRevision &&
        selection === this.selectionRevision
      ) {
        this.acceptConversationMessages(id, result);
        if (
          markReadIfCurrent &&
          opening?.unread &&
          opening.readVersion === this.storedConversation(id)?.readVersion
        )
          await this.markConversationRead(id, undefined, markReadIfCurrent);
      }
    } catch (error) {
      if (
        this.isCurrent(key) &&
        revision === this.conversationRevision &&
        selection === this.selectionRevision
      )
        this.handleError(error);
    } finally {
      if (
        this.isCurrent(key) &&
        revision === this.conversationRevision &&
        selection === this.selectionRevision
      ) {
        this.openingRead.set(null);
        this.fetchingMessages.set(false);
      }
    }
  }

  async loadMore(kind: MarketplaceEntryKind): Promise<void> {
    const connection = this.selectedConnection();
    const key = this.contextKey();
    const data = this.snapshot();
    const page = kind === 'message' ? this.messages() : data?.[snapshotPages[kind]];
    if (!key || !connection || !page?.nextCursor || this.loadingPage()) return;
    const selection = this.selectionRevision;
    const conversation = this.conversationRevision;
    this.pageRevision++;
    this.fetchingPage.set(kind);
    this.loadError.set(null);
    try {
      const result =
        kind === 'message'
          ? await this.api.readPage(
              this.scope(connection),
              kind,
              page.nextCursor,
              this.selectedConversationId(),
            )
          : await this.api.readPage(this.scope(connection), kind, page.nextCursor);
      if (
        !this.isCurrent(key) ||
        selection !== this.selectionRevision ||
        (kind === 'message' && conversation !== this.conversationRevision)
      )
        return;
      const items = [
        ...new Map([...page.items, ...result.items].map((item) => [item.id, item])).values(),
      ];
      const combined = { ...result, items };
      if (kind === 'message') {
        const conversationId = this.selectedConversationId();
        if (conversationId) this.acceptConversationMessages(conversationId, combined);
      } else {
        if (kind === 'publication') this.observeListingMetrics(result.items);
        this.accountSnapshot.update((value) =>
          value
            ? {
                ...value,
                [snapshotPages[kind]]:
                  kind === 'publication'
                    ? this.withoutConfirmedDeletions(value.connectionId, combined, false)
                    : combined,
              }
            : value,
        );
      }
    } catch (error) {
      if (
        this.isCurrent(key) &&
        selection === this.selectionRevision &&
        (kind !== 'message' || conversation === this.conversationRevision)
      )
        this.handleError(error);
    } finally {
      if (
        this.isCurrent(key) &&
        selection === this.selectionRevision &&
        (kind !== 'message' || conversation === this.conversationRevision)
      )
        this.fetchingPage.set(null);
    }
  }

  clearConversation(): void {
    if (this.fetchingPage() === 'message') this.fetchingPage.set(null);
    this.openingRead.set(null);
    this.conversationRevision++;
    this.conversationId.set(null);
    this.messagePage.set(null);
    this.fetchingMessages.set(false);
  }
  clearMutationError(): void {
    this.writeError.set(null);
  }

  async createConnection(name: string): Promise<string | null> {
    if (!this.remainingSlots()) {
      this.writeError.set('Du kannst höchstens zehn Vinted-Konten pro Flipbase-Konto hinzufügen.');
      return null;
    }
    const workspaceId = this.workspace.currentWorkspace()?.id;
    if (!workspaceId || !this.validName(name)) return null;
    let connectionId: string | null = null;
    const created = await this.mutate(async () => {
      connectionId = (await this.api.createConnection(workspaceId, name.trim())).connectionId;
      return connectionId;
    });
    return created && this.canManage() ? connectionId : null;
  }
  async reorderConnections(connectionIds: readonly string[]): Promise<boolean> {
    const key = this.contextKey();
    const workspaceId = this.workspace.currentWorkspace()?.id;
    if (!key || !workspaceId || this.loading()) return false;
    const orderedIds = [...connectionIds];
    const connections = this.connections();
    if (
      orderedIds.length !== connections.length ||
      new Set(orderedIds).size !== connections.length ||
      orderedIds.some(
        (connectionId) =>
          !connections.some((connection) => connection.connectionId === connectionId),
      )
    )
      return false;
    const initialRevision = this.connectionsRevision;
    let isConfirmed = false;
    const saved = await this.mutate(async () => {
      await this.api.reorderConnections(workspaceId, orderedIds);
      if (!this.isCurrent(key) || !this.canManage() || initialRevision !== this.connectionsRevision)
        return undefined;
      const revision = ++this.connectionsRevision;
      const result = await this.api.listConnections(workspaceId);
      if (!this.isCurrent(key) || revision !== this.connectionsRevision) return undefined;
      if (!result.canManage) throw new MarketplaceApiError('forbidden');
      // Die bestätigte Metadatenreihenfolge verändert weder Auswahl noch geöffnete Kontodaten.
      this.accountList.set(result.connections);
      isConfirmed = true;
      return undefined;
    }, false);
    return saved && isConfirmed;
  }
  async renameConnection(id: string, name: string): Promise<boolean> {
    const connection = this.connections().find((item) => item.connectionId === id);
    if (!connection || !this.validName(name)) return false;
    const scope = this.scope(connection);
    return this.mutate(async () => {
      await this.api.renameConnection(scope, name.trim());
      return undefined;
    });
  }
  async setPaused(id: string, paused: boolean): Promise<boolean> {
    const connection = this.connections().find((item) => item.connectionId === id);
    if (!connection || connection.status === 'blocked') return false;
    const scope = this.scope(connection);
    return this.mutate(async () => {
      await this.api.setPaused(scope, paused);
      return undefined;
    });
  }
  async deleteConnection(id: string): Promise<boolean> {
    const connection = this.connections().find((item) => item.connectionId === id);
    const token = this.auth.session()?.access_token;
    if (!connection || !token) return false;
    const scope = this.scope(connection);
    return this.mutate(async () => {
      await this.browserApi.deleteConnection(scope, token);
      return undefined;
    });
  }
  async syncSelectedConnection(): Promise<boolean> {
    const connection = this.selectedConnection();
    const token = this.auth.session()?.access_token;
    if (
      !connection ||
      connection.executionMode === 'local' ||
      connection.status !== 'connected' ||
      !token ||
      this.busy()
    )
      return false;
    const scope = this.scope(connection);
    this.syncConnectionId = connection.connectionId;
    this.syncStatus.set(null);
    const completed = await this.mutate(async () => {
      await this.browserApi.syncConnection(scope, token, (progress) => {
        if (this.syncConnectionId === connection.connectionId && this.contextKey())
          this.syncStatus.set(progress);
      });
      return this.selectedConnection()?.connectionId ?? connection.connectionId;
    }, false);
    if (completed && this.selectedConnection()?.connectionId === scope.connectionId)
      await this.checkLatestImport(true);
    return completed;
  }
  async readPublication(connectionId: string, entryId: string): Promise<MarketplaceEntry | null> {
    const connection = this.selectedConnection();
    const key = this.contextKey();
    const selection = this.selectionRevision;
    if (!key || !this.canManage() || connection?.connectionId !== connectionId) return null;
    const known = this.snapshot()?.publications.items.find((entry) => entry.id === entryId);
    if (known) return known;
    let entry: MarketplaceEntry | null;
    try {
      entry = await this.api.readPublication(this.scope(connection), entryId);
    } catch (error) {
      if (this.isCurrent(key) && selection === this.selectionRevision) this.handleError(error);
      throw error;
    }
    if (!this.isCurrent(key) || selection !== this.selectionRevision) return null;
    if (
      entry &&
      entry.connectionId === connectionId &&
      entry.workspaceId === connection.workspaceId
    ) {
      this.rememberStoredDescription(entry);
      this.observeListingMetrics([entry]);
      return entry;
    }
    return null;
  }

  /** Liest nach der Bestätigung nur die gespeicherte Inseratzeile des gewählten Kontos. */
  async refreshStoredPublication(scope: AccountScope, entryId: string): Promise<void> {
    const key = this.contextKey();
    const connection = this.selectedConnection();
    const selection = this.selectionRevision;
    if (
      !key ||
      !this.canManage() ||
      connection?.connectionId !== scope.connectionId ||
      connection.workspaceId !== scope.workspaceId
    )
      return;
    const requestKey = JSON.stringify([key, selection, entryId]);
    const running = this.publicationRefreshes.get(requestKey);
    if (running) return running;
    const request = this.api
      .readPublication(this.scope(connection), entryId)
      .then((entry) => {
        if (
          !entry ||
          entry.id !== entryId ||
          entry.workspaceId !== scope.workspaceId ||
          entry.connectionId !== scope.connectionId ||
          !this.isCurrent(key) ||
          selection !== this.selectionRevision ||
          !this.canManage()
        )
          return;
        this.replaceStoredPublication(entry);
      })
      .catch(() => {
        // Ein Lesefehler ändert die bereits bestätigte Aktion bei Vinted nicht.
      });
    this.publicationRefreshes.set(requestKey, request);
    try {
      await request;
    } finally {
      this.publicationRefreshes.delete(requestKey);
    }
  }

  /** Übernimmt eine bereits gelesene Zeile auch im Snapshot des ausgewählten Kontos. */
  replaceStoredPublication(entry: MarketplaceEntry): void {
    const account = this.selectedConnection();
    if (
      !this.canManage() ||
      account?.connectionId !== entry.connectionId ||
      account.workspaceId !== entry.workspaceId
    )
      return;
    this.rememberStoredDescription(entry);
    this.observeListingMetrics([entry]);
    this.accountSnapshot.update((snapshot) => {
      if (!snapshot?.publications.items.some((item) => item.id === entry.id)) return snapshot;
      return {
        ...snapshot,
        publications: {
          ...snapshot.publications,
          items: snapshot.publications.items.map((item) => (item.id === entry.id ? entry : item)),
        },
      };
    });
  }

  async refreshLocalConnection(
    scope: AccountScope,
    preserveConversation = false,
  ): Promise<MarketplaceConnection | null> {
    const key = this.contextKey();
    if (!key || !this.canManage() || this.workspace.currentWorkspace()?.id !== scope.workspaceId)
      return null;
    const result = await this.api.listConnections(scope.workspaceId);
    if (!this.isCurrent(key)) return null;
    if (!result.canManage) {
      this.handleError(new MarketplaceApiError('forbidden'));
      return null;
    }
    this.accountList.set(result.connections);
    const connection =
      result.connections.find((account) => account.connectionId === scope.connectionId) ?? null;
    if (connection && this.activeId() === scope.connectionId) {
      if (preserveConversation) {
        this.pendingImport.set({ scope, lastSyncedAt: connection.lastSyncedAt, force: true });
        if (
          !this.loading() &&
          !this.loadingSnapshot() &&
          !this.loadingMessages() &&
          !this.loadingPage() &&
          !this.busy() &&
          !this.backgroundFetching()
        )
          await this.drainPendingImport();
      } else await this.selectConnection(scope.connectionId);
    }
    return this.isCurrent(key) ? connection : null;
  }

  cachedListingDescription(
    connectionId: string,
    entry: MarketplaceEntry,
  ): VintedListingDescription | null {
    const connection = this.selectedConnection();
    if (
      !this.canManage() ||
      connection?.connectionId !== connectionId ||
      entry.connectionId !== connectionId ||
      entry.workspaceId !== connection.workspaceId
    )
      return null;
    return this.rememberStoredDescription(entry);
  }

  async readListingDescription(
    connectionId: string,
    entryId: string,
  ): Promise<VintedListingDescription> {
    const connection = this.selectedConnection();
    const key = this.contextKey();
    const selection = this.selectionRevision;
    if (!key || !this.canManage() || connection?.connectionId !== connectionId)
      throw new Error('Wähle zuerst das Vinted-Konto aus.');
    const cached = this.descriptions.get(entryId);
    if (cached) {
      this.cacheDescription(entryId, cached);
      return cached;
    }
    const known = this.snapshot()?.publications.items.find((entry) => entry.id === entryId);
    if (known && (known.textState === 'loaded' || known.text !== null)) {
      return this.rememberStoredDescription(known)!;
    }
    const running = this.descriptionRequests.get(entryId);
    if (running) return running;
    const token = this.auth.session()?.access_token;
    if (connection.status !== 'connected' || !token)
      throw new Error('Verbinde Dein Vinted-Konto, um die Beschreibung zu laden.');
    if (connection.executionMode === 'local')
      throw new Error(
        'Übernimm die Inserate über die lokale Erweiterung, um die Beschreibung zu laden.',
      );
    const request = this.browserApi
      .readListingData(this.scope(connection), entryId, token)
      .then((read) => {
        if (!this.isCurrent(key) || selection !== this.selectionRevision)
          throw new Error('Die Kontoauswahl hat sich geändert.');
        // Eine inzwischen bestätigte Bearbeitung hat Vorrang vor diesem früher begonnenen Lesen.
        const current = this.descriptions.get(entryId);
        if (current && current.cacheState !== 'stored') {
          this.cacheDescription(entryId, current);
          return current;
        }
        const result: VintedListingDescription = {
          description: read.fields.description,
          cacheState: read.cacheState,
        };
        this.cacheDescription(entryId, result);
        return result;
      });
    this.descriptionRequests.set(entryId, request);
    try {
      return await request;
    } finally {
      if (this.descriptionRequests.get(entryId) === request)
        this.descriptionRequests.delete(entryId);
    }
  }

  consumeListingMetricChanges(entryIds: readonly string[]): VintedListingMetricChanges {
    const changes = this.listingMetricChanges();
    const result: Record<string, VintedListingMetricChange> = {};
    for (const id of entryIds) {
      const change = changes[id];
      if (!change || this.displayedMetricObservations.get(id) === change.observedAt) continue;
      this.displayedMetricObservations.set(id, change.observedAt);
      result[id] = change;
    }
    return result;
  }
  /** Entfernt die Lesekopie erst nach bestätigter Löschung beim Anbieter. */
  /** Inserat eines gesperrten Kontos nach „Neu einstellen“ in einem anderen Konto ausblenden. */
  async markBannedListingReposted(entry: MarketplaceEntry): Promise<void> {
    await this.api.markBannedEntryReposted(
      { workspaceId: entry.workspaceId, connectionId: entry.connectionId },
      entry.id,
    );
    this.rememberDeletion(entry.connectionId, entry.id);
    this.vintedListFirstPages.clear();
  }
  async deleteListing(connectionId: string, entryId: string): Promise<void> {
    const key = this.contextKey();
    const selection = this.selectionRevision;
    const connection = this.selectedConnection();
    const token = this.auth.session()?.access_token;
    if (
      !key ||
      !this.isCurrent(key) ||
      !this.canManage() ||
      connection?.executionMode !== 'cloud' ||
      connection.connectionId !== connectionId ||
      connection.status !== 'connected' ||
      !token
    )
      throw new Error('Wähle zuerst das verbundene Vinted-Konto aus.');
    if (!this.accountSnapshot()?.publications.items.some((entry) => entry.id === entryId)) {
      const entry = await this.api.readPublication(this.scope(connection), entryId);
      if (
        !entry ||
        entry.connectionId !== connectionId ||
        entry.workspaceId !== connection.workspaceId ||
        !this.isCurrent(key) ||
        selection !== this.selectionRevision
      )
        throw new Error('Das Inserat ist in diesem Vinted-Konto nicht verfügbar.');
    }
    await this.browserApi.deleteListing(this.scope(connection), entryId, token);
    this.rememberDeletion(connectionId, entryId);
    this.vintedListFirstPages.clear();
    if (!this.isCurrent(key) || selection !== this.selectionRevision)
      throw new Error('Die Kontoauswahl hat sich geändert. Prüfe die Löschung bei Vinted.');
    this.accountSnapshot.update((value) =>
      value && value.connectionId === connectionId
        ? {
            ...value,
            publications: {
              ...value.publications,
              total: Math.max(0, value.publications.total - 1),
              items: value.publications.items.filter((entry) => entry.id !== entryId),
            },
          }
        : value,
    );
  }

  /** Liest den vollständigen Vinted-Stand eines eigenen Inserats als Grundlage einer Bearbeitung. */
  async readListingContent(
    connectionId: string,
    entryId: string,
  ): Promise<VintedListingCurrentContent> {
    const key = this.contextKey();
    const selection = this.selectionRevision;
    const connection = this.selectedConnection();
    const token = this.auth.session()?.access_token;
    // Der Beschreibungsabruf nutzt denselben exklusiven Browser. Die Maske ist bereits offen;
    // nur der Hintergrundabruf wartet, damit sich die beiden Anfragen nicht gegenseitig ablehnen.
    await this.descriptionRequests.get(entryId)?.catch(() => undefined);
    if (
      !key ||
      !this.isCurrent(key) ||
      selection !== this.selectionRevision ||
      !this.canManage() ||
      connection?.executionMode === 'local' ||
      connection?.connectionId !== connectionId ||
      connection.status !== 'connected' ||
      !connection.externalAccountId ||
      !token
    )
      throw new Error('Wähle zuerst das verbundene Vinted-Konto aus.');
    const running = this.contentRequests.get(entryId);
    if (running) return running;
    const request = this.browserApi
      .readListingContent(this.scope(connection), entryId, connection.externalAccountId, token)
      .then((listing) => {
        if (!this.isCurrent(key) || selection !== this.selectionRevision)
          throw new Error('Die Kontoauswahl hat sich geändert.');
        return listing;
      });
    this.contentRequests.set(entryId, request);
    try {
      return await request;
    } finally {
      if (this.contentRequests.get(entryId) === request) this.contentRequests.delete(entryId);
    }
  }

  /** Speichert geänderte Angaben bei Vinted; die Lesekopie folgt erst nach der Bestätigung. */
  async saveListingIntent(
    connectionId: string,
    entryId: string,
    intent: VintedListingEditIntent,
  ): Promise<void> {
    const connection = this.selectedConnection();
    const token = this.auth.session()?.access_token;
    const key = this.contextKey(),
      selection = this.selectionRevision;
    if (
      !key ||
      !this.canManage() ||
      connection?.connectionId !== connectionId ||
      connection.executionMode !== 'cloud' ||
      connection.status !== 'connected' ||
      !token
    )
      throw new Error('Wähle zuerst das verbundene Vinted-Konto aus.');
    await this.browserApi.saveListingIntent(this.scope(connection), entryId, intent, token);
    if (this.isCurrent(key) && selection === this.selectionRevision)
      await this.refreshStoredPublication(this.scope(connection), entryId);
  }

  /** Speichert geänderte Angaben bei Vinted; die Lesekopie folgt erst nach der Bestätigung. */
  async saveListingContent(
    connectionId: string,
    entryId: string,
    base: VintedListingContent,
    content: VintedListingContent,
    photos?: VintedListingPhotoArrangement,
  ): Promise<void> {
    const key = this.contextKey();
    const selection = this.selectionRevision;
    const connection = this.selectedConnection();
    const token = this.auth.session()?.access_token;
    if (
      !this.canManage() ||
      connection?.executionMode === 'local' ||
      connection?.connectionId !== connectionId ||
      connection.status !== 'connected' ||
      !token
    )
      throw new Error('Wähle zuerst das verbundene Vinted-Konto aus.');
    await this.browserApi.saveListingContent(
      this.scope(connection),
      entryId,
      base,
      content,
      token,
      photos,
    );
    if (!key || !this.isCurrent(key) || selection !== this.selectionRevision)
      throw new Error('Die Kontoauswahl hat sich geändert. Prüfe die Änderung bei Vinted.');
    this.cacheDescription(entryId, { description: content.description, cacheState: 'unconfirmed' });
    this.accountSnapshot.update((value) =>
      value && value.connectionId === connectionId
        ? {
            ...value,
            publications: {
              ...value.publications,
              items: value.publications.items.map((entry) => {
                if (entry.id !== entryId) return entry;
                // Wie in der Datenbank: Ohne lesbare Größe bleibt bei gleicher Kategorie die bisherige.
                const keepSize =
                  content.sizeId === null &&
                  !content.sizeLabel &&
                  entry.listingContent?.categoryId === content.categoryId;
                const saved = keepSize
                  ? {
                      ...content,
                      sizeId: entry.listingContent?.sizeId ?? null,
                      sizeLabel: entry.listingContent?.sizeLabel ?? '',
                    }
                  : content;
                return {
                  ...entry,
                  listingContent: saved,
                  title: content.title,
                  text: content.description,
                  textState: 'loaded' as const,
                  price: (content.priceCents ?? 0) / 100,
                  brand: content.brandLabel || null,
                  size: saved.sizeLabel || (keepSize ? entry.size : null),
                  status: content.conditionLabel || entry.status,
                  ...(photos
                    ? {
                        providerImageUrls: [...photos.desired],
                        imageUrl: photos.desired[0] ?? null,
                        imageUrls: [...photos.desired],
                      }
                    : {}),
                };
              }),
            },
          }
        : value,
    );
  }

  async readListingEdit(connectionId: string, entryId: string): Promise<VintedListingEditFields> {
    const key = this.contextKey();
    const selection = this.selectionRevision;
    const connection = this.selectedConnection();
    const token = this.auth.session()?.access_token;
    if (
      !this.canManage() ||
      connection?.executionMode === 'local' ||
      connection?.connectionId !== connectionId ||
      connection.status !== 'connected' ||
      !token
    )
      throw new Error('Wähle zuerst das verbundene Vinted-Konto aus.');
    const fields = await this.browserApi.readListingEdit(this.scope(connection), entryId, token);
    if (!key || !this.isCurrent(key) || selection !== this.selectionRevision)
      throw new Error('Die Kontoauswahl hat sich geändert.');
    return fields;
  }
  /** Ändert ausschließlich den bestätigten Preis; Titel und Beschreibung liest der Anbieter neu. */
  async saveListingPrice(
    connectionId: string,
    entryId: string,
    expectedPriceCents: number,
    priceCents: number,
  ): Promise<void> {
    const key = this.contextKey();
    const selection = this.selectionRevision;
    const connection = this.selectedConnection();
    const token = this.auth.session()?.access_token;
    await this.descriptionRequests.get(entryId)?.catch(() => undefined);
    await this.contentRequests.get(entryId)?.catch(() => undefined);
    if (
      !key ||
      !this.isCurrent(key) ||
      selection !== this.selectionRevision ||
      !this.canManage() ||
      connection?.executionMode === 'local' ||
      connection?.connectionId !== connectionId ||
      connection.status !== 'connected' ||
      !token
    )
      throw new Error('Wähle zuerst das verbundene Vinted-Konto aus.');
    try {
      await this.browserApi.saveListingPrice(
        this.scope(connection),
        entryId,
        expectedPriceCents,
        priceCents,
        token,
      );
    } catch (error) {
      if (
        error instanceof VintedListingPriceChangedError &&
        this.isCurrent(key) &&
        selection === this.selectionRevision
      )
        this.updateListingPriceSnapshot(connectionId, entryId, error.priceCents);
      throw error;
    }
    if (!key || !this.isCurrent(key) || selection !== this.selectionRevision)
      throw new Error('Die Kontoauswahl hat sich geändert. Prüfe die Änderung bei Vinted.');
    this.updateListingPriceSnapshot(connectionId, entryId, priceCents);
  }
  private updateListingPriceSnapshot(
    connectionId: string,
    entryId: string,
    priceCents: number,
  ): void {
    this.accountSnapshot.update((snapshot) =>
      snapshot?.connectionId === connectionId
        ? {
            ...snapshot,
            publications: {
              ...snapshot.publications,
              items: snapshot.publications.items.map((entry) =>
                entry.id === entryId ? { ...entry, price: priceCents / 100 } : entry,
              ),
            },
          }
        : snapshot,
    );
  }

  async saveListingEdit(
    connectionId: string,
    entryId: string,
    fields: VintedListingEditFields,
  ): Promise<void> {
    const key = this.contextKey();
    const selection = this.selectionRevision;
    const connection = this.selectedConnection();
    const token = this.auth.session()?.access_token;
    if (
      !this.canManage() ||
      connection?.executionMode === 'local' ||
      connection?.connectionId !== connectionId ||
      connection.status !== 'connected' ||
      !token
    )
      throw new Error('Wähle zuerst das verbundene Vinted-Konto aus.');
    await this.browserApi.saveListingEdit(this.scope(connection), entryId, fields, token);
    if (!key || !this.isCurrent(key) || selection !== this.selectionRevision)
      throw new Error('Die Kontoauswahl hat sich geändert. Prüfe die Änderung bei Vinted.');
    this.cacheDescription(entryId, { description: fields.description, cacheState: 'unconfirmed' });
    this.accountSnapshot.update((value) =>
      value && value.connectionId === connectionId
        ? {
            ...value,
            publications: {
              ...value.publications,
              items: value.publications.items.map((entry) =>
                entry.id === entryId
                  ? {
                      ...entry,
                      title: fields.title,
                      text: fields.description,
                      textState: 'loaded',
                      price: Number(fields.price.replace(',', '.')),
                    }
                  : entry,
              ),
            },
          }
        : value,
    );
  }
  async readProfileAbout(connectionId: string): Promise<string> {
    const connection = this.selectedConnection();
    const token = this.auth.session()?.access_token;
    if (
      !this.canManage() ||
      connection?.executionMode === 'local' ||
      connection?.connectionId !== connectionId ||
      connection.status !== 'connected' ||
      !token
    )
      throw new Error('Wähle zuerst das verbundene Vinted-Konto aus.');
    return this.browserApi.readProfileAbout(this.scope(connection), token);
  }

  private profileAccess(connectionId: string) {
    const connection = this.selectedConnection(),
      token = this.auth.session()?.access_token;
    if (
      !this.canManage() ||
      !connection ||
      connection.executionMode === 'local' ||
      connection.connectionId !== connectionId ||
      connection.status !== 'connected' ||
      !token
    )
      throw new Error('Wähle zuerst das verbundene Vinted-Konto aus.');
    return { connection, token };
  }

  async readProfileDetails(connectionId: string, force = false) {
    const { connection, token } = this.profileAccess(connectionId);
    const snapshot = this.snapshot();
    if (
      !force &&
      snapshot?.connectionId === connectionId &&
      snapshot.workspaceId === connection.workspaceId &&
      snapshot.profile?.profileDetails
    )
      return snapshot.profile.profileDetails;

    const key = this.contextKey(),
      selection = this.selectionRevision;
    const pending = this.pendingProfileRead;
    if (
      pending &&
      pending.key === key &&
      pending.selection === selection &&
      pending.connectionId === connectionId
    )
      return pending.result;
    const result = this.browserApi.readProfileDetails(this.scope(connection), token);
    this.pendingProfileRead = { key, selection, connectionId, result };
    let profileDetails: VintedProfileDetails;
    try {
      profileDetails = await result;
    } finally {
      if (this.pendingProfileRead?.result === result) this.pendingProfileRead = undefined;
    }
    if (key && this.isCurrent(key) && selection === this.selectionRevision)
      this.accountSnapshot.update((value) =>
        value?.connectionId === connectionId &&
        value.workspaceId === connection.workspaceId &&
        value.profile
          ? {
              ...value,
              profile: {
                ...value.profile,
                profileDetails,
                bio: profileDetails.about,
                bioState: 'loaded',
              },
            }
          : value,
      );
    return profileDetails;
  }

  async searchProfileCities(connectionId: string, query: string) {
    const { connection, token } = this.profileAccess(connectionId);
    return this.browserApi.searchProfileCities(this.scope(connection), query, token);
  }

  async saveProfileDetails(
    connectionId: string,
    changes: VintedProfileChanges,
    expected: VintedProfileDetails,
  ) {
    const { connection, token } = this.profileAccess(connectionId);
    const key = this.contextKey(),
      selection = this.selectionRevision;
    const result = await this.browserApi.saveProfileDetails(
      this.scope(connection),
      changes,
      expected,
      token,
    );
    if (!key || !this.isCurrent(key) || selection !== this.selectionRevision) return result;
    this.accountSnapshot.update((snapshot) =>
      snapshot?.connectionId === connectionId &&
      snapshot.workspaceId === connection.workspaceId &&
      snapshot.profile
        ? {
            ...snapshot,
            profile: {
              ...snapshot.profile,
              profileDetails: result.profile,
              bio: result.profile.about,
              bioState: 'loaded',
              location: result.profile.showCity ? result.profile.city : null,
              imageUrl: result.profile.imageUrl,
            },
          }
        : snapshot,
    );
    return result;
  }
  async saveProfileAbout(
    connectionId: string,
    about: string,
    expectedAbout?: string,
  ): Promise<void> {
    const key = this.contextKey(),
      selection = this.selectionRevision;
    const connection = this.selectedConnection();
    const token = this.auth.session()?.access_token;
    if (
      !this.canManage() ||
      connection?.executionMode === 'local' ||
      connection?.connectionId !== connectionId ||
      connection.status !== 'connected' ||
      !token
    )
      throw new Error('Wähle zuerst das verbundene Vinted-Konto aus.');
    await this.browserApi.saveProfileAbout(this.scope(connection), about, token, expectedAbout);
    if (!key || !this.isCurrent(key) || selection !== this.selectionRevision) return;
    this.accountSnapshot.update((value) =>
      value && value.connectionId === connectionId && value.profile
        ? {
            ...value,
            profile: {
              ...value.profile,
              ...(value.profile.profileDetails
                ? { profileDetails: { ...value.profile.profileDetails, about } }
                : {}),
              bio: about,
              bioState: 'loaded',
            },
          }
        : value,
    );
  }
  private async mutate(
    operation: () => Promise<string | undefined>,
    reload = true,
  ): Promise<boolean> {
    const key = this.contextKey();
    if (!key || !this.canManage() || this.busy()) return false;
    const revision = ++this.mutationRevision;
    this.writing.set(true);
    this.writeError.set(null);
    try {
      const selectedId = await operation();
      if (!this.isCurrent(key) || revision !== this.mutationRevision) return false;
      if (reload) await this.reloadConnections(selectedId);
      return this.isCurrent(key) && revision === this.mutationRevision;
    } catch (error) {
      if (this.isCurrent(key) && revision === this.mutationRevision) {
        if (error instanceof MarketplaceApiError && error.code === 'forbidden')
          this.handleError(error);
        if (error instanceof MarketplaceConnectionRemovalError) await this.reloadConnections();
        if (this.isCurrent(key) && revision === this.mutationRevision)
          this.writeError.set(errorMessage(error));
      }
      return false;
    } finally {
      if (this.isCurrent(key) && revision === this.mutationRevision) this.writing.set(false);
    }
  }
  private validName(name: string): boolean {
    if (!name.trim() || [...name.trim()].length > 120 || /\p{Cc}/u.test(name)) {
      this.writeError.set('Gib einen Namen mit 1 bis 120 Zeichen ohne Steuerzeichen ein.');
      return false;
    }
    return true;
  }
  private scope(connection: MarketplaceConnection): AccountScope {
    return Object.freeze({
      workspaceId: connection.workspaceId,
      connectionId: connection.connectionId,
    });
  }
  private isCurrent(key: string): boolean {
    return !this.destroyed && this.current() && this.contextKey() === key;
  }
  private handleError(error: unknown): void {
    if (error instanceof MarketplaceApiError && error.code === 'forbidden') {
      this.connectionsRevision++;
      this.selectionRevision++;
      this.selectionEpoch.update((value) => value + 1);
      this.conversationRevision++;
      this.vintedListFirstPages.clear();
      this.reset();
    }
    this.loadError.set(errorMessage(error));
  }
  private reset(): void {
    this.openingRead.set(null);
    this.readVersions.set(new Map());
    this.hasExplicitConnectionSelection.set(false);
    this.clearDescriptions();
    this.conversationPages.clear();
    this.addressedConversation.set(null);
    this.addressedConversationRevision++;
    this.clearListingMetrics();
    this.selectionEpoch.update((value) => value + 1);
    this.accountList.set([]);
    this.activeId.set(null);
    this.accountSnapshot.set(null);
    this.messagePage.set(null);
    this.conversationId.set(null);
    this.access.set(false);
    this.fetching.set(false);
    this.fetchingSnapshot.set(false);
    this.fetchingMessages.set(false);
    this.fetchingPage.set(null);
    this.writing.set(false);
    this.loadError.set(null);
    this.writeError.set(null);
    this.syncStatus.set(null);
    this.syncConnectionId = null;
    this.pendingImport.set(null);
  }

  private clearDescriptions(): void {
    this.descriptions.clear();
    this.descriptionRequests.clear();
    this.contentRequests.clear();
  }
  private acceptConversationMessages(id: string, page: MarketplacePage<MarketplaceEntry>): void {
    this.conversationPages.delete(id);
    this.conversationPages.set(id, page);
    if (this.conversationPages.size > 50) {
      const oldest = this.conversationPages.keys().next().value;
      if (oldest) this.conversationPages.delete(oldest);
    }
    this.messagePage.set(page);
  }
  private async readConversationMessages(
    scope: AccountScope,
    id: string,
    isCurrent: () => boolean,
  ): Promise<MarketplacePage<MarketplaceEntry>> {
    const target = this.conversationPages.get(id)?.items.length ?? 0;
    let page = await this.api.readPage(scope, 'message', null, id);
    const seen = new Set<string>();
    // Bereits geöffnete ältere Nachrichten bleiben auch beim Abgleich sichtbar.
    while (isCurrent() && page.items.length < target && page.nextCursor) {
      const cursor = page.nextCursor;
      if (seen.has(cursor) || seen.size >= 100) throw new MarketplaceResponseError();
      seen.add(cursor);
      const next = await this.api.readPage(scope, 'message', cursor, id);
      page = {
        ...next,
        items: [
          ...new Map([...page.items, ...next.items].map((entry) => [entry.id, entry])).values(),
        ],
      };
    }
    return page;
  }
  private cacheDescription(id: string, description: VintedListingDescription): void {
    this.descriptions.delete(id);
    this.descriptions.set(id, description);
    if (this.descriptions.size > 50)
      this.descriptions.delete(this.descriptions.keys().next().value!);
  }
  private rememberStoredDescription(entry: MarketplaceEntry): VintedListingDescription | null {
    const cached = this.descriptions.get(entry.id);
    const storedDescription =
      entry.textState === 'loaded' || entry.text !== null
        ? (entry.text ?? '')
        : entry.listingContent?.description;
    if (storedDescription === undefined) return cached ?? null;
    // Kennzahlenzeit belegt keine Textfassung: Listenimporte können alten Text übernehmen.
    const value: VintedListingDescription =
      cached && cached.cacheState !== 'stored'
        ? cached
        : { description: storedDescription, cacheState: 'stored' };
    this.cacheDescription(entry.id, value);
    return value;
  }
  private clearListingMetrics(): void {
    this.metricConnectionId = null;
    this.metricBaselines.clear();
    this.displayedMetricObservations.clear();
    this.metricChanges.set({});
  }
  /**
   * Lokal bestätigte Löschungen. Ein Abruf, der vor dem Ende der Löschung gestartet ist, liefert
   * das Inserat noch und darf es nicht zurückbringen. Der Eintrag endet, sobald der Server das
   * Inserat ebenfalls nicht mehr liefert, spätestens nach zehn Minuten.
   */
  private readonly confirmedDeletions = new Map<string, number>();
  private rememberDeletion(connectionId: string, entryId: string): void {
    this.confirmedDeletions.set(connectionId + ':' + entryId, Date.now() + 600_000);
  }
  private withoutConfirmedDeletions<
    T extends { items: readonly MarketplaceEntry[]; total?: number },
  >(connectionId: string, page: T, complete: boolean): T {
    if (!this.confirmedDeletions.size) return page;
    const now = Date.now();
    const present = new Set<string>();
    const items = page.items.filter((entry) => {
      const key = connectionId + ':' + entry.id;
      const expiresAt = this.confirmedDeletions.get(key);
      if (expiresAt === undefined) return true;
      if (expiresAt <= now) {
        this.confirmedDeletions.delete(key);
        return true;
      }
      present.add(key);
      return false;
    });
    // Ein vollständiger Abruf ohne das Inserat bestätigt die Löschung auch serverseitig.
    if (complete)
      for (const key of [...this.confirmedDeletions.keys()])
        if (key.startsWith(connectionId + ':') && !present.has(key))
          this.confirmedDeletions.delete(key);
    if (items.length === page.items.length) return page;
    return {
      ...page,
      items,
      ...(typeof page.total === 'number'
        ? { total: Math.max(0, page.total - (page.items.length - items.length)) }
        : {}),
    };
  }
  private acceptSnapshot(snapshot: MarketplaceSnapshot): void {
    snapshot = {
      ...snapshot,
      publications: this.withoutConfirmedDeletions(
        snapshot.connectionId,
        snapshot.publications,
        !snapshot.publications.nextCursor,
      ),
    };
    this.listingClock.refresh();
    this.observeListingMetrics(snapshot.publications.items);
    for (const entry of snapshot.publications.items) this.rememberStoredDescription(entry);
    this.accountSnapshot.set(snapshot);
  }
  private observeListingMetrics(entries: readonly MarketplaceEntry[]): void {
    const changes = { ...this.metricChanges() };
    for (const entry of entries) {
      if (
        entry.connectionId !== this.metricConnectionId ||
        entry.workspaceId !== this.workspace.currentWorkspace()?.id
      )
        continue;
      const observation = observeVintedListingMetrics(
        this.metricBaselines.get(entry.id) ?? null,
        entry.metrics,
      );
      if (!observation) continue;
      this.metricBaselines.set(entry.id, observation.metrics);
      if (observation.change) changes[entry.id] = observation.change;
      else delete changes[entry.id];
    }
    this.metricChanges.set(changes);
  }
}
