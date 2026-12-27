import { AuthService } from '../../../../core/services/auth.service';
import { readContext } from '../../../../core/services/pending-read';
import { PreparedReadService } from '../../../../core/services/prepared-read.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import type { EbayCacheSync } from '../../../../../../supabase/functions/_shared/ebay-cache-contracts';
import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import type {
  EbayConnection,
  EbayListing,
  EbayOrder,
  EbayListingTraffic,
  EbayPage,
} from '../../../../../../supabase/functions/_shared/ebay-contracts';
import { EbayAccountApiService, EbayAccountRequestError } from './ebay-account-api.service';
import { ebayReadKey } from '../models/ebay-read-key';
import type { EbayOrderBooking } from '../../../../../../supabase/functions/_shared/ebay-order-import-contracts';

@Injectable({ providedIn: 'root' })
export class EbayAccountStore {
  private readonly destroyRef = inject(DestroyRef);
  private readonly refreshRequests = signal<
    Partial<Record<'orders' | 'listings', { completedAt: string | null; sending: boolean }>>
  >({});
  private readonly loadedPageCounts = new Map<'orders' | 'listings', number>();
  readonly refreshStatus = computed(() => {
    const request = this.refreshRequests()[this.section()];
    if (request?.sending) return 'requesting';
    if (this.sync()?.status === 'syncing') return 'syncing';
    if (request && this.sync()?.status !== 'error') return 'pending';
    return null;
  });
  private readonly api = inject(EbayAccountApiService);
  private readonly auth = inject(AuthService);
  private readonly workspace = inject(WorkspaceService);
  private readonly prepared = inject(PreparedReadService);
  private userId: string | null = null;
  private access: unknown = null;
  private readonly scopeContext = signal<{ userId: string | null; workspaceId: string | null }>({
    userId: null,
    workspaceId: null,
  });
  private readonly pages = new Map<
    string,
    {
      total: number | null;
      nextPage: number | null;
      hasRead: boolean;
      sync: EbayCacheSync | null;
      error: string | null;
    }
  >();
  readonly sync = signal<EbayCacheSync | null>(null);
  readonly initialSyncPending = computed(
    () =>
      !this.sync()?.lastCompletedAt &&
      (this.sync()?.status === 'pending' || this.sync()?.status === 'syncing'),
  );
  constructor() {
    const timer = setInterval(() => {
      if (
        this.contextMatches() &&
        (this.refreshRequests()[this.section()] ||
          ['pending', 'syncing'].includes(this.sync()?.status ?? ''))
      )
        void this.readCache(false);
    }, 5000);
    this.destroyRef.onDestroy(() => clearInterval(timer));
    effect(() => {
      const userId = this.auth.currentUser()?.id ?? null;
      const workspaceId = this.workspace.currentWorkspace()?.id ?? null;
      untracked(() => {
        if (userId !== this.userId || workspaceId !== this.workspaceId) this.reset(null);
      });
    });
  }
  private revision = 0;
  private bookingRevision = 0;
  readonly orderBookings = signal<Readonly<Record<string, EbayOrderBooking>>>({});
  readonly bookingStatusesLoading = signal(false);
  readonly bookingError = signal<string | null>(null);
  private workspaceId: string | null = null;
  readonly isConfigured = signal(false);
  readonly importAvailable = signal(false);
  readonly listingManagementAvailable = signal(false);
  readonly traffic = signal<Readonly<Record<string, EbayListingTraffic>>>({});
  readonly trafficLoading = signal(false);
  readonly trafficError = signal<string | null>(null);
  readonly trafficPeriod = signal<{
    startDate: string;
    endDate: string;
    lastUpdatedDate: string | null;
  } | null>(null);
  private trafficRevision = 0;
  private readonly connectionData = signal<EbayConnection | null>(null);
  readonly connection = computed(() => (this.contextMatches() ? this.connectionData() : null));
  readonly isLoading = signal(false);
  private readonly statusConfirmed = signal(false);
  /** Ein bestätigter Status bleibt stehen, während er im Hintergrund neu gelesen wird. */
  readonly checkingStatus = computed(() => this.isLoading() && !this.statusConfirmed());
  readonly isReading = signal(false);
  readonly error = signal<string | null>(null);
  readonly dataError = signal<string | null>(null);
  private readonly listingRows = signal<readonly EbayListing[]>([]);
  readonly listings = computed(() => (this.contextMatches() ? this.listingRows() : []));
  private readonly orderRows = signal<readonly EbayOrder[]>([]);
  readonly orders = computed(() => (this.contextMatches() ? this.orderRows() : []));
  readonly section = signal<'listings' | 'orders'>('listings');
  readonly total = signal<number | null>(null);
  readonly nextPage = signal<number | null>(null);
  readonly hasRead = signal(false);

  private contextMatches(): boolean {
    const workspace = this.workspace.currentWorkspace();
    const context = this.scopeContext();
    return (
      !!context.userId &&
      context.userId === this.auth.currentUser()?.id &&
      !!workspace &&
      !workspace.archived_at &&
      workspace.id === context.workspaceId
    );
  }
  private isCurrent(revision: number): boolean {
    return revision === this.revision && this.contextMatches();
  }
  reset(workspaceId: string | null): number {
    this.workspaceId = workspaceId;
    this.userId = this.auth.currentUser()?.id ?? null;
    this.access = readContext(this.workspace);
    this.statusConfirmed.set(false);
    this.scopeContext.set({ userId: this.userId, workspaceId });
    this.revision += 1;
    this.isConfigured.set(false);
    this.importAvailable.set(false);
    this.listingManagementAvailable.set(false);
    this.connectionData.set(null);
    this.isLoading.set(false);
    this.isReading.set(false);
    this.error.set(null);
    this.clearData();
    return this.revision;
  }
  private clearData(): void {
    this.pages.clear();
    this.loadedPageCounts.clear();
    this.refreshRequests.set({});
    this.sync.set(null);
    this.trafficRevision++;
    this.traffic.set({});
    this.trafficLoading.set(false);
    this.trafficError.set(null);
    this.trafficPeriod.set(null);
    this.bookingRevision++;
    this.orderBookings.set({});
    this.bookingStatusesLoading.set(false);
    this.bookingError.set(null);
    this.listingRows.set([]);
    this.orderRows.set([]);
    this.total.set(null);
    this.nextPage.set(null);
    this.hasRead.set(false);
    this.dataError.set(null);
  }
  private message(error: unknown): string {
    return error instanceof Error
      ? error.message
      : 'Die eBay-Anfrage konnte nicht bestätigt werden.';
  }
  private discardRevokedAccess(error: unknown): boolean {
    if (
      !(error instanceof EbayAccountRequestError) ||
      !['unauthorized', 'forbidden', 'needs_login', 'connection_changed'].includes(error.code ?? '')
    )
      return false;
    this.clearData();
    this.connectionData.set(null);
    return true;
  }
  async initialize(
    workspaceId: string | null,
    read: boolean,
    section: 'listings' | 'orders' = this.section(),
  ): Promise<void> {
    const userId = this.auth.currentUser()?.id ?? null;
    const previous = this.connection();
    const sameAccess =
      userId !== null &&
      this.userId === userId &&
      this.workspaceId === workspaceId &&
      this.access === readContext(this.workspace) &&
      this.statusConfirmed();
    const retained =
      sameAccess &&
      previous?.status === 'connected' &&
      Number.isSafeInteger(previous.authorizationVersion);
    this.rememberPage();
    const revision = sameAccess ? ++this.revision : this.reset(workspaceId);
    this.section.set(section);
    if (sameAccess && !retained) this.clearData();
    if (retained) this.restorePage();
    if (sameAccess) {
      this.isReading.set(false);
      this.trafficRevision++;
      this.trafficLoading.set(false);
      this.bookingRevision++;
      this.bookingStatusesLoading.set(false);
    }
    if (!workspaceId) return;
    this.isLoading.set(true);
    try {
      const statusKey = ebayReadKey('status', { workspaceId });
      const status =
        this.prepared.take<Awaited<ReturnType<EbayAccountApiService['loadStatus']>>>(statusKey)
          ?.value ?? (await this.prepared.read(statusKey, () => this.api.loadStatus(workspaceId)));
      if (!this.isCurrent(revision)) return;
      const current = status.connection;
      if (
        !retained ||
        !current ||
        current.status !== 'connected' ||
        current.connectionId !== previous?.connectionId ||
        current.environment !== previous.environment ||
        current.authorizationVersion === undefined ||
        current.authorizationVersion !== previous.authorizationVersion
      )
        this.clearData();
      this.isConfigured.set(status.configured);
      this.importAvailable.set(status.importAvailable === true);
      this.listingManagementAvailable.set(status.listingManagementAvailable === true);
      this.connectionData.set(status.connection);
      this.statusConfirmed.set(true);
      this.error.set(null);
      this.isLoading.set(false);
      if (read && status.configured && status.connection?.status === 'connected')
        await this.read(false);
    } catch (error) {
      if (this.isCurrent(revision)) {
        if (retained) this.discardRevokedAccess(error);
        else this.reset(workspaceId);
        this.error.set(this.message(error));
      }
    } finally {
      if (this.isCurrent(revision)) this.isLoading.set(false);
    }
  }
  async connect(): Promise<string | null> {
    const workspaceId = this.workspaceId;
    if (
      !workspaceId ||
      this.isLoading() ||
      this.isReading() ||
      this.trafficLoading() ||
      !this.isConfigured()
    )
      return null;
    const revision = this.revision;
    this.isLoading.set(true);
    this.error.set(null);
    this.clearData();
    try {
      const url = await this.api.connect(workspaceId);
      return this.isCurrent(revision) ? url : null;
    } catch (error) {
      if (this.isCurrent(revision)) this.error.set(this.message(error));
      return null;
    } finally {
      if (this.isCurrent(revision)) this.isLoading.set(false);
    }
  }
  async disconnect(): Promise<void> {
    const connection = this.connection();
    if (!connection || !this.contextMatches() || this.isLoading()) return;
    // Laufende Antworten werden bereits vor dem Trennen aus der Ansicht ausgeschlossen.
    const revision = ++this.revision;
    this.isLoading.set(true);
    this.isReading.set(false);
    this.error.set(null);
    this.clearData();
    try {
      await this.api.disconnect(connection);
      if (this.isCurrent(revision))
        this.connectionData.set({
          ...connection,
          status: 'disconnected',
          username: null,
          lastReadAt: null,
        });
    } catch (error) {
      if (this.isCurrent(revision)) this.error.set(this.message(error));
    } finally {
      if (this.isCurrent(revision)) this.isLoading.set(false);
    }
  }
  async selectSection(section: 'listings' | 'orders'): Promise<void> {
    if (this.isLoading() || this.isReading() || this.trafficLoading() || this.section() === section)
      return;
    this.rememberPage();
    this.section.set(section);
    this.restorePage();
    await this.read(false);
  }
  async requestRefresh(): Promise<void> {
    const connection = this.connection();
    if (
      !connection ||
      connection.status !== 'connected' ||
      this.isLoading() ||
      this.refreshStatus()
    )
      return;
    const revision = this.revision;
    const section = this.section();
    const completedAt = this.sync()?.lastCompletedAt ?? null;
    const requested = { completedAt, sending: true };
    this.refreshRequests.update((requests) => ({ ...requests, [section]: requested }));
    this.dataError.set(null);
    try {
      await this.api.requestRefresh(connection, section);
      if (!this.contextMatches() || this.refreshRequests()[section] !== requested) return;
      this.refreshRequests.update((requests) => ({
        ...requests,
        [section]: { completedAt, sending: false },
      }));
      if (this.isCurrent(revision) && this.section() === section) await this.readCache(false);
    } catch (error) {
      if (!this.contextMatches() || this.refreshRequests()[section] !== requested) return;
      this.refreshRequests.update((requests) => ({ ...requests, [section]: undefined }));
      this.discardRevokedAccess(error);
      if (this.section() === section) this.dataError.set(this.message(error));
    }
  }
  async read(append: boolean): Promise<void> {
    await this.readCache(append, true);
  }
  private async readCache(append: boolean, refreshTraffic = false): Promise<void> {
    const connection = this.connection();
    if (
      !connection ||
      connection.status !== 'connected' ||
      this.isReading() ||
      this.trafficLoading() ||
      this.isLoading() ||
      !this.isConfigured()
    )
      return;
    const revision = this.revision;
    const section = this.section();
    const page = append ? this.nextPage() : 1;
    if (page === null) return;
    const previousPageCount = this.loadedPageCounts.get(section) ?? 0;
    const pagesToRead = !append && !refreshTraffic ? Math.max(1, previousPageCount) : 1;
    this.isReading.set(true);
    this.dataError.set(null);

    let shouldReadTraffic = false;
    try {
      const opening = page === 1 && pagesToRead === 1;
      const readKey = ebayReadKey(section, connection);
      if (section === 'listings') {
        const ready = opening ? this.prepared.take<EbayPage<EbayListing>>(readKey)?.value : null;
        const result = ready
          ? { ...ready, pagesRead: 1 }
          : await this.loadCachedPages(
              (pageNumber) =>
                opening
                  ? this.prepared.read(readKey, () => this.api.loadListings(connection, pageNumber))
                  : this.api.loadListings(connection, pageNumber),
              page,
              pagesToRead,
              revision,
            );
        if (!result) return;
        this.listingRows.update((items) => this.mergePageRows(items, result.items, append));
        this.applyPageState(section, result, append);
      } else {
        const ready = opening ? this.prepared.take<EbayPage<EbayOrder>>(readKey)?.value : null;
        const result = ready
          ? { ...ready, pagesRead: 1 }
          : await this.loadCachedPages(
              (pageNumber) =>
                opening
                  ? this.prepared.read(readKey, () => this.api.loadOrders(connection, pageNumber))
                  : this.api.loadOrders(connection, pageNumber),
              page,
              pagesToRead,
              revision,
            );
        if (!result) return;
        this.orderRows.update((items) => this.mergePageRows(items, result.items, append));
        this.applyPageState(section, result, append);
      }
      const requested = this.refreshRequests()[section];
      if (
        requested &&
        (this.sync()?.status === 'error' ||
          (this.sync()?.lastCompletedAt && this.sync()?.lastCompletedAt !== requested.completedAt))
      )
        this.refreshRequests.update((requests) => ({ ...requests, [section]: undefined }));
      if (section === 'orders' && this.importAvailable()) void this.readBookingStatuses(connection);
      this.hasRead.set(true);
      this.rememberPage();
      shouldReadTraffic =
        refreshTraffic && section === 'listings' && this.listingManagementAvailable();
    } catch (error) {
      if (!this.isCurrent(revision)) return;
      const errorMessage = this.message(error);
      if (this.discardRevokedAccess(error)) {
        this.dataError.set(errorMessage);
        return;
      }
      this.dataError.set(errorMessage);
      this.rememberPage();
      try {
        const status = await this.api.loadStatus(connection.workspaceId);
        if (this.isCurrent(revision)) {
          this.connectionData.set(status.connection);
          this.importAvailable.set(status.importAvailable === true);
          if (
            status.connection?.status !== 'connected' ||
            status.connection.connectionId !== connection.connectionId ||
            status.connection.authorizationVersion !== connection.authorizationVersion
          ) {
            this.clearData();
            this.dataError.set(errorMessage);
          }
        }
      } catch (statusError) {
        if (this.isCurrent(revision)) {
          this.discardRevokedAccess(statusError);
          this.dataError.set(errorMessage);
        }
      }
    } finally {
      if (this.isCurrent(revision)) this.isReading.set(false);
    }
    if (shouldReadTraffic && this.isCurrent(revision)) await this.readTraffic();
  }
  private applyPageState(
    section: 'listings' | 'orders',
    { total, nextPage, sync, pagesRead }: EbayPage<unknown> & { pagesRead: number },
    append: boolean,
  ): void {
    const previous = append ? (this.loadedPageCounts.get(section) ?? 0) : 0;
    this.loadedPageCounts.set(section, previous + pagesRead);
    this.total.set(total);
    this.nextPage.set(nextPage);
    this.sync.set(sync ?? null);
  }
  private async loadCachedPages<T>(
    loadPage: (page: number) => Promise<EbayPage<T>>,
    firstPage: number,
    pageCount: number,
    revision: number,
  ): Promise<(EbayPage<T> & { pagesRead: number }) | null> {
    let result = await loadPage(firstPage);
    if (!this.isCurrent(revision)) return null;
    const items = [...result.items];
    let pagesRead = 1;
    // Erst nach vollständigem Nachlesen übernehmen: Verschiebungen zwischen Seiten
    // dürfen weder Zeilen verlieren noch gelöschte alte Zeilen weiter anzeigen.
    while (pagesRead < pageCount && result.nextPage !== null) {
      result = await loadPage(result.nextPage);
      if (!this.isCurrent(revision)) return null;
      items.push(...result.items);
      pagesRead++;
    }
    return { ...result, items, pagesRead };
  }
  private mergePageRows<T extends { id: string }>(
    current: readonly T[],
    incoming: readonly T[],
    append: boolean,
  ): readonly T[] {
    const rows = append ? [...current, ...incoming] : incoming;
    return rows.filter(
      (row, index) => rows.findIndex((candidate) => candidate.id === row.id) === index,
    );
  }
  private rememberPage(): void {
    this.pages.set(this.section(), {
      total: this.total(),
      nextPage: this.nextPage(),
      hasRead: this.hasRead(),
      sync: this.sync(),
      error: this.dataError(),
    });
  }
  private restorePage(): void {
    const page = this.pages.get(this.section());
    this.total.set(page?.total ?? null);
    this.nextPage.set(page?.nextPage ?? null);
    this.hasRead.set(page?.hasRead ?? false);
    this.sync.set(page?.sync ?? null);
    this.dataError.set(page?.error ?? null);
  }
  async readTraffic(): Promise<void> {
    const connection = this.connection();
    if (
      !connection ||
      connection.status !== 'connected' ||
      !this.listingManagementAvailable() ||
      this.section() !== 'listings' ||
      this.isReading() ||
      this.isLoading() ||
      this.trafficLoading() ||
      !this.listings().length
    )
      return;
    const revision = ++this.trafficRevision;
    const ids = this.listings().map((listing) => listing.id);
    this.trafficLoading.set(true);
    this.trafficError.set(null);
    let current: Readonly<Record<string, EbayListingTraffic>> = {};
    let period: ReturnType<typeof this.trafficPeriod> = null;
    try {
      for (let offset = 0; offset < ids.length; offset += 50) {
        const chunk = ids.slice(offset, offset + 50);
        const preparedKey = ebayReadKey('listing-traffic', connection, ...chunk);
        const report =
          this.prepared.take<Awaited<ReturnType<EbayAccountApiService['loadTraffic']>>>(preparedKey)
            ?.value ??
          (await this.prepared.read(preparedKey, () => this.api.loadTraffic(connection, chunk)));
        if (revision !== this.trafficRevision) return;
        current = {
          ...current,
          ...Object.fromEntries(report.items.map((item) => [item.listingId, item])),
        };
        // Bisherige Aufrufe bleiben stehen, bis alle Inserate neu gelesen sind.
        this.traffic.update((previous) => ({ ...previous, ...current }));
        period = {
          startDate: report.startDate,
          endDate: report.endDate,
          lastUpdatedDate: report.lastUpdatedDate,
        };
        this.trafficPeriod.set(period);
      }
    } catch (error) {
      if (revision === this.trafficRevision) this.trafficError.set(this.message(error));
    } finally {
      if (revision === this.trafficRevision) {
        this.traffic.set(current);
        this.trafficPeriod.set(period);
        this.trafficLoading.set(false);
      }
    }
  }
  private async readBookingStatuses(connection: EbayConnection): Promise<void> {
    const revision = ++this.bookingRevision;
    const orders = this.orders();
    let next = 0;
    this.bookingStatusesLoading.set(true);
    this.bookingError.set(null);
    const worker = async () => {
      while (revision === this.bookingRevision && next < orders.length) {
        const order = orders[next++];
        try {
          const preparedKey = ebayReadKey('order-status', connection, order.id);
          const booking =
            this.prepared.take<EbayOrderBooking>(preparedKey)?.value ??
            (await this.prepared.read(preparedKey, () =>
              this.api.loadOrderStatus(connection, order.id),
            ));
          if (revision === this.bookingRevision)
            this.orderBookings.update((items) => ({ ...items, [order.id]: booking }));
        } catch {
          if (revision === this.bookingRevision)
            this.bookingError.set(
              'Einige Buchungsstände konnten nicht geprüft werden. Lade die Daten erneut.',
            );
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, orders.length) }, worker));
    if (revision === this.bookingRevision) this.bookingStatusesLoading.set(false);
  }
}
