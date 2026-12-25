import { isWorkspaceShopActive } from '../../../../core/models/workspace-shop.models';
import { isFreePurchase } from '../../utils/purchase-positions';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { CurrencyPipe, DatePipe, NgTemplateOutlet } from '@angular/common';
import { PackageContentDialogComponent } from '../../components/package-content-dialog/package-content-dialog.component';
import { summarizePackageContents } from '../../utils/package-content-summary';
import {
  LucideDynamicIcon,
  LucideBoxes as Boxes,
  LucidePencil as Pencil,
  LucideExternalLink as ExternalLink,
  LucidePrinter as Printer,
  LucideCheckCircle2 as CheckCircle2,
  LucideTruck as Truck,
  LucideCopy as Copy,
  LucideCheck as Check,
  LucideChevronDown as ChevronDown,
  LucideChevronUp as ChevronUp,
} from '@lucide/angular';
import { PurchaseService } from '../../../../core/services/purchase.service';
import { ImageCropperModalComponent } from '../../../../shared/components/image-cropper-modal/image-cropper-modal.component';
import { Purchase } from '../../../../core/models/flipbase.models';
import { ConfirmDialogService } from '../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { CustomSelectComponent } from '../../../../shared/components/custom-select/custom-select.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { SyncStatusService } from '../../../../core/services/sync-status.service';
import { StockService } from '../../../../core/services/stock.service';
import { PurchaseLine } from '../../../../core/models/flipbase.models';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { PurchaseCostingService } from '../../services/purchase-costing.service';
import { PurchaseCorrectionDialogComponent } from '../../components/purchase-correction-dialog/purchase-correction-dialog.component';
import { PurchaseLifecycleActionsComponent } from '../../components/purchase-lifecycle-actions/purchase-lifecycle-actions.component';
import { PurchaseSellerDetailsDialogComponent } from '../../components/purchase-seller-details-dialog/purchase-seller-details-dialog.component';
import { PurchaseDocumentsCardComponent } from '../../components/purchase-documents-card/purchase-documents-card.component';
import { PurchaseDocumentService } from '../../services/purchase-document.service';
import { PurchaseSelfReceiptService } from '../../services/purchase-self-receipt.service';
import { purchaseSellerLabel } from '../../utils/purchase-seller';
import { PurchaseDetailTableComponent } from '../../components/purchase-detail-table/purchase-detail-table.component';
import { getPurchaseDisplayTitle, mapPurchaseDetailRows } from '../../utils/purchase-presentation';
import { InventoryService } from '../../../../core/services/inventory.service';
import { SalesService } from '../../../../core/services/sales.service';
import { RecordHistoryContainer } from '../../../audit/components/record-history/record-history.container';
import { EntryPageLayoutComponent } from '../../../../shared/components/entry-page-layout/entry-page-layout.component';
import { PurchaseEntryFormComponent } from '../../components/purchase-entry-form/purchase-entry-form.component';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { NoticeBannerComponent } from '../../../../shared/components/notice-banner/notice-banner.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { TwoColumnLayoutComponent } from '../../../../shared/components/two-column-layout/two-column-layout.component';
import { getPurchaseStatusPresentation } from '../../utils/purchase-status-presentation';
import { NumberInputComponent } from '../../../../shared/components/number-input/number-input.component';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';
import { PurchaseCostSummaryComponent } from '../../components/purchase-cost-summary/purchase-cost-summary.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { PurchaseProductReturnService } from '../../services/purchase-product-return.service';
import { PurchaseDelivery } from './purchase-delivery';

@Component({
  selector: 'app-purchase-detail',
  imports: [
    CurrencyPipe,
    PackageContentDialogComponent,
    ReactiveFormsModule,
    DatePipe,
    NgTemplateOutlet,
    LucideDynamicIcon,
    ImageCropperModalComponent,
    CustomSelectComponent,
    PurchaseCorrectionDialogComponent,
    PurchaseLifecycleActionsComponent,
    PurchaseSellerDetailsDialogComponent,
    PurchaseDocumentsCardComponent,
    PurchaseDetailTableComponent,
    RecordHistoryContainer,
    EntryPageLayoutComponent,
    PurchaseEntryFormComponent,
    BadgeComponent,
    NoticeBannerComponent,
    ButtonComponent,
    CardComponent,
    TwoColumnLayoutComponent,
    NumberInputComponent,
    TextFieldComponent,
    PurchaseCostSummaryComponent,
    ModalShellComponent,
  ],
  templateUrl: './purchase-detail.component.html',
  host: { class: 'block', '(window:beforeunload)': 'onBeforeUnload($event)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PurchaseDetailComponent {
  readonly isFreePurchase = isFreePurchase;
  readonly inventoryEnabled = computed(() =>
    isWorkspaceShopActive(this.workspaceService.currentWorkspace()),
  );
  private readonly productReturn = inject(PurchaseProductReturnService);
  readonly getPurchaseStatusPresentation = getPurchaseStatusPresentation;
  readonly id = input.required<string>();
  readonly edit = input(false);
  readonly onClose = input<(() => void) | null>(null);
  readonly isEditing = signal(false);
  readonly editingPurchase = signal<Purchase | null>(null);
  readonly historyRevision = signal(0);
  readonly isReloadingAfterSave = signal(false);
  readonly saveReloadFailed = signal(false);
  readonly purchase = computed(() => {
    // Beim Nachladen bleibt der Arbeitsbereich samt ungesendetem Kommentar erhalten.
    const purchase = this.purchaseService.selectedPurchase() ?? this.editingPurchase();
    return purchase?.id === this.id() &&
      purchase.workspace_id === this.workspaceService.currentWorkspace()?.id
      ? purchase
      : null;
  });
  readonly purchaseDisplayTitle = computed(
    () => getPurchaseDisplayTitle(this.purchase()) ?? 'Einkauf',
  );
  readonly entryForm = viewChild(PurchaseEntryFormComponent);
  private readonly requestedCostEditor = signal(false);
  private openedEditId: string | null = null;

  private readonly dialog = inject(ConfirmDialogService);
  readonly purchaseService = inject(PurchaseService);
  readonly stockService = inject(StockService);
  private readonly inventoryService = inject(InventoryService);
  private readonly salesService = inject(SalesService);

  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly syncStatus = inject(SyncStatusService);
  private readonly workspaceService = inject(WorkspaceService);
  private readonly purchaseCostingService = inject(PurchaseCostingService);
  private readonly documentService = inject(PurchaseDocumentService);
  private readonly selfReceipts = inject(PurchaseSelfReceiptService);
  readonly isCreatingSelfReceipt = signal(false);
  readonly selfReceiptError = signal<string | null>(null);
  readonly selfReceiptMissing = computed(() => {
    const purchase = this.purchase();
    return Boolean(
      purchase?.receipt_mode === 'self' &&
      purchase.entry_status === 'finalized' &&
      purchase.finalized_at &&
      !this.documentService.isLoading() &&
      (this.documentService.loadedPurchaseId() === purchase.id ||
        this.documentService.loadError() !== null) &&
      !this.documentService
        .documents()
        .some(
          (document) =>
            document.purchase_id === purchase.id &&
            document.document_type === 'self_receipt' &&
            document.source_finalized_at === purchase.finalized_at,
        ),
    );
  });

  async retrySelfReceipt(): Promise<void> {
    const purchase = this.purchase();
    if (!purchase || !this.selfReceiptMissing() || this.isCreatingSelfReceipt()) return;
    this.isCreatingSelfReceipt.set(true);
    this.selfReceiptError.set(null);
    const result = await this.selfReceipts.ensureForFinalizedPurchase(purchase.id);
    this.isCreatingSelfReceipt.set(false);
    if (result.error) {
      this.selfReceiptError.set(result.error.message);
      return;
    }
    this.historyRevision.update((revision) => revision + 1);
    this.toast.success('Eigenbeleg wurde erstellt.');
  }

  readonly boxesIcon = Boxes;
  readonly editIcon = Pencil;
  readonly linkIcon = ExternalLink;
  readonly printIcon = Printer;
  readonly checkIcon = CheckCircle2;
  readonly truckIcon = Truck;
  readonly copyIcon = Copy;
  readonly checkSmallIcon = Check;
  readonly chevronDownIcon = ChevronDown;
  readonly chevronUpIcon = ChevronUp;

  readonly isLifecycleSubmitting = signal(false);
  readonly delivery = new PurchaseDelivery(
    this.historyRevision,
    this.isLifecycleSubmitting,
    () => this.hasOpenPricesForStock(),
    () => this.hasUnsavedChanges() || this.isSaving(),
  );
  readonly isCorrectionDialogOpen = signal(false);
  readonly isSellerDetailsDialogOpen = signal(false);
  readonly purchaseSellerLabel = purchaseSellerLabel;

  editPurchase(purchaseId: string): void {
    const purchase = this.purchaseService.selectedPurchase();
    if (!purchase || purchase.id !== purchaseId || purchase.entry_status === 'finalized') return;
    if (this.isEditing() && this.editingPurchase()?.id === purchaseId) return;
    this.editingPurchase.set(purchase);
    this.isEditing.set(true);
  }

  editCosts(purchaseId: string): void {
    this.editPurchase(purchaseId);
    this.requestedCostEditor.set(this.isEditing());
  }

  hasUnsavedChanges(): boolean {
    return (
      (this.entryForm()?.hasUnsavedChanges() ?? false) ||
      (this.packageContentDialog()?.hasUnsavedChanges() ?? false)
    );
  }

  canNavigateTo(url: string): boolean {
    return this.productReturn.isCatalogHandoff(url);
  }

  private hasOpenPricesForStock(): boolean {
    return this.hasOpenPurchasePrices?.() ?? false;
  }

  isSaving(): boolean {
    return (
      (this.isReloadingAfterSave() && !this.saveReloadFailed()) ||
      (this.entryForm()?.isSaving() ?? false)
    );
  }

  saveDraft(): void {
    void this.entryForm()?.onSubmit();
  }

  async discardEdits(): Promise<void> {
    if (this.isSaving()) return;
    if (
      this.hasUnsavedChanges() &&
      !(await this.dialog.frage({
        titel: 'Änderungen verwerfen?',
        text: 'Die nicht gespeicherten Änderungen an diesem Einkauf gehen verloren.',
        bestaetigenText: 'Verwerfen',
        abbrechenText: 'Weiter bearbeiten',
        keepEditingPrimary: true,
      }))
    )
      return;
    const purchase = this.purchaseService.selectedPurchase();
    if (purchase && (purchase.entry_status ?? 'draft') === 'draft') {
      this.editingPurchase.set(purchase);
      this.entryForm()?.resetToPurchase(purchase);
    } else {
      this.isEditing.set(false);
      this.editingPurchase.set(null);
    }
  }

  async finishEditing(): Promise<void> {
    const purchaseId = this.id();
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    this.isReloadingAfterSave.set(true);
    this.saveReloadFailed.set(false);
    let purchase: Purchase | null;
    try {
      purchase = await this.purchaseService.getPurchaseById(purchaseId);
    } catch {
      purchase = null;
    }
    if (this.id() !== purchaseId || this.workspaceService.currentWorkspace()?.id !== workspaceId)
      return;
    if (!purchase || purchase.id !== purchaseId || purchase.workspace_id !== workspaceId) {
      this.saveReloadFailed.set(true);
      return;
    }
    if (purchase && (purchase.entry_status ?? 'draft') === 'draft') {
      this.editingPurchase.set(purchase);
      this.entryForm()?.resetToPurchase(purchase);
    } else {
      this.isEditing.set(false);
      this.editingPurchase.set(null);
    }
    this.historyRevision.update((revision) => revision + 1);
    this.isReloadingAfterSave.set(false);
  }

  returnToPurchases(): void {
    const closeCallback = this.onClose?.();
    if (closeCallback) {
      closeCallback();
      return;
    }
    void this.router.navigate(['/purchases']);
  }

  onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.hasUnsavedChanges() || this.isSaving()) event.preventDefault();
  }

  readonly canReopenPurchase = computed(
    () =>
      this.purchaseService.selectedPurchase()?.entry_status === 'finalized' &&
      this.purchaseService.purchaseSaleHistoryState() === 'none',
  );
  readonly hasOpenPurchasePrices = computed(() => {
    const purchase = this.purchaseService.selectedPurchase();
    if (!purchase) return false;
    const pricingMode =
      purchase.pricing_mode ?? (purchase.type === 'mystery_pack' ? 'total' : 'individual');
    if (pricingMode === 'total') return false;
    const loadedLines = this.purchaseService.purchaseLines();
    const lines = loadedLines.length > 0 ? loadedLines : (purchase.purchase_lines ?? []);
    return lines.some(
      (line) =>
        line.price_mode === 'open' ||
        line.price_mode === 'unpriced_mystery' ||
        line.unit_purchase_price === null ||
        line.line_total === null,
    );
  });
  readonly packageContentDialog = viewChild(PackageContentDialogComponent);
  readonly capturingPackage = signal<PurchaseLine | null>(null);
  readonly packageLines = computed(() =>
    this.purchaseService.purchaseLines().filter((line) => line.is_package),
  );
  readonly packageSummaries = computed(() => {
    const purchase = this.purchase();
    const salesLoaded =
      !!purchase &&
      !this.salesService.loadError() &&
      this.salesService.loadedWorkspaceId() === purchase.workspace_id;
    return this.packageLines().map((line) =>
      summarizePackageContents(
        line,
        this.purchaseService.purchaseItems(),
        this.salesService.sales(),
        salesLoaded,
      ),
    );
  });
  readonly canCapturePackage = computed(() => {
    const purchase = this.purchase();
    return (
      !!purchase &&
      !this.hasOpenPurchasePrices() &&
      purchase.receiving_status !== 'archived' &&
      (purchase.shipment_status === 'arrived' ||
        !!purchase.arrived_at ||
        purchase.receiving_status === 'received')
    );
  });

  captureContent(): void {
    const line = this.packageLines()[0];
    if (line && this.canCapturePackage()) this.capturingPackage.set(line);
    else if (this.purchase()) this.editPurchase(this.purchase()!.id);
  }

  async packageContentSaved(): Promise<void> {
    this.capturingPackage.set(null);
    await this.finishEditing();
  }
  readonly visibleItemCount = computed(() => {
    const quantityCount = this.delivery
      .quantityPurchaseLines()
      .reduce((sum, line) => sum + line.ordered_quantity, 0);
    return this.purchaseService.purchaseItems().length + quantityCount;
  });

  readonly purchaseDetailRows = computed(() => {
    const purchase = this.purchaseService.selectedPurchase();
    if (!purchase) return [];
    const inventoryState =
      this.inventoryService.loadedWorkspaceId() === purchase.workspace_id &&
      this.inventoryService.istGeladen()
        ? ('loaded' as const)
        : this.inventoryService.loadError()
          ? ('error' as const)
          : ('loading' as const);
    const stockState = this.stockService.loadError()
      ? ('error' as const)
      : this.stockService.loadedWorkspaceId() === purchase.workspace_id
        ? ('loaded' as const)
        : ('loading' as const);
    const salesState = this.salesService.loadError()
      ? ('error' as const)
      : this.salesService.loadedWorkspaceId() === purchase.workspace_id
        ? ('loaded' as const)
        : ('loading' as const);
    return mapPurchaseDetailRows(
      {
        ...purchase,
        purchase_lines: (purchase.purchase_lines ?? []).filter((line) => !line.is_package),
        items: (purchase.items ?? []).filter((item) => !item.source_package_line_id),
      },
      {
        inventoryItems: this.purchaseService
          .purchaseItems()
          .filter((item) => !item.source_package_line_id),
        stockLots: this.stockService.lots(),
        stockMovements: this.stockService.movements(),
        sales: this.salesService.sales(),
        inventoryState,
        stockState,
        inventoryEnabled: isWorkspaceShopActive(this.workspaceService.currentWorkspace()),
        salesState,
      },
    );
  });

  purchaseTotalCost(purchase: Purchase): number | null {
    if (purchase.purchase_price === null) return null;
    if (purchase.total_purchase_cost !== undefined && purchase.total_purchase_cost !== null) {
      return purchase.total_purchase_cost;
    }
    return Number(
      (
        purchase.purchase_price -
        (purchase.discount_amount ?? 0) +
        (purchase.shipping_cost || 0) +
        (purchase.other_costs || 0) +
        (purchase.costs ?? []).reduce((sum, cost) => sum + Number(cost.amount || 0), 0)
      ).toFixed(2),
    );
  }

  constructor() {
    this.salesService.keepAllLoaded();
    effect(() => {
      const form = this.entryForm();
      if (!form || !this.requestedCostEditor()) return;
      this.requestedCostEditor.set(false);
      queueMicrotask(() => {
        if (this.entryForm() === form && this.isEditing()) form.openCostEditor();
      });
    });
    effect(() => {
      const purchase = this.purchase();
      const requestedEdit = this.edit();
      untracked(() => {
        if (!purchase) return;
        if (purchase.entry_status === 'finalized') {
          this.isEditing.set(false);
          this.editingPurchase.set(null);
        } else if (
          (purchase.entry_status ?? 'draft') === 'draft' ||
          (requestedEdit && this.openedEditId !== purchase.id)
        ) {
          this.openedEditId = purchase.id;
          this.editPurchase(purchase.id);
          if (
            this.editingPurchase() !== purchase &&
            !this.hasUnsavedChanges() &&
            !this.isSaving()
          ) {
            this.editingPurchase.set(purchase);
            this.entryForm()?.resetToPurchase(purchase);
          }
        }
      });
    });
    effect(() => {
      const purchaseId = this.id();
      const workspaceId = this.workspaceService.currentWorkspace()?.id;
      this.capturingPackage.set(null);
      // Die Workspace-Initialisierung verwirft vorherige Detailanfragen. Erst danach
      // laden; ein Listenfehler darf den unabhängig ladbaren Einkauf nicht blockieren.
      if (
        this.purchaseService.loadedWorkspaceId() !== workspaceId &&
        !this.purchaseService.loadError()
      )
        return;
      this.isEditing.set(false);
      this.editingPurchase.set(null);
      this.openedEditId = null;
      this.isReloadingAfterSave.set(false);
      this.saveReloadFailed.set(false);
      if (purchaseId && workspaceId) {
        untracked(() => {
          void Promise.all([
            this.purchaseService.getPurchaseById(purchaseId),
            this.stockService.loadPositions(workspaceId),
          ]);
        });
      }
    });
  }

  async onDeletePurchase(): Promise<void> {
    const purchase = this.purchaseService.selectedPurchase();
    if (
      !purchase ||
      purchase.entry_status !== 'draft' ||
      this.hasUnsavedChanges() ||
      this.isSaving()
    )
      return;
    const title = getPurchaseDisplayTitle(purchase);
    const text = title
      ? `„${title}“ wird gelöscht, zusammen mit allen zugeordneten Artikeln und Nebenkosten. Das lässt sich nicht rückgängig machen.`
      : 'Dieser Einkauf wird gelöscht, zusammen mit allen zugeordneten Artikeln und Nebenkosten. Das lässt sich nicht rückgängig machen.';
    const bestaetigt = await this.dialog.frage({
      titel: 'Einkauf löschen?',
      text,
      bestaetigenText: 'Löschen',
      gefahr: true,
    });
    if (bestaetigt) {
      const { error } = await this.purchaseService.deletePurchase(
        purchase.id,
        purchase.workspace_id,
      );
      if (error) {
        this.meldeFehlerWennNichtSynchronisiert('Einkauf konnte nicht gelöscht werden.', error);
        return;
      }
      this.toast.success('Einkauf wurde gelöscht.');
      const closeCallback = this.onClose?.();
      if (closeCallback) {
        closeCallback();
        return;
      }
      await this.router.navigate(['/purchases']);
    }
  }

  async reopenPurchase(): Promise<void> {
    const purchase = this.purchaseService.selectedPurchase();
    if (!purchase || !this.canReopenPurchase() || this.isLifecycleSubmitting()) return;

    this.isLifecycleSubmitting.set(true);
    let result: Awaited<ReturnType<PurchaseCostingService['reopenPurchase']>>;
    try {
      result = await this.purchaseCostingService.reopenPurchase(purchase.workspace_id, purchase.id);
    } catch (cause: unknown) {
      result = {
        data: null,
        error: this.alsError(cause),
        reportedBySyncStatus: false,
      };
    }
    this.isLifecycleSubmitting.set(false);
    if (result.error) {
      this.meldeFehlerWennNichtSynchronisiert(
        'Einkauf konnte nicht wieder geöffnet werden.',
        result.error,
      );
      return;
    }

    if (!result.data) {
      this.toast.error('Einkauf konnte nicht wieder geöffnet werden.');
      return;
    }
    const refreshError = await this.purchaseService.refreshAfterCostingChange(
      purchase.workspace_id,
      purchase.id,
      result.data,
    );
    if (!refreshError) this.editPurchase(purchase.id);
    this.historyRevision.update((revision) => revision + 1);
    this.toast.success('Einkauf wurde wieder geöffnet.');
    if (refreshError) {
      this.toast.warning(
        'Der Einkauf ist wieder geöffnet, aber noch nicht vollständig neu geladen.',
        'Bitte lade die Seite erneut.',
      );
    }
  }

  async finalizePurchase(): Promise<void> {
    const purchase = this.purchaseService.selectedPurchase();
    if (
      !purchase ||
      purchase.entry_status === 'finalized' ||
      this.hasOpenPricesForStock() ||
      this.isLifecycleSubmitting() ||
      this.hasUnsavedChanges() ||
      this.isSaving()
    ) {
      return;
    }

    this.isLifecycleSubmitting.set(true);
    let result: Awaited<ReturnType<PurchaseCostingService['finalizePurchase']>>;
    try {
      result = await this.purchaseCostingService.finalizePurchase(
        purchase.workspace_id,
        purchase.id,
      );
    } catch (cause: unknown) {
      result = {
        data: null,
        error: this.alsError(cause),
        reportedBySyncStatus: false,
      };
    }
    this.isLifecycleSubmitting.set(false);
    if (result.error) {
      this.meldeFehlerWennNichtSynchronisiert(
        'Einkauf konnte nicht abgeschlossen werden.',
        result.error,
      );
      return;
    }

    if (!result.data) {
      this.toast.error('Einkauf konnte nicht abgeschlossen werden.');
      return;
    }
    const refreshError = await this.purchaseService.refreshAfterCostingChange(
      purchase.workspace_id,
      purchase.id,
      result.data,
    );
    const selfReceiptResult =
      purchase.receipt_mode === 'self'
        ? await this.selfReceipts.ensureForFinalizedPurchase(purchase.id)
        : { error: null };
    this.historyRevision.update((revision) => revision + 1);
    this.toast.success('Erfassung wurde abgeschlossen.');
    if (selfReceiptResult.error) {
      this.selfReceiptError.set(selfReceiptResult.error.message);
      this.toast.warning('Einkauf abgeschlossen, Eigenbeleg fehlt.');
    }
    if (refreshError) {
      this.toast.warning(
        'Der Einkauf ist abgeschlossen, aber noch nicht vollständig neu geladen.',
        'Bitte lade die Seite erneut.',
      );
    }
  }

  async reloadPurchaseSaleHistory(): Promise<void> {
    const purchase = this.purchaseService.selectedPurchase();
    if (!purchase || purchase.entry_status !== 'finalized' || this.isLifecycleSubmitting()) return;

    this.isLifecycleSubmitting.set(true);
    await this.purchaseService.loadPurchaseSaleHistory(purchase.workspace_id, purchase.id);
    this.isLifecycleSubmitting.set(false);
  }

  async onCorrectionSaved(): Promise<void> {
    const purchase = this.purchaseService.selectedPurchase();
    if (!purchase) return;
    this.isCorrectionDialogOpen.set(false);
    await this.purchaseService.getPurchaseById(purchase.id);
    this.historyRevision.update((revision) => revision + 1);
    this.toast.success('Einkauf wurde korrigiert.');
  }

  // -- Tracking Methods --
  async markAsOrdered(): Promise<void> {
    await this.applyWorkflowStatus('ordered', 'Der Einkauf wurde als bestellt markiert.');
  }

  async markAsArrived(): Promise<void> {
    await this.applyWorkflowStatus('arrived', 'Die Paketankunft wurde bestätigt.');
  }

  private async applyWorkflowStatus(
    status: 'ordered' | 'arrived',
    successMessage: string,
  ): Promise<void> {
    const purchase = this.purchaseService.selectedPurchase();
    if (
      !purchase ||
      this.isLifecycleSubmitting() ||
      this.hasUnsavedChanges() ||
      this.isSaving() ||
      (status === 'arrived' && this.hasOpenPricesForStock())
    )
      return;
    this.isLifecycleSubmitting.set(true);
    const { error } = await this.purchaseService.setPurchaseWorkflowStatus(purchase.id, status);
    this.isLifecycleSubmitting.set(false);
    if (error) {
      this.meldeFehlerWennNichtSynchronisiert(
        'Der Einkaufsstatus konnte nicht geändert werden.',
        error,
      );
      return;
    }
    this.historyRevision.update((revision) => revision + 1);
    this.toast.success(successMessage);
  }

  private meldeFehlerWennNichtSynchronisiert(title: string, error: Error): void {
    if (!this.syncStatus.istZentralGemeldet(error)) this.toast.error(title, error.message);
  }

  private alsError(ursache: unknown): Error {
    return ursache instanceof Error ? ursache : new Error('Die Aktion ist fehlgeschlagen.');
  }
}
