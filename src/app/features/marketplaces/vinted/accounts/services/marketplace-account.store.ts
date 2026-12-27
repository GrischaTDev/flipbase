import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { AuthService } from '../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import type {
  AccountScope,
  MarketplaceConnection,
} from '../../../shared/models/marketplace.models';
import type { MarketplaceEntryKind } from '../../../shared/models/marketplace-read.models';
import { MarketplaceResponseError } from '../../../shared/models/marketplace-response';
import {
  MarketplaceApiError,
  MarketplaceApiService,
} from '../../../shared/services/marketplace-api.service';
import {
  VintedCloudBrowserApiService,
  MarketplaceConnectionRemovalError,
  MarketplaceWorkerOutdatedError,
  MarketplaceImportError,
  type MarketplaceSyncProgress,
} from './vinted-cloud-browser-api.service';
import { MarketplaceAccountSelection } from './marketplace-account-selection';
import { MarketplaceAccountProfile } from './marketplace-account-profile';
import { MarketplaceAccountInbox } from './marketplace-account-inbox';
import { MarketplaceAccountListings } from './marketplace-account-listings';
import { MarketplaceAccountImportWatcher } from './marketplace-account-import-watcher';
import { VintedWorkspaceCacheService } from '../../services/vinted-workspace-cache.service';
import { MarketplaceSignedUrlCacheService } from '../../../shared/services/marketplace-signed-url-cache.service';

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
  private readonly browserApi = inject(VintedCloudBrowserApiService);
  private readonly workspace = inject(WorkspaceService);
  private readonly auth = inject(AuthService);
  private readonly workspaceCache = inject(VintedWorkspaceCacheService);
  private readonly signedUrls = inject(MarketplaceSignedUrlCacheService);
  private readonly selection = new MarketplaceAccountSelection();
  private readonly listings = new MarketplaceAccountListings(this.selection, (error) =>
    this.handleError(error),
  );
  private readonly profile = new MarketplaceAccountProfile(this.selection);
  private readonly inbox = new MarketplaceAccountInbox(
    this.selection,
    (error) => this.handleError(error),
    (force) => this.checkLatestImport(force),
  );
  private readonly importWatcher: MarketplaceAccountImportWatcher;
  private readonly fetching = signal(false);
  private readonly fetchingSnapshot = signal(false);
  private readonly writing = signal(false);
  private readonly writeError = signal<string | null>(null);
  private readonly syncStatus = signal<MarketplaceSyncProgress | null>(null);
  private syncConnectionId: string | null = null;
  private connectionsRevision = 0;
  private mutationRevision = 0;
  private readonly backgroundFetching = signal(false);
  private readonly pendingImport = signal<{
    scope: AccountScope;
    lastSyncedAt: string | null;
    force?: boolean;
  } | null>(null);
  private readonly confirmedListingRevision = signal(0);
  private checkingImport = false;
  private forceImportCheck = false;
  private pageRevision = 0;

  readonly connections = this.selection.connections;
  readonly canManage = this.selection.canManage;
  readonly selectedConnection = this.selection.selectedConnection;
  readonly hasExplicitConnectionSelection = this.selection.hasExplicitConnectionSelection;
  readonly selectionVersion = this.selection.selectionVersion;
  readonly snapshot = this.selection.snapshot;
  /** Zählt sofort gespeicherte neue Inserate, damit kontoübergreifende Listen gezielt nachladen. */
  readonly listingConfirmations = this.confirmedListingRevision.asReadonly();
  readonly loadingPage = this.selection.loadingPage;
  readonly error = this.selection.error;
  readonly accountLimit = this.selection.accountLimit;
  readonly remainingSlots = this.selection.remainingSlots;
  readonly localInboxUnavailable = this.selection.localInboxUnavailable;
  readonly localSalesUnavailable = this.selection.localSalesUnavailable;

  readonly conversationReadRevision = this.inbox.conversationReadRevision;
  readonly messages = this.inbox.messages;
  readonly selectedConversationId = this.inbox.selectedConversationId;
  readonly selectedConversationEntry = this.inbox.selectedConversationEntry;
  readonly loadingMessages = this.inbox.loadingMessages;
  readonly refreshCloudConversation = this.inbox.refreshCloudConversation.bind(this.inbox);
  readonly withConversationReadState = this.inbox.withConversationReadState.bind(this.inbox);
  readonly markConversationRead = this.inbox.markConversationRead.bind(this.inbox);
  readonly readStoredConversation = this.inbox.readStoredConversation.bind(this.inbox);
  readonly openConversation = this.inbox.openConversation.bind(this.inbox);
  readonly clearConversation = this.inbox.clearConversation.bind(this.inbox);

  readonly listingMetricChanges = this.listings.listingMetricChanges;
  readonly vintedListFirstPages = this.listings.vintedListFirstPages;
  readonly readPublication = this.listings.readPublication.bind(this.listings);
  readonly refreshStoredPublication = this.listings.refreshStoredPublication.bind(this.listings);
  readonly replaceStoredPublication = this.listings.replaceStoredPublication.bind(this.listings);
  readonly cachedListingDescription = this.listings.cachedListingDescription.bind(this.listings);
  readonly readListingDescription = this.listings.readListingDescription.bind(this.listings);
  readonly consumeListingMetricChanges = this.listings.consumeListingMetricChanges.bind(
    this.listings,
  );
  readonly markBannedListingReposted = this.listings.markBannedListingReposted.bind(this.listings);
  readonly deleteListing = this.listings.deleteListing.bind(this.listings);
  readonly readListingContent = this.listings.readListingContent.bind(this.listings);
  readonly saveListingIntent = this.listings.saveListingIntent.bind(this.listings);
  readonly saveListingContent = this.listings.saveListingContent.bind(this.listings);
  readonly readListingEdit = this.listings.readListingEdit.bind(this.listings);
  readonly saveListingPrice = this.listings.saveListingPrice.bind(this.listings);
  readonly saveListingEdit = this.listings.saveListingEdit.bind(this.listings);

  readonly readProfileAbout = this.profile.readProfileAbout.bind(this.profile);
  readonly readProfileDetails = this.profile.readProfileDetails.bind(this.profile);
  readonly searchProfileCities = this.profile.searchProfileCities.bind(this.profile);
  readonly saveProfileDetails = this.profile.saveProfileDetails.bind(this.profile);
  readonly saveProfileAbout = this.profile.saveProfileAbout.bind(this.profile);

  readonly loading = computed(
    () => this.selection.contextKey() !== null && (!this.selection.current() || this.fetching()),
  );
  readonly loadingSnapshot = computed(() => this.selection.current() && this.fetchingSnapshot());
  readonly busy = computed(() => this.selection.current() && this.writing());
  readonly mutationError = computed(() => (this.selection.current() ? this.writeError() : null));
  readonly syncProgress = computed(() => (this.selection.current() ? this.syncStatus() : null));

  constructor() {
    effect(() => {
      const key = this.selection.contextKey();
      const access = this.workspace.readContext?.();
      untracked(() => {
        if (this.workspaceCache.bindReadContext(access ?? null)) {
          this.signedUrls.clear();
          this.vintedListFirstPages.clear();
        }
        this.connectionsRevision++;
        this.selection.revision++;
        this.mutationRevision++;
        this.reset();
        this.selection.loadedContext.set(key);
        this.selection.loadedAccess.set(access);
        if (key) void this.reloadConnections(undefined, true);
      });
    });
    this.importWatcher = new MarketplaceAccountImportWatcher(
      this.selection,
      (scope, lastSyncedAt) => this.refreshImportedSnapshot(scope, lastSyncedAt),
      (force) => this.checkLatestImport(force),
      (scope) => this.refreshConfirmedListing(scope),
    );
    effect(() => {
      const pending = this.pendingImport();
      const blocked = this.accountOperationPending() || this.backgroundFetching();
      if (pending && !blocked)
        untracked(() => {
          void this.drainPendingImport();
        });
    });
    inject(DestroyRef).onDestroy(() => {
      this.selection.destroyed = true;
      this.pendingImport.set(null);
      this.reset();
    });
  }

  observeCombinedImports(): () => void {
    return this.importWatcher.observeCombinedImports();
  }

  async reloadConnections(preferredId?: string, useCache = false): Promise<void> {
    const key = this.selection.contextKey();
    const workspaceId = this.workspace.currentWorkspace()?.id;
    if (!key || !workspaceId || !this.selection.current()) return;
    const savedId = this.selection.readSavedConnection(key);
    const previousId = preferredId ?? this.selection.activeId() ?? savedId;
    const wasExplicit = this.hasExplicitConnectionSelection();
    const revision = ++this.connectionsRevision;
    this.selection.revision++;
    this.listings.clearDescriptions();
    this.inbox.resetForReload();
    this.selection.epoch.update((value) => value + 1);
    const cachedConnections = useCache ? this.workspaceCache.getConnections(key) : null;
    const hydratedFromCache = !!cachedConnections?.canManage;
    let hydratedSelectionId: string | null = null;
    let hydratedLastSyncedAt: string | null = null;
    if (hydratedFromCache && cachedConnections) {
      this.selection.accountList.set(cachedConnections.connections);
      this.selection.access.set(true);
      this.fetching.set(false);
      const cachedSelected =
        cachedConnections.connections.find((item) => item.connectionId === previousId) ??
        cachedConnections.connections[0];
      if (cachedSelected) {
        hydratedSelectionId = cachedSelected.connectionId;
        this.selection.activeId.set(cachedSelected.connectionId);
        this.hasExplicitConnectionSelection.set(
          (wasExplicit && cachedSelected.connectionId === previousId) ||
            (savedId !== null && cachedSelected.connectionId === savedId) ||
            (preferredId !== undefined && cachedSelected.connectionId === preferredId),
        );
        const cachedSnapshot = this.workspaceCache.getSnapshot(key, cachedSelected.connectionId);
        if (cachedSnapshot) {
          hydratedLastSyncedAt = cachedSnapshot.lastSyncedAt;
          this.listings.selectConnection(cachedSelected.connectionId);
          this.listings.acceptSnapshot(cachedSnapshot.snapshot);
        } else {
          this.selection.accountSnapshot.set(null);
        }
      } else {
        this.selection.activeId.set(null);
        this.selection.accountSnapshot.set(null);
      }
    } else {
      this.selection.accountList.set([]);
      this.selection.activeId.set(null);
      this.selection.accountSnapshot.set(null);
      this.selection.access.set(false);
      this.fetching.set(true);
    }
    this.fetchingSnapshot.set(false);
    this.selection.fetchingPage.set(null);
    this.selection.loadError.set(null);
    try {
      const result = await this.api.listConnections(workspaceId);
      if (!this.selection.isCurrent(key) || revision !== this.connectionsRevision) return;
      this.selection.accountList.set(result.connections);
      this.selection.access.set(result.canManage);
      this.fetching.set(false);
      if (!result.canManage) {
        this.revokeAccess();
        return;
      }
      this.workspaceCache.setConnections(key, result);
      const selected =
        result.connections.find((item) => item.connectionId === previousId) ??
        result.connections[0];
      if (selected) {
        this.hasExplicitConnectionSelection.set(
          (wasExplicit && selected.connectionId === previousId) ||
            (savedId !== null && selected.connectionId === savedId) ||
            (preferredId !== undefined && selected.connectionId === preferredId),
        );
        const alreadyFresh =
          hydratedFromCache &&
          hydratedSelectionId === selected.connectionId &&
          cachedConnections?.connections.find(
            (account) => account.connectionId === selected.connectionId,
          )?.externalAccountId === selected.externalAccountId &&
          this.selection.snapshot() !== null &&
          hydratedLastSyncedAt === selected.lastSyncedAt;
        if (!alreadyFresh) await this.selectConnection(selected.connectionId, false);
      } else {
        this.selection.activeId.set(null);
        this.selection.accountSnapshot.set(null);
        this.listings.clearListingMetrics();
      }
    } catch (error) {
      if (this.selection.isCurrent(key) && revision === this.connectionsRevision)
        this.handleError(error);
    } finally {
      if (this.selection.isCurrent(key) && revision === this.connectionsRevision)
        this.fetching.set(false);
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
    const key = this.selection.contextKey();
    if (!connection || !key || !this.canManage()) return;
    this.listings.clearDescriptions();
    this.inbox.resetForSelection();
    this.listings.selectConnection(connection.connectionId);
    if (this.syncConnectionId !== connectionId) {
      this.syncConnectionId = null;
      this.syncStatus.set(null);
    }
    const revision = ++this.selection.revision;
    this.selection.epoch.update((value) => value + 1);
    this.selection.activeId.set(connection.connectionId);
    if (rememberSelection) {
      this.hasExplicitConnectionSelection.set(true);
      this.selection.saveConnection(key, connection.connectionId);
    }
    const cachedSnapshot = this.workspaceCache.getSnapshot(key, connection.connectionId);
    const hasFreshCache =
      !!cachedSnapshot &&
      cachedSnapshot.lastSyncedAt !== null &&
      cachedSnapshot.lastSyncedAt === connection.lastSyncedAt;
    if (cachedSnapshot) {
      this.listings.acceptSnapshot(cachedSnapshot.snapshot);
      this.fetchingSnapshot.set(false);
    } else {
      this.selection.accountSnapshot.set(null);
      this.fetchingSnapshot.set(true);
    }
    this.selection.fetchingPage.set(null);
    this.selection.loadError.set(null);
    const scope = this.selection.scope(connection);
    const refreshSnapshot = async () => {
      try {
        const result = await this.vintedListFirstPages.readWithPublicationUpdates(() =>
          this.api.readSnapshot(scope),
        );
        if (this.selection.isCurrent(key) && revision === this.selection.revision)
          this.listings.acceptSnapshot(result);
      } catch (error) {
        if (this.selection.isCurrent(key) && revision === this.selection.revision) {
          if (
            !hasFreshCache ||
            (error instanceof MarketplaceApiError && error.code === 'forbidden')
          )
            this.handleError(error);
        }
      } finally {
        if (this.selection.isCurrent(key) && revision === this.selection.revision)
          this.fetchingSnapshot.set(false);
      }
    };
    if (hasFreshCache) {
      void refreshSnapshot();
      return;
    }
    await refreshSnapshot();
  }

  async refreshImportedSnapshot(scope: AccountScope, lastSyncedAt: string | null): Promise<void> {
    const connection = this.selectedConnection();
    const key = this.selection.contextKey();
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
    if (this.accountOperationPending() || this.backgroundFetching()) return;
    await this.drainPendingImport();
  }

  /**
   * Lädt nach einem sofort gespeicherten neuen Inserat die Kontoliste neu. Die Abgleichzeit bleibt
   * unverändert; ein gerade laufender Ladevorgang holt das Nachladen anschließend nach.
   */
  refreshConfirmedListing(scope: AccountScope): void {
    this.confirmedListingRevision.update((value) => value + 1);
    const connection = this.selectedConnection();
    if (
      this.selection.destroyed ||
      !this.canManage() ||
      !connection ||
      connection.workspaceId !== scope.workspaceId ||
      connection.connectionId !== scope.connectionId ||
      connection.status !== 'connected'
    )
      return;
    const pending = this.pendingImport();
    this.pendingImport.set(
      pending && pending.scope.connectionId === scope.connectionId
        ? { ...pending, force: true }
        : { scope, lastSyncedAt: connection.lastSyncedAt, force: true },
    );
    if (!this.accountOperationPending() && !this.backgroundFetching())
      void this.drainPendingImport();
  }

  async reloadImportedSnapshot(scope: AccountScope): Promise<boolean> {
    const connection = this.selectedConnection();
    const selection = this.selection.revision;
    if (
      !this.canManage() ||
      this.selection.destroyed ||
      !connection ||
      connection.workspaceId !== scope.workspaceId ||
      connection.connectionId !== scope.connectionId ||
      this.accountOperationPending() ||
      this.backgroundFetching()
    )
      return false;
    const previous = this.snapshot();
    this.pendingImport.set({ scope, lastSyncedAt: connection.lastSyncedAt, force: true });
    await this.drainPendingImport();
    return (
      selection === this.selection.revision &&
      !this.selection.destroyed &&
      !this.selection.loadError() &&
      !this.pendingImport() &&
      this.snapshot() !== previous
    );
  }

  private accountOperationPending(): boolean {
    return (
      this.loading() ||
      this.loadingSnapshot() ||
      this.loadingMessages() ||
      this.loadingPage() !== null ||
      this.busy()
    );
  }

  private async drainPendingImport(): Promise<void> {
    const pending = this.pendingImport();
    if (!pending || this.selection.destroyed || this.backgroundFetching()) return;
    this.pendingImport.set(null);
    const { scope, lastSyncedAt } = pending;
    const connection = this.selectedConnection();
    const key = this.selection.contextKey();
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
    const selection = this.selection.revision;
    const pageRevision = this.pageRevision;
    const conversation = this.selectedConversationId();
    const conversationRevision = this.inbox.revision;
    const isCurrent = () => this.selection.isCurrent(key) && selection === this.selection.revision;
    this.backgroundFetching.set(true);
    try {
      const previous = this.snapshot();
      let result = await this.vintedListFirstPages.readWithPublicationUpdates(() =>
        this.api.readSnapshot(this.selection.scope(connection)),
      );
      // Bereits geladene Listenlänge behalten; die sichtbaren Karten bleiben stehen.
      for (const kind of ['publication', 'conversation', 'sale', 'activity'] as const) {
        const pageKey = snapshotPages[kind];
        const target = previous?.[pageKey].items.length ?? 0;
        const seen = new Set<string>();
        while (isCurrent() && result[pageKey].items.length < target && result[pageKey].nextCursor) {
          const cursor = result[pageKey].nextCursor!;
          if (seen.has(cursor) || seen.size >= 100) throw new MarketplaceResponseError();
          seen.add(cursor);
          const next = await this.api.readPage(this.selection.scope(connection), kind, cursor);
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
      this.listings.acceptSnapshot(result);
      this.selection.loadError.set(null);
      this.selection.accountList.update((connections) =>
        connections.map((account) =>
          account.connectionId === scope.connectionId ? { ...account, lastSyncedAt } : account,
        ),
      );
      // Nur bereits gespeicherte Nachrichten lesen; keine Vinted-Lesebestätigung.
      if (
        conversation &&
        conversation === this.selectedConversationId() &&
        conversationRevision === this.inbox.revision
      ) {
        const messages = await this.inbox.readConversationMessages(
          this.selection.scope(connection),
          conversation,
          () =>
            isCurrent() &&
            conversation === this.selectedConversationId() &&
            conversationRevision === this.inbox.revision,
        );
        if (
          isCurrent() &&
          conversation === this.selectedConversationId() &&
          conversationRevision === this.inbox.revision
        )
          this.inbox.acceptConversationMessages(conversation, messages);
      }
    } catch (error) {
      if (isCurrent()) this.handleError(error);
    } finally {
      this.backgroundFetching.set(false);
    }
  }

  private async checkLatestImport(force = false): Promise<void> {
    const connection = this.selectedConnection();
    const key = this.selection.contextKey();
    const selection = this.selection.revision;
    if (!key || !connection || !this.canManage() || this.selection.destroyed) return;
    if (this.checkingImport) {
      this.forceImportCheck ||= force;
      return;
    }
    this.checkingImport = true;
    try {
      const result = await this.api.listConnections(connection.workspaceId);
      if (!this.selection.isCurrent(key) || selection !== this.selection.revision) return;
      if (!result.canManage) throw new MarketplaceApiError('forbidden');
      const latest = result.connections.find(
        (account) => account.connectionId === connection.connectionId,
      );
      if (!latest) {
        await this.reloadConnections();
        return;
      }
      this.selection.accountList.update((accounts) =>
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
          scope: this.selection.scope(latest),
          lastSyncedAt: latest.lastSyncedAt,
          force: true,
        });
        if (!this.accountOperationPending()) await this.drainPendingImport();
      } else await this.refreshImportedSnapshot(latest, latest.lastSyncedAt);
    } catch (error) {
      if (
        this.selection.isCurrent(key) &&
        selection === this.selection.revision &&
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

  refreshInbox(): void {
    const connection = this.selectedConnection();
    if (!connection || !this.canManage()) return;
    this.pendingImport.update((pending) => ({
      scope: this.selection.scope(connection),
      lastSyncedAt:
        pending?.scope.connectionId === connection.connectionId
          ? pending.lastSyncedAt
          : connection.lastSyncedAt,
      force: true,
    }));
  }

  async loadMore(kind: MarketplaceEntryKind): Promise<void> {
    const connection = this.selectedConnection();
    const key = this.selection.contextKey();
    const data = this.snapshot();
    const page = kind === 'message' ? this.messages() : data?.[snapshotPages[kind]];
    if (!key || !connection || !page?.nextCursor || this.loadingPage()) return;
    const selection = this.selection.revision;
    const conversation = this.inbox.revision;
    this.pageRevision++;
    this.selection.fetchingPage.set(kind);
    this.selection.loadError.set(null);
    try {
      const result =
        kind === 'message'
          ? await this.api.readPage(
              this.selection.scope(connection),
              kind,
              page.nextCursor,
              this.selectedConversationId(),
            )
          : await this.api.readPage(this.selection.scope(connection), kind, page.nextCursor);
      if (
        !this.selection.isCurrent(key) ||
        selection !== this.selection.revision ||
        (kind === 'message' && conversation !== this.inbox.revision)
      )
        return;
      const items = [
        ...new Map([...page.items, ...result.items].map((item) => [item.id, item])).values(),
      ];
      const combined = { ...result, items };
      if (kind === 'message') {
        const conversationId = this.selectedConversationId();
        if (conversationId) this.inbox.acceptConversationMessages(conversationId, combined);
      } else {
        if (kind === 'publication') this.listings.observeListingMetrics(result.items);
        this.selection.accountSnapshot.update((value) =>
          value
            ? {
                ...value,
                [snapshotPages[kind]]:
                  kind === 'publication'
                    ? this.listings.withoutConfirmedDeletions(value.connectionId, combined, false)
                    : combined,
              }
            : value,
        );
      }
    } catch (error) {
      if (
        this.selection.isCurrent(key) &&
        selection === this.selection.revision &&
        (kind !== 'message' || conversation === this.inbox.revision)
      )
        this.handleError(error);
    } finally {
      if (
        this.selection.isCurrent(key) &&
        selection === this.selection.revision &&
        (kind !== 'message' || conversation === this.inbox.revision)
      )
        this.selection.fetchingPage.set(null);
    }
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
    const key = this.selection.contextKey();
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
      if (
        !this.selection.isCurrent(key) ||
        !this.canManage() ||
        initialRevision !== this.connectionsRevision
      )
        return undefined;
      const revision = ++this.connectionsRevision;
      this.workspaceCache.invalidateRead(['connections', workspaceId]);
      const result = await this.api.listConnections(workspaceId);
      if (!this.selection.isCurrent(key) || revision !== this.connectionsRevision) return undefined;
      if (!result.canManage) throw new MarketplaceApiError('forbidden');
      // Die bestätigte Metadatenreihenfolge verändert weder Auswahl noch geöffnete Kontodaten.
      this.selection.accountList.set(result.connections);
      this.workspaceCache.setConnections(key, result);
      isConfirmed = true;
      return undefined;
    }, false);
    return saved && isConfirmed;
  }

  async renameConnection(id: string, name: string): Promise<boolean> {
    const connection = this.connections().find((item) => item.connectionId === id);
    if (!connection || !this.validName(name)) return false;
    const scope = this.selection.scope(connection);
    return this.mutate(async () => {
      await this.api.renameConnection(scope, name.trim());
      return undefined;
    });
  }

  async setPaused(id: string, paused: boolean): Promise<boolean> {
    const connection = this.connections().find((item) => item.connectionId === id);
    if (!connection || connection.status === 'blocked') return false;
    const scope = this.selection.scope(connection);
    return this.mutate(async () => {
      await this.api.setPaused(scope, paused);
      return undefined;
    });
  }

  async deleteConnection(id: string): Promise<boolean> {
    const connection = this.connections().find((item) => item.connectionId === id);
    const token = this.auth.session()?.access_token;
    if (!connection || !token) return false;
    const scope = this.selection.scope(connection);
    return this.mutate(async () => {
      await this.browserApi.deleteConnection(scope, token);
      return undefined;
    });
  }

  async syncSelectedConnection(): Promise<boolean> {
    const id = this.selectedConnection()?.connectionId;
    return id ? this.syncConnection(id) : false;
  }

  async syncConnection(connectionId: string): Promise<boolean> {
    const connection = this.connections().find((account) => account.connectionId === connectionId);
    const token = this.auth.session()?.access_token;
    if (
      !connection ||
      connection.executionMode === 'local' ||
      connection.status !== 'connected' ||
      !token ||
      this.busy()
    )
      return false;
    const scope = this.selection.scope(connection);
    this.syncConnectionId = connection.connectionId;
    this.syncStatus.set(null);
    const completed = await this.mutate(async () => {
      await this.browserApi.syncConnection(scope, token, (progress) => {
        if (this.syncConnectionId === connection.connectionId && this.selection.contextKey())
          this.syncStatus.set(progress);
      });
      return this.selectedConnection()?.connectionId ?? connection.connectionId;
    }, false);
    if (completed && this.selectedConnection()?.connectionId === scope.connectionId)
      await this.checkLatestImport(true);
    return completed;
  }

  async refreshLocalConnection(
    scope: AccountScope,
    preserveConversation = false,
  ): Promise<MarketplaceConnection | null> {
    const key = this.selection.contextKey();
    if (!key || !this.canManage() || this.workspace.currentWorkspace()?.id !== scope.workspaceId)
      return null;
    const result = await this.api.listConnections(scope.workspaceId);
    if (!this.selection.isCurrent(key)) return null;
    if (!result.canManage) {
      this.handleError(new MarketplaceApiError('forbidden'));
      return null;
    }
    this.selection.accountList.set(result.connections);
    this.workspaceCache.setConnections(key, result);
    const connection =
      result.connections.find((account) => account.connectionId === scope.connectionId) ?? null;
    if (connection && this.selection.activeId() === scope.connectionId) {
      if (preserveConversation) {
        this.pendingImport.set({ scope, lastSyncedAt: connection.lastSyncedAt, force: true });
        if (!this.accountOperationPending() && !this.backgroundFetching())
          await this.drainPendingImport();
      } else await this.selectConnection(scope.connectionId);
    }
    return this.selection.isCurrent(key) ? connection : null;
  }

  private async mutate(
    operation: () => Promise<string | undefined>,
    reload = true,
  ): Promise<boolean> {
    const key = this.selection.contextKey();
    if (!key || !this.canManage() || this.busy()) return false;
    const revision = ++this.mutationRevision;
    this.writing.set(true);
    this.writeError.set(null);
    try {
      const selectedId = await operation();
      if (!this.selection.isCurrent(key) || revision !== this.mutationRevision) return false;
      this.workspaceCache.invalidateRead(['connections', this.workspace.currentWorkspace()?.id]);
      if (reload) await this.reloadConnections(selectedId);
      return this.selection.isCurrent(key) && revision === this.mutationRevision;
    } catch (error) {
      if (this.selection.isCurrent(key) && revision === this.mutationRevision) {
        if (error instanceof MarketplaceApiError && error.code === 'forbidden')
          this.handleError(error);
        if (error instanceof MarketplaceConnectionRemovalError) await this.reloadConnections();
        if (this.selection.isCurrent(key) && revision === this.mutationRevision)
          this.writeError.set(errorMessage(error));
      }
      return false;
    } finally {
      if (this.selection.isCurrent(key) && revision === this.mutationRevision)
        this.writing.set(false);
    }
  }

  private validName(name: string): boolean {
    if (!name.trim() || [...name.trim()].length > 120 || /\p{Cc}/u.test(name)) {
      this.writeError.set('Gib einen Namen mit 1 bis 120 Zeichen ohne Steuerzeichen ein.');
      return false;
    }
    return true;
  }

  revokeAccess(): void {
    this.handleError(new MarketplaceApiError('forbidden'));
  }

  private handleError(error: unknown): void {
    if (error instanceof MarketplaceApiError && error.code === 'forbidden') {
      const key = this.selection.contextKey();
      if (key) this.workspaceCache.clearContext(key);
      this.connectionsRevision++;
      this.selection.revision++;
      this.selection.epoch.update((value) => value + 1);
      this.vintedListFirstPages.clear();
      this.signedUrls.clear();
      this.reset();
    }
    this.selection.loadError.set(errorMessage(error));
  }

  private reset(): void {
    this.inbox.reset();
    this.hasExplicitConnectionSelection.set(false);
    this.listings.clearDescriptions();
    this.listings.clearListingMetrics();
    this.selection.epoch.update((value) => value + 1);
    this.selection.accountList.set([]);
    this.selection.activeId.set(null);
    this.selection.accountSnapshot.set(null);
    this.selection.access.set(false);
    this.fetching.set(false);
    this.fetchingSnapshot.set(false);
    this.selection.fetchingPage.set(null);
    this.writing.set(false);
    this.selection.loadError.set(null);
    this.writeError.set(null);
    this.syncStatus.set(null);
    this.syncConnectionId = null;
    this.pendingImport.set(null);
  }
}
