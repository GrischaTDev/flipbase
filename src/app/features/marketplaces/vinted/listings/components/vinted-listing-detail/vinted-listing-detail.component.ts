import { vintedAccountBanBadge } from '../../../accounts/models/marketplace-presentation';
import { CategoryPickerComponent } from '../../../../../../shared/components/category-picker/category-picker.component';
import { VintedListingBrandProtection } from '../../services/vinted-listing-brand-protection';
import { VintedListingCategoryService } from '../../services/vinted-listing-category.service';
import { PreparedReadService } from '../../../../../../core/services/prepared-read.service';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';
import { VintedListingBrandDialogComponent } from '../vinted-listing-brand-dialog/vinted-listing-brand-dialog.component';
import { emptyVintedListingContent } from '../../models/vinted-listing-content';
import { evaluateVintedListingHealth } from '../../models/vinted-listing-health';
import type { ListingAiInput, ListingAiPatch } from '../../services/vinted-listing-ai.service';
import { VintedListingAiComponent } from '../vinted-listing-ai/vinted-listing-ai.component';
import { VintedListingHealthCardComponent } from '../vinted-listing-health-card/vinted-listing-health-card.component';
import { VintedPhotoStudioLauncherComponent } from '../../../photos/components/vinted-photo-studio/vinted-photo-studio-launcher.component';
import { VintedExistingListingPhotoStudioComponent } from '../../../photos/components/vinted-photo-studio/vinted-existing-listing-photo-studio.component';
import { CurrencyPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { VintedListingOperationStore } from '../../services/vinted-listing-operation.store';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { MobileSaveBarComponent } from '../../../../../../shared/components/mobile-save-bar/mobile-save-bar.component';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { AttributePickerComponent } from '../../../../../../shared/components/attribute-picker/attribute-picker.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { EntryPageLayoutComponent } from '../../../../../../shared/components/entry-page-layout/entry-page-layout.component';
import type { ProductImageDraft } from '../../../../../../core/models/product-media.models';
import { ProductMediaEditorComponent } from '../../../../../../shared/components/product-media-editor/product-media-editor.component';
import { TwoColumnLayoutComponent } from '../../../../../../shared/components/two-column-layout/two-column-layout.component';
import { CustomSelectComponent } from '../../../../../../shared/components/custom-select/custom-select.component';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import { ToastService } from '../../../../../../shared/components/toast/toast.service';
import { ProductGalleryComponent } from '../../../../../../shared/components/product-gallery/product-gallery.component';
import { VintedListingAgeComponent } from '../vinted-listing-age/vinted-listing-age.component';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import type { MarketplaceEntry } from '../../../../shared/models/marketplace-read.models';
import {
  vintedListingPriceCents,
  type VintedListingEditField,
} from '../../models/vinted-listing-edit-form';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import { VintedListingPhotoSourceService } from '../../../photos/services/vinted-listing-photo-source.service';
import { VintedListingImageService } from '../../../photos/services/vinted-listing-image.service';
import { VintedPhotoEditRejectedError } from '../../../actions/services/vinted-account-action-transport';
import type { ImageCrop } from '../../../../../../core/models/image-crop';
import { VintedAccountViewService } from '../../../accounts/services/vinted-account-view.service';
import { VintedListingMetricsComponent } from '../vinted-listings/vinted-listing-metrics.component';
import { createVintedListingMetricDisplay } from '../vinted-listings/vinted-listing-metric-display';
import { vintedPublicationBadge } from '../../models/vinted-publication-state';
import {
  validateFavoriteOffer,
  type ListingFavoriteDiscount,
} from '../../../messages/models/vinted-favorite-messages';
import { VintedFavoriteMessageApiService } from '../../../messages/services/vinted-favorite-message-api.service';
import { vintedPreparedReadKeys } from '../../../services/vinted-prepared-read-keys';
import { VintedFavoriteDiscountFieldComponent } from '../../../messages/components/vinted-favorite-discount-field/vinted-favorite-discount-field.component';
import { VintedListingExtraFieldsComponent } from '../vinted-listing-extra-fields/vinted-listing-extra-fields.component';
import { VintedListingEditForm } from './vinted-listing-edit-form';

@Component({
  selector: 'app-vinted-listing-detail',
  imports: [
    CurrencyPipe,
    CategoryPickerComponent,
    ReactiveFormsModule,
    ButtonComponent,
    MobileSaveBarComponent,
    BadgeComponent,
    AttributePickerComponent,
    CardComponent,
    CustomSelectComponent,
    EntryPageLayoutComponent,
    ProductMediaEditorComponent,
    TwoColumnLayoutComponent,
    NoticeBannerComponent,
    ProductGalleryComponent,
    VintedListingAgeComponent,
    TextFieldComponent,
    VintedListingMetricsComponent,
    VintedListingBrandDialogComponent,
    VintedListingExtraFieldsComponent,
    VintedFavoriteDiscountFieldComponent,
    VintedListingAiComponent,
    VintedListingHealthCardComponent,
    VintedPhotoStudioLauncherComponent,
    VintedExistingListingPhotoStudioComponent,
  ],
  providers: [VintedListingCategoryService, VintedListingBrandProtection],
  templateUrl: './vinted-listing-detail.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class VintedListingDetailComponent {
  readonly publicationBadge = vintedPublicationBadge;
  readonly store = inject(MarketplaceAccountStore);
  private readonly accountView = inject(VintedAccountViewService);
  private readonly route = inject(ActivatedRoute);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef, { optional: true });
  private readonly router = inject(Router);
  private readonly operations = inject(VintedListingOperationStore);
  private readonly destroy = inject(DestroyRef);
  private readonly toast = inject(ToastService);
  private readonly favoriteMessages = inject(VintedFavoriteMessageApiService);
  private readonly preparedReads = inject(PreparedReadService);
  private readonly workspace = inject(WorkspaceService);
  private readonly photoSource = inject(VintedListingPhotoSourceService);
  private readonly listingImages = inject(VintedListingImageService);
  readonly workspaceId = computed(() => this.workspace.currentWorkspace()?.id ?? null);

  private readonly params = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  readonly connectionId = computed(() => this.params().get('connectionId') ?? '');
  readonly entryId = computed(() => this.params().get('entryId') ?? '');
  /** Neuer Preis, solange die Preisänderung noch zu Vinted übertragen wird. */
  readonly pendingPrice = computed(() => {
    const entry = this.entry();
    return entry ? this.operations.pendingPrice(entry) : null;
  });
  private readonly queryParams = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  readonly accountBanned = computed(() => {
    const connection = this.store.selectedConnection();
    return connection?.accountBanned === true && connection.status !== 'disconnected';
  });
  readonly accountBanLabel = computed(() =>
    vintedAccountBanBadge(this.store.selectedConnection()?.accountBanUntil),
  );
  /** Nur verbundene, nicht gesperrte Cloud-Konten lassen sich hier bearbeiten; sonst bleibt die Leseansicht. */
  private readonly canEditHere = computed(() => {
    const connection = this.store.selectedConnection();
    return (
      connection?.status === 'connected' &&
      !connection.accountBanned &&
      connection.executionMode !== 'local' &&
      this.entry()?.publicationState !== 'processing'
    );
  });
  /** Nach Abbrechen oder Speichern wird die Seite verlassen; die Maske öffnet nicht erneut. */
  private readonly editDismissed = signal(false);
  readonly leaving = this.editDismissed.asReadonly();
  /** Ein Inserat öffnet direkt die Bearbeiten-Maske; eine eigene Detailansicht gibt es nicht mehr. */
  private readonly editRequested = computed(
    () => !this.editDismissed() && (this.queryParams().get('edit') === '1' || this.canEditHere()),
  );
  /** Bis die Maske offen ist, keine Leseansicht zeigen. */
  readonly openingEdit = computed(
    () => this.editRequested() && (this.loading() || this.entry() !== null),
  );
  /** Entwürfe kehren zu den Entwürfen zurück, alle anderen Inserate zum Kleiderschrank. */
  readonly returnLink = computed(() =>
    this.entry()?.publicationState === 'draft'
      ? '/marketplaces/vinted/listing-drafts'
      : '/marketplaces/vinted/listings',
  );
  private preparingEditVersion: number | null = null;
  private readonly loadedEntry = signal<MarketplaceEntry | null>(null);
  private readonly loadedSelection = signal(-1);
  readonly entry = computed(() => {
    const entry = this.loadedEntry();
    return this.store.canManage() &&
      this.store.selectedConnection()?.connectionId === this.connectionId() &&
      this.loadedSelection() === this.store.selectionVersion() &&
      entry?.id === this.entryId()
      ? entry
      : null;
  });
  /** In der Bearbeitung geänderte Fotoreihenfolge; `null`, solange nichts geändert wurde. */
  private readonly arrangedPhotos = signal<readonly string[] | null>(null);
  readonly photos = computed(() => {
    const entry = this.entry();
    // Beim Bearbeiten bleiben die Schlüssel auch nach einer erneuten Signatur gleich.
    const current = this.editing() ? this.fields.current() : null;
    if (current) return this.arrangedPhotos() ?? current.photoUrls;
    return entry?.imageUrls?.length ? entry.imageUrls : entry?.imageUrl ? [entry.imageUrl] : [];
  });
  /** Die gespeicherte Fotoreihenfolge wird beim Speichern vom Anbieter erneut geprüft. */
  readonly canArrangePhotos = computed(
    () => this.editing() && this.fields.current() !== null && !this.busy(),
  );
  /** Zugeschnittene Fotos je Bildschlüssel. Nur die fertigen Kopien werden hochgeladen. */
  private readonly croppedPhotos = signal<Readonly<Record<string, ProductImageDraft>>>({});
  /** Lokale Bildkennungen und Adressen importierter Vinted-Fotos bleiben voneinander getrennt. */
  readonly photoDrafts = computed<readonly ProductImageDraft[]>(() =>
    this.photos().map((url, index) => {
      const cropped = this.editing() ? this.croppedPhotos()[url] : undefined;
      if (cropped) return { ...cropped, fileName: 'Foto ' + (index + 1) };
      const entry = this.entry();
      const originalIndex = url.startsWith('fb:')
        ? (entry?.localImageIds?.indexOf(url.slice(3)) ?? -1)
        : (entry?.providerImageUrls?.indexOf(url) ?? -1);
      return {
        key: url,
        media: null,
        file: null,
        crop: url.startsWith('fb:') ? entry?.localImageCrops?.[url.slice(3)] : null,
        previewCrop: entry?.imageCrops?.[originalIndex],
        fileName: 'Foto ' + (index + 1),
        previewUrl: originalIndex < 0 ? url : (entry?.imageUrls?.[originalIndex] ?? url),
      };
    }),
  );
  /** Lokale Originale bleiben auch nach Ablauf der signierten Vorschau verfügbar. */
  readonly readPhotoForCrop = async (image: ProductImageDraft): Promise<File> => {
    const scope = this.photoStudioScope();
    if (!scope) throw new Error('Das Foto kann diesem Konto nicht zugeordnet werden.');
    const local = image.key.startsWith('fb:');
    const path = local && this.entry()?.localImagePaths?.[image.key.slice(3)];
    const blob = path
      ? await this.listingImages.downloadOriginal(path)
      : await this.photoSource.read(local ? image.previewUrl : image.key, scope);
    const extension =
      blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg';
    return new File([blob], 'vinted-foto.' + extension, { type: blob.type });
  };
  readonly selectedPhoto = signal<string | null>(null);
  readonly description = signal<string | null>(null);
  readonly loading = signal(true);
  readonly editing = signal(false);
  readonly busy = signal(false);
  readonly photoStudioOpen = signal(false);
  readonly photoStudioScope = computed(
    () => {
      const workspaceId = this.workspaceId();
      const entry = this.entry();
      return workspaceId && entry?.workspaceId === workspaceId
        ? { workspaceId, connectionId: entry.connectionId, entryId: entry.id }
        : null;
    },
    {
      equal: (a, b) =>
        a?.workspaceId === b?.workspaceId &&
        a?.connectionId === b?.connectionId &&
        a?.entryId === b?.entryId,
    },
  );
  readonly error = signal<string | null>(null);
  readonly fields = new VintedListingEditForm({
    connectionId: this.connectionId,
    entryId: this.entryId,
    editing: this.editing,
    busy: this.busy,
    error: this.error,
    currentRequest: () => {
      const version = this.requestVersion;
      return () => this.isCurrent(version);
    },
  });
  readonly notice = signal<string | null>(null);
  readonly favoriteDiscount = signal<ListingFavoriteDiscount | null>(null);
  readonly favoriteDiscountPercent = signal<number | null>(null);
  private readonly favoriteDiscountLoading = signal(false);
  readonly favoriteDiscountError = signal<string | null>(null);
  private readonly favoriteDiscountChanged = computed(() => {
    const discount = this.favoriteDiscount();
    return !!discount?.enabled && this.favoriteDiscountPercent() !== discount.discountPercent;
  });
  readonly metricDisplay = createVintedListingMetricDisplay(this.store, () =>
    this.entry() ? [this.entry()!] : [],
  );

  private readonly listingToolContent = computed(() => {
    this.fields.formChanges();
    const values = this.fields.form.getRawValue();
    const stored = this.fields.editingSnapshot()?.content ?? this.entry()?.listingContent;
    const label = (field: VintedListingEditField, value: string) =>
      value
        ? (this.fields.options(field).find((option) => option.value === value)?.label ?? '')
        : '';
    const multiple = (value: string) => value.split(' · ').filter(Boolean);
    return {
      ...emptyVintedListingContent(),
      ...stored,
      title: values.title,
      description: values.description,
      priceCents: vintedListingPriceCents(values.price),
      categoryId: Number(values.categoryId) || null,
      brandId: Number(values.brand) || null,
      brandLabel: this.fields.editingSnapshot()
        ? this.fields.brandLabel()
        : stored?.brandLabel || this.entry()?.brand || '',
      sizeId: Number(values.size) || null,
      sizeLabel: this.fields.editingSnapshot()
        ? label('size', values.size)
        : stored?.sizeLabel || this.entry()?.size || '',
      conditionId: Number(values.condition) || null,
      conditionLabel: this.fields.editingSnapshot()
        ? label('condition', values.condition)
        : stored?.conditionLabel || '',
      packageSizeId: Number(values.package) || null,
      colorIds: [],
      colorLabels: multiple(values.color),
      materialIds: [],
      materialLabels: multiple(values.material),
    };
  });
  readonly listingAiScope = computed(() => {
    const { title, description } = this.listingToolContent();
    return JSON.stringify([this.photoStudioScope(), this.loadedSelection(), title, description]);
  });
  readonly listingAiInput = computed<ListingAiInput | null>(() => {
    const scope = this.photoStudioScope();
    if (!scope || !this.editing()) return null;
    const content = this.listingToolContent();
    return {
      workspaceId: scope.workspaceId,
      mode: content.title.trim() && content.description.trim() ? 'optimize' : 'complete',
      textOnly: true,
      content,
      photos: [],
      photoScope: null,
      categories: [],
      connectionId: scope.connectionId,
    };
  });
  readonly listingHealth = computed(() =>
    evaluateVintedListingHealth({
      content: this.listingToolContent(),
      photoCount: this.photos().length,
      fieldErrors: this.fields.fieldErrors(),
      accountIssue: null,
      schema: this.fields.editingSnapshot()?.schema ?? null,
      brandAvailable: this.fields.brandAvailable(),
      relisting: !this.fields.editingSnapshot(),
    }),
  );

  applyListingAi({ title, description }: ListingAiPatch): void {
    if (!this.listingAiInput() || this.busy()) return;
    if (title) {
      this.fields.form.controls.title.markAsDirty();
      this.fields.form.controls.title.setValue(title);
    }
    if (description) {
      this.fields.form.controls.description.markAsDirty();
      this.fields.form.controls.description.setValue(description);
    }
  }

  focusListingCheckField(field: string): void {
    const target = Array.from(
      this.host?.nativeElement.querySelectorAll<HTMLElement>('[data-listing-check-field]') ?? [],
    ).find((element) => element.dataset['listingCheckField'] === field);
    const control = target?.querySelector<HTMLElement>(
      'button:not(:disabled), input:not([hidden]):not([type="hidden"]):not(:disabled), textarea:not(:disabled)',
    );
    control?.focus();
  }

  openPhotoStudio(): void {
    if (this.editing() && this.photoStudioScope() && this.photos().length && !this.busy())
      this.photoStudioOpen.set(true);
  }

  closePhotoStudio(): void {
    this.photoStudioOpen.set(false);
    afterNextRender(
      () =>
        this.host?.nativeElement
          .querySelector<HTMLElement>('[data-photo-studio-opener] button')
          ?.focus(),
      { injector: this.injector },
    );
  }

  readonly favoriteDiscountPriceCents = computed(() => {
    if (!this.editing()) return null;
    this.fields.formChanges();
    return vintedListingPriceCents(this.fields.form.controls.price.value);
  });
  private readonly hasListingChanges = computed(() => {
    if (!this.editing()) return false;
    this.fields.formChanges();
    const rawFields = this.fields.form.getRawValue();
    const fields = { ...rawFields, price: rawFields.price.trim() };
    const initial = this.fields.initialFields;
    const extraValues = this.fields.extraValues();
    const storedAttributes = this.fields.editingSnapshot()?.content.attributes;
    return (
      this.fields.brandPending() ||
      this.arrangedPhotos() !== null ||
      Object.keys(this.croppedPhotos()).length > 0 ||
      Object.entries(extraValues?.values ?? {}).some(
        ([key, value]) => (storedAttributes?.[key] ?? '') !== value,
      ) ||
      (Object.keys(fields) as (keyof typeof fields)[]).some((key) => {
        if (key === 'color' || key === 'material')
          return (
            fields[key].split(' · ').sort().join(' · ') !==
            initial?.[key].split(' · ').sort().join(' · ')
          );
        if (key === 'price') return fields.price.trim() !== initial?.price.trim();
        return fields[key] !== initial?.[key];
      })
    );
  });
  readonly isDiscountOnlyEdit = computed(
    () => this.favoriteDiscountChanged() && !this.hasListingChanges(),
  );
  readonly canSave = computed(() => {
    this.fields.formChanges();
    if (!this.editing() || !this.entry() || this.busy() || this.photoStudioOpen()) return false;
    const discount = this.favoriteDiscountPercent();
    if (discount !== null && !validateFavoriteOffer({ type: 'percentage', value: discount }))
      return false;
    return (
      this.isDiscountOnlyEdit() ||
      ((this.hasListingChanges() || this.favoriteDiscountChanged()) &&
        !this.fields.form.invalid &&
        Object.keys(this.fields.fieldErrors()).length === 0 &&
        !this.fields.categoryLoading() &&
        !this.fields.brandPending() &&
        !this.fields.checkingBrand() &&
        Object.keys(this.fields.extraErrors()).length === 0 &&
        this.fields.form.controls.categoryId.value ===
          String(this.fields.editingSnapshot()?.content.categoryId ?? ''))
    );
  });
  readonly editStatus = computed(() =>
    this.fields.categoryLoading()
      ? 'Kategorie wird geladen …'
      : this.busy()
        ? 'Rabatt wird gespeichert …'
        : '',
  );

  private requestVersion = 0;
  private requestKey = '';
  private routeKey = '';
  private selected = false;
  private destroyed = false;

  constructor() {
    this.destroy.onDestroy(() => {
      this.destroyed = true;
      this.requestVersion++;
    });
    effect(() => {
      const connectionId = this.connectionId();
      const entryId = this.entryId();
      const accounts = this.store.connections();
      const selected = this.store.selectedConnection();
      const selection = this.store.selectionVersion();
      const loading = this.store.loading();
      const routeKey = JSON.stringify([connectionId, entryId]);
      untracked(() => {
        if (this.routeKey !== routeKey) {
          this.routeKey = routeKey;
          this.selected = false;
          this.requestKey = '';
          this.reset();
        }
        if (!accounts.length) return;
        if (!accounts.some((account) => account.connectionId === connectionId)) {
          void this.router.navigate(['/marketplaces/vinted/listings']);
          return;
        }
        if (selected?.connectionId !== connectionId) {
          if (loading) return;
          if (!this.selected)
            void this.store.selectConnection(connectionId, !this.accountView.showAllAccounts());
          else void this.router.navigate(['/marketplaces/vinted/listings']);
          return;
        }
        this.selected = true;
        const key = JSON.stringify([connectionId, entryId, selection]);
        if (key === this.requestKey) return;
        this.requestKey = key;
        this.reset();
        this.loadedSelection.set(selection);
        const version = this.requestVersion;
        const known = this.store.snapshot()?.publications.items.find((item) => item.id === entryId);
        if (known) this.showEntry(known, version);
        else void this.load(version, connectionId, entryId);
      });
    });
    effect(() => {
      // Echte Auswahlwerte der Kategorie früh laden, damit Bearbeiten sofort vollständig öffnet.
      const categoryId = this.entry()?.listingContent?.categoryId;
      const connectionId = this.connectionId();
      untracked(() => void this.fields.categoryFields.load(connectionId, categoryId));
    });
    effect(() => {
      const entry = this.entry();
      if (!this.editRequested() || this.loading() || this.editing() || !entry) return;
      untracked(() => void this.openRequestedEdit(entry));
    });
    effect(() => {
      const snapshot = this.store.snapshot();
      const id = this.entryId();
      const selected = this.loadedSelection();
      const version = this.store.selectionVersion();
      untracked(() => {
        if (!snapshot || snapshot.connectionId !== this.connectionId() || selected !== version)
          return;
        const item = snapshot.publications.items.find((entry) => entry.id === id);
        if (!item || !this.loadedEntry()) return;
        // Frische Signaturen übernehmen, ohne die Zuordnung laufender Änderungen zu verschieben.
        const current = this.fields.current();
        if (current && this.editing()) {
          if (item.externalId !== this.loadedEntry()?.externalId) return;
          if (current.photoUrls[0]?.startsWith('fb:')) {
            if (!current.photoUrls.every((key) => item.localImageIds?.includes(key.slice(3))))
              return;
          } else if (item.localImageIds) {
            if (this.arrangedPhotos() || Object.keys(this.croppedPhotos()).length) return;
            const photoUrls = item.localImageIds.map((key) => 'fb:' + key);
            if (photoUrls.length && photoUrls.length === item.imageUrls?.length) {
              this.fields.current.set({ ...current, photoUrls });
              this.fields.categoryEdit.update((category) => category && { ...category, photoUrls });
            }
          }
        }
        this.loadedEntry.set(item);
        const description = this.store.cachedListingDescription(this.connectionId(), item);
        if (description !== null) this.description.set(description);
      });
    });
  }

  private async openRequestedEdit(entry: MarketplaceEntry): Promise<void> {
    const version = this.requestVersion;
    if (this.preparingEditVersion === version) return;
    this.preparingEditVersion = version;
    const { categoryFields } = this.fields;
    const connectionId = this.connectionId();
    const categoryId = entry.listingContent?.categoryId;
    const loading = categoryFields.load(connectionId, categoryId).catch(() => null);
    if (!categoryFields.fields(connectionId, categoryId)) await loading;
    if (this.preparingEditVersion === version) this.preparingEditVersion = null;
    // Der Kontoabgleich kann das Objekt austauschen, während dasselbe Inserat geöffnet bleibt.
    if (!this.isCurrent(version) || this.entry()?.id !== entry.id || !this.editRequested()) return;
    this.edit();
    if (!this.editing() || this.queryParams().get('edit') !== '1') return;
    // Den alten Listenparameter erst verbrauchen, wenn die Maske geöffnet ist.
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { edit: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  private reset(): void {
    this.requestVersion++;
    this.editDismissed.set(false);
    this.loadedEntry.set(null);
    this.selectedPhoto.set(null);
    this.description.set(null);
    this.loading.set(true);
    this.editing.set(false);
    this.busy.set(false);
    this.error.set(null);
    this.notice.set(null);
    this.fields.form.reset();
    this.fields.current.set(null);
    this.fields.initialFields = null;
    this.arrangedPhotos.set(null);
    this.croppedPhotos.set({});
    this.photoStudioOpen.set(false);
    this.resetFavoriteDiscount();
  }

  /** Übernimmt Reihenfolge und Auswahl ausschließlich für die Bilder dieses Inserats. */
  onPhotoDraftsChanged(drafts: readonly ProductImageDraft[]): void {
    const current = this.fields.current();
    if (!current || !this.canArrangePhotos()) return;
    const next = drafts.map((draft) => draft.key);
    if (
      next.length < 1 ||
      new Set(next).size !== next.length ||
      next.some((key) => !current.photoUrls.includes(key))
    )
      return;
    const unchanged =
      next.length === current.photoUrls.length &&
      next.every((url, index) => url === current.photoUrls[index]);
    this.arrangedPhotos.set(unchanged ? null : next);
    // Beim Sortieren mitgelieferte Bestandsausschnitte sind keine neuen Bearbeitungen.
    this.croppedPhotos.set(
      Object.fromEntries(
        drafts
          .filter((draft) => {
            const previous = draft.key.startsWith('fb:')
              ? this.entry()?.localImageCrops?.[draft.key.slice(3)]
              : undefined;
            if (!previous) return isRealCrop(draft.crop);
            return !!draft.crop && !sameCrop(previous, draft.crop);
          })
          .map((draft) => [draft.key, draft]),
      ),
    );
  }

  private isCurrent(version: number): boolean {
    return (
      !this.destroyed &&
      version === this.requestVersion &&
      this.store.canManage() &&
      this.loadedSelection() === this.store.selectionVersion() &&
      this.store.selectedConnection()?.connectionId === this.connectionId()
    );
  }
  private showEntry(entry: MarketplaceEntry | null, version: number): void {
    if (!this.isCurrent(version)) return;
    this.loadedEntry.set(entry);
    this.selectedPhoto.set(entry?.imageUrls?.[0] ?? entry?.imageUrl ?? null);
    this.loading.set(false);
    if (!entry) return;
    const description = this.store.cachedListingDescription(this.connectionId(), entry);
    if (description !== null) this.description.set(description);
  }
  private async load(version: number, connectionId: string, entryId: string): Promise<void> {
    try {
      this.showEntry(await this.store.readPublication(connectionId, entryId), version);
    } catch {
      if (this.isCurrent(version)) this.error.set('Das Inserat konnte nicht geladen werden.');
    } finally {
      if (this.isCurrent(version)) this.loading.set(false);
    }
  }
  cancelEdit(): void {
    if (this.busy()) return;
    const entry = this.entry();
    if (entry) this.operations.forgetPhotoEdit(entry);
    // Ohne Detailansicht führt Abbrechen immer zurück in die Liste.
    this.editDismissed.set(true);
    const returnLink = this.returnLink();
    this.requestVersion++;
    this.editing.set(false);
    this.fields.current.set(null);
    this.fields.initialFields = null;
    this.error.set(null);
    this.arrangedPhotos.set(null);
    this.croppedPhotos.set({});
    this.photoStudioOpen.set(false);
    this.resetFavoriteDiscount();
    void this.router.navigate([returnLink]);
  }
  private resetFavoriteDiscount(): void {
    this.favoriteDiscount.set(null);
    this.favoriteDiscountPercent.set(null);
    this.favoriteDiscountLoading.set(false);
    this.favoriteDiscountError.set(null);
  }

  async loadFavoriteDiscount(): Promise<void> {
    const entry = this.entry();
    if (
      !this.editing() ||
      this.favoriteDiscountLoading() ||
      !entry?.externalId ||
      entry.publicationState === 'draft'
    )
      return;
    const { externalId } = entry;
    const version = this.requestVersion;
    const isCurrentEdit = () =>
      this.isCurrent(version) && this.editing() && this.entry()?.id === entry.id;
    this.favoriteDiscountLoading.set(true);
    this.favoriteDiscountError.set(null);
    try {
      const key = vintedPreparedReadKeys.listingDiscount(entry.connectionId, externalId);
      const discount =
        this.preparedReads.take<ListingFavoriteDiscount>(key)?.value ??
        (await this.preparedReads.read(key, () =>
          this.favoriteMessages.readListingDiscount(entry, externalId),
        ));
      if (!isCurrentEdit()) return;
      this.favoriteDiscount.set(discount);
      this.favoriteDiscountPercent.set(discount.discountPercent);
    } catch {
      if (isCurrentEdit())
        this.favoriteDiscountError.set('Der Rabatt konnte nicht geladen werden.');
    } finally {
      if (isCurrentEdit()) this.favoriteDiscountLoading.set(false);
    }
  }
  /** Öffnet ausschließlich den gespeicherten Stand; der Anbieter wird erst beim Speichern gelesen. */
  edit(): void {
    const entry = this.entry();
    if (this.busy() || this.editing() || !entry) return;
    this.requestVersion++;
    this.error.set(null);
    this.notice.set(null);
    this.photoStudioOpen.set(false);
    this.resetFavoriteDiscount();
    this.fields.startEdit(entry, this.description());
    const failed = this.operations.failedPhotoEdit(entry, this.fields.current()?.photoUrls ?? []);
    this.arrangedPhotos.set(failed?.arranged ?? null);
    this.croppedPhotos.set({});
    this.editing.set(true);
    if (failed) {
      const crops: Record<string, ProductImageDraft> = {};
      for (const draft of this.photoDrafts()) {
        const crop = failed.crops[draft.key];
        if (!crop) continue;
        crops[draft.key] = { ...draft, crop, previewCrop: crop };
      }
      this.croppedPhotos.set(crops);
    }
    void this.loadFavoriteDiscount();
  }

  /** Laufende Speicherung im Hintergrund; die Ansicht ist dann bereits geschlossen. */
  savingTask: Promise<void> | null = null;

  /** Speichert den Rabatt in Flipbase und übergibt Inseratänderungen an die Aktionsübersicht. */
  async save(): Promise<void> {
    const discountOnly = this.isDiscountOnlyEdit();
    if ((this.fields.form.invalid && !discountOnly) || this.busy() || !this.canSave()) {
      this.fields.form.markAllAsTouched();
      return;
    }
    const entry = this.entry();
    if (!entry) return;
    const task = discountOnly ? null : this.saveTask();
    this.error.set(null);
    this.notice.set(null);
    if (task && this.showRunningActionError(entry)) return;
    const discount = this.favoriteDiscount();
    if (discount?.enabled && this.favoriteDiscountChanged() && entry.externalId) {
      const version = this.requestVersion;
      const percent = this.favoriteDiscountPercent();
      this.busy.set(true);
      this.favoriteDiscountError.set(null);
      try {
        await this.favoriteMessages.saveListingDiscount(entry, entry.externalId, percent);
        if (!this.isCurrent(version) || this.entry()?.id !== entry.id) return;
        this.favoriteDiscount.set({ ...discount, discountPercent: percent });
        this.toast.success('Rabatt gespeichert', entry.title);
      } catch {
        if (this.isCurrent(version))
          this.favoriteDiscountError.set('Der Rabatt konnte nicht gespeichert werden.');
        return;
      } finally {
        if (this.isCurrent(version)) this.busy.set(false);
      }
      if (task && this.showRunningActionError(entry)) return;
    }
    const returnLink = this.returnLink();
    const base = this.fields.current()?.photoUrls;
    const photoEdit =
      base?.[0]?.startsWith('fb:') &&
      (this.arrangedPhotos() || Object.keys(this.croppedPhotos()).length)
        ? { base, arranged: this.arrangedPhotos(), crops: cropValues(this.croppedPhotos()) }
        : undefined;
    const cover = photoEdit ? this.photoDrafts()[0] : null;
    this.editDismissed.set(true);
    this.editing.set(false);
    this.fields.current.set(null);
    this.arrangedPhotos.set(null);
    this.croppedPhotos.set({});
    this.photoStudioOpen.set(false);
    this.resetFavoriteDiscount();
    if (task)
      this.savingTask = this.operations
        .updateListing(
          cover ? { ...entry, imageUrl: cover.previewUrl, coverCrop: cover.previewCrop } : entry,
          task,
          photoEdit,
        )
        .catch(() => undefined);
    await this.router.navigate([returnLink]);
  }

  private showRunningActionError(entry: MarketplaceEntry): boolean {
    if (!this.operations.isRunning(entry)) return false;
    this.error.set(
      'Für dieses Inserat läuft bereits eine Aktion. Warte, bis sie abgeschlossen ist.',
    );
    return true;
  }

  /** Hält alle Eingaben fest, damit das Speichern unabhängig von dieser Ansicht weiterläuft. */
  private saveTask(): () => Promise<void> {
    const store = this.store;
    const connectionId = this.connectionId();
    const entryId = this.entryId();
    const current = this.fields.current();
    const rawFields = this.fields.form.getRawValue();
    const fields = { ...rawFields, price: rawFields.price.trim() };
    const initial = this.fields.initialFields;
    const category = this.fields.categoryEdit();
    const categoryEdit =
      category && current ? { ...category, photoUrls: current.photoUrls } : category;
    const extras = this.fields.extraValues();
    const arranged = this.arrangedPhotos();
    const desired = arranged ?? current?.photoUrls ?? [];
    const local = current?.photoUrls[0]?.startsWith('fb:');
    const paths = this.entry()?.localImagePaths;
    const edits = Object.entries(this.croppedPhotos()).filter(([key]) => desired.includes(key));
    const crops = cropValues(Object.fromEntries(edits));
    const workspaceId = this.workspaceId();
    const listingImages = this.listingImages;
    const intent = {
      base: current,
      fields,
      initialFields: initial,
      categoryEdit,
      extras,
    };
    return async () => {
      const changed = current && (arranged || edits.length);
      let replacements: Readonly<Record<string, string>> | undefined;
      if (local && edits.length) {
        if (!workspaceId) throw new Error('Das Foto kann diesem Konto nicht zugeordnet werden.');
        try {
          const files: Record<string, File> = {};
          for (const [key, draft] of edits) {
            const path = paths?.[key.slice(3)];
            if (draft.file) files[key] = draft.file;
            else if (path && draft.crop)
              files[key] = await listingImages.renderSavedCrop(path, draft.crop);
            else throw new Error('Der fertige Bildausschnitt fehlt.');
          }
          replacements = await listingImages.stageEditImages(
            { workspaceId, connectionId, entryId },
            files,
            crops,
          );
        } catch (error) {
          throw new VintedPhotoEditRejectedError(
            error instanceof Error ? error.message : 'Das Foto konnte nicht vorbereitet werden.',
          );
        }
      }
      await store.saveListingIntent(connectionId, entryId, {
        ...intent,
        photos: changed
          ? {
              base: current.photoUrls,
              desired,
              ...(replacements ? { replacements } : {}),
              ...(!local && edits.length ? { crops } : {}),
            }
          : null,
      });
    };
  }
}
function cropValues(
  photos: Readonly<Record<string, ProductImageDraft>>,
): Record<string, ImageCrop> {
  const crops: Record<string, ImageCrop> = {};
  for (const [id, draft] of Object.entries(photos)) {
    if (!draft.crop) continue;
    const { x, y, width, height, rotation } = draft.crop;
    crops[id] = { x, y, width, height, rotation };
  }
  return crops;
}
function sameCrop(a: ImageCrop, b: ImageCrop): boolean {
  return (
    a.rotation === b.rotation &&
    Math.abs(a.x - b.x) < 1e-6 &&
    Math.abs(a.y - b.y) < 1e-6 &&
    Math.abs(a.width - b.width) < 1e-6 &&
    Math.abs(a.height - b.height) < 1e-6
  );
}
/** Ein Ausschnitt, der das Foto tatsächlich verändert. */
function isRealCrop(crop: ImageCrop | null | undefined): crop is ImageCrop {
  return (
    !!crop && (crop.rotation !== 0 || crop.x > 0 || crop.y > 0 || crop.width < 1 || crop.height < 1)
  );
}
