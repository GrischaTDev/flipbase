import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  LucideDynamicIcon,
  LucideX as X,
  LucidePlus as Plus,
  LucideBoxes as Boxes,
  LucideSparkles as Sparkles,
  LucideCamera as Camera,
  LucideBarcode as Barcode,
  LucideImage as Image,
  LucideTrash2 as Trash2,
  LucideCrop as Crop,
} from '@lucide/angular';
import { InventoryService, CreateItemPayload } from '../../../../core/services/inventory.service';
import { PurchaseService } from '../../../../core/services/purchase.service';
import { MediaService } from '../../../../core/services/media.service';
import { AiAssistantService, AiVisualScanResult } from '../../services/ai-assistant.service';
import {
  BarcodeLookupService,
  BarcodeProductInfo,
} from '../../../../core/services/barcode-lookup.service';
import { BarcodeScannerComponent } from '../../../../shared/components/barcode-scanner/barcode-scanner.component';
import { AiPhotoScannerModalComponent } from '../ai-photo-scanner-modal/ai-photo-scanner-modal.component';
import {
  ImageCropperModalComponent,
  CroppedImageResult,
} from '../../../../shared/components/image-cropper-modal/image-cropper-modal.component';
import { CategoryPickerComponent } from '../../../../shared/components/category-picker/category-picker.component';
import { BrandService } from '../../../../core/services/brand.service';
import { ProductCategoryService } from '../../../../core/services/product-category.service';
import { BrandPickerComponent } from '../../../../shared/components/brand-picker/brand-picker.component';
import { InventoryItem, ItemCondition, ItemStatus } from '../../../../core/models/flipbase.models';

import {
  CustomSelectComponent,
  SelectOption,
} from '../../../../shared/components/custom-select/custom-select.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';
import { NumberInputComponent } from '../../../../shared/components/number-input/number-input.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { LoggerService } from '../../../../core/services/logger.service';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { SyncStatusService } from '../../../../core/services/sync-status.service';
import { CatalogService } from '../../../../core/services/catalog.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { UnsavedEntryLockService } from '../../../../core/services/unsaved-entry-lock.service';
import { canonicalGtin, normalizeGtin } from '../../../../shared/utils/gtin';

interface MultiCreateResult {
  readonly status: 'success' | 'partial' | 'failed';
  readonly total: number;
  readonly created: readonly InventoryItem[];
  readonly failures: readonly Error[];
}

type ItemCreatePayload = CreateItemPayload & {
  readonly categoryId: string | null;
  readonly brandId: string | null;
};

@Component({
  selector: 'app-item-create-modal',
  imports: [
    ModalShellComponent,
    ButtonComponent,
    TextFieldComponent,
    NumberInputComponent,
    NgTemplateOutlet,
    ReactiveFormsModule,
    LucideDynamicIcon,
    BarcodeScannerComponent,
    AiPhotoScannerModalComponent,
    ImageCropperModalComponent,
    CustomSelectComponent,
    CategoryPickerComponent,
    BrandPickerComponent,
  ],
  templateUrl: './item-create-modal.component.html',
  host: { class: 'contents' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ItemCreateModalComponent {
  /**
   * Vorgaben fuer die eigenen Auswahlfelder.
   *
   * Die Liste haengt am Bestand und aendert sich zur Laufzeit, deshalb ein
   * berechneter Wert. Ein natives Auswahlfeld klappt eine Liste auf, die das
   * Betriebssystem zeichnet - hell und mit fremder Schrift; deshalb
   * uebernimmt `app-custom-select`.
   */
  readonly purchaseOptions = computed<SelectOption<string>[]>(() => [
    { value: '', label: '-- Kein Einkauf zugeordnet --' },
    ...this.purchaseService.purchases().map((p) => ({
      value: p.id,
      label: `${p.title} (${new Date(p.purchase_date).toLocaleDateString('de-DE')})`,
    })),
  ]);

  private readonly inventoryService = inject(InventoryService);
  // Faellt auf eine eigene Instanz zurueck, damit Dienste auch ausserhalb
  // eines Injektionskontexts nutzbar bleiben - so erzeugen die Tests sie.
  private readonly logger = inject(LoggerService, { optional: true }) ?? new LoggerService();
  private readonly mediaService = inject(MediaService);
  readonly purchaseService = inject(PurchaseService);
  readonly aiService = inject(AiAssistantService);
  readonly barcodeLookup = inject(BarcodeLookupService);
  readonly barcodeSuggestion = signal<BarcodeProductInfo | null>(null);
  readonly barcodeMessage = signal<string | null>(null);
  readonly barcodeLoading = signal(false);
  private barcodeRequestId = 0;
  protected readonly brandSource = inject(BrandService);
  protected readonly categorySource = inject(ProductCategoryService);
  readonly catalogService = inject(CatalogService);
  private readonly workspaceService = inject(WorkspaceService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly workspaceContext = inject(UnsavedEntryLockService);
  private readonly releaseWorkspaceLock = this.workspaceContext.acquire();
  private readonly toast = inject(ToastService);
  private readonly syncStatus = inject(SyncStatusService);

  readonly conditionOptions: SelectOption<ItemCondition>[] = [
    { value: 'new', label: 'Neu / OVP' },
    { value: 'like_new', label: 'Wie neu' },
    { value: 'very_good', label: 'Sehr gut' },
    { value: 'used', label: 'Gebraucht' },
    { value: 'heavily_used', label: 'Stark gebraucht' },
    { value: 'defective', label: 'Defekt / Ersatzteil' },
  ];

  readonly statusOptions: SelectOption<ItemStatus>[] = [
    { value: 'received', label: 'Auf Lager', badgeClass: 'bg-fb-status-neutral' },
    { value: 'ready', label: 'Bereit', badgeClass: 'bg-fb-warning' },
    { value: 'listed', label: 'Gelistet', badgeClass: 'bg-fb-success' },
    { value: 'reserved', label: 'Reserviert', badgeClass: 'bg-fb-neutral' },
    { value: 'defective', label: 'Defekt / Ersatzteil', badgeClass: 'bg-fb-critical' },
  ];

  readonly closed = output<void>();
  readonly created = output<void>();

  /**
   * Der zu bearbeitende Artikel - fehlt er, wird ein neuer angelegt.
   *
   * Bewusst derselbe Dialog fuer beides: Zwei Formulare mit denselben Feldern
   * laufen mit der Zeit auseinander, und dann fehlt im einen ein Feld, das im
   * anderen laengst da ist.
   */
  readonly item = input<InventoryItem | null>(null);
  readonly presentation = input<'dialog' | 'page'>('dialog');

  readonly isEditing = computed(() => this.item() !== null);

  readonly closeIcon = X;
  readonly plusIcon = Plus;
  readonly boxesIcon = Boxes;
  readonly sparklesIcon = Sparkles;
  readonly cameraIcon = Camera;
  readonly barcodeIcon = Barcode;
  readonly imageIcon = Image;
  readonly trashIcon = Trash2;
  readonly cropIcon = Crop;

  readonly isSubmitting = signal<boolean>(false);
  readonly isAiLoading = signal<boolean>(false);
  readonly isScanningBarcode = signal<boolean>(false);
  readonly isScanningPhoto = signal<boolean>(false);
  readonly isCropperOpen = signal<boolean>(false);
  readonly selectedImageFile = signal<File | null>(null);
  readonly selectedImageDataUrl = signal<string | null>(null);
  readonly errorMessage = signal<string | null>(null);
  /** Erkannte Texte (Titel, Barcode, Foto) – nur Vorschläge, nie automatisch gespeichert. */
  readonly categorySuggestion = signal<string | null>(null);
  readonly brandSuggestion = signal<string | null>(null);

  readonly form = new FormGroup({
    purchase_id: new FormControl<string | null>(null),
    title: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(2)],
    }),
    category_id: new FormControl<string | null>(null),
    brand_id: new FormControl<string | null>(null),
    model: new FormControl(''),
    condition: new FormControl<ItemCondition>('very_good', {
      nonNullable: true,
      validators: [Validators.required],
    }),
    status: new FormControl<ItemStatus>('received', { nonNullable: true }),
    sku: new FormControl(''),
    ean: new FormControl('', {
      nonNullable: true,
      validators: [
        (control) => {
          const value = control.value.trim();
          return value && !normalizeGtin(value) ? { invalidGtin: true } : null;
        },
      ],
    }),
    description: new FormControl(''),
    condition_notes: new FormControl(''),
    allocated_purchase_cost: new FormControl<number | null>(0, {
      validators: [Validators.min(0)],
    }),
    expected_value: new FormControl<number | null>(null, { validators: [Validators.min(0)] }),
    /**
     * Anzahl gleicher Stuecke.
     *
     * Jedes Stueck wird ein eigener Artikel - so verlangt es die Einzeldifferenz
     * nach § 25a, und nur so kann jedes Stueck seinen eigenen Zustand, Preis und
     * Verkauf haben. Das Feld erspart lediglich das mehrfache Ausfuellen.
     */
    count: new FormControl<number>(1, {
      nonNullable: true,
      validators: [Validators.required, Validators.min(1), Validators.max(200)],
    }),
  });

  hasUnsavedChanges(): boolean {
    return this.form.dirty;
  }

  isSaving(): boolean {
    return this.isSubmitting();
  }

  async onAiAutofill(): Promise<void> {
    const rawTitle = this.form.get('title')?.value;
    if (!rawTitle || !rawTitle.trim()) return;

    this.isAiLoading.set(true);
    const ai = await this.aiService.identifyProduct(rawTitle);
    this.isAiLoading.set(false);

    this.form.patchValue({
      title: ai.cleanTitle,
      model: ai.model || this.form.get('model')?.value,
      condition: ai.condition || this.form.get('condition')?.value,
      // Der geschaetzte Marktwert wird bewusst nicht uebernommen: Er entsteht
      // aus einer festen Vorgabe und ein paar Aufschlaegen, nicht aus
      // Marktdaten. Als ausgefuelltes Feld sieht er aus wie eine Recherche -
      // und genau dieses Feld traegt spaeter die Margenrechnung.
    });
    this.suggestCategoryAndBrand(ai.category, ai.brand);
  }

  onPhotoScanned(res: AiVisualScanResult): void {
    this.isScanningPhoto.set(false);
    this.form.patchValue({
      title: res.title,
      model: res.model || this.form.get('model')?.value,
      condition: res.condition || this.form.get('condition')?.value,
      expected_value: res.estimatedMarketValue || this.form.get('expected_value')?.value,
      condition_notes: res.conditionNotes || this.form.get('condition_notes')?.value,
    });
    this.suggestCategoryAndBrand(res.category, res.brand);
  }

  async onBarcodeScanned(ean: string): Promise<void> {
    this.isScanningBarcode.set(false);
    const requestId = ++this.barcodeRequestId;
    this.barcodeSuggestion.set(null);
    const normalized = normalizeGtin(ean);
    if (!normalized) {
      this.barcodeMessage.set(
        'Keine gültige EAN/GTIN erkannt. Bitte 8, 12, 13 oder 14 Ziffern eingeben.',
      );
      return;
    }
    this.barcodeMessage.set('Suche im Artikelstamm…');
    this.barcodeLoading.set(true);
    this.form.patchValue({ ean: normalized });

    try {
      const workspaceId = this.workspaceService.currentWorkspace()?.id;
      if (!workspaceId) throw new Error('Kein aktives Konto geladen.');
      await this.catalogService.loadProducts(workspaceId);
      if (
        requestId !== this.barcodeRequestId ||
        workspaceId !== this.workspaceService.currentWorkspace()?.id
      )
        return;
      if (this.catalogService.loadError()) {
        this.barcodeMessage.set(
          'Artikelstamm konnte nicht geladen werden. Bitte versuche es erneut.',
        );
        return;
      }
      const product = this.catalogService
        .products()
        .find(
          (entry) =>
            entry.workspace_id === workspaceId &&
            canonicalGtin(entry.ean) === canonicalGtin(normalized),
        );
      if (product) {
        const current = this.form.getRawValue();
        this.form.patchValue({
          title: current.title.trim() ? current.title : product.title,
          model: current.model?.trim() ? current.model : (product.model ?? ''),
          brand_id: current.brand_id ?? product.brand_id ?? null,
          category_id: current.category_id ?? product.category_id ?? null,
        });
        this.barcodeMessage.set('Vorhandene Artikeldaten übernommen.');
        return;
      }
      this.barcodeMessage.set('Suche im Inventar…');
      const inventoryProduct = await this.barcodeLookup.lookupInventoryByEan(normalized);
      if (
        requestId !== this.barcodeRequestId ||
        workspaceId !== this.workspaceService.currentWorkspace()?.id
      )
        return;
      if (inventoryProduct) {
        this.barcodeSuggestion.set(inventoryProduct);
        this.barcodeMessage.set(
          'Artikel im Inventar gefunden. Bitte prüfe die Daten vor der Übernahme.',
        );
        return;
      }
      this.barcodeMessage.set('Artikel nicht im Inventar vorhanden. Suche online…');
      const info = await this.barcodeLookup.lookupExternalByEan(normalized);
      if (
        requestId !== this.barcodeRequestId ||
        workspaceId !== this.workspaceService.currentWorkspace()?.id
      )
        return;
      this.barcodeSuggestion.set(info);
      this.barcodeMessage.set(
        info
          ? 'Produktdaten gefunden. Bitte prüfe sie vor der Übernahme.'
          : 'Auch online wurden keine Produktdaten gefunden. Du kannst den Artikel selbst ausfüllen.',
      );
    } catch {
      if (requestId === this.barcodeRequestId)
        this.barcodeMessage.set(
          'Die Online-Suche ist gerade nicht erreichbar. Du kannst den Artikel selbst ausfüllen.',
        );
    } finally {
      if (requestId === this.barcodeRequestId) this.barcodeLoading.set(false);
    }
  }

  useBarcodeSuggestion(): void {
    const product = this.barcodeSuggestion();
    if (!product || this.form.controls.ean.value !== product.ean) return;
    this.form.patchValue({ title: product.title, ean: product.ean, model: product.model ?? '' });
    this.suggestCategoryAndBrand(product.category, product.brand);
    this.barcodeSuggestion.set(null);
    this.barcodeMessage.set('Produktdaten übernommen. Ergänze oder korrigiere die Angaben.');
  }

  prefillWithAiResult(res: AiVisualScanResult): void {
    this.form.patchValue({
      title: res.title,
      brand_id: this.form.controls.brand_id.value,
      model: res.model || '',
      category_id: this.form.controls.category_id.value,
      condition: res.condition || 'very_good',
      expected_value: res.estimatedMarketValue || null,
      condition_notes: res.conditionNotes || '',
    });
    this.suggestCategoryAndBrand(res.category, res.brand);
  }

  onImageCropped(result: CroppedImageResult): void {
    this.selectedImageFile.set(result.file);
    this.selectedImageDataUrl.set(result.dataUrl);
    this.isCropperOpen.set(false);
  }

  removeSelectedImage(): void {
    this.selectedImageFile.set(null);
    this.selectedImageDataUrl.set(null);
  }

  constructor() {
    this.destroyRef.onDestroy(this.releaseWorkspaceLock);
    this.purchaseService.keepAllLoaded();
    effect(() => {
      const existingItem = this.item();
      if (!existingItem) return;

      this.form.patchValue({
        purchase_id: existingItem.purchase_id ?? null,
        title: existingItem.title,
        category_id: existingItem.category_id ?? null,
        brand_id: existingItem.brand_id ?? null,
        model: existingItem.model ?? '',
        condition: existingItem.condition,
        status: existingItem.status,
        sku: existingItem.sku ?? '',
        ean: existingItem.ean ?? '',
        description: existingItem.description ?? '',
        condition_notes: existingItem.condition_notes ?? '',
        allocated_purchase_cost: existingItem.allocated_purchase_cost,
        expected_value: existingItem.expected_value ?? null,
      });
      if (existingItem.source_package_line_id) this.form.controls.purchase_id.disable();
      else this.form.controls.purchase_id.enable();
    });
  }

  async onSubmit(): Promise<void> {
    if (this.form.invalid) return;

    this.isSubmitting.set(true);
    this.errorMessage.set(null);

    const val = this.form.getRawValue();
    const payload: ItemCreatePayload = {
      purchase_id: this.item()?.source_package_line_id
        ? this.item()!.purchase_id
        : val.purchase_id || undefined,
      title: val.title.trim(),
      categoryId: val.category_id ?? null,
      brandId: val.brand_id ?? null,
      model: val.model?.trim() || undefined,
      condition: val.condition,
      status: val.status,
      sku: val.sku?.trim() || undefined,
      ean: normalizeGtin(val.ean) ?? undefined,
      description: val.description?.trim() || undefined,
      allocated_purchase_cost: val.allocated_purchase_cost,
      expected_value: val.expected_value ?? undefined,
    };

    const existingItem = this.item();

    if (existingItem) {
      const { error: updateError } = await this.inventoryService.updateItem(existingItem.id, {
        ...payload,
        // Der Titel ist Pflicht, die uebrigen Felder duerfen bewusst geleert
        // werden - deshalb null statt undefined, sonst bliebe der alte Wert
        // stehen und ein geloeschtes Feld waere nicht loeschbar.
        categoryId: payload.categoryId ?? null,
        brandId: payload.brandId ?? null,
        model: payload.model ?? null,
        sku: payload.sku ?? null,
        ean: payload.ean ?? null,
        description: payload.description ?? null,
        condition_notes: this.form.getRawValue().condition_notes?.trim() || null,
        expected_value: payload.expected_value ?? null,
      });

      if (updateError) {
        this.isSubmitting.set(false);
        this.errorMessage.set(updateError.message);
        this.reportErrorUnlessSynced('Artikel konnte nicht aktualisiert werden.', updateError);
        return;
      }

      let imageErrors: Error | null = null;
      if (this.selectedImageFile()) {
        try {
          const { error } = await this.mediaService.uploadItemMedia(
            existingItem.id,
            this.selectedImageFile()!,
            true,
          );
          imageErrors = error;
        } catch (uploadErr) {
          this.logger.warn('Image upload error on item update:', uploadErr);
          imageErrors = this.toError(uploadErr);
        }
      }
      this.isSubmitting.set(false);

      if (imageErrors) {
        if (!this.syncStatus.isCentrallyReported(imageErrors)) {
          this.toast.warning(
            'Artikel wurde aktualisiert.',
            'Das Bild konnte nicht hochgeladen werden.',
          );
        }
      } else {
        this.toast.success('Artikel wurde aktualisiert.');
      }
      this.created.emit();
      this.closed.emit();
      return;
    }

    // Mehrfach anlegen: je Stueck ein eigener Artikel mit eigener Nummer.
    const count = Math.max(1, Math.min(200, this.form.getRawValue().count || 1));
    const createdItems: InventoryItem[] = [];
    const createErrors: Error[] = [];
    const failureAction = this.syncStatus.startFailureAction();
    let unexpectedError: Error | null = null;

    try {
      for (let i = 0; i < count; i++) {
        const { data, error: createError } = await this.inventoryService.createItem(
          payload,
          failureAction,
        );
        if (data) createdItems.push(data);
        if (createError) createErrors.push(createError);
        if (!data && !createError)
          createErrors.push(new Error('Der Artikel wurde nicht zurückgegeben.'));
      }
    } catch (cause) {
      unexpectedError = this.toError(cause);
    } finally {
      this.syncStatus.endFailureAction(failureAction);
      this.isSubmitting.set(false);
    }

    if (unexpectedError) {
      this.errorMessage.set(unexpectedError.message);
      this.reportErrorUnlessSynced('Artikel konnte nicht gespeichert werden.', unexpectedError);
      return;
    }

    const multiResult: MultiCreateResult = {
      status:
        createErrors.length === 0 ? 'success' : createdItems.length === 0 ? 'failed' : 'partial',
      total: count,
      created: createdItems,
      failures: createErrors,
    };

    let imageErrors: Error | null = null;
    const firstItem = multiResult.created[0];
    if (multiResult.status === 'success' && firstItem && this.selectedImageFile()) {
      try {
        const { error: uploadErrors } = await this.mediaService.uploadItemMedia(
          firstItem.id,
          this.selectedImageFile()!,
          true,
        );
        imageErrors = uploadErrors;
      } catch (uploadErr) {
        this.logger.warn('Image upload error on item create:', uploadErr);
        imageErrors = this.toError(uploadErr);
      }
    }

    const localCreateErrors = multiResult.failures.filter(
      (error) => !this.syncStatus.isCentrallyReported(error),
    );

    if (multiResult.status === 'failed') {
      const error = localCreateErrors[0] ?? multiResult.failures[0];
      this.errorMessage.set(error.message);
      if (count > 1 && localCreateErrors.length > 0) {
        this.toast.warning(
          `0 von ${count} Artikeln wurden angelegt.`,
          this.describeFailedItems(localCreateErrors.length),
        );
        return;
      }
      this.reportErrorUnlessSynced('Artikel konnte nicht gespeichert werden.', error);
      return;
    }

    if (multiResult.status === 'partial') {
      const saved = multiResult.created.length;
      const failed = localCreateErrors.length;
      const title =
        saved === 1
          ? `1 von ${multiResult.total} Artikeln wurde angelegt.`
          : `${saved} von ${multiResult.total} Artikeln wurden angelegt.`;
      const errorText =
        failed === 1
          ? '1 Artikel konnte nicht angelegt werden.'
          : `${failed} Artikel konnten nicht angelegt werden.`;
      const imageText = this.selectedImageFile() ? ' Das Bild wurde nicht hochgeladen.' : '';
      if (failed > 0) {
        this.toast.warning(title, `${errorText}${imageText}`);
      }
      this.created.emit();
      this.closed.emit();
      return;
    }

    if (imageErrors) {
      if (!this.syncStatus.isCentrallyReported(imageErrors)) {
        this.toast.warning(
          count > 1 ? `${count} Artikel wurden angelegt.` : 'Artikel wurde angelegt.',
          'Das Bild konnte nicht hochgeladen werden.',
        );
      }
    } else {
      this.toast.success(
        count > 1 ? `${count} Artikel wurden angelegt.` : 'Artikel wurde angelegt.',
      );
    }
    this.created.emit();
    this.closed.emit();
  }

  private suggestCategoryAndBrand(category?: string | null, brand?: string | null): void {
    if (category?.trim() && !this.form.controls.category_id.value)
      this.categorySuggestion.set(category.trim());
    if (brand?.trim() && !this.form.controls.brand_id.value) this.brandSuggestion.set(brand.trim());
  }

  private reportErrorUnlessSynced(title: string, error: Error): void {
    if (!this.syncStatus.isCentrallyReported(error)) this.toast.error(title, error.message);
  }

  private describeFailedItems(count: number): string {
    return count === 1
      ? '1 Artikel konnte nicht angelegt werden.'
      : `${count} Artikel konnten nicht angelegt werden.`;
  }

  private toError(cause: unknown): Error {
    return cause instanceof Error ? cause : new Error('Die Aktion ist fehlgeschlagen.');
  }
}
