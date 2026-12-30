import {
  KleinanzeigenTransferTargetComponent,
  type KleinanzeigenCategorySelection,
} from '../../../marketplaces/kleinanzeigen/components/kleinanzeigen-transfer-target/kleinanzeigen-transfer-target.component';
import type { KleinanzeigenDraftInput } from '../../../marketplaces/kleinanzeigen/models/kleinanzeigen-transfer-mapping';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  Injector,
  signal,
  untracked,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../../../../core/services/auth.service';
import { KleinanzeigenAccountService } from '../../../marketplaces/kleinanzeigen/services/kleinanzeigen-account.service';
import { KleinanzeigenExtensionBridge } from '../../../marketplaces/kleinanzeigen/services/kleinanzeigen-extension-bridge';
import { Location } from '@angular/common';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { MobileSaveBarComponent } from '../../../../shared/components/mobile-save-bar/mobile-save-bar.component';
import { CustomCheckboxComponent } from '../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { NumberInputComponent } from '../../../../shared/components/number-input/number-input.component';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';
import {
  CustomSelectComponent,
  type SelectOption,
} from '../../../../shared/components/custom-select/custom-select.component';
import { EntryPageLayoutComponent } from '../../../../shared/components/entry-page-layout/entry-page-layout.component';
import { TwoColumnLayoutComponent } from '../../../../shared/components/two-column-layout/two-column-layout.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { ConfirmDialogService } from '../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { ListingExtensionService } from '../../services/listing-extension.service';
import { ListingService } from '../../services/listing.service';
import { ListingTemplateService } from '../../services/listing-template.service';
import type {
  ListingContent,
  ListingEditorItem,
  ListingItemDetails,
  ListingPriceType,
  ListingRow,
  ListingShippingType,
  ListingStyleTone,
} from '../../models/listing.models';
import { canPrepareListing } from '../../models/listing.rules';
import { ListingExtensionHelpComponent } from '../../components/listing-extension-help/listing-extension-help.component';
import { ListingImageEditorComponent } from '../../../../shared/components/listing-image-editor/listing-image-editor.component';
import { PreparedReadService } from '../../../../core/services/prepared-read.service';
import { ListingImagesService, listingImagesKey } from '../../services/listing-images.service';
import type { ListingImageDraft } from '../../models/listing.models';
import type { InventoryItem } from '../../../../core/models/flipbase.models';

@Component({
  selector: 'app-listing-editor',
  imports: [
    ButtonComponent,
    MobileSaveBarComponent,
    CustomCheckboxComponent,
    CustomSelectComponent,
    EntryPageLayoutComponent,
    ListingExtensionHelpComponent,
    ListingImageEditorComponent,
    NumberInputComponent,
    ReactiveFormsModule,
    TextFieldComponent,
    TwoColumnLayoutComponent,
    KleinanzeigenTransferTargetComponent,
  ],
  providers: [KleinanzeigenExtensionBridge],
  templateUrl: './listing-editor.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:beforeunload)': 'beforeUnload($event)' },
})
export class ListingEditorComponent {
  readonly listingService = inject(ListingService);
  readonly extension = inject(ListingExtensionService);
  private readonly listingTemplate = inject(ListingTemplateService);
  private readonly listingImages = inject(ListingImagesService);
  private readonly preparedReads = inject(PreparedReadService);
  private readonly location = inject(Location);
  private readonly workspaceService = inject(WorkspaceService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);
  private readonly selectedMarketplaceAccount = (() => {
    const connectionId = this.route.snapshot.queryParamMap?.get('connectionId');
    return connectionId
      ? {
          connectionId,
          workspaceId: this.route.snapshot.queryParamMap.get('workspaceId'),
          userId: this.injector.get(AuthService).currentUser()?.id,
        }
      : null;
  })();
  readonly accountSelectionError = signal<string | null>(null);
  readonly selectedAccountName = signal('');
  private async validateSelectedAccount(): Promise<boolean> {
    const target = this.selectedMarketplaceAccount;
    if (!target) return true;
    const auth = this.injector.get(AuthService);
    const current = () =>
      auth.currentUser()?.id === target.userId &&
      !!target.userId &&
      target.workspaceId === this.workspaceService.currentWorkspace()?.id &&
      !this.workspaceService.currentWorkspace()?.archived_at;
    this.accountSelectionError.set(null);
    try {
      if (!current() || !target.workspaceId)
        throw new Error(
          'Die Kontoauswahl gehört nicht mehr zu Deinem Konto. Wähle das Konto erneut in der Marktplatzübersicht.',
        );
      const result = await this.injector
        .get(KleinanzeigenAccountService)
        .readAccounts(target.workspaceId);
      const account = result.canManage
        ? result.accounts.find(
            (row) =>
              row.connectionId === target.connectionId && row.workspaceId === target.workspaceId,
          )
        : null;
      if (!current()) return false;
      if (!account || account.status !== 'connected' || !account.localGrant?.active)
        throw new Error(
          'Das ausgewählte Kleinanzeigen-Konto ist nicht mehr verbunden. Erneuere seine Freigabe in der Marktplatzübersicht.',
        );
      const binding = await this.injector
        .get(KleinanzeigenExtensionBridge)
        .status(target.workspaceId);
      if (!current()) return false;
      if (!binding)
        throw new Error(
          'In diesem Browser fehlt die Freigabe für das gewählte Konto. Erneuere sie in der Marktplatzübersicht.',
        );
      if (
        binding.connectionId !== account.connectionId ||
        binding.externalAccountId !== account.externalAccountId ||
        binding.generation !== account.localGrant.generation ||
        Date.parse(binding.expiresAt) <= Date.now()
      )
        throw new Error(
          'Die lokale Freigabe passt nicht zum gewählten Konto. Prüfe seine Verbindung in der Marktplatzübersicht.',
        );
      this.selectedAccountName.set(account.displayName);
      return true;
    } catch (error) {
      if (current())
        this.accountSelectionError.set(
          error instanceof Error
            ? error.message
            : 'Das ausgewählte Konto konnte nicht geprüft werden.',
        );
      else
        this.accountSelectionError.set(
          'Die Anmeldung wurde gewechselt. Wähle das Konto erneut in der Marktplatzübersicht.',
        );
      return false;
    }
  }
  private baseline = '';
  private imageBaseline = '[]';
  private targetBaseline = 'null';
  readonly targetFields = signal<KleinanzeigenCategorySelection | null>(null);
  readonly transferListing = computed(() => {
    const listing = this.listingService.getById(this.listingId() ?? '')?.listing;
    return listing?.sourceReference ? listing : null;
  });
  private imageLoadRequest = 0;
  private loadedImageKey = '';
  readonly imageDrafts = signal<readonly ListingImageDraft[]>([]);
  readonly imagesLoading = signal(false);
  readonly imagesLoadError = signal<string | null>(null);
  readonly isSaving = signal(false);
  readonly imageEditing = signal(false);
  readonly helpOpen = signal(false);
  readonly connectionAttempted = signal(false);
  readonly preparedListingId = signal<string | null>(null);
  readonly listingId = signal<string | null>(this.route.snapshot.paramMap.get('id'));
  readonly isEdit = computed(() => this.listingId() !== null);
  /** Bestätigte Bestände bleiben beim Nachladen stehen. */
  readonly isLoading = computed(
    () =>
      this.listingService.loading() &&
      this.listingService.loadedWorkspaceId() !== this.workspaceService.currentWorkspace()?.id,
  );
  readonly loadError = computed(() =>
    typeof this.listingService?.error === 'function' ? this.listingService.error() : null,
  );
  private readonly selectedItemId = signal('');
  readonly priceTypeOptions: readonly SelectOption<ListingPriceType>[] = [
    { value: 'FIXED', label: 'Festpreis' },
    { value: 'NEGOTIABLE', label: 'Verhandlungsbasis' },
  ];
  readonly shippingTypeOptions: readonly SelectOption<ListingShippingType>[] = [
    { value: 'pickup', label: 'Abholung' },
    { value: 'shipping', label: 'Versand' },
    { value: 'both', label: 'Beides' },
  ];
  readonly styleToneOptions: readonly SelectOption<ListingStyleTone>[] = [
    { value: 'dealer', label: 'Neutral' },
    { value: 'collector', label: 'Für Sammler' },
    { value: 'bargain', label: 'Schnäppchen' },
  ];
  readonly conditionOptions: readonly SelectOption<InventoryItem['condition'] | null>[] = [
    { value: null, label: 'Nicht angegeben' },
    { value: 'new', label: 'Neu' },
    { value: 'like_new', label: 'Wie neu' },
    { value: 'very_good', label: 'Sehr gut' },
    { value: 'used', label: 'Gebraucht' },
    { value: 'heavily_used', label: 'Stark gebraucht' },
    { value: 'defective', label: 'Defekt / Ersatzteil' },
  ];
  readonly itemOptions = computed<readonly SelectOption<string>[]>(() =>
    this.listingService
      .items()
      .filter((item) => {
        if (item.archivedAt || item.status === 'archived' || item.status === 'sold') {
          return false;
        }
        if (item.targetKind === 'catalog_product') {
          return (item.availableQuantity ?? 0) > 0;
        }
        return true;
      })
      .map((item) => ({
        value: item.id,
        label:
          item.targetKind === 'catalog_product'
            ? `${item.title} · Mengenbestand: ${item.availableQuantity ?? 0}`
            : `${item.title} · Einzelstück`,
        description:
          this.createIssueFor(item) ??
          (item.targetKind === 'catalog_product' ? undefined : this.itemStatusLabel(item.status)),
        searchText: [item.title, item.brand, item.category].filter(Boolean).join(' '),
      })),
  );
  readonly form = new FormGroup({
    inventoryItemId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    title: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/.*\S.*/), Validators.maxLength(65)],
    }),
    description: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(4000)],
    }),
    price: new FormControl<number | null>(null, [
      Validators.required,
      Validators.min(0),
      Validators.max(99_999_999),
      Validators.pattern(/^\d+(\.\d{1,2})?$/),
    ]),
    priceType: new FormControl<ListingPriceType>('NEGOTIABLE', { nonNullable: true }),
    shippingType: new FormControl<ListingShippingType>('both', { nonNullable: true }),
    shippingPrice: new FormControl<number | null>(null, [
      Validators.min(0),
      Validators.pattern(/^\d+(\.\d{1,2})?$/),
    ]),
    postalCode: new FormControl('', [Validators.pattern(/^\d{5}$/)]),
    brand: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(120)] }),
    category: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(240)] }),
    model: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(120)] }),
    size: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(80)] }),
    color: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(80)] }),
    material: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(120)] }),
    condition: new FormControl<InventoryItem['condition'] | null>(null),
    conditionNotes: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(500)],
    }),
    styleTone: new FormControl<ListingStyleTone>('dealer', { nonNullable: true }),
    includeNonSmoking: new FormControl(false, { nonNullable: true }),
    includeDisclaimer: new FormControl(true, { nonNullable: true }),
  });
  readonly selectedItem = computed(
    () => this.listingService.items().find((item) => item.id === this.selectedItemId()) ?? null,
  );
  readonly transferDraft = computed(() => {
    const id = this.listingId();
    return id ? this.listingService.getById(id)?.listing.sourceReference != null : false;
  });
  readonly selectedOpenListing = computed(() => {
    if (this.isEdit()) return null;
    const item = this.selectedItem();
    return item ? this.openListingFor(item.id) : null;
  });
  readonly selectedItemIssue = computed(() => {
    if (this.isEdit()) return null;
    const item = this.selectedItem();
    return item ? this.createIssueFor(item) : null;
  });

  constructor() {
    this.extension.start();
    effect(() => {
      if (this.helpOpen() && this.extension.available() && this.preparedListingId()) {
        void this.publishPreparedListing();
      }
    });
    effect(() => {
      const workspaceId = this.workspaceService.currentWorkspace()?.id;
      if (!workspaceId) {
        this.listingService.clear();
        return;
      }
      if (this.listingService.loadedWorkspaceId() !== workspaceId) {
        void this.listingService.load(workspaceId);
      }
    });
    effect(() => {
      const id = this.listingId();
      if (!id) return;
      const row = this.listingService.getById(id);
      if (!row) return;
      this.form.patchValue({
        inventoryItemId: row.item?.id ?? '',
        ...row.listing.content,
        ...this.itemDetailsFormValue(row.listing.content.itemDetails, row.item),
      });
      this.targetFields.set(
        row.listing.sourceReference
          ? {
              categoryId: row.listing.categoryId ?? null,
              categoryFields: row.listing.categoryFields ?? {},
              schemaRevision: row.listing.schemaRevision ?? null,
            }
          : null,
      );
      this.selectedItemId.set(row.item?.id ?? '');
      this.form.controls.inventoryItemId.disable({ emitEvent: false });
      this.storeBaseline();
    });
    effect(() => {
      const item = this.selectedItem();
      const id = this.listingId();
      if (!item && !id) return;
      const key = `${id ?? 'new'}:${item?.id ?? 'source'}`;
      if (key === this.loadedImageKey) return;
      this.loadedImageKey = key;
      const request = ++this.imageLoadRequest;
      const imagesKey = listingImagesKey(id ?? '');
      const prepared = id
        ? this.preparedReads.take<readonly ListingImageDraft[]>(imagesKey)?.value
        : null;
      this.imagesLoadError.set(null);
      if (prepared) {
        this.imageDrafts.set(prepared);
        this.imageBaseline = untracked(() => this.imageSnapshot());
        this.imagesLoading.set(false);
        return;
      }
      this.imagesLoading.set(Boolean(id));
      void (
        id
          ? this.preparedReads.read(imagesKey, () =>
              this.listingImages.load(
                id,
                item,
                this.listingService.getById(id)?.listing.imageSelectionSaved === true,
              ),
            )
          : this.listingImages.defaults(item!)
      )
        .then((images) => {
          if (request !== this.imageLoadRequest) return;
          if (id) {
            this.imageDrafts.set(images);
            this.imageBaseline = this.imageSnapshot();
          } else {
            this.imageDrafts.update((current) =>
              current.map((image) => images.find((loaded) => loaded.key === image.key) ?? image),
            );
          }
          this.imagesLoading.set(false);
        })
        .catch((error: unknown) => {
          if (request === this.imageLoadRequest) {
            this.imagesLoading.set(false);
            this.imagesLoadError.set(
              error instanceof Error ? error.message : 'Bilder konnten nicht geladen werden.',
            );
          }
        });
    });
    this.form.controls.inventoryItemId.valueChanges.subscribe((itemId) => {
      const item = this.listingService.items().find((candidate) => candidate.id === itemId);
      if (!this.isEdit()) {
        this.imageDrafts.set(
          [...(item?.media ?? [])]
            .sort((left, right) => (left.sort_order ?? 0) - (right.sort_order ?? 0))
            .map((image) => ({
              key: image.storage_path,
              storagePath: image.storage_path,
              file: null,
              fileName: image.file_name ?? image.storage_path.split('/').at(-1) ?? 'Bild',
              previewUrl: '',
            })),
        );
        this.imageBaseline = this.imageSnapshot();
      }
      this.selectedItemId.set(itemId);
      if (!this.isEdit() && item) {
        this.form.patchValue(this.itemDetailsFormValue(null, item), { emitEvent: false });
      }
      if (this.isEdit()) return;
      this.form.controls.price.setValue(item?.expectedValue ?? null);
    });
    this.form.controls.shippingType.valueChanges.subscribe((type) => {
      if (type === 'pickup') this.form.controls.shippingPrice.setValue(null);
    });
    this.storeBaseline();
  }

  hasUnsavedChanges(): boolean {
    return (
      this.imageEditing() ||
      this.baseline !== JSON.stringify(this.form.getRawValue()) ||
      this.imageBaseline !== this.imageSnapshot() ||
      this.targetBaseline !== JSON.stringify(this.targetFields())
    );
  }
  beforeUnload(event: BeforeUnloadEvent): void {
    if (this.hasUnsavedChanges()) event.preventDefault();
  }

  async generate(): Promise<void> {
    const item = this.selectedItem();
    const price = this.form.controls.price.value;
    if (!item || price === null) return;
    if (
      (this.form.controls.title.dirty || this.form.controls.description.dirty) &&
      !(await this.confirmDialog.ask({
        title: 'Manuell bearbeitete Texte ersetzen?',
        text: 'Titel und Beschreibung werden durch die neu erzeugte Vorlage ersetzt.',
        confirmLabel: 'Texte ersetzen',
      }))
    ) {
      return;
    }
    const generated = this.listingTemplate.generateKleinanzeigenListing(
      this.toInventoryItem(item),
      price,
      {
        includeDisclaimer: this.form.controls.includeDisclaimer.value,
        includeNonSmoking: this.form.controls.includeNonSmoking.value,
        styleTone: this.form.controls.styleTone.value,
      },
      this.itemDetails(),
    );
    this.form.patchValue({
      title: generated.title.slice(0, 65),
      description: generated.description,
    });
  }

  async copyTexts(): Promise<void> {
    if (!navigator.clipboard) {
      this.toast.error('Texte konnten nicht kopiert werden.');
      return;
    }
    try {
      await navigator.clipboard.writeText(
        `${this.form.controls.title.value}\n\n${this.form.controls.description.value}`,
      );
      this.toast.success('Titel und Beschreibung wurden kopiert.');
    } catch (error: unknown) {
      this.toast.error(
        'Texte konnten nicht kopiert werden.',
        error instanceof Error ? error.message : undefined,
      );
    }
  }

  async save(): Promise<void> {
    const selectedItemIssue = this.selectedItemIssue();
    if (selectedItemIssue) {
      this.toast.error('Dieser Artikel kann nicht vorbereitet werden.', selectedItemIssue);
      return;
    }
    if (
      this.form.invalid ||
      this.isSaving() ||
      this.imageEditing() ||
      this.imagesLoading() ||
      this.imagesLoadError()
    ) {
      this.form.markAllAsTouched();
      return;
    }
    this.isSaving.set(true);
    try {
      if (!(await this.validateSelectedAccount())) return;
      const content = this.content();
      const selectedItem = this.selectedItem();
      const result = this.isEdit()
        ? await this.listingService.updateContent(this.listingId()!, content)
        : await this.listingService.prepare(
            this.form.controls.inventoryItemId.value,
            content,
            selectedItem?.targetKind,
          );
      if (result.error) {
        this.toast.error('Inserat konnte nicht gespeichert werden.', result.error.message);
        return;
      }
      if (!this.isEdit() && result.data) {
        this.loadedImageKey = `${result.data.id}:${this.selectedItemId()}`;
        this.imageLoadRequest += 1;
        this.listingId.set(result.data.id);
        this.form.controls.inventoryItemId.disable({ emitEvent: false });
        this.location.replaceState(`/listings/${result.data.id}`);
      }
      if (!result.data) {
        this.toast.error('Inserat wurde gespeichert, konnte aber nicht neu geladen werden.');
        return;
      }
      try {
        const savedImages = await this.listingImages.save(
          result.data.id,
          result.data.workspaceId,
          this.imageDrafts(),
        );
        this.imageDrafts.set(savedImages);
      } catch (error: unknown) {
        this.toast.error(
          'Inserat gespeichert, Bilder konnten nicht gespeichert werden.',
          error instanceof Error ? error.message : undefined,
        );
        return;
      }
      this.storeBaseline();
      if (this.transferDraft()) {
        await this.listingService.load(result.data.workspaceId);
        this.storeBaseline();
        this.toast.success(
          'Zielfassung gespeichert. Prüfe die Kategorie und den Veröffentlichungsstatus.',
        );
        return;
      }
      if (this.route.snapshot.paramMap.get('id')) {
        this.toast.success('Inserat gespeichert.');
        void this.router.navigate(['/listings']);
        return;
      }
      const row = result.data ? this.listingService.getById(result.data.id) : null;
      if (!row) {
        this.toast.error('Inserat gespeichert, aber die Daten konnten nicht neu geladen werden.');
        void this.router.navigate(['/listings']);
        return;
      }
      if (!this.extension.available()) {
        this.preparedListingId.set(row.listing.id);
        this.helpOpen.set(true);
        this.toast.success(
          'Inserat wurde vorbereitet.',
          'Verbinde die Erweiterung, um es zu öffnen.',
        );
        return;
      }
      await this.publishListing({ ...row, listing: { ...row.listing, imageSelectionSaved: true } });
    } finally {
      this.isSaving.set(false);
    }
  }

  cancel(): void {
    void this.router.navigate(['/listings']);
  }
  closeHelp(): void {
    this.helpOpen.set(false);
    if (this.preparedListingId()) void this.router.navigate(['/listings']);
  }
  checkConnection(): void {
    this.connectionAttempted.set(true);
    this.extension.checkNow();
  }
  categoryLabel(category: string | null): string {
    return category?.split(' > ').at(-1)?.trim() || 'Ohne Kategorie';
  }
  private async publishPreparedListing(): Promise<void> {
    const id = this.preparedListingId();
    if (!id) return;
    this.preparedListingId.set(null);
    this.helpOpen.set(false);
    const row = this.listingService.getById(id);
    if (row)
      await this.publishListing({ ...row, listing: { ...row.listing, imageSelectionSaved: true } });
    else void this.router.navigate(['/listings']);
  }
  private async publishListing(row: ListingRow): Promise<void> {
    const payload = await this.listingService.buildExtensionPayload(row);
    if (!(await this.validateSelectedAccount())) return;
    const published = await this.extension.publish(payload.payload);
    if (!published?.success) {
      this.toast.error('Kleinanzeigen konnte nicht geöffnet werden.', published?.error);
      return;
    }
    if (payload.missingImages.length) {
      const count = payload.missingImages.length;
      this.toast.warning(
        `${count} ${count === 1 ? 'Bild konnte' : 'Bilder konnten'} nicht übertragen werden.`,
      );
    }
    this.toast.success(
      'Übergabe an Kleinanzeigen gestartet.',
      'Prüfe dort die Kategorie und alle Angaben.',
    );
    void this.router.navigate(['/listings']);
  }
  transferContent(): KleinanzeigenDraftInput {
    const content = this.content();
    const fields = this.targetFields();
    return {
      title: content.title,
      description: content.description,
      priceCents: content.price === null ? null : Math.round(content.price * 100),
      currency: 'EUR',
      priceType: content.priceType,
      shippingType: content.shippingType,
      shippingPriceCents:
        content.shippingPrice === null ? null : Math.round(content.shippingPrice * 100),
      postalCode: content.postalCode,
      categoryId: fields?.categoryId ?? null,
      categoryFields: fields?.categoryFields ?? {},
      schemaRevision: fields?.schemaRevision ?? null,
    };
  }
  async refreshTransfer(): Promise<void> {
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    if (workspaceId) await this.listingService.load(workspaceId);
  }
  private content(): ListingContent {
    return {
      ...(this.transferDraft() ? (this.targetFields() ?? {}) : {}),
      title: this.form.controls.title.value,
      description: this.form.controls.description.value,
      price: this.form.controls.price.value ?? 0,
      priceType: this.form.controls.priceType.value,
      shippingType: this.form.controls.shippingType.value,
      shippingPrice: this.form.controls.shippingPrice.value,
      postalCode: this.form.controls.postalCode.value?.trim() || null,
      itemDetails: this.itemDetails(),
    };
  }
  private itemDetails(): ListingItemDetails {
    const fields = this.form.controls;
    return {
      brand: fields.brand.value.trim() || null,
      category: fields.category.value.trim() || null,
      model: fields.model.value.trim() || null,
      size: fields.size.value.trim() || null,
      color: fields.color.value.trim() || null,
      material: fields.material.value.trim() || null,
      condition: fields.condition.value,
      conditionNotes: fields.conditionNotes.value.trim() || null,
    };
  }
  private itemDetailsFormValue(
    details: Partial<ListingItemDetails> | null | undefined,
    item: ListingEditorItem | null,
  ) {
    return {
      brand: details?.brand === undefined ? (item?.brand ?? '') : (details.brand ?? ''),
      category:
        details?.category === undefined
          ? item?.category
            ? this.categoryLabel(item?.category)
            : ''
          : (details.category ?? ''),
      model: details?.model === undefined ? (item?.model ?? '') : (details.model ?? ''),
      size: details?.size === undefined ? (item?.size ?? '') : (details.size ?? ''),
      color: details?.color === undefined ? (item?.color ?? '') : (details.color ?? ''),
      material: details?.material === undefined ? (item?.material ?? '') : (details.material ?? ''),
      condition: details?.condition === undefined ? (item?.condition ?? null) : details.condition,
      conditionNotes:
        details?.conditionNotes === undefined
          ? (item?.conditionNotes ?? '')
          : (details.conditionNotes ?? ''),
    };
  }
  private storeBaseline(): void {
    this.targetBaseline = JSON.stringify(this.targetFields());
    this.baseline = JSON.stringify(this.form.getRawValue());
    this.imageBaseline = this.imageSnapshot();
  }
  private imageSnapshot(): string {
    return JSON.stringify(
      this.imageDrafts().map((image) => [image.key, image.storagePath, image.file?.name]),
    );
  }

  private createIssueFor(item: ListingEditorItem): string | null {
    const openListing = this.openListingFor(item.id);
    if (openListing) return 'Für diesen Artikel besteht bereits ein offenes Inserat.';
    const eligibility = canPrepareListing({
      targetKind: item.targetKind,
      availableQuantity: item.availableQuantity,
      status: item.status,
      archivedAt: item.archivedAt,
    });
    return eligibility.allowed ? null : eligibility.reason;
  }

  private openListingFor(itemId: string): ListingRow | null {
    return (
      this.listingService
        .rows()
        .find(
          (row) =>
            row.item?.id === itemId &&
            row.listing.status !== 'ended' &&
            row.listing.id !== this.listingId(),
        ) ?? null
    );
  }

  private itemStatusLabel(status: ListingEditorItem['status']): string {
    const labels: Record<ListingEditorItem['status'], string> = {
      received: 'Auf Lager',
      needs_review: 'Prüfung nötig',
      researched: 'Recherchiert',
      ready: 'Bereit',
      listed: 'Gelistet',
      reserved: 'Reserviert',
      sold: 'Verkauft',
      returned: 'Retourniert',
      archived: 'Archiviert',
      defective: 'Defekt / Ersatzteil',
    };
    return labels[status];
  }

  private toInventoryItem(item: ListingEditorItem): InventoryItem {
    return {
      id: item.id,
      workspace_id: item.workspaceId,
      title: item.title,
      brand: this.form.controls.brand.value.trim() || null,
      category: this.form.controls.category.value.trim() || null,
      model: this.form.controls.model.value.trim() || null,
      condition: this.form.controls.condition.value ?? 'like_new',
      condition_notes: this.form.controls.conditionNotes.value.trim() || null,
      description: item.description,
      status: item.status,
      allocated_purchase_cost: item.allocatedPurchaseCost,
      expected_value: item.expectedValue,
      archived_at: item.archivedAt,
      media: [...item.media],
    };
  }
}
