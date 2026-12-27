import { computed, inject, signal } from '@angular/core';
import type { VintedListingPhotoArrangement } from '../../listings/models/vinted-listing-edit-form';
import { AuthService } from '../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import { PreparedReadService } from '../../../../../core/services/prepared-read.service';
import type { AccountScope, MarketplaceMetrics } from '../../../shared/models/marketplace.models';
import type { VintedListingDescription } from '../../listings/models/vinted-listing-description';
import type {
  VintedListingContent,
  VintedListingCurrentContent,
} from '../../../../../../../supabase/functions/_shared/marketplace-listing-contracts';
import {
  observeVintedListingMetrics,
  type VintedListingMetricChange,
  type VintedListingMetricChanges,
} from '../../listings/models/vinted-listing-metric-change';
import type {
  MarketplaceEntry,
  MarketplaceSnapshot,
} from '../../../shared/models/marketplace-read.models';
import { VintedListingClockService } from '../../listings/services/vinted-listing-clock.service';
import { VintedListFirstPageCacheService } from './vinted-list-first-pages';
import { MarketplaceApiService } from '../../../shared/services/marketplace-api.service';
import { vintedPreparedReadKeys } from '../../services/vinted-prepared-read-keys';
import {
  VintedCloudBrowserApiService,
  VintedListingPriceChangedError,
  type VintedListingEditFields,
} from './vinted-cloud-browser-api.service';
import type { VintedListingEditIntent } from '../../../../../../../supabase/functions/_shared/vinted-listing-edit-intent.mjs';
import { MarketplaceAccountSelection } from './marketplace-account-selection';
import { VintedWorkspaceCacheService } from '../../services/vinted-workspace-cache.service';

export class MarketplaceAccountListings {
  private readonly api = inject(MarketplaceApiService);
  private readonly browserApi = inject(VintedCloudBrowserApiService);
  private readonly listingClock = inject(VintedListingClockService);
  private readonly workspace = inject(WorkspaceService);
  private readonly preparedReads = inject(PreparedReadService);
  private readonly auth = inject(AuthService);
  private readonly workspaceCache = inject(VintedWorkspaceCacheService);
  readonly vintedListFirstPages = inject(VintedListFirstPageCacheService).pages;
  private readonly descriptions = new Map<string, VintedListingDescription>();
  private readonly descriptionRequests = new Map<string, Promise<VintedListingDescription>>();
  private readonly contentRequests = new Map<string, Promise<VintedListingCurrentContent>>();
  private readonly publicationRefreshes = new Map<string, Promise<void>>();
  private metricConnectionId: string | null = null;
  private readonly metricBaselines = new Map<string, MarketplaceMetrics>();
  private readonly displayedMetricObservations = new Map<string, string>();
  private readonly metricChanges = signal<Readonly<Record<string, VintedListingMetricChange>>>({});
  readonly listingMetricChanges = computed<VintedListingMetricChanges>(() =>
    this.selection.current() && this.selection.activeId() === this.metricConnectionId
      ? this.metricChanges()
      : {},
  );

  constructor(
    private readonly selection: MarketplaceAccountSelection,
    private readonly handleError: (error: unknown) => void,
  ) {}

  selectConnection(connectionId: string): void {
    if (this.metricConnectionId !== connectionId) {
      this.clearListingMetrics();
      this.metricConnectionId = connectionId;
    }
  }

  async readPublication(connectionId: string, entryId: string): Promise<MarketplaceEntry | null> {
    const connection = this.selection.selectedConnection();
    const key = this.selection.contextKey();
    const selection = this.selection.revision;
    if (!key || !this.selection.canManage() || connection?.connectionId !== connectionId)
      return null;
    const known = this.selection
      .snapshot()
      ?.publications.items.find((entry) => entry.id === entryId);
    if (known) return known;
    let entry: MarketplaceEntry | null;
    try {
      const preparedKey = vintedPreparedReadKeys.publication(connectionId, entryId);
      entry =
        this.preparedReads.take<MarketplaceEntry | null>(preparedKey)?.value ??
        (await this.preparedReads.read(preparedKey, () =>
          this.api.readPublication(this.selection.scope(connection), entryId),
        ));
    } catch (error) {
      if (this.selection.isCurrent(key) && selection === this.selection.revision)
        this.handleError(error);
      throw error;
    }
    if (!this.selection.isCurrent(key) || selection !== this.selection.revision) return null;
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
  async refreshStoredPublication(
    scope: AccountScope,
    entryId: string,
    afterSave = false,
  ): Promise<void> {
    const key = this.selection.contextKey();
    const connection = this.selection.selectedConnection();
    const selection = this.selection.revision;
    if (
      !key ||
      !this.selection.canManage() ||
      connection?.connectionId !== scope.connectionId ||
      connection.workspaceId !== scope.workspaceId
    )
      return;
    const requestKey = JSON.stringify([key, selection, entryId]);
    const running = this.publicationRefreshes.get(requestKey);
    if (running && !afterSave) return running;
    const request = this.api
      .readPublication(this.selection.scope(connection), entryId)
      .then((entry) => {
        if (
          this.publicationRefreshes.get(requestKey) !== request ||
          !entry ||
          entry.id !== entryId ||
          entry.workspaceId !== scope.workspaceId ||
          entry.connectionId !== scope.connectionId ||
          !this.selection.isCurrent(key) ||
          selection !== this.selection.revision ||
          !this.selection.canManage()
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
      if (this.publicationRefreshes.get(requestKey) === request)
        this.publicationRefreshes.delete(requestKey);
    }
  }

  /** Übernimmt eine bereits gelesene Zeile auch im Snapshot des ausgewählten Kontos. */
  replaceStoredPublication(entry: MarketplaceEntry): void {
    const account = this.selection.selectedConnection();
    if (
      !this.selection.canManage() ||
      account?.connectionId !== entry.connectionId ||
      account.workspaceId !== entry.workspaceId
    )
      return;
    this.rememberStoredDescription(entry);
    this.observeListingMetrics([entry]);
    this.vintedListFirstPages.updatePublication(entry);
    this.selection.accountSnapshot.update((snapshot) => {
      if (!snapshot?.publications.items.some((item) => item.id === entry.id)) return snapshot;
      const updated = {
        ...snapshot,
        publications: {
          ...snapshot.publications,
          items: snapshot.publications.items.map((item) => (item.id === entry.id ? entry : item)),
        },
      };
      const key = this.selection.contextKey();
      if (key) {
        this.workspaceCache.setSnapshot(key, updated.connectionId, account.lastSyncedAt, updated);
      }
      return updated;
    });
  }

  cachedListingDescription(
    connectionId: string,
    entry: MarketplaceEntry,
  ): VintedListingDescription | null {
    const connection = this.selection.selectedConnection();
    if (
      !this.selection.canManage() ||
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
    const connection = this.selection.selectedConnection();
    const key = this.selection.contextKey();
    const selection = this.selection.revision;
    if (!key || !this.selection.canManage() || connection?.connectionId !== connectionId)
      throw new Error('Wähle zuerst das Vinted-Konto aus.');
    const cached = this.descriptions.get(entryId);
    if (cached) {
      this.cacheDescription(entryId, cached);
      return cached;
    }
    const known = this.selection
      .snapshot()
      ?.publications.items.find((entry) => entry.id === entryId);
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
      .readListingData(this.selection.scope(connection), entryId, token)
      .then((read) => {
        if (!this.selection.isCurrent(key) || selection !== this.selection.revision)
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
    const key = this.selection.contextKey();
    const selection = this.selection.revision;
    const connection = this.selection.selectedConnection();
    const token = this.auth.session()?.access_token;
    if (
      !key ||
      !this.selection.isCurrent(key) ||
      !this.selection.canManage() ||
      connection?.executionMode !== 'cloud' ||
      connection.connectionId !== connectionId ||
      connection.status !== 'connected' ||
      !token
    )
      throw new Error('Wähle zuerst das verbundene Vinted-Konto aus.');
    if (
      !this.selection.accountSnapshot()?.publications.items.some((entry) => entry.id === entryId)
    ) {
      const entry = await this.api.readPublication(this.selection.scope(connection), entryId);
      if (
        !entry ||
        entry.connectionId !== connectionId ||
        entry.workspaceId !== connection.workspaceId ||
        !this.selection.isCurrent(key) ||
        selection !== this.selection.revision
      )
        throw new Error('Das Inserat ist in diesem Vinted-Konto nicht verfügbar.');
    }
    await this.browserApi.deleteListing(this.selection.scope(connection), entryId, token);
    this.rememberDeletion(connectionId, entryId);
    this.vintedListFirstPages.clear();
    if (!this.selection.isCurrent(key) || selection !== this.selection.revision)
      throw new Error('Die Kontoauswahl hat sich geändert. Prüfe die Löschung bei Vinted.');
    this.selection.accountSnapshot.update((value) =>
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
    const key = this.selection.contextKey();
    const selection = this.selection.revision;
    const connection = this.selection.selectedConnection();
    const token = this.auth.session()?.access_token;
    // Der Beschreibungsabruf nutzt denselben exklusiven Browser. Die Maske ist bereits offen;
    // nur der Hintergrundabruf wartet, damit sich die beiden Anfragen nicht gegenseitig ablehnen.
    await this.descriptionRequests.get(entryId)?.catch(() => undefined);
    if (
      !key ||
      !this.selection.isCurrent(key) ||
      selection !== this.selection.revision ||
      !this.selection.canManage() ||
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
      .readListingContent(
        this.selection.scope(connection),
        entryId,
        connection.externalAccountId,
        token,
      )
      .then((listing) => {
        if (!this.selection.isCurrent(key) || selection !== this.selection.revision)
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
    const connection = this.selection.selectedConnection();
    const token = this.auth.session()?.access_token;
    const key = this.selection.contextKey(),
      selection = this.selection.revision;
    if (
      !key ||
      !this.selection.canManage() ||
      connection?.connectionId !== connectionId ||
      connection.executionMode !== 'cloud' ||
      connection.status !== 'connected' ||
      !token
    )
      throw new Error('Wähle zuerst das verbundene Vinted-Konto aus.');
    await this.browserApi.saveListingIntent(
      this.selection.scope(connection),
      entryId,
      intent,
      token,
    );
    if (this.selection.isCurrent(key) && selection === this.selection.revision)
      await this.refreshStoredPublication(this.selection.scope(connection), entryId, true);
  }

  /** Speichert geänderte Angaben bei Vinted; die Lesekopie folgt erst nach der Bestätigung. */
  async saveListingContent(
    connectionId: string,
    entryId: string,
    base: VintedListingContent,
    content: VintedListingContent,
    photos?: VintedListingPhotoArrangement,
  ): Promise<void> {
    const key = this.selection.contextKey();
    const selection = this.selection.revision;
    const connection = this.selection.selectedConnection();
    const token = this.auth.session()?.access_token;
    if (
      !this.selection.canManage() ||
      connection?.executionMode === 'local' ||
      connection?.connectionId !== connectionId ||
      connection.status !== 'connected' ||
      !token
    )
      throw new Error('Wähle zuerst das verbundene Vinted-Konto aus.');
    await this.browserApi.saveListingContent(
      this.selection.scope(connection),
      entryId,
      base,
      content,
      token,
      photos,
    );
    if (!key || !this.selection.isCurrent(key) || selection !== this.selection.revision)
      throw new Error('Die Kontoauswahl hat sich geändert. Prüfe die Änderung bei Vinted.');
    this.cacheDescription(entryId, { description: content.description, cacheState: 'unconfirmed' });
    this.selection.accountSnapshot.update((value) =>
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
                        originalCoverPath: undefined,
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
    const key = this.selection.contextKey();
    const selection = this.selection.revision;
    const connection = this.selection.selectedConnection();
    const token = this.auth.session()?.access_token;
    if (
      !this.selection.canManage() ||
      connection?.executionMode === 'local' ||
      connection?.connectionId !== connectionId ||
      connection.status !== 'connected' ||
      !token
    )
      throw new Error('Wähle zuerst das verbundene Vinted-Konto aus.');
    const fields = await this.browserApi.readListingEdit(
      this.selection.scope(connection),
      entryId,
      token,
    );
    if (!key || !this.selection.isCurrent(key) || selection !== this.selection.revision)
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
    const key = this.selection.contextKey();
    const selection = this.selection.revision;
    const connection = this.selection.selectedConnection();
    const token = this.auth.session()?.access_token;
    await this.descriptionRequests.get(entryId)?.catch(() => undefined);
    await this.contentRequests.get(entryId)?.catch(() => undefined);
    if (
      !key ||
      !this.selection.isCurrent(key) ||
      selection !== this.selection.revision ||
      !this.selection.canManage() ||
      connection?.executionMode === 'local' ||
      connection?.connectionId !== connectionId ||
      connection.status !== 'connected' ||
      !token
    )
      throw new Error('Wähle zuerst das verbundene Vinted-Konto aus.');
    try {
      await this.browserApi.saveListingPrice(
        this.selection.scope(connection),
        entryId,
        expectedPriceCents,
        priceCents,
        token,
      );
    } catch (error) {
      if (
        error instanceof VintedListingPriceChangedError &&
        this.selection.isCurrent(key) &&
        selection === this.selection.revision
      )
        this.updateListingPriceSnapshot(connectionId, entryId, error.priceCents);
      throw error;
    }
    if (!key || !this.selection.isCurrent(key) || selection !== this.selection.revision)
      throw new Error('Die Kontoauswahl hat sich geändert. Prüfe die Änderung bei Vinted.');
    this.updateListingPriceSnapshot(connectionId, entryId, priceCents);
  }

  private updateListingPriceSnapshot(
    connectionId: string,
    entryId: string,
    priceCents: number,
  ): void {
    this.selection.accountSnapshot.update((snapshot) =>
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
    const key = this.selection.contextKey();
    const selection = this.selection.revision;
    const connection = this.selection.selectedConnection();
    const token = this.auth.session()?.access_token;
    if (
      !this.selection.canManage() ||
      connection?.executionMode === 'local' ||
      connection?.connectionId !== connectionId ||
      connection.status !== 'connected' ||
      !token
    )
      throw new Error('Wähle zuerst das verbundene Vinted-Konto aus.');
    await this.browserApi.saveListingEdit(this.selection.scope(connection), entryId, fields, token);
    if (!key || !this.selection.isCurrent(key) || selection !== this.selection.revision)
      throw new Error('Die Kontoauswahl hat sich geändert. Prüfe die Änderung bei Vinted.');
    this.cacheDescription(entryId, { description: fields.description, cacheState: 'unconfirmed' });
    this.selection.accountSnapshot.update((value) =>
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

  clearDescriptions(): void {
    this.descriptions.clear();
    this.descriptionRequests.clear();
    this.contentRequests.clear();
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

  clearListingMetrics(): void {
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
  withoutConfirmedDeletions<T extends { items: readonly MarketplaceEntry[]; total?: number }>(
    connectionId: string,
    page: T,
    complete: boolean,
  ): T {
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

  acceptSnapshot(snapshot: MarketplaceSnapshot): void {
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
    this.selection.accountSnapshot.set(snapshot);
    const key = this.selection.contextKey();
    if (key) {
      const connection = this.selection
        .connections()
        .find((account) => account.connectionId === snapshot.connectionId);
      this.workspaceCache.setSnapshot(
        key,
        snapshot.connectionId,
        connection?.lastSyncedAt ?? null,
        snapshot,
      );
    }
  }

  observeListingMetrics(entries: readonly MarketplaceEntry[]): void {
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
