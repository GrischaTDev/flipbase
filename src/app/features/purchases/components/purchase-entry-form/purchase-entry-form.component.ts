import {
  uploadPurchaseDocuments,
  finalizePurchaseDraft,
  notifyPurchaseCompletion,
  purchaseActionError,
} from './purchase-entry-completion';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Injector,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { PurchaseSellerDialogComponent } from '../../../sellers/components/purchase-seller-dialog/purchase-seller-dialog.component';
import { ReactiveFormsModule } from '@angular/forms';
import {
  beschreibePurchaseProblem,
  CreatePurchaseResult,
  PurchaseService,
} from '../../../../core/services/purchase.service';
import { SourcesService } from '../../../../core/services/sources.service';
import { SuppliersService } from '../../../../core/services/suppliers.service';
import { InboundTrackingService } from '../../services/inbound-tracking.service';
import { DatePickerComponent } from '../../../../shared/components/date-picker/date-picker.component';
import {
  CustomSelectComponent,
  SelectOption,
} from '../../../../shared/components/custom-select/custom-select.component';
import { Purchase, Source, Supplier } from '../../../../core/models/flipbase.models';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { SyncStatusService } from '../../../../core/services/sync-status.service';
import { UnsavedEntryLockService } from '../../../../core/services/unsaved-entry-lock.service';
import { PurchaseCostingService } from '../../services/purchase-costing.service';
import {
  PurchaseLineDraft,
  PurchaseLineEditorComponent,
} from '../purchase-line-editor/purchase-line-editor.component';
import { PurchaseSourceDialogComponent } from '../purchase-source-dialog/purchase-source-dialog.component';
import { PurchaseCostOverviewValue } from '../purchase-cost-editor/purchase-cost-adjustments';
import { PurchaseCostOverviewDialogComponent } from '../purchase-cost-overview-dialog/purchase-cost-overview-dialog.component';
import { PurchaseCostSummaryComponent } from '../purchase-cost-summary/purchase-cost-summary.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';
import { TwoColumnLayoutComponent } from '../../../../shared/components/two-column-layout/two-column-layout.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { PurchaseSelfReceiptService } from '../../services/purchase-self-receipt.service';
import { PurchaseDocumentService } from '../../services/purchase-document.service';
import { PurchaseDocumentsCardComponent } from '../purchase-documents-card/purchase-documents-card.component';
import { NavigationEnd, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { CatalogService } from '../../../../core/services/catalog.service';
import { BarcodeProductInfo } from '../../../../core/services/barcode-lookup.service';
import { PurchaseProductReturnService } from '../../services/purchase-product-return.service';
import { OfflinePurchaseTransferService } from '../../services/offline-purchase-transfer.service';
import { PurchaseBufferService } from '../../services/purchase-buffer.service';
import { OfflinePurchaseDraftStore } from '../../services/offline-purchase-draft.store';
import { OfflinePurchaseDraft } from '../../models/offline-purchase-draft.models';
import { isOfflineIdentifier } from '../../utils/offline-purchase-validation';
import { PurchaseReviewQueue } from './purchase-review-queue';
import { PurchaseDraftForm, type PurchaseNavigationDraft } from './purchase-draft-form';

@Component({
  selector: 'app-purchase-entry-form',
  imports: [
    ReactiveFormsModule,
    CustomSelectComponent,
    DatePickerComponent,
    PurchaseLineEditorComponent,
    PurchaseCostOverviewDialogComponent,
    PurchaseCostSummaryComponent,
    PurchaseSourceDialogComponent,
    PurchaseSellerDialogComponent,
    CardComponent,
    TextFieldComponent,
    TwoColumnLayoutComponent,
    ButtonComponent,
    PurchaseDocumentsCardComponent,
  ],
  templateUrl: './purchase-entry-form.component.html',
  host: { class: 'contents' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PurchaseEntryFormComponent extends PurchaseDraftForm {
  private readonly injector = inject(Injector);
  private readonly purchaseService = inject(PurchaseService);
  private readonly router = inject(Router);
  private readonly workspace = inject(WorkspaceService);
  private readonly catalog = inject(CatalogService);
  private readonly productReturn = inject(PurchaseProductReturnService);
  private readonly toast = inject(ToastService);
  private readonly syncStatus = inject(SyncStatusService);
  private readonly purchaseCostingService = inject(PurchaseCostingService);
  private readonly documentService = inject(PurchaseDocumentService);
  private readonly selfReceipts = inject(PurchaseSelfReceiptService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly workspaceContext = inject(UnsavedEntryLockService);
  private readonly releaseWorkspaceLock = this.workspaceContext.acquire();
  readonly sourcesService = inject(SourcesService);
  readonly suppliersService = inject(SuppliersService);
  readonly trackingService = inject(InboundTrackingService);
  readonly lineEditor = viewChild(PurchaseLineEditorComponent);
  readonly sellerDialog = viewChild<PurchaseSellerDialogComponent>('sellerDialog');
  readonly sourceDialog = viewChild(PurchaseSourceDialogComponent);
  readonly costOverviewDialog = viewChild(PurchaseCostOverviewDialogComponent);

  readonly closed = output<void>();
  readonly created = output<string>();

  /** Der zu bearbeitende Einkauf - fehlt er, wird ein neuer angelegt. */
  readonly purchase = input<Purchase | null>(null);

  /** Quellen und Lieferanten kommen aus den Stammdaten und aendern sich zur Laufzeit. */
  readonly quellenOptionen = computed<SelectOption<string | null>[]>(() => [
    { value: null, label: '-- Quelle wählen --' },
    ...this.sourcesService.sources().map((q) => ({ value: q.id, label: q.name })),
  ]);

  readonly lieferantenOptionen = computed<SelectOption<string | null>[]>(() => [
    { value: null, label: '-- Verkäufer wählen --' },
    ...this.suppliersService.suppliers().map((l) => ({ value: l.id, label: l.name })),
  ]);

  readonly sellerDialogOpen = signal(false);
  readonly sourceDialogOpen = signal(false);
  readonly costDialogOpen = signal(false);
  readonly offlineDraft = signal<OfflinePurchaseDraft | null>(null);
  readonly offlineLoading = signal(false);
  readonly offlineSaving = signal(false);
  readonly offlineConfirmed = signal(false);
  private loadedOfflineId: string | null = null;
  private applyingOffline = false;
  private reviewBuffer?: PurchaseReviewQueue;
  private get localReview(): PurchaseReviewQueue {
    return (this.reviewBuffer ??= new PurchaseReviewQueue(
      this.injector,
      this.offlineDraft,
      this.offlineSaving,
    ));
  }
  private bufferWorkspaceId: string | null = null;
  private bufferEnabled = false;
  private readonly observingBuffer = signal(false);
  private appliedBufferConfirmation: ReturnType<PurchaseBufferService['confirmed']> = null;

  readonly isSubmitting = signal<boolean>(false);
  readonly errorMessage = signal<string | null>(null);
  readonly persistedDraft = signal<Purchase | null>(null);
  private readonly completed = signal(false);
  onSellerCreated(supplier: Supplier): void {
    this.form.controls.supplier_id.setValue(supplier.id);
    this.form.markAsDirty();
    this.sellerDialogOpen.set(false);
  }

  onSourceCreated(source: Source): void {
    this.form.controls.source_id.setValue(source.id);
    this.form.markAsDirty();
    this.sourceDialogOpen.set(false);
  }

  /**
   * Der Einkauf, dessen Angaben bereits im Formular stehen.
   *
   * Bewusst kein Signal: Der Einkauf kommt als abgeleiteter Wert herein und
   * wird neu berechnet, sobald sich anderswo etwas am Bestand aendert. Ohne
   * diese Bremse haette jede solche Neuberechnung das Formular
   * zurueckgesetzt - mitten im Tippen.
   */
  private befuelltFuer: string | null = null;

  constructor() {
    super();
    this.destroyRef.onDestroy(this.releaseWorkspaceLock);
    this.destroyRef.onDestroy(() => this.reviewBuffer?.cancelTimer());
    this.form.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.scheduleOfflineReview());
    this.router.events.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((event) => {
      if (!(event instanceof NavigationEnd)) return;
      const editor = this.lineEditor();
      const workspaceId = this.workspace.currentWorkspace()?.id;
      if (
        editor &&
        workspaceId &&
        (this.router.url.split('?')[0] === '/purchases/new' || this.purchase())
      )
        void this.restoreEntry(editor, workspaceId);
    });
    effect(() => {
      const vorhandener = this.purchase();
      if (!vorhandener || this.befuelltFuer === vorhandener.id) return;
      untracked(() => this.resetToPurchase(vorhandener));
    });
    effect(() => {
      const editor = this.lineEditor();
      const purchase = this.purchase();
      const workspaceId = this.workspace.currentWorkspace()?.id;
      if (
        !editor ||
        !workspaceId ||
        (this.router.url.split('?')[0] !== '/purchases/new' && !purchase)
      )
        return;
      untracked(() => void this.restoreEntry(editor, workspaceId));
    });
    effect(() => {
      this.purchaseLines();
      this.costDrafts();
      this.pendingDocuments();
      untracked(() => this.scheduleOfflineReview());
    });
    effect((onCleanup) => {
      const draft = this.offlineDraft();
      if (draft && this.observingBuffer())
        onCleanup(this.injector.get(PurchaseBufferService).observe(draft.draftId));
    });
    effect(() => {
      if (!this.observingBuffer() || this.offlineLoading()) return;
      const confirmation = this.injector.get(PurchaseBufferService).confirmed();
      if (
        !confirmation ||
        confirmation === this.appliedBufferConfirmation ||
        confirmation.draftId !== this.offlineDraft()?.draftId ||
        this.isSubmitting()
      )
        return;
      untracked(() => {
        this.appliedBufferConfirmation = confirmation;
        this.persistedDraft.set(confirmation.purchase);
        this.offlineDraft.update((draft) =>
          draft ? { ...draft, purchaseId: confirmation.purchase.id } : null,
        );
        this.offlineConfirmed.set(false);
        const hasNewInputs =
          !confirmation.review ||
          JSON.stringify(this.form.getRawValue()) !== JSON.stringify(confirmation.review.form) ||
          JSON.stringify(this.lineEditor()?.getDrafts() ?? this.purchaseLines()) !==
            JSON.stringify(confirmation.review.lines) ||
          JSON.stringify(this.costDrafts()) !== JSON.stringify(confirmation.review.costs) ||
          this.pendingDocuments().some(
            (document) => !confirmation.uploadedDocumentIds.includes(document.id),
          ) ||
          (this.sellerDialog()?.form.dirty ?? false) ||
          (this.sourceDialog()?.hasUnsavedChanges() ?? false) ||
          (this.costOverviewDialog()?.hasUnsavedChanges() ?? false) ||
          (this.lineEditor()?.hasUnsavedChanges() ?? false);
        this.pendingDocuments.update((documents) =>
          documents.filter((document) => !confirmation.uploadedDocumentIds.includes(document.id)),
        );
        if (confirmation.review)
          this.adoptPersistedLineIds(
            confirmation.purchase,
            confirmation.review.lines as readonly PurchaseLineDraft[],
          );
        if (!confirmation.documentsComplete) {
          this.errorMessage.set(
            'Der Einkauf wurde gespeichert. Prüfe die fehlgeschlagenen Belege und speichere deine Korrektur erneut.',
          );
          return;
        }
        if (confirmation.completion === 'newer_revision' || hasNewInputs) {
          void this.persistOfflineReview().catch((reason: unknown) =>
            this.errorMessage.set(purchaseActionError(reason).message),
          );
          this.errorMessage.set(null);
          this.toast.success(
            'Einkauf wurde gespeichert. Deine weiteren Änderungen bleiben in der Maske erhalten.',
          );
        } else {
          this.isSubmitting.set(true);
          if (confirmation.finalizeAfterSave) {
            void this.finalizePersistedDraft(confirmation.purchase);
            return;
          }
          void this.clearConfirmedBuffer().then(() => {
            this.completed.set(true);
            this.isSubmitting.set(false);
            this.created.emit(confirmation.purchase.id);
          });
        }
      });
    });
  }
  private async restoreEntry(
    editor: PurchaseLineEditorComponent,
    workspaceId: string,
  ): Promise<void> {
    const draftId = new URL(this.router.url, 'https://app.flipbase.de').searchParams.get(
      'localDraft',
    );
    if (this.offlineLoading()) return;
    if (
      this.purchase() ||
      (draftId ? this.loadedOfflineId === draftId : this.bufferWorkspaceId === workspaceId)
    ) {
      await this.restoreProductReturn(editor, workspaceId);
      return;
    }
    this.loadedOfflineId = draftId;
    this.bufferWorkspaceId = workspaceId;
    this.bufferEnabled = true;
    this.offlineLoading.set(true);
    try {
      if (draftId && !isOfflineIdentifier(draftId)) throw new Error('Ungültiger lokaler Entwurf.');
      const draft = draftId
        ? await this.injector.get(OfflinePurchaseTransferService).loadForReview(draftId)
        : await this.injector.get(PurchaseBufferService).restore();
      this.observingBuffer.set(true);
      if (!draft) {
        this.offlineLoading.set(false);
        await this.restoreProductReturn(editor, workspaceId);
        return;
      }
      if (this.workspace.currentWorkspace()?.id !== workspaceId)
        throw new Error('Das Konto hat sich geändert.');
      this.applyingOffline = true;
      this.offlineDraft.set(draft);
      this.requestId = draft.requestId;
      this.offlineConfirmed.set(Boolean(draft.purchaseId));
      if (draft.purchaseId) {
        const purchase = await this.purchaseService.getPurchaseById(draft.purchaseId);
        if (purchase) {
          this.persistedDraft.set(purchase);
          this.offlineConfirmed.set(false);
        }
      }
      this.restoreOfflineValues(draft, editor);
    } catch (reason) {
      this.errorMessage.set(
        reason instanceof Error
          ? reason.message
          : 'Der lokale Entwurf konnte nicht geladen werden.',
      );
      if (draftId) this.offlineConfirmed.set(true);
      else this.errorMessage.set(null);
    } finally {
      this.applyingOffline = false;
      this.offlineLoading.set(false);
    }
    await this.restoreProductReturn(editor, workspaceId);
  }
  private scheduleOfflineReview(): void {
    if (
      (!this.offlineDraft() && !this.bufferEnabled) ||
      this.applyingOffline ||
      this.offlineLoading() ||
      this.completed() ||
      (!this.form.dirty && !this.purchaseLines().length && !this.costDrafts().length)
    )
      return;
    this.localReview.schedule(
      () => this.persistOfflineReview(),
      (message) => this.errorMessage.set(message),
    );
  }
  private async persistOfflineReview(): Promise<void> {
    return this.localReview.persist(
      this.bufferEnabled,
      this.form.controls.purchase_date.value,
      (requestId) => {
        this.requestId = requestId;
      },
      () => ({
        form: this.form.getRawValue(),
        lines: this.lineEditor()?.getDrafts() ?? this.purchaseLines(),
        costs: this.costDrafts(),
        documents: this.pendingDocuments(),
      }),
    );
  }
  openProductCreation(initialProduct: BarcodeProductInfo | null): void {
    const workspaceId = this.workspace.currentWorkspace()?.id;
    const editor = this.lineEditor();
    if (!workspaceId || !editor) return;
    if (this.pendingDocuments().length && !this.offlineDraft() && !this.bufferEnabled) {
      this.errorMessage.set(
        'Bitte speichere den Einkauf vor dem Wechsel, damit angehängte Belege erhalten bleiben.',
      );
      return;
    }
    const draft = this.navigationDraft(editor, this.offlineDraft()?.draftId);
    if (this.offlineDraft() || this.bufferEnabled) {
      void this.persistOfflineReview().then(
        () =>
          this.navigateToCatalog(
            workspaceId,
            { ...draft, requestId: this.requestId, localDraftId: this.offlineDraft()?.draftId },
            initialProduct,
          ),
        (reason: unknown) =>
          this.errorMessage.set(
            reason instanceof Error
              ? reason.message
              : 'Der lokale Entwurf konnte nicht gesichert werden.',
          ),
      );
      return;
    }
    this.navigateToCatalog(workspaceId, draft, initialProduct);
  }
  private navigateToCatalog(
    workspaceId: string,
    draft: PurchaseNavigationDraft,
    initialProduct: BarcodeProductInfo | null,
  ): void {
    const token = this.productReturn.begin(this.router.url, workspaceId, draft);
    void this.router.navigate(['/catalog/new'], {
      queryParams: { purchaseReturn: token },
      state: { initialProduct },
    });
  }

  private async restoreProductReturn(
    editor: PurchaseLineEditorComponent,
    workspaceId: string,
  ): Promise<void> {
    const context = this.productReturn.consume(this.router.url, workspaceId);
    if (!context) return;
    const draft = context.draft as PurchaseNavigationDraft;
    if (isOfflineIdentifier(draft.requestId)) this.requestId = draft.requestId;
    this.restoreNavigationDraft(editor, draft);
    if (!context.createdProductId) return;
    await this.catalog.loadProducts(workspaceId);
    const product = this.catalog
      .products()
      .find((item) => item.id === context.createdProductId && item.workspace_id === workspaceId);
    if (product) editor.productCreated(product);
    else
      this.errorMessage.set(
        'Artikel wurde erstellt, konnte aber nicht geladen werden. Bitte füge ihn über die Artikelsuche hinzu.',
      );
  }

  resetToPurchase(vorhandener: Purchase): void {
    this.befuelltFuer = vorhandener.id;
    this.completed.set(false);
    this.persistedDraft.set(null);
    this.pendingDocuments.set([]);
    this.errorMessage.set(null);
    this.sellerDialogOpen.set(false);
    this.sourceDialogOpen.set(false);
    this.costDialogOpen.set(false);

    this.resetDraftValues(vorhandener);
  }

  async onSubmit(): Promise<void> {
    if (this.isSaving()) return;
    await this.persistPurchase(false);
  }

  hasUnsavedChanges(): boolean {
    if (this.completed?.()) return false;
    return (
      this.isSubmitting() ||
      (typeof this.sellerDialog === 'function' && (this.sellerDialog()?.form.dirty ?? false)) ||
      (this.sourceDialog()?.hasUnsavedChanges() ?? false) ||
      (this.costOverviewDialog()?.hasUnsavedChanges() ?? false) ||
      this.form.dirty ||
      this.pendingDocuments().length > 0 ||
      (typeof this.lineEditor === 'function' &&
        (this.lineEditor()?.hasUnsavedChanges() ?? false)) ||
      this.hasChangedLinesOrCosts()
    );
  }

  isSaving(): boolean {
    // Der lokale Puffer ist bereits über reviewQueue serialisiert. Ein normaler
    // Speicherklick reiht sich dahinter ein, statt währenddessen verloren zu gehen.
    return this.isSubmitting();
  }

  canSaveDraft(): boolean {
    return (
      this.form.valid &&
      this.areAdditionalCostsValid() &&
      !this.isSaving() &&
      !(this.offlineLoading?.() ?? false) &&
      !(this.offlineConfirmed?.() ?? false)
    );
  }
  async discardUnsubmittedBuffer(): Promise<void> {
    return this.localReview.discard();
  }

  openCostEditor(): void {
    this.initialCostDrafts.set(this.costDrafts());
    this.costDialogOpen.set(true);
  }

  onCostOverviewSaved(value: PurchaseCostOverviewValue): void {
    this.form.controls.discount_amount.setValue(value.discountAmount);
    this.form.controls.discount_amount.markAsDirty();
    this.costDrafts.set(value.costs);
    this.initialCostDrafts.set(value.costs);
    this.updateAdditionalCostsValidity();
    this.costDialogOpen.set(false);
  }

  async onFinalize(): Promise<void> {
    if (this.isSaving()) return;
    await this.persistPurchase(true);
  }

  private async persistPurchase(finalizeAfterSave: boolean): Promise<void> {
    if (finalizeAfterSave && navigator.onLine === false) {
      this.errorMessage.set(
        'Zum Abschließen der Erfassung brauchst du eine Internetverbindung. Deine Eingaben bleiben erhalten.',
      );
      return;
    }
    if (this.isSaving() || this.offlineLoading() || this.offlineConfirmed()) return;
    const purchaseLines = this.purchaseLines();
    if (finalizeAfterSave && purchaseLines.length === 0) {
      this.errorMessage.set('Bitte erfasse mindestens eine Einkaufsposition.');
      return;
    }
    if (this.form.invalid) return;
    const editor = this.lineEditor();
    if (editor?.lineRows.invalid) {
      this.errorMessage.set('Bitte prüfe die markierten Artikelangaben.');
      editor.focusFirstError();
      return;
    }
    if (!this.areAdditionalCostsValid()) {
      this.errorMessage.set(
        'Direkte Zusatzkosten benötigen eine gültige Zielposition, bevor du den Entwurf speichern kannst.',
      );
      return;
    }
    this.isSubmitting.set(true);
    this.errorMessage.set(null);

    const f = this.form.getRawValue();
    const vorhandener = this.persistedDraft() ?? this.purchase();
    const supplier = f.supplier_id
      ? this.suppliersService.suppliers().find((entry) => entry.id === f.supplier_id)
      : undefined;
    const payload = this.purchasePayload(vorhandener, supplier, (number) =>
      this.trackingService.autoDetectCarrier(number),
    );

    let speicherergebnis: { error: Error | null };
    let anlegeergebnis: CreatePurchaseResult | null = null;
    let aenderungsergebnis: Awaited<ReturnType<PurchaseService['updatePurchaseDraft']>> | null =
      null;
    try {
      if (vorhandener) {
        aenderungsergebnis = await this.purchaseService.updatePurchaseDraft(
          vorhandener.id,
          payload,
        );
        speicherergebnis = { error: aenderungsergebnis.error };
      } else {
        let useBuffer = Boolean(this.offlineDraft()) || this.bufferEnabled;
        if (useBuffer) {
          try {
            await this.persistOfflineReview();
          } catch (reason) {
            const draft = this.offlineDraft();
            const attempt = draft
              ? await this.injector.get(OfflinePurchaseTransferService).getAttempt(draft.draftId)
              : null;
            if (navigator.onLine === false || (attempt && attempt.state !== 'rejected'))
              throw reason;
            useBuffer = false;
            this.bufferEnabled = false;
          }
          payload.request_id = this.requestId;
        }
        if (useBuffer && this.offlineDraft()) {
          anlegeergebnis = await this.localReview.transfer(payload, this.pendingDocuments);
          if (
            anlegeergebnis.data &&
            this.injector.get(OfflinePurchaseTransferService).lastCompletion() === 'newer_revision'
          ) {
            this.offlineConfirmed.set(false);
            this.persistedDraft.set(anlegeergebnis.data);
            this.adoptPersistedLineIds(anlegeergebnis.data, purchaseLines);
            this.offlineDraft.update((current) =>
              current
                ? {
                    ...current,
                    purchaseId: anlegeergebnis?.data?.id ?? null,
                    state: 'review_required',
                  }
                : null,
            );
            this.errorMessage.set(
              'Einkauf wurde gespeichert. Deine weiteren Änderungen bleiben in der Maske erhalten.',
            );
            this.isSubmitting.set(false);
            return;
          }
        } else {
          anlegeergebnis = await this.purchaseService.createPurchase(payload);
          const bufferedDraft = this.offlineDraft();
          if (anlegeergebnis.data && bufferedDraft) {
            this.persistedDraft.set(anlegeergebnis.data);
            try {
              await this.injector
                .get(OfflinePurchaseDraftStore)
                .attachOnlinePurchase(bufferedDraft, anlegeergebnis.data.id);
            } catch {
              // Der bestätigte Online-Erfolg bleibt in der Maske erhalten, auch wenn der Gerätespeicher nicht schreiben kann.
            }
          }
        }
        speicherergebnis = { error: anlegeergebnis.error };
      }
    } catch (ursache: unknown) {
      const draft = this.offlineDraft();
      if (draft) {
        try {
          const attempt = await this.injector
            .get(OfflinePurchaseTransferService)
            .getAttempt(draft.draftId);
          if (attempt?.purchaseId) {
            const purchase = await this.purchaseService.getPurchaseById(attempt.purchaseId);
            if (purchase) {
              this.persistedDraft.set(purchase);
              this.offlineDraft.update((current) =>
                current ? { ...current, purchaseId: purchase.id } : null,
              );
              this.adoptPersistedLineIds(purchase, purchaseLines);
            }
          }
        } catch {
          // Ohne bestätigte Serverdaten bleibt der unveränderliche Versuch für die nächste Prüfung erhalten.
        }
      }
      speicherergebnis = { error: purchaseActionError(ursache) };
    }
    const { error } = speicherergebnis;

    if (anlegeergebnis?.status === 'partial') {
      this.isSubmitting.set(false);
      this.persistedDraft.set(anlegeergebnis.data);
      this.adoptPersistedLineIds(anlegeergebnis.data);
      if (!(await this.uploadPendingDocuments(anlegeergebnis.data.id))) return;
      const ungemeldeteProbleme = anlegeergebnis.problems.filter(
        (problem) => !problem.reportedBySyncStatus,
      );
      if (ungemeldeteProbleme.length > 0) {
        this.toast.warning(
          'Einkauf wurde angelegt, aber nicht vollständig.',
          ungemeldeteProbleme.map(beschreibePurchaseProblem).join('\n'),
        );
      }
      if (finalizeAfterSave) {
        this.errorMessage.set(
          'Der Entwurf wurde gespeichert, ist aber noch unvollständig und wurde nicht abgeschlossen.',
        );
        return;
      }
      this.completed?.set(true);
      this.created.emit(anlegeergebnis.data.id);
      this.closed.emit();
      return;
    }

    if (error) {
      this.isSubmitting.set(false);
      this.errorMessage.set(error.message);
      if (!anlegeergebnis?.reportedBySyncStatus) {
        this.meldeFehlerWennNichtSynchronisiert(
          vorhandener
            ? 'Einkauf konnte nicht gespeichert werden.'
            : 'Einkauf konnte nicht angelegt werden.',
          error,
        );
      }
    } else {
      const gespeicherterEntwurf = aenderungsergebnis?.data ?? anlegeergebnis?.data ?? vorhandener;
      if (!gespeicherterEntwurf) {
        this.isSubmitting.set(false);
        this.errorMessage.set('Der gespeicherte Einkauf wurde nicht zurückgegeben.');
        return;
      }
      this.persistedDraft.set(gespeicherterEntwurf);
      this.adoptPersistedLineIds(gespeicherterEntwurf, purchaseLines);
      this.capturePersistedBaseline();
      const uploadedDocumentIds = this.pendingDocuments().map((document) => document.id);
      if (!(await this.uploadPendingDocuments(gespeicherterEntwurf.id))) {
        this.isSubmitting.set(false);
        return;
      }
      if (finalizeAfterSave) {
        await this.finalizePersistedDraft(gespeicherterEntwurf);
        return;
      }
      this.isSubmitting.set(false);
      this.toast.success(vorhandener ? 'Einkauf wurde gespeichert.' : 'Einkauf wurde angelegt.');
      await this.clearConfirmedBuffer(gespeicherterEntwurf.id, uploadedDocumentIds);
      this.completed?.set(true);
      this.created.emit(gespeicherterEntwurf.id);
      this.closed.emit();
    }
  }

  private async uploadPendingDocuments(purchaseId: string): Promise<boolean> {
    const failures = await uploadPurchaseDocuments(
      purchaseId,
      this.pendingDocuments,
      this.offlineDraft,
      this.documentService,
    );
    if (!failures) return true;

    this.errorMessage.set(
      `Der Einkauf wurde gespeichert. ${failures === 1 ? 'Ein Beleg konnte' : `${failures} Belege konnten`} nicht hochgeladen werden.`,
    );
    this.toast.warning(
      'Einkauf gespeichert, Beleg-Upload unvollständig.',
      'Versuche die fehlgeschlagenen Belege erneut oder entferne sie.',
    );
    return false;
  }

  private async finalizePersistedDraft(purchase: Purchase): Promise<void> {
    this.isSubmitting.set(true);
    this.errorMessage.set(null);
    const result = await finalizePurchaseDraft(purchase, this.purchaseCostingService);
    this.isSubmitting.set(false);

    if (result.error) {
      this.errorMessage.set(result.error.message);
      this.meldeFehlerWennNichtSynchronisiert(
        'Erfassung konnte nicht abgeschlossen werden.',
        result.error,
      );
      return;
    }

    if (!result.data) {
      this.errorMessage.set('Die bestätigten Abschlussdaten fehlen. Bitte erneut versuchen.');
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
    this.persistedDraft.set(null);
    await this.clearConfirmedBuffer(
      purchase.id,
      this.offlineDraft()?.review?.documents?.map((document) => document.id) ?? [],
    );
    this.completed?.set(true);
    notifyPurchaseCompletion(this.toast, Boolean(selfReceiptResult.error), Boolean(refreshError));
    this.created.emit(purchase.id);
    this.closed.emit();
  }

  private async clearConfirmedBuffer(
    purchaseId?: string,
    uploadedDocumentIds?: readonly string[],
  ): Promise<void> {
    if (await this.localReview.clearConfirmed(purchaseId, uploadedDocumentIds))
      this.bufferEnabled = false;
  }

  private meldeFehlerWennNichtSynchronisiert(title: string, error: Error): void {
    if (!this.syncStatus.istZentralGemeldet(error)) this.toast.error(title, error.message);
  }
}
