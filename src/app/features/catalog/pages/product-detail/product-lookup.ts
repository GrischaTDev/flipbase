import { DestroyRef, inject, signal, type Signal } from '@angular/core';
import { CatalogProduct } from '../../../../core/models/flipbase.models';
import {
  BarcodeLookupService,
  BarcodeProductInfo,
} from '../../../../core/services/barcode-lookup.service';
import { CatalogService } from '../../../../core/services/catalog.service';
import { PlatformOperatorService } from '../../../../core/services/platform-operator.service';
import { ProductCategoryService } from '../../../../core/services/product-category.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { normalizeGtin, canonicalGtin } from '../../../../shared/utils/gtin';
import {
  BarcodeAiCandidate,
  BarcodeAiLabelSuggestion,
  BarcodeAiVisualSuggestion,
  BarcodeAiLookupService,
  BarcodeAiResult,
} from '../../services/barcode-ai-lookup.service';
import { ProductSearchPhotoService } from '../../services/product-search-photo.service';
import type { createProductForm } from './product-detail-form';

export class ProductLookup {
  private readonly barcodeLookup = inject(BarcodeLookupService);
  private readonly barcodeAiLookup = inject(BarcodeAiLookupService);
  private readonly productSearchPhotos = inject(ProductSearchPhotoService);
  private readonly productCategories = inject(ProductCategoryService);
  readonly catalog = inject(CatalogService);
  private readonly workspace = inject(WorkspaceService);
  private readonly destroyRef = inject(DestroyRef);
  readonly platformOperator = inject(PlatformOperatorService);
  readonly barcodeScannerOpen = signal(false);
  readonly barcodeLoading = signal(false);
  readonly barcodeMessage = signal<string | null>(null);
  readonly barcodeSuggestion = signal<BarcodeProductInfo | null>(null);
  readonly existingBarcodeProduct = signal<CatalogProduct | null>(null);
  readonly aiSearchOpen = signal(false);
  readonly aiSearchEan = signal<string | null>(null);
  readonly labelPhoto = signal<File | null>(null);
  readonly labelPhotos = signal<readonly { file: File; previewUrl: string }[]>([]);
  readonly photoProcessing = signal(false);
  readonly aiLoading = signal(false);
  readonly aiResult = signal<BarcodeAiResult | null>(null);
  readonly aiError = signal<string | null>(null);
  readonly aiMessage = signal<string | null>(null);

  private aiRequestId = 0;

  private photoSelectionId = 0;
  readonly categorySuggestion = signal<string | null>(null);
  readonly brandSuggestion = signal<string | null>(null);

  private barcodeRequestId = 0;

  async searchBarcode(code: string): Promise<void> {
    this.barcodeScannerOpen.set(false);
    if (!this.creating()) return;
    const ean = normalizeGtin(code);
    const requestId = ++this.barcodeRequestId;
    this.aiRequestId++;
    this.aiLoading.set(false);
    this.aiResult.set(null);
    this.aiError.set(null);
    this.aiMessage.set(null);
    this.aiSearchEan.set(null);
    this.clearLabelPhotos();
    this.barcodeSuggestion.set(null);
    this.existingBarcodeProduct.set(null);
    if (!ean) {
      this.barcodeMessage.set(
        'Bitte eine gültige EAN/GTIN mit 8, 12, 13 oder 14 Ziffern eingeben.',
      );
      return;
    }
    this.form.controls.ean.setValue(ean);
    this.barcodeLoading.set(true);
    this.barcodeMessage.set('Suche im Artikelstamm…');
    try {
      const workspaceId = this.workspace.currentWorkspace()?.id;
      if (!workspaceId) throw new Error('Kein aktives Konto geladen.');
      await this.catalog.loadProducts(workspaceId);
      if (
        requestId !== this.barcodeRequestId ||
        workspaceId !== this.workspace.currentWorkspace()?.id
      )
        return;
      if (this.catalog.loadError()) {
        this.barcodeMessage.set(
          'Artikelstamm konnte nicht geladen werden. Bitte versuche es erneut.',
        );
        return;
      }
      const existing = this.catalog
        .products()
        .find(
          (product) =>
            product.workspace_id === workspaceId &&
            canonicalGtin(product.ean) === canonicalGtin(ean),
        );
      if (existing) {
        this.existingBarcodeProduct.set(existing);
        this.barcodeMessage.set('Artikel ist bereits im Artikelstamm vorhanden.');
        return;
      }
      this.barcodeMessage.set('Suche im Inventar…');
      const inventoryProduct = await this.barcodeLookup.lookupInventoryByEan(ean);
      if (
        requestId !== this.barcodeRequestId ||
        workspaceId !== this.workspace.currentWorkspace()?.id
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
      const product = await this.barcodeLookup.lookupExternalByEan(ean);
      if (
        requestId !== this.barcodeRequestId ||
        workspaceId !== this.workspace.currentWorkspace()?.id
      )
        return;
      this.barcodeSuggestion.set(product);
      this.barcodeMessage.set(
        product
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
    this.form.patchValue({ title: product.title, ean: product.ean });
    this.brandSuggestion.set(product.brand ?? null);
    this.categorySuggestion.set(product.category ?? null);
    this.barcodeSuggestion.set(null);
    this.barcodeMessage.set('Produktdaten übernommen. Ergänze oder korrigiere die Angaben.');
  }

  toggleAiSearch(): void {
    if (!this.creating()) return;
    if (this.aiSearchOpen()) {
      this.aiSearchOpen.set(false);
      this.aiRequestId++;
      this.photoSelectionId++;
      this.aiLoading.set(false);
      this.photoProcessing.set(false);
      this.clearLabelPhotos();
      return;
    }
    ++this.barcodeRequestId;
    this.barcodeLoading.set(false);
    this.barcodeScannerOpen.set(false);
    this.aiSearchOpen.set(true);
    this.aiResult.set(null);
    this.aiError.set(null);
    this.aiMessage.set(null);
  }

  async selectLabelPhoto(event: Event): Promise<void> {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    const photos = [...(target.files ?? [])];
    target.value = '';
    if (!photos.length || !this.aiSearchOpen() || this.aiLoading() || this.photoProcessing())
      return;
    if (photos.length + this.labelPhotos().length > 5) {
      this.aiError.set('Bitte höchstens fünf Fotos hinzufügen.');
      return;
    }
    const selectionId = ++this.photoSelectionId;
    this.photoProcessing.set(true);
    this.aiResult.set(null);
    this.aiError.set(null);
    this.aiMessage.set(null);
    try {
      const prepared: File[] = [];
      for (const photo of photos) {
        prepared.push(await this.productSearchPhotos.prepare(photo));
        if (selectionId !== this.photoSelectionId || this.destroyRef.destroyed) return;
      }
      if (
        [...this.labelPhotos().map((entry) => entry.file), ...prepared].reduce(
          (total, photo) => total + photo.size,
          0,
        ) > 15_000_000
      ) {
        throw new Error('Alle Fotos zusammen dürfen höchstens 15 MB groß sein.');
      }
      const next = [
        ...this.labelPhotos(),
        ...prepared.map((file) => ({
          file,
          previewUrl: typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : '',
        })),
      ];
      this.labelPhotos.set(next);
      this.labelPhoto.set(next[0]?.file ?? null);
    } catch (error: unknown) {
      if (selectionId !== this.photoSelectionId || this.destroyRef.destroyed) return;
      this.aiError.set(
        error instanceof Error
          ? error.message
          : 'Ein Foto konnte nicht verkleinert werden. Bitte versuche ein anderes Bild.',
      );
    } finally {
      if (selectionId === this.photoSelectionId && !this.destroyRef.destroyed)
        this.photoProcessing.set(false);
    }
  }

  removeLabelPhoto(index: number): void {
    if (this.aiLoading() || this.photoProcessing()) return;
    const current = this.labelPhotos();
    const removed = current[index];
    if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
    const next = current.filter((_, photoIndex) => photoIndex !== index);
    this.labelPhotos.set(next);
    this.labelPhoto.set(next[0]?.file ?? null);
    this.aiResult.set(null);
    this.aiMessage.set(null);
  }

  private clearLabelPhotos(): void {
    for (const photo of this.labelPhotos())
      if (photo.previewUrl) URL.revokeObjectURL(photo.previewUrl);
    this.labelPhotos.set([]);
    this.labelPhoto.set(null);
  }

  async searchWithAi(): Promise<void> {
    if (!this.creating() || !this.aiSearchOpen() || this.aiLoading() || this.photoProcessing())
      return;
    const enteredEan = this.form.controls.ean.value.trim();
    const ean = enteredEan ? normalizeGtin(enteredEan) : '';
    const photos = this.labelPhotos().map((entry) => entry.file);
    if (ean === null) {
      this.form.controls.ean.markAsTouched();
      this.aiError.set('Bitte die ungültige EAN korrigieren oder entfernen.');
      return;
    }
    if (!ean && photos.length === 0) return;
    const requestId = ++this.aiRequestId;
    const workspaceId = this.workspace.currentWorkspace()?.id;
    this.form.controls.ean.setValue(ean);
    this.aiSearchEan.set(ean);
    this.aiLoading.set(true);
    this.aiResult.set(null);
    this.aiError.set(null);
    this.aiMessage.set(null);
    try {
      if (!(await this.platformOperator.isOperator())) return;
      const result = await this.barcodeAiLookup.search(ean, photos);
      if (
        requestId !== this.aiRequestId ||
        workspaceId !== this.workspace.currentWorkspace()?.id ||
        this.form.controls.ean.value !== ean
      )
        return;
      this.aiResult.set(result);
      this.aiMessage.set(
        (result.processedPhotoCount ?? photos.length) < photos.length
          ? 'Der Server hat nur das erste Foto verarbeitet. Die Suche mit allen Fotos ist erst nach dem Update der Serverfunktion verfügbar. Prüfe diesen Vorschlag besonders sorgfältig.'
          : result.candidates.length
            ? null
            : result.labelSuggestion || result.visualSuggestion
              ? null
              : photos.length
                ? 'Kein Treffer. Versuche ein Foto mit lesbarer Marke oder Modellnummer.'
                : 'Kein Treffer. Versuche ein Produktfoto.',
      );
    } catch (error: unknown) {
      if (requestId !== this.aiRequestId || workspaceId !== this.workspace.currentWorkspace()?.id)
        return;
      this.aiError.set(
        error instanceof Error ? error.message : 'Die KI-Suche ist gerade nicht verfügbar.',
      );
    } finally {
      if (requestId === this.aiRequestId) this.aiLoading.set(false);
    }
  }

  useAiSuggestion(candidate: BarcodeAiCandidate): void {
    if (
      this.form.controls.ean.value !== this.aiSearchEan() ||
      !this.aiResult()?.candidates.includes(candidate)
    )
      return;
    this.form.patchValue({
      title: candidate.title,
      model: candidate.model,
      size: candidate.size,
      color: candidate.color,
    });
    this.brandSuggestion.set(candidate.brand || null);
    this.categorySuggestion.set(candidate.category || null);
    void this.matchCategory(candidate.category);
    this.aiResult.set(null);
    this.aiMessage.set('Vorschlag übernommen. Bitte prüfe und ergänze die Angaben.');
    this.toggleAiSearch();
  }

  useAiLabelSuggestion(suggestion: BarcodeAiLabelSuggestion): void {
    if (
      this.form.controls.ean.value !== this.aiSearchEan() ||
      this.aiResult()?.labelSuggestion !== suggestion
    )
      return;
    this.form.patchValue({
      title: suggestion.title,
      model: suggestion.model,
      size: suggestion.size,
      color: suggestion.color,
    });
    this.brandSuggestion.set(suggestion.brand || null);
    this.categorySuggestion.set(suggestion.category || null);
    void this.matchCategory(suggestion.category);
    this.aiResult.set(null);
    this.aiMessage.set('Etikettangaben übernommen. Bitte prüfe und ergänze sie.');
    this.toggleAiSearch();
  }

  useAiVisualSuggestion(suggestion: BarcodeAiVisualSuggestion): void {
    if (
      this.form.controls.ean.value !== this.aiSearchEan() ||
      this.aiResult()?.visualSuggestion !== suggestion
    )
      return;
    this.form.patchValue({
      title: suggestion.title,
      model: suggestion.model,
      size: suggestion.size,
      color: suggestion.color,
    });
    this.brandSuggestion.set(suggestion.brand || null);
    this.categorySuggestion.set(suggestion.category || null);
    void this.matchCategory(suggestion.category);
    this.aiResult.set(null);
    this.aiMessage.set(
      'Fotovorschlag übernommen. Bitte prüfe die Erkennung und ergänze die Angaben.',
    );
    this.toggleAiSearch();
  }

  private async matchCategory(suggestedName: string): Promise<void> {
    const name = suggestedName.trim();
    if (!name) return;
    try {
      const matches = await this.productCategories.search(name);
      const exact = matches.categories.filter(
        (category) =>
          category.fullName.localeCompare(name, 'de', { sensitivity: 'base' }) === 0 ||
          category.name.localeCompare(name, 'de', { sensitivity: 'base' }) === 0,
      );
      if (exact.length === 1 && !this.form.controls.categoryId.value)
        this.form.controls.categoryId.setValue(exact[0].id);
    } catch {
      // Der Vorschlag bleibt im vorhandenen Kategorie-Picker sichtbar.
    }
  }

  formatCents(amountUsd: number): string {
    return (amountUsd * 100).toLocaleString('de-DE', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }

  formatPhotoSize(sizeBytes: number): string {
    if (sizeBytes < 1_000_000) return `${Math.max(1, Math.round(sizeBytes / 1000))} KB`;
    return `${(sizeBytes / 1_000_000).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`;
  }

  sourceName(sourceUrl: string): string {
    try {
      return new URL(sourceUrl).hostname.replace(/^www\./iu, '') || 'Produktseite';
    } catch {
      return 'Produktseite';
    }
  }
  constructor(
    private readonly form: ReturnType<typeof createProductForm>,
    private readonly creating: Signal<boolean>,
  ) {
    this.destroyRef.onDestroy(() => this.clearLabelPhotos());
  }
  reset(): void {
    this.barcodeRequestId += 1;
    this.barcodeLoading.set(false);
    this.barcodeMessage.set(null);
    this.barcodeSuggestion.set(null);
    this.existingBarcodeProduct.set(null);
    this.aiRequestId++;
    this.aiSearchOpen.set(false);
    this.aiSearchEan.set(null);
    this.clearLabelPhotos();
    this.aiLoading.set(false);
    this.aiResult.set(null);
    this.aiError.set(null);
    this.aiMessage.set(null);
    this.brandSuggestion.set(null);
    this.categorySuggestion.set(null);
  }
}
