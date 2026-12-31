import { computed, inject, signal } from '@angular/core';
import { AuthService } from '../../../../../core/services/auth.service';
import type { AccountScope } from '../../../shared/models/marketplace.models';
import type {
  MarketplaceEntry,
  MarketplacePage,
} from '../../../shared/models/marketplace-read.models';
import { vintedAccountEntryKey } from '../models/vinted-account-list';
import { MarketplaceResponseError } from '../../../shared/models/marketplace-response';
import { MarketplaceApiService } from '../../../shared/services/marketplace-api.service';
import { VintedCloudBrowserApiService } from './vinted-cloud-browser-api.service';
import { MarketplaceAccountSelection } from './marketplace-account-selection';
import { VintedWorkspaceCacheService } from '../../services/vinted-workspace-cache.service';
import { VintedAccountActionSupersededError } from '../../actions/services/vinted-account-action-transport';

/** Beim schnellen Durchklicken wird nur der Chat abgerufen, auf dem die Auswahl stehen bleibt. */
const conversationSettleMs = 300;
/** Ein eben erst abgerufener Chat wird beim Zurückwechseln nicht noch einmal gelesen. */
const conversationFreshMs = 15_000;

export class MarketplaceAccountInbox {
  private readonly api = inject(MarketplaceApiService);
  private readonly browserApi = inject(VintedCloudBrowserApiService);
  private readonly auth = inject(AuthService);
  private readonly workspaceCache = inject(VintedWorkspaceCacheService);
  private readonly readConversations = signal(0);
  /** Steigt nach jedem bestätigten Gelesen-Vermerk, damit Zähler neu laden können. */
  readonly conversationReadRevision = this.readConversations.asReadonly();
  private readonly readVersions = signal(new Map<string, string>());
  private readonly openingRead = signal<MarketplaceEntry | null>(null);
  private readonly conversationId = signal<string | null>(null);
  private readonly messagePage = signal<MarketplacePage<MarketplaceEntry> | null>(null);
  private readonly fetchingMessages = signal(false);
  private conversationRevision = 0;
  get revision(): number {
    return this.conversationRevision;
  }
  readonly messages = computed(() =>
    this.selection.current() && this.selection.canManage() ? this.messagePage() : null,
  );
  readonly selectedConversationId = computed(() =>
    this.selection.current() ? this.conversationId() : null,
  );
  private readonly addressedConversation = signal<MarketplaceEntry | null>(null);
  private addressedConversationRevision = 0;
  readonly selectedConversationEntry = computed(() => {
    const id = this.selectedConversationId();
    return id ? this.storedConversation(id) : null;
  });
  readonly loadingMessages = computed(() => this.selection.current() && this.fetchingMessages());

  constructor(
    private readonly selection: MarketplaceAccountSelection,
    private readonly handleError: (error: unknown) => void,
    private readonly checkLatestImport: (force: boolean) => Promise<void>,
  ) {}

  resetForReload(): void {
    this.clearConversation();
  }

  resetForSelection(): void {
    this.addressedConversation.set(null);
    this.addressedConversationRevision++;
    this.clearConversation();
  }

  reset(): void {
    this.readVersions.set(new Map());
    this.resetForSelection();
  }

  async refreshCloudConversation(
    id: string,
    isCurrent: () => boolean,
    afterBuyerOffer = false,
  ): Promise<
    | { status: 'success'; observedAt: string }
    | { status: 'failed'; error: string }
    | { status: 'cancelled' }
  > {
    const connection = this.selection.selectedConnection();
    const key = this.selection.contextKey();
    const selection = this.selection.revision;
    const token = this.auth.session()?.access_token;
    const valid = () =>
      !!key &&
      this.selection.isCurrent(key) &&
      selection === this.selection.revision &&
      this.selection.canManage() &&
      this.selection.selectedConnection()?.executionMode === 'cloud' &&
      this.selection.selectedConnection()?.status === 'connected' &&
      this.selection.selectedConnection()?.externalAccountId === connection?.externalAccountId &&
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
      await new Promise<void>((resolve) => setTimeout(resolve, conversationSettleMs));
      if (!valid()) return { status: 'cancelled' };
      const checkedAt = this.storedConversation(id)?.detailCheckedAt;
      if (
        !afterBuyerOffer &&
        checkedAt &&
        Math.abs(Date.now() - Date.parse(checkedAt)) < conversationFreshMs
      )
        return { status: 'success', observedAt: checkedAt };
      const observedAt = await this.browserApi.readConversation(
        this.selection.scope(connection),
        id,
        token,
        () => !valid(),
      );
      if (!valid()) return { status: 'cancelled' };
      await this.checkLatestImport(true);
      if (
        valid() &&
        !this.selection.snapshot()?.conversations.items.some((entry) => entry.id === id)
      )
        await this.readStoredConversation(id, true);
      if (!valid()) return { status: 'cancelled' };
      return { status: 'success', observedAt };
    } catch (error) {
      return valid() && !(error instanceof VintedAccountActionSupersededError)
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

  async markConversationRead(
    id: string,
    observedAt: string | undefined,
    isCurrent: () => boolean,
  ): Promise<void> {
    const connection = this.selection.selectedConnection();
    const key = this.selection.contextKey();
    const selection = this.selection.revision;
    const entry = this.storedConversation(id);
    const version = entry?.readVersion;
    const valid = () =>
      !!key &&
      this.selection.isCurrent(key) &&
      selection === this.selection.revision &&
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
      this.selection.error() ||
      !valid()
    )
      return;
    const entryKey = vintedAccountEntryKey(entry);
    if (this.readVersions().get(entryKey) === version) return;
    try {
      const marked = await this.api.markConversationRead(
        this.selection.scope(connection),
        id,
        version,
        observedAt,
      );
      if (!marked || !this.selection.isCurrent(key)) return;
      this.readVersions.update((versions) => new Map(versions).set(entryKey, version));
      this.readConversations.update((count) => count + 1);
      if (!valid()) return;
      this.addressedConversation.update((item) =>
        item?.id === id && item.readVersion === version ? { ...item, unread: false } : item,
      );
      this.selection.accountSnapshot.update((snapshot) => {
        if (!snapshot) return snapshot;
        const updated = {
          ...snapshot,
          conversations: {
            ...snapshot.conversations,
            items: snapshot.conversations.items.map((item) =>
              item.id === id && item.readVersion === version ? { ...item, unread: false } : item,
            ),
          },
        };
        this.workspaceCache.setSnapshot(
          key,
          updated.connectionId,
          connection.lastSyncedAt,
          updated,
        );
        return updated;
      });
    } catch (error) {
      if (valid()) this.handleError(error);
    }
  }

  private storedConversation(id: string): MarketplaceEntry | null {
    const account = this.selection.selectedConnection();
    const addressed = this.addressedConversation();
    return (
      this.selection.snapshot()?.conversations.items.find((item) => item.id === id) ??
      (addressed?.id === id &&
      addressed.workspaceId === account?.workspaceId &&
      addressed.connectionId === account.connectionId
        ? addressed
        : null)
    );
  }

  async readStoredConversation(id: string, refresh = false): Promise<MarketplaceEntry | null> {
    const account = this.selection.selectedConnection();
    const key = this.selection.contextKey();
    const selection = this.selection.revision;
    if (!account || !key || !this.selection.canManage()) return null;
    const known = this.storedConversation(id);
    if (known && !refresh) return known;
    const revision = ++this.addressedConversationRevision;
    try {
      const page = await this.api.readVintedList({
        ...this.selection.scope(account),
        kind: 'conversation',
        entryId: id,
      });
      if (
        !this.selection.isCurrent(key) ||
        selection !== this.selection.revision ||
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
    const connection = this.selection.selectedConnection();
    const key = this.selection.contextKey();
    const alreadySelected = this.conversationId() === id;
    if (
      !key ||
      !connection ||
      !this.selection.canManage() ||
      (!alreadySelected && !this.storedConversation(id))
    )
      return;
    const revision = ++this.conversationRevision;
    const selection = this.selection.revision;
    if (this.selection.fetchingPage() === 'message') this.selection.fetchingPage.set(null);
    this.conversationId.set(id);
    // Beim Klick sofort anzeigen, aber erst nach dem Laden genau diese gespeicherte Version bestätigen.
    const opening = markReadIfCurrent ? this.storedConversation(id) : null;
    this.openingRead.set(opening);
    if (!alreadySelected) {
      this.messagePage.set(
        this.workspaceCache.getConversationPage(key, connection.connectionId, id) ?? null,
      );
    }
    this.fetchingMessages.set(true);
    this.selection.loadError.set(null);
    try {
      const result = await this.readConversationMessages(
        this.selection.scope(connection),
        id,
        () =>
          this.selection.isCurrent(key) &&
          revision === this.conversationRevision &&
          selection === this.selection.revision,
      );
      if (
        this.selection.isCurrent(key) &&
        revision === this.conversationRevision &&
        selection === this.selection.revision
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
        this.selection.isCurrent(key) &&
        revision === this.conversationRevision &&
        selection === this.selection.revision
      )
        this.handleError(error);
    } finally {
      if (
        this.selection.isCurrent(key) &&
        revision === this.conversationRevision &&
        selection === this.selection.revision
      ) {
        this.openingRead.set(null);
        this.fetchingMessages.set(false);
      }
    }
  }

  clearConversation(): void {
    if (this.selection.fetchingPage() === 'message') this.selection.fetchingPage.set(null);
    this.openingRead.set(null);
    this.conversationRevision++;
    this.conversationId.set(null);
    this.messagePage.set(null);
    this.fetchingMessages.set(false);
  }

  acceptConversationMessages(id: string, page: MarketplacePage<MarketplaceEntry>): void {
    const key = this.selection.contextKey();
    const connectionId = this.selection.selectedConnection()?.connectionId;
    if (key && connectionId) {
      this.workspaceCache.setConversationPage(key, connectionId, id, page);
    }
    this.messagePage.set(page);
  }

  async readConversationMessages(
    scope: AccountScope,
    id: string,
    isCurrent: () => boolean,
  ): Promise<MarketplacePage<MarketplaceEntry>> {
    const key = this.selection.contextKey();
    const cached = key
      ? this.workspaceCache.getConversationPage(key, scope.connectionId, id)
      : null;
    const target = cached?.items.length ?? 0;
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
}
