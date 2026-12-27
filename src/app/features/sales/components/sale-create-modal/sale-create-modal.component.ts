import {
  purchaseOptions,
  targetOptions,
  articlePickerEntries,
  articleImageUrls,
} from './sale-article-options';
import { ArticlePickerComponent } from '../../../../shared/components/article-picker/article-picker.component';
import type { ArticlePickerEntry } from '../../../../shared/components/article-picker/article-picker.models';
import { isArticleSelectable } from '../../../../shared/components/article-picker/article-picker-selection';
import { ProductThumbnailComponent } from '../../../../shared/components/product-thumbnail/product-thumbnail.component';
import { ItemConditionLabelPipe } from '../../../../shared/pipes/item-condition-label.pipe';
import { buildSaleArticleEntries, selectLinkedSaleItems } from '../../utils/sale-article-selection';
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
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { CurrencyPipe, DecimalPipe } from '@angular/common';
import { ReactiveFormsModule } from '@angular/forms';
import {
  LucideExternalLink as ExternalLink,
  LucidePlus as Plus,
  LucideSearch as Search,
  LucideTrendingUp as TrendingUp,
  LucideTrash2 as Trash2,
} from '@lucide/angular';
import { SalePlatformsService } from '../../../../core/services/sale-platforms.service';
import { Sale } from '../../../../core/models/flipbase.models';
import { LegacySaleReconciliation, SaleTarget } from '../../../../core/models/sale-target.models';
import { isSellableInventoryItem } from '../../../../core/models/inventory-sellability';
import { RecordSaleInput, SalesService } from '../../../../core/services/sales.service';
import { CatalogService } from '../../../../core/services/catalog.service';
import { PurchaseService } from '../../../../core/services/purchase.service';
import { isWorkspaceShopActive } from '../../../../core/models/workspace-shop.models';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { CustomSelectComponent } from '../../../../shared/components/custom-select/custom-select.component';
import { DatePickerComponent } from '../../../../shared/components/date-picker/date-picker.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { MarketplacePlatformIdentityComponent } from '../../../../shared/components/marketplace-platform-identity/marketplace-platform-identity.component';
import { TableActionButtonComponent } from '../../../../shared/components/table-action-button/table-action-button.component';
import { TwoColumnLayoutComponent } from '../../../../shared/components/two-column-layout/two-column-layout.component';
import { NumberInputComponent } from '../../../../shared/components/number-input/number-input.component';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { SyncStatusService } from '../../../../core/services/sync-status.service';
import { UnsavedEntryLockService } from '../../../../core/services/unsaved-entry-lock.service';
import { type SaleDraft } from '../../models/sale-draft.models';
import { SaleDraftService } from '../../services/sale-draft.service';
import type {
  ExternalSaleEntryDraft,
  ExternalSaleEntryEditorSnapshot,
  ExternalSaleEntrySubmit,
} from '../../models/external-sale-entry.models';
import type { SaleLineForm } from './sale-form-controls';
import { SaleEntryForm } from './sale-entry-form';
import { SaleEntrySummaryComponent } from './sale-entry-summary.component';
import {
  fillExternalSale,
  clearExternalSale,
  externalSourceMatches,
  hasConfirmedExternalCosts,
} from './external-sale-form';

@Component({
  selector: 'app-sale-create-modal',
  imports: [
    SaleEntrySummaryComponent,
    ReactiveFormsModule,
    CurrencyPipe,
    DecimalPipe,
    CustomSelectComponent,
    DatePickerComponent,
    ButtonComponent,
    CardComponent,
    MarketplacePlatformIdentityComponent,
    TableActionButtonComponent,
    TwoColumnLayoutComponent,
    NumberInputComponent,
    TextFieldComponent,
    ArticlePickerComponent,
    ProductThumbnailComponent,
  ],
  templateUrl: './sale-create-modal.component.html',
  host: { class: 'contents' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SaleCreateModalComponent extends SaleEntryForm {
  readonly purchaseOptions = computed(() =>
    purchaseOptions(
      this.purchaseService?.purchases() ?? [],
      this.workspaceService?.currentWorkspace()?.id,
    ),
  );

  shopActive(): boolean {
    return isWorkspaceShopActive(this.workspaceService?.currentWorkspace());
  }
  readonly externalLinkIcon = ExternalLink;
  readonly saleTarget = input<SaleTarget | null>(null);
  readonly legacyReconciliation = input<LegacySaleReconciliation | null>(null);
  readonly preselectedItemId = input<string | null>(null);
  readonly sale = input<Sale | null>(null);
  readonly correctionSale = input<Sale | null>(null);
  readonly correctionReason = signal('');
  private readonly bookingKey = crypto.randomUUID();
  readonly showActions = input(true);
  readonly externalDraft = input<ExternalSaleEntryDraft | null>(null);
  readonly externalSubmit = input<ExternalSaleEntrySubmit | null>(null);
  /** Gespeicherter Verkaufsentwurf, der in die Erfassung geladen wird. */
  readonly draft = input<SaleDraft | null>(null);
  readonly isSavingDraft = signal(false);
  private previousExternalDraft: ExternalSaleEntryDraft | null = null;
  private readonly externalOutcomeBlocked = signal(false);
  readonly closed = output<void>();
  readonly created = output<void>();

  hasUnsavedChanges(): boolean {
    return this.form.dirty && !this.isPersisted();
  }

  isSaving(): boolean {
    return this.isSubmitting() || !!this.isSavingDraft?.();
  }

  canSaveDraft(): boolean {
    return (
      !!this.workspaceService?.currentWorkspace() &&
      !this.sale() &&
      !this.correctionSale?.() &&
      !this.externalDraft() &&
      !this.legacyReconciliation() &&
      !this.isPersisted() &&
      !this.isSaving() &&
      (!!this.vintedSource() || this.lines.controls.some((line) => !!line.controls.target.value))
    );
  }

  /** Speichert den Erfassungsstand, ohne den Verkauf zu buchen. */
  async saveDraft(): Promise<boolean> {
    const workspaceId = this.workspaceService?.currentWorkspace()?.id;
    if (!workspaceId || !this.canSaveDraft()) return false;
    this.isSavingDraft.set(true);
    this.errorMessage.set(null);
    try {
      const filled = this.lines.controls.filter((line) => !!line.controls.target.value);
      const titles = filled.map((line) => this.articleTitle(line).trim()).filter(Boolean);
      const title =
        titles.length > 1
          ? `${titles[0]} und ${titles.length - 1} weitere`
          : (titles[0] ?? this.vintedSource()?.title ?? 'Verkaufsentwurf');
      const id = await this.injector.get(SaleDraftService).save({
        id: this.draftId(),
        workspaceId,
        title,
        saleAmount: this.grossRevenue(),
        snapshot: this.draftSnapshot(),
      });
      this.draftId.set(id);
      this.form.markAsPristine();
      this.toast.success('Entwurf wurde gespeichert.');
      return true;
    } catch (cause: unknown) {
      const message =
        cause instanceof Error
          ? cause.message
          : 'Der Verkaufsentwurf konnte nicht gespeichert werden.';
      this.errorMessage.set(message);
      this.toast.error('Entwurf konnte nicht gespeichert werden.', message);
      return false;
    } finally {
      this.isSavingDraft.set(false);
    }
  }

  private readonly salesService = inject(SalesService);
  private readonly catalogService = inject(CatalogService, { optional: true });
  private readonly purchaseService = inject(PurchaseService, { optional: true });
  private readonly workspaceService = inject(WorkspaceService, { optional: true });
  private readonly toast = inject(ToastService);
  private readonly syncStatus = inject(SyncStatusService);
  private readonly elementRef = inject<ElementRef<HTMLElement>>(ElementRef, { optional: true });
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private readonly workspaceContext = inject(UnsavedEntryLockService);
  private readonly releaseWorkspaceLock = this.workspaceContext.acquire();

  readonly removeIcon = Trash2;
  readonly plusIcon = Plus;
  readonly searchIcon = Search;
  readonly trendingIcon = TrendingUp;
  readonly isPersisted = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly validationAttempted = signal(false);
  readonly isLoadingStock = signal(false);
  readonly stockLoadError = signal<string | null>(null);
  private stockLoadRequestId = 0;
  readonly absendeBeschriftung = computed(() =>
    this.isSubmitting()
      ? 'Speichere…'
      : this.istBearbeitung()
        ? 'Änderungen speichern'
        : 'Verkauf abschließen',
  );

  readonly salePlatforms = inject(SalePlatformsService);
  readonly platformOptions = computed(() => {
    const options = [...this.salePlatforms.options()];
    const current = this.sale()?.platform;
    if (current && !options.some((entry) => entry.value === current))
      options.push({ value: current, label: this.salePlatforms.label(current) });
    return options;
  });
  readonly selectablePositions = computed(() =>
    this.stockService.positions().map((position) => ({
      ...position,
      available_quantity:
        position.available_quantity +
        this.ownedQuantity('catalogProductId', position.catalog_product_id),
    })),
  );
  readonly targetOptions = computed(() => {
    const target = this.legacyReconciliation() ? this.saleTarget() : null;
    return target
      ? targetOptions(target, [], [])
      : targetOptions(null, this.selectablePositions(), this.availableItems());
  });

  readonly articlePickerOpen = signal(false);
  readonly articlePickerLineIndex = signal<number | null>(null);
  private articlePickerReturnFocus: HTMLElement | null = null;
  private readonly articleConditionLabels = new ItemConditionLabelPipe();
  readonly selectionLoading = computed(() => {
    const workspaceId = this.workspaceService?.currentWorkspace()?.id;
    if (!workspaceId) return false;
    // Ohne Shop lädt Flipbase weder Artikelstamm noch Bestand; nur die Einkäufe zählen.
    if (!this.shopActive())
      return (
        !!this.purchaseService?.isLoading?.() ||
        this.purchaseService?.loadedWorkspaceId?.() !== workspaceId
      );
    return (
      this.isLoadingStock() ||
      !!this.inventoryService.isLoading?.() ||
      !!this.purchaseService?.isLoading?.() ||
      !!this.catalogService?.isLoading?.() ||
      this.inventoryService.loadedWorkspaceId?.() !== workspaceId ||
      this.purchaseService?.loadedWorkspaceId?.() !== workspaceId ||
      this.catalogService?.loadedWorkspaceId?.() !== workspaceId
    );
  });
  /** Bestätigter Bestand bleibt beim Nachladen sichtbar; `selectionLoading` sperrt nur die Übernahme. */
  readonly selectionPending = computed(() => {
    if (!this.selectionLoading()) return false;
    const workspaceId = this.workspaceService?.currentWorkspace()?.id;
    const sources = this.shopActive()
      ? [this.stockService, this.inventoryService, this.purchaseService, this.catalogService]
      : [this.purchaseService];
    return sources.some((source) => source?.loadedWorkspaceId?.() !== workspaceId);
  });
  readonly selectionError = computed(
    () =>
      this.stockLoadError() ??
      this.inventoryService.loadError?.()?.message ??
      this.purchaseService?.loadError?.()?.message ??
      this.catalogService?.loadError?.()?.message ??
      null,
  );
  readonly saleArticleEntries = computed(() => {
    const workspaceId = this.workspaceService?.currentWorkspace()?.id ?? null;
    const products = this.catalogService?.products() ?? [];
    const items = this.availableItems();
    const entries = buildSaleArticleEntries(
      workspaceId,
      products,
      items,
      this.purchaseService?.purchases?.() ?? [],
      this.stockService.loadedWorkspaceId?.() === workspaceId ? this.selectablePositions() : [],
      new Set(),
    );
    return entries.map((entry) => {
      const condition = entry.id.startsWith('inventory:')
        ? items.find((item) => `inventory:${item.id}` === entry.id)?.condition
        : products.find((product) => product.id === entry.imageKey)?.condition;
      return {
        ...entry,
        conditionLabel: condition ? this.articleConditionLabels.transform(condition) : null,
      };
    });
  });
  readonly articlePickerEntries = computed(() => {
    this.formValue();
    return articlePickerEntries(
      this.saleArticleEntries(),
      this.lines.controls,
      this.articlePickerLineIndex(),
      this.externalDraft(),
    );
  });
  readonly articleImageUrls = computed(() =>
    articleImageUrls(
      this.catalogService?.imageUrls?.() ?? {},
      this.purchaseService?.purchases?.() ?? [],
      this.availableItems(),
    ),
  );

  readonly availableItems = computed(() => {
    const workspaceId = this.workspaceService?.currentWorkspace()?.id ?? null;
    return selectLinkedSaleItems(
      workspaceId,
      this.inventoryService
        .items()
        .filter(
          (item) =>
            isSellableInventoryItem(item) ||
            (item.status === 'reserved' &&
              this.ownedQuantity('inventoryItemId', item.id) === 1 &&
              isSellableInventoryItem({ ...item, status: 'ready' })),
        ),
      this.purchaseService?.purchases() ?? [],
      this.catalogService?.products() ?? [],
      !!workspaceId &&
        this.purchaseService?.loadedWorkspaceId() === workspaceId &&
        this.catalogService?.loadedWorkspaceId() === workspaceId,
    );
  });

  constructor() {
    super();
    this.destroyRef.onDestroy(this.releaseWorkspaceLock);
    this.destroyRef.onDestroy(() => this.stockLoadRequestId++);
    this.inventoryService.keepAllLoaded();
    this.purchaseService?.keepAllLoaded();
    effect(() => {
      const draft = this.draft();
      if (!draft) return;
      untracked(() => this.applyDraft(draft));
    });
    effect(() => {
      const original = this.correctionSale?.();
      if (!original) return;
      untracked(() => this.applyCorrection(original));
    });

    effect(() => {
      const workspaceId = this.workspaceService?.currentWorkspace()?.id;
      if (!workspaceId) return;
      // Die Erfassung muss auch direkt nach dem Anmelden funktionieren.
      // Ladezustände dürfen diesen Effekt nicht erneut auslösen.
      untracked(() => {
        void this.loadStockPositions();
        if (this.catalogService?.loadedWorkspaceId() !== workspaceId) {
          void this.catalogService?.loadProducts(workspaceId);
        }
      });
    });
    this.connectShippingControls();
    effect(() => {
      this.formValue();
      this.stockService.positions();
      this.saleArticleEntries();
      const ready = !this.selectionLoading() && !this.selectionError();
      untracked(() => {
        if (this.workspaceService?.currentWorkspace() && ready) this.validateSaleTargets();
        else this.lines.controls.forEach((line) => this.updateQuantityValidator(line));
      });
    });
    effect(() => {
      const draft = this.externalDraft();
      if (draft) {
        untracked(() => this.fillExternalDraft(draft));
        return;
      }
      if (this.previousExternalDraft) untracked(() => this.resetExternalDraft());
      const existing = this.sale();
      if (existing) {
        untracked(() => this.fillExistingSale(existing));
        return;
      }
      const target = this.saleTarget() ?? this.preselectedTarget();
      if (target && !this.lines.at(0).controls.target.value) this.setLineTarget(0, target);
    });
  }

  private requiresStock(): boolean {
    return (
      !!this.externalDraft() ||
      !!this.legacyReconciliation() ||
      (!!this.vintedSource() && this.shopActive()) ||
      this.lines.controls.some((line) => !!line.controls.target.value && !this.isFreeLine(line))
    );
  }

  canSave(): boolean {
    const external = this.externalDraft();
    return (
      !this.isSubmitting() &&
      !this.isPersisted() &&
      !this.vintedDraftCancelled() &&
      (!this.workspaceService?.currentWorkspace() || this.shopActive() || !this.requiresStock()) &&
      (!this.requiresStock() || (!this.isLoadingStock() && !this.stockLoadError())) &&
      (!external ||
        (!!this.externalSubmit() &&
          !this.externalOutcomeBlocked() &&
          this.form.valid &&
          hasConfirmedExternalCosts(this.form) &&
          !this.sale() &&
          !this.legacyReconciliation() &&
          externalSourceMatches(
            this.form,
            external,
            (line) => this.availableQuantity(line),
            (line) => this.targetForLine(line),
          ))) &&
      (!this.requiresStock() ||
        !this.workspaceService?.currentWorkspace() ||
        (!this.selectionLoading() && !this.selectionError()))
    );
  }

  async loadStockPositions(): Promise<void> {
    const workspaceId = this.workspaceService?.currentWorkspace()?.id;
    if (!workspaceId) return;
    const requestId = ++this.stockLoadRequestId;
    this.isLoadingStock.set(true);
    this.stockLoadError.set(null);
    try {
      await this.stockService.loadPositions(workspaceId);
      if (
        requestId !== this.stockLoadRequestId ||
        this.workspaceService?.currentWorkspace()?.id !== workspaceId
      )
        return;
      const error = this.stockService.loadError();
      if (error) {
        this.stockLoadError.set(error.message || 'Der Bestand konnte nicht geladen werden.');
        return;
      }
      // Vorbelegte Positionen erhalten erst nach dem Laden ihre Mengenobergrenze.
      this.lines.controls.forEach((line) => this.updateQuantityValidator(line));
    } catch (cause: unknown) {
      if (
        requestId !== this.stockLoadRequestId ||
        this.workspaceService?.currentWorkspace()?.id !== workspaceId
      )
        return;
      this.stockLoadError.set(
        cause instanceof Error ? cause.message : 'Der Bestand konnte nicht geladen werden.',
      );
    } finally {
      if (requestId === this.stockLoadRequestId) this.isLoadingStock.set(false);
    }
  }

  async reloadSaleSources(): Promise<void> {
    const workspaceId = this.workspaceService?.currentWorkspace()?.id;
    if (!workspaceId) return;
    await Promise.all([
      this.loadStockPositions(),
      this.inventoryService.loadInventory(workspaceId),
      this.purchaseService?.loadPurchases(workspaceId),
      this.catalogService?.loadProducts(workspaceId),
    ]);
  }

  openArticlePicker(index: number | null = null): void {
    if (this.externalDraft() && index === null) return;
    if (this.istBearbeitung() || this.legacyReconciliation() || this.isSubmitting()) return;
    if (!this.workspaceService?.currentWorkspace()) return;
    const active = this.elementRef?.nativeElement.ownerDocument.activeElement;
    this.articlePickerReturnFocus = active instanceof HTMLElement ? active : null;
    this.articlePickerLineIndex.set(index);
    this.articlePickerOpen.set(true);
  }

  closeArticlePicker(): void {
    this.articlePickerOpen.set(false);
    const previous = this.articlePickerReturnFocus;
    afterNextRender(
      () => {
        if (previous?.isConnected) previous.focus();
      },
      { injector: this.injector },
    );
  }

  onArticlesSelected(entries: readonly ArticlePickerEntry[]): void {
    if (this.istBearbeitung() || this.legacyReconciliation() || this.isSubmitting()) return;
    if (this.selectionLoading() || this.selectionError()) return;
    const current = new Map(this.articlePickerEntries().map((entry) => [entry.id, entry]));
    const selected = [...new Set(entries.map((entry) => entry.id))];
    const replacing = this.articlePickerLineIndex();
    if (!selected.length || (replacing !== null && selected.length !== 1)) return;
    const targets: SaleTarget[] = [];
    for (const id of selected) {
      const entry = current.get(id);
      const target = this.parseTarget(id);
      if (!entry || !isArticleSelectable(entry) || !target) {
        this.errorMessage.set(
          'Die Auswahl ist nicht mehr verfügbar. Bitte prüfe den aktuellen Bestand.',
        );
        return;
      }
      targets.push(target);
    }
    if (replacing !== null && !this.lines.controls[replacing]) return;
    if (replacing !== null && this.lines.at(replacing).controls.target.value === selected[0]) {
      this.closeArticlePicker();
      return;
    }
    for (const target of targets) {
      let index = replacing ?? this.lines.controls.findIndex((line) => !line.controls.target.value);
      if (index === -1) {
        this.addLine();
        index = this.lines.length - 1;
      }
      this.setLineTarget(index, target);
    }
    this.form.markAsDirty();
    this.errorMessage.set(null);
    this.closeArticlePicker();
  }

  articleTitle(line: SaleLineForm): string {
    if (this.isFreeLine(line)) return this.freeTitle(line);
    const index = this.lines.controls.indexOf(line);
    const recorded = this.sale()?.lines?.[index];
    if (recorded) return recorded.title_snapshot;
    const entry = this.saleArticleEntries().find(
      (candidate) => candidate.id === line.controls.target.value,
    );
    return (
      entry?.title ??
      this.targetForLine(line)?.title ??
      this.externalDraft()?.lines[index]?.title ??
      this.vintedLineTitles?.().get(line) ??
      (index === 0 ? this.saleTarget()?.title : null) ??
      'Artikel auswählen'
    );
  }

  articleVariantLabel(line: SaleLineForm): string | null {
    const entry = this.saleArticleEntries().find(
      (candidate) => candidate.id === line.controls.target.value,
    );
    if (!entry) return null;
    const details = [
      entry.size ? `Größe ${entry.size}` : null,
      entry.color,
      entry.conditionLabel,
    ].filter(Boolean);
    return details.length ? details.join(' · ') : null;
  }

  articleLabel(line: SaleLineForm): string {
    const title = this.articleTitle(line);
    const variant = this.articleVariantLabel(line);
    return variant ? `${title} · ${variant}` : title;
  }

  articleImage(line: SaleLineForm): string | null {
    const entry = this.saleArticleEntries().find(
      (candidate) => candidate.id === line.controls.target.value,
    );
    const source = this.externalDraft()?.lines[this.lines.controls.indexOf(line)];
    return (entry && this.articleImageUrls()[entry.imageKey]) || source?.imageUrl || null;
  }

  onArticleImageFailed(imageKey: string): void {
    if (this.catalogService?.products().some((product) => product.id === imageKey)) {
      this.catalogService.invalidateProductImage(imageKey);
    }
  }

  private validateSaleTargets(): void {
    if (this.istBearbeitung() || this.legacyReconciliation()) return;
    const entries = new Map(this.saleArticleEntries().map((entry) => [entry.id, entry]));
    for (const line of this.lines.controls) {
      if (this.isFreeLine(line)) {
        line.controls.target.setErrors(this.freeTitle(line).trim() ? null : { required: true });
        this.updateQuantityValidator(line);
        continue;
      }
      const entry = entries.get(line.controls.target.value);
      const otherErrors = { ...line.controls.target.errors };
      delete otherErrors['unavailable'];
      const errors =
        entry && isArticleSelectable(entry) ? otherErrors : { ...otherErrors, unavailable: true };
      line.controls.target.setErrors(Object.keys(errors).length ? errors : null, {
        emitEvent: false,
      });
      this.updateQuantityValidator(line);
    }
  }

  async onSubmit(): Promise<void> {
    if (this.isPersisted() || this.isSubmitting()) return;
    if (this.correctionSale?.() && !(this.correctionReason?.().trim() ?? '')) {
      this.errorMessage.set('Bitte gib einen Korrekturgrund ein.');
      return;
    }
    if ((this.externalDraft() || this.workspaceService?.currentWorkspace()) && !this.canSave())
      return;
    if (this.workspaceService?.currentWorkspace()) this.validateSaleTargets();
    if (
      this.vintedSource() &&
      this.shopActive() &&
      this.lines.controls.some((line) => this.isFreeLine(line))
    ) {
      this.errorMessage.set('Wähle für jede Vinted-Position einen Bestandsartikel.');
      return;
    }
    if (this.form.invalid) {
      this.validationAttempted.set(true);
      this.form.markAllAsTouched();
      this.focusFirstInvalidField();
      return;
    }
    this.validationAttempted.set(false);
    this.isSubmitting.set(true);
    this.errorMessage.set(null);
    try {
      const existing = this.sale();
      const reconciliation = this.legacyReconciliation();
      const input = this.recordSalePayload();
      if (this.externalDraft()) {
        const submit = this.externalSubmit();
        if (!submit) throw new Error('Die externe Verkaufserfassung ist nicht verfügbar.');
        const result = await submit(input);
        if (result.status === 'rejected') {
          this.errorMessage.set(result.message);
          return;
        }
        if (result.status !== 'saved') {
          this.externalOutcomeBlocked.set(result.status === 'outcome_unknown');
          this.errorMessage.set(
            result.status === 'review_changed'
              ? 'Die Bestellung wurde geändert. Prüfe die aktuellen Angaben vor einer erneuten Buchung.'
              : 'Der Buchungsausgang ist unklar. Prüfe zuerst den Buchungsstatus.',
          );
          return;
        }
        this.isPersisted.set(true);
        if (this.destroyRef.destroyed) return;
        this.created.emit();
        this.closed.emit();
        return;
      }
      const result = existing
        ? await this.salesService.updateSale(existing.id, this.legacyUpdatePayload())
        : reconciliation
          ? await this.salesService.recordLegacySale(
              reconciliation.inventoryItemId,
              this.validatedLegacyInput(reconciliation, input),
            )
          : await this.salesService.recordSale(input);
      if (result.error) throw result.error;
      this.isPersisted.set(true);
      if (this.vintedSource()) this.draftId.set(null);
      else await this.removeBookedDraft();
      this.toast.success(existing ? 'Verkauf wurde gespeichert.' : 'Verkauf wurde abgeschlossen.');
      this.created.emit();
      this.closed.emit();
    } catch (cause: unknown) {
      if (this.externalDraft()) {
        this.externalOutcomeBlocked.set(true);
        this.errorMessage.set('Der Buchungsausgang ist unklar. Prüfe zuerst den Buchungsstatus.');
        return;
      }
      const error =
        cause instanceof Error ? cause : new Error('Der Verkauf konnte nicht gespeichert werden.');
      this.errorMessage.set(error.message);
      if (!this.syncStatus.istZentralGemeldet(error))
        this.toast.error(
          this.istBearbeitung()
            ? 'Verkauf konnte nicht gespeichert werden.'
            : 'Verkauf konnte nicht abgeschlossen werden.',
          error.message,
        );
    } finally {
      this.isSubmitting.set(false);
    }
  }

  /** Der gebuchte Verkauf ersetzt den Entwurf; ein Löschfehler macht die Buchung nicht ungültig. */
  private async removeBookedDraft(): Promise<void> {
    const id = this.draftId?.();
    const workspaceId = this.workspaceService?.currentWorkspace()?.id;
    if (!id || !workspaceId) return;
    try {
      await this.injector.get(SaleDraftService).remove(workspaceId, id);
      this.draftId.set(null);
    } catch {
      this.toast.warning(
        'Entwurf ist noch vorhanden.',
        'Der Verkauf ist gebucht. Lösche den Entwurf bitte in der Verkaufsübersicht.',
      );
    }
  }

  private focusFirstInvalidField(): void {
    afterNextRender(
      () =>
        (
          this.elementRef?.nativeElement.querySelector<HTMLElement>(
            '[data-sale-target-invalid="true"] button',
          ) ?? this.elementRef?.nativeElement.querySelector<HTMLElement>('[aria-invalid="true"]')
        )?.focus(),
      { injector: this.injector },
    );
  }

  externalEditorSnapshot(): ExternalSaleEntryEditorSnapshot | null {
    const draft = this.externalDraft();
    if (!draft || this.isSubmitting() || this.externalOutcomeBlocked()) return null;
    const raw = this.form.getRawValue();
    return {
      platformFee: raw.platformFee,
      shippingCost: raw.shippingCost,
      shippingMode: raw.shippingMode === 'unknown' ? null : raw.shippingMode,
      additionalCosts: raw.additionalCosts.map((cost) => ({
        category: cost.category,
        description: cost.description.trim() || null,
        amount: cost.amount,
      })),
      lines: this.lines.controls.map((line, index) => ({
        positionKind: this.isFreeLine(line) ? 'free' : 'stock',
        sourceLineId: draft.lines[index].sourceLineId,
        target: this.targetForLine(line),
      })),
    };
  }
  markExternalDraftSaved(): void {
    this.form.markAsPristine();
  }
  private recordSalePayload(): RecordSaleInput {
    return this.prepareSaleInput(
      this.bookingKey,
      this.correctionSale?.()?.id,
      this.correctionReason?.().trim() ?? '',
      (line) => this.articleLabel(line),
    );
  }

  private fillExternalDraft(draft: ExternalSaleEntryDraft): void {
    const previous = this.previousExternalDraft;
    if (previous?.revision === draft.revision && previous.externalOrderId === draft.externalOrderId)
      return;
    this.hasExplicitShippingMode = true;
    fillExternalSale(this.form, draft, previous);
    this.previousExternalDraft = draft;
    this.externalOutcomeBlocked.set(false);
    this.errorMessage.set(null);
    this.form.controls.platformFee.updateValueAndValidity({ emitEvent: false });
    this.form.controls.shippingCost.updateValueAndValidity({ emitEvent: false });
    this.form.updateValueAndValidity();
  }
  private resetExternalDraft(): void {
    this.previousExternalDraft = null;
    this.externalOutcomeBlocked.set(false);
    this.hasExplicitShippingMode = false;
    clearExternalSale(this.form);
    this.enforceShippingMode('seller_arranged');
  }
  private preselectedTarget(): SaleTarget | null {
    const item = this.inventoryService
      .items()
      .find((entry) => entry.id === this.preselectedItemId());
    return item ? { kind: 'inventory_item', inventoryItemId: item.id, title: item.title } : null;
  }
}
