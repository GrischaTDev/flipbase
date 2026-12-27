import '@angular/compiler';
import { Component, computed, signal, ɵresolveComponentResources } from '@angular/core';
import { globSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
  ROUTER_OUTLET_DATA,
  Router,
} from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { afterEach, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { CustomSelectComponent } from '../../../../../../shared/components/custom-select/custom-select.component';
import { DataTableComponent } from '../../../../../../shared/components/data-table/data-table.component';
import { LoadingIndicatorComponent } from '../../../../../../shared/components/loading-indicator/loading-indicator.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import { ProductThumbnailComponent } from '../../../../../../shared/components/product-thumbnail/product-thumbnail.component';
import { TableActionMenuComponent } from '../../../../../../shared/components/table-action-menu/table-action-menu.component';
import { VintedListingAgeComponent } from '../vinted-listing-age/vinted-listing-age.component';
import { VintedCardPhotoOverlaysComponent } from '../../../photos/components/vinted-card-photo-overlays/vinted-card-photo-overlays.component';
import { VintedListingEditorComponent } from '../vinted-listing-editor/vinted-listing-editor.component';
import { VintedListingPriceDialogComponent } from '../vinted-listing-price-dialog/vinted-listing-price-dialog.component';
import { VintedPhotoStatusComponent } from '../../../photos/components/vinted-photo-status/vinted-photo-status.component';
import { VintedListingFavoriteDiscountDialogComponent } from './vinted-listing-favorite-discount-dialog.component';
import { VintedListingMetricsComponent } from './vinted-listing-metrics.component';
import { VintedListingsTableComponent } from './vinted-listings-table.component';
import { ConfirmDialogService } from '../../../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';
import { AuthService } from '../../../../../../core/services/auth.service';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import { MarketplaceListingStatisticsStore } from '../../services/marketplace-listing-statistics.store';
import { MarketplaceApiService } from '../../../../shared/services/marketplace-api.service';
import { createMarketplaceFixtures } from '../../../../shared/testing/marketplace-fixtures';
import { VintedListingJobService } from '../../services/vinted-listing-job.service';
import { VintedListingDraftService } from '../../services/vinted-listing-draft.service';
import { VintedListingImageService } from '../../../photos/services/vinted-listing-image.service';
import {
  VintedRelistingPlanStore,
  type VintedRelistingPlan,
} from '../../services/vinted-relisting-plan.store';
import { VintedListingsComponent } from './vinted-listings.component';
import { VintedListingActionOverviewComponent } from '../../../actions/components/vinted-listing-action-overview/vinted-listing-action-overview.component';
import { VintedActionOverviewHeaderStore } from '../../../actions/services/vinted-action-overview-header.store';
import { parseMarketplacePage } from '../../../../shared/models/marketplace-response';
import { emptyVintedListingContent } from '../../models/vinted-listing-content';
import { parseVintedListingJob, type VintedListingJob } from '../../models/vinted-listing-job';
import type { MarketplaceEntry } from '../../../../shared/models/marketplace-read.models';
import type { MarketplaceConnection } from '../../../../shared/models/marketplace.models';
import type { VintedRelistingPlanRecord } from '../../models/vinted-relisting-plan';
import { vintedListingSourceContent } from '../../models/vinted-listing-source';
import { VintedListingOperationStore } from '../../services/vinted-listing-operation.store';
import { ToastService } from '../../../../../../shared/components/toast/toast.service';
import { VintedFavoriteMessageApiService } from '../../../messages/services/vinted-favorite-message-api.service';
import type { FavoriteMessageSettings } from '../../../messages/models/vinted-favorite-messages';
import type { VintedAccountAction } from '../../../actions/models/vinted-account-action';
import { VintedAccountViewService } from '../../../accounts/services/vinted-account-view.service';
import { VintedListFirstPages } from '../../../accounts/services/vinted-list-first-pages';

const [accountA, accountB] = createMarketplaceFixtures().connections;
afterEach(() => {
  localStorage.clear();
  TestBed.resetTestingModule();
  vi.useRealTimers();
});

/** Anzeige und Bestand teilen dieselben Pläne; ein eigenes Titelbild gibt es hier nicht. */
function planSignals() {
  const plans = signal<readonly VintedRelistingPlan[]>([]);
  return { plans, displayedPlans: plans };
}
function setup(connectionId: string, outletData?: unknown) {
  const query = new BehaviorSubject(convertToParamMap({ connectionId }));
  const connections = signal<(typeof accountA)[]>([]);
  const selectedConnection = signal(accountA);
  const loading = signal(true);
  const readVintedList = vi.fn<MarketplaceApiService['readVintedList']>();
  const readPublication = vi.fn<MarketplaceApiService['readPublication']>();
  const navigate = vi.fn(async () => {
    query.next(convertToParamMap({}));
    return true;
  });
  const favoriteMessages = {
    read: vi
      .fn<VintedFavoriteMessageApiService['read']>()
      .mockResolvedValue(favoriteSettings(false)),
  };
  const store = {
    connections,
    canManage: signal(true),
    selectedConnection,
    loading,
    loadingSnapshot: signal(false),
    selectionVersion: signal(1),
    snapshot: signal(null),
    listingMetricChanges: signal({}),
    listingConfirmations: signal(0),
    consumeListingMetricChanges: () => ({}),
    vintedListFirstPages: new VintedListFirstPages(),
    observeCombinedImports: () => () => undefined,
    refreshStoredPublication: vi.fn().mockResolvedValue(undefined),
    replaceStoredPublication: vi.fn(),
    saveListingPrice: vi.fn().mockResolvedValue(undefined),
    deleteListing: vi.fn().mockResolvedValue(undefined),
    async selectConnection(id: string) {
      this.selectionVersion.update((value) => value + 1);
      const account = connections().find((item) => item.connectionId === id);
      if (account) selectedConnection.set(account);
    },
  };
  TestBed.configureTestingModule({
    providers: [
      {
        provide: VintedRelistingPlanStore,
        useValue: {
          ...planSignals(),
          error: signal(null),
          combinedPublicationRevision: signal(0),
          refresh: vi.fn(),
          discardFailed: vi.fn().mockResolvedValue(undefined),
          canEdit: VintedRelistingPlanStore.prototype.canEdit,
        },
      },
      { provide: AuthService, useValue: { currentUser: signal({ id: 'price-user' }) } },
      MarketplaceListingStatisticsStore,
      {
        provide: MarketplaceApiService,
        useValue: {
          readListingStatistics: vi.fn<MarketplaceApiService['readListingStatistics']>(
            async (scope, periodMinutes) => ({ ...scope, periodMinutes, items: [] }),
          ),
          readVintedList,
          readPublication,
        },
      },
      { provide: MarketplaceAccountStore, useValue: store },
      { provide: VintedFavoriteMessageApiService, useValue: favoriteMessages },
      {
        provide: WorkspaceService,
        useValue: { currentWorkspace: signal({ id: accountA.workspaceId }) },
      },
      {
        provide: ActivatedRoute,
        useValue: { queryParamMap: query, snapshot: { queryParamMap: query.value } },
      },
      {
        provide: Router,
        useValue: {
          navigate,
        },
      },
      ...(outletData === undefined
        ? []
        : [{ provide: ROUTER_OUTLET_DATA, useValue: signal(outletData) }]),
    ],
  });
  const component = TestBed.runInInjectionContext(() => new VintedListingsComponent());
  return { component, store, query, favoriteMessages, readVintedList, readPublication, navigate };
}

function favoriteSettings(enabled: boolean): FavoriteMessageSettings {
  return {
    workspaceId: accountA.workspaceId,
    enabled,
    active: enabled,
    version: 1,
    legacy: false,
    legacyEnabledConnectionIds: [],
    config: null,
    lastCheckedAt: null,
    events: [],
  };
}

it('übernimmt Kontochips und Aktualisierungsalter aus der Vinted-Seite', () => {
  const syncedAt = new Date(Date.now() - 3 * 60_000).toISOString();
  const { component } = setup('', {
    accountChips: null,
    accountStatus: { problem: null, intervalMinutes: 15, syncedAt },
  });
  expect(component.headerData()?.accountStatus?.intervalMinutes).toBe(15);
  expect(component.syncAge()).toBe('vor 3 Min');
});

it('reserviert den Rabattplatz sofort und behält die bestätigte Aktion bei Rückkehr, bis die neue Antwort sie zurücknimmt', async () => {
  const { component, favoriteMessages } = setup('');
  const entry = parseMarketplacePage(
    {
      items: [{ ...accountA, id: 'listing', externalId: '123', publicationState: 'active' }],
      total: 1,
      nextCursor: null,
    },
    accountA,
  ).items[0];
  favoriteMessages.read.mockResolvedValueOnce(favoriteSettings(true));
  TestBed.tick();
  expect(component.favoriteDiscountSlot(entry)).toBe(true);
  expect(component.discountConfirmed()).toBe(false);
  await Promise.resolve();
  const second = TestBed.runInInjectionContext(() => new VintedListingsComponent());
  TestBed.tick();
  expect(second.favoriteDiscountActionVisible(entry)).toBe(true);
  expect(second.discountConfirmed()).toBe(true);
  await Promise.resolve();
  expect(second.favoriteDiscountActionVisible(entry)).toBe(false);
  expect(second.favoriteDiscountSlot(entry)).toBe(true);
});

it('zeigt den Rabatt in Alle Konten und öffnet den Dialog für das Konto des Inserats', async () => {
  const { component, store, favoriteMessages } = setup('');
  store.connections.set([accountA, accountB]);
  favoriteMessages.read.mockResolvedValue(favoriteSettings(true));
  const publication = (account: MarketplaceConnection) =>
    parseMarketplacePage(
      {
        items: [{ ...account, id: 'listing', externalId: '123', publicationState: 'active' }],
        total: 1,
        nextCursor: null,
      },
      account,
    ).items[0];

  TestBed.tick();
  await Promise.resolve();
  expect(component.favoriteDiscountActionVisible(publication(accountA))).toBe(true);
  expect(component.favoriteDiscountActionVisible(publication(accountB))).toBe(false);

  TestBed.inject(VintedAccountViewService).selectAccountView(true);
  TestBed.tick();
  expect(component.favoriteDiscountActionVisible(publication(accountA))).toBe(true);
  const listing = publication(accountB);
  expect(component.favoriteDiscountActionVisible(listing)).toBe(true);
  expect(component.favoriteDiscountActionVisible({ ...listing, publicationState: 'draft' })).toBe(
    false,
  );
  component.openFavoriteDiscount(listing);
  expect(component.favoriteDiscountEntry()).toBe(listing);
  expect(favoriteMessages.read).toHaveBeenCalledExactlyOnceWith(accountA.workspaceId, false);

  store.canManage.set(false);
  expect(component.favoriteDiscountEntry()).toBeNull();
});

it('öffnet die Vorlage eines anderen Kontos aus Alle Konten, ohne zuerst die Kontoansicht umzuschalten', () => {
  const { component, store, navigate } = setup('');
  store.connections.set([accountA, accountB]);
  TestBed.inject(VintedAccountViewService).selectAccountView(true);
  const entry = parseMarketplacePage(
    {
      items: [{ ...accountB, id: 'listing-b', externalId: '123', title: 'Aus Konto B' }],
      total: 1,
      nextCursor: null,
    },
    accountB,
  ).items[0];

  component.createDraftFromListing(entry);

  expect(navigate).toHaveBeenCalledExactlyOnceWith(['/marketplaces/vinted/listings/new'], {
    queryParams: {
      workspaceId: accountB.workspaceId,
      connectionId: accountB.connectionId,
      templateListingId: entry.id,
    },
    info: expect.objectContaining({ entry, userId: 'price-user' }),
  });
  expect(store.selectedConnection()).toBe(accountA);
});

it('trennt „Neu einstellen“ vom Entwurf aus einem Inserat', () => {
  const { component, navigate, store } = setup('');
  const entry = parseMarketplacePage(
    {
      items: [
        {
          ...accountB,
          id: 'listing-b',
          externalId: '123',
          title: 'Aus Konto B',
          publicationState: 'active',
        },
      ],
      total: 1,
      nextCursor: null,
    },
    accountB,
  ).items[0]!;
  store.connections.set([accountA, accountB]);
  TestBed.inject(VintedAccountViewService).selectAccountView(true);
  TestBed.tick();
  const queryParams = {
    workspaceId: entry.workspaceId,
    connectionId: accountB.connectionId,
    templateListingId: entry.id,
  };
  const info = expect.objectContaining({ entry, userId: 'price-user' });

  component.openRelisting(entry);
  expect(navigate).toHaveBeenLastCalledWith(['/marketplaces/vinted/listings/new'], {
    queryParams: { ...queryParams, mode: 'relist' },
    info,
  });
  component.createDraftFromListing(entry);
  expect(navigate).toHaveBeenLastCalledWith(['/marketplaces/vinted/listings/new'], {
    queryParams,
    info,
  });
  expect(store.selectedConnection()).toBe(accountA);

  // Ein reserviertes Inserat lässt sich kopieren, aber nicht löschen und neu veröffentlichen.
  const reserved = { ...entry, publicationState: 'reserved' as const };
  navigate.mockClear();
  component.openRelisting(reserved);
  expect(navigate).not.toHaveBeenCalled();
  component.createDraftFromListing(reserved);
  expect(navigate).toHaveBeenCalledOnce();
});

it('wählt das Konto aus einem Favoritenlink nach dem Laden einmalig und respektiert danach Deinen Kontowechsel', async () => {
  const { store } = setup(accountB.connectionId);
  TestBed.tick();
  expect(store.selectedConnection().connectionId).toBe(accountA.connectionId);
  store.connections.set([accountA, accountB]);
  store.loading.set(false);
  TestBed.tick();
  await Promise.resolve();
  TestBed.tick();
  expect(store.selectedConnection().connectionId).toBe(accountB.connectionId);
  await store.selectConnection(accountA.connectionId);
  TestBed.tick();
  expect(store.selectedConnection().connectionId).toBe(accountA.connectionId);
});

it('verbraucht den Linkparameter, damit ein neuer Mount nach manuellem Kontowechsel nicht zurückwählt', async () => {
  const { store, query } = setup(accountB.connectionId);
  store.connections.set([accountA, accountB]);
  store.loading.set(false);
  TestBed.tick();
  await Promise.resolve();
  TestBed.tick();
  expect(query.value.get('connectionId')).toBeNull();
  await store.selectConnection(accountA.connectionId);
  TestBed.runInInjectionContext(() => new VintedListingsComponent());
  TestBed.tick();
  expect(store.selectedConnection().connectionId).toBe(accountA.connectionId);
});

it.each(['foreign-account', ''])('ignoriert einen fremden oder leeren Kontoquery %j', (id) => {
  const { store } = setup(id);
  const select = vi.spyOn(store, 'selectConnection');
  store.connections.set([accountA, accountB]);
  store.loading.set(false);
  TestBed.tick();
  expect(store.selectedConnection().connectionId).toBe(accountA.connectionId);
  expect(select).not.toHaveBeenCalled();
});

it('akzeptiert auch eine bekannte Konto-ID nur aus Deinem aktuellen Workspace', () => {
  const { store } = setup(accountB.connectionId);
  store.connections.set([accountA, { ...accountB, workspaceId: 'foreign-workspace' }]);
  store.loading.set(false);
  TestBed.tick();
  expect(store.selectedConnection().connectionId).toBe(accountA.connectionId);
});

it('bindet keine Statistik mehr in den Kleiderschrank ein', async () => {
  const { readFile } = await import('node:fs/promises');
  const template = await readFile(
    'src/app/features/marketplaces/vinted/listings/components/vinted-listings/vinted-listings.component.html',
    'utf8',
  );
  expect(template).not.toContain('app-vinted-wardrobe-statistics');
});

it('schließt den Preisdialog sofort und zeigt einen Fehler in den laufenden Aktionen', async () => {
  const { component, store } = setup('');
  TestBed.tick();
  const entry = parseMarketplacePage(
    {
      items: [
        {
          ...accountA,
          id: 'price-1',
          title: 'Schal',
          price: 29.9,
          currency: 'EUR',
          publicationState: 'active',
        },
      ],
      total: 1,
      nextCursor: null,
    },
    accountA,
  ).items[0];
  component.changePrice(entry, new MouseEvent('click'));
  expect(component.priceEditor.open()).toBe(true);
  expect(component.priceEditor.control.value).toBe(29.9);
  component.priceEditor.control.setValue(25);
  store.saveListingPrice.mockRejectedValueOnce(new Error('Nicht bestätigt'));
  await component.priceEditor.save();
  expect(component.priceEditor.control.value).toBe(25);
  expect(component.priceEditor.error()).toBe('Nicht bestätigt');
  expect(component.priceEditor.open()).toBe(false);
  expect(component.operations.entries()[0]).toMatchObject({
    state: 'error',
    title: 'Schal',
    message: 'Nicht bestätigt',
  });
  expect(TestBed.inject(ToastService).toasts()).toEqual([]);
  component.changePrice(entry, new MouseEvent('click'));
  component.priceEditor.control.setValue(25);
  await component.priceEditor.save();
  expect(store.saveListingPrice).toHaveBeenLastCalledWith(
    accountA.connectionId,
    'price-1',
    2990,
    2500,
  );
  expect(component.priceEditor.open()).toBe(false);
  expect(TestBed.inject(ToastService).toasts()).toMatchObject([
    { type: 'success', title: 'Preis erfolgreich geändert', description: 'Schal' },
  ]);
  expect(component.operations.entries().some((action) => action.state === 'success')).toBe(false);
});

it('erhält Preisdialog und laufende Speicherung bei einer Hintergrundaktualisierung desselben Kontos', async () => {
  const { component, store } = setup('');
  TestBed.tick();
  const entry = parseMarketplacePage(
    {
      items: [{ ...accountA, id: 'price-1', price: 29.9, currency: 'EUR' }],
      total: 1,
      nextCursor: null,
    },
    accountA,
  ).items[0];
  component.changePrice(entry, new MouseEvent('click'));
  component.priceEditor.control.setValue(25);
  store.selectedConnection.set({ ...store.selectedConnection() });
  TestBed.tick();
  expect(component.priceEditor.open()).toBe(true);
  expect(component.priceEditor.control.value).toBe(25);
  let finish!: () => void;
  store.saveListingPrice.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
  const saving = component.priceEditor.save();
  store.selectedConnection.set({ ...store.selectedConnection() });
  TestBed.tick();
  expect(component.savingPrice()).toBe(true);
  expect(component.priceEditor.open()).toBe(false);
  expect(component.operations.isRunning(entry)).toBe(true);
  await component.priceEditor.save();
  expect(store.saveListingPrice).toHaveBeenCalledOnce();
  finish();
  await saving;
  expect(TestBed.inject(ToastService).toasts()).toMatchObject([
    { type: 'success', title: 'Preis erfolgreich geändert' },
  ]);
  expect(component.operations.entries()).toEqual([]);
});

it('schließt bei einem Kontowechsel den Preisdialog und verwirft verspätete Antworten', async () => {
  const { component, store } = setup('');
  TestBed.tick();
  const entry = parseMarketplacePage(
    {
      items: [{ ...accountA, id: 'price-1', price: 29.9, currency: 'EUR' }],
      total: 1,
      nextCursor: null,
    },
    accountA,
  ).items[0];
  component.changePrice(entry, new MouseEvent('click'));
  component.priceEditor.control.setValue(25);
  let finish!: () => void;
  store.saveListingPrice.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
  const saving = component.priceEditor.save();
  await component.priceEditor.save();
  component.priceEditor.close();
  expect(component.priceEditor.open()).toBe(false);
  expect(store.saveListingPrice).toHaveBeenCalledOnce();
  store.selectionVersion.update((version) => version + 1);
  TestBed.tick();
  finish();
  await saving;
  expect(component.priceEditor.open()).toBe(false);
  expect(component.priceEntry()).toBe(null);
  // Der appweite Abschluss bleibt auch beim Wechsel der Artikelansicht sichtbar.
  expect(TestBed.inject(ToastService).toasts()).toMatchObject([
    { type: 'success', title: 'Preis erfolgreich geändert' },
  ]);
});

async function settlePlans() {
  TestBed.tick();
  for (let index = 0; index < 12; index++) await Promise.resolve();
  TestBed.tick();
}

it('lädt Alle Konten nach einer bestätigten neuen Veröffentlichung einmal neu', async () => {
  const { store, readVintedList } = setup('');
  store.connections.set([accountA, accountB]);
  readVintedList.mockResolvedValue({ items: [], total: 0, nextCursor: null, filterCounts: {} });
  TestBed.inject(VintedAccountViewService).selectAccountView(true);
  await settlePlans();
  const reads = readVintedList.mock.calls.length;
  store.listingConfirmations.update((value) => value + 1);
  await settlePlans();
  expect(readVintedList).toHaveBeenCalledTimes(reads + 1);
});

it.each(['bereits bestätigt', 'nach offener Nachprüfung'])(
  'aktualisiert die kombinierte Liste bei einem Auftrag %s nur einmal',
  async (scenario) => {
    const { component, store, readVintedList, readPublication } = setup('');
    store.connections.set([accountA, accountB]);
    const publication = (account: MarketplaceConnection) =>
      parseMarketplacePage(
        { items: [{ ...account, id: 'listing', title: 'Vorher' }], total: 1, nextCursor: null },
        account,
      ).items[0]!;
    const first = publication(accountA);
    const edited = {
      ...publication(accountB),
      imageUrls: [
        'https://images1.vinted.net/first.webp',
        'https://images1.vinted.net/second.webp',
      ],
    };
    const updated = { ...edited, imageUrls: edited.imageUrls.slice(1) };
    const page = { items: [first, edited], total: 3, nextCursor: 'next', filterCounts: {} };
    let resolveInitial!: (value: typeof page) => void;
    readVintedList.mockReturnValueOnce(
      new Promise<typeof page>((resolve) => (resolveInitial = resolve)),
    );
    readPublication.mockResolvedValue(updated);
    const at = '2026-11-29T10:00:00Z';
    const action: VintedAccountAction = {
      workspaceId: edited.workspaceId,
      connectionId: edited.connectionId,
      id: 'edit-action',
      requestId: 'edit-request',
      entryId: edited.id,
      title: edited.title,
      kind: 'listing_edit_intent',
      state: 'succeeded',
      version: 3,
      waitReason: null,
      errorCode: null,
      result: null,
      blockedByActionId: null,
      historyPurged: false,
      resultExpired: false,
      createdAt: at,
      updatedAt: at,
      startedAt: at,
      finishedAt: at,
    };
    const view = TestBed.inject(VintedAccountViewService);
    const publish = (receipt: VintedAccountAction) =>
      component.operations.updateAccountActions('price-user', [receipt]);
    try {
      publish(
        scenario === 'bereits bestätigt'
          ? action
          : { ...action, state: 'outcome_unknown', version: 2, reconciling: true },
      );
      view.selectAccountView(true);
      await settlePlans();
      expect(readPublication).not.toHaveBeenCalled();
      resolveInitial(page);
      await settlePlans();
      if (scenario === 'nach offener Nachprüfung') {
        expect(component.page()).toEqual(page);
        expect(readPublication).not.toHaveBeenCalled();
        publish(action);
        await settlePlans();
      }
      expect(component.page()).toEqual({ ...page, items: [first, updated] });
      expect(store.selectedConnection()).toBe(accountA);
      expect(store.refreshStoredPublication).not.toHaveBeenCalled();
      expect(store.replaceStoredPublication).toHaveBeenCalledExactlyOnceWith(updated);
      publish({ ...action });
      await settlePlans();
      expect(readVintedList).toHaveBeenCalledOnce();
      expect(readPublication).toHaveBeenCalledExactlyOnceWith(
        { workspaceId: accountB.workspaceId, connectionId: accountB.connectionId },
        edited.id,
      );

      let resolveLate!: (entry: MarketplaceEntry) => void;
      readPublication.mockReturnValueOnce(
        new Promise<MarketplaceEntry>((resolve) => (resolveLate = resolve)),
      );
      publish({ ...action, id: 'another-edit' });
      await settlePlans();
      expect(readPublication).toHaveBeenCalledTimes(2);
      view.selectAccountView(false);
      await settlePlans();
      readVintedList.mockResolvedValue({ ...page, items: [first, updated] });
      view.selectAccountView(true);
      await settlePlans();
      resolveLate(edited);
      await settlePlans();
      expect(component.page()).toEqual({ ...page, items: [first, updated] });
    } finally {
      view.selectAccountView(false);
    }
  },
);

function pendingPlans() {
  const selectedConnection = signal(accountA);
  let resolve!: (value: readonly never[]) => void;
  const first = new Promise<readonly never[]>((done) => (resolve = done));
  const listPlans = vi.fn().mockReturnValueOnce(first).mockResolvedValue([]);
  TestBed.configureTestingModule({
    providers: [
      {
        provide: WorkspaceService,
        useValue: { currentWorkspace: signal({ id: accountA.workspaceId }) },
      },
      { provide: AuthService, useValue: { currentUser: signal({ id: 'plan-user' }) } },
      {
        provide: MarketplaceAccountStore,
        useValue: { selectedConnection, canManage: signal(true) },
      },
      {
        provide: VintedListingJobService,
        useValue: { listPlans, listen: vi.fn(() => () => undefined) },
      },
      { provide: VintedListingDraftService, useValue: {} },
      { provide: VintedListingImageService, useValue: { requestCoverPreviews: vi.fn() } },
    ],
  });
  const plans = TestBed.runInInjectionContext(() => new VintedRelistingPlanStore());
  return { plans, selectedConnection, listPlans, resolve };
}
it('verwirft den verspäteten Planabruf eines zuvor gewählten Kontos', async () => {
  const f = pendingPlans();
  await settlePlans();
  f.selectedConnection.set(accountB);
  await settlePlans();
  f.resolve([]);
  await settlePlans();
  expect(f.listPlans).toHaveBeenLastCalledWith(accountB.workspaceId, accountB.connectionId);
  expect(f.plans.plans()).toEqual([]);
});
it('startet nach dem Schließen des Kleiderschranks keinen weiteren Planabruf', async () => {
  const f = pendingPlans();
  await settlePlans();
  TestBed.resetTestingModule();
  f.resolve([]);
  for (let index = 0; index < 12; index++) await Promise.resolve();
  expect(f.listPlans).toHaveBeenCalledOnce();
});

function acceptedPlan(): VintedRelistingPlanRecord {
  const draft = {
    id: '20',
    workspaceId: accountA.workspaceId,
    connectionId: '46300000-0000-4000-8000-000000000021',
    revision: 1,
    relistExternalId: '123',
    inventoryItemId: null,
    content: { ...emptyVintedListingContent(), title: 'Beauftragte Jacke', priceCents: 2000 },
    images: [],
    createdAt: '2026-11-02T12:00:00Z',
    updatedAt: '2026-11-02T12:00:00Z',
  };
  const job = parseVintedListingJob(
    {
      id: '30',
      workspaceId: draft.workspaceId,
      connectionId: draft.connectionId,
      draftId: draft.id,
      draftRevision: 1,
      externalAccountId: '123',
      executionMode: 'cloud',
      action: 'publish',
      state: 'queued',
      version: 1,
      scheduledAt: '2026-11-03T18:00:00Z',
      timeZone: 'Europe/Berlin',
      latePolicy: 'pause_after_30_minutes',
      errorCode: null,
      externalId: null,
      providerState: null,
      verifiedAt: null,
      replacesJobId: null,
      createdAt: draft.createdAt,
      updatedAt: draft.updatedAt,
      relistExternalId: '123',
      relistDeletedAt: '2026-11-03T11:55:00Z',
      itemTitle: draft.content.title,
    },
    draft.workspaceId,
  );
  return { job, draft };
}
function loadedPlanStore(record = acceptedPlan()) {
  const storedEntries = signal<readonly MarketplaceEntry[]>([]);
  const snapshot = computed(() => ({ publications: { items: storedEntries() } }));
  const selectedConnection = signal<MarketplaceConnection>({
    ...accountA,
    connectionId: record.job.connectionId!,
    externalAccountId: record.job.externalAccountId,
  });
  const listPlans = vi.fn().mockResolvedValue([record]);
  const reloadImportedSnapshot = vi.fn().mockResolvedValue(true);
  const cancel = vi.fn(async (job: VintedListingJob) => ({
    ...job,
    state: 'cancelled' as const,
    version: job.version + 1,
  }));
  const load = vi.fn().mockResolvedValue({
    ...record.draft,
    revision: 2,
    content: { ...record.draft.content, title: 'Nicht beauftragt', priceCents: 2500 },
  });
  TestBed.configureTestingModule({
    providers: [
      { provide: AuthService, useValue: { currentUser: signal({ id: 'plan-user' }) } },
      {
        provide: MarketplaceAccountStore,
        useValue: {
          selectedConnection,
          canManage: signal(true),
          reloadImportedSnapshot,
          snapshot,
        },
      },
      {
        provide: VintedListingJobService,
        useValue: { listPlans, cancel, listen: vi.fn(() => () => undefined) },
      },
      {
        provide: WorkspaceService,
        useValue: { currentWorkspace: signal({ id: accountA.workspaceId }) },
      },
      { provide: VintedListingDraftService, useValue: { load } },
      {
        provide: VintedListingImageService,
        useValue: { coverPreviews: () => new Map(), requestCoverPreviews: vi.fn() },
      },
    ],
  });
  const plans = TestBed.runInInjectionContext(() => new VintedRelistingPlanStore());
  return { plans, listPlans, load, reloadImportedSnapshot, selectedConnection, storedEntries };
}

it('hält einen verworfenen Relist auch bei einem verspäteten alten Planabruf freigegeben', async () => {
  const initial = acceptedPlan();
  const record = {
    ...initial,
    job: { ...initial.job, state: 'failed' as const, relistDeletedAt: null },
  };
  const fixture = loadedPlanStore(record);
  await settlePlans();
  let finishPlans!: (records: readonly VintedRelistingPlanRecord[]) => void;
  fixture.listPlans.mockReturnValueOnce(new Promise((resolve) => (finishPlans = resolve)));
  const refreshing = fixture.plans.refresh();
  await fixture.plans.discardFailed(record.job);
  expect(fixture.plans.plans()).toHaveLength(0);

  finishPlans([{ ...record, draft: { ...record.draft, revision: 2 } }]);
  await refreshing;
  expect(fixture.plans.plans()).toHaveLength(0);
});

it('zeigt für einen Plan das verkleinerte Titelbild, sobald es geladen ist', async () => {
  const record = acceptedPlan();
  const fixture = loadedPlanStore(record);
  await settlePlans();
  expect(fixture.plans.displayedPlans()[0]?.imageUrl).toBe(
    fixture.plans.plans()[0]?.imageUrl ?? null,
  );
  vi.spyOn(TestBed.inject(VintedListingImageService), 'coverPreviews').mockReturnValue(
    new Map([[record.draft.id, 'blob:titelbild']]),
  );
  await fixture.plans.refresh();
  await settlePlans();
  fixture.plans.plans.update((plans) => [...plans]);
  expect(fixture.plans.displayedPlans()[0]?.imageUrl).toBe('blob:titelbild');
});

it('entfernt die Plansperre nach Verwerfen über die Auftragsübersicht auch bei fehlgeschlagenem Snapshot-Abruf', async () => {
  const initial = acceptedPlan();
  const record = {
    ...initial,
    job: { ...initial.job, state: 'failed' as const, relistDeletedAt: null },
  };
  TestBed.configureTestingModule({
    providers: [
      {
        provide: VintedActionOverviewHeaderStore,
        useValue: { context: signal('scope'), refresh: vi.fn().mockResolvedValue(undefined) },
      },
    ],
  });
  const fixture = loadedPlanStore(record);
  await settlePlans();
  fixture.listPlans.mockResolvedValue([]);
  fixture.reloadImportedSnapshot.mockResolvedValue(false);
  const overview = TestBed.runInInjectionContext(() => new VintedListingActionOverviewComponent());
  vi.spyOn(overview, 'entry').mockReturnValue({ job: record.job, accountName: 'Account' });
  vi.spyOn(TestBed.inject(ConfirmDialogService), 'frage').mockResolvedValue(true);

  await overview.dismiss(record.job);
  expect(overview.error()).toBeNull();
  await fixture.plans.refresh();
  expect(fixture.plans.plans()).toHaveLength(0);
});

it.each([
  { name: 'bestätigte Quellenlöschung', change: { relistDeletedAt: '2026-11-12T12:00:00Z' } },
  { name: 'bekannte neue Anzeigenkennung', change: { externalId: '456' } },
  { name: 'unbekanntes Ergebnis', change: { state: 'outcome_unknown' as const } },
  { name: 'noch fehlgeschlagener Auftrag', change: { state: 'failed' as const } },
  { name: 'lokale Ausführung', change: { executionMode: 'local' as const } },
  { name: 'Vinted-Entwurf statt Veröffentlichung', change: { action: 'vinted_draft' as const } },
  { name: 'anderer Workspace', change: { workspaceId: 'another-workspace' } },
  { name: 'andere Verbindung', change: { connectionId: 'another-connection' } },
  { name: 'andere Anbieteridentität', change: { externalAccountId: '456' } },
  { name: 'veraltete Abbruchversion', change: { version: 2 } },
])('erhält die Plansperre bei $name', async ({ change }) => {
  const initial = acceptedPlan();
  const record = {
    ...initial,
    job: { ...initial.job, state: 'failed' as const, relistDeletedAt: null, version: 3 },
  };
  const fixture = loadedPlanStore(record);
  await settlePlans();
  TestBed.inject(VintedListingOperationStore).releaseRelisting({
    ...record.job,
    state: 'cancelled',
    version: 4,
    ...change,
  });
  expect(fixture.plans.plans().map(({ job }) => job.id)).toEqual([record.job.id]);
});

it('gibt die Plansperre nicht durch den Abbruch eines anderen Nutzers frei', async () => {
  const initial = acceptedPlan();
  const record = {
    ...initial,
    job: { ...initial.job, state: 'failed' as const, relistDeletedAt: null },
  };
  const fixture = loadedPlanStore(record);
  await settlePlans();
  TestBed.inject(VintedListingOperationStore).releaseRelisting(
    { ...record.job, state: 'cancelled', version: record.job.version + 1 },
    'another-user',
  );
  expect(fixture.plans.plans().map(({ job }) => job.id)).toEqual([record.job.id]);
});

it('hält die bestätigte Jobannahme über verspätete und fehlgeschlagene erste Planabrufe bis zum Serverplan gesperrt', async () => {
  const record = acceptedPlan();
  const f = loadedPlanStore(record);
  f.listPlans.mockResolvedValue([]);
  await settlePlans();
  const source = parseMarketplacePage(
    {
      items: [
        {
          ...accountA,
          connectionId: record.job.connectionId!,
          id: '46300000-0000-4000-8000-000000000099',
          externalId: '123',
          title: 'Quelle',
        },
      ],
      total: 1,
      nextCursor: null,
    },
    { ...accountA, connectionId: record.job.connectionId! },
  ).items[0]!;
  const operations = TestBed.inject(VintedListingOperationStore);
  operations.acceptRelisting(source, record.job, record.draft, 'plan-user');
  await settlePlans();
  expect(f.plans.plans()[0]?.job.id).toBe(record.job.id);
  expect(f.listPlans).toHaveBeenCalledTimes(2);
  f.listPlans.mockRejectedValue(new Error('offline'));
  await f.plans.refresh();
  expect(f.plans.plans()).toHaveLength(1);
  expect(operations.acceptedRelistings()).toHaveLength(1);
  f.selectedConnection.set(accountB);
  await settlePlans();
  expect(f.plans.plans()).toEqual([]);
  f.listPlans.mockResolvedValue([{ ...record, job: { ...record.job, state: 'failed' } }]);
  f.selectedConnection.set({ ...accountA, connectionId: record.job.connectionId! });
  await settlePlans();
  expect(f.plans.plans()[0]?.job.state).toBe('failed');
  expect(operations.acceptedRelistings()).toEqual([]);
});
it('stellt die angenommene Aufnahme dar, auch wenn ein neuerer Entwurf nicht beauftragt wurde', async () => {
  const f = loadedPlanStore();
  await settlePlans();
  expect(f.plans.plans()[0]?.draft.content.title).toBe('Beauftragte Jacke');
  expect(f.plans.plans()[0]?.draft.content.priceCents).toBe(2000);
  expect(f.load).not.toHaveBeenCalled();
});
it('zeigt vor dem Löschbeleg nur Vorbereitung und erfindet keine relative Restzeit', async () => {
  const record = acceptedPlan();
  const f = loadedPlanStore({
    ...record,
    job: {
      ...record.job,
      scheduledAt: null,
      timeZone: null,
      relistDelaySeconds: 300,
      relistDeletedAt: null,
    },
  });
  await settlePlans();
  expect(f.plans.plans()[0]?.label).toBe('Wird vorbereitet');
  expect(f.plans.canEdit(f.plans.plans()[0]!.job)).toBe(false);
  expect(f.plans.canEdit({ ...f.plans.plans()[0]!.job, state: 'failed' })).toBe(true);
  expect(f.plans.canEdit({ ...f.plans.plans()[0]!.job, state: 'cancelled' })).toBe(false);
  expect(
    f.plans.canEdit({
      ...f.plans.plans()[0]!.job,
      state: 'cancelled',
      relistDeletedAt: '2026-11-03T12:00:00Z',
    }),
  ).toBe(true);
});
it('zählt auf dem vorhandenen Takt weiter und behauptet beim Termin noch keine Ausführung', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-03T12:00:00Z'));
  const record = acceptedPlan();
  const f = loadedPlanStore({
    ...record,
    job: { ...record.job, scheduledAt: '2026-11-03T12:05:00Z' },
  });
  await settlePlans();
  expect(f.plans.plans()[0]?.label).toBe('Wird in 5 Minuten relistet');
  // Eine verzögerte Backendantwort darf die bereits sichtbare Restzeit nicht einfrieren.
  f.listPlans.mockImplementation(() => new Promise(() => undefined));
  vi.advanceTimersByTime(180_000);
  await settlePlans();
  expect(f.plans.plans()[0]?.label).toBe('Wird in 2 Minuten relistet');
  vi.advanceTimersByTime(120_000);
  await settlePlans();
  expect(f.plans.plans()[0]?.label).toBe('Wartet auf den Start');
  expect(f.listPlans).toHaveBeenCalledTimes(2);
});
it.each([
  ['claimed', null, 'Wird vorbereitet'],
  ['writing', null, 'Wird vorbereitet'],
  ['claimed', '2026-11-03T12:00:00Z', 'Wird vorbereitet'],
  ['writing', '2026-11-03T12:00:00Z', 'Wird inseriert'],
] as const)(
  'zeigt tatsächliche Ausführung %s nach Löschung %s und sperrt die Planbearbeitung',
  async (state, relistDeletedAt, label) => {
    const record = acceptedPlan();
    const f = loadedPlanStore({ ...record, job: { ...record.job, state, relistDeletedAt } });
    await settlePlans();
    expect(f.plans.plans()[0]?.label).toBe(label);
    expect(f.plans.canEdit(f.plans.plans()[0]!.job)).toBe(false);
  },
);
it('nennt im Kleiderschrank die belegte Abweichung statt eines allgemeinen Speicherfehlers', async () => {
  const record = acceptedPlan();
  const f = loadedPlanStore({
    ...record,
    job: {
      ...record.job,
      state: 'outcome_unknown',
      confirmationPending: false,
      errorCode: 'provider_unconfirmed_saved_item_mismatch',
      stage: 'save_mismatch_photo_count',
    },
  });
  await settlePlans();
  expect(f.plans.plans()[0]?.label).toBe('Die Anzahl der Fotos weicht bei Vinted ab');
  expect(f.plans.canEdit(f.plans.plans()[0]!.job)).toBe(false);
});
it('zeigt eine Sofortveröffentlichung vor vorhandenen Inseraten und entfernt die vorläufige Karte wieder', () => {
  const { component } = setup('');
  const page = parseMarketplacePage(
    {
      items: [{ ...accountA, id: 'existing', externalId: '122', title: 'Vorhanden' }],
      total: 1,
      nextCursor: null,
    },
    accountA,
  );
  vi.spyOn(component, 'page').mockReturnValue(page);
  const { job, draft } = acceptedPlan();
  component.plans.plans.set([
    {
      job: {
        ...job,
        connectionId: accountA.connectionId,
        relistExternalId: null,
        relistEntryId: null,
        scheduledAt: null,
        timeZone: null,
        relistDeletedAt: null,
        state: 'queued',
      },
      draft: {
        ...draft,
        relistExternalId: null,
        content: { ...draft.content, conditionLabel: 'Gut' },
      },
      imageUrl: null,
      label: 'Veröffentlichung beauftragt',
    },
  ]);
  TestBed.tick();
  const [first, second] = component.tableRows();
  expect(first).toMatchObject({
    running: true,
    entry: { title: draft.content.title, status: 'Gut', metrics: { views: 0, favorites: 0 } },
  });
  expect(component.hasListingActions(first!.entry, first!.plan)).toBe(false);
  expect(second?.entry.id).toBe('existing');
  component.plans.plans.set([]);
  TestBed.tick();
  expect(component.tableRows().map((row) => row.entry.id)).toEqual(['existing']);
});
it('bindet dieselbe Karte vor Löschung, bei Fehlern und bis zum neuen importierten Inserat dauerhaft an die Entry-ID', () => {
  const { component } = setup('');
  const stableId = '46300000-0000-4000-8000-000000000099';
  const page = parseMarketplacePage(
    {
      items: [
        { ...accountA, id: 'before', externalId: '122', title: 'Vorher' },
        {
          ...accountA,
          id: stableId,
          externalId: '123',
          title: 'Quelle',
          metrics: { views: 80, favorites: 9, observedAt: '2026-11-03T12:00:00Z' },
          publishedAt: '2026-10-01T12:00:00Z',
        },
        { ...accountA, id: 'after', externalId: '124', title: 'Nachher' },
      ],
      total: 3,
      nextCursor: null,
    },
    accountA,
  );
  const currentPage = signal(page);
  vi.spyOn(component, 'page').mockImplementation(() => currentPage());
  const record = acceptedPlan();
  const plan = {
    ...record,
    job: {
      ...record.job,
      connectionId: accountA.connectionId,
      relistEntryId: stableId,
      state: 'claimed' as const,
      scheduledAt: null,
      timeZone: null,
      relistDeletedAt: null,
    },
    imageUrl: null,
    label: 'Wird vorbereitet',
  };
  component.plans.plans.set([plan]);
  TestBed.tick();
  expect(component.tableRows().map((row) => row.entry.id)).toEqual(['before', stableId, 'after']);
  expect(component.actionsBlocked(component.tableRows()[1]!.entry)).toBe(true);
  component.plans.plans.set([
    { ...plan, job: { ...plan.job, state: 'failed' }, label: 'Fehlgeschlagen' },
  ]);
  currentPage.set({ ...page, items: [page.items[0]!, page.items[2]!] });
  TestBed.tick();
  expect(component.tableRows().map((row) => row.entry.id)).toEqual(['before', stableId, 'after']);
  expect(component.actionsBlocked(component.tableRows()[1]!.entry)).toBe(true);
  const imported = {
    ...page.items[1]!,
    id: 'temporary-new-cache-entry',
    externalId: '456',
    metrics: { views: 2, favorites: 1, observedAt: '2026-11-03T13:00:00Z' },
    publishedAt: '2026-11-03T13:00:00Z',
    createdAt: '2026-11-03T13:00:00Z',
  };
  component.plans.plans.set([
    {
      ...plan,
      job: {
        ...plan.job,
        state: 'confirmed',
        externalId: '456',
        relistDeletedAt: '2026-11-03T12:55:00Z',
      },
      label: 'Veröffentlicht',
    },
  ]);
  currentPage.set({ ...page, items: [...page.items, imported] });
  TestBed.tick();
  expect(component.tableRows().map((row) => row.entry.id)).toEqual(['before', stableId, 'after']);
  expect(component.tableRows()[1]?.entry).toMatchObject({
    externalId: '456',
    metrics: imported.metrics,
    publishedAt: imported.publishedAt,
  });
  expect(component.actionsBlocked(component.tableRows()[1]!.entry)).toBe(true);
  currentPage.set({
    ...page,
    items: [page.items[0]!, { ...imported, id: stableId }, page.items[2]!],
  });
  component.plans.plans.set([]);
  TestBed.tick();
  expect(component.tableRows().map((row) => row.entry.id)).toEqual(['before', stableId, 'after']);
  expect(component.tableRows()[1]?.entry.metrics).toEqual(imported.metrics);
});

it('gibt einen vor der Löschung gescheiterten Relist nach Bestätigung wieder zur Bearbeitung frei', async () => {
  const { component } = setup('');
  const entry = parseMarketplacePage(
    {
      items: [
        {
          ...accountA,
          id: '46300000-0000-4000-8000-000000000099',
          externalId: '123',
          title: 'Zu bearbeitende Jacke',
          publicationState: 'active',
        },
      ],
      total: 1,
      nextCursor: null,
    },
    accountA,
  ).items[0]!;
  const record = acceptedPlan();
  const plan = {
    ...record,
    job: {
      ...record.job,
      state: 'failed' as const,
      connectionId: entry.connectionId,
      executionMode: 'cloud' as const,
      relistEntryId: entry.id,
      relistDeletedAt: null,
      externalId: null,
      errorCode: 'provider_unavailable',
    },
    imageUrl: null,
    label: 'Vorbereitung bei Vinted fehlgeschlagen',
  };
  component.plans.plans.set([plan]);
  vi.spyOn(TestBed.inject(ConfirmDialogService), 'frage').mockResolvedValue(true);
  const discard = vi
    .spyOn(component.plans, 'discardFailed')
    .mockImplementation(async () => component.plans.plans.set([]));
  expect(component.actionsBlocked(entry)).toBe(true);
  await component.discardFailedRelisting(entry, plan);
  expect(discard).toHaveBeenCalledWith(plan.job);
  expect(component.actionsBlocked(entry)).toBe(false);
  expect(component.canRunListingAction(entry)).toBe(true);
});

it('bietet kein Verwerfen an, wenn Vinted die alte Anzeige bereits bestätigt gelöscht hat', async () => {
  const { component } = setup('');
  const entry = parseMarketplacePage(
    {
      items: [
        {
          ...accountA,
          id: '46300000-0000-4000-8000-000000000099',
          externalId: '123',
          title: 'Bereits entfernte Quelle',
        },
      ],
      total: 1,
      nextCursor: null,
    },
    accountA,
  ).items[0]!;
  const record = acceptedPlan();
  const plan = {
    ...record,
    job: {
      ...record.job,
      state: 'failed' as const,
      connectionId: entry.connectionId,
      relistEntryId: entry.id,
    },
    imageUrl: null,
    label: 'Fehlgeschlagen',
  };
  component.plans.plans.set([plan]);
  const dialog = vi.spyOn(TestBed.inject(ConfirmDialogService), 'frage');
  const discard = vi.spyOn(component.plans, 'discardFailed');
  await component.discardFailedRelisting(entry, plan);
  expect(dialog).not.toHaveBeenCalled();
  expect(discard).not.toHaveBeenCalled();
  expect(component.actionsBlocked(entry)).toBe(true);
});

it('verwendet die servergebundene Entry-ID auch ohne flüchtige Quellkarte', () => {
  const { component } = setup('');
  const record = acceptedPlan();
  const stableId = '46300000-0000-4000-8000-000000000099';
  component.plans.plans.set([
    {
      ...record,
      job: {
        ...record.job,
        connectionId: accountA.connectionId,
        relistEntryId: stableId,
        state: 'failed',
      },
      imageUrl: null,
      label: 'Fehlgeschlagen',
    },
  ]);
  TestBed.tick();
  expect(component.tableRows()[0]?.entry.id).toBe(stableId);
  expect(component.actionsBlocked(component.tableRows()[0]!.entry)).toBe(true);
});
it('sperrt die angenommene Übergabe schon vor dem nächsten Component-Takt gegen normale Aktionen', () => {
  const { component, navigate } = setup('');
  const record = acceptedPlan();
  const entry = parseMarketplacePage(
    {
      items: [
        {
          ...accountA,
          id: '46300000-0000-4000-8000-000000000099',
          externalId: '123',
          title: 'Quelle',
        },
      ],
      total: 1,
      nextCursor: null,
    },
    accountA,
  ).items[0]!;
  const job = { ...record.job, connectionId: entry.connectionId, relistEntryId: entry.id };
  component.operations.acceptRelisting(
    entry,
    job,
    { ...record.draft, connectionId: entry.connectionId },
    'price-user',
  );
  expect(component.plans.plans()).toEqual([]);
  expect(component.actionsBlocked(entry)).toBe(true);
  component.openRelisting(entry);
  component.createDraftFromListing(entry);
  component.changePrice(entry, new MouseEvent('click'));
  expect(navigate).not.toHaveBeenCalled();
  expect(component.priceEditor.open()).toBe(false);
});
it('erhält Artikelstand und Position von Vorbereitung über Planung bis zur Ausführung kontogebunden', async () => {
  const { component, navigate, store } = setup('');
  const page = parseMarketplacePage(
    {
      items: ['vorher', 'quelle', 'nachher'].map((id, index) => ({
        ...accountA,
        id,
        externalId: String(123 + index),
        title: id,
        price: 20,
        currency: 'EUR',
        publicationState: 'active',
        brand: 'Marke',
        size: 'M',
      })),
      total: 3,
      nextCursor: null,
    },
    accountA,
  );
  const currentPage = signal(page);
  vi.spyOn(component, 'page').mockImplementation(() => currentPage());
  TestBed.tick();
  const source = page.items[1]!;
  expect(component.tableRows().map((row) => row.entry.id)).toEqual(['vorher', 'quelle', 'nachher']);
  let finish!: () => void;
  const preparing = component.operations.updateListing(
    source,
    () => new Promise<void>((resolve) => (finish = resolve)),
  );
  expect(component.actionsVisible(source)).toBe(true);
  expect(component.priceActionVisible(source)).toBe(true);
  expect(component.canRunListingAction(source)).toBe(false);
  expect(component.tableRows()[1]?.running).toBe(true);
  component.createDraftFromListing(source);
  component.changePrice(source, new MouseEvent('click'));
  expect(navigate).not.toHaveBeenCalled();
  expect(component.priceEditor.open()).toBe(false);
  finish();
  await preparing;
  component.changePrice(source, new MouseEvent('click'));
  component.priceEditor.control.setValue(25);
  expect(component.priceEditor.open()).toBe(true);
  const record = acceptedPlan();
  const plan = {
    ...record,
    job: {
      ...record.job,
      workspaceId: source.workspaceId,
      connectionId: source.connectionId,
      relistExternalId: source.externalId!,
    },
    draft: { ...record.draft, connectionId: source.connectionId },
    imageUrl: null,
    label: 'Wird in 5 Minuten relistet',
  };
  component.plans.plans.set([plan]);
  await component.savePrice();
  expect(store.saveListingPrice).not.toHaveBeenCalled();
  TestBed.tick();
  expect(component.priceEditor.open()).toBe(false);
  currentPage.set({ ...page, items: [page.items[0]!, page.items[2]!] });
  TestBed.tick();
  const rows = component.tableRows();
  expect(rows.map((row) => row.entry.id)).toEqual(['vorher', 'quelle', 'nachher']);
  expect(rows[1]?.entry).toMatchObject({
    brand: 'Marke',
    size: 'M',
    title: plan.draft.content.title,
  });
  expect(rows[1]?.running).toBe(false);
  expect(component.actionsBlocked(rows[1]!.entry)).toBe(true);
  currentPage.set({
    ...page,
    items: [page.items[0]!, { ...source, id: 'reimported-source' }, page.items[2]!],
  });
  TestBed.tick();
  expect(component.tableRows().map((row) => row.entry.id)).toEqual([
    'vorher',
    'reimported-source',
    'nachher',
  ]);
  component.plans.plans.set([
    { ...plan, job: { ...plan.job, state: 'writing' }, label: 'Wird inseriert' },
  ]);
  TestBed.tick();
  expect(component.tableRows()[1]?.running).toBe(true);
  expect(component.tableRows()[1]?.runningLabel).toBe('Wird inseriert');
  store.selectedConnection.set(accountB);
  expect(component.tableRows()).toEqual([]);
  TestBed.tick();
  expect(component.tableRows()).toEqual([]);
});
it('öffnet einen inzwischen gestarteten Plan auch bei einem verspäteten Bearbeitungsklick nicht', () => {
  const { component, navigate } = setup('');
  const record = acceptedPlan();
  const entry = parseMarketplacePage(
    {
      items: [{ ...accountA, id: 'source', externalId: '123', title: 'Quelle' }],
      total: 1,
      nextCursor: null,
    },
    accountA,
  ).items[0]!;
  const plan = {
    ...record,
    job: { ...record.job, workspaceId: entry.workspaceId, connectionId: entry.connectionId },
    imageUrl: null,
    label: 'Geplant',
  };
  component.plans.plans.set([plan]);
  component.editPlan(entry, plan);
  expect(navigate).toHaveBeenCalledExactlyOnceWith(
    ['/marketplaces/vinted/listings/relist-plan', plan.job.id],
    {
      info: expect.objectContaining({ job: plan.job, userId: 'price-user' }),
    },
  );
  navigate.mockClear();
  component.plans.plans.set([{ ...plan, job: { ...plan.job, state: 'writing' } }]);
  component.editPlan(entry, plan);
  expect(navigate).not.toHaveBeenCalled();
});
it('hält den Preis-Aktionsplatz bei fehlendem Listenpreis sichtbar und verwendet vorhandene Details zum Relisten', () => {
  const { component } = setup('');
  const page = parseMarketplacePage(
    {
      items: [
        {
          ...accountA,
          id: 'source',
          externalId: '123',
          title: 'Quelle',
          price: null,
          currency: 'EUR',
          publicationState: 'active',
        },
      ],
      total: 1,
      nextCursor: null,
    },
    accountA,
  );
  const entry = {
    ...page.items[0]!,
    listingContent: {
      ...emptyVintedListingContent(),
      title: 'Quelle',
      categoryId: 2738,
      categoryLabel: 'Fußballschuhe',
      priceCents: 2000,
    },
  };
  vi.spyOn(component, 'page').mockReturnValue({ ...page, items: [entry] });
  TestBed.tick();
  expect(vintedListingSourceContent(entry).priceCents).toBe(2000);
  expect(component.canRunListingAction(entry)).toBe(true);
  expect(component.priceActionVisible(entry)).toBe(true);
  expect(component.priceEditor.available(entry)).toBe(false);
  component.changePrice(entry, new MouseEvent('click'));
  expect(component.priceEditor.open()).toBe(false);
});
it('entfernt die bestätigte Karte erst nach erfolgreichem Laden der neuen Lesekopie', async () => {
  const record = acceptedPlan();
  const confirmed = {
    ...record,
    job: { ...record.job, state: 'confirmed' as const, externalId: '456' },
  };
  const f = loadedPlanStore(confirmed);
  await settlePlans();
  expect(f.plans.plans()).toHaveLength(1);
  f.listPlans.mockResolvedValue([]);
  f.reloadImportedSnapshot.mockResolvedValue(false);
  await f.plans.refresh();
  expect(f.plans.plans()).toHaveLength(1);
  f.reloadImportedSnapshot.mockResolvedValue(true);
  await f.plans.refresh();
  expect(f.plans.plans()).toHaveLength(0);
});
it('blendet beim bestätigten Übergang alte und neue Cachekarte aus, bis die neue Lesekopie übernommen ist', () => {
  const { component, store } = setup('');
  const record = acceptedPlan();
  const old = parseMarketplacePage(
    {
      items: [
        { ...accountA, id: 'old', externalId: '123', title: 'Alt' },
        { ...accountA, id: 'new', externalId: '456', title: 'Neu' },
      ],
      total: 2,
      nextCursor: null,
    },
    accountA,
  );
  const currentPage = signal(old);
  vi.spyOn(component, 'page').mockImplementation(() => currentPage());
  component.plans.plans.set([
    {
      ...record,
      job: {
        ...record.job,
        connectionId: accountA.connectionId,
        state: 'confirmed',
        externalId: '456',
      },
      imageUrl: null,
      label: 'Veröffentlicht',
    },
  ]);
  TestBed.tick();
  expect(component.entries()).toEqual([]);
  expect(component.tableRows().map((row) => row.entry.externalId)).toEqual(['456']);
  expect(component.tableRows()[0]?.plan?.job.state).toBe('confirmed');
  component.plans.plans.set([]);
  currentPage.set({ ...old, items: [old.items[1]!] });
  TestBed.tick();
  expect(component.entries().map((entry) => entry.externalId)).toEqual(['456']);
  expect(component.tableRows().map((row) => row.entry.externalId)).toEqual(['456']);
  expect(store.selectedConnection().connectionId).toBe(accountA.connectionId);
});

it('führt eine Löschung nur nach Bestätigung aus und behält ihren Fehler in den laufenden Aktionen', async () => {
  const { component, store } = setup('');
  TestBed.tick();
  const entry = parseMarketplacePage(
    {
      items: [
        {
          ...accountA,
          id: 'delete-1',
          externalId: '98765',
          title: 'Schal',
          publicationState: 'active',
        },
      ],
      total: 1,
      nextCursor: null,
    },
    accountA,
  ).items[0];
  const confirm = TestBed.inject(ConfirmDialogService);
  const rejected = component.deleteListing(entry);
  confirm.antworte(false);
  await rejected;
  expect(store.deleteListing).not.toHaveBeenCalled();
  store.deleteListing.mockRejectedValueOnce(new Error('Nicht bestätigt'));
  const deleting = component.deleteListing(entry);
  confirm.antworte(true);
  await deleting;
  expect(store.deleteListing).toHaveBeenCalledWith(accountA.connectionId, entry.id);
  expect(component.operations.entries()[0]).toMatchObject({
    kind: 'delete',
    state: 'error',
    message: 'Nicht bestätigt',
  });
  const retry = component.deleteListing(entry);
  confirm.antworte(true);
  await retry;
  expect(TestBed.inject(ToastService).toasts()).toMatchObject([
    { type: 'success', title: 'Inserat erfolgreich gelöscht', description: 'Schal' },
  ]);
  expect(component.operations.entries().some((action) => action.state === 'success')).toBe(false);
});

it('übernimmt die neue gebundene Karte vor dem Abschluss und verwirft ältere Planantworten', async () => {
  const initial = acceptedPlan();
  const originalId = '46900000-0000-4000-8000-000000000041';
  const record = {
    ...initial,
    job: { ...initial.job, relistEntryId: originalId, state: 'writing' as const, version: 2 },
  };
  const f = loadedPlanStore(record);
  await settlePlans();
  const operations = TestBed.inject(VintedListingOperationStore);
  const publishedAt = new Date().toISOString();
  const confirmed = {
    ...record.job,
    state: 'confirmed' as const,
    version: 3,
    externalId: '10672542627',
    providerState: 'active' as const,
    verifiedAt: publishedAt,
    updatedAt: publishedAt,
  };
  const imported = parseMarketplacePage(
    {
      items: [
        {
          ...accountA,
          connectionId: record.job.connectionId,
          id: originalId,
          externalId: confirmed.externalId,
          title: 'EA7',
          publicationState: 'active',
          occurredAt: publishedAt,
        },
      ],
      total: 1,
      nextCursor: null,
    },
    { ...accountA, connectionId: record.job.connectionId ?? '' },
  ).items;
  let finishSnapshot: (() => void) | undefined;
  f.reloadImportedSnapshot.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      finishSnapshot = resolve;
    });
    f.storedEntries.set(imported);
    return true;
  });
  const completion = operations.synchronizeRelisting(confirmed);
  await settlePlans();
  expect(f.plans.plans()[0]?.job.state).toBe('writing');
  finishSnapshot?.();
  expect(await completion).toBe(true);
  expect(f.storedEntries()).toHaveLength(1);
  expect(f.storedEntries()[0]?.id).toBe(originalId);
  expect(f.storedEntries()[0]?.publishedAt).toBe(publishedAt);
  expect(f.plans.plans()[0]?.job.state).toBe('confirmed');
  await f.plans.refresh();
  expect(f.plans.plans()[0]?.job.state).toBe('confirmed');
});

it('hält den Abschluss bei fehlender neuer Karte zurück und verwendet nach Kontowechsel keine späte Antwort', async () => {
  const record = acceptedPlan();
  const f = loadedPlanStore(record);
  await settlePlans();
  const operations = TestBed.inject(VintedListingOperationStore);
  const confirmed = {
    ...record.job,
    state: 'confirmed' as const,
    version: 2,
    externalId: '10672542627',
    providerState: 'active' as const,
    verifiedAt: new Date().toISOString(),
  };
  expect(await operations.synchronizeRelisting(confirmed)).toBe(false);
  expect(f.plans.plans()[0]?.job.state).toBe('queued');
  const reads = f.reloadImportedSnapshot.mock.calls.length;
  expect(await operations.synchronizeRelisting({ ...confirmed, externalAccountId: '999' })).toBe(
    false,
  );
  expect(f.reloadImportedSnapshot).toHaveBeenCalledTimes(reads);
  let finish: ((ready: boolean) => void) | undefined;
  f.reloadImportedSnapshot.mockImplementationOnce(
    () =>
      new Promise<boolean>((resolve) => {
        finish = resolve;
      }),
  );
  const completion = operations.synchronizeRelisting(confirmed);
  await settlePlans();
  f.listPlans.mockResolvedValue([]);
  f.selectedConnection.set({ ...accountB, externalAccountId: '456' });
  await settlePlans();
  finish?.(true);
  expect(await completion).toBe(true);
  expect(f.plans.plans()).toEqual([]);
});

it('sammelt die Kachelaktionen auf dem Handy in einem Auswahlfenster', () => {
  const { component, store } = setup('');
  store.selectedConnection.set({ ...accountA, status: 'connected', executionMode: 'cloud' });
  TestBed.tick();
  const entry = parseMarketplacePage(
    {
      items: [
        {
          ...accountA,
          id: 'sheet-1',
          externalId: '9002',
          title: 'Mütze',
          publicationState: 'active',
          price: 12,
          currency: 'EUR',
        },
      ],
      total: 1,
      nextCursor: null,
    },
    accountA,
  ).items[0];
  expect(component.hasListingActions(entry)).toBe(true);
  const trigger = document.createElement('button');
  component.openMobileActions(entry, undefined, { target: trigger } as unknown as MouseEvent);
  expect(component.mobileActions()).toEqual({ entry, plan: undefined });
  component.changePriceFromSheet(entry);
  expect(component.mobileActions()).toBeNull();
  expect(component.priceEntry()).toBe(entry);
  const menu = document.createElement('app-table-action-menu');
  menu.appendChild(document.createElement('button'));
  const menuItem = menu.appendChild(document.createElement('div'));
  component.changePriceFromMenu(entry, { target: menuItem } as unknown as MouseEvent);
  expect(component.priceEntry()).toBe(entry);
  // Ansehen bei Vinted bleibt auch ohne Verwaltungsrecht; Entwürfe und Planungen haben keine Seite.
  store.canManage.set(false);
  expect(component.vintedItemUrl(entry)).toBe('https://www.vinted.de/items/9002');
  expect(component.hasListingActions(entry)).toBe(true);
  expect(component.hasListingActions({ ...entry, publicationState: 'draft' })).toBe(false);
  expect(component.vintedItemUrl(entry, {} as VintedRelistingPlan)).toBeNull();
});

it('lässt den Kleiderschrank ohne aktive Relisting-Pläne im 5-Sekunden-Takt unverändert', async () => {
  vi.useFakeTimers();
  try {
    const f = loadedPlanStore();
    f.listPlans.mockResolvedValue([]);
    await settlePlans();
    const initialPlans = f.plans.plans();
    expect(initialPlans).toEqual([]);
    vi.advanceTimersByTime(10_000);
    await settlePlans();
    expect(f.plans.plans()).toBe(initialPlans);
  } finally {
    vi.useRealTimers();
  }
});

it('zeigt in Alle Konten den gemerkten Kleiderschrank auch nach neuem Sync sofort und gleicht im Hintergrund ab', async () => {
  const { component, store, readVintedList } = setup('');
  const view = TestBed.inject(VintedAccountViewService);
  const firstAccount = { ...accountA, lastSyncedAt: '2026-12-01T10:00:00Z' };
  const secondAccount = { ...accountB, lastSyncedAt: '2026-12-01T10:00:00Z' };
  store.connections.set([firstAccount, secondAccount]);
  const initialItem = parseMarketplacePage(
    {
      items: [{ ...firstAccount, id: 'cached-1', title: 'Alter Stand' }],
      total: 1,
      nextCursor: null,
    },
    firstAccount,
  ).items[0]!;
  const updatedItem = { ...initialItem, title: 'Aktueller Stand' };
  const initialPage = { items: [initialItem], total: 1, nextCursor: null, filterCounts: {} };
  const updatedPage = { items: [updatedItem], total: 1, nextCursor: null, filterCounts: {} };
  let finishRefresh!: (page: typeof updatedPage) => void;
  readVintedList
    .mockResolvedValueOnce(initialPage)
    .mockReturnValueOnce(new Promise<typeof updatedPage>((resolve) => (finishRefresh = resolve)));
  try {
    view.selectAccountView(true);
    await settlePlans();
    expect(component.page()?.items[0]?.title).toBe('Alter Stand');

    // Ein späterer Hintergrund-Sync ändert lastSyncedAt; der bekannte Stand bleibt sofort sichtbar.
    store.connections.set([
      { ...firstAccount, lastSyncedAt: '2026-12-01T10:05:00Z' },
      secondAccount,
    ]);
    await settlePlans();
    expect(component.page()?.items[0]?.title).toBe('Alter Stand');
    expect(component.accountList.loading()).toBe(true);

    finishRefresh(updatedPage);
    await settlePlans();
    expect(component.page()?.items[0]?.title).toBe('Aktueller Stand');
    expect(component.accountList.loading()).toBe(false);
  } finally {
    view.selectAccountView(false);
  }
});

it('filtert in Alle Konten nur dann nach gesperrten Konten, wenn eines gesperrt ist', async () => {
  const { component, store, readVintedList } = setup('');
  const view = TestBed.inject(VintedAccountViewService);
  readVintedList.mockResolvedValue({ items: [], total: 0, nextCursor: null, filterCounts: {} });
  store.connections.set([accountA, accountB]);
  try {
    view.selectAccountView(true);
    await settlePlans();
    expect(component.hasBannedAccount()).toBe(false);
    expect(readVintedList.mock.lastCall?.[0]).not.toHaveProperty('includeBanned');

    store.connections.set([accountA, { ...accountB, accountBanned: true }]);
    await settlePlans();
    expect(component.hasBannedAccount()).toBe(true);
    expect(readVintedList.mock.lastCall?.[0]).toMatchObject({ includeBanned: false });

    // Eingeblendet lädt die Gesamtansicht wieder alle Konten.
    component.showBannedAccounts.set(true);
    await settlePlans();
    expect(readVintedList.mock.lastCall?.[0]).not.toHaveProperty('includeBanned');

    // Ein getrenntes Konto gilt nicht mehr als gesperrt.
    store.connections.set([accountA, { ...accountB, accountBanned: true, status: 'disconnected' }]);
    expect(component.hasBannedAccount()).toBe(false);
  } finally {
    view.selectAccountView(false);
  }
});

it('kennzeichnet Inserate eines gesperrten Kontos, blendet sie ab und erlaubt nur noch die Verwendung als Vorlage', async () => {
  const { component, store } = setup('');
  const banned = { ...accountA, accountBanned: true };
  store.connections.set([banned]);
  store.selectedConnection.set(banned);
  const entry = parseMarketplacePage(
    {
      items: [
        {
          ...banned,
          id: 'banned-item-1',
          externalId: '998877',
          title: 'Gesperrtes Inserat',
          publicationState: 'active',
        },
      ],
      total: 1,
      nextCursor: null,
    },
    banned,
  ).items[0]!;
  store.snapshot.set({
    workspaceId: banned.workspaceId,
    connectionId: banned.connectionId,
    publications: { items: [entry], total: 1, nextCursor: null },
  } as never);
  await settlePlans();
  const row = component.tableRows()[0]!;
  expect(row.accountBanned).toBe(true);
  expect(component.priceActionVisible(row.entry)).toBe(false);
  expect(component.favoriteDiscountActionVisible(row.entry)).toBe(false);
  expect(component.actionsVisible(row.entry)).toBe(false);
  expect(component.relistActionVisible(row.entry)).toBe(false);
  expect(component.vintedItemUrl(row.entry)).toBeNull();
  expect(component.draftCopyActionVisible(row.entry)).toBe(true);
  expect(component.hasListingActions(row.entry)).toBe(true);
});

it('rendert gesperrte Inserate in Kachel- und Listenansicht abgeblendet, nicht anklickbar, mit ausgerichteten Badges und nur der Vorlage-Aktion', async () => {
  class EditorStub {}
  Component({ selector: 'app-vinted-listing-editor', template: '' })(EditorStub);
  class PriceDialogStub {}
  Component({ selector: 'app-vinted-listing-price-dialog', template: '' })(PriceDialogStub);
  class DiscountDialogStub {}
  Component({ selector: 'app-vinted-listing-favorite-discount-dialog', template: '' })(
    DiscountDialogStub,
  );
  class ModalStub {}
  Component({ selector: 'app-modal-shell', template: '' })(ModalStub);

  const resourceFiles = new Map(
    [...globSync('src/app/**/*.{html,scss}')].map((path) => [basename(path), resolve(path)]),
  );
  await ɵresolveComponentResources((url) => {
    const path = resourceFiles.get(basename(url));
    if (!path) throw new Error(`Unbekannte Komponentenvorlage: ${url}`);
    return Promise.resolve(readFileSync(path, 'utf8'));
  });
  const restore = await prepareMarketplaceRendering([
    {
      type: VintedListingsComponent,
      path: 'src/app/features/marketplaces/vinted/listings/components/vinted-listings/vinted-listings.component.ts',
    },
    {
      type: VintedListingsTableComponent,
      path: 'src/app/features/marketplaces/vinted/listings/components/vinted-listings/vinted-listings-table.component.ts',
    },
    {
      type: VintedListingMetricsComponent,
      path: 'src/app/features/marketplaces/vinted/listings/components/vinted-listings/vinted-listing-metrics.component.ts',
    },
    {
      type: VintedListingAgeComponent,
      path: 'src/app/features/marketplaces/vinted/listings/components/vinted-listing-age/vinted-listing-age.component.ts',
    },
    {
      type: VintedPhotoStatusComponent,
      path: 'src/app/features/marketplaces/vinted/photos/components/vinted-photo-status/vinted-photo-status.component.ts',
    },
    {
      type: VintedCardPhotoOverlaysComponent,
      path: 'src/app/features/marketplaces/vinted/photos/components/vinted-card-photo-overlays/vinted-card-photo-overlays.component.ts',
    },
    ...[
      [BadgeComponent, 'badge'],
      [ButtonComponent, 'button'],
      [CardComponent, 'card'],
      [CustomSelectComponent, 'custom-select'],
      [DataTableComponent, 'data-table'],
      [LoadingIndicatorComponent, 'loading-indicator'],
      [NoticeBannerComponent, 'notice-banner'],
      [ProductThumbnailComponent, 'product-thumbnail'],
      [TableActionMenuComponent, 'table-action-menu'],
    ].map(([type, folder]) => ({
      type,
      path: `src/app/shared/components/${folder}/${folder}.component.ts`,
    })),
  ]);
  const banned = { ...accountA, accountBanned: true };
  const active = { ...accountB, accountBanned: false };
  const entry = parseMarketplacePage(
    {
      items: [
        {
          ...banned,
          id: 'banned-card-1',
          externalId: '998877',
          title: 'Gesperrter Pullover',
          publicationState: 'active',
        },
      ],
      total: 1,
      nextCursor: null,
    },
    banned,
  ).items[0]!;
  const query = new BehaviorSubject(convertToParamMap({}));
  const readVintedList = vi.fn<MarketplaceApiService['readVintedList']>().mockResolvedValue({
    items: [entry],
    total: 1,
    nextCursor: null,
    filterCounts: {},
  });
  const planStore = {
    ...planSignals(),
    error: signal(null),
    combinedPublicationRevision: signal(0),
    refresh: vi.fn(),
    discardFailed: vi.fn().mockResolvedValue(undefined),
    canEdit: VintedRelistingPlanStore.prototype.canEdit,
  };
  TestBed.configureTestingModule({
    imports: [VintedListingsComponent],
    providers: [
      provideRouter([]),
      { provide: VintedRelistingPlanStore, useValue: planStore },
      { provide: AuthService, useValue: { currentUser: signal({ id: 'price-user' }) } },
      MarketplaceListingStatisticsStore,
      {
        provide: MarketplaceApiService,
        useValue: {
          readListingStatistics: vi.fn<MarketplaceApiService['readListingStatistics']>(
            async (scope, periodMinutes) => ({ ...scope, periodMinutes, items: [] }),
          ),
          readVintedList,
          readPublication: vi.fn(),
        },
      },
      {
        provide: MarketplaceAccountStore,
        useValue: {
          connections: signal([banned, active]),
          canManage: signal(true),
          selectedConnection: signal(banned),
          loading: signal(false),
          loadingSnapshot: signal(false),
          selectionVersion: signal(1),
          snapshot: signal({
            workspaceId: banned.workspaceId,
            connectionId: banned.connectionId,
            publications: { items: [entry], total: 1, nextCursor: null },
          }),
          listingMetricChanges: signal({}),
          listingConfirmations: signal(0),
          consumeListingMetricChanges: () => ({}),
          vintedListFirstPages: new VintedListFirstPages(),
          observeCombinedImports: () => () => undefined,
          refreshStoredPublication: vi.fn().mockResolvedValue(undefined),
          replaceStoredPublication: vi.fn(),
          saveListingPrice: vi.fn().mockResolvedValue(undefined),
          deleteListing: vi.fn().mockResolvedValue(undefined),
          selectConnection: vi.fn().mockResolvedValue(undefined),
        },
      },
      {
        provide: VintedFavoriteMessageApiService,
        useValue: { read: vi.fn().mockResolvedValue(favoriteSettings(false)) },
      },
      {
        provide: WorkspaceService,
        useValue: { currentWorkspace: signal({ id: banned.workspaceId }) },
      },
      {
        provide: ActivatedRoute,
        useValue: { queryParamMap: query, snapshot: { queryParamMap: query.value } },
      },
    ],
  })
    .overrideComponent(VintedListingsComponent, {
      remove: {
        imports: [
          VintedListingEditorComponent,
          VintedListingPriceDialogComponent,
          VintedListingFavoriteDiscountDialogComponent,
          ModalShellComponent,
        ],
        providers: [VintedRelistingPlanStore],
      },
      add: {
        imports: [EditorStub, PriceDialogStub, DiscountDialogStub, ModalStub],
      },
    })
    .overrideComponent(VintedListingsComponent, {
      set: {
        templateUrl: undefined,
        template: readFileSync(
          resolve(
            'src/app/features/marketplaces/vinted/listings/components/vinted-listings/vinted-listings.component.html',
          ),
          'utf8',
        ),
      },
    });
  const view = TestBed.inject(VintedAccountViewService);
  view.selectAccountView(true);
  try {
    const fixture = TestBed.createComponent(VintedListingsComponent);
    fixture.detectChanges();
    await settlePlans();
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const card = element.querySelector('article[data-listing-row]')!;
    const cardLink = card.querySelector('a')!;
    expect(cardLink.getAttribute('aria-disabled')).toBe('true');
    expect(cardLink.getAttribute('tabindex')).toBe('-1');
    expect(cardLink.getAttribute('href')).toBeNull();
    expect(card.querySelector('app-product-thumbnail')?.classList.contains('opacity-60')).toBe(
      true,
    );
    expect(card.querySelector('div.p-3')?.classList.contains('opacity-60')).toBe(true);
    expect(card.textContent).toContain('Gehört zu einem gesperrten Konto');

    const accountOverlay = card.querySelector('[data-card-account]')!;
    expect(accountOverlay.textContent?.trim()).toBe(banned.displayName);
    expect(accountOverlay.getAttribute('title')).toBe(banned.displayName);
    expect(accountOverlay.querySelector('svg')).not.toBeNull();
    const overlayBadges = [...card.querySelectorAll('app-vinted-card-photo-overlays app-badge')];
    expect(overlayBadges.map((badge) => badge.textContent?.trim())).toEqual(['Konto gesperrt']);
    expect(overlayBadges[0]!.closest('[data-card-primary-overlay]')).not.toBeNull();
    expect(card.querySelector('div.p-3 app-badge')).toBeNull();

    const actionLabels = [...card.querySelectorAll('[data-listing-actions] button')].map((button) =>
      button.getAttribute('aria-label'),
    );
    expect(actionLabels).toEqual([
      'Entwurf aus Gesperrter Pullover erstellen',
      'Aktionen für Gesperrter Pullover',
    ]);

    // Gesperrte Konten sind in „Alle Konten“ zunächst ausgeblendet und lassen sich einblenden.
    expect(readVintedList).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'publication', includeBanned: false }),
    );
    const bannedToggle = element.querySelector<HTMLButtonElement>(
      'button[aria-label="Gesperrte Konten anzeigen"]',
    );
    expect(bannedToggle?.getAttribute('aria-pressed')).toBe('false');
    expect(bannedToggle?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Gesperrte 1');

    // Listenansicht prüft ebenfalls Abblendung, Deaktivierung des Links und Hinweis.
    fixture.componentInstance.setViewMode('list');
    fixture.detectChanges();
    const row = element.querySelector('tr[data-listing-row]')!;
    const rowLink = row.querySelector('a')!;
    expect(row.classList.contains('opacity-60')).toBe(true);
    expect(rowLink.getAttribute('aria-disabled')).toBe('true');
    expect(rowLink.getAttribute('tabindex')).toBe('-1');
    expect(rowLink.getAttribute('href')).toBeNull();
    expect(row.textContent).toContain('Konto gesperrt');
    expect(row.textContent).toContain('Gehört zu einem gesperrten Konto');
  } finally {
    view.selectAccountView(false);
    restore();
  }
});

it('blendet von Vinted geprüfte Artikel im Kleiderschrank mit Spinner aus und zeigt sie nach Freigabe normal', async () => {
  const resourceFiles = new Map(
    [...globSync('src/app/**/*.{html,scss}')].map((path) => [basename(path), resolve(path)]),
  );
  await ɵresolveComponentResources((url) => {
    const path = resourceFiles.get(basename(url));
    if (!path) throw new Error(`Unbekannte Komponentenvorlage: ${url}`);
    return Promise.resolve(readFileSync(path, 'utf8'));
  });
  const restore = await prepareMarketplaceRendering([
    {
      type: VintedListingsComponent,
      path: 'src/app/features/marketplaces/vinted/listings/components/vinted-listings/vinted-listings.component.ts',
    },
    {
      type: VintedListingsTableComponent,
      path: 'src/app/features/marketplaces/vinted/listings/components/vinted-listings/vinted-listings-table.component.ts',
    },
    {
      type: VintedListingMetricsComponent,
      path: 'src/app/features/marketplaces/vinted/listings/components/vinted-listings/vinted-listing-metrics.component.ts',
    },
    {
      type: VintedListingAgeComponent,
      path: 'src/app/features/marketplaces/vinted/listings/components/vinted-listing-age/vinted-listing-age.component.ts',
    },
    {
      type: VintedPhotoStatusComponent,
      path: 'src/app/features/marketplaces/vinted/photos/components/vinted-photo-status/vinted-photo-status.component.ts',
    },
    {
      type: VintedCardPhotoOverlaysComponent,
      path: 'src/app/features/marketplaces/vinted/photos/components/vinted-card-photo-overlays/vinted-card-photo-overlays.component.ts',
    },
    ...[
      [BadgeComponent, 'badge'],
      [ButtonComponent, 'button'],
      [CardComponent, 'card'],
      [CustomSelectComponent, 'custom-select'],
      [DataTableComponent, 'data-table'],
      [LoadingIndicatorComponent, 'loading-indicator'],
      [NoticeBannerComponent, 'notice-banner'],
      [ProductThumbnailComponent, 'product-thumbnail'],
      [TableActionMenuComponent, 'table-action-menu'],
    ].map(([type, folder]) => ({
      type,
      path: `src/app/shared/components/${folder}/${folder}.component.ts`,
    })),
  ]);
  const buildPage = (publicationState: 'processing' | 'active') =>
    parseMarketplacePage(
      {
        items: [
          {
            ...accountA,
            id: 'review-card-1',
            externalId: '11218345806',
            title: 'Kurzarmbluse Damen Creme Blumenmuster',
            publicationState,
          },
        ],
        total: 1,
        nextCursor: null,
      },
      accountA,
    );
  const snapshot = signal({
    publications: buildPage('processing'),
    syncStatus: null,
  });
  const query = new BehaviorSubject(convertToParamMap({}));
  const planStore = {
    ...planSignals(),
    error: signal(null),
    combinedPublicationRevision: signal(0),
    refresh: vi.fn(),
    discardFailed: vi.fn().mockResolvedValue(undefined),
    canEdit: VintedRelistingPlanStore.prototype.canEdit,
  };
  TestBed.configureTestingModule({
    imports: [VintedListingsComponent],
    providers: [
      provideRouter([]),
      { provide: VintedRelistingPlanStore, useValue: planStore },
      { provide: AuthService, useValue: { currentUser: signal({ id: 'review-user' }) } },
      MarketplaceListingStatisticsStore,
      {
        provide: MarketplaceApiService,
        useValue: {
          readVintedList: vi.fn().mockResolvedValue({
            items: [],
            total: 0,
            nextCursor: null,
            filterCounts: {},
          }),
          readListingStatistics: vi.fn().mockResolvedValue({ items: [] }),
        },
      },
      {
        provide: VintedFavoriteMessageApiService,
        useValue: { read: vi.fn().mockResolvedValue(favoriteSettings(false)) },
      },
      { provide: ToastService, useValue: { error: vi.fn(), dismiss: vi.fn() } },
      { provide: ConfirmDialogService, useValue: { frage: vi.fn().mockResolvedValue(false) } },
      {
        provide: WorkspaceService,
        useValue: { currentWorkspace: signal({ id: accountA.workspaceId, archived_at: null }) },
      },
      {
        provide: ActivatedRoute,
        useValue: {
          queryParamMap: query.asObservable(),
          snapshot: { queryParamMap: query.value },
        },
      },
      {
        provide: VintedListingOperationStore,
        useValue: {
          isRunning: () => false,
          runningLabel: () => undefined,
          pendingPrice: () => null,
          acceptedRelistings: signal([]),
          confirmedListingEdits: signal([]),
        },
      },
      {
        provide: MarketplaceAccountStore,
        useValue: {
          canManage: signal(true),
          connections: signal([accountA]),
          selectedConnection: signal(accountA),
          selectionVersion: signal(1),
          snapshot,
          loading: signal(false),
          loadingSnapshot: signal(false),
          error: signal(null),
          listingMetricChanges: signal({}),
          listingConfirmations: signal(0),
          consumeListingMetricChanges: () => ({}),
          vintedListFirstPages: new VintedListFirstPages(),
          observeCombinedImports: () => () => undefined,
          selectConnection: vi.fn().mockResolvedValue(undefined),
          refresh: vi.fn().mockResolvedValue(undefined),
          refreshStoredPublication: vi.fn().mockResolvedValue(undefined),
          replaceStoredPublication: vi.fn(),
          saveListingPrice: vi.fn().mockResolvedValue(undefined),
          deleteListing: vi.fn().mockResolvedValue(undefined),
        },
      },
    ],
  })
    .overrideComponent(VintedListingsComponent, {
      remove: {
        providers: [VintedRelistingPlanStore],
      },
    })
    .overrideComponent(VintedListingsComponent, {
      set: {
        templateUrl: undefined,
        template: readFileSync(
          resolve(
            'src/app/features/marketplaces/vinted/listings/components/vinted-listings/vinted-listings.component.html',
          ),
          'utf8',
        ),
      },
    });
  const view = TestBed.inject(VintedAccountViewService);
  view.selectAccountView(false);
  try {
    const fixture = TestBed.createComponent(VintedListingsComponent);
    fixture.detectChanges();
    await settlePlans();
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const card = element.querySelector('article[data-listing-row]')!;
    expect(card.getAttribute('aria-busy')).toBe('true');
    expect(card.querySelector('a')?.getAttribute('aria-disabled')).toBe('true');
    expect(card.querySelector('app-product-thumbnail')?.classList.contains('opacity-60')).toBe(
      true,
    );
    expect(card.querySelector('div.p-3')?.classList.contains('opacity-60')).toBe(true);
    const status = card.querySelector('app-vinted-photo-status')!;
    expect(status).not.toBeNull();
    expect(status.querySelector('app-loading-indicator')).not.toBeNull();
    expect(status.textContent?.trim()).toBe('Vinted prüft noch');
    expect(card.textContent).not.toContain('Versteckt');
    expect(card.querySelectorAll('app-badge').length).toBe(0);

    // Bearbeitungsaktionen sind während der Prüfung gesperrt, Preis-/Rabatt-Aktionen ausgeblendet.
    const reviewEntry = snapshot().publications.items[0]!;
    expect(fixture.componentInstance.priceActionVisible(reviewEntry)).toBe(false);
    expect(fixture.componentInstance.relistActionVisible(reviewEntry)).toBe(false);
    expect(fixture.componentInstance.actionsBlocked(reviewEntry)).toBe(true);

    // Listenansicht zeigt ebenfalls ausgegraute Zeile mit Spinner und Prüftext.
    fixture.componentInstance.setViewMode('list');
    fixture.detectChanges();
    const row = element.querySelector('tr[data-listing-row]')!;
    expect(row.classList.contains('opacity-60')).toBe(true);
    expect(row.getAttribute('aria-busy')).toBe('true');
    expect(row.querySelector('app-loading-indicator')).not.toBeNull();
    expect(row.textContent).toContain('Vinted prüft noch');
    expect(row.textContent).not.toContain('Versteckt');

    // Nach Freigabe bei Vinted verschwinden Spinner und Ausgrauung sofort.
    fixture.componentInstance.setViewMode('grid');
    snapshot.set({ publications: buildPage('active'), syncStatus: null });
    fixture.detectChanges();
    const activeCard = element.querySelector('article[data-listing-row]')!;
    expect(activeCard.getAttribute('aria-busy')).toBeNull();
    expect(activeCard.querySelector('app-vinted-photo-status')).toBeNull();
    expect(
      activeCard.querySelector('app-product-thumbnail')?.classList.contains('opacity-60'),
    ).toBe(false);
    expect(activeCard.querySelector('a')?.getAttribute('aria-disabled')).toBeNull();
    const activeEntry = snapshot().publications.items[0]!;
    expect(fixture.componentInstance.priceActionVisible(activeEntry)).toBe(true);
    expect(fixture.componentInstance.relistActionVisible(activeEntry)).toBe(true);
    expect(fixture.componentInstance.actionsBlocked(activeEntry)).toBe(false);
  } finally {
    restore();
  }
});

it('blendet die graue Aktionsleiste bei vorbereiteten Entwürfen ohne Aktionen aus und reserviert die Kartenhöhe', async () => {
  const resourceFiles = new Map(
    [...globSync('src/app/**/*.{html,scss}')].map((path) => [basename(path), resolve(path)]),
  );
  await ɵresolveComponentResources((url) => {
    const path = resourceFiles.get(basename(url));
    if (!path) throw new Error(`Unbekannte Komponentenvorlage: ${url}`);
    return Promise.resolve(readFileSync(path, 'utf8'));
  });
  const restore = await prepareMarketplaceRendering([
    {
      type: VintedListingsComponent,
      path: 'src/app/features/marketplaces/vinted/listings/components/vinted-listings/vinted-listings.component.ts',
    },
    {
      type: VintedListingsTableComponent,
      path: 'src/app/features/marketplaces/vinted/listings/components/vinted-listings/vinted-listings-table.component.ts',
    },
    {
      type: VintedListingMetricsComponent,
      path: 'src/app/features/marketplaces/vinted/listings/components/vinted-listings/vinted-listing-metrics.component.ts',
    },
    {
      type: VintedListingAgeComponent,
      path: 'src/app/features/marketplaces/vinted/listings/components/vinted-listing-age/vinted-listing-age.component.ts',
    },
    {
      type: VintedPhotoStatusComponent,
      path: 'src/app/features/marketplaces/vinted/photos/components/vinted-photo-status/vinted-photo-status.component.ts',
    },
    {
      type: VintedCardPhotoOverlaysComponent,
      path: 'src/app/features/marketplaces/vinted/photos/components/vinted-card-photo-overlays/vinted-card-photo-overlays.component.ts',
    },
    ...[
      [BadgeComponent, 'badge'],
      [ButtonComponent, 'button'],
      [CardComponent, 'card'],
      [CustomSelectComponent, 'custom-select'],
      [DataTableComponent, 'data-table'],
      [LoadingIndicatorComponent, 'loading-indicator'],
      [NoticeBannerComponent, 'notice-banner'],
      [ProductThumbnailComponent, 'product-thumbnail'],
      [TableActionMenuComponent, 'table-action-menu'],
    ].map(([type, folder]) => ({
      type,
      path: `src/app/shared/components/${folder}/${folder}.component.ts`,
    })),
  ]);
  const testAccount = {
    ...accountA,
    connectionId: '46300000-0000-4000-8000-000000000021',
    externalAccountId: '123',
  };
  const snapshot = signal({
    publications: parseMarketplacePage(
      {
        items: [
          {
            ...testAccount,
            id: 'active-card-1',
            externalId: '888',
            title: 'Aktiver Pullover',
            publicationState: 'active',
          },
        ],
        total: 1,
        nextCursor: null,
      },
      testAccount,
    ),
    syncStatus: null,
  });
  const publishingJob = parseVintedListingJob(
    {
      id: '31',
      workspaceId: testAccount.workspaceId,
      connectionId: testAccount.connectionId,
      draftId: '101',
      draftRevision: 1,
      externalAccountId: testAccount.externalAccountId,
      executionMode: 'cloud',
      action: 'publish',
      state: 'claimed',
      stage: null,
      version: 1,
      scheduledAt: null,
      timeZone: null,
      latePolicy: 'publish_when_available',
      errorCode: null,
      externalId: null,
      providerState: null,
      verifiedAt: null,
      replacesJobId: null,
      relistExternalId: null,
      relistDeletedAt: null,
      itemTitle: 'Topomini Jacke Gr. 92',
      createdAt: '2026-12-22T09:00:00Z',
      updatedAt: '2026-12-22T09:00:00Z',
    },
    testAccount.workspaceId,
  );
  const query = new BehaviorSubject(convertToParamMap({}));
  const plans = signal([
    {
      job: publishingJob,
      draft: {
        id: '101',
        workspaceId: testAccount.workspaceId,
        connectionId: testAccount.connectionId,
        revision: 1,
        relistExternalId: null,
        inventoryItemId: null,
        content: {
          ...emptyVintedListingContent(),
          title: 'Topomini Jacke Gr. 92',
          priceCents: 300,
          brandLabel: 'Topomini',
          sizeLabel: '92',
          conditionLabel: 'Sehr gut',
        },
        images: [],
        createdAt: '2026-12-22T09:00:00Z',
        updatedAt: '2026-12-22T09:00:00Z',
      },
      coverUrl: null,
    },
  ]);
  const planStore = {
    plans,
    displayedPlans: plans,
    error: signal(null),
    combinedPublicationRevision: signal(0),
    refresh: vi.fn(),
    discardFailed: vi.fn().mockResolvedValue(undefined),
    canEdit: VintedRelistingPlanStore.prototype.canEdit,
  };
  TestBed.configureTestingModule({
    imports: [VintedListingsComponent],
    providers: [
      provideRouter([]),
      { provide: VintedRelistingPlanStore, useValue: planStore },
      { provide: AuthService, useValue: { currentUser: signal({ id: 'review-user' }) } },
      MarketplaceListingStatisticsStore,
      {
        provide: MarketplaceApiService,
        useValue: {
          readVintedList: vi.fn().mockResolvedValue({
            items: [],
            total: 0,
            nextCursor: null,
            filterCounts: {},
          }),
          readListingStatistics: vi.fn().mockResolvedValue({ items: [] }),
        },
      },
      {
        provide: VintedFavoriteMessageApiService,
        useValue: { read: vi.fn().mockResolvedValue(favoriteSettings(false)) },
      },
      { provide: ToastService, useValue: { error: vi.fn(), dismiss: vi.fn() } },
      { provide: ConfirmDialogService, useValue: { frage: vi.fn().mockResolvedValue(false) } },
      {
        provide: WorkspaceService,
        useValue: { currentWorkspace: signal({ id: testAccount.workspaceId, archived_at: null }) },
      },
      {
        provide: ActivatedRoute,
        useValue: {
          queryParamMap: query.asObservable(),
          snapshot: { queryParamMap: query.value },
        },
      },
      {
        provide: VintedListingOperationStore,
        useValue: {
          isRunning: () => false,
          runningLabel: () => undefined,
          pendingPrice: () => null,
          acceptedRelistings: signal([]),
          confirmedListingEdits: signal([]),
        },
      },
      {
        provide: MarketplaceAccountStore,
        useValue: {
          canManage: signal(true),
          connections: signal([testAccount]),
          selectedConnection: signal(testAccount),
          selectionVersion: signal(1),
          snapshot,
          loading: signal(false),
          loadingSnapshot: signal(false),
          error: signal(null),
          listingMetricChanges: signal({}),
          listingConfirmations: signal(0),
          consumeListingMetricChanges: () => ({}),
          vintedListFirstPages: new VintedListFirstPages(),
          observeCombinedImports: () => () => undefined,
          selectConnection: vi.fn().mockResolvedValue(undefined),
          refresh: vi.fn().mockResolvedValue(undefined),
          refreshStoredPublication: vi.fn().mockResolvedValue(undefined),
          replaceStoredPublication: vi.fn(),
          saveListingPrice: vi.fn().mockResolvedValue(undefined),
          deleteListing: vi.fn().mockResolvedValue(undefined),
        },
      },
    ],
  })
    .overrideComponent(VintedListingsComponent, {
      remove: { providers: [VintedRelistingPlanStore] },
    })
    .overrideComponent(VintedListingsComponent, {
      set: {
        templateUrl: undefined,
        template: readFileSync(
          resolve(
            'src/app/features/marketplaces/vinted/listings/components/vinted-listings/vinted-listings.component.html',
          ),
          'utf8',
        ),
      },
    });
  const view = TestBed.inject(VintedAccountViewService);
  view.selectAccountView(false);
  try {
    const fixture = TestBed.createComponent(VintedListingsComponent);
    fixture.detectChanges();
    await settlePlans();
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const preparingCard = element.querySelector('article[data-publishing="claimed"]')!;
    expect(preparingCard).not.toBeNull();
    expect(preparingCard.querySelector('[data-listing-actions]')).toBeNull();
    const placeholder = preparingCard.querySelector('[data-listing-actions-placeholder]');
    expect(placeholder).not.toBeNull();
    expect(placeholder?.getAttribute('aria-hidden')).toBe('true');

    const activeCard = element.querySelector('article[data-listing-row]')!;
    expect(activeCard.querySelector('[data-listing-actions]')).not.toBeNull();
    expect(activeCard.querySelector('[data-listing-actions-placeholder]')).toBeNull();
  } finally {
    restore();
  }
});
