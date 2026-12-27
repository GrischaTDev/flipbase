import '@angular/compiler';
import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../../core/services/auth.service';
import { PlatformOperatorService } from '../../../core/services/platform-operator.service';
import { PreparedReadService } from '../../../core/services/prepared-read.service';
import { StoredImagePreviewService } from '../../../core/services/stored-image-preview.service';
import { SupabaseService } from '../../../core/services/supabase.service';
import { VintedCategoryService } from '../../../core/services/vinted-category.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { ConfirmDialogService } from '../../../shared/components/confirm-dialog/confirm-dialog.service';
import { VintedShippingService } from '../../fulfillment/vinted-shipping.service';
import { VintedListingDraftsComponent } from './listings/components/vinted-listing-drafts/vinted-listing-drafts.component';
import { emptyVintedListingContent } from './listings/models/vinted-listing-content';
import type { VintedListingDraft } from './listings/models/vinted-listing-draft';
import { preloadVintedPage, preloadVintedPages, type VintedPage } from './preload-vinted-pages';
import { MarketplaceAccountStore } from './accounts/services/marketplace-account.store';
import { MarketplaceApiService } from '../shared/services/marketplace-api.service';
import { MarketplaceCloudSetupApiService } from './accounts/services/marketplace-cloud-setup-api.service';
import { MarketplaceFavoriteNotificationApiService } from './messages/services/marketplace-favorite-notification-api.service';
import { MarketplaceMessageNotificationApiService } from './messages/services/marketplace-message-notification-api.service';
import { MarketplaceSyncScheduleApiService } from './accounts/services/marketplace-sync-schedule-api.service';
import { VintedAccountViewService } from './accounts/services/vinted-account-view.service';
import { VintedFavoriteMessageApiService } from './messages/services/vinted-favorite-message-api.service';
import { VintedListingDraftService } from './listings/services/vinted-listing-draft.service';
import { VintedListingJobService } from './listings/services/vinted-listing-job.service';
import { VintedListingImageService } from './photos/services/vinted-listing-image.service';
import { VintedMediaLibraryService } from './photos/services/vinted-media-library.service';
import { vintedPreparedReadKeys } from './services/vinted-prepared-read-keys';
import { VintedShippingLabelStore } from './sales/services/vinted-shipping-label.store';
import { VintedUncertainPublicationService } from './listings/services/vinted-uncertain-publication.service';
import { VintedWorkspaceCacheService } from './services/vinted-workspace-cache.service';
import { createMarketplaceFixtures } from '../shared/testing/marketplace-fixtures';

const account = createMarketplaceFixtures().connections[0];
const { workspaceId, connectionId } = account;
const contextKey = JSON.stringify(['user-1', workspaceId]);
const draft: VintedListingDraft = {
  id: '1',
  workspaceId,
  content: { ...emptyVintedListingContent(), title: 'Meine Jacke' },
  connectionId,
  revision: 1,
  images: [
    {
      id: '7',
      storagePath: `${workspaceId}/1/7.jpg`,
      fileName: 'foto.jpg',
      mimeType: 'image/jpeg',
      byteSize: 8,
    },
  ],
  inventoryItemId: null,
  createdAt: '2026-12-26T12:00:00Z',
  updatedAt: '2026-12-26T12:00:00Z',
};
const emptyPage = { items: [], total: 0, nextCursor: null };

const preparation = (
  withImages: boolean,
  isCurrent: () => boolean,
  params: Record<string, string> = {},
) => ({ withImages, isCurrent, params });

describe('Vinted-Seiten vorladen', () => {
  const canManage = signal(true);
  const showAllAccounts = signal(false);
  const listDrafts = vi.fn();
  const listConnections = vi.fn();
  const readSnapshot = vi.fn();
  const loadMedia = vi.fn();
  const readProviderDrafts = vi.fn();
  const preloadImages = vi.fn();
  const preloadLabels = vi.fn();
  const readAccountPreview = vi.fn();
  const readListingStatistics = vi.fn();
  const rpc = vi.fn();
  const loadDraft = vi.fn();
  const readListingDiscount = vi.fn();
  const readPublication = vi.fn();
  const readShippingSettings = vi.fn();
  const readFavoriteNotifications = vi.fn();
  const readMessageNotifications = vi.fn();
  const settingsWrites = vi.fn();
  let current: boolean;

  beforeEach(() => {
    localStorage.clear();
    current = true;
    showAllAccounts.set(false);
    listDrafts.mockReset().mockResolvedValue({ items: [draft], nextCursor: null });
    listConnections.mockReset().mockResolvedValue({ canManage: true, connections: [account] });
    readSnapshot
      .mockReset()
      .mockResolvedValue({ publications: { ...emptyPage, items: [{ originalCoverPath: 'k1' }] } });
    readProviderDrafts.mockReset().mockResolvedValue(emptyPage);
    loadMedia.mockReset().mockResolvedValue({
      folders: [],
      items: [{ id: 'm1', folderId: null, storagePath: 'm1' }],
      usage: {},
    });
    preloadImages.mockReset().mockResolvedValue(undefined);
    preloadLabels.mockReset().mockResolvedValue(undefined);
    readAccountPreview.mockReset().mockResolvedValue({ profile: null, publications: 5, sales: 2 });
    readListingStatistics.mockReset().mockRejectedValue(new Error('offline'));
    rpc.mockReset().mockResolvedValue({ data: [], error: null });
    loadDraft.mockReset().mockResolvedValue(draft);
    readListingDiscount.mockReset().mockResolvedValue({ enabled: true });
    readPublication.mockReset().mockResolvedValue(null);
    readShippingSettings.mockReset().mockResolvedValue({ auto_request: true });
    readFavoriteNotifications.mockReset().mockResolvedValue({ enabled: true });
    readMessageNotifications.mockReset().mockResolvedValue({ enabled: false });
    settingsWrites.mockReset();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SupabaseService,
          useValue: {
            client: { rpc },
            storedUserId: () => 'user-1',
          },
        },
        { provide: PlatformOperatorService, useValue: { isOperator: async () => false } },
        { provide: MarketplaceCloudSetupApiService, useValue: { available: async () => true } },
        { provide: VintedShippingLabelStore, useValue: { preload: preloadLabels } },
        {
          provide: AuthService,
          useValue: {
            currentUser: signal({ id: 'user-1' }),
            session: signal({ access_token: 'token' }),
          },
        },
        {
          provide: WorkspaceService,
          useValue: {
            currentWorkspace: signal({ id: workspaceId, archived_at: null }),
            readContext: signal({}),
          },
        },
        {
          provide: MarketplaceAccountStore,
          useValue: {
            canManage,
            connections: signal([account]),
            selectedConnection: signal(account),
          },
        },
        { provide: VintedAccountViewService, useValue: { showAllAccounts } },
        {
          provide: MarketplaceApiService,
          useValue: {
            listConnections,
            readSnapshot,
            readOverviewPublications: readProviderDrafts,
            readCloudAccountCapacity: async () => ({ used: 1, free: 2 }),
            readAccountPreview,
            readListingStatistics,
            readPublication,
          },
        },
        {
          provide: MarketplaceSyncScheduleApiService,
          useValue: { read: vi.fn().mockResolvedValue({ connectionId, enabled: true }) },
        },
        {
          provide: VintedListingDraftService,
          useValue: { list: listDrafts, load: loadDraft, save: settingsWrites },
        },
        {
          provide: VintedCategoryService,
          useValue: { readSnapshot: async () => ({ categories: [] }) },
        },
        { provide: VintedFavoriteMessageApiService, useValue: { readListingDiscount } },
        {
          provide: VintedShippingService,
          useValue: { settings: readShippingSettings, save: settingsWrites },
        },
        {
          provide: MarketplaceFavoriteNotificationApiService,
          useValue: { readSettings: readFavoriteNotifications, setSettings: settingsWrites },
        },
        {
          provide: MarketplaceMessageNotificationApiService,
          useValue: { readSettings: readMessageNotifications, setSettings: settingsWrites },
        },
        { provide: VintedListingJobService, useValue: {} },
        { provide: VintedMediaLibraryService, useValue: { load: loadMedia } },
        {
          provide: StoredImagePreviewService,
          useValue: { preload: preloadImages, url: () => null, request: vi.fn() },
        },
        { provide: ConfirmDialogService, useValue: {} },
        VintedUncertainPublicationService,
      ],
    });
  });
  afterEach(() => TestBed.resetTestingModule());

  const preload = (withImages = true) =>
    preloadVintedPages(
      TestBed.inject(Injector),
      preparation(withImages, () => current),
    );

  it('füllt Entwürfe, Kleiderschrank und Mediathek vor dem ersten Öffnen', async () => {
    await preload();
    const cache = TestBed.inject(VintedWorkspaceCacheService);
    expect(cache.getSnapshot(contextKey, connectionId)).not.toBeNull();
    expect(cache.getMediaLibrary('user-1', workspaceId)?.items).toHaveLength(1);
    expect(cache.getSyncSchedule(account)?.enabled).toBe(true);
    expect(preloadImages.mock.calls).toEqual(
      expect.arrayContaining([
        ['marketplace-listing-media', ['k1'], 'card'],
        ['marketplace-listing-media', [`${workspaceId}/1/7.jpg`], 'card'],
        ['vinted-media-library', ['m1'], 'tile'],
      ]),
    );

    // Die geöffnete Seite zeigt den vorgeladenen Stand schon vor ihrer eigenen Antwort.
    listDrafts.mockReturnValue(new Promise(() => undefined));
    const page = TestBed.runInInjectionContext(() => new VintedListingDraftsComponent());
    TestBed.tick();
    expect(page.drafts()).toEqual([draft]);
  });

  it('bereitet für die Kontoseite Karten, Plätze und Cloud-Freigabe vor', async () => {
    await preloadVintedPage(
      'accounts',
      TestBed.inject(Injector),
      preparation(true, () => current),
    );
    const cache = TestBed.inject(VintedWorkspaceCacheService);
    expect(cache.getAccountPreview('user-1', workspaceId, connectionId)).toBeTruthy();
    expect(cache.getCloudCapacity('user-1', workspaceId)).toEqual({ used: 1, free: 2 });
    expect(cache.getCloudSetupAvailability(contextKey)).toBe(true);
    expect(listDrafts).not.toHaveBeenCalled();
    expect(loadMedia).not.toHaveBeenCalled();
  });

  it('teilt die Kontodaten einer Seite in einem Abruf', async () => {
    await preloadVintedPage(
      'sales',
      TestBed.inject(Injector),
      preparation(true, () => current),
    );
    expect(readSnapshot).toHaveBeenCalledOnce();
    expect(preloadLabels).toHaveBeenCalledWith({ workspaceId, connectionId });
  });

  it('behält die eigenen Entwürfe, wenn die Vinted-Entwürfe nicht lesbar sind', async () => {
    readProviderDrafts.mockRejectedValue(new Error('offline'));
    await preload();
    listDrafts.mockReturnValue(new Promise(() => undefined));
    const page = TestBed.runInInjectionContext(() => new VintedListingDraftsComponent());
    TestBed.tick();
    expect(page.drafts()).toEqual([draft]);
  });

  it('lässt Bilder auf Wunsch aus', async () => {
    await preload(false);
    expect(listDrafts).toHaveBeenCalled();
    expect(preloadImages).not.toHaveBeenCalled();
  });

  it('speichert nach einem Kontowechsel nichts mehr', async () => {
    readSnapshot.mockImplementation(async () => {
      current = false;
      return { publications: emptyPage };
    });
    await preload();
    const cache = TestBed.inject(VintedWorkspaceCacheService);
    expect(cache.getSnapshot(contextKey, connectionId)).toBeNull();
    expect(cache.getMediaLibrary('user-1', workspaceId)).toBeNull();
  });

  it('liest ohne Verkaufsrecht keine Kontodaten', async () => {
    listConnections.mockResolvedValue({ canManage: false, connections: [] });
    await preload();
    expect(listDrafts).not.toHaveBeenCalled();
    expect(loadMedia).not.toHaveBeenCalled();
  });

  const open = (page: VintedPage, params: Record<string, string> = {}) =>
    preloadVintedPage(
      page,
      TestBed.inject(Injector),
      preparation(true, () => current, params),
    );
  const prepared = (key: string) => TestBed.inject(PreparedReadService).take(key)?.value;

  it('hält lesbare Einstellungen bereit, auch wenn eine Karte scheitert, und speichert nichts', async () => {
    readFavoriteNotifications.mockRejectedValue(new Error('offline'));
    await open('settings');
    expect(prepared(vintedPreparedReadKeys.shippingSettings(workspaceId))).toEqual({
      auto_request: true,
    });
    expect(prepared(vintedPreparedReadKeys.messageNotifications(workspaceId))).toEqual({
      enabled: false,
    });
    expect(prepared(vintedPreparedReadKeys.favoriteNotifications(workspaceId))).toBeUndefined();
    expect(readSnapshot).not.toHaveBeenCalled();
    expect(settingsWrites).not.toHaveBeenCalled();
  });

  it('übergibt nach einem Kontowechsel keine vorbereiteten Einstellungen', async () => {
    await open('settings');
    current = false;
    expect(prepared(vintedPreparedReadKeys.shippingSettings(workspaceId))).toBeUndefined();
  });

  it('bereitet ohne Verkaufsrecht weder Einstellungen noch Entwurf vor', async () => {
    listConnections.mockResolvedValue({ canManage: false, connections: [] });
    await open('settings');
    await open('listing-editor', { draftId: draft.id });
    expect(readShippingSettings).not.toHaveBeenCalled();
    expect(loadDraft).not.toHaveBeenCalled();
  });

  it('bereitet genau den geöffneten Entwurf samt Rabatt und Kategorien vor, ohne ihn zu speichern', async () => {
    vi.spyOn(TestBed.inject(VintedListingImageService), 'previews').mockResolvedValue([]);
    await open('listing-editor', { draftId: draft.id });
    expect(loadDraft).toHaveBeenCalledExactlyOnceWith(workspaceId, draft.id);
    expect(prepared(vintedPreparedReadKeys.listingDraft(workspaceId, draft.id))).toEqual({
      draft,
      images: [],
    });
    expect(prepared(vintedPreparedReadKeys.listingDiscount(connectionId))).toEqual({
      enabled: true,
    });
    expect(prepared(vintedPreparedReadKeys.publicationCategories())).toBeDefined();
    expect(settingsWrites).not.toHaveBeenCalled();
  });

  it('liest das adressierte Inserat nach, wenn es nicht auf der ersten Seite steht', async () => {
    readSnapshot.mockResolvedValue({ publications: emptyPage });
    const entry = { id: 'e9', externalId: '721', publicationState: 'active' };
    readPublication.mockResolvedValue(entry);
    await open('listing-detail', { connectionId, entryId: 'e9' });
    expect(readPublication).toHaveBeenCalledExactlyOnceWith({ workspaceId, connectionId }, 'e9');
    expect(prepared(vintedPreparedReadKeys.publication(connectionId, 'e9'))).toEqual(entry);
    expect(prepared(vintedPreparedReadKeys.listingDiscount(connectionId, '721'))).toBeDefined();
  });

  it('lädt für die Übersicht genau die neun gezeigten Bilder', async () => {
    const loaded: string[] = [];
    vi.stubGlobal(
      'Image',
      class {
        onload?: () => void;
        set src(url: string) {
          loaded.push(url);
          queueMicrotask(() => this.onload?.());
        }
      },
    );
    const entries = (kind: string) =>
      [1, 2, 3, 4].map((day) => ({
        id: kind + day,
        imageUrl: kind + day,
        occurredAt: `2026-12-0${day}T10:00:00Z`,
      }));
    readSnapshot.mockResolvedValue({
      publications: { ...emptyPage, items: entries('p') },
      conversations: { ...emptyPage, items: entries('c') },
      sales: { ...emptyPage, items: [...entries('s'), { imageUrl: 'x', saleState: 'relisted' }] },
    });
    await open('overview');
    vi.unstubAllGlobals();
    // Inserate bleiben in Vinteds Reihenfolge, die übrigen stehen neueste zuerst.
    expect(loaded.sort()).toEqual(['c2', 'c3', 'c4', 'p1', 'p2', 'p3', 's2', 's3', 's4']);
    expect(readSnapshot).toHaveBeenCalledOnce();
  });

  it('fragt die Kontokarten der Übersicht erst beim Öffnen ab und nicht im Hintergrund', async () => {
    showAllAccounts.set(true);
    await preload();
    expect(readAccountPreview).not.toHaveBeenCalled();
    await open('overview');
    expect(readAccountPreview).toHaveBeenCalledOnce();
  });

  it('liest für das Postfach nur die gespeicherte Liste', async () => {
    readSnapshot.mockResolvedValue({
      publications: emptyPage,
      conversations: { ...emptyPage, items: [{ id: 'c1' }] },
    });
    await open('messages');
    expect(readSnapshot).toHaveBeenCalledExactlyOnceWith({ workspaceId, connectionId });
    // Nur das Guthaben im Kontokopf; insbesondere kein Aufruf, der etwas als gelesen markiert.
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['marketplace_read_wallet_balances']);
  });
});
