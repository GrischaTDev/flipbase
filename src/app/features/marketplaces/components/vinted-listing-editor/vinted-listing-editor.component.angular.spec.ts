import { VintedCategoryFieldStore } from '../../services/vinted-category-field.store';
import { VintedListingCategoryService } from '../../services/vinted-listing-category.service';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../e2e/support/marketplace-rendering';

const { mockRenderVintedListingPhoto } = vi.hoisted(() => ({
  mockRenderVintedListingPhoto: vi.fn(async () => btoa('rendered-preview')),
}));
vi.mock('../../../../../../supabase/functions/_shared/vinted-listing-photo-renderer.mjs', () => ({
  renderVintedListingPhoto: mockRenderVintedListingPhoto,
}));
import { AuthService } from '../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { ConfirmDialogService } from '../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { VintedCategoryService } from '../../../../core/services/vinted-category.service';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import { MarketplaceApiService } from '../../services/marketplace-api.service';
import { VintedListingOriginalPhotoService } from '../../services/vinted-listing-original-photo.service';
import { VintedSoldItemCopyService } from '../../services/vinted-sold-item-copy.service';
import { VintedListingJobService } from '../../services/vinted-listing-job.service';
import { VintedListingDraftService } from '../../services/vinted-listing-draft.service';
import { VintedFavoriteMessageApiService } from '../../services/vinted-favorite-message-api.service';
import { VintedListingImageService } from '../../services/vinted-listing-image.service';
import { VintedListingEditorComponent } from './vinted-listing-editor.component';
import { VintedFavoriteDiscountFieldComponent } from '../vinted-favorite-discount-field/vinted-favorite-discount-field.component';
import { VintedListingPhotoPreviewComponent } from './vinted-listing-photo-preview.component';
import { emptyVintedListingContent } from '../../models/vinted-listing-content';
import { listingCategoryFixture } from '../../../../../../e2e/support/vinted-listing-category-fixture';
import { buildVintedListingFieldSelection } from '../../models/vinted-listing-field-selection';
import type { VintedListingJob } from '../../models/vinted-listing-job';
import type { VintedListingDraft } from '../../models/vinted-listing-draft';
import type { ListingFavoriteDiscount } from '../../models/vinted-favorite-messages';
import {
  VintedListingTemplateNavigation,
  type VintedListingEditorSource,
} from '../../models/vinted-listing-source';
import { parseMarketplacePage } from '../../models/marketplace-response';
import { VintedListingOperationStore } from '../../services/vinted-listing-operation.store';
import { listingCurrentContentFixture } from '../../../../../../services/marketplace-worker/test/fixtures/vinted-listing-current-content';
import { VintedRelistingSubmissionService } from '../../services/vinted-relisting-submission.service';
import { VintedListingPhotoSourceService } from '../../services/vinted-listing-photo-source.service';
import { VintedMediaLibraryService } from '../../services/vinted-media-library.service';
import { VintedPhotoTryonService } from '../../services/vinted-photo-tryon.service';
import { VintedPhotoBackgroundMaskService } from '../../services/vinted-photo-background-mask.service';
import { VintedBrandSearchService } from '../../../../core/services/vinted-brand-search.service';
import { MarketplaceBrowserTestApiService } from '../../services/marketplace-browser-test-api.service';
import { VintedActionOverviewHeaderStore } from '../../services/vinted-action-overview-header.store';
import type { MarketplaceEntry, MarketplaceSnapshot } from '../../models/marketplace-read.models';

let restoreBindings: (() => void) | undefined;
beforeAll(async () => {
  restoreBindings = await prepareMarketplaceRendering([
    {
      type: VintedListingEditorComponent,
      path: 'src/app/features/marketplaces/components/vinted-listing-editor/vinted-listing-editor.component.ts',
    },
  ]);
});
afterAll(() => restoreBindings?.());

const account = {
  marketplace: 'vinted',
  workspaceId: 'workspace-a',
  connectionId: 'account-a',
  externalAccountId: '123',
  displayName: 'Mein Konto',
  executionMode: 'cloud',
  status: 'connected',
};
const selection = () =>
  buildVintedListingFieldSelection(listingCategoryFixture(), {
    sizeId: 208,
    conditionId: 2,
    colorIds: [2, 1],
    materialIds: [44],
    packageSizeId: 2,
  });

const draft = {
  id: '1',
  workspaceId: 'workspace-a',
  connectionId: null,
  revision: 1,
  content: emptyVintedListingContent(),
  images: [],
  inventoryItemId: null,
  createdAt: '2026-10-09T12:00:00Z',
  updatedAt: '2026-10-09T12:00:00Z',
};
const queuedJob = (draftRevision: number): VintedListingJob => ({
  id: '10',
  workspaceId: 'workspace-a',
  draftId: '1',
  connectionId: 'account-a',
  draftRevision,
  action: 'publish',
  state: 'queued',
  executionMode: 'cloud',
  externalAccountId: '123',
  version: 1,
  scheduledAt: null,
  timeZone: null,
  latePolicy: 'pause_after_30_minutes',
  errorCode: null,
  externalId: null,
  providerState: null,
  verifiedAt: null,
  createdAt: draft.createdAt,
  updatedAt: draft.updatedAt,
  replacesJobId: null,
});
async function settle() {
  TestBed.tick();
  for (let index = 0; index < 12; index++) await Promise.resolve();
  TestBed.tick();
}
async function publicationInput(f: ReturnType<typeof setup>) {
  const image = {
    id: '2',
    storagePath: 'workspace-a/1/2.jpg',
    fileName: 'jacke.jpg',
    mimeType: 'image/jpeg' as const,
    byteSize: 123,
  };
  f.create.mockImplementation(
    async (
      _workspace,
      content,
      connectionId,
      _request,
      _inventoryItem,
      favoriteDiscountPercent,
    ) => ({
      ...draft,
      content,
      connectionId,
      favoriteDiscountPercent,
      images: [],
    }),
  );
  vi.mocked(f.imageApi.upload).mockImplementation(async (current) => ({
    ...current,
    images: [image],
  }));
  f.component.photos.images.set([
    {
      key: image.id,
      storagePath: image.storagePath,
      file: new File([new Uint8Array(123)], 'jacke.jpg', { type: 'image/jpeg' }),
      fileName: image.fileName,
      previewUrl: 'https://images.example.test/jacke.jpg',
    },
  ]);
  f.component.fields.form.patchValue({
    title: 'Meine Jacke',
    description: 'Gut erhalten.',
    price: '18',
    categoryId: '1223',
    connectionId: 'account-a',
    brand: 'Keine Marke',
    size: 'M',
    condition: 'Sehr gut',
  });
  await settle();
  f.component.fields.openFieldSelection();
  f.component.fields.selectFields(selection(), true);
}
function setup(
  query: Record<string, string> = {},
  source?: VintedListingEditorSource,
  realRelisting = false,
  options: {
    render?: boolean;
    favoriteDiscount?: ListingFavoriteDiscount;
    originalPhotos?: Awaited<ReturnType<VintedListingOriginalPhotoService['read']>>;
    template?: VintedListingTemplateNavigation;
    storedListing?: MarketplaceEntry;
  } = {},
) {
  const startRelisting = vi.fn().mockResolvedValue(undefined);
  const snapshot = signal<MarketplaceSnapshot | null>(null);
  const workspace = signal({ id: 'workspace-a', archived_at: null });
  const connections = signal([account]);
  const routeParams = new BehaviorSubject(convertToParamMap({}));
  const readListingDiscount = vi
    .fn<VintedFavoriteMessageApiService['readListingDiscount']>()
    .mockResolvedValue(
      options.favoriteDiscount ?? { enabled: false, defaultOffer: null, discountPercent: null },
    );
  const readListingContent = vi.fn().mockRejectedValue(new Error('Anbieter nicht erreichbar'));
  const readPublication = vi
    .fn<MarketplaceApiService['readPublication']>()
    .mockResolvedValue(options.storedListing ?? null);
  const readRelistingContent = vi.fn().mockResolvedValue({
    ...listingCurrentContentFixture(),
    aiPhoto: false,
    photoUrls: listingCurrentContentFixture().photoUrls.slice(0, 1),
  });
  const create = vi
    .fn<VintedListingDraftService['create']>()
    .mockImplementation(
      async (
        _workspace,
        content,
        connectionId,
        _request,
        _inventoryItem,
        favoriteDiscountPercent,
      ) => ({
        ...draft,
        content,
        connectionId,
        favoriteDiscountPercent,
      }),
    );
  const save = vi
    .fn<VintedListingDraftService['save']>()
    .mockImplementation(
      async (
        current,
        content,
        connectionId,
        favoriteDiscountPercent = current.favoriteDiscountPercent,
      ) => ({
        ...current,
        content,
        connectionId,
        favoriteDiscountPercent,
        revision: current.revision + 1,
      }),
    );
  TestBed.configureTestingModule({
    providers: [
      {
        provide: VintedCategoryFieldStore,
        useValue: {
          colorSwatches: () => ({}),
          fields: () => null,
          extraFields: () => [],
          load: async () => null,
          remember: () => undefined,
        },
      },
      {
        provide: VintedListingCategoryService,
        useValue: {
          read: vi.fn(),
          readPublicationSnapshot: vi.fn(async () => {
            const { categories } = await TestBed.inject(VintedCategoryService).readSnapshot();
            return { categories, publishableCategoryIds: new Set(categories.map(({ id }) => id)) };
          }),
        },
      },
      {
        provide: MarketplaceApiService,
        useValue: {
          readPublication,
          listConnections: vi
            .fn()
            .mockImplementation(async () => ({ connections: connections(), canManage: true })),
        },
      },
      ...(realRelisting
        ? []
        : [{ provide: VintedRelistingSubmissionService, useValue: { start: startRelisting } }]),
      {
        provide: VintedListingPhotoSourceService,
        useValue: {
          read: vi.fn().mockResolvedValue(new Blob(['original'], { type: 'image/jpeg' })),
        },
      },
      {
        provide: VintedPhotoBackgroundMaskService,
        useValue: {
          loadStoredMask: vi.fn().mockResolvedValue({
            base64: btoa('stored-mask-png'),
            mimeType: 'image/png',
          }),
          cachedMask: vi.fn().mockReturnValue(null),
        },
      },
      {
        provide: VintedBrandSearchService,
        useValue: { search: vi.fn().mockResolvedValue([{ id: 254956, name: 'Jako' }]) },
      },
      {
        provide: MarketplaceBrowserTestApiService,
        useValue: {
          readListingContent: readRelistingContent,
          available: vi.fn().mockResolvedValue({
            available: true,
            readOnly: false,
            listingPublishingEnabled: true,
          }),
        },
      },
      {
        provide: VintedActionOverviewHeaderStore,
        useValue: { refresh: vi.fn().mockResolvedValue(undefined) },
      },
      {
        provide: VintedListingOriginalPhotoService,
        useValue: {
          read: vi.fn().mockResolvedValue(options.originalPhotos ?? null),
          readSource: vi.fn().mockResolvedValue(null),
        },
      },
      {
        provide: VintedSoldItemCopyService,
        useValue: {
          read: vi.fn().mockResolvedValue({
            content: {
              ...emptyVintedListingContent(),
              title: 'Verkaufte Jacke',
              description: 'Gesicherte Beschreibung',
              priceCents: 2300,
              packageSizeId: 2,
            },
            files: [new File(['original'], 'original.jpg', { type: 'image/jpeg' })],
          }),
        },
      },
      {
        provide: VintedListingJobService,
        useValue: {
          editPlan: vi.fn(),
          readPermission: vi.fn().mockResolvedValue({ allowed: true, executionMode: 'cloud' }),
          list: vi.fn().mockResolvedValue([]),
          enqueue: vi
            .fn()
            .mockImplementation(async (current: VintedListingDraft): Promise<VintedListingJob> => ({
              ...queuedJob(current.revision),
              workspaceId: current.workspaceId,
              connectionId: current.connectionId,
              draftId: current.id,
              relistExternalId: current.relistExternalId,
            })),
        },
      },
      {
        provide: AuthService,
        useValue: {
          currentUser: signal({ id: 'user-a' }),
          session: signal({ access_token: 'fixture-token' }),
        },
      },
      { provide: WorkspaceService, useValue: { currentWorkspace: workspace } },
      {
        provide: MarketplaceAccountStore,
        useValue: {
          canManage: signal(true),
          selectedConnection: signal(null),
          connections,
          snapshot,
          readListingContent,
          cachedListingDescription: vi.fn().mockReturnValue(null),
          markBannedListingReposted: vi.fn().mockResolvedValue(undefined),
        },
      },
      {
        provide: ActivatedRoute,
        useValue: {
          paramMap: routeParams,
          queryParamMap: new BehaviorSubject(convertToParamMap(query)),
          snapshot: { paramMap: convertToParamMap({}), queryParamMap: convertToParamMap(query) },
        },
      },
      {
        provide: Router,
        useValue: {
          navigate: vi.fn().mockResolvedValue(true),
          currentNavigation: () =>
            options.template ? { extras: { info: options.template } } : null,
        },
      },
      { provide: ConfirmDialogService, useValue: { frage: vi.fn().mockResolvedValue(false) } },
      {
        provide: VintedCategoryService,
        useValue: {
          readSnapshot: vi.fn().mockResolvedValue({
            categories: [
              { id: 1223, parentId: null, title: 'Jacken', path: 'Damen > Kleidung > Jacken' },
              { id: 2738, parentId: null, title: 'Schuhe', path: 'Damen > Schuhe' },
            ],
            status: {},
          }),
        },
      },
      {
        provide: VintedFavoriteMessageApiService,
        useValue: { readListingDiscount },
      },
      {
        provide: VintedListingDraftService,
        useValue: {
          create,
          createRelisting: vi.fn(
            async (
              _workspace,
              content,
              connectionId,
              _request,
              externalId,
              favoriteDiscountPercent,
            ) => ({
              ...draft,
              content,
              connectionId,
              relistExternalId: externalId,
              favoriteDiscountPercent,
            }),
          ),
          save,
          load: vi.fn().mockResolvedValue(draft),
        },
      },
      {
        provide: VintedListingImageService,
        useValue: {
          upload: vi.fn(),
          renderDraftCrop: vi
            .fn()
            .mockResolvedValue(new File(['gerendert'], 'jacke.jpg', { type: 'image/jpeg' })),
          uploadBackgroundReplacement: vi.fn(),
          readBackgroundReplacement: vi.fn(),
          savePhotoOptions: vi.fn().mockImplementation(async (draft, photoOptions) => ({
            ...draft,
            photoOptions,
            revision: draft.revision + 1,
          })),
          previews: vi.fn().mockResolvedValue([]),
          setOrder: vi.fn().mockImplementation(async (current) => current),
        },
      },
    ],
  });
  const fixture =
    source || options.render ? TestBed.createComponent(VintedListingEditorComponent) : null;
  if (fixture && options.render) {
    const editorCategoryApi = fixture.debugElement.injector.get(VintedListingCategoryService);
    const categoryApi = TestBed.inject(VintedListingCategoryService);
    vi.spyOn(editorCategoryApi, 'readPublicationSnapshot').mockImplementation((connectionId) =>
      categoryApi.readPublicationSnapshot(connectionId),
    );
  }
  if (fixture && source) {
    fixture.componentRef.setInput('source', source);
    fixture.detectChanges();
  }
  const component =
    fixture?.componentInstance ??
    TestBed.runInInjectionContext(() => new VintedListingEditorComponent());
  return {
    component,
    fixture,
    startRelisting,
    snapshot,
    photoSources: TestBed.inject(VintedListingPhotoSourceService),
    maskService: TestBed.inject(VintedPhotoBackgroundMaskService),
    readListingContent,
    readPublication,
    readListingDiscount,
    readRelistingContent,
    create,
    save,
    workspace,
    routeParams,
    connections,
    imageApi: TestBed.inject(VintedListingImageService),
  };
}
afterEach(() => {
  TestBed.resetTestingModule();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  mockRenderVintedListingPhoto.mockReset();
  mockRenderVintedListingPhoto.mockImplementation(async () => btoa('rendered-preview'));
});

it('wartet beim Ablegen einer Kameradatei auf die Komprimierung und speichert nur die vorbereitete Datei', async () => {
  const f = setup({ workspaceId: 'workspace-a', connectionId: 'account-a' }, undefined, false, {
    render: true,
  });
  await settle();
  await publicationInput(f);
  f.component.photos.images.set([]);
  f.fixture!.detectChanges();
  let finishDecode!: (value: Partial<ImageBitmap>) => void;
  const decode = new Promise<Partial<ImageBitmap>>((resolve) => (finishDecode = resolve));
  vi.stubGlobal('createImageBitmap', () => decode);
  const canvas = vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
  const encode = vi
    .spyOn(HTMLCanvasElement.prototype, 'toBlob')
    .mockImplementation((callback) => callback(new Blob(['prepared'], { type: 'image/webp' })));
  try {
    const raw = new File([new Uint8Array(9_000_001)], 'camera.jpg', { type: 'image/jpeg' });
    const event = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: { files: [raw] } });
    const media = f.fixture!.nativeElement.querySelector('app-vinted-listing-media');
    media.querySelector('input[type=file]').dispatchEvent(event);
    f.fixture!.detectChanges();
    expect(media.querySelector('[role=status]')?.textContent).toContain('Fotos werden vorbereitet');
    expect(f.component.checks.canSave()).toBe(false);
    expect(f.component.checks.canStartPublication()).toBe(false);
    expect(await f.component.canLeave()).toBe(false);
    await f.component.drafts.save();
    expect(f.create).not.toHaveBeenCalled();
    finishDecode({ width: 4000, height: 3000, close: vi.fn() });
    await settle();
    expect(f.component.session.preparingPhotos()).toBe(false);
    expect(f.component.checks.photoSizeError()).toBeNull();
    await f.component.drafts.save();
    expect(f.imageApi.upload).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.objectContaining({ name: 'camera.webp', type: 'image/webp', size: 8 }),
      undefined,
    );
    expect(encode).toHaveBeenCalledOnce();
  } finally {
    canvas.mockRestore();
    encode.mockRestore();
  }
});

it('markiert ein zu großes Foto sofort, sperrt Publizieren und lässt Entwürfe speicherbar', async () => {
  const f = setup({ workspaceId: 'workspace-a', connectionId: 'account-a' }, undefined, false, {
    render: true,
  });
  await settle();
  await publicationInput(f);
  const normal = f.component.photos.images()[0]!;
  const tooLarge = {
    ...normal,
    key: 'too-large',
    file: new File([new Uint8Array(9_000_001)], 'gross.jpg', { type: 'image/jpeg' }),
  };
  f.component.photos.images.set([normal, tooLarge]);
  f.fixture!.detectChanges();
  const host = f.fixture!.nativeElement as HTMLElement;
  const warning = host.querySelector('#vinted-draft-photos-error');
  expect(warning?.textContent).toContain('9 MB pro Foto');
  expect(warning?.textContent).not.toContain('Foto 2');
  const media = host.querySelector('app-vinted-listing-media')!;
  expect(media.compareDocumentPosition(warning!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const tiles = media.querySelectorAll('ol[aria-label="Produktbilder"] > li');
  expect(tiles[0]?.classList.contains('outline-fb-critical')).toBe(false);
  expect(tiles[1]?.classList.contains('outline-fb-critical')).toBe(true);
  expect(host.querySelector<HTMLButtonElement>('[data-review-opener] button')?.disabled).toBe(true);
  expect(f.component.checks.canSave()).toBe(true);
  await f.component.openPublication();
  expect(f.create).not.toHaveBeenCalled();
  f.component.photos.images.set([normal]);
  f.fixture!.detectChanges();
  expect(host.querySelector('#vinted-draft-photos-error')).toBeNull();
  expect(media.querySelector('li.outline-fb-critical')).toBeNull();
  expect(host.querySelector<HTMLButtonElement>('[data-review-opener] button')?.disabled).toBe(
    false,
  );
});

it('sperrt ein Relisting bereits bei bekannter Größe des übernommenen Originalfotos', async () => {
  const f = setup({}, localRelisting(), false, { render: true });
  await settle();
  f.component.photos.images.update((images) =>
    images.map((image) => ({ ...image, originalByteSize: 9_000_001 })),
  );
  expect(f.component.checks.visibleFieldErrors()['photos']).toContain('9 MB pro Foto');
  f.fixture!.detectChanges();
  const host = f.fixture!.nativeElement as HTMLElement;
  expect(
    host.querySelector('app-vinted-listing-photo-preview .outline-fb-critical'),
  ).not.toBeNull();
  await f.component.submitRelisting();
  expect(f.startRelisting).not.toHaveBeenCalled();
});

it('berechnet die Rabattvorschau mit dem aktuellen Verkaufspreis und übernimmt den Einzelrabatt in die Veröffentlichung', async () => {
  const f = setup({ workspaceId: 'workspace-a', connectionId: 'account-a' }, undefined, false, {
    render: true,
  });
  f.readListingDiscount.mockResolvedValue({
    enabled: true,
    defaultOffer: { type: 'percentage', value: 10 },
    discountPercent: null,
  });
  await settle();
  await publicationInput(f);
  f.component.fields.form.controls.price.setValue('25');
  f.fixture?.detectChanges();
  const field = f.fixture?.debugElement.query(By.directive(VintedFavoriteDiscountFieldComponent))
    ?.componentInstance as VintedFavoriteDiscountFieldComponent;
  expect(field.preview()?.offerPriceCents).toBe(2250);
  field.control.setValue(20);
  f.component.fields.form.controls.price.setValue('30');
  f.fixture?.detectChanges();
  expect(field.preview()?.offerPriceCents).toBe(2400);
  expect(f.component.discount.favoriteDiscountPercent()).toBe(20);
  expect(f.component.checks.fieldErrors()).toEqual({});
  expect(f.component.checks.canStartPublication()).toBe(true);
  await f.component.openPublication();
  expect(f.create.mock.calls[0]?.[5]).toBe(20);
  expect(f.component.publication()?.draft.favoriteDiscountPercent).toBe(20);
  expect(f.component.publication()?.draft.content).not.toHaveProperty('favoriteDiscountPercent');
});

it('erkennt beim geplanten Relist nur Änderungen gegenüber den geladenen Fotos, Angaben und dem Termin', async () => {
  const f = setup({}, undefined, false, { render: true });
  const job = {
    ...queuedJob(1),
    relistExternalId: '98765',
    scheduledAt: '2099-11-29T12:30:00Z',
    timeZone: 'Europe/Berlin',
  };
  const jobs = TestBed.inject(VintedListingJobService);
  vi.mocked(jobs.editPlan).mockResolvedValue({
    ...job,
    state: 'paused',
    errorCode: 'editing',
  });
  const saved = {
    ...draft,
    connectionId: job.connectionId,
    relistExternalId: job.relistExternalId,
    content: { ...draft.content, title: 'Meine Jacke' },
  };
  vi.mocked(TestBed.inject(VintedListingDraftService).load).mockResolvedValue(saved);
  vi.mocked(f.imageApi.previews).mockResolvedValue([
    {
      key: '2',
      file: null,
      fileName: 'jacke.jpg',
      storagePath: 'workspace-a/1/2.jpg',
      previewUrl: 'https://images.example.test/jacke.jpg',
    },
  ]);
  vi.mocked(f.imageApi.uploadBackgroundReplacement).mockResolvedValue(
    '11111111-1111-4111-8111-111111111111',
  );
  f.fixture!.componentRef.setInput('plannedJob', job);
  await settle();

  const editor = f.component;
  const time = editor.relist.relistScheduleForm.controls.time;
  const aiPhoto = editor.fields.form.controls.aiPhoto;
  const savedTime = time.value;
  expect(editor.relist.hasPlannedRelistingChanges()).toBe(false);
  expect(editor.checks.canStartPublication()).toBe(false);
  await editor.studio.openBackgroundEditor();
  await editor.studio.acceptBackgroundReplacement(new Blob(['background'], { type: 'image/png' }));
  expect(editor.relist.hasPlannedRelistingChanges()).toBe(true);
  expect(aiPhoto.value).toBe(false);
  aiPhoto.setValue(true);
  editor.studio.removeBackgroundReplacement();
  expect(aiPhoto.value).toBe(true);
  expect(editor.relist.hasPlannedRelistingChanges()).toBe(true);
  aiPhoto.setValue(false);
  expect(editor.checks.hasUnsavedChanges()).toBe(false);
  expect(await editor.canLeave()).toBe(true);
  await editor.submitRelisting();
  expect(f.save).not.toHaveBeenCalled();
  expect(jobs.enqueue).not.toHaveBeenCalled();

  editor.fields.form.controls.title.setValue('Meine Winterjacke');
  expect(editor.relist.hasPlannedRelistingChanges()).toBe(true);
  time.setValue(savedTime === '07:28' ? '08:28' : '07:28');
  editor.fields.form.controls.title.setValue(saved.content.title);
  expect(editor.relist.hasPlannedRelistingChanges()).toBe(true);
  expect(await editor.canLeave()).toBe(false);
  time.setValue(savedTime);
  expect(editor.checks.hasUnsavedChanges()).toBe(false);
  expect(await editor.canLeave()).toBe(true);
});

it('erhält Einzelrabatt und KI-Kennzeichnung ohne Einstellungsabruf und speichert die Rückkehr zum Kontostandard', async () => {
  const f = setup();
  f.routeParams.next(convertToParamMap({ draftId: draft.id }));
  const savedDraft = {
    ...draft,
    connectionId: 'account-a',
    favoriteDiscountPercent: 15,
    content: { ...draft.content, aiPhoto: true },
  };
  vi.mocked(TestBed.inject(VintedListingDraftService).load).mockResolvedValue(savedDraft);
  f.readListingDiscount.mockRejectedValueOnce(new Error('Einstellungen nicht erreichbar'));
  await settle();
  expect(f.component.discount.favoriteDiscountAccount()).toBeNull();
  expect(f.component.discount.favoriteDiscountPercent()).toBe(15);
  expect(f.component.fields.form.controls.aiPhoto.value).toBe(true);
  f.component.fields.form.controls.title.setValue('Jacke');
  await f.component.drafts.save();
  expect(f.save).toHaveBeenLastCalledWith(savedDraft, expect.anything(), 'account-a', 15);

  f.readListingDiscount.mockResolvedValueOnce({
    enabled: true,
    defaultOffer: { type: 'amount', value: 5 },
    discountPercent: null,
  });
  await f.component.reload();
  await settle();
  expect(f.component.discount.favoriteDiscountAccount()?.defaultOffer).toEqual({
    type: 'amount',
    value: 5,
  });
  f.component.discount.changeFavoriteDiscount(Number.NaN);
  expect(f.component.checks.canSave()).toBe(false);
  await f.component.drafts.save();
  expect(f.save).toHaveBeenCalledTimes(1);
  f.component.discount.changeFavoriteDiscount(null);
  await f.component.drafts.save();
  expect(f.save).toHaveBeenLastCalledWith(savedDraft, expect.anything(), 'account-a', null);
  expect(f.component.session.draft()?.favoriteDiscountPercent).toBeNull();
});

it('blendet den Einzelrabatt beim Kontowechsel sofort aus und verwirft verspätete Einstellungen', async () => {
  const f = setup({ workspaceId: 'workspace-a', connectionId: 'account-a' });
  f.connections.set([account, { ...account, connectionId: 'account-b' }]);
  let finishFirstAccount:
    ((settings: Awaited<ReturnType<typeof f.readListingDiscount>>) => void) | undefined;
  f.readListingDiscount.mockReturnValueOnce(
    new Promise((resolve) => {
      finishFirstAccount = resolve;
    }),
  );
  await settle();
  expect(f.readListingDiscount.mock.calls[0][0].connectionId).toBe('account-a');
  f.component.fields.form.controls.connectionId.setValue('account-b');
  await settle();
  finishFirstAccount?.({
    enabled: true,
    defaultOffer: { type: 'percentage', value: 35 },
    discountPercent: null,
  });
  await settle();
  expect(f.readListingDiscount.mock.calls[1][0].connectionId).toBe('account-b');
  expect(f.component.discount.favoriteDiscountAccount()).toBeNull();
});

it('öffnet einen Verkauf als vollständig bearbeitbares neues Inserat und speichert ohne Quellverknüpfung', async () => {
  const f = setup({
    workspaceId: 'workspace-a',
    connectionId: 'account-a',
    copySaleId: 'sale-a',
    copyItemId: '123',
  });
  vi.mocked(TestBed.inject(VintedSoldItemCopyService).read).mockResolvedValue({
    content: {
      ...emptyVintedListingContent(),
      aiPhoto: true,
      title: 'Verkaufte Jacke',
      description: 'Gesicherte Beschreibung',
      priceCents: 2300,
      packageSizeId: 2,
    },
    files: [new File(['original'], 'original.jpg', { type: 'image/jpeg' })],
  });
  await settle();
  expect(f.component.session.loadError()).toBeNull();
  expect(f.component.session.relisting()).toBe(false);
  expect(f.component.fields.form.controls.title.value).toBe('Verkaufte Jacke');
  expect(f.component.fields.form.controls.description.value).toBe('Gesicherte Beschreibung');
  expect(f.component.fields.content().packageSizeId).toBe(2);
  expect(f.component.fields.form.controls.aiPhoto.value).toBe(false);
  expect(f.component.photos.images()[0].storagePath).toBeNull();
  expect(await f.component.photos.images()[0].file!.text()).toBe('original');
  f.component.fields.form.controls.title.setValue('Neue unabhängige Anzeige');
  f.component.fields.form.controls.description.setValue('Geänderte Beschreibung');
  f.component.fields.form.controls.price.setValue('29');
  await f.component.drafts.save();
  expect(f.create).toHaveBeenCalledWith(
    'workspace-a',
    expect.objectContaining({
      title: 'Neue unabhängige Anzeige',
      description: 'Geänderte Beschreibung',
      priceCents: 2900,
      packageSizeId: 2,
      aiPhoto: false,
    }),
    'account-a',
    expect.any(String),
    undefined,
    undefined,
  );
  expect(TestBed.inject(VintedListingDraftService).createRelisting).not.toHaveBeenCalled();
  expect(f.imageApi.upload).toHaveBeenCalledWith(expect.anything(), expect.any(File), undefined);
  expect(f.readListingContent).not.toHaveBeenCalled();
  expect(f.startRelisting).not.toHaveBeenCalled();
});

it('zeigt Angaben und Fotoauswahl auch bei fehlenden Verkaufsfotos und speichert einen unabhängigen Entwurf', async () => {
  const f = setup({
    workspaceId: 'workspace-a',
    connectionId: 'account-a',
    copySaleId: 'sale-a',
    copyItemId: '123',
  });
  vi.mocked(TestBed.inject(VintedSoldItemCopyService).read).mockResolvedValue({
    content: { ...emptyVintedListingContent(), title: 'Alter Verkauf', priceCents: 1200 },
    files: [],
    photoError: 'Die Fotos sind nicht mehr verfügbar. Füge die Fotos hinzu.',
  });
  await settle();
  expect(f.component.session.loadError()).toBeNull();
  expect(f.component.fields.form.controls.title.value).toBe('Alter Verkauf');
  expect(f.component.session.copyPhotoError()).toContain('Fotos');
  expect(f.component.checks.canSave()).toBe(true);
  await f.component.drafts.save();
  expect(f.create).toHaveBeenCalled();
  expect(TestBed.inject(VintedListingDraftService).createRelisting).not.toHaveBeenCalled();
});

it('übernimmt einen Verkaufsabruf nach einem Arbeitsbereichswechsel nicht mehr', async () => {
  const f = setup({
    workspaceId: 'workspace-a',
    connectionId: 'account-a',
    copySaleId: 'sale-a',
    copyItemId: '123',
  });
  let finish!: (value: {
    content: ReturnType<typeof emptyVintedListingContent>;
    files: File[];
  }) => void;
  vi.mocked(TestBed.inject(VintedSoldItemCopyService).read).mockReturnValue(
    new Promise((resolve) => (finish = resolve)),
  );
  await settle();
  f.workspace.set({ id: 'workspace-b', archived_at: null });
  await settle();
  finish({
    content: { ...emptyVintedListingContent(), title: 'Alter Verkauf' },
    files: [new File(['old'], 'old.jpg', { type: 'image/jpeg' })],
  });
  await settle();
  expect(f.component.fields.form.controls.title.value).toBe('');
  expect(f.component.photos.images()).toEqual([]);
  expect(f.create).not.toHaveBeenCalled();
});

it('blockiert das Kopieren eines Verkaufs aus einem anderen Arbeitsbereich', async () => {
  const f = setup({
    workspaceId: 'workspace-b',
    connectionId: 'account-a',
    copySaleId: 'sale-a',
    copyItemId: '123',
  });
  await settle();
  expect(f.component.session.loadError()).toContain('Vinted-Konto');
  expect(TestBed.inject(VintedSoldItemCopyService).read).not.toHaveBeenCalled();
  expect(f.component.checks.canSave()).toBe(false);
});

function localRelisting(
  description: string | null = 'Lokal gespeicherter Text',
): VintedListingEditorSource {
  const entry = parseMarketplacePage(
    {
      items: [
        {
          workspaceId: 'workspace-a',
          connectionId: 'account-a',
          id: 'local-item',
          externalId: '98765',
          title: 'Lokal gespeicherter Titel',
          text: description,
          textState: description === null ? 'not_loaded' : 'loaded',
          price: 39.9,
          currency: 'EUR',
          imageUrl: 'https://images.example.test/original.jpg',
          imageUrls: ['https://images.example.test/original.jpg'],
        },
      ],
      total: 1,
      nextCursor: null,
    },
    { workspaceId: 'workspace-a', connectionId: 'account-a' },
  ).items[0];
  return { entry, mode: 'relist' };
}

function templateQuery(entry: MarketplaceEntry) {
  return {
    workspaceId: entry.workspaceId,
    connectionId: entry.connectionId,
    templateListingId: entry.id,
  };
}

function relistQuery(entry: MarketplaceEntry) {
  return { ...templateQuery(entry), mode: 'relist' };
}

it('befüllt die Erstellseite aus der Lesekopie und übernimmt das Foto erst beim Speichern', async () => {
  const entry = {
    ...localRelisting().entry,
    listingContent: { ...listingCurrentContentFixture().content, aiPhoto: true },
  };
  const f = setup(templateQuery(entry), undefined, false, {
    template: new VintedListingTemplateNavigation(entry, 'user-a'),
  });
  await settle();
  expect(f.component.session.loading()).toBe(false);
  expect(f.component.session.loadError()).toBeNull();
  expect(f.component.fields.form.controls.title.value).toBe(entry.title);
  expect(f.component.fields.form.controls.description.value).toBe(entry.text);
  expect(f.component.fields.form.controls.categoryId.value).toBe(
    String(entry.listingContent.categoryId),
  );
  expect(f.component.fields.form.controls.aiPhoto.value).toBe(false);
  expect(f.component.photos.images()[0]).toMatchObject({ previewUrl: entry.imageUrl, file: null });
  expect(f.readListingContent).not.toHaveBeenCalled();
  expect(f.readPublication).not.toHaveBeenCalled();
  expect(f.photoSources.read).not.toHaveBeenCalled();
  expect(f.create).not.toHaveBeenCalled();
  vi.mocked(f.imageApi.upload).mockImplementationOnce(async (draft, file) => ({
    ...draft,
    images: [
      {
        id: '2',
        storagePath: 'workspace-a/1/2.jpg',
        fileName: file.name,
        byteSize: file.size,
        mimeType: 'image/jpeg',
      },
    ],
  }));
  await f.component.drafts.save();
  expect(f.photoSources.read).toHaveBeenCalledExactlyOnceWith(entry.imageUrl, {
    workspaceId: entry.workspaceId,
    connectionId: entry.connectionId,
    entryId: entry.id,
  });
  expect(f.imageApi.upload).toHaveBeenCalledOnce();
  expect(f.component.photos.images()[0]).toMatchObject({
    key: '2',
    storagePath: 'workspace-a/1/2.jpg',
  });
  expect(f.component.session.error()).toBeNull();
  expect(f.component.checks.hasUnsavedChanges()).toBe(false);
});

function activeTemplate() {
  return {
    ...localRelisting().entry,
    publicationState: 'active' as const,
    listingContent: listingCurrentContentFixture().content,
  };
}

function acceptUploads(f: ReturnType<typeof setup>) {
  vi.mocked(f.imageApi.upload).mockImplementation(async (draft) => draft);
}

it('stellt im Konto des bisherigen Inserats neu ein und löscht dieses immer', async () => {
  const entry = activeTemplate();
  const f = setup(relistQuery(entry), undefined, false, {
    template: new VintedListingTemplateNavigation(entry, 'user-a'),
  });
  f.connections.set([account, { ...account, connectionId: 'account-b' }]);
  await settle();
  acceptUploads(f);
  expect(f.component.session.pageTitle()).toBe('Inserat neu einstellen');
  expect(f.component.fields.accountOptions().map((option) => option.value)).toEqual(['account-a']);
  f.component.relist.repostDelayMinutes.set(2);
  expect(f.component.relist.relistDelaySeconds()).toBe(120);
  await f.component.drafts.save();
  const createRelisting = TestBed.inject(VintedListingDraftService).createRelisting;
  expect(createRelisting).toHaveBeenCalledWith(
    'workspace-a',
    expect.anything(),
    'account-a',
    expect.any(String),
    entry.externalId,
    undefined,
  );
  expect(f.create).not.toHaveBeenCalled();
});

it('öffnet ein nicht mehr aktives Inserat nicht zum Neu-Einstellen, statt es unbemerkt zu verdoppeln', async () => {
  const entry = { ...activeTemplate(), publicationState: 'reserved' as const };
  const f = setup(relistQuery(entry), undefined, false, {
    template: new VintedListingTemplateNavigation(entry, 'user-a'),
  });
  await settle();
  expect(f.component.session.loadError()).toContain('lässt sich nicht neu einstellen');
  await f.component.drafts.save();
  expect(f.create).not.toHaveBeenCalled();
  expect(TestBed.inject(VintedListingDraftService).createRelisting).not.toHaveBeenCalled();
});

it('legt aus einem Inserat einen unabhängigen Entwurf an, ohne das bisherige zu löschen', async () => {
  const entry = activeTemplate();
  const f = setup(templateQuery(entry), undefined, false, {
    template: new VintedListingTemplateNavigation(entry, 'user-a'),
  });
  await settle();
  acceptUploads(f);
  expect(f.component.session.pageTitle()).toBe('Entwurf aus Inserat erstellen');
  f.component.relist.repostDelayMinutes.set(2);
  expect(f.component.relist.relistDelaySeconds()).toBe(0);
  await f.component.drafts.save();
  expect(f.create).toHaveBeenCalled();
  expect(TestBed.inject(VintedListingDraftService).createRelisting).not.toHaveBeenCalled();
});

it('legt den Entwurf aus einem Inserat auch für ein anderes Konto an', async () => {
  const entry = activeTemplate();
  const f = setup(templateQuery(entry), undefined, false, {
    template: new VintedListingTemplateNavigation(entry, 'user-a'),
  });
  f.connections.set([account, { ...account, connectionId: 'account-b' }]);
  await settle();
  acceptUploads(f);
  f.component.fields.form.controls.connectionId.setValue('account-b');
  await settle();
  await f.component.drafts.save();
  expect(f.create).toHaveBeenCalledWith(
    'workspace-a',
    expect.anything(),
    'account-b',
    expect.any(String),
    undefined,
    undefined,
  );
  expect(TestBed.inject(VintedListingDraftService).createRelisting).not.toHaveBeenCalled();
});

it('blendet das Inserat eines gesperrten Kontos nach dem Neu-Einstellen in einem anderen Konto aus', async () => {
  const entry = activeTemplate();
  const f = setup(templateQuery(entry), undefined, false, {
    template: new VintedListingTemplateNavigation(entry, 'user-a'),
  });
  const bannedAccount = { ...account, accountBanned: true };
  f.connections.set([bannedAccount, { ...account, connectionId: 'account-b' }]);
  await settle();
  await publicationInput(f);
  f.component.fields.form.controls.connectionId.setValue('account-b');
  await settle();
  await f.component.openPublication();
  expect(f.component.publication()?.draft.connectionId).toBe('account-b');
  f.component.publicationAccepted({
    ...queuedJob(f.component.session.draft()!.revision),
    connectionId: 'account-b',
  });
  expect(TestBed.inject(MarketplaceAccountStore).markBannedListingReposted).toHaveBeenCalledWith(
    entry,
  );
});

it('liefert beim Neuladen die Vorlage aus dem gespeicherten Inserat ohne Anbieterabruf', async () => {
  const entry = localRelisting().entry;
  const f = setup(templateQuery(entry), undefined, false, { storedListing: entry });
  await settle();
  expect(f.readPublication).toHaveBeenCalledExactlyOnceWith(
    { workspaceId: entry.workspaceId, connectionId: entry.connectionId },
    entry.id,
  );
  expect(f.readListingContent).not.toHaveBeenCalled();
  expect(f.component.fields.form.controls.title.value).toBe(entry.title);
  expect(f.component.photos.images()[0].previewUrl).toBe(entry.imageUrl);
});

it('übernimmt bei bestätigter Bilderliste ohne eigenen Originalsatz beide Anbieterfotos', async () => {
  const entry = {
    ...localRelisting().entry,
    listingPhotosEdited: true,
    imageUrls: ['https://images1.vinted.net/first.jpg', 'https://images2.vinted.net/second.jpg'],
    listingContent: listingCurrentContentFixture().content,
  };
  const f = setup(templateQuery(entry), undefined, false, {
    template: new VintedListingTemplateNavigation(entry, 'user-a'),
  });
  await settle();
  expect(f.component.photos.images().map((image) => image.previewUrl)).toEqual(entry.imageUrls);
  expect(f.component.fields.categorySchema()).not.toBeNull();
  expect(
    f.component.checks.listingHealth().items.find((item) => item.id === 'photos-required'),
  ).toMatchObject({
    severity: 'done',
    detail: '2 Fotos hinzugefügt.',
  });
  await f.component.photos.readTemplatePhoto(f.component.photos.images()[1]);
  expect(f.photoSources.read).toHaveBeenCalledWith(entry.imageUrls[1], {
    workspaceId: entry.workspaceId,
    connectionId: entry.connectionId,
    entryId: entry.id,
  });
});

it('behält bei einem Lesefehler für bekannte Originale die Anbieterbilder aus der Vorlage heraus', async () => {
  const entry = { ...localRelisting().entry, listingPhotosEdited: true };
  const f = setup(templateQuery(entry), undefined, false, { storedListing: entry });
  vi.mocked(TestBed.inject(VintedListingOriginalPhotoService).readSource).mockRejectedValueOnce(
    new Error('Speicher nicht erreichbar'),
  );
  await settle();
  expect(f.component.photos.images()).toEqual([]);
  expect(f.component.session.preparingTemplatePhotos()).toBe(false);
});

it('zeigt den Text sofort und übernimmt nachgeladene Originale bei bearbeiteten Bildern', async () => {
  const entry = { ...localRelisting().entry, listingPhotosEdited: true };
  const f = setup(templateQuery(entry), undefined, false, {
    template: new VintedListingTemplateNavigation(entry, 'user-a'),
  });
  let resolveSource!: (value: VintedListingDraft) => void;
  const source = new Promise<VintedListingDraft>((resolve) => {
    resolveSource = resolve;
  });
  vi.mocked(TestBed.inject(VintedListingOriginalPhotoService).readSource).mockReturnValueOnce(
    source,
  );
  vi.mocked(f.imageApi.previews).mockResolvedValueOnce([
    {
      key: '1',
      storagePath: 'original.jpg',
      previewUrl: 'https://storage.example.test/original.jpg',
      fileName: 'Kamera.jpg',
      file: null,
    },
  ]);
  await settle();
  expect(f.component.session.loading()).toBe(false);
  expect(f.component.session.preparingTemplatePhotos()).toBe(true);
  expect(f.component.fields.form.controls.title.value).toBe(entry.title);
  f.component.fields.form.controls.title.setValue('Mein neuer Titel');
  expect(f.component.photos.images()).toEqual([]);
  resolveSource(draft);
  await settle();
  expect(f.component.fields.form.controls.title.value).toBe('Mein neuer Titel');
  expect(f.component.photos.images()[0]).toMatchObject({
    fileName: 'Kamera.jpg',
    storagePath: null,
  });
  expect(f.photoSources.read).not.toHaveBeenCalled();
});

it('erneuert signierte Originalfotos aus dem Kleiderschrank beim Öffnen der Vorlage', async () => {
  const entry = {
    ...localRelisting().entry,
    providerImageUrls: ['https://images1.vinted.net/source.jpg'],
    imageUrls: ['https://storage.example.test/expired.jpg'],
  };
  const f = setup(templateQuery(entry), undefined, false, {
    template: new VintedListingTemplateNavigation(entry, 'user-a'),
  });
  vi.mocked(TestBed.inject(VintedListingOriginalPhotoService).readSource).mockResolvedValueOnce(
    draft,
  );
  vi.mocked(f.imageApi.previews).mockResolvedValueOnce([
    {
      key: '1',
      storagePath: 'original.jpg',
      previewUrl: 'https://storage.example.test/fresh.jpg',
      fileName: 'Kamera.jpg',
      file: null,
    },
  ]);
  await settle();
  expect(f.component.photos.images().map((image) => image.previewUrl)).toEqual([
    'https://storage.example.test/fresh.jpg',
  ]);
});

it('ergänzt aus einem gespeicherten Originalentwurf fehlende Details der ersten Lesekopie', async () => {
  const entry = localRelisting().entry;
  const f = setup(templateQuery(entry), undefined, false, {
    template: new VintedListingTemplateNavigation(entry, 'user-a'),
  });
  const content = listingCurrentContentFixture().content;
  vi.mocked(TestBed.inject(VintedListingOriginalPhotoService).readSource).mockResolvedValueOnce({
    ...draft,
    content,
  });
  vi.mocked(f.imageApi.previews).mockResolvedValueOnce([
    {
      key: '1',
      storagePath: 'original.jpg',
      previewUrl: 'https://storage.example.test/original.jpg',
      fileName: 'Kamera.jpg',
      file: null,
    },
  ]);
  await settle();
  expect(f.component.fields.form.controls.title.value).toBe(entry.title);
  expect(f.component.fields.form.controls.categoryId.value).toBe(String(content.categoryId));
  expect(f.component.photos.images()[0]).toMatchObject({
    fileName: 'Kamera.jpg',
    storagePath: null,
  });
  expect(f.photoSources.read).not.toHaveBeenCalled();
});

describe('Relisten aus der lokalen Lesekopie', () => {
  it.each(['unberührt', 'geleert', 'bearbeitet'])(
    'übernimmt nachträglich gespeicherten Text ausschließlich in eine unberührte unbekannte Beschreibung: %s',
    async (state) => {
      const source = localRelisting(null);
      const f = setup({}, source);
      await settle();
      f.component.fields.form.controls.title.setValue('Mein Titel bleibt');
      if (state === 'geleert') f.component.fields.form.controls.description.markAsDirty();
      if (state === 'bearbeitet')
        f.component.fields.form.controls.description.setValue('Mein Text bleibt');
      const emptyPage = { items: [], total: 0, nextCursor: null };
      f.snapshot.set({
        workspaceId: source.entry.workspaceId,
        connectionId: source.entry.connectionId,
        profile: null,
        publications: {
          items: [
            { ...source.entry, text: 'Text aus dem Hintergrundabgleich', textState: 'loaded' },
          ],
          total: 1,
          nextCursor: null,
        },
        conversations: emptyPage,
        sales: emptyPage,
        activity: emptyPage,
      });
      await settle();
      expect(f.component.fields.form.controls.description.value).toBe(
        state === 'unberührt'
          ? 'Text aus dem Hintergrundabgleich'
          : state === 'geleert'
            ? ''
            : 'Mein Text bleibt',
      );
      expect(f.component.fields.form.controls.title.value).toBe('Mein Titel bleibt');
      expect(f.readListingContent).not.toHaveBeenCalled();
      if (state === 'unberührt') {
        await f.component.submitRelisting();
        expect(f.startRelisting).toHaveBeenCalledWith(
          expect.objectContaining({
            descriptionKnown: true,
            description: 'Text aus dem Hintergrundabgleich',
          }),
        );
      }
    },
  );
  it('öffnet auch bei nicht erreichbarem Anbieter sofort mit lokalen Texten und Fotos, ohne Abruf oder Prüfung', async () => {
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    const f = setup({}, localRelisting());
    await settle();
    f.fixture!.detectChanges();
    expect(f.component.session.loading()).toBe(false);
    expect(f.component.session.loadError()).toBeNull();
    expect(f.component.fields.form.controls.title.value).toBe('Lokal gespeicherter Titel');
    expect(f.component.fields.form.controls.description.value).toBe('Lokal gespeicherter Text');
    expect(f.component.photos.images()[0]).toMatchObject({
      file: null,
      previewUrl: 'https://images.example.test/original.jpg',
    });
    expect(f.readListingContent).not.toHaveBeenCalled();
    expect(TestBed.inject(VintedListingOriginalPhotoService).read).not.toHaveBeenCalled();
    expect(
      TestBed.inject(VintedListingCategoryService).readPublicationSnapshot,
    ).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    expect(f.create).not.toHaveBeenCalled();
    expect(f.save).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'verwendet nach einer Galerieänderung die Originalreihenfolge, falls Originale gespeichert sind: %s',
    async (hasOriginals) => {
      const base = localRelisting();
      const providerPhoto = 'https://images1.vinted.net/remaining.jpg';
      const originalPhotos = [
        'https://storage.example.test/original-a.jpg',
        'https://storage.example.test/original-b.webp',
      ];
      const f = setup(
        {},
        {
          ...base,
          entry: {
            ...base.entry,
            listingPhotosEdited: true,
            imageUrl: providerPhoto,
            imageUrls: [providerPhoto],
          },
        },
        false,
        {
          originalPhotos: hasOriginals
            ? originalPhotos.map((previewUrl, index) => ({
                key: String(index + 1),
                storagePath: `originals/${index + 1}.jpg`,
                fileName: index === 1 ? 'original-2.webp' : 'original-1.jpg',
                previewUrl,
                file: null,
              }))
            : null,
        },
      );
      await settle();
      expect(TestBed.inject(VintedListingOriginalPhotoService).read).toHaveBeenCalledWith(
        { workspaceId: 'workspace-a', connectionId: 'account-a' },
        '98765',
        true,
      );
      expect(f.component.photos.images().map(({ previewUrl }) => previewUrl)).toEqual(
        hasOriginals ? originalPhotos : [providerPhoto],
      );
      const source = new Blob(['original'], { type: hasOriginals ? 'image/webp' : 'image/jpeg' });
      vi.mocked(f.photoSources.read).mockResolvedValueOnce(source);
      if (hasOriginals) f.component.studio.selectRelistPhoto(1);
      await f.component.studio.openBackgroundEditor();
      expect(f.photoSources.read).toHaveBeenCalledWith(
        hasOriginals ? originalPhotos[1] : providerPhoto,
        { workspaceId: 'workspace-a', connectionId: 'account-a', entryId: base.entry.id },
      );
      expect(f.component.studio.backgroundEditor()?.photoLabel).toBe(
        hasOriginals ? 'Foto 2' : 'Titelbild',
      );
      expect(f.component.studio.backgroundEditor()?.source).toBe(source);
      expect(f.readListingContent).not.toHaveBeenCalled();
    },
  );

  it('behält das gewählte Titelbild und ersetzt die Serienfotos direkt im Entwurf', async () => {
    const source = localRelisting();
    const imageUrls = ['titel', 'ruecken', 'etikett'].map(
      (name) => `https://images.example.test/${name}.jpg`,
    );
    const f = setup({}, { ...source, entry: { ...source.entry, imageUrls } });
    await settle();
    const originals = f.component.photos.images();
    const [titleKey, backKey, labelKey] = originals.map((image) => image.key);
    const titleId = '11111111-1111-4111-8111-111111111111';
    const previous = { [titleKey!]: titleId, [labelKey!]: 'existing-detail' };
    f.component.photos.photoBackgroundReplacements.set(previous);
    const title = new Blob(['accepted title'], { type: 'image/png' });
    vi.mocked(f.imageApi.readBackgroundReplacement).mockResolvedValue(title);
    vi.mocked(f.photoSources.read).mockImplementation(async (photo) => new Blob([photo]));
    f.component.studio.selectRelistPhoto(1);
    await f.component.studio.openBackgroundEditor();
    const dialog = f.component.studio.backgroundEditor()!;
    expect(await dialog.loadTitleReplacement!()).toBe(title);
    expect(f.imageApi.readBackgroundReplacement).toHaveBeenCalledExactlyOnceWith(
      source.entry.workspaceId,
      titleId,
    );
    const details = await Promise.all(
      dialog.seriesPhotos.slice(1).map(async (photo) => ({
        key: photo.key,
        source: await photo.loadOriginal(),
        file: new Blob([photo.key], { type: 'image/png' }),
      })),
    );
    expect(await Promise.all(details.map((detail) => detail.source.text()))).toEqual(
      imageUrls.slice(1),
    );

    await f.component.studio.acceptBackgroundSeries(details);
    expect(f.imageApi.uploadBackgroundReplacement).not.toHaveBeenCalled();
    expect(f.component.photos.photoBackgroundReplacements()).toEqual({
      [titleKey!]: titleId,
    });
    expect(f.component.photos.images()[0]).toBe(originals[0]);
    expect(f.component.photos.images()[1]?.key).toBe(backKey);
    expect(f.component.photos.images()[2]?.key).toBe(labelKey);
    expect(await f.component.photos.images()[1]?.file?.text()).toBe(backKey);
    expect(await f.component.photos.images()[2]?.file?.text()).toBe(labelKey);
    expect(f.component.photos.directBackgroundOriginals()[backKey!]).toBe(originals[1]);
    expect(f.component.photos.directBackgroundOriginals()[labelKey!]).toBe(originals[2]);
    expect(f.component.studio.backgroundEditor()).toBeNull();
  });

  it('schließt KI-Tragebilder aus Hintergrundserien aus', async () => {
    const source = localRelisting();
    const imageUrls = ['vorderseite', 'etikett'].map(
      (name) => `https://images.example.test/${name}.jpg`,
    );
    const f = setup({}, { ...source, entry: { ...source.entry, imageUrls } });
    await settle();
    const originals = f.component.photos.images();
    const tryon = new File(['KI-Tragebild'], 'tragebild-1796724000000.png', { type: 'image/png' });
    f.component.studio.addStudioPhoto(tryon);
    const added = f.component.photos.images()[2]!;
    f.component.photos.images.set([added, ...originals]);
    f.component.studio.selectRelistPhoto(1);
    f.component.photos.photoBackgroundReplacements.set({
      [added.key]: 'vorhandener-tragebild-hintergrund',
    });
    vi.mocked(f.photoSources.read).mockImplementation(async (photo) => new Blob([photo]));
    await f.component.studio.openBackgroundEditor();

    const dialog = f.component.studio.backgroundEditor()!;
    expect(dialog.photoLabel).toBe('Foto 2');
    expect(dialog.seriesPhotos.map(({ key, label }) => ({ key, label }))).toEqual([
      { key: originals[0]!.key, label: 'Foto 2' },
      { key: originals[1]!.key, label: 'Foto 3' },
    ]);
    expect(dialog.loadTitleReplacement).toBeUndefined();
    await Promise.all(dialog.seriesPhotos.map((photo) => photo.loadOriginal()));
    expect(vi.mocked(f.photoSources.read).mock.calls.map(([photo]) => photo)).toEqual(imageUrls);

    expect(f.component.photos.images()[0]).toBe(added);
  });

  it('übernimmt die Fotostudio-Reihenfolge und behält das ausgewählte Original und seine Änderungen', async () => {
    const source = localRelisting();
    const imageUrls = ['vorderseite', 'etikett'].map(
      (name) => `https://images.example.test/${name}.jpg`,
    );
    const f = setup({}, { ...source, entry: { ...source.entry, imageUrls } });
    await settle();
    const [first, second] = f.component.photos.images();
    f.component.session.dirty.set(false);
    f.component.photos.photoBackgroundReplacements.set({ [first!.key]: 'hintergrund-vorne' });

    f.component.studio.openPhotoStudio();
    f.component.studio.reorderStudioPhotos({ photoKey: second!.key, offset: -1 });

    expect(f.component.photos.images()).toEqual([second, first]);
    expect(f.component.photos.selectedPhoto()).toBe(first);
    expect(f.component.photos.selectedPhotoIndex()).toBe(1);
    expect(f.component.session.dirty()).toBe(true);
    expect(f.component.photos.photoOptions().backgroundReplacements?.[first!.key]).toBe(
      'hintergrund-vorne',
    );
  });

  it('unterstützt globale und fotoindividuelle Bildbearbeitungen, 90°-Drehung, Spiegeln und gezieltes Zurücksetzen', async () => {
    const baseSource = localRelisting();
    const f = setup(
      {},
      {
        ...baseSource,
        entry: {
          ...baseSource.entry,
          imageUrls: [
            'https://images.example.test/photo-1.jpg',
            'https://images.example.test/photo-2.jpg',
          ],
        },
      },
    );
    await settle();
    expect(f.component.photos.images()).toHaveLength(2);
    const key1 = f.component.photos.images()[0]!.key;
    const key2 = f.component.photos.images()[1]!.key;

    f.component.studio.onPhotoSlider('exposure', '15');
    f.component.studio.onPhotoSlider('warmth', '-10');
    expect(f.component.photos.photoOptions().adjustments).toEqual({
      exposure: 15,
      contrast: 0,
      warmth: -10,
      saturation: 0,
      sharpness: 0,
      denoise: 0,
      straighten: 0,
      flipX: false,
    });

    f.component.studio.selectRelistPhoto(1);
    f.component.studio.setPhotoEditTarget('current');
    f.component.studio.onPhotoSlider('contrast', '20');
    f.component.studio.togglePhotoFlipX();
    f.component.studio.rotateSelectedPhoto90();

    expect(f.component.photos.photoOptions().photoAdjustments?.[key2]).toEqual({
      exposure: 15,
      contrast: 20,
      warmth: -10,
      saturation: 0,
      sharpness: 0,
      denoise: 0,
      straighten: 0,
      flipX: true,
    });
    expect(f.component.photos.photoOptions().crops[key2]).toEqual({
      x: 0,
      y: 0,
      width: 1,
      height: 1,
      rotation: 90,
    });

    f.component.studio.resetPhotoEdits();
    expect(f.component.photos.photoOptions().photoAdjustments).toBeUndefined();
    expect(f.component.photos.photoOptions().crops[key2]).toBeUndefined();
    expect(f.component.photos.photoOptions().adjustments?.exposure).toBe(15);

    f.component.studio.onPhotoSlider('sharpness', '40');
    await f.component.submitRelisting();
    expect(f.startRelisting).toHaveBeenCalledWith(
      expect.objectContaining({
        photoKeys: [key1, key2],
        photoOptions: expect.objectContaining({
          adjustments: expect.objectContaining({ exposure: 15, warmth: -10 }),
          photoAdjustments: {
            [key2]: expect.objectContaining({ exposure: 15, warmth: -10, sharpness: 40 }),
          },
        }),
      }),
    );
  });

  it('wendet bisherige Fotoeffekte nur auf Fotos ohne KI-Ersatz an', async () => {
    const source = localRelisting();
    const f = setup(
      {},
      {
        ...source,
        entry: {
          ...source.entry,
          imageUrls: [
            'https://images.example.test/photo-1.jpg',
            'https://images.example.test/photo-2.jpg',
          ],
        },
      },
    );
    await settle();
    const [first] = f.component.photos.images();
    f.component.studio.setPhotoEditTarget('current');
    f.component.studio.rotateSelectedPhoto90();
    f.component.photos.photoBackgroundReplacements.set({
      [first!.key]: '11111111-1111-4111-8111-111111111111',
    });
    expect(f.component.photos.canAdjustSelectedPhoto()).toBe(false);
    expect(f.component.photos.hasPhotosWithoutBackgroundReplacement()).toBe(true);
    f.component.studio.rotateSelectedPhoto90();
    f.component.studio.onPhotoSlider('contrast', '20');
    expect(f.component.photos.photoOptions().crops[first!.key]?.rotation).toBe(90);
    expect(f.component.photos.photoOptions().photoAdjustments).toBeUndefined();
    f.component.studio.removeBackgroundReplacement();
    expect(f.component.photos.canAdjustSelectedPhoto()).toBe(true);
    f.component.studio.onPhotoSlider('contrast', '20');
    expect(f.component.photos.photoOptions().photoAdjustments?.[first!.key]?.contrast).toBe(20);
    expect(f.component.photos.photoOptions().crops[first!.key]?.rotation).toBe(90);
  });

  it('steuert Bildregler per Mausrad, unterstützt Shift-Grobschritt und setzt einzelne Regler zurück', async () => {
    const f = setup({}, localRelisting());
    await settle();

    const makeWheel = (init: WheelEventInit = {}) => {
      const event = new WheelEvent('wheel', { cancelable: true, ...init });
      vi.spyOn(event, 'preventDefault');
      return event;
    };

    const up = makeWheel({ deltaY: -120 });
    f.component.studio.onPhotoSliderWheel('exposure', up);
    expect(up.preventDefault).toHaveBeenCalledOnce();
    expect(f.component.photos.photoAdjustments().exposure).toBe(1);

    // Feine Trackpad-Deltas unterhalb der Schwelle werden akkumuliert.
    f.component.studio.onPhotoSliderWheel('exposure', makeWheel({ deltaY: -20 }));
    expect(f.component.photos.photoAdjustments().exposure).toBe(1);
    f.component.studio.onPhotoSliderWheel('exposure', makeWheel({ deltaY: -25 }));
    expect(f.component.photos.photoAdjustments().exposure).toBe(2);

    // Shift+Mausrad (unter Windows oft als deltaX geliefert) nutzt 5-fachen Schritt und klemmt sauber.
    f.component.studio.onPhotoSliderWheel(
      'straighten',
      makeWheel({ deltaX: -120, shiftKey: true }),
    );
    expect(f.component.photos.photoAdjustments().straighten).toBe(2.5);
    f.component.studio.onPhotoSlider('exposure', '48');
    f.component.studio.onPhotoSliderWheel('exposure', makeWheel({ deltaY: -120, shiftKey: true }));
    expect(f.component.photos.photoAdjustments().exposure).toBe(50);

    // Einzelreset setzt nur den betroffenen Regler zurück.
    f.component.studio.resetSinglePhotoSlider('exposure');
    expect(f.component.photos.photoAdjustments().exposure).toBe(0);
    expect(f.component.photos.photoAdjustments().straighten).toBe(2.5);

    // Vergleichsregler reagiert ebenfalls per Mausrad.
    const preview = f.fixture!.debugElement.query(By.directive(VintedListingPhotoPreviewComponent))
      .componentInstance as VintedListingPhotoPreviewComponent;
    const compareWheel = makeWheel({ deltaY: -120, shiftKey: true });
    preview.onCompareSliderWheel(compareWheel);
    expect(compareWheel.preventDefault).toHaveBeenCalledOnce();
    expect(preview.compareSplit()).toBe(60);

    // Während des Speicherns sind Rad- und Reset-Aktionen gesperrt.
    f.component.session.saving.set(true);
    f.component.studio.onPhotoSliderWheel('straighten', makeWheel({ deltaY: 120 }));
    f.component.studio.resetSinglePhotoSlider('straighten');
    expect(f.component.photos.photoAdjustments().straighten).toBe(2.5);
  });

  it('behält bei Slider-Bewegungen die sichtbare Vorschau ohne Modalsprung und bündelt Neuberechnungen', async () => {
    vi.useFakeTimers();
    let resolveRender!: (value: string) => void;
    mockRenderVintedListingPhoto.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolveRender = resolve;
        }),
    );

    const f = setup({}, localRelisting());
    await settle();
    const previewDebug = f.fixture!.debugElement.query(
      By.directive(VintedListingPhotoPreviewComponent),
    );
    const preview = previewDebug.componentInstance as VintedListingPhotoPreviewComponent;
    const hostEl = f.fixture!.nativeElement as HTMLElement;

    expect(preview.preview()).toBe('https://images.example.test/original.jpg');
    expect(hostEl.querySelector('app-vinted-listing-photo-preview img')).not.toBeNull();

    // Schnelle aufeinanderfolgende Reglerbewegungen dürfen die Vorschau nicht auf null leeren
    // und starten das Rendering erst nach der 50-ms-Entprellung gebündelt.
    f.component.studio.onPhotoSlider('exposure', '10');
    f.fixture!.detectChanges();
    f.component.studio.onPhotoSlider('exposure', '15');
    f.fixture!.detectChanges();
    f.component.studio.onPhotoSlider('contrast', '8');
    f.fixture!.detectChanges();

    expect(preview.preview()).toBe('https://images.example.test/original.jpg');
    expect(hostEl.querySelector('app-vinted-listing-photo-preview img')).not.toBeNull();
    expect(hostEl.textContent).not.toContain('Vorschau wird erstellt');
    expect(preview.loadingIndicator()).toBe(false);
    expect(mockRenderVintedListingPhoto).not.toHaveBeenCalled();

    // Nach 150 ms erscheint nur ein unaufdringlicher Hinweis-Badge bei weiterhin sichtbarem Foto.
    await vi.advanceTimersByTimeAsync(150);
    f.fixture!.detectChanges();
    expect(preview.loadingIndicator()).toBe(true);
    expect(hostEl.querySelector('app-vinted-listing-photo-preview img')).not.toBeNull();
    expect(hostEl.textContent).toContain('Aktualisiere …');

    // Noch mehr Zeit zum Abschließen der Blob-/FileReader-Ausführung geben.
    await vi.advanceTimersByTimeAsync(20);
    expect(mockRenderVintedListingPhoto).toHaveBeenCalledTimes(1);
    expect(mockRenderVintedListingPhoto).toHaveBeenCalledWith(
      expect.objectContaining({
        adjustments: expect.objectContaining({ exposure: 15, contrast: 8 }),
      }),
    );

    resolveRender(btoa('updated-jpeg'));
    await Promise.resolve();
    await Promise.resolve();
    f.fixture!.detectChanges();

    expect(preview.loading()).toBe(false);
    expect(preview.loadingIndicator()).toBe(false);
    expect(preview.preview()).toBe(`data:image/jpeg;base64,${btoa('updated-jpeg')}`);

    // Vergleichsansicht springt beim Zurücksetzen aller Änderungen wieder auf Bearbeitet.
    preview.setViewMode('compare');
    f.component.studio.resetPhotoEdits();
    f.fixture!.detectChanges();
    expect(preview.viewMode()).toBe('edited');
    expect(preview.preview()).toBe('https://images.example.test/original.jpg');
  });

  it('zeigt gespeicherte Glättungen weiterhin aus Storage an und erhält sie beim Relist', async () => {
    const source = localRelisting();
    const f = setup(
      {},
      {
        ...source,
        entry: {
          ...source.entry,
          imageUrls: [
            'https://images.example.test/photo-1.jpg',
            'https://images.example.test/photo-2.jpg',
          ],
        },
      },
    );
    await settle();
    const [key1, key2] = f.component.photos.images().map(({ key }) => key);
    const maskId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const backgroundCalm = { [key1!]: { maskId, strength: 70 } };
    f.component.photos.photoBackgroundCalm.set(backgroundCalm);
    await settle();

    expect(f.component.photos.photoOptions().backgroundCalm).toEqual(backgroundCalm);
    await vi.waitFor(() =>
      expect(mockRenderVintedListingPhoto).toHaveBeenCalledWith(
        expect.objectContaining({
          maskBase64: btoa('stored-mask-png'),
          maskMimeType: 'image/png',
          backgroundCalm: 70,
        }),
      ),
    );
    expect(f.maskService.loadStoredMask).toHaveBeenCalledWith(source.entry.workspaceId, maskId);
    await f.component.submitRelisting();
    expect(f.startRelisting).toHaveBeenCalledWith(
      expect.objectContaining({
        photoKeys: [key1, key2],
        photoOptions: expect.objectContaining({ backgroundCalm }),
      }),
    );
  });

  it('schließt nach dem bestätigten Klick sofort und übergibt unveränderliche Formularwerte', async () => {
    const f = setup({}, localRelisting());
    await settle();
    let finish!: () => void;
    f.startRelisting.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    const closed = vi.fn();
    f.component.closed.subscribe(closed);
    f.component.fields.form.controls.title.setValue('Mein neuer Titel');
    const task = f.component.submitRelisting();
    expect(closed).toHaveBeenCalledOnce();
    expect(f.startRelisting).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Mein neuer Titel',
        description: 'Lokal gespeicherter Text',
        descriptionKnown: true,
      }),
    );
    f.fixture!.destroy();
    finish();
    await task;
    expect(f.readListingContent).not.toHaveBeenCalled();
  });
  it.each([false, true])(
    'führt den echten Hintergrundauftrag nach Destroy mit der gewählten KI-Kennzeichnung fort: %s',
    async (aiPhoto) => {
      const source = localRelisting();
      const current = listingCurrentContentFixture();
      const f = setup(
        {},
        {
          ...source,
          entry: { ...source.entry, listingContent: { ...current.content, aiPhoto: true } },
        },
        true,
      );
      f.readRelistingContent.mockResolvedValue({
        ...current,
        photoUrls: current.photoUrls.slice(0, 1),
      });
      await settle();
      f.fixture!.detectChanges();
      const checkbox = f.fixture!.debugElement.query(
        By.css('[role="checkbox"][aria-label="Meine Fotos wurden mit KI erstellt oder verändert"]'),
      ).nativeElement as HTMLButtonElement;
      expect(checkbox.getAttribute('aria-checked')).toBe('false');
      if (aiPhoto) checkbox.click();
      expect(f.component.fields.form.controls.aiPhoto.value).toBe(aiPhoto);
      let finish!: (value: Blob) => void;
      vi.mocked(f.photoSources.read).mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      vi.mocked(f.imageApi.upload).mockImplementation(async (current) => ({
        ...current,
        images: [
          {
            id: '2',
            storagePath: 'workspace-a/1/2.jpg',
            fileName: 'original.jpg',
            mimeType: 'image/jpeg',
            byteSize: 8,
          },
        ],
      }));
      const closed = vi.fn(() => f.fixture!.destroy());
      f.component.closed.subscribe(closed);
      const task = f.component.submitRelisting();
      expect(closed).toHaveBeenCalledOnce();
      await vi.waitFor(() => expect(f.photoSources.read).toHaveBeenCalledOnce());
      finish(new Blob(['original'], { type: 'image/jpeg' }));
      await task;
      expect(f.readListingContent).not.toHaveBeenCalled();
      expect(f.readRelistingContent).toHaveBeenCalledOnce();
      expect(TestBed.inject(VintedListingDraftService).createRelisting).toHaveBeenCalledOnce();
      expect(TestBed.inject(VintedListingJobService).enqueue).toHaveBeenCalledWith(
        expect.objectContaining({ content: expect.objectContaining({ aiPhoto }) }),
        expect.objectContaining({ aiPhoto }),
      );
      const operations = TestBed.inject(VintedListingOperationStore);
      expect(operations.entries()).toEqual([]);
      const accepted = operations.acceptedRelistings();
      expect(accepted).toHaveLength(1);
      expect(accepted[0].userId).toBe('user-a');
      expect(accepted[0].record.job).toMatchObject({
        workspaceId: source.entry.workspaceId,
        connectionId: source.entry.connectionId,
        relistExternalId: source.entry.externalId,
        draftId: accepted[0].record.draft.id,
        draftRevision: accepted[0].record.draft.revision,
        state: 'queued',
      });
      expect(accepted[0].record.draft.images).toHaveLength(1);
    },
  );
  it.each([false, true])(
    'unterscheidet unbekannte und bewusst geleerte Beschreibung (bearbeitet: %s)',
    async (edited) => {
      const f = setup({}, localRelisting(null));
      await settle();
      if (edited) f.component.fields.form.controls.description.markAsDirty();
      await f.component.submitRelisting();
      if (edited) expect(f.startRelisting).not.toHaveBeenCalled();
      else
        expect(f.startRelisting).toHaveBeenCalledWith(
          expect.objectContaining({ description: '', descriptionKnown: false }),
        );
    },
  );
  it('behält Fehler des echten Auftrags nach Destroy in den laufenden Aktionen', async () => {
    const source = localRelisting();
    const f = setup(
      {},
      {
        ...source,
        entry: { ...source.entry, listingContent: listingCurrentContentFixture().content },
      },
      true,
    );
    await settle();
    vi.mocked(f.photoSources.read).mockRejectedValueOnce(new Error('Foto nicht erreichbar'));
    f.component.closed.subscribe(() => f.fixture!.destroy());
    await f.component.submitRelisting();
    expect(f.component.session.error()).toBeNull();
    expect(TestBed.inject(VintedListingOperationStore).entries()[0]).toMatchObject({
      kind: 'relist',
      state: 'error',
      message: 'Foto nicht erreichbar',
    });
  });
});
describe('Vinted-Inserateditor', () => {
  it('übernimmt keine verspäteten Kategoriekennungen eines zuvor ausgewählten Kontos', async () => {
    const { component, connections } = setup();
    connections.set([account, { ...account, connectionId: 'account-b' }]);
    await settle();
    type Snapshot = Awaited<ReturnType<VintedListingCategoryService['readPublicationSnapshot']>>;
    let finishPrevious: (snapshot: Snapshot) => void = () => undefined;
    vi.mocked(
      TestBed.inject(VintedListingCategoryService).readPublicationSnapshot,
    ).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishPrevious = resolve;
        }),
    );
    component.fields.form.controls.connectionId.setValue('account-a');
    component.fields.form.controls.connectionId.setValue('account-b');
    await settle();
    finishPrevious({
      categories: [
        {
          id: 5555,
          parentId: null,
          title: 'Alter Schalzweig',
          path: 'Alter Schalzweig',
        },
      ],
      publishableCategoryIds: new Set([5555]),
    });
    await settle();
    component.fields.form.controls.categoryId.setValue('5555');
    expect(component.fields.content().categoryLabel).toBe('');
  });
  it('übernimmt beim KI-Vorschlag für einen Schal auch die Zielgruppe, Farbe und den Zustand', async () => {
    const { component } = setup();
    await settle();
    const category = {
      id: 5555,
      parentId: null,
      title: 'Tücher & Schals',
      path: 'Modeaccessoires > Tücher & Schals',
    };
    vi.mocked(
      TestBed.inject(VintedListingCategoryService).readPublicationSnapshot,
    ).mockResolvedValue({ categories: [category], publishableCategoryIds: new Set([5555]) });
    component.fields.form.controls.connectionId.setValue('account-a');
    await component.fields.reloadCategories();
    await settle();
    component.fields.form.controls.categoryId.setValue(null);
    component.fields.form.controls.condition.setValue('');
    component.fields.form.controls.colors.setValue('');
    component.applyListingAi({
      category,
      department: { id: 576, label: 'Damen' },
      condition: 'Sehr gut',
      color: 'Beige',
    });
    await settle();
    const content = component.fields.content();
    expect(content.categoryId).toBe(5555);
    expect(content.attributes['accessory_department']).toBe('576');
    expect(content.attributes['accessory_department_label']).toBe('Damen');
    expect(content.conditionLabel).toBe('Sehr gut');
    expect(content.colorLabels).toEqual(['Beige']);
  });
  it('übernimmt nach einem Kontowechsel keinen verspäteten Kategoriefehler des alten Kontos', async () => {
    const { component, connections } = setup();
    await settle();
    connections.set([account, { ...account, connectionId: 'account-b' }]);
    component.fields.form.controls.connectionId.setValue('account-a');
    let rejectPrevious: (error: Error) => void = () => undefined;
    vi.mocked(
      TestBed.inject(VintedListingCategoryService).readPublicationSnapshot,
    ).mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectPrevious = reject;
        }),
    );
    const previous = component.fields.reloadCategories();
    component.fields.form.controls.connectionId.setValue('account-b');
    await component.fields.reloadCategories();
    rejectPrevious(new Error('Altes Konto nicht mehr erreichbar'));
    await previous;
    expect(component.fields.categoryError()).toBeNull();
    expect(component.fields.categories()).not.toHaveLength(0);
    expect(component.fields.categoryLoading()).toBe(false);
  });
  it('sperrt die Prüfungsschaltfläche während eines langsamen Kategorienabrufs', async () => {
    const f = setup();
    await settle();
    await publicationInput(f);
    expect(f.component.checks.canStartPublication()).toBe(true);
    f.component.fields.categoryLoading.set(true);
    expect(f.component.checks.canStartPublication()).toBe(false);
    f.component.fields.categoryLoading.set(false);
    expect(f.component.checks.canStartPublication()).toBe(true);
  });
  it.each(['loading', 'failed'])(
    'beauftragt ohne bestätigte Kategorie auch bei %s keinen vollständigen Entwurf',
    async (state) => {
      const f = setup();
      await settle();
      await publicationInput(f);
      await f.component.drafts.save();
      expect(f.component.checks.canPreparePublication()).toBe(true);
      f.component.fields.categories.set([]);
      if (state === 'failed') f.component.fields.categoryError.set('Kategorien nicht erreichbar');
      expect(f.component.checks.fieldErrors()['category']).toBeTruthy();
      expect(f.component.checks.canPreparePublication()).toBe(false);
      await f.component.openPublication();
      expect(f.component.publication()).toBeNull();
      f.component.fields.form.controls.title.setValue('Eingabe bleibt speicherbar');
      await f.component.drafts.save();
      expect(f.component.session.draft()?.content.title).toBe('Eingabe bleibt speicherbar');
    },
  );
  it('zeigt bei einer gespeicherten Oberkategorie die erforderliche Unterkategorie bereits im Editor an', async () => {
    const f = setup();
    await settle();
    vi.mocked(
      TestBed.inject(VintedListingCategoryService).readPublicationSnapshot,
    ).mockResolvedValueOnce({
      categories: [
        { id: 5, parentId: null, title: 'Damen', path: 'Damen' },
        { id: 16, parentId: 5, title: 'Schuhe', path: 'Damen > Schuhe' },
        { id: 17, parentId: 16, title: 'Sneaker', path: 'Damen > Schuhe > Sneaker' },
      ],
      publishableCategoryIds: new Set([17]),
    });
    await f.component.fields.reloadCategories();
    f.component.fields.form.patchValue({ categoryId: '16', connectionId: 'account-a' });
    expect(f.component.checks.fieldErrors()['category']).toContain('Unterkategorie');
    expect(f.component.fields.canSelectFields()).toBe(true);
    f.component.fields.form.controls.categoryId.setValue('17');
    expect(f.component.checks.fieldErrors()['category']).toBeUndefined();
  });
  it('sichert auch einen unveränderten alten Entwurf vor der Prüfung mit eigenen Auswahlkennungen', async () => {
    const f = setup();
    await settle();
    await publicationInput(f);
    await f.component.drafts.save();
    f.component.session.draft.update((current) =>
      current
        ? {
            ...current,
            content: { ...current.content, sizeId: 208, conditionId: 2, attributes: {} },
          }
        : null,
    );
    expect(f.component.session.dirty()).toBe(false);
    await f.component.openPublication();
    expect(f.save).toHaveBeenCalledTimes(1);
    expect(f.component.publication()?.draft.content).toMatchObject({
      sizeId: 5,
      conditionId: 3,
      attributes: { flipbaseListingForm: '1' },
    });
  });
  it('öffnet ruhig, speichert unvollständig und zeigt fehlende Angaben erst nach angeforderter Prüfung', async () => {
    const { component } = setup();
    await settle();
    expect(component.checks.visibleFieldErrors()).toEqual({});
    component.fields.form.patchValue({ categoryId: '1223', connectionId: 'account-a' });
    await settle();
    expect(component.checks.canStartPublication()).toBe(true);
    await component.drafts.save();
    expect(component.checks.status()).toBe('Entwurf gespeichert');
    expect(component.checks.visibleFieldErrors()).toEqual({});
    await component.openPublication();
    expect(component.checks.visibleFieldErrors()['title']).toBeTruthy();
    expect(component.publication()).toBeNull();
  });
  it('speichert unvollständige Inhalte weiter, verhindert aber eine Veröffentlichung ohne Titel, Text, Preis und Foto', async () => {
    const { component } = setup();
    await settle();
    component.fields.form.patchValue({ categoryId: '1223', connectionId: 'account-a' });
    await settle();
    expect(component.checks.canSave()).toBe(true);
    expect(component.checks.canStartPublication()).toBe(true);
    await component.drafts.save();
    expect(component.session.draft()?.content.title).toBe('');
    expect(component.session.dirty()).toBe(false);
    expect(component.checks.canPreparePublication()).toBe(false);
    await component.openPublication();
    expect(component.publication()).toBeNull();
  });
  it('meldet beim Veröffentlichen eine fehlende Angabe ohne sichtbar markiertes Feld, statt still abzubrechen', async () => {
    const { component } = setup();
    await settle();
    component.fields.form.patchValue({ connectionId: 'account-a' });
    await settle();
    await component.openPublication();
    await new Promise((resolve) => setTimeout(resolve));
    expect(component.session.error()).toBeTruthy();
    expect(component.publication()).toBeNull();
  });
  it('wiederholt eine am Feld sichtbare Angabe beim Veröffentlichen nicht als zweite Meldung', async () => {
    const { component } = setup({}, undefined, false, { render: true });
    await settle();
    component.fields.form.patchValue({ categoryId: '1223', connectionId: 'account-a' });
    await settle();
    await component.openPublication();
    await settle();
    await new Promise((resolve) => setTimeout(resolve));
    expect(component.checks.visibleFieldErrors()['title']).toBeTruthy();
    expect(component.session.error()).toBeNull();
    expect(component.publication()).toBeNull();
  });
  it('meldet einen Nullpreis schon im Editor und erhält ihn im unvollständigen Entwurf', async () => {
    const { component } = setup();
    await settle();
    component.fields.form.controls.price.setValue('0,00');
    expect(component.fields.priceError()).toContain('größer als 0');
    expect(component.checks.canSave()).toBe(true);
    await component.drafts.save();
    expect(component.session.draft()?.content.priceCents).toBe(0);
  });
  it('übernimmt das ausdrücklich gewählte Konto aus der Übersicht', async () => {
    const { component, connections } = setup({
      connectionId: 'account-b',
      workspaceId: 'workspace-a',
    });
    connections.set([account, { ...account, connectionId: 'account-b' }]);
    await settle();
    expect(component.fields.form.controls.connectionId.value).toBe('account-b');
  });
  it('wählt bei mehreren Konten keines vor, auch nicht das zuletzt geöffnete', async () => {
    const { component, connections } = setup({}, undefined, false, { render: true });
    connections.set([account, { ...account, connectionId: 'account-b' }]);
    const opened = vi.spyOn(TestBed.inject(MarketplaceAccountStore), 'selectedConnection');
    opened.mockReturnValue(account as never);
    await settle();
    expect(component.fields.form.controls.connectionId.value).toBeNull();
    expect(component.fields.accountChoiceVisible()).toBe(true);
    await component.openPublication();
    expect(component.publication()).toBeNull();
    expect(component.fields.accountIssue()).toContain('Wähle ein Vinted-Zielkonto');
  });
  it('setzt ein einziges Konto als Ziel und blendet die Auswahl aus', async () => {
    const { component } = setup({}, undefined, false, { render: true });
    await settle();
    expect(component.fields.form.controls.connectionId.value).toBe('account-a');
    expect(component.fields.accountChoiceVisible()).toBe(false);
  });
  it('übernimmt keine Kontovorwahl aus einem anderen Arbeitsbereich', async () => {
    const { component } = setup({ connectionId: 'account-a', workspaceId: 'workspace-b' });
    await settle();
    expect(component.fields.form.controls.connectionId.value).toBeNull();
    expect(component.session.error()).toContain('nicht mehr verfügbar');
  });
  it('saves pending input first, opens only the saved revision and rejects a previous preview after an immediate edit', async () => {
    const f = setup();
    const { component, create } = f;
    await settle();
    await publicationInput(f);
    expect(component.checks.canPreparePublication()).toBe(false);
    expect(component.checks.canStartPublication()).toBe(true);
    const opening = component.openPublication();
    expect(component.publication()).toBeNull();
    await opening;
    expect(create).toHaveBeenCalledTimes(1);
    expect(component.session.dirty()).toBe(false);
    expect(component.publication()?.draft).toEqual(component.session.draft());
    expect(component.publication()?.account.externalAccountId).toBe('123');
    const accepted = queuedJob(component.session.draft()!.revision);
    component.fields.form.controls.title.setValue('Noch nicht gespeichert');
    component.publicationAccepted(accepted);
    expect(component.publicationAnnouncement()).toBe('');
    await settle();
    expect(component.publication()).toBeNull();
  });
  it('closes an accepted preview and requests a history refresh without claiming Vinted success', async () => {
    const f = setup();
    const { component, connections } = f;
    await settle();
    await publicationInput(f);
    await component.drafts.save();
    component.openPublication();
    const accepted = queuedJob(component.session.draft()!.revision);
    component.publicationAccepted(accepted);
    expect(component.publication()).toBeNull();
    expect(component.publicationAnnouncement()).toContain('beauftragt');
    expect(component.jobRefresh()).toBe(1);
    expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith(
      ['/marketplaces/vinted/listings'],
      { queryParams: { connectionId: accepted.connectionId } },
    );
    vi.mocked(TestBed.inject(Router).navigate).mockClear();
    component.openPublication();
    connections.set([{ ...account, externalAccountId: '456' }]);
    component.publicationAccepted(accepted);
    expect(component.jobRefresh()).toBe(1);
    expect(TestBed.inject(Router).navigate).not.toHaveBeenCalled();
    await settle();
    expect(component.publication()).toBeNull();
  });
  it('verwendet eigene Textgrenzen, erhält überlange Entwürfe und bleibt bei Kontowechseln unabhängig', async () => {
    const { component, connections } = setup();
    await settle();
    component.fields.form.patchValue({
      categoryId: '1223',
      connectionId: 'account-a',
      title: 'a'.repeat(101),
    });
    await settle();
    expect(component.checks.fieldErrors()['title']).toContain('100 Zeichen');
    expect(component.fields.textLimitHelp('title')).toBe('101 von 100 Zeichen.');
    await component.drafts.save();
    expect(component.session.draft()?.content.title).toHaveLength(101);
    connections.set([{ ...account, status: 'paused' }]);
    expect(component.fields.categorySchema()?.titleMaxLength).toBe(100);
    component.fields.form.controls.categoryId.setValue('2738');
    expect(component.fields.categorySchema()?.categoryId).toBe(2738);
    expect(
      component.fields
        .categorySchema()
        ?.fields.find((field) => field.field === 'size')
        ?.choices.some((choice) => choice.label === '38'),
    ).toBe(true);
  });
  it('bewahrt alle Fotos eines größeren alten Entwurfs, sperrt aber dessen Veröffentlichung', async () => {
    const f = setup();
    await settle();
    await publicationInput(f);
    const image = f.component.photos.images()[0];
    f.component.photos.images.set(
      Array.from({ length: 21 }, (_, index) => ({ ...image, key: String(index + 1) })),
    );
    expect(f.component.photos.images()).toHaveLength(21);
    expect(f.component.checks.fieldErrors()['photos']).toContain('20');
    expect(f.component.checks.canStartPublication()).toBe(true);
    await f.component.openPublication();
    expect(f.component.publication()).toBeNull();
    f.component.studio.changeImages(f.component.photos.images().slice(0, 20));
    expect(f.component.checks.canStartPublication()).toBe(true);
  });
  it('saves canonical category choices without overwriting pending title, brand or price', async () => {
    const { component, create } = setup();
    await settle();
    component.fields.form.patchValue({
      title: 'Meine Jacke',
      description: 'Tragespuren',
      price: '20,50',
      brand: 'Jako',
      categoryId: '1223',
      connectionId: 'account-a',
    });
    await settle();
    component.fields.openFieldSelection();
    component.fields.selectFields(selection());
    await component.drafts.save();
    expect(create.mock.calls[0][1]).toMatchObject({
      title: 'Meine Jacke',
      description: 'Tragespuren',
      priceCents: 2050,
      brandLabel: 'Jako',
      sizeId: 5,
      sizeLabel: 'M',
      conditionId: 3,
      colorIds: [9, 1],
      colorLabels: ['Blau', 'Schwarz'],
      materialIds: [1],
      packageSizeId: 2,
    });
    expect(component.fields.fieldSelection()).toBeNull();
    expect(component.fields.packageLabel()).toBe('Mittel');
  });
  it('übernimmt eine neu gewählte Schuhgröße auch nach dem Wechsel aus Kleidung', async () => {
    const { component } = setup();
    await settle();
    component.fields.form.patchValue({ connectionId: 'account-a', categoryId: '1223', size: 'M' });
    await settle();
    component.fields.form.controls.categoryId.setValue('2738');
    await settle();
    const schema = component.fields.categorySchema()!;
    const size = schema.fields
      .find((field) => field.field === 'size')!
      .choices.find((choice) => choice.label === '38')!;
    component.fields.selectFields(
      buildVintedListingFieldSelection(schema, {
        sizeId: size.id,
        conditionId: null,
        colorIds: [],
        materialIds: [],
        packageSizeId: null,
      }),
    );
    expect(component.fields.content()).toMatchObject({
      categoryId: 2738,
      sizeLabel: '38',
      sizeId: size.id,
    });
  });
  it('behält beim Kategoriewechsel passende Felder und fordert die neue Schuhgröße an', async () => {
    const { component } = setup();
    await settle();
    component.fields.form.patchValue({ categoryId: '1223', connectionId: 'account-a' });
    await settle();
    component.fields.openFieldSelection();
    component.fields.selectFields(selection());
    component.fields.form.controls.size.setValue('XL');
    expect(component.fields.content()).toMatchObject({
      sizeId: 7,
      conditionId: 3,
      colorIds: [9, 1],
      packageSizeId: 2,
    });
    component.fields.form.controls.size.setValue('M');
    expect(component.fields.content().sizeId).toBe(5);
    component.fields.form.controls.categoryId.setValue('2738');
    expect(component.fields.content()).toMatchObject({
      conditionId: 3,
      colorIds: [9, 1],
      materialIds: [1],
      packageSizeId: 2,
      sizeId: null,
      sizeLabel: '',
    });
    expect(component.fields.packageLabel()).toBe('Mittel');
  });
  it.each(['workspace', 'connection', 'external-account', 'category'])(
    'ignores a previous field selection immediately after changing %s',
    async (change) => {
      const { component, workspace, connections } = setup();
      await settle();
      component.fields.form.patchValue({ categoryId: '1223', connectionId: 'account-a' });
      await settle();
      component.fields.openFieldSelection();
      if (change === 'workspace') workspace.set({ id: 'workspace-b', archived_at: null });
      if (change === 'connection')
        component.fields.form.controls.connectionId.setValue('account-b');
      if (change === 'external-account')
        connections.set([{ ...account, externalAccountId: '456' }]);
      if (change === 'category') component.fields.form.controls.categoryId.setValue('2738');
      component.fields.selectFields(selection());
      expect(component.fields.form.controls.size.value).toBe('');
      expect(component.fields.content().sizeId).toBeNull();
      await settle();
      if (change !== 'workspace')
        expect(component.fields.fieldSelection()?.categoryId).toBe(
          change === 'category' ? 2738 : 1223,
        );
      else expect(component.fields.fieldSelection()).toBeNull();
    },
  );
  it('bietet die eigenen Angaben auch ohne verbundenes Zielkonto und bei ungültiger Preiseingabe an', async () => {
    const { component, connections } = setup();
    await settle();
    component.fields.form.controls.categoryId.setValue('1223');
    component.fields.openFieldSelection();
    expect(component.fields.fieldSelection()?.categoryId).toBe(1223);
    component.fields.form.controls.connectionId.setValue('account-a');
    await settle();
    for (const patch of [
      { executionMode: 'local' },
      { status: 'paused' },
      { workspaceId: 'foreign' },
    ]) {
      connections.set([{ ...account, ...patch }]);
      component.fields.openFieldSelection();
      expect(component.fields.fieldSelection()?.categoryId).toBe(1223);
      expect(component.checks.canPreparePublication()).toBe(false);
    }
    connections.set([account]);
    component.fields.form.controls.price.setValue('20,');
    component.fields.openFieldSelection();
    expect(component.fields.fieldSelection()?.categoryId).toBe(1223);
    component.fields.selectFields(selection(), true);
    expect(component.fields.form.controls.size.value).toBe('M');
    expect(component.fields.content().sizeId).toBe(5);
    expect(component.fields.content().categoryId).toBe(1223);
    expect(component.fields.form.controls.price.value).toBe('20,');
    expect(component.session.error()).toBeNull();
  });
  it('keeps category fields absent from the response and rejects selections while saving', async () => {
    const { component } = setup();
    await settle();
    component.fields.applyTemplate({
      ...emptyVintedListingContent(),
      categoryId: 1223,
      conditionId: 2,
      conditionLabel: 'Sehr gut',
      packageSizeId: 2,
    });
    component.fields.form.controls.connectionId.setValue('account-a');
    await settle();
    component.fields.openFieldSelection();
    component.session.saving.set(true);
    component.fields.selectFields(selection());
    expect(component.fields.form.controls.size.value).toBe('');
    component.session.saving.set(false);
    const schema = listingCategoryFixture();
    component.fields.selectFields(
      buildVintedListingFieldSelection(
        { ...schema, fields: schema.fields.filter((field) => field.field === 'size') },
        { sizeId: 208, conditionId: null, colorIds: [], materialIds: [], packageSizeId: null },
      ),
    );
    expect(component.fields.content()).toMatchObject({
      sizeId: 5,
      conditionId: 3,
      conditionLabel: 'Sehr gut',
      packageSizeId: 2,
    });
  });
  it('saves the selected brand without replacing other pending fields', async () => {
    const { component, create } = setup();
    await settle();
    component.fields.form.patchValue({
      title: 'Meine Jacke',
      description: 'Tragespuren',
      price: '20,50',
    });
    component.fields.openBrandSelection();
    component.fields.selectBrand({ brandId: 254956, brandLabel: 'Jako' });
    await component.drafts.save();
    expect(create.mock.calls[0][1]).toMatchObject({
      brandId: 254956,
      brandLabel: 'Jako',
      title: 'Meine Jacke',
      description: 'Tragespuren',
      priceCents: 2050,
    });
    expect(component.fields.brandSelectionContext()).toBeNull();
  });
  it('verwirft eine überschriebene Markenkennung und erhält eine bestätigte Marke beim Kategoriewechsel', async () => {
    const { component } = setup();
    await settle();
    component.fields.openBrandSelection();
    component.fields.selectBrand({ brandId: 254956, brandLabel: 'Jako' });
    component.fields.form.controls.brand.setValue('Jako-o');
    expect(component.fields.content().brandId).toBeNull();
    component.fields.form.controls.brand.setValue('Jako');
    expect(component.fields.content().brandId).toBeNull();
    component.fields.openBrandSelection();
    component.fields.selectBrand({ brandId: 254956, brandLabel: 'Jako' });
    component.fields.form.controls.categoryId.setValue('1223');
    expect(component.fields.content().brandId).toBe(254956);
  });
  it('rejects an old brand selection immediately after a workspace change', async () => {
    const { component, workspace } = setup();
    await settle();
    component.fields.openBrandSelection();
    workspace.set({ id: 'workspace-b', archived_at: null });
    component.fields.selectBrand({ brandId: 254956, brandLabel: 'Jako' });
    expect(component.fields.form.controls.brand.value).toBe('');
    await settle();
    expect(component.fields.brandSelectionContext()).toBeNull();
  });
  it('does not apply a choice while saving or without an open brand dialog', async () => {
    const { component } = setup();
    await settle();
    component.fields.selectBrand({ brandId: 254956, brandLabel: 'Jako' });
    expect(component.fields.form.controls.brand.value).toBe('');
    component.fields.openBrandSelection();
    component.session.saving.set(true);
    component.fields.selectBrand({ brandId: 254956, brandLabel: 'Jako' });
    expect(component.fields.form.controls.brand.value).toBe('');
  });
  it('clears category-specific attributes when choosing another category', async () => {
    const { component, create } = setup();
    await settle();
    component.fields.applyTemplate({
      ...emptyVintedListingContent(),
      categoryId: 1223,
      attributes: { width: '42' },
    });
    component.fields.form.controls.categoryId.setValue('2738');
    await component.drafts.save();
    expect(create.mock.calls[0][1].attributes).toEqual({ flipbaseListingForm: '1' });
  });
  it('übernimmt passende aktuelle Zusatzangaben und nur angebotene Farben in den Entwurf der Zielkategorie', async () => {
    const { component, create } = setup();
    const store = TestBed.inject(VintedCategoryFieldStore);
    const target = listingCategoryFixture(2738);
    vi.spyOn(store, 'fields').mockImplementation((_, id) =>
      id === 2738
        ? {
            ...target,
            titleMaxLength: 8,
            fields: target.fields.map((field) =>
              field.field === 'color'
                ? {
                    ...field,
                    choices: field.choices.map((choice) => ({
                      ...choice,
                      disabled: choice.label !== 'Blau',
                    })),
                  }
                : field,
            ),
          }
        : null,
    );
    vi.spyOn(store, 'extraFields').mockReturnValue([
      { kind: 'text', key: 'text_height', label: 'Länge', unit: 'cm' },
    ]);
    await settle();
    component.fields.applyTemplate({
      ...emptyVintedListingContent(),
      categoryId: 1223,
      title: 'Langer Titel',
      priceCents: 1500,
      brandId: 53,
      brandLabel: 'Nike',
      conditionLabel: 'Sehr gut',
      packageSizeId: 2,
      colorLabels: ['Blau', 'Schwarz'],
      attributes: { text_height: '61', text_shoulder_width: '45' },
    });
    component.fields.changeExtras({ text_height: '64' });
    component.fields.form.controls.connectionId.setValue('account-a');
    component.fields.form.controls.categoryId.setValue('2738');
    await settle();
    expect(component.fields.textLimitHelp('title')).toBe('12 von 8 Zeichen.');
    expect(component.checks.fieldErrors()['title']).toContain('8 Zeichen');
    await component.drafts.save();
    expect(create.mock.calls[0][1]).toMatchObject({
      categoryId: 2738,
      title: 'Langer Titel',
      priceCents: 1500,
      brandId: null,
      brandLabel: '',
      conditionId: 2,
      colorIds: [2],
      colorLabels: ['Blau'],
      packageSizeId: 2,
      attributes: { text_height: '64' },
    });
    expect(create.mock.calls[0][1].attributes).toEqual({ text_height: '64' });
  });
  it('verwirft Zusatzangaben einer früheren Vorlage derselben Kategorie', async () => {
    const { component, create } = setup();
    await settle();
    const source = {
      ...emptyVintedListingContent(),
      categoryId: 1223,
      attributes: { text_height: '50' },
    };
    component.fields.applyTemplate(source);
    component.fields.changeExtras({ text_height: '61' });
    component.fields.applyTemplate({
      ...source,
      title: 'Andere Jacke',
      attributes: { text_height: '70' },
    });
    await component.drafts.save();
    expect(create.mock.calls[0][1].attributes['text_height']).toBe('70');
  });
  it('ordnet eine offline gewählte Größe beim späteren Kontoanschluss nach ihrer Bezeichnung zu', async () => {
    const { component } = setup();
    const store = TestBed.inject(VintedCategoryFieldStore);
    const target = listingCategoryFixture(1223);
    vi.spyOn(store, 'fields').mockImplementation((connection, category) =>
      connection && category === 1223
        ? {
            ...target,
            fields: target.fields.map((field) =>
              field.field === 'size'
                ? {
                    ...field,
                    choices: [field.choices[0]!, { ...field.choices[0]!, label: 'S', id: 5 }],
                  }
                : field,
            ),
          }
        : null,
    );
    await settle();
    component.fields.applyTemplate({
      ...emptyVintedListingContent(),
      categoryId: 1223,
      categoryLabel: 'Damen > Kleidung > Jacken',
    });
    component.fields.openFieldSelection();
    const schema = component.fields.categorySchema()!;
    const localSize = schema.fields
      .find((field) => field.field === 'size')!
      .choices.find((choice) => choice.label === 'M')!;
    component.fields.selectFields(
      buildVintedListingFieldSelection(schema, {
        sizeId: localSize.id,
        conditionId: null,
        colorIds: [],
        materialIds: [],
        packageSizeId: null,
      }),
    );
    expect(component.fields.content().sizeLabel).toBe('M');
    component.fields.form.controls.connectionId.setValue('account-a');
    await settle();
    expect(component.fields.content()).toMatchObject({ sizeLabel: 'M', sizeId: 208 });
  });
  it('lädt Merkmale bei reinem Kategoriewechsel und verwirft den veralteten Speicheraufruf', async () => {
    const { component, create } = setup();
    const store = TestBed.inject(VintedCategoryFieldStore);
    let finish!: () => void;
    const pending = new Promise<null>((resolve) => (finish = () => resolve(null)));
    const load = vi
      .spyOn(store, 'load')
      .mockImplementation(async (_, id) => (id === 1223 ? pending : null));
    await settle();
    component.fields.form.patchValue({
      connectionId: 'account-a',
      categoryId: '1223',
      title: 'Jacke',
    });
    await settle();
    expect(load).toHaveBeenCalledWith('account-a', 1223);
    expect(component.checks.canSave()).toBe(false);
    const old = component.drafts.save();
    component.fields.form.controls.categoryId.setValue('2738');
    await settle();
    expect(load).toHaveBeenCalledWith('account-a', 2738);
    expect(component.checks.canSave()).toBe(true);
    finish();
    await old;
    expect(create).not.toHaveBeenCalled();
    await component.drafts.save();
    expect(create.mock.calls[0][1].categoryId).toBe(2738);
  });
  it('übernimmt nach Kategorie-Leeren und mehrstufigem Wechsel keine alte Kleidergröße als Schuhgröße und keine Geist-Marke', async () => {
    const { component } = setup();
    const store = TestBed.inject(VintedCategoryFieldStore);
    const jacket = listingCategoryFixture(1223);
    const boots = listingCategoryFixture(2738);
    const sneakers = listingCategoryFixture(2739);
    const books = {
      ...listingCategoryFixture(2740),
      fields: listingCategoryFixture(2740).fields.filter((field) => field.field !== 'brand'),
    };
    vi.spyOn(store, 'fields').mockImplementation((_, id) => {
      if (id === 1223) return jacket;
      if (id === 2738) return boots;
      if (id === 2739) return sneakers;
      if (id === 2740) return books;
      return null;
    });
    await settle();
    component.fields.applyTemplate({
      ...emptyVintedListingContent(),
      categoryId: 1223,
      categoryLabel: 'Damen > Kleidung > Jacken',
      brandId: 53,
      brandLabel: 'Nike',
      sizeLabel: '38',
      attributes: {
        accessory_department: '1',
        accessory_department_label: 'Damen',
        text_height: '62',
      },
    });
    component.fields.form.controls.connectionId.setValue('account-a');
    await settle();
    // 1. Kategorie leeren und danach Schuhe wählen: Kleidergröße 38 und alte Attribute entfallen.
    component.fields.form.controls.categoryId.setValue(null);
    await settle();
    component.fields.form.controls.categoryId.setValue('2738');
    await settle();
    expect(component.fields.content().sizeLabel).toBe('');
    expect(component.fields.content().sizeId).toBeNull();
    expect(component.fields.content().attributes['accessory_department']).toBeUndefined();
    expect(component.fields.content().attributes['text_height']).toBeUndefined();
    // 2. Weiterwechsel Stiefel -> Sneaker darf die alte Kleidergröße 38 nicht wieder aufleben lassen.
    component.fields.form.controls.categoryId.setValue('2739');
    await settle();
    expect(component.fields.content().sizeLabel).toBe('');
    expect(component.fields.content().sizeId).toBeNull();
    // 3. Wechsel über markenlose Kategorie -> Jacken darf keine unbestätigte Geist-Marke hinterlassen.
    component.fields.form.controls.categoryId.setValue('2740');
    await settle();
    expect(component.fields.content().brandLabel).toBe('');
    component.fields.form.controls.categoryId.setValue('1223');
    await settle();
    expect(component.fields.content().brandLabel).toBe('');
    expect(component.fields.content().brandId).toBeNull();
  });
  it('behält savedBrand während einer Marken-Bearbeitung und verwirft es erst beim Leeren', async () => {
    const { component } = setup();
    await settle();
    component.fields.selectInlineBrand({ brandId: 77, brandLabel: 'Burberry' });
    expect(component.fields.savedBrand()).toEqual({ brandId: 77, brandLabel: 'Burberry' });
    component.fields.editBrand('Burberr');
    expect(component.fields.content().brandId).toBeNull();
    expect(component.fields.savedBrand()).toEqual({ brandId: 77, brandLabel: 'Burberry' });
    component.fields.editBrand('');
    expect(component.fields.savedBrand()).toBeNull();
  });
  it('lässt die KI-Kennzeichnung beim Übernehmen einer Textvorlage unverändert', async () => {
    const { component } = setup();
    await settle();
    component.fields.applyTemplate({
      ...emptyVintedListingContent(),
      title: 'Titel A',
      aiPhoto: true,
    });
    expect(component.fields.form.controls.title.value).toBe('Titel A');
    expect(component.fields.form.controls.aiPhoto.value).toBe(false);
    component.fields.form.controls.aiPhoto.setValue(true);
    component.fields.applyTemplate({
      ...emptyVintedListingContent(),
      title: 'Titel B',
      aiPhoto: false,
    });
    expect(component.fields.form.controls.title.value).toBe('Titel B');
    expect(component.fields.form.controls.aiPhoto.value).toBe(true);
  });
  it('does not create an empty draft on opening', async () => {
    const { component, create } = setup();
    await settle();
    expect(component.session.loading()).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });
  it('saves only on request, never while the image dialog is open', async () => {
    vi.useFakeTimers();
    const { component, create } = setup();
    await settle();
    component.fields.form.controls.title.setValue('Jacke');
    await vi.advanceTimersByTimeAsync(5000);
    expect(create).not.toHaveBeenCalled();
    expect(component.session.dirty()).toBe(true);
    component.studio.setImageEditing(true);
    await component.drafts.save();
    expect(create).not.toHaveBeenCalled();
    component.studio.setImageEditing(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(create).not.toHaveBeenCalled();
    await component.drafts.save();
    expect(create).toHaveBeenCalledTimes(1);
  });
  it('stays on the new listing page after saving and updates the same draft afterwards', async () => {
    const { component, create } = setup();
    const router = TestBed.inject(Router);
    const save = vi.spyOn(TestBed.inject(VintedListingDraftService), 'save');
    await settle();
    component.fields.form.controls.title.setValue('Jacke');
    await component.drafts.save();
    expect(create).toHaveBeenCalledTimes(1);
    expect(router.navigate).not.toHaveBeenCalled();
    expect(component.session.openedSavedDraft()).toBe(false);
    expect(component.session.dirty()).toBe(false);
    component.fields.form.controls.title.setValue('Jacke in Blau');
    await component.drafts.save();
    expect(create).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalled();
    expect(router.navigate).not.toHaveBeenCalled();
  });
  it('keeps entered text after a failed save', async () => {
    const { component, create } = setup();
    await settle();
    create.mockRejectedValueOnce(new Error('Verbindung verloren'));
    component.fields.form.controls.title.setValue('Meine Jacke');
    await component.drafts.save();
    expect(component.fields.form.controls.title.value).toBe('Meine Jacke');
    expect(component.session.dirty()).toBe(true);
    expect(component.session.error()).toContain('Verbindung verloren');
  });
  it('replaces an existing image without temporarily removing it before upload', async () => {
    const { component, imageApi } = setup();
    await settle();
    const images = Array.from({ length: 100 }, (_, index) => ({
      id: String(index + 1),
      storagePath: `workspace-a/1/${index + 1}.jpg`,
      fileName: 'old.jpg',
      mimeType: 'image/jpeg' as const,
      byteSize: 10,
    }));
    const full = { ...draft, images };
    component.session.draft.set(full);
    const file = new File(['crop'], 'crop.jpg', { type: 'image/jpeg' });
    const upload = vi.fn().mockImplementation(async (current) => ({
      ...current,
      revision: current.revision + 1,
      images: [{ ...images[0], id: '101', fileName: 'crop.jpg' }, ...images.slice(1)],
    }));
    Object.assign(imageApi, { upload });
    component.studio.changeImages(
      images.map((image, index) => ({
        key: image.id,
        storagePath: index === 0 ? null : image.storagePath,
        file: index === 0 ? file : null,
        fileName: image.fileName,
        previewUrl: '',
      })),
    );
    await component.drafts.save();
    expect(upload).toHaveBeenCalledWith(expect.objectContaining({ images }), file, '1');
    expect(component.session.dirty()).toBe(false);
  });
  it('nutzt bei einem neuen Ausschnitt den freien Platz, ohne das fremde Vorgängerfoto als dessen Original zu markieren', async () => {
    const { component, imageApi } = setup();
    await settle();
    const previous = {
      id: '2',
      storagePath: 'workspace-a/1/2.jpg',
      fileName: 'schal.jpg',
      mimeType: 'image/jpeg' as const,
      byteSize: 10,
    };
    component.session.draft.set({ ...draft, images: [previous] });
    const original = new File(['Kamera'], 'jacke.png', { type: 'image/png' });
    Object.defineProperty(original, 'size', { value: 12 * 1024 * 1024 });
    const cropped = new File(['Ausschnitt'], 'jacke.jpg', { type: 'image/jpeg' });
    const crop = { x: 0.25, y: 0, width: 0.5, height: 1, rotation: 0 as const };
    component.studio.changeImages([
      {
        key: 'neu',
        storagePath: null,
        fileName: original.name,
        crop,
        file: cropped,
        originalFile: original,
        originalPreviewUrl: 'blob:quelle',
        previewUrl: 'blob:ausschnitt',
      },
    ]);
    expect(component.checks.photoSizeError()).toBeNull();
    vi.mocked(imageApi.upload).mockImplementationOnce(async (current, file) => ({
      ...current,
      revision: current.revision + 1,
      images: [{ ...previous, id: '3', storagePath: 'workspace-a/1/3.jpg', fileName: file.name }],
    }));
    await component.drafts.save();
    expect(component.session.error()).toBeNull();
    expect(imageApi.upload).toHaveBeenCalledExactlyOnceWith(expect.anything(), cropped, '2');
    expect(component.photos.images()[0]).toMatchObject({
      key: '3',
      fileName: 'jacke.jpg',
      crop: null,
    });
    expect(imageApi.renderDraftCrop).not.toHaveBeenCalled();
  });
  it('behält nach einem Teilfehler die neue ID, Reihenfolge und Regler ohne einen zweiten Zuschnitt', async () => {
    const { component, imageApi, photoSources } = setup();
    await settle();
    const images = ['2', '3'].map((id) => ({
      id,
      storagePath: `workspace-a/1/${id}.jpg`,
      fileName: 'jacke.jpg',
      mimeType: 'image/jpeg' as const,
      byteSize: 10,
    }));
    const crop = { x: 0.25, y: 0, width: 0.5, height: 1, rotation: 0 as const };
    const calm = { maskId: '88888888-8888-4888-8888-888888888888', strength: 65 };
    component.session.draft.set({
      ...draft,
      images,
      photoOptions: { resize: null, crops: { '3': crop }, backgroundCalm: { '3': calm } },
    });
    component.studio.changeImages(
      [...images].reverse().map(({ id, fileName, storagePath }) => ({
        key: id,
        storagePath,
        file: null,
        fileName,
        previewUrl: 'blob:' + id,
        crop: id === '3' ? crop : null,
      })),
    );
    component.photos.photoBackgroundCalm.set({ '3': calm });
    const adjustment = { ...component.photos.photoAdjustments(), exposure: 25 };
    component.photos.perPhotoAdjustments.set({ '3': adjustment });
    vi.mocked(photoSources.read).mockResolvedValueOnce(
      new Blob(['Quelle'], { type: 'image/jpeg' }),
    );
    vi.mocked(imageApi.upload).mockImplementationOnce(async (current) => ({
      ...current,
      revision: current.revision + 1,
      images: [images[0]!, { ...images[1]!, id: '4', storagePath: 'workspace-a/1/4.jpg' }],
      photoOptions: { resize: null, crops: {} },
    }));
    vi.mocked(imageApi.setOrder)
      .mockRejectedValueOnce(new Error('Reihenfolge konnte nicht gespeichert werden.'))
      .mockImplementationOnce(async (current, ids) => ({
        ...current,
        images: ids.map((id) => current.images.find((image) => image.id === id)!),
      }));
    await component.drafts.save();
    expect(component.session.error()).toContain('Reihenfolge');
    expect(component.session.dirty()).toBe(true);
    expect(component.photos.images()[0]).toMatchObject({
      key: '4',
      crop: null,
      file: null,
      originalFile: null,
      storagePath: 'workspace-a/1/4.jpg',
    });
    expect(component.photos.perPhotoAdjustments()).toEqual({ '4': adjustment });
    expect(component.photos.photoBackgroundCalm()).toEqual({});
    await component.drafts.save();
    expect(component.session.error()).toBeNull();
    expect(imageApi.renderDraftCrop).toHaveBeenCalledExactlyOnceWith(
      expect.any(File),
      crop,
      'workspace-a',
      calm,
    );
    expect(imageApi.upload).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.any(File),
      '3',
      true,
    );
    expect(imageApi.setOrder).toHaveBeenLastCalledWith(expect.anything(), ['4', '2']);
    expect(imageApi.savePhotoOptions).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      resize: null,
      crops: {},
      photoAdjustments: { '4': adjustment },
    });
    expect(component.session.dirty()).toBe(false);
  });
  it.each(['rename', 'crop'] as const)(
    'reserves an existing image for its own %s when a new main image comes first',
    async (operation) => {
      const { component, imageApi } = setup();
      await settle();
      const original = {
        id: '2',
        storagePath: 'workspace-a/1/2.jpg',
        fileName: 'old.jpg',
        mimeType: 'image/jpeg' as const,
        byteSize: 3,
      };
      component.session.draft.set({ ...draft, images: [original] });
      const newFile = new File(['new'], 'new.jpg', { type: 'image/jpeg' });
      const replacement = new File(['old'], 'renamed.jpg', { type: 'image/jpeg' });
      const renamedFile = vi.fn().mockResolvedValue(replacement);
      let nextId = 3;
      const upload = vi
        .fn()
        .mockImplementation(
          async (current: VintedListingDraft, file: File, replaceId?: string) => ({
            ...current,
            revision: current.revision + 1,
            images: [
              ...current.images.filter((image) => image.id !== replaceId),
              {
                ...original,
                id: String(nextId++),
                fileName: file.name,
              },
            ],
          }),
        );
      Object.assign(imageApi, { upload, renamedFile });
      component.studio.changeImages([
        { key: 'new', file: newFile, storagePath: null, fileName: 'new.jpg', previewUrl: '' },
        {
          key: '2',
          file: operation === 'crop' ? replacement : null,
          storagePath: original.storagePath,
          fileName: 'renamed.jpg',
          previewUrl: '',
        },
      ]);
      await component.drafts.save();
      expect(upload).toHaveBeenCalledTimes(2);
      expect(upload.mock.calls[0][2]).toBeUndefined();
      expect(upload.mock.calls[1][2]).toBe('2');
      expect(component.session.draft()?.images.map((image) => image.fileName)).toEqual([
        'new.jpg',
        'renamed.jpg',
      ]);
      expect(component.session.error()).toBeNull();
      expect(component.session.dirty()).toBe(false);
    },
  );
  it('kopiert einen veröffentlichten Entwurf mit Eingaben und Originalfoto in einen neuen Entwurf', async () => {
    const { component, create, save, imageApi } = setup();
    await settle();
    const stored = {
      id: '2',
      storagePath: 'workspace-a/1/2.jpg',
      fileName: 'schal.jpg',
      mimeType: 'image/jpeg' as const,
      byteSize: 3,
    };
    component.session.draft.set({ ...draft, images: [stored] });
    component.photos.images.set([
      {
        key: '2',
        file: null,
        storagePath: stored.storagePath,
        fileName: 'schal.jpg',
        previewUrl: '',
      },
    ]);
    component.photos.photoBackgroundCalm.set({
      '2': { maskId: '11111111-1111-4111-8111-111111111111', strength: 75 },
    });
    component.fields.form.patchValue({
      title: 'Burberry Schal grau',
      connectionId: 'account-a',
      aiPhoto: true,
    });
    const original = new File(['abc'], 'schal.jpg', { type: 'image/jpeg' });
    const renamedFile = vi.fn().mockResolvedValue(original);
    const upload = vi.fn().mockImplementation(async (current: VintedListingDraft, file: File) => ({
      ...current,
      revision: current.revision + 1,
      images: [
        ...current.images,
        { ...stored, id: '9', storagePath: 'workspace-a/77/9.jpg', fileName: file.name },
      ],
    }));
    Object.assign(imageApi, { upload, renamedFile });
    create.mockImplementationOnce(async (_workspace, content, connectionId) => ({
      ...draft,
      id: '77',
      content,
      connectionId,
      images: [],
    }));
    save.mockClear();
    await component.drafts.copyAsNewDraft();
    expect(renamedFile).toHaveBeenCalledWith(
      expect.objectContaining({ id: '1' }),
      '2',
      'schal.jpg',
    );
    expect(create).toHaveBeenCalledWith(
      'workspace-a',
      expect.objectContaining({ title: 'Burberry Schal grau', aiPhoto: false }),
      'account-a',
      expect.any(String),
      undefined,
      undefined,
    );
    expect(save.mock.calls.every(([current]) => current.id === '77')).toBe(true);
    expect(upload).toHaveBeenCalledWith(expect.objectContaining({ id: '77' }), original, undefined);
    expect(imageApi.savePhotoOptions).toHaveBeenCalledWith(
      expect.objectContaining({ id: '77' }),
      expect.objectContaining({
        backgroundCalm: {
          '9': { maskId: '11111111-1111-4111-8111-111111111111', strength: 75 },
        },
      }),
    );
    expect(component.session.error()).toBeNull();
    expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith([
      '/marketplaces/vinted/listing-drafts',
      '77',
    ]);
  });
  it('behält die Kategorienliste beim Kontowechsel, bis die neue Liste geladen ist', async () => {
    const { component } = setup();
    await settle();
    component.fields.form.patchValue({ connectionId: 'account-a', categoryId: '1223' });
    await settle();
    const categories = component.fields.categories();
    expect(categories.length).toBeGreaterThan(0);
    const read = vi.mocked(TestBed.inject(VintedListingCategoryService).readPublicationSnapshot);
    read.mockRejectedValueOnce(new Error('nicht erreichbar'));
    component.fields.form.patchValue({ connectionId: null });
    await settle();
    expect(component.fields.categories()).toBe(categories);
    expect(component.fields.form.controls.categoryId.value).toBe('1223');
  });
  it('keeps typing during saving and queues the new revision', async () => {
    const { component, create } = setup();
    await settle();
    let complete!: (value: typeof draft) => void;
    create.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    component.fields.form.controls.title.setValue('Erste Fassung');
    const saving = component.drafts.save();
    component.fields.form.controls.title.setValue('Weitergeschrieben');
    complete({ ...draft, content: { ...draft.content, title: 'Erste Fassung' } });
    await saving;
    expect(component.fields.form.controls.title.value).toBe('Weitergeschrieben');
    expect(component.session.dirty()).toBe(true);
  });
  it('ignores a saved response after switching the workspace', async () => {
    const { component, create, workspace } = setup();
    await settle();
    let complete!: (value: typeof draft) => void;
    create.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    component.fields.form.controls.title.setValue('Altes Formular');
    const saving = component.drafts.save();
    workspace.set({ id: 'workspace-b', archived_at: null });
    await settle();
    complete(draft);
    await saving;
    expect(component.session.draft()).toBeNull();
    expect(component.fields.form.controls.title.value).toBe('');
  });
  it('releases the old image dialog lock when loading a different workspace', async () => {
    const { component, workspace, create } = setup();
    await settle();
    component.studio.setImageEditing(true);
    workspace.set({ id: 'workspace-b', archived_at: null });
    await settle();
    expect(component.session.imageEditing()).toBe(false);
    component.fields.form.controls.title.setValue('Neuer Arbeitsbereich');
    await component.drafts.save();
    expect(create).toHaveBeenCalledWith(
      'workspace-b',
      expect.objectContaining({ title: 'Neuer Arbeitsbereich' }),
      null,
      expect.any(String),
      undefined,
      undefined,
    );
  });
});

it('erhält alle übrigen Artikeldaten bei Text- und Bildoptionen ohne vorzeitiges Speichern', async () => {
  const f = setup();
  await settle();
  await publicationInput(f);
  const before = f.component.fields.form.getRawValue();
  f.component.fields.form.controls.title.setValue('Neuer Titel');
  f.component.fields.form.controls.description.setValue('Neue Beschreibung');
  f.component.photos.photoFilter.set('lighter');
  expect(f.component.fields.form.getRawValue()).toEqual({
    ...before,
    title: 'Neuer Titel',
    description: 'Neue Beschreibung',
  });
  expect(f.component.photos.photoSize()).toBeNull();
  expect(f.create).not.toHaveBeenCalled();
  expect(f.save).not.toHaveBeenCalled();
});
it('übergibt verzögertes Relisten ohne vorab berechneten Veröffentlichungstermin', async () => {
  const f = setup();
  await settle();
  const open = vi.spyOn(f.component, 'openPublication').mockResolvedValue();
  f.component.relist.relistTiming.set('delay');
  f.component.relist.relistMinutes.set(3);
  await f.component.submitRelisting();
  expect(open).toHaveBeenCalledOnce();
  expect(f.component.publicationSchedule()).toBeNull();
});
it('hält eine vergangene feste Uhrzeit vor der Speicherung zurück', async () => {
  const f = setup();
  await settle();
  const open = vi.spyOn(f.component, 'openPublication').mockResolvedValue();
  f.component.relist.relistTiming.set('scheduled');
  f.component.relist.relistScheduleForm.setValue({ date: '2000-01-01', time: '18:00' });
  await f.component.submitRelisting();
  expect(open).not.toHaveBeenCalled();
  expect(f.component.session.error()).toContain('Zukunft');
});

it('hält bei gewählter Ausgabegröße die Originaldateien im Editor unverändert', async () => {
  const f = setup();
  await settle();
  await publicationInput(f);
  const originals = f.component.photos.images();
  const files = originals.map((image) => image.file);
  vi.spyOn(f.component, 'openPublication').mockResolvedValue();
  f.component.photos.photoSize.set(1600);
  await f.component.submitRelisting();
  expect(f.component.photos.images()).toBe(originals);
  expect(f.component.photos.images().map((image) => image.file)).toEqual(files);
  expect(f.component.photos.photoSize()).toBe(1600);
});

it('speichert nur das zugeschnittene JPEG und belässt Größe, Filter und Rahmen für die Ausgabe', async () => {
  const f = setup();
  await settle();
  await publicationInput(f);
  const original = new File(['camera-original-Exif'], 'original.jpg', { type: 'image/jpeg' });
  const cropped = new File(['cropped-output'], 'crop.jpg', { type: 'image/jpeg' });
  const crop = { x: 0.25, y: 0, width: 0.5, height: 1, rotation: 0 as const };
  f.component.photos.images.update((images) =>
    images.map((image) => ({ ...image, originalFile: original, file: cropped, crop })),
  );
  f.component.photos.photoSize.set(1600);
  f.component.photos.photoFilter.set('lighter');
  f.component.photos.photoBorder.set('medium');
  await f.component.openPublication();
  expect(f.imageApi.upload).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    expect.any(File),
    undefined,
  );
  expect(await vi.mocked(f.imageApi.upload).mock.calls[0]![1].text()).toBe('cropped-output');
  expect(f.imageApi.renderDraftCrop).not.toHaveBeenCalled();
  expect(f.imageApi.savePhotoOptions).toHaveBeenCalledWith(expect.anything(), {
    resize: 1600,
    filter: 'lighter',
    border: 'medium',
    crops: {},
  });
  expect(await original.text()).toBe('camera-original-Exif');
});

it.each(['Drehen', 'Zuschneiden'])(
  'lädt nach dem %s im Fotostudio nur das fertige Bild hoch',
  async (operation) => {
    const f = setup();
    await settle();
    await publicationInput(f);
    const [image] = f.component.photos.images();
    const key = crypto.randomUUID();
    const original = image!.file!;
    f.component.studio.changeImages([{ ...image!, key, storagePath: null }]);

    const crop =
      operation === 'Drehen'
        ? { x: 0, y: 0, width: 1, height: 1, rotation: 90 as const }
        : { x: 0.25, y: 0, width: 0.5, height: 1, rotation: 0 as const };
    if (operation === 'Drehen') {
      f.component.studio.rotateSelectedPhoto90();
    } else {
      await f.component.studio.openSelectedPhotoCropper();
      const file = new File(['Ausschnitt'], 'crop.jpg', { type: 'image/jpeg' });
      f.component.studio.applySelectedPhotoCrop({
        crop,
        file,
        blob: file,
        dataUrl: 'data:image/jpeg;base64,',
        originalSize: original.size,
        compressedSize: file.size,
      });
    }

    await f.component.openPublication();

    expect(f.imageApi.upload).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.any(File),
      undefined,
    );
    expect(await vi.mocked(f.imageApi.upload).mock.calls[0]![1].text()).toBe(
      operation === 'Drehen' ? 'gerendert' : 'Ausschnitt',
    );
    expect(f.imageApi.renderDraftCrop).toHaveBeenCalledTimes(operation === 'Drehen' ? 1 : 0);
    expect(f.imageApi.setOrder).not.toHaveBeenCalled();
    expect(f.imageApi.savePhotoOptions).not.toHaveBeenCalled();
    expect(f.component.photos.images()[0]).toMatchObject({
      key: '2',
      crop: null,
      file: null,
      originalFile: null,
    });
    expect(f.component.photos.photoOptions().crops).toEqual({});
    expect(f.component.publication()?.draft.images.map(({ id }) => id)).toEqual(['2']);
  },
);

it('zeigt beim Relisten den Einzelrabatt des Originals und kann ihn ausdrücklich zurücksetzen', async () => {
  const source = localRelisting();
  const f = setup({}, source, false, {
    favoriteDiscount: {
      enabled: true,
      defaultOffer: { type: 'percentage', value: 5 },
      discountPercent: 20,
    },
  });
  await settle();
  expect(f.readListingDiscount).toHaveBeenCalledWith(
    { workspaceId: 'workspace-a', connectionId: 'account-a' },
    source.entry.externalId,
  );
  expect(f.component.discount.favoriteDiscountPercent()).toBe(20);
  f.component.discount.changeFavoriteDiscount(null);
  await f.component.submitRelisting();
  expect(f.startRelisting).toHaveBeenCalledWith(
    expect.objectContaining({ favoriteDiscountPercent: null }),
  );
});

it('sperrt Formularelemente ohne Wertverlust oder zusätzliche Inhaltsänderung', async () => {
  const f = setup();
  await settle();
  await publicationInput(f);
  const values = f.component.fields.form.getRawValue();
  const changed = vi.fn();
  const subscription = f.component.fields.form.valueChanges.subscribe(changed);
  f.component.session.draft.set({ ...draft, connectionId: 'account-a', relistExternalId: '98765' });
  f.component.studio.setImageEditing(true);
  await settle();
  expect(f.component.fields.form.controls.connectionId.disabled).toBe(true);
  expect(f.component.fields.form.controls.aiPhoto.disabled).toBe(true);
  expect(f.component.fields.form.getRawValue()).toEqual(values);
  f.component.studio.setImageEditing(false);
  f.component.session.draft.set(null);
  await settle();
  expect(f.component.fields.form.controls.aiPhoto.enabled).toBe(true);
  expect(f.component.fields.form.controls.connectionId.enabled).toBe(true);
  expect(f.component.fields.form.getRawValue()).toEqual(values);
  expect(changed).not.toHaveBeenCalled();
  subscription.unsubscribe();
});

it('kennzeichnet gesperrte Konten in der Zielkonto-Auswahl und erlaubt beim Relisten den Wechsel auf ein aktives Konto', async () => {
  const f = setup({}, undefined, false, { render: true });
  const connections = f.connections();
  const banned = { ...connections[0], accountBanned: true };
  const active = {
    ...connections[0],
    connectionId: 'account-b',
    externalAccountId: '999',
    displayName: 'Aktives Konto',
    accountBanned: false,
  };
  f.connections.set([banned, active]);
  await settle();
  expect(f.component.fields.accountOptions()).toContainEqual({
    value: banned.connectionId,
    label: banned.displayName,
    badge: { text: 'Konto gesperrt', tone: 'critical' },
  });
  expect(f.component.fields.relistAccountOptions()).toContainEqual({
    value: banned.connectionId,
    label: banned.displayName,
    badge: { text: 'Konto gesperrt', tone: 'critical' },
  });
  f.component.fields.form.controls.connectionId.setValue(banned.connectionId);
  await settle();
  expect(f.component.checks.canStartPublication()).toBe(false);
  f.fixture!.detectChanges();
  const root = f.fixture!.nativeElement as HTMLElement;
  const trigger = root.querySelector<HTMLButtonElement>('#vinted-draft-account')!;
  expect(trigger.querySelector('app-badge')?.textContent?.trim()).toBe('Konto gesperrt');
  expect(root.querySelector('#vinted-draft-account-error')).toBeNull();
  f.component.fields.form.controls.connectionId.setValue(active.connectionId);
  await settle();
  expect(f.component.checks.canStartPublication()).toBe(true);
});

it('zeigt den Inserats-Check mit KI-Steuerung über Preis und Versand und aktualisiert den Stand live', async () => {
  const f = setup({}, undefined, false, { render: true });
  await settle();

  const root = f.fixture!.nativeElement as HTMLElement;
  const sidebar = root.querySelector('[sidebar]');
  expect(sidebar).not.toBeNull();
  const aiBlock = sidebar?.querySelector('app-vinted-listing-ai');
  const healthCard = sidebar?.querySelector('app-vinted-listing-health-card');
  const photoStudioCard = sidebar?.querySelector('app-vinted-photo-studio-launcher');
  const priceCard = [...(sidebar?.querySelectorAll('app-card') ?? [])].find((card) =>
    card.textContent?.includes('Preis und Versand'),
  );
  expect(aiBlock).not.toBeNull();
  expect(healthCard).not.toBeNull();
  expect(photoStudioCard).not.toBeNull();
  expect(priceCard).toBeDefined();
  expect(
    aiBlock && photoStudioCard
      ? Boolean(aiBlock.compareDocumentPosition(photoStudioCard) & Node.DOCUMENT_POSITION_FOLLOWING)
      : false,
  ).toBe(true);
  expect(
    photoStudioCard && healthCard
      ? Boolean(
          photoStudioCard.compareDocumentPosition(healthCard) & Node.DOCUMENT_POSITION_FOLLOWING,
        )
      : false,
  ).toBe(true);
  expect(
    healthCard && priceCard
      ? Boolean(healthCard.compareDocumentPosition(priceCard) & Node.DOCUMENT_POSITION_FOLLOWING)
      : false,
  ).toBe(true);

  const initialScore = f.component.checks.listingHealth().score;
  f.component.fields.form.controls.title.setValue('Damen Kaschmir Schal');
  f.component.fields.form.controls.description.setValue(
    'Weicher Kaschmir-Schal in sehr gepflegtem Zustand, ideal für kühle Tage.\n\n#kaschmir #schal #damen #winter #accessoires',
  );
  f.component.fields.form.controls.price.setValue('29,00');
  await settle();

  expect(f.component.checks.listingHealth().score).toBeGreaterThan(initialScore);

  healthCard?.querySelector<HTMLButtonElement>('[data-health-toggle]')?.click();
  await settle();

  const checklistButtons = healthCard?.querySelectorAll<HTMLButtonElement>(
    '#vinted-listing-health-checklist button',
  );
  expect(checklistButtons?.length ?? 0).toBeGreaterThan(0);
});

it('öffnet das KI-Fotostudio auch bei neuen Inseraten verlustfrei und erlaubt KI-Hintergrundbearbeitung', async () => {
  const f = setup({}, undefined, false, { render: true });
  await settle();

  const file = new File([new Uint8Array([1, 2, 3])], 'schal.jpg', { type: 'image/jpeg' });
  f.component.photos.images.set([
    {
      key: 'photo-new-1',
      storagePath: null,
      file,
      originalFile: file,
      fileName: 'schal.jpg',
      previewUrl: 'blob:schal',
    },
  ]);
  f.component.fields.form.controls.title.setValue('Kaschmirschal Beige');
  f.component.fields.form.controls.price.setValue('35,00');
  await settle();

  const root = f.fixture!.nativeElement as HTMLElement;
  const studioButton = root.querySelector<HTMLButtonElement>('[data-photo-studio-opener] button');
  expect(studioButton).not.toBeNull();
  expect(studioButton?.disabled).toBe(false);

  studioButton?.click();
  await settle();

  expect(f.component.studio.photoStudioOpen()).toBe(true);
  expect(root.querySelector('app-vinted-photo-studio')).not.toBeNull();

  await f.component.studio.openBackgroundEditor();
  await settle();
  expect(f.component.studio.backgroundEditor()).not.toBeNull();
  f.component.studio.closeBackgroundEditor();

  f.component.studio.closePhotoStudio();
  await settle();

  expect(f.component.studio.photoStudioOpen()).toBe(false);
  expect(f.component.fields.form.controls.title.value).toBe('Kaschmirschal Beige');
  expect(f.component.fields.form.controls.price.value).toBe('35,00');
});

it('erstellt nach zwei neuen Hintergründen ein Tragebild aus dem bereits geladenen Original von Foto 2', async () => {
  const generateTryon = vi
    .fn<VintedPhotoTryonService['generateTryon']>()
    .mockResolvedValue(new Blob(['try-on'], { type: 'image/png' }));
  TestBed.overrideProvider(VintedMediaLibraryService, {
    useValue: { saveBestEffort: vi.fn().mockResolvedValue(undefined) },
  });
  TestBed.overrideProvider(VintedPhotoTryonService, {
    useValue: { listTemplates: vi.fn().mockResolvedValue([]), generateTryon },
  });
  const source = localRelisting();
  const imageUrls = ['title', 'detail'].map((name) => `https://images1.vinted.net/${name}.jpg`);
  const f = setup({}, { ...source, entry: { ...source.entry, imageUrls } }, false, {
    render: true,
  });
  await settle();
  const originals = imageUrls.map((url) => new Blob([url], { type: 'image/jpeg' }));
  vi.mocked(f.photoSources.read)
    .mockResolvedValueOnce(originals[0]!)
    .mockResolvedValueOnce(originals[1]!)
    .mockRejectedValue(new Error('Das Originalfoto konnte nicht geladen werden.'));
  vi.mocked(f.imageApi.uploadBackgroundReplacement)
    .mockResolvedValueOnce('new-title-background')
    .mockResolvedValueOnce('new-detail-background');

  const root = f.fixture!.nativeElement as HTMLElement;
  root.querySelector<HTMLButtonElement>('[data-photo-studio-opener] button')!.click();
  await settle();
  const series = await f.component.studio.openBackgroundEditor();
  expect(series?.seriesPhotos).toHaveLength(2);
  await f.component.studio.acceptBackgroundSeries(
    await Promise.all(
      series!.seriesPhotos.map(async (photo) => ({
        key: photo.key,
        source: await photo.loadOriginal(),
        file: new Blob([photo.key], { type: 'image/png' }),
      })),
    ),
  );
  f.component.studio.selectRelistPhoto(1);
  await settle();
  root.querySelector<HTMLButtonElement>('#vinted-photo-studio-tab-tryon')!.click();
  await settle();
  root.querySelector<HTMLButtonElement>('[data-tryon-generate] button')!.click();
  await settle();

  expect(generateTryon).toHaveBeenCalledOnce();
  expect(generateTryon.mock.calls[0]?.[0].productBlob).toBe(originals[1]);
  expect(f.photoSources.read).toHaveBeenCalledTimes(2);
  root.querySelector<HTMLButtonElement>('[data-tryon-accept] button')!.click();
  await settle();
  expect(f.component.photos.images()).toHaveLength(3);
  expect(
    f.component.photos
      .images()
      .slice(0, 2)
      .every((photo) => photo.previewUrl.startsWith('blob:')),
  ).toBe(true);
});

it('behält mehrere Farben und Materialien beim Kategoriewechsel und lässt Auswahlfelder bei Teilauswahl stabil sichtbar', async () => {
  const { component } = setup();
  await settle();
  component.fields.form.patchValue({
    connectionId: 'account-a',
    categoryId: '1223',
    colors: 'Schwarz, Weiß',
    materials: 'Baumwolle, Polyester',
  });
  await settle();

  component.fields.form.controls.categoryId.setValue('2738');
  await settle();

  expect(component.fields.form.controls.colors.value).toBe('Schwarz, Weiß');
  expect(component.fields.content().categoryId).toBe(2738);
  expect(component.fields.content().colorLabels).toEqual(['Schwarz', 'Weiß']);
  expect(component.fields.content().materialLabels).toEqual(['Baumwolle', 'Polyester']);

  // Auch wenn ein anderes Feld ein nicht auflösbares Alt-Label trägt, darf die Inline-Farbauswahl
  // die Kategorie-Auswahlfelder nicht ausblenden oder einen Auswahlfehler auslösen.
  component.fields.form.controls.materials.setValue('Unbekannter Altstoff');
  const schema = component.fields.categorySchema()!;
  const chosenColor = schema.fields
    .find((field) => field.field === 'color')!
    .choices.find((choice) => choice.label === 'Blau')!;
  const fullSelection = buildVintedListingFieldSelection(schema, {
    sizeId: null,
    conditionId: null,
    colorIds: [chosenColor.id!],
    materialIds: [],
    packageSizeId: null,
  });
  component.fields.selectFields({ ...fullSelection, fields: ['color'] }, true);
  await settle();

  expect(component.fields.contentError()).toBeNull();
  expect(component.fields.content().categoryId).toBe(2738);
  expect(component.fields.content().colorLabels).toEqual(['Blau']);
  expect(component.fields.categorySchema()?.categoryId).toBe(2738);
  expect(component.fields.categorySchema()?.fields.map((field) => field.field)).toEqual(
    expect.arrayContaining(['size', 'condition', 'color', 'material', 'package']),
  );
});

it('zeigt übernommene KI-Hintergründe sofort in der Galerie-Vorschau und übernimmt Fotos aus der Mediathek', async () => {
  const f = setup({}, undefined, false, { render: true });
  await settle();

  const original = new File([new Uint8Array([1, 2, 3])], 'hoodie.jpg', { type: 'image/jpeg' });
  f.component.photos.images.set([
    {
      key: 'photo-gallery-1',
      storagePath: null,
      file: original,
      originalFile: original,
      fileName: 'hoodie.jpg',
      previewUrl: 'blob:original-hoodie',
    },
  ]);
  await settle();

  await f.component.studio.openBackgroundEditor();
  await f.component.studio.acceptBackgroundReplacement(new Blob(['ai-bg'], { type: 'image/png' }));
  await settle();

  expect(f.component.photos.images()[0]?.previewUrl).toMatch(/^blob:/);
  expect(await f.component.photos.images()[0]?.file?.text()).toBe('ai-bg');
  expect(f.component.photos.canAdjustSelectedPhoto()).toBe(true);
  expect(f.component.photos.photoOptions().backgroundReplacements).toBeUndefined();
  expect(f.imageApi.uploadBackgroundReplacement).not.toHaveBeenCalled();

  const fromLibrary = new File([new Uint8Array([4, 5, 6])], 'ki-bild.webp', {
    type: 'image/webp',
  });
  f.component.studio.addMediaLibraryPhotos({ files: [fromLibrary], includesAi: true });
  await settle();

  expect(f.component.photos.images()).toHaveLength(2);
  expect(f.component.photos.images()[1]?.fileName).toBe('ki-bild.webp');
});

it('gruppiert mehrere mit KI ersetzte Inseratsbilder automatisch in einem KI-Ordner', async () => {
  const createFolderBestEffort = vi.fn().mockResolvedValue({
    id: 'ai-folder-1',
    workspaceId: 'ws-1',
    kind: 'ai_listing',
    name: 'Carhartt Detroit Jacket M',
    createdAt: '2026-12-15T23:00:00Z',
    updatedAt: '2026-12-15T23:00:00Z',
  });
  const saveBestEffort = vi.fn().mockResolvedValue({ saved: true });
  TestBed.overrideProvider(VintedMediaLibraryService, {
    useValue: { createFolderBestEffort, saveBestEffort },
  });

  const f = setup({}, undefined, false, { render: true });
  await settle();
  f.component.fields.form.controls.title.setValue('Carhartt Detroit Jacket M');
  const photo1 = new File([new Uint8Array([1, 2, 3])], 'front.jpg', { type: 'image/jpeg' });
  const photo2 = new File([new Uint8Array([4, 5, 6])], 'back.jpg', { type: 'image/jpeg' });
  f.component.photos.images.set([
    {
      key: 'photo-1',
      storagePath: null,
      file: photo1,
      originalFile: photo1,
      fileName: 'front.jpg',
      previewUrl: 'blob:front',
    },
    {
      key: 'photo-2',
      storagePath: null,
      file: photo2,
      originalFile: photo2,
      fileName: 'back.jpg',
      previewUrl: 'blob:back',
    },
  ]);
  vi.mocked(f.imageApi.uploadBackgroundReplacement)
    .mockResolvedValueOnce('bg-1')
    .mockResolvedValueOnce('bg-2');
  await settle();

  const series = await f.component.studio.openBackgroundEditor();
  expect(series?.seriesPhotos).toHaveLength(2);
  await f.component.studio.acceptBackgroundSeries(
    await Promise.all(
      series!.seriesPhotos.map(async (photo) => ({
        key: photo.key,
        source: await photo.loadOriginal(),
        file: new Blob([photo.key], { type: 'image/png' }),
      })),
    ),
  );
  await settle();

  expect(createFolderBestEffort).toHaveBeenCalledWith(
    'workspace-a',
    'Carhartt Detroit Jacket M',
    'ai_listing',
  );
  expect(saveBestEffort).toHaveBeenCalledTimes(2);
  expect(saveBestEffort).toHaveBeenNthCalledWith(
    1,
    'workspace-a',
    expect.any(Blob),
    expect.objectContaining({ source: 'ai_background', folderId: 'ai-folder-1' }),
  );
  expect(saveBestEffort).toHaveBeenNthCalledWith(
    2,
    'workspace-a',
    expect.any(Blob),
    expect.objectContaining({ source: 'ai_background', folderId: 'ai-folder-1' }),
  );
});

it('behält die Kategoriequelle bei Hintergrund-Syncs der Konten stabil bei', async () => {
  const f = setup();
  await settle();
  const initialSource = f.component.fields.categorySource();
  expect(initialSource).toBeTruthy();

  f.connections.set([{ ...account }]);
  await settle();

  expect(f.component.fields.categorySource()).toBe(initialSource);
});

it('zeigt Standard-Artikeldetails und Rabatt bereits ohne Zielkonto und übernimmt sie nach Kategoriewahl', async () => {
  const f = setup();
  f.connections.set([account, { ...account, connectionId: 'account-b', displayName: 'Konto B' }]);
  await settle();

  expect(f.component.fields.form.controls.connectionId.value).toBeNull();
  expect(f.component.fields.categories().length).toBeGreaterThan(0);
  expect(f.component.discount.favoriteDiscountVisible()).toBe(true);
  const standardFields = f.component.fields
    .displayFieldSchema()
    ?.fields.map((entry) => entry.field);
  expect(standardFields).toEqual(['condition', 'color', 'package']);

  f.component.fields.selectFields(
    {
      categoryId: 0,
      fields: ['condition', 'color', 'package'],
      values: {
        attributes: {},
        sizeId: null,
        sizeLabel: '',
        conditionId: 3,
        conditionLabel: 'Sehr gut',
        colorIds: [1],
        colorLabels: ['Schwarz'],
        materialIds: [],
        materialLabels: [],
        packageSizeId: 2,
      },
      packageLabel: 'Mittel',
    },
    true,
  );
  f.component.discount.changeFavoriteDiscount(12);
  expect(f.component.fields.content()).toMatchObject({
    categoryId: null,
    conditionLabel: 'Sehr gut',
    colorLabels: ['Schwarz'],
    packageSizeId: 2,
  });
  expect(f.component.discount.favoriteDiscountPercent()).toBe(12);

  await f.component.drafts.save();
  expect(f.create).toHaveBeenLastCalledWith(
    'workspace-a',
    expect.objectContaining({
      categoryId: null,
      conditionLabel: 'Sehr gut',
      colorLabels: ['Schwarz'],
      packageSizeId: 2,
    }),
    null,
    expect.any(String),
    undefined,
    12,
  );

  f.component.fields.form.controls.categoryId.setValue('1223');
  await settle();
  expect(f.component.fields.content()).toMatchObject({
    categoryId: 1223,
    conditionLabel: 'Sehr gut',
    colorLabels: ['Schwarz'],
    packageSizeId: 2,
  });
  expect(
    f.component.fields.displayFieldSchema()?.fields.some((entry) => entry.field === 'size'),
  ).toBe(true);
});

it('lädt abgelaufene signierte Entwurfsfotos beim Zuschneiden und im Fotostudio über Storage frisch nach', async () => {
  const f = setup();
  await settle();
  const freshBlob = new Blob([new Uint8Array([9, 8, 7])], { type: 'image/jpeg' });
  const downloadOriginal = vi.fn().mockResolvedValue(freshBlob);
  Object.assign(f.imageApi, { downloadOriginal });
  vi.spyOn(f.component.photos.photoSources, 'read').mockRejectedValue(
    new Error('Das Originalfoto konnte nicht geladen werden. Versuche es erneut.'),
  );
  const storedPhoto = {
    key: 'img-1',
    storagePath: 'workspace-a/draft-1/photo.jpg',
    file: null,
    fileName: 'photo.jpg',
    previewUrl: 'https://storage.example/expired-token',
  };

  const cropFile = await f.component.photos.readCropPhoto(storedPhoto);
  expect(cropFile.name).toBe('photo.jpg');
  expect(cropFile.size).toBe(3);

  const studioBlob = await f.component.studio.readStudioOriginal(storedPhoto);
  expect(studioBlob).toBe(freshBlob);
  expect(downloadOriginal).toHaveBeenCalledWith('workspace-a/draft-1/photo.jpg');
});

it('lässt direkt übernommene KI-Bilder zuschneiden und lädt sie beim Speichern als reguläres Entwurfsfoto hoch', async () => {
  const f = setup();
  await settle();
  const original = new File([new Uint8Array([1, 2, 3])], 'jacke.jpg', { type: 'image/jpeg' });
  f.component.photos.images.set([
    {
      key: 'photo-ai-crop',
      storagePath: null,
      file: original,
      originalFile: original,
      fileName: 'jacke.jpg',
      previewUrl: 'blob:jacke-original',
    },
  ]);

  await f.component.studio.openBackgroundEditor();
  await f.component.studio.acceptBackgroundReplacement(new Blob(['ki-neu'], { type: 'image/png' }));
  expect(f.component.photos.canAdjustSelectedPhoto()).toBe(true);

  // Ein zweiter KI-Lauf in derselben Sitzung vor dem Speichern startet wieder vom Original, nicht vom KI-Ersatz.
  const secondRun = await f.component.studio.openBackgroundEditor();
  expect(await secondRun?.source.arrayBuffer()).toEqual(await original.arrayBuffer());
  f.component.studio.closeBackgroundEditor();

  await f.component.studio.openSelectedPhotoCropper();
  expect(f.component.studio.croppingPhotoFile()).not.toBeNull();
  f.component.studio.applySelectedPhotoCrop({
    file: new File(['cropped'], 'jacke.jpg', { type: 'image/jpeg' }),
    blob: new Blob(['cropped'], { type: 'image/jpeg' }),
    dataUrl: 'data:image/jpeg;base64,AA==',
    originalSize: 6,
    compressedSize: 7,
    crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8, rotation: 0 },
  });
  expect(f.component.photos.images()[0]?.crop).toEqual({
    x: 0.1,
    y: 0.1,
    width: 0.8,
    height: 0.8,
    rotation: 0,
  });

  const uploadSpy = vi.mocked(f.imageApi.upload);
  uploadSpy.mockImplementation(async (current, file) => ({
    ...current,
    revision: current.revision + 1,
    images: [
      ...current.images,
      {
        id: '9',
        storagePath: 'workspace-a/1/9.jpg',
        fileName: file.name,
        mimeType: 'image/jpeg',
        byteSize: file.size,
      },
    ],
  }));
  const savePhotoOptionsSpy = vi.mocked(f.imageApi.savePhotoOptions);

  await f.component.drafts.save();
  expect(f.component.session.error()).toBeNull();
  expect(f.imageApi.uploadBackgroundReplacement).not.toHaveBeenCalled();
  expect(uploadSpy).toHaveBeenCalledOnce();
  expect(await uploadSpy.mock.calls[0]?.[1].text()).toBe('cropped');
  expect(uploadSpy.mock.calls[0]?.[1].type).toBe('image/jpeg');
  expect(savePhotoOptionsSpy).not.toHaveBeenCalled();
  expect(f.component.photos.photoOptions()).toEqual({ resize: null, crops: {} });
  expect(f.component.photos.directBackgroundOriginals()).toEqual({});
});
