import { VintedCategoryFieldStore } from '../../services/vinted-category-field.store';
import {
  resolveVintedListingBasicEditIntent,
  resolveVintedListingEditIntent,
  type VintedListingEditIntent,
} from '../../../../../../../../supabase/functions/_shared/vinted-listing-edit-intent.mjs';
import { vintedListingCategorySource } from '../../models/vinted-listing-category-source';
import type { VintedSellingTreeNode } from '../../../../../../../../supabase/functions/_shared/vinted-selling-tree.mjs';
import { VintedListingCategoryService } from '../../services/vinted-listing-category.service';
import { CategoryPickerComponent } from '../../../../../../shared/components/category-picker/category-picker.component';
import { signal } from '@angular/core';
import { AuthService } from '../../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';
import { NumberInputComponent } from '../../../../../../shared/components/number-input/number-input.component';
import { VintedFavoriteDiscountFieldComponent } from '../../../messages/components/vinted-favorite-discount-field/vinted-favorite-discount-field.component';
import { VintedFavoriteMessageApiService } from '../../../messages/services/vinted-favorite-message-api.service';
import { VintedBackgroundTemplateService } from '../../../photos/services/vinted-background-template.service';
import { VintedListingPhotoSourceService } from '../../../photos/services/vinted-listing-photo-source.service';
import { VintedListingImageService } from '../../../photos/services/vinted-listing-image.service';
import { VintedMediaLibraryService } from '../../../photos/services/vinted-media-library.service';
import { VintedExistingListingPhotoStudioComponent } from '../../../photos/components/vinted-photo-studio/vinted-existing-listing-photo-studio.component';
import type { ListingFavoriteDiscount } from '../../../messages/models/vinted-favorite-messages';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { VintedListingOperationStore } from '../../services/vinted-listing-operation.store';
import { BehaviorSubject } from 'rxjs';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import axe from 'axe-core';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { AttributePickerComponent } from '../../../../../../shared/components/attribute-picker/attribute-picker.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { CustomCheckboxComponent } from '../../../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { CustomSelectComponent } from '../../../../../../shared/components/custom-select/custom-select.component';
import { EntryPageLayoutComponent } from '../../../../../../shared/components/entry-page-layout/entry-page-layout.component';
import { ImageCropperModalComponent } from '../../../../../../shared/components/image-cropper-modal/image-cropper-modal.component';
import { ProductMediaEditorComponent } from '../../../../../../shared/components/product-media-editor/product-media-editor.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import { ToastService } from '../../../../../../shared/components/toast/toast.service';
import { ProductThumbnailComponent } from '../../../../../../shared/components/product-thumbnail/product-thumbnail.component';
import { ProductGalleryComponent } from '../../../../../../shared/components/product-gallery/product-gallery.component';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { VintedListingAgeComponent } from '../vinted-listing-age/vinted-listing-age.component';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import { TwoColumnLayoutComponent } from '../../../../../../shared/components/two-column-layout/two-column-layout.component';
import { VintedListingMetricsComponent } from '../vinted-listings/vinted-listing-metrics.component';
import { VintedListingDetailComponent } from './vinted-listing-detail.component';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import { parseMarketplacePage } from '../../../../shared/models/marketplace-response';
import { createMarketplaceFixtures } from '../../../../shared/testing/marketplace-fixtures';
import type { MarketplaceEntry } from '../../../../shared/models/marketplace-read.models';
import { listingCurrentContentFixture } from '../../../../../../../../services/marketplace-worker/test/fixtures/vinted-listing-current-content';

const account = createMarketplaceFixtures().connections[0];
const photoSource = {
  read: vi
    .fn()
    .mockResolvedValue(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })),
};
const entry = (id: string, text = '', listingContent?: MarketplaceEntry['listingContent']) =>
  parseMarketplacePage(
    {
      items: [
        {
          ...account,
          id,
          title: id,
          imageUrl: `https://images.example.test/${id}.webp`,
          imageUrls: [
            `https://images.example.test/${id}.webp`,
            `https://images.example.test/${id}-2.webp`,
          ],
          text,
          textState: 'loaded',
          ...(listingContent ? { listingContent } : {}),
        },
      ],
      total: 1,
      nextCursor: null,
    },
    account,
  ).items[0];
async function settle() {
  TestBed.tick();
  for (let i = 0; i < 8; i++) await Promise.resolve();
  TestBed.tick();
}
function setup(items: MarketplaceEntry[] = [], queryParams: Record<string, string> = {}) {
  const listingImages = {
    stageEditImages: vi.fn().mockResolvedValue({ 'fb:2': 'fb:22' }),
    renderLook: vi.fn(),
    downloadOriginal: vi.fn().mockResolvedValue(new Blob(['image'], { type: 'image/jpeg' })),
  };
  const params = new BehaviorSubject(
    convertToParamMap({ connectionId: account.connectionId, entryId: 'a' }),
  );
  const query = new BehaviorSubject(convertToParamMap(queryParams));
  const favoriteMessages = {
    readListingDiscount: vi
      .fn<VintedFavoriteMessageApiService['readListingDiscount']>()
      .mockResolvedValue({ enabled: false, defaultOffer: null, discountPercent: null }),
    saveListingDiscount: vi
      .fn<VintedFavoriteMessageApiService['saveListingDiscount']>()
      .mockResolvedValue(undefined),
  };
  const readPublication = vi.fn().mockImplementation(async (_: string, id: string) => entry(id));
  const store = {
    connections: signal([account]),
    selectedConnection: signal(account),
    selectionVersion: signal(1),
    canManage: signal(true),
    loading: signal(false),
    loadingSnapshot: signal(false),
    snapshot: signal({
      ...account,
      publications: { items, total: items.length, nextCursor: null },
    }),
    listingMetricChanges: signal({}),
    consumeListingMetricChanges: () => ({}),
    readPublication,
    cachedListingDescription: vi
      .fn<(connectionId: string, item: MarketplaceEntry) => string | null>()
      .mockImplementation((_connectionId, item) => item.text ?? ''),
    saveListingIntent:
      vi.fn<
        (connectionId: string, entryId: string, intent: VintedListingEditIntent) => Promise<void>
      >(),
  };
  // Spielt den Dienst nach: Er führt den eingereihten Auftrag aus, die Komponente reicht ihn nur ein.
  const server = {
    readListingEdit: vi
      .fn()
      .mockResolvedValue({ title: 'Fresh', description: 'Fresh', price: '12' }),
    saveListingEdit: vi.fn().mockResolvedValue(undefined),
    readListingContent: vi.fn().mockImplementation(async () => listingCurrentContentFixture()),
    saveListingContent: vi.fn().mockResolvedValue(undefined),
  };
  store.saveListingIntent.mockImplementation(async (connectionId, entryId, intent) => {
    if (!intent.base) {
      const fields = resolveVintedListingBasicEditIntent(
        intent,
        await server.readListingEdit(connectionId, entryId),
      );
      await server.saveListingEdit(connectionId, entryId, fields);
      return;
    }
    const result = resolveVintedListingEditIntent(
      intent,
      await server.readListingContent(connectionId, entryId),
    );
    await server.saveListingContent(
      connectionId,
      entryId,
      result.base,
      result.content,
      ...(result.photos ? [result.photos] : []),
    );
  });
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
          source: vi.fn(
            (_connectionId: string, remember: (node: VintedSellingTreeNode) => void) => {
              const categories = [
                {
                  id: 5496,
                  parentId: null,
                  title: 'Modeaccessoires',
                  path: 'Modeaccessoires',
                  isLeaf: false,
                },
                {
                  id: 5555,
                  parentId: 5496,
                  title: 'Tücher & Schals',
                  path: 'Modeaccessoires > Tücher & Schals',
                  isLeaf: true,
                },
                {
                  id: 582,
                  parentId: null,
                  title: 'Trainingsanzüge',
                  path: 'Herren > Sportartikel > Trainingsanzüge',
                  isLeaf: true,
                },
              ];
              categories.forEach(remember);
              return vintedListingCategorySource(categories);
            },
          ),
          read: vi.fn(),
        },
      },
      { provide: AuthService, useValue: { currentUser: signal({ id: 'price-user' }) } },
      {
        provide: WorkspaceService,
        useValue: { currentWorkspace: signal({ id: account.workspaceId }) },
      },
      {
        provide: ActivatedRoute,
        useValue: {
          paramMap: params,
          queryParamMap: query,
          snapshot: { paramMap: params.value, queryParamMap: query.value },
        },
      },
      {
        provide: Router,
        useValue: {
          navigate: vi.fn(async () => {
            query.next(convertToParamMap({}));
            return true;
          }),
        },
      },
      { provide: MarketplaceAccountStore, useValue: store },
      { provide: VintedFavoriteMessageApiService, useValue: favoriteMessages },
      { provide: VintedListingPhotoSourceService, useValue: photoSource },
      { provide: VintedListingImageService, useValue: listingImages },
      { provide: VintedMediaLibraryService, useValue: {} },
      { provide: VintedBackgroundTemplateService, useValue: { listTemplates: async () => [] } },
    ],
  });
  const component = TestBed.runInInjectionContext(() => new VintedListingDetailComponent());
  return { component, store, server, params, favoriteMessages, listingImages };
}
let restoreRendering: (() => void) | undefined;
beforeAll(async () => {
  const shared = 'src/app/shared/components/';
  restoreRendering = await prepareMarketplaceRendering([
    {
      type: VintedExistingListingPhotoStudioComponent,
      path: 'src/app/features/marketplaces/vinted/photos/components/vinted-photo-studio/vinted-existing-listing-photo-studio.component.ts',
    },
    {
      type: CategoryPickerComponent,
      path: shared + 'category-picker/category-picker.component.ts',
    },
    {
      type: VintedFavoriteDiscountFieldComponent,
      path: 'src/app/features/marketplaces/vinted/messages/components/vinted-favorite-discount-field/vinted-favorite-discount-field.component.ts',
    },
    { type: NumberInputComponent, path: shared + 'number-input/number-input.component.ts' },
    {
      type: ProductGalleryComponent,
      path: shared + 'product-gallery/product-gallery.component.ts',
    },
    { type: BadgeComponent, path: shared + 'badge/badge.component.ts' },
    {
      type: VintedListingAgeComponent,
      path: 'src/app/features/marketplaces/vinted/listings/components/vinted-listing-age/vinted-listing-age.component.ts',
    },
    {
      type: VintedListingDetailComponent,
      path: 'src/app/features/marketplaces/vinted/listings/components/vinted-listing-detail/vinted-listing-detail.component.ts',
    },
    {
      type: VintedListingMetricsComponent,
      path: 'src/app/features/marketplaces/vinted/listings/components/vinted-listings/vinted-listing-metrics.component.ts',
    },
    {
      type: AttributePickerComponent,
      path: shared + 'attribute-picker/attribute-picker.component.ts',
    },
    { type: ButtonComponent, path: shared + 'button/button.component.ts' },
    { type: CardComponent, path: shared + 'card/card.component.ts' },
    {
      type: CustomCheckboxComponent,
      path: shared + 'custom-checkbox/custom-checkbox.component.ts',
    },
    { type: CustomSelectComponent, path: shared + 'custom-select/custom-select.component.ts' },
    {
      type: EntryPageLayoutComponent,
      path: shared + 'entry-page-layout/entry-page-layout.component.ts',
    },
    {
      type: ProductMediaEditorComponent,
      path: shared + 'product-media-editor/product-media-editor.component.ts',
    },
    {
      type: ImageCropperModalComponent,
      path: shared + 'image-cropper-modal/image-cropper-modal.component.ts',
    },
    { type: ModalShellComponent, path: shared + 'modal-shell/modal-shell.component.ts' },
    { type: NoticeBannerComponent, path: shared + 'notice-banner/notice-banner.component.ts' },
    {
      type: ProductThumbnailComponent,
      path: shared + 'product-thumbnail/product-thumbnail.component.ts',
    },
    { type: TextFieldComponent, path: shared + 'text-field/text-field.component.ts' },
    {
      type: TwoColumnLayoutComponent,
      path: shared + 'two-column-layout/two-column-layout.component.ts',
    },
  ]);
});
afterAll(() => restoreRendering?.());
afterEach(() => TestBed.resetTestingModule());

describe('Reaktive Inseratdetails', () => {
  it('zeigt KI-Texte, Bilderstellung und Inserats-Check in der richtigen Reihenfolge', async () => {
    const listing = listingCurrentContentFixture();
    const { store, server } = setup([
      { ...entry('a', listing.content.description), listingContent: listing.content },
    ]);
    const fixture = TestBed.createComponent(VintedListingDetailComponent);
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();

    const sidebar = (fixture.nativeElement as HTMLElement).querySelector('[sidebar]')!;
    const sequence = Array.from(sidebar.children).slice(0, 3);
    expect(sequence[0]?.tagName.toLowerCase()).toBe('app-vinted-listing-ai');
    expect(sequence[1]?.textContent).toContain('KI-Bild erstellen & bearbeiten');
    expect(sequence[2]?.tagName.toLowerCase()).toBe('app-vinted-listing-health-card');
    expect(server.readListingContent).not.toHaveBeenCalled();
    expect(store.saveListingIntent).not.toHaveBeenCalled();
  });

  it('übernimmt KI-Texte lokal, ohne Preis, Kategorie oder Fotos zum Anbieter zu schreiben', async () => {
    const listing = listingCurrentContentFixture();
    const { component, store } = setup([
      { ...entry('a', listing.content.description), listingContent: listing.content },
    ]);
    await settle();
    component.fields.form.controls.description.setValue('');
    const snapshot = component.fields.form.getRawValue();
    const score = component.listingHealth().score;
    expect(component.listingAiInput()?.textOnly).toBe(true);
    component.applyListingAi({
      title: 'KI-Testtitel',
      description: 'Eine Beschreibung für das Inserat.',
    });
    expect(component.fields.form.getRawValue()).toEqual({
      ...snapshot,
      title: 'KI-Testtitel',
      description: 'Eine Beschreibung für das Inserat.',
    });
    expect(component.listingHealth().score).toBeGreaterThan(score);
    expect(store.saveListingIntent).not.toHaveBeenCalled();
  });

  it('öffnet die Bilderstellung aus dem vorhandenen Inserat und behält Fotos und Text unverändert', async () => {
    const listing = listingCurrentContentFixture();
    const { store } = setup([
      { ...entry('a', listing.content.description), listingContent: listing.content },
    ]);
    const fixture = TestBed.createComponent(VintedListingDetailComponent);
    fixture.detectChanges();
    await settle();
    const component = fixture.componentInstance;
    const root = fixture.nativeElement as HTMLElement;
    const originalPhotos = component.photos.keys();
    component.fields.form.controls.title.setValue('Mein noch nicht gespeicherter Titel');
    fixture.detectChanges();

    const studioButton = Array.from(root.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('KI-Bild erstellen & bearbeiten'),
    );
    expect(studioButton).toBeDefined();
    studioButton?.click();
    fixture.detectChanges();
    await settle();
    expect(root.querySelector('app-vinted-photo-studio')).not.toBeNull();
    root.querySelector<HTMLButtonElement>('#vinted-photo-studio-tab-adjust')!.click();
    fixture.detectChanges();
    const look = root.querySelector('#vinted-photo-studio-panel-adjust')!;
    expect(root.querySelector('#vinted-photo-studio-tab-light')).not.toBeNull();
    // Der Zuschnitt bleibt beim Bearbeiten in der Fotobox des Inserats.
    expect(look.textContent).not.toContain('Zuschneiden');
    expect(look.textContent).not.toContain('90° drehen');

    const back = Array.from(root.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Fertig & zurück'),
    );
    back?.click();
    fixture.detectChanges();
    expect(root.querySelector('app-vinted-photo-studio')).toBeNull();
    expect(component.fields.form.controls.title.value).toBe('Mein noch nicht gespeicherter Titel');
    expect(component.photos.keys()).toEqual(originalPhotos);
    expect(store.saveListingIntent).not.toHaveBeenCalled();
  });

  it('zeigt den Einzelrabatt und speichert das Zurücksetzen ohne Vinted-Aktion', async () => {
    const item = { ...entry('a'), externalId: '721', price: 40, currency: 'EUR' };
    const { favoriteMessages, store } = setup([item]);
    favoriteMessages.readListingDiscount.mockResolvedValue({
      enabled: true,
      defaultOffer: { type: 'percentage', value: 5 },
      discountPercent: 10,
    });
    const fixture = TestBed.createComponent(VintedListingDetailComponent);
    fixture.detectChanges();
    await settle();
    fixture.componentInstance.edit();
    await settle();
    fixture.detectChanges();

    const field = (fixture.nativeElement as HTMLElement).querySelector(
      'app-vinted-favorite-discount-field',
    );
    expect(field?.textContent).toContain('10');
    const percentage = field?.querySelector('input');
    expect(percentage?.value).toBe('10');
    if (!percentage) throw new Error('Rabattfeld fehlt');
    percentage.value = '';
    percentage.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(field?.textContent).toContain('5');
    expect(favoriteMessages.readListingDiscount).toHaveBeenCalledWith(item, '721');
    await fixture.componentInstance.save();
    expect(favoriteMessages.saveListingDiscount).toHaveBeenCalledWith(item, '721', null);
    expect(store.saveListingIntent).not.toHaveBeenCalled();
  });

  it('behält gemischte Änderungen beim Rabattfehler und übergibt nur Inseratdaten an Vinted', async () => {
    const item = { ...entry('a'), externalId: '721', price: 40, currency: 'EUR' };
    const { component, favoriteMessages, store } = setup([item]);
    favoriteMessages.readListingDiscount.mockResolvedValue({
      enabled: true,
      defaultOffer: null,
      discountPercent: null,
    });
    favoriteMessages.saveListingDiscount.mockRejectedValueOnce(new Error('Speicherfehler'));
    store.saveListingIntent.mockRejectedValueOnce(new Error('Vinted-Fehler'));
    await settle();
    component.edit();
    await settle();
    component.fields.form.controls.price.setValue('35,50');
    expect(component.favoriteDiscountPriceCents()).toBe(3550);
    component.favoriteDiscountPercent.set(51);
    expect(component.canSave()).toBe(false);
    await component.save();
    expect(favoriteMessages.saveListingDiscount).not.toHaveBeenCalled();

    component.favoriteDiscountPercent.set(20);
    await component.save();
    expect(component.editing()).toBe(true);
    expect(component.favoriteDiscountError()).toContain('konnte nicht gespeichert werden');
    expect(component.fields.form.controls.price.value).toBe('35,50');
    expect(component.favoriteDiscountPercent()).toBe(20);
    expect(store.saveListingIntent).not.toHaveBeenCalled();

    await component.save();
    await component.savingTask;
    expect(favoriteMessages.saveListingDiscount).toHaveBeenLastCalledWith(item, '721', 20);
    expect(store.saveListingIntent.mock.calls[0]?.[2].fields.price).toBe('35,50');
    expect(store.saveListingIntent.mock.calls[0]?.[2]).not.toHaveProperty('discountPercent');
    expect(TestBed.inject(VintedListingOperationStore).entries()[0]).toMatchObject({
      state: 'error',
      message: 'Vinted-Fehler',
    });
  });

  it.each(['Abbrechen', 'Speichern'])(
    'verwirft nach %s den alten Rabattabruf für dasselbe Inserat',
    async (action) => {
      const item = { ...entry('a'), externalId: '721', price: 40, currency: 'EUR' };
      const { component, favoriteMessages } = setup([item]);
      let resolveFirstRead: (settings: ListingFavoriteDiscount) => void = () => undefined;
      favoriteMessages.readListingDiscount
        .mockReturnValueOnce(new Promise((resolve) => (resolveFirstRead = resolve)))
        .mockResolvedValueOnce({ enabled: true, defaultOffer: null, discountPercent: 20 });
      await settle();
      component.edit();
      if (action === 'Abbrechen') component.cancelEdit();
      else {
        component.fields.form.patchValue({ title: 'Neuer Titel', price: '12' });
        await component.save();
      }

      component.edit();
      await settle();
      expect(component.favoriteDiscountPercent()).toBe(20);
      resolveFirstRead({ enabled: true, defaultOffer: null, discountPercent: 10 });
      await settle();
      expect(component.favoriteDiscountPercent()).toBe(20);
    },
  );

  it.each([0, 1])(
    'bearbeitet alle vier lokalen Fotos schon mit %i Vinted-Bildadressen',
    async (count) => {
      const listing = listingCurrentContentFixture();
      const originals = [1, 2, 3, 4].map((id) => 'https://private.example.test/' + id);
      const provider = [1, 2, 3, 4].map((id) => 'https://images.example.test/' + id + '.webp');
      const item = {
        ...entry('a', listing.content.description),
        listingContent: listing.content,
        localImageIds: ['1', '2', '3', '4'],
        localImagePaths: { '2': 'workspace-a/5/file2.jpg' },
        providerImageUrls: provider.slice(0, count),
        title: listing.content.title,
        price: 20.5,
        imageUrl: originals[0],
        imageUrls: originals,
      };
      const { store, listingImages, server } = setup([item]);
      store.saveListingIntent.mockResolvedValue(undefined);
      const fixture = TestBed.createComponent(VintedListingDetailComponent);
      const component = fixture.componentInstance;
      fixture.detectChanges();
      await settle();
      fixture.detectChanges();
      const previews = () =>
        Array.from(
          (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLImageElement>(
            'app-product-media-editor ol li img',
          ),
          (photo) => photo.src,
        );
      expect(component.editing()).toBe(true);
      expect(previews()).toEqual(originals);
      expect(component.canArrangePhotos()).toBe(true);
      const base = ['fb:1', 'fb:2', 'fb:3', 'fb:4'];
      expect(component.photos.drafts().map((photo) => photo.key)).toEqual(base);
      component.openPhotoStudio();
      expect(component.photoStudioOpen()).toBe(true);
      component.closePhotoStudio();
      expect(component.canSave()).toBe(false);
      const scope = {
        workspaceId: account.workspaceId,
        connectionId: account.connectionId,
        entryId: 'a',
      };
      const drafts = component.photos.drafts();
      photoSource.read.mockClear();
      await component.photos.readForCrop(drafts[1]!);
      expect(photoSource.read).not.toHaveBeenCalled();
      expect(listingImages.downloadOriginal).toHaveBeenCalledWith('workspace-a/5/file2.jpg');
      const file = new File(['jpeg'], 'crop.jpg', { type: 'image/jpeg' });
      const previewUrl = 'data:image/jpeg;base64,AA==';
      const crop = { x: 0.1, y: 0, width: 0.6, height: 0.9, rotation: 90 as const };
      component.photos.arrange([drafts[3]!, { ...drafts[1]!, file, previewUrl, crop }, drafts[0]!]);
      component.fields.form.controls.title.setValue('Mein neuer Titel');
      const refreshed = originals.map((url) => url + '?renewed');
      store.snapshot.update((snapshot) => ({
        ...snapshot,
        publications: {
          ...snapshot.publications,
          items: [{ ...item, imageUrls: refreshed, providerImageUrls: provider }],
        },
      }));
      await settle();
      fixture.detectChanges();
      expect(previews()).toEqual([refreshed[3], previewUrl, refreshed[0]]);
      const desired = ['fb:4', 'fb:2', 'fb:1'];
      expect(component.photos.drafts().map((photo) => photo.key)).toEqual(desired);
      expect(component.fields.form.controls.title.value).toBe('Mein neuer Titel');
      expect(server.readListingContent).not.toHaveBeenCalled();
      expect(server.readListingEdit).not.toHaveBeenCalled();
      expect(listingImages.stageEditImages).not.toHaveBeenCalled();
      await component.save();
      await component.savingTask;
      expect(listingImages.stageEditImages).toHaveBeenCalledWith(scope, {
        'fb:2': { file, crop },
      });
      const intent = store.saveListingIntent.mock.calls[0]![2];
      expect(intent.base?.photoUrls).toEqual(base);
      expect(intent.photos).toEqual({ base, desired, replacements: { 'fb:2': 'fb:22' } });
      expect(JSON.stringify(intent)).not.toContain('private.example.test');
    },
  );

  function localListing(extra: Partial<MarketplaceEntry> = {}) {
    const listing = listingCurrentContentFixture();
    const context = setup([
      {
        ...entry('a', listing.content.description),
        listingContent: listing.content,
        title: listing.content.title,
        price: 20.5,
        localImageIds: ['1', '2'],
        providerImageUrls: [],
        localImagePaths: { '1': 'workspace-a/5/a.jpg', '2': 'workspace-a/5/b.jpg' },
        imageUrls: ['https://private.example.test/1', 'https://private.example.test/2'],
        ...extra,
      },
    ]);
    context.store.saveListingIntent.mockResolvedValue(undefined);
    return context;
  }

  it('liest im Studio lokale Originale und verwendet bei einer Serie den fertigen Ausschnitt', async () => {
    const { component, listingImages } = localListing();
    await settle();
    component.edit();
    const drafts = component.photos.drafts();
    const crop = { x: 0.1, y: 0, width: 0.6, height: 0.9, rotation: 90 as const };
    const file = new File(['edited'], 'edited.jpg', { type: 'image/jpeg' });
    component.photos.arrange([
      drafts[0]!,
      { ...drafts[1]!, crop, file, previewUrl: 'blob:edited' },
    ]);
    const fixture = TestBed.createComponent(VintedExistingListingPhotoStudioComponent);
    fixture.componentRef.setInput('scope', component.photoStudioScope());
    fixture.componentRef.setInput('photos', component.photos.drafts());
    fixture.componentRef.setInput('readCurrent', component.photos.readCurrent);
    fixture.componentRef.setInput('readBeforeBackground', component.photos.readBeforeBackground);
    fixture.componentRef.setInput('look', component.photos.look.current());
    const studio = fixture.componentInstance;
    expect(studio['images']()[0]?.originalPreviewUrl).toBe('https://private.example.test/1');
    const series = await studio['prepareBackground'](null);
    expect(series?.seriesPhotos.map(({ key }) => key)).toEqual(['fb:1', 'fb:2']);
    expect(await series?.seriesPhotos[1]?.loadOriginal()).toBe(file);
    expect(listingImages.downloadOriginal).toHaveBeenCalledExactlyOnceWith('workspace-a/5/a.jpg');
    expect(listingImages.stageEditImages).not.toHaveBeenCalled();
  });

  it('speichert im Studio geänderte Optik und stellt sie nach einem Fehler wieder her', async () => {
    const { component, store, listingImages } = localListing();
    const rendered = new File(['fertig'], 'foto.jpg', { type: 'image/jpeg' });
    listingImages.renderLook.mockResolvedValue(rendered);
    listingImages.stageEditImages.mockRejectedValueOnce(new Error('Upload fehlgeschlagen'));
    await settle();
    component.edit();
    const fixture = TestBed.createComponent(VintedExistingListingPhotoStudioComponent);
    fixture.componentRef.setInput('scope', component.photoStudioScope());
    fixture.componentRef.setInput('photos', component.photos.drafts());
    fixture.componentRef.setInput('readCurrent', component.photos.readCurrent);
    fixture.componentRef.setInput('readBeforeBackground', component.photos.readBeforeBackground);
    fixture.componentRef.setInput('look', component.photos.look.current());
    const studio = fixture.componentInstance;
    studio.lookChange.subscribe((look) => {
      component.photos.changeLook(look);
      fixture.componentRef.setInput('look', look);
    });
    studio['selectPhoto'](1);
    studio['editTarget'].set('current');
    studio['changeSlider']('warmth', '12');
    expect(component.canSave()).toBe(true);
    const look = component.photos.look.current();
    expect(look.photoAdjustments?.['fb:2']?.warmth).toBe(12);
    studio['resetLook']();
    expect(component.canSave()).toBe(false);
    component.photos.changeLook(look);
    await component.save();
    await component.savingTask;
    expect(store.saveListingIntent).not.toHaveBeenCalled();
    component.edit();
    expect(component.photos.look.current()).toEqual(look);
    await component.save();
    await component.savingTask;
    expect(listingImages.stageEditImages.mock.calls[1]![1]).toEqual({
      'fb:2': {
        file: rendered,
        look: { resize: null, photoAdjustments: { '2': look.photoAdjustments!['fb:2'] } },
      },
    });
    expect(store.saveListingIntent.mock.calls[0]![2].photos).toEqual({
      base: ['fb:1', 'fb:2'],
      desired: ['fb:1', 'fb:2'],
      replacements: { 'fb:2': 'fb:22' },
    });
  });

  it('übergibt beim Umsortieren auch im Kategoriewechsel nur lokale Bildkennungen', async () => {
    const { component, store, listingImages } = localListing();
    await settle();
    component.edit();
    component.fields.categoryEdit.set({
      ...component.fields.current()!,
      photoUrls: ['https://private.example.test/alt'],
    });
    component.photos.arrange([...component.photos.drafts()].reverse());
    await component.save();
    await component.savingTask;
    const intent = store.saveListingIntent.mock.calls[0]![2];
    expect(intent.categoryEdit?.photoUrls).toEqual(['fb:1', 'fb:2']);
    expect(intent.photos).toEqual({ base: ['fb:1', 'fb:2'], desired: ['fb:2', 'fb:1'] });
    expect(JSON.stringify(intent)).not.toContain('private.example.test');
    expect(listingImages.stageEditImages).not.toHaveBeenCalled();
  });

  it('übergibt bei fehlgeschlagenem Foto-Upload keinen teilweisen Auftrag', async () => {
    const { component, store, listingImages } = localListing();
    listingImages.stageEditImages.mockRejectedValueOnce(new Error('Upload fehlgeschlagen'));
    await settle();
    component.edit();
    const drafts = component.photos.drafts();
    const crop = { x: 0.1, y: 0, width: 0.6, height: 0.9, rotation: 90 as const };
    const file = new File(['edited'], 'edited.jpg', { type: 'image/jpeg' });
    component.photos.arrange([drafts[0]!, { ...drafts[1]!, crop, file }]);
    await component.save();
    await component.savingTask;
    expect(listingImages.stageEditImages).toHaveBeenCalledOnce();
    expect(store.saveListingIntent).not.toHaveBeenCalled();
    component.edit();
    expect(component.photos.drafts()[1]).toMatchObject({
      key: 'fb:2',
      file: null,
      crop,
      previewCrop: crop,
    });
    expect(component.canSave()).toBe(true);
    expect(listingImages.stageEditImages).toHaveBeenCalledOnce();
    expect(component.entry()?.imageCrops).toBeUndefined();
    component.cancelEdit();
    component.edit();
    expect(component.canSave()).toBe(false);
    expect(component.photos.drafts()[1]?.crop).toBeUndefined();
  });

  it('stellt bei unklarem Speicherausgang keine Änderung zum erneuten Senden bereit', async () => {
    const { component, store, listingImages } = localListing();
    store.saveListingIntent.mockRejectedValueOnce(new Error('Unbestätigt'));
    await settle();
    component.edit();
    const drafts = component.photos.drafts();
    const crop = { x: 0.1, y: 0, width: 0.6, height: 0.9, rotation: 0 as const };
    const file = new File(['edited'], 'edited.jpg', { type: 'image/jpeg' });
    component.photos.arrange([drafts[0]!, { ...drafts[1]!, crop, file }]);
    await component.save();
    await component.savingTask;
    component.edit();
    expect(component.photos.drafts()[1]?.crop).toBeUndefined();
    expect(component.canSave()).toBe(false);
    expect(listingImages.stageEditImages).toHaveBeenCalledOnce();
    expect(store.saveListingIntent).toHaveBeenCalledOnce();
  });

  it('wendet gespeicherte Bildausschnitte nur auf Originale an und lädt bei gleichem Ausschnitt nichts hoch', async () => {
    const crop = { x: 0.1, y: 0, width: 0.6, height: 0.9, rotation: 0 as const };
    const { component, listingImages, store } = localListing({
      imageCrops: [crop, null],
      localImageCrops: { '1': crop, '2': crop },
    });
    await settle();
    component.edit();
    const drafts = component.photos.drafts();
    expect(drafts[0]).toMatchObject({ crop, previewCrop: crop });
    expect(drafts[1]).toMatchObject({ crop, previewCrop: null });
    const file = new File(['edited'], 'edited.jpg', { type: 'image/jpeg' });
    component.photos.arrange([drafts[0]!, { ...drafts[1]!, file }]);
    expect(component.canSave()).toBe(false);
    component.photos.arrange([...drafts].reverse());
    await component.save();
    await component.savingTask;
    expect(listingImages.stageEditImages).not.toHaveBeenCalled();
    expect(store.saveListingIntent.mock.calls[0]?.[2].photos).toEqual({
      base: ['fb:1', 'fb:2'],
      desired: ['fb:2', 'fb:1'],
    });
  });

  it('übergibt bei reinen Textänderungen keine Fotoänderung oder private URL', async () => {
    const { component, store, listingImages } = localListing();
    await settle();
    component.edit();
    component.fields.form.controls.title.setValue('Anderer Titel');
    await component.save();
    await component.savingTask;
    const intent = store.saveListingIntent.mock.calls[0]![2];
    expect(intent.base?.photoUrls).toEqual(['fb:1', 'fb:2']);
    expect(intent.photos).toBeNull();
    expect(JSON.stringify(intent)).not.toContain('private.example.test');
    expect(listingImages.stageEditImages).not.toHaveBeenCalled();
  });

  it('zeigt private Originale und behält Anbieteradressen nur als Fotoschlüssel', async () => {
    const listing = listingCurrentContentFixture();
    const { component, server } = setup([
      {
        ...entry('a', listing.content.description),
        listingContent: listing.content,
        providerImageUrls: listing.photoUrls,
        imageUrls: ['https://private.example.test/first', 'https://private.example.test/second'],
      },
    ]);
    await settle();
    component.edit();
    expect(component.photos.drafts().map((photo) => photo.previewUrl)).toEqual([
      'https://private.example.test/first',
      'https://private.example.test/second',
    ]);
    expect(component.photos.drafts().map((photo) => photo.key)).toEqual(listing.photoUrls);
    expect(server.readListingContent).not.toHaveBeenCalled();
  });
  it('öffnet die Bearbeitung ohne Anbieterabruf und zeigt gespeicherte Werte sofort', async () => {
    const listing = listingCurrentContentFixture();
    const { component, server } = setup([
      { ...entry('a', 'Gespeichert'), price: 20.5, listingContent: listing.content },
    ]);
    await settle();
    await component.edit();
    expect(server.readListingContent).not.toHaveBeenCalled();
    expect(server.readListingEdit).not.toHaveBeenCalled();
    expect(component.canSave()).toBe(false);
    expect(component.fields.form.controls.description.value).toBe('Gespeichert');
    expect(component.fields.form.controls.title.value).toBe('a');
  });
  it('öffnet den Editor trotz nachgeladener Inseratdaten und Kontoabgleich aus dem Kleiderschrank', async () => {
    const listing = listingCurrentContentFixture();
    const item = { ...entry('a', 'Gespeichert'), listingContent: listing.content };
    const refreshedItem = { ...item, title: 'Titel aus dem Kontoabgleich' };
    const { component, store, server } = setup([], { edit: '1' });
    store.readPublication.mockResolvedValueOnce(item);
    let finishFields!: (fields: null) => void;
    const pendingFields = new Promise<null>((resolve) => (finishFields = resolve));
    vi.spyOn(TestBed.inject(VintedCategoryFieldStore), 'load').mockReturnValue(pendingFields);

    await settle();
    expect(component.openingEdit()).toBe(true);
    store.snapshot.update((snapshot) => ({
      ...snapshot,
      publications: { items: [refreshedItem], total: 1, nextCursor: null },
    }));
    await settle();
    expect(component.entry()).toBe(refreshedItem);
    finishFields(null);
    await settle();

    expect(component.editing()).toBe(true);
    expect(component.fields.form.controls.title.value).toBe(refreshedItem.title);
    expect(server.readListingEdit).not.toHaveBeenCalled();
    const navigate = TestBed.inject(Router).navigate;
    expect(navigate).toHaveBeenCalledExactlyOnceWith(
      [],
      expect.objectContaining({ queryParams: { edit: null }, replaceUrl: true }),
    );
    component.cancelEdit();
    expect(navigate).toHaveBeenLastCalledWith(['/marketplaces/vinted/listings']);
  });
  it('öffnet ein Inserat direkt in der Bearbeiten-Maske ohne eigene Detailansicht', async () => {
    setup([entry('a', 'Immer sichtbarer Text')]);
    const fixture = TestBed.createComponent(VintedListingDetailComponent);
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    expect(fixture.componentInstance.editing()).toBe(true);
    expect(element.querySelector('h1')?.textContent).toContain('Inserat bearbeiten');
    expect(element.querySelector('app-product-gallery')).toBeNull();
    expect(element.querySelector('textarea')?.value).toBe('Immer sichtbarer Text');
    expect(TestBed.inject(Router).navigate).not.toHaveBeenCalled();
    fixture.componentInstance.cancelEdit();
    expect(TestBed.inject(Router).navigate).toHaveBeenCalledExactlyOnceWith([
      '/marketplaces/vinted/listings',
    ]);
    expect(fixture.componentInstance.leaving()).toBe(true);
  });
  it('zeigt nicht bearbeitbare lokale Konten weiter lesend mit Beschreibung', async () => {
    const { store } = setup([entry('a', 'Immer sichtbarer Text')]);
    store.selectedConnection.set({ ...account, executionMode: 'local' });
    const fixture = TestBed.createComponent(VintedListingDetailComponent);
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    expect(fixture.componentInstance.editing()).toBe(false);
    expect(element.querySelector('details')).toBeNull();
    expect(element.textContent).toContain('Immer sichtbarer Text');
    expect(element.textContent).not.toContain('Bearbeiten');
    expect(element.textContent).not.toContain('Preis ändern');
  });
  it('öffnet die Bearbeitung unabhängig vom Beschreibungscache', async () => {
    const { component } = setup([entry('a')]);
    await settle();
    await component.edit();
    expect(component.editing()).toBe(true);
  });
  it('zeigt Datenbank-Artikelfelder ohne gesicherte Originalfotos und ohne Anbieterabruf', async () => {
    const { component, server } = setup([
      { ...entry('a', 'Sehr gut erhalten.', listingCurrentContentFixture().content), price: 20.5 },
    ]);
    await settle();
    await component.edit();
    expect(component.fields.current()?.content.categoryId).toBe(2738);
    expect(component.fields.choiceFields().map((field) => field.label)).toEqual([
      'Marke',
      'Größe',
      'Zustand',
      'Paketgröße',
    ]);
    expect(component.fields.multipleFields().map((field) => field.label)).toEqual([
      'Farben',
      'Material',
    ]);
    expect(await component.fields.categorySource().getById('2738')).toMatchObject({
      id: '2738',
      name: 'Fußballschuhe',
      fullName: 'Fußballschuhe',
    });
    expect(server.readListingContent).not.toHaveBeenCalled();
    expect(server.readListingEdit).not.toHaveBeenCalled();
  });
  it('öffnet unbekannte Beschreibungen ohne Vinted-Abruf und zeigt später den Hintergrundabgleich', async () => {
    const unknown = { ...entry('a'), text: null, textState: 'not_loaded' as const };
    const { component, store, server } = setup([unknown]);
    store.cachedListingDescription.mockImplementation((_connectionId, item) => item.text);
    await settle();
    expect(component.description()).toBeNull();
    expect(server.readListingContent).not.toHaveBeenCalled();
    store.snapshot.update((snapshot) => ({
      ...snapshot,
      publications: { ...snapshot.publications, items: [entry('a', 'Im Hintergrund gespeichert')] },
    }));
    await settle();
    expect(component.description()).toBe('Im Hintergrund gespeichert');
  });
  it('bricht lokale Änderungen ohne Anbieterkommunikation ab', async () => {
    const { component, server } = setup([{ ...entry('a'), price: 20.5, currency: 'EUR' }]);
    await settle();
    component.edit();
    component.fields.form.controls.title.setValue('Verworfen');
    component.cancelEdit();
    component.edit();
    expect(component.fields.form.controls.title.value).toBe('a');
    expect(server.readListingContent).not.toHaveBeenCalled();
    expect(server.readListingEdit).not.toHaveBeenCalled();
  });
  it('liest Vinted erst beim Speichern und zeigt Lesefehler in der Aktionsübersicht', async () => {
    const listing = listingCurrentContentFixture();
    const { component, server } = setup([
      { ...entry('a', 'Alt'), listingContent: listing.content, price: 20.5 },
    ]);
    await settle();
    component.edit();
    component.fields.form.controls.title.setValue('Eigene Eingabe');
    expect(component.canSave()).toBe(true);
    expect(server.readListingContent).not.toHaveBeenCalled();
    server.readListingContent.mockRejectedValueOnce(new Error('Nicht erreichbar'));
    await component.save();
    await component.savingTask;
    expect(component.editing()).toBe(false);
    expect(TestBed.inject(VintedListingOperationStore).entries()).toMatchObject([
      { kind: 'edit', state: 'error', message: 'Nicht erreichbar' },
    ]);
    expect(server.saveListingContent).not.toHaveBeenCalled();
  });
  it('ändert Titelbild und Fotoauswahl nur auf dem gelesenen Vinted-Stand und speichert die neue Reihenfolge', async () => {
    const { component, server } = setup([
      {
        ...entry('a', 'Sehr gut erhalten.'),
        title: 'Meine Schuhe',
        price: 20.5,
        listingContent: listingCurrentContentFixture().content,
        imageUrls: listingCurrentContentFixture().photoUrls,
      },
    ]);
    await settle();
    const listing = listingCurrentContentFixture();
    const [first, second] = listing.photoUrls;
    component.edit();
    const drafts = (...urls: (string | undefined)[]) =>
      component.photos.drafts().filter((draft) => urls.includes(draft.key));
    const ordered = (...urls: (string | undefined)[]) =>
      urls.map((url) => component.photos.drafts().find((draft) => draft.key === url)!);
    expect(component.canArrangePhotos()).toBe(true);
    expect(component.photos.keys()).toEqual([first, second]);
    expect(component.photos.drafts().map((draft) => draft.fileName)).toEqual(['Foto 1', 'Foto 2']);
    // Der Bildeditor meldet die neue Reihenfolge: Das zweite Foto wird Titelbild.
    component.photos.arrange(ordered(second, first));
    expect(component.photos.keys()).toEqual([second, first]);
    // Zurück in die alte Reihenfolge gilt als unverändert.
    component.photos.arrange(ordered(first, second));
    expect(component.photos.keys()).toEqual([first, second]);
    component.photos.arrange(drafts(first));
    expect(component.photos.keys()).toEqual([first]);
    // Ohne Foto oder mit einem fremden Bild bleibt der Stand unverändert.
    component.photos.arrange([]);
    component.photos.arrange([
      { key: 'neu', media: null, file: null, fileName: 'neu.jpg', previewUrl: '' },
    ]);
    expect(component.photos.keys()).toEqual([first]);
    await component.save();
    await component.savingTask;
    expect(server.saveListingContent).toHaveBeenCalledWith(
      account.connectionId,
      'a',
      listing.content,
      listing.content,
      { base: [first, second], desired: [first] },
    );
  });
  it('schneidet die bei Vinted gespeicherte Fassung zu und übergibt nur echte Ausschnitte', async () => {
    const { component, server } = setup([
      {
        ...entry('a', 'Sehr gut erhalten.'),
        title: 'Meine Schuhe',
        price: 20.5,
        listingContent: listingCurrentContentFixture().content,
        imageUrls: listingCurrentContentFixture().photoUrls,
      },
    ]);
    await settle();
    const listing = listingCurrentContentFixture();
    const [first, second] = listing.photoUrls;
    component.edit();
    // Gelesen wird die Vinted-Adresse im Bereich dieses Inserats, nie ein privates Original.
    photoSource.read.mockClear();
    const draft = component.photos.drafts()[1]!;
    const file = await component.photos.readForCrop(draft);
    expect(photoSource.read).toHaveBeenCalledWith(second, {
      workspaceId: account.workspaceId,
      connectionId: account.connectionId,
      entryId: 'a',
    });
    expect(file).toMatchObject({ type: 'image/png', name: 'vinted-foto.png' });
    const crop = { x: 0.1, y: 0, width: 0.6, height: 0.9, rotation: 90 as const };
    const drafts = component.photos.drafts();
    // Ein voller Ausschnitt ohne Drehung verändert nichts und zählt nicht als Änderung.
    component.photos.arrange([
      { ...drafts[0]!, crop: { x: 0, y: 0, width: 1, height: 1, rotation: 0 } },
      drafts[1]!,
    ]);
    expect(component['hasListingChanges']()).toBe(false);
    component.photos.arrange([
      drafts[0]!,
      { ...drafts[1]!, crop, previewUrl: 'data:image/jpeg;base64,AA==' },
    ]);
    expect(component['hasListingChanges']()).toBe(true);
    // Die Vorschau zeigt den Ausschnitt, der Schlüssel bleibt die Vinted-Adresse.
    expect(component.photos.drafts()[1]).toMatchObject({
      key: second,
      previewUrl: 'data:image/jpeg;base64,AA==',
      fileName: 'Foto 2',
    });
    await component.save();
    await component.savingTask;
    expect(server.saveListingContent).toHaveBeenCalledWith(
      account.connectionId,
      'a',
      listing.content,
      listing.content,
      { base: [first, second], desired: [first, second], crops: { [second]: crop } },
    );
  });

  it('speichert im Hintergrund weiter, auch wenn danach ein anderes Inserat geöffnet wird', async () => {
    const listing = listingCurrentContentFixture();
    const { component, params, server } = setup([
      {
        ...entry('a', listing.content.description),
        title: listing.content.title,
        price: 20.5,
        listingContent: listing.content,
      },
    ]);
    await settle();
    component.edit();
    component.fields.form.controls.title.setValue('Neu');
    let finishRead: (value: typeof listing) => void = () => undefined;
    server.readListingContent.mockReturnValueOnce(new Promise((resolve) => (finishRead = resolve)));
    const saving = component.save();
    params.next(convertToParamMap({ connectionId: account.connectionId, entryId: 'b' }));
    await settle();
    finishRead(listing);
    await saving;
    await component.savingTask;
    expect(component.entry()?.id).toBe('b');
    expect(server.saveListingContent).toHaveBeenCalledWith(
      account.connectionId,
      'a',
      listing.content,
      {
        ...listing.content,
        title: 'Neu',
      },
    );
  });
  it('zeigt die Bearbeitung im Aufbau der Erstellen-Maske mit Fotos zuerst und ohne Barrierefehler', async () => {
    const { server } = setup([
      {
        ...entry('a', 'Sehr gut erhalten.'),
        title: 'Meine Schuhe',
        price: 20.5,
        listingContent: listingCurrentContentFixture().content,
        imageUrls: listingCurrentContentFixture().photoUrls,
      },
    ]);
    const fixture = TestBed.createComponent(VintedListingDetailComponent);
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    await fixture.componentInstance.edit();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    expect(server.readListingContent).not.toHaveBeenCalled();
    expect(element.querySelector('h1')?.textContent).toContain('Inserat bearbeiten');
    const headings = [...element.querySelectorAll('h2, h3')].map((heading) =>
      heading.textContent?.trim(),
    );
    // Fotos stehen zuerst; die Artikelangaben folgen in der rechten Spalte auf Preis und Versand.
    expect(headings.indexOf('Fotos')).toBe(0);
    expect(headings.indexOf('Artikelangaben')).toBeGreaterThan(
      headings.indexOf('Preis und Versand'),
    );
    // Derselbe Bild-Baustein wie auf der Produktseite: großes Hauptbild, Ziehen direkt am Bild.
    const editor = element.querySelector('app-product-media-editor')!;
    // Vorhandene Fotos lassen sich zuschneiden, verschieben und entfernen; eine Kachel zum Hinzufügen fehlt.
    expect(editor.querySelectorAll('li')).toHaveLength(2);
    expect(editor.querySelector('[data-add-media]')).toBeNull();
    expect(editor.querySelector<HTMLInputElement>('input[type="file"]')?.disabled).toBe(true);
    expect(
      [...editor.querySelectorAll('button')].map((button) => button.getAttribute('aria-label')),
    ).toEqual([
      'Foto 1 zuschneiden',
      'Foto 1 entfernen',
      'Hauptbild: Foto 1 verschieben',
      'Foto 2 zuschneiden',
      'Foto 2 entfernen',
      'Bild 2: Foto 2 verschieben',
    ]);
    // Ohne Bilddetails-Dialog erscheinen alle Aktionen direkt am Bild.
    expect(editor.querySelectorAll('[data-crop-media]')).toHaveLength(2);
    expect(element.querySelector('app-modal-shell')).toBeNull();
    // Marke ist eine Suche; Farben und Material sind Auswahlboxen, keine Checkbox-Listen.
    expect(element.querySelectorAll('app-attribute-picker')).toHaveLength(3);
    expect(element.querySelector('app-vinted-listing-brand-dialog')?.textContent).toContain(
      'Marke',
    );
    expect(element.querySelector('[role="checkbox"]')).toBeNull();
    expect(element.textContent).toContain('Blau');
    expect(element.textContent).toContain('Gelb');
    expect(element.textContent).toContain('Kategorie');
    expect(element.textContent).not.toContain('Zurück zu Inseraten');
    const result = await axe.run(element, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations.map((violation) => violation.id)).toEqual([]);
  });
  it('belegt die Bearbeitung lokal vor und übersetzt die Auswahl erst beim Speichern', async () => {
    const { component, server } = setup([
      {
        ...entry('a', 'Sehr gut erhalten.'),
        title: 'Meine Schuhe',
        price: 20.5,
        listingContent: listingCurrentContentFixture().content,
        imageUrls: listingCurrentContentFixture().photoUrls,
      },
    ]);
    await settle();
    await component.edit();
    const base = listingCurrentContentFixture().content;
    expect(component.editing()).toBe(true);
    expect(component.fields.form.getRawValue()).toEqual({
      categoryId: '2738',
      accessory_department: '',
      title: 'Meine Schuhe',
      description: 'Sehr gut erhalten.',
      price: '20,50',
      brand: '254956',
      size: '13',
      condition: '3',
      package: '2',
      color: 'Gelb · Blau',
      material: 'Acryl',
    });
    expect(
      component.fields.multipleFields().find((field) => field.field === 'color')?.options,
    ).toContain('Rot');
    expect(component.fields.choiceFields().map((field) => field.label)).toEqual([
      'Marke',
      'Größe',
      'Zustand',
      'Paketgröße',
    ]);
    // Die Auswahlbox liefert Bezeichnungen; gespeichert werden Vinteds Kennungen.
    component.fields.form.patchValue({ title: 'Neue Schuhe', price: '18', color: 'Blau · Rot' });
    await component.save();
    // Die Bearbeitung schließt sofort; gespeichert wird als Aktion in der Übersicht.
    expect(component.editing()).toBe(false);
    expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith(['/marketplaces/vinted/listings']);
    expect(TestBed.inject(VintedListingOperationStore).runningLabel(component.entry()!)).toBe(
      'Inserat wird aktualisiert',
    );
    await component.savingTask;
    expect(server.saveListingContent).toHaveBeenCalledWith(account.connectionId, 'a', base, {
      ...base,
      title: 'Neue Schuhe',
      priceCents: 1800,
      colorIds: [1, 3],
      colorLabels: ['Blau', 'Rot'],
    });
    expect(component.notice()).toBeNull();
    expect(TestBed.inject(ToastService).toasts()).toMatchObject([
      { type: 'success', title: 'Inserat erfolgreich aktualisiert' },
    ]);
    expect(TestBed.inject(VintedListingOperationStore).entries()).toEqual([]);
  });
  it('speichert eine über die Suche gewählte Marke, die Vinted nicht vorschlägt', async () => {
    const { component, server } = setup([
      {
        ...entry('a', 'Sehr gut erhalten.'),
        title: 'Meine Schuhe',
        price: 20.5,
        listingContent: listingCurrentContentFixture().content,
        imageUrls: listingCurrentContentFixture().photoUrls,
      },
    ]);
    await settle();
    await component.edit();
    const base = listingCurrentContentFixture().content;
    expect(component.fields.brandLabel()).toBe('Jako');
    component.fields.editBrand('Levi');
    expect(component.canSave()).toBe(false);
    component.fields.selectBrand({ brandId: 4242, brandLabel: 'Levi’s' });
    expect(component.canSave()).toBe(true);
    expect(component.fields.brandLabel()).toBe('Levi’s');
    await component.save();
    await component.savingTask;
    expect(server.saveListingContent).toHaveBeenCalledWith(account.connectionId, 'a', base, {
      ...base,
      brandId: 4242,
      brandLabel: 'Levi’s',
    });
  });
  it('bewahrt eine unbekannte Beschreibung beim Speichern einer reinen Titeländerung', async () => {
    const { component, store, server } = setup([
      { ...entry('a'), text: null, textState: 'not_loaded', price: 12 },
    ]);
    store.cachedListingDescription.mockImplementation(() => null);
    await settle();
    component.edit();
    expect(component.canSave()).toBe(false);
    expect(server.readListingEdit).not.toHaveBeenCalled();
    component.fields.form.patchValue({ title: 'Neu' });
    await component.save();
    expect(server.saveListingEdit).toHaveBeenCalledWith(account.connectionId, 'a', {
      title: 'Neu',
      description: 'Fresh',
      price: '12,00',
    });
  });
  it('meldet beim Ändern nur eines Merkmals keinen Konflikt, wenn Abgleichtext und Inhalt abweichen', async () => {
    const live = listingCurrentContentFixture();
    const { component, store, server } = setup([
      {
        // Der Kontoabgleich kann einen anderen Text führen als der gespeicherte Inhalt.
        ...entry('a', 'Text aus dem Kontoabgleich'),
        title: 'Meine Schuhe',
        price: 20.5,
        listingContent: live.content,
        imageUrls: live.photoUrls,
      },
    ]);
    store.cachedListingDescription.mockImplementation(() => null);
    await settle();
    await component.edit();
    component.fields.form.patchValue({ color: 'Blau · Rot' });
    await component.save();
    await component.savingTask;
    expect(TestBed.inject(VintedListingOperationStore).entries()).toEqual([]);
    expect(server.saveListingContent).toHaveBeenCalledTimes(1);
    expect(server.saveListingContent.mock.calls[0]![3]).toMatchObject({
      description: live.content.description,
    });
  });
  it('zeigt einen Konflikt oder unbestätigtes Speichern in der Aktionsübersicht und meldet keinen Erfolg', async () => {
    const { component, server } = setup([
      {
        ...entry('a', 'Sehr gut erhalten.'),
        title: 'Meine Schuhe',
        price: 20.5,
        listingContent: listingCurrentContentFixture().content,
        imageUrls: listingCurrentContentFixture().photoUrls,
      },
    ]);
    await settle();
    await component.edit();
    server.saveListingContent.mockRejectedValueOnce(new Error('inzwischen bei Vinted geändert'));
    component.fields.form.patchValue({ title: 'Neue Schuhe' });
    await component.save();
    await component.savingTask;
    expect(component.editing()).toBe(false);
    expect(TestBed.inject(VintedListingOperationStore).entries()).toMatchObject([
      { kind: 'edit', state: 'error', message: 'inzwischen bei Vinted geändert' },
    ]);
    expect(TestBed.inject(ToastService).toasts()).toEqual([]);
    expect(component.entry()?.title).toBe('Meine Schuhe');
  });
  it('zeigt beim Wechsel die Fotos des neuen Inserats und verwirft den Rücklauf des vorherigen Inserats', async () => {
    const { component, store, params } = setup();
    let resolve!: (value: MarketplaceEntry) => void;
    store.readPublication.mockReturnValueOnce(
      new Promise<MarketplaceEntry>((yes) => {
        resolve = yes;
      }),
    );
    await settle();
    params.next(convertToParamMap({ connectionId: account.connectionId, entryId: 'b' }));
    await settle();
    expect(component.entry()?.id).toBe('b');
    expect(component.photos.keys()[0]).toBe('https://images.example.test/b.webp');
    resolve(entry('a'));
    await settle();
    expect(component.entry()?.id).toBe('b');
    expect(component.photos.keys()[0]).toBe('https://images.example.test/b.webp');
  });
  it('zeigt bekannte Snapshotdaten sofort und übernimmt eine leere Beschreibung', async () => {
    const { component } = setup([entry('a')]);
    TestBed.tick();
    expect(component.entry()?.id).toBe('a');
    expect(component.loading()).toBe(false);
    expect(component.description()).toBe('');
  });
});

it('ergaenzt den Preis auch im nur teilweise lesbaren nativen Entwurf ohne neue Veroeffentlichung', async () => {
  const f = setup([{ ...entry('a'), publicationState: 'draft', price: null }]);
  await settle();
  f.server.readListingContent.mockRejectedValueOnce(new Error('Unvollstaendig'));
  f.server.readListingEdit.mockResolvedValueOnce({ title: 'Entwurf', description: '', price: '' });
  await f.component.edit();
  expect(f.component.canSave()).toBe(false);
  f.component.fields.form.controls.price.setValue('18,00');
  expect(f.component.fields.form.controls.price.value).toBe('18,00');
  expect(f.server.saveListingContent).not.toHaveBeenCalled();
});

it('normalisiert einen vorhandenen formatierten Preis im nativen Grundfeld-Fallback', async () => {
  const f = setup([{ ...entry('a'), publicationState: 'draft', price: null }]);
  await settle();
  f.server.readListingContent.mockRejectedValueOnce(new Error('Unvollstaendig'));
  f.server.readListingEdit.mockResolvedValueOnce({
    title: 'Entwurf',
    description: 'Text',
    price: '20,50 €',
  });
  await f.component.edit();
  expect(f.component.fields.form.controls.price.value).toBe('');
  expect(f.server.readListingEdit).not.toHaveBeenCalled();
  f.component.fields.form.controls.title.setValue('Neuer Titel');
  f.component.fields.form.controls.price.setValue('20,50');
  await f.component.save();
  expect(f.server.saveListingEdit).toHaveBeenCalledWith(account.connectionId, 'a', {
    title: 'Neuer Titel',
    description: 'Text',
    price: '20,50',
  });
});

it('loads the selected selling category and saves its explicit target group against fresh content', async () => {
  const listing = listingCurrentContentFixture();
  const { component, store, server } = setup([
    {
      ...entry('a', listing.content.description),
      title: listing.content.title,
      price: 20.5,
      listingContent: listing.content,
    },
  ]);
  const categoryApi = TestBed.inject(VintedListingCategoryService);
  vi.mocked(categoryApi.read).mockResolvedValue({
    ...listing.schema,
    categoryId: 5555,
    fields: [
      ...listing.schema.fields.filter((field) => field.field !== 'size'),
      {
        field: 'accessory_department',
        sizeGroupId: null,
        choices: [
          { id: 575, label: 'Herren', selected: false, disabled: false, sizeGroupId: null },
          { id: 576, label: 'Damen', selected: false, disabled: false, sizeGroupId: null },
        ],
      },
    ],
  });
  await settle();
  component.edit();
  await component.fields.categorySource().search('Schals');
  component.fields.form.controls.categoryId.setValue('5555');
  await settle();
  expect(categoryApi.read).toHaveBeenCalledWith(account.connectionId, 5555, {
    categoryLabel: 'Tücher & Schals',
  });
  expect(component.fields.form.controls.size.value).toBe('');
  expect(component.fields.fieldErrors()['accessory_department']).toContain('Zielgruppe');
  expect(component.canSave()).toBe(false);
  await component.save();
  expect(store.saveListingIntent).not.toHaveBeenCalled();
  expect(component.fields.form.getRawValue()).toMatchObject({
    brand: '254956',
    condition: '2',
    package: '2',
    material: 'Acryl',
  });
  expect(component.fields.form.controls.color.value.split(' · ').sort()).toEqual(['Blau', 'Gelb']);
  component.fields.form.controls.categoryId.setValue(String(listing.content.categoryId));
  await settle();
  expect(component.fields.form.controls.size.value).not.toBe('');
  expect(component.canSave()).toBe(false);
  component.fields.form.controls.categoryId.setValue('5555');
  await settle();
  component.fields.form.patchValue({
    accessory_department: '576',
  });
  expect(component.canSave()).toBe(true);
  await component.save();
  await component.savingTask;
  expect(server.saveListingContent).toHaveBeenCalledWith(
    account.connectionId,
    'a',
    listing.content,
    expect.objectContaining({
      categoryId: 5555,
      sizeId: null,
      brandId: 254956,
      packageSizeId: 2,
      colorIds: [1, 2],
      materialIds: [149],
      attributes: { accessory_department: '576', accessory_department_label: 'Damen' },
    }),
  );
});

it('übernimmt beim Wechsel von Windbreaker zu Trainingsanzügen passende Angaben bis in den Speicherauftrag', async () => {
  const listing = listingCurrentContentFixture();
  const content = {
    ...listing.content,
    categoryId: 2551,
    aiPhoto: true,
    categoryLabel: 'Windbreaker',
    brandId: 53,
    brandLabel: 'Nike',
    sizeId: 209,
    sizeLabel: 'L',
    colorIds: [3, 26],
    colorLabels: ['Grau (alt)', 'Hellblau'],
    attributes: { text_height: '62', text_shoulder_width: '46' },
  };
  const { component, store, server } = setup([
    { ...entry('a', content.description), listingContent: content },
  ]);
  const extras = TestBed.inject(VintedCategoryFieldStore);
  vi.spyOn(extras, 'extraFields').mockImplementation((id) =>
    id === 582 ? [{ kind: 'text', key: 'text_height', label: 'Länge', unit: 'cm' }] : [],
  );
  const choice = (id: number | null, label: string, disabled = false) => ({
    id,
    label,
    disabled,
    selected: false,
    sizeGroupId: null,
  });
  vi.mocked(TestBed.inject(VintedListingCategoryService).read).mockResolvedValue({
    ...listing.schema,
    categoryId: 582,
    fields: listing.schema.fields.map((group) => {
      if (group.field === 'brand') return { ...group, choices: [choice(null, 'Keine Marke')] };
      if (group.field === 'size')
        return { ...group, choices: [{ ...choice(209, 'L / 52'), sizeGroupId: 31 }] };
      if (group.field === 'color')
        return { ...group, choices: [choice(3, 'Grau'), choice(26, 'Hellblau', true)] };
      return group;
    }),
  });
  server.readListingContent.mockResolvedValue({ ...listing, content });
  await settle();
  component.edit();
  await component.fields.categorySource().search('Trainingsanzüge');
  component.fields.changeExtras({ text_height: '65' });
  component.fields.form.controls.categoryId.setValue('582');
  await settle();
  expect(component.fields.form.getRawValue()).toMatchObject({
    brand: '53',
    size: '209',
    condition: '2',
    package: '2',
    color: 'Grau',
    material: 'Acryl',
  });
  expect(component.fields.extraAttributes()).toEqual({ text_height: '65' });
  expect(component.canSave()).toBe(true);
  component.fields.form.controls.size.setValue('');
  expect(component.fields.fieldErrors()['size']).toContain('Größe');
  expect(component.canSave()).toBe(false);
  await component.save();
  expect(store.saveListingIntent).not.toHaveBeenCalled();
  component.fields.form.controls.size.setValue('209');
  await component.save();
  await component.savingTask;
  expect(server.saveListingContent).toHaveBeenCalledWith(
    account.connectionId,
    'a',
    content,
    expect.objectContaining({
      categoryId: 582,
      aiPhoto: true,
      sizeId: 209,
      brandId: 53,
      conditionId: 2,
      packageSizeId: 2,
      colorIds: [3],
      attributes: { text_height: '65' },
    }),
  );
});

it('bewahrt bei der Rückkehr kategoriespezifische Größen und Teilmengen von Zusatzfeldern, aber keine bewusst entfernte Marke', async () => {
  const listing = listingCurrentContentFixture();
  const content = { ...listing.content, attributes: { garment_details: '1,2' } };
  const { component } = setup([entry('a', content.description, content)]);
  const api = TestBed.inject(VintedListingCategoryService);
  vi.mocked(api.read).mockResolvedValue({
    ...listing.schema,
    categoryId: 582,
    fields: listing.schema.fields.map((group) =>
      group.field !== 'size'
        ? group
        : {
            ...group,
            choices: [{ id: 209, label: 'L', selected: false, disabled: false, sizeGroupId: 31 }],
          },
    ),
  });
  vi.spyOn(TestBed.inject(VintedCategoryFieldStore), 'extraFields').mockImplementation((id) => [
    {
      key: 'garment_details',
      kind: 'choice',
      label: 'Details',
      multiple: true,
      required: false,
      limit: 2,
      options: (id === 582 ? [1, 3] : [1, 2]).map((id) => ({ id, label: String(id) })),
    },
  ]);
  await settle();
  component.edit();
  const oldSize = component.fields.form.controls.size.value;
  await component.fields.categorySource().search('Trainingsanzüge');
  component.fields.form.controls.categoryId.setValue('582');
  await settle();
  expect(component.fields.extraAttributes()['garment_details']).toBe('1');
  component.fields.form.controls.size.setValue('209');
  component.fields.changeExtras({ garment_details: '3' });
  component.fields.editBrand('');
  component.fields.form.controls.categoryId.setValue(String(content.categoryId));
  await settle();
  expect(component.fields.form.controls.size.value).toBe(oldSize);
  expect(component.fields.extraAttributes()['garment_details']).toBe('2');
  expect(component.fields.form.controls.brand.value).toBe('');
  expect(component.fields.brandPending()).toBe(true);
  expect(component.canSave()).toBe(false);
  component.fields.form.controls.categoryId.setValue('582');
  await settle();
  expect(component.fields.form.controls.size.value).toBe('209');
  expect(component.fields.extraAttributes()['garment_details']).toBe('3');
});

it('verwirft eine ältere Kategorieantwort und verlangt für getippten Markentext weiter einen Treffer', async () => {
  const listing = listingCurrentContentFixture();
  const { component, store } = setup([entry('a', listing.content.description, listing.content)]);
  let release!: (value: typeof listing.schema) => void;
  const api = TestBed.inject(VintedListingCategoryService);
  vi.mocked(api.read)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    )
    .mockResolvedValueOnce({ ...listing.schema, categoryId: 582 });
  await settle();
  component.edit();
  await component.fields.categorySource().search('Trainingsanzüge');
  component.fields.editBrand('Burber');
  component.fields.form.controls.categoryId.setValue('5555');
  component.fields.form.controls.categoryId.setValue('582');
  await settle();
  release({ ...listing.schema, categoryId: 5555 });
  await settle();
  expect(component.fields.editingSnapshot()?.content.categoryId).toBe(582);
  expect(component.fields.categoryLoading()).toBe(false);
  expect(component.fields.form.controls.brand.value).toBe('');
  expect(component.fields.brandPending()).toBe(true);
  expect(component.canSave()).toBe(false);
  await component.save();
  expect(store.saveListingIntent).not.toHaveBeenCalled();
  component.fields.selectBrand({ brandId: 22, brandLabel: 'Burberry' });
  expect(component.canSave()).toBe(true);
});

it('prüft Titel und Beschreibung mit den Grenzen der gewählten Kategorie und lässt Alttexte vollständig im Feld', async () => {
  const listing = listingCurrentContentFixture();
  const { component, store } = setup([
    { ...entry('a', listing.content.description, listing.content), title: listing.content.title },
  ]);
  vi.spyOn(TestBed.inject(VintedCategoryFieldStore), 'fields').mockReturnValue({
    ...listing.schema,
    titleMaxLength: 10,
    descriptionMaxLength: 15,
  });
  vi.mocked(TestBed.inject(VintedListingCategoryService).read).mockResolvedValue({
    ...listing.schema,
    categoryId: 582,
    titleMaxLength: 6,
    descriptionMaxLength: 12,
  });
  await settle();
  component.edit();
  expect(component.fields.form.controls.title.value).toBe(listing.content.title);
  expect(component.fields.form.controls.description.value).toBe(listing.content.description);
  expect(component.fields.fieldErrors()['title']).toContain('10');
  expect(component.fields.fieldErrors()['description']).toContain('15');
  component.fields.form.patchValue({ title: 'Testtitel', description: 'Gut erhalten.' });
  expect(component.canSave()).toBe(true);
  await component.fields.categorySource().search('Trainingsanzüge');
  component.fields.form.controls.categoryId.setValue('582');
  await settle();
  expect(component.fields.fieldErrors()['title']).toContain('6');
  expect(component.fields.fieldErrors()['description']).toContain('12');
  expect(component.canSave()).toBe(false);
  await component.save();
  expect(store.saveListingIntent).not.toHaveBeenCalled();
  component.fields.form.patchValue({ title: 'Jacke', description: 'Sehr gut.' });
  expect(component.canSave()).toBe(true);
});

it('nennt die fehlende Kategorie nach dem Leeren am Feld und verwirft den ausstehenden Abruf', async () => {
  const listing = listingCurrentContentFixture();
  const { store } = setup([entry('a', listing.content.description, listing.content)]);
  const fixture = TestBed.createComponent(VintedListingDetailComponent);
  const component = fixture.componentInstance;
  const api = fixture.debugElement.injector.get(VintedListingCategoryService);
  vi.spyOn(api, 'source').mockImplementation(TestBed.inject(VintedListingCategoryService).source);
  let release!: (value: typeof listing.schema) => void;
  vi.spyOn(api, 'read')
    .mockResolvedValueOnce({ ...listing.schema, categoryId: 5555 })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
  fixture.detectChanges();
  await settle();
  component.edit();
  await component.fields.categorySource().search('Trainingsanzüge');
  component.fields.form.controls.categoryId.setValue('5555');
  await settle();
  component.fields.form.controls.categoryId.setValue('582');
  fixture.detectChanges();
  const clear = fixture.nativeElement.querySelector(
    'button[aria-label="Kategorie entfernen"]',
  ) as HTMLButtonElement;
  clear.click();
  release({ ...listing.schema, categoryId: 582 });
  await settle();
  fixture.detectChanges();
  expect(component.fields.fieldErrors()['category']).toContain('Kategorie');
  expect(fixture.nativeElement.querySelector('app-category-picker')?.textContent).toContain(
    component.fields.fieldErrors()['category'],
  );
  expect(component.fields.categoryLoading()).toBe(false);
  expect(component.error()).toBeNull();
  expect(api.read).toHaveBeenCalledTimes(2);
  expect(component.canSave()).toBe(false);
  await component.save();
  expect(store.saveListingIntent).not.toHaveBeenCalled();
});

it('stellt bei Rückkehr über zwei Zwischenkategorien automatisch entfallene Größe und Maße wieder her', async () => {
  const listing = listingCurrentContentFixture();
  const content = { ...listing.content, attributes: { text_height: '65' } };
  const { component } = setup([entry('a', content.description, content)]);
  const api = TestBed.inject(VintedListingCategoryService);
  const shoeSchema = {
    ...listing.schema,
    categoryId: 582,
    fields: listing.schema.fields.map((group) =>
      group.field !== 'size'
        ? group
        : {
            ...group,
            choices: [{ id: 901, label: '42', selected: false, disabled: false, sizeGroupId: 99 }],
          },
    ),
  };
  const sweaterSchema = { ...listing.schema, categoryId: 5555 };
  vi.mocked(api.read).mockImplementation(async (_connectionId, id) =>
    id === 582 ? shoeSchema : sweaterSchema,
  );
  vi.spyOn(TestBed.inject(VintedCategoryFieldStore), 'extraFields').mockImplementation((id) =>
    id === 582 ? [] : [{ kind: 'text', key: 'text_height', label: 'Länge', unit: 'cm' }],
  );
  await settle();
  component.edit();
  const oldSize = component.fields.form.controls.size.value;
  await component.fields.categorySource().search('Trainingsanzüge');
  component.fields.form.controls.categoryId.setValue('582');
  await settle();
  expect(component.fields.form.controls.size.value).toBe('');
  component.fields.form.controls.categoryId.setValue('5555');
  await settle();
  component.fields.form.controls.categoryId.setValue(String(content.categoryId));
  await settle();
  expect(component.fields.form.controls.size.value).toBe(oldSize);
  expect(component.fields.extraAttributes()['text_height']).toBe('65');
});

it('erlaubt bei markenlosem Inserat das Leeren einer Markensuche und trimmt Preise mit Randleerzeichen', async () => {
  const listing = listingCurrentContentFixture();
  const content = { ...listing.content, brandId: null, brandLabel: '' };
  const { component, store } = setup([entry('a', content.description, content)]);
  await settle();
  component.edit();
  component.fields.editBrand('Ni');
  expect(component.fields.brandPending()).toBe(true);
  component.fields.editBrand('');
  expect(component.fields.brandPending()).toBe(false);
  component.fields.form.controls.price.setValue(' 24,50 ');
  expect(component.fields.form.invalid).toBe(false);
  expect(component.canSave()).toBe(true);
  await component.save();
  expect(store.saveListingIntent).toHaveBeenCalledWith(
    expect.any(String),
    'a',
    expect.objectContaining({
      fields: expect.objectContaining({ price: '24,50' }),
    }),
  );
});

it('öffnet ein Inserat eines gesperrten Kontos nur lesend und zeigt Konto gesperrt', async () => {
  const listing = listingCurrentContentFixture();
  const { component, store } = setup([entry('a', listing.content.description, listing.content)]);
  const current = store.selectedConnection()!;
  store.selectedConnection.set({ ...current, accountBanned: true });
  await settle();
  expect(component.accountBanned()).toBe(true);
  expect(component.editing()).toBe(false);
});
