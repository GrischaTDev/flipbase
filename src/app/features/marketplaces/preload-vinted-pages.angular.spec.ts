import '@angular/compiler';
import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../core/services/auth.service';
import { PlatformOperatorService } from '../../core/services/platform-operator.service';
import { StoredImagePreviewService } from '../../core/services/stored-image-preview.service';
import { SupabaseService } from '../../core/services/supabase.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { ConfirmDialogService } from '../../shared/components/confirm-dialog/confirm-dialog.service';
import { VintedListingDraftsComponent } from './components/vinted-listing-drafts/vinted-listing-drafts.component';
import { emptyVintedListingContent } from './models/vinted-listing-content';
import type { VintedListingDraft } from './models/vinted-listing-draft';
import { preloadVintedPage, preloadVintedPages } from './preload-vinted-pages';
import { MarketplaceAccountStore } from './services/marketplace-account.store';
import { MarketplaceApiService } from './services/marketplace-api.service';
import { MarketplaceCloudSetupApiService } from './services/marketplace-cloud-setup-api.service';
import { MarketplaceSyncScheduleApiService } from './services/marketplace-sync-schedule-api.service';
import { VintedAccountViewService } from './services/vinted-account-view.service';
import { VintedListingDraftService } from './services/vinted-listing-draft.service';
import { VintedListingJobService } from './services/vinted-listing-job.service';
import { VintedMediaLibraryService } from './services/vinted-media-library.service';
import { VintedShippingLabelStore } from './services/vinted-shipping-label.store';
import { VintedUncertainPublicationService } from './services/vinted-uncertain-publication.service';
import { VintedWorkspaceCacheService } from './services/vinted-workspace-cache.service';
import { createMarketplaceFixtures } from './testing/marketplace-fixtures';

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

const preparation = (withImages: boolean, isCurrent: () => boolean) => ({
  withImages,
  isCurrent,
  params: {},
});

describe('Vinted-Seiten vorladen', () => {
  const canManage = signal(true);
  const listDrafts = vi.fn();
  const listConnections = vi.fn();
  const readSnapshot = vi.fn();
  const loadMedia = vi.fn();
  const readProviderDrafts = vi.fn();
  const preloadImages = vi.fn();
  const preloadLabels = vi.fn();
  const readAccountPreview = vi.fn();
  const readListingStatistics = vi.fn();
  let current: boolean;

  beforeEach(() => {
    localStorage.clear();
    current = true;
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
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SupabaseService,
          useValue: {
            client: { rpc: vi.fn().mockResolvedValue({ data: [], error: null }) },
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
        { provide: VintedAccountViewService, useValue: { showAllAccounts: signal(false) } },
        {
          provide: MarketplaceApiService,
          useValue: {
            listConnections,
            readSnapshot,
            readOverviewPublications: readProviderDrafts,
            readCloudAccountCapacity: async () => ({ used: 1, free: 2 }),
            readAccountPreview,
            readListingStatistics,
          },
        },
        {
          provide: MarketplaceSyncScheduleApiService,
          useValue: { read: vi.fn().mockResolvedValue({ connectionId, enabled: true }) },
        },
        { provide: VintedListingDraftService, useValue: { list: listDrafts } },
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
});
