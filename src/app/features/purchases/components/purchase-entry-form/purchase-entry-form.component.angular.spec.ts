import '@angular/compiler';
import { Component, NO_ERRORS_SCHEMA, output, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  ControlValueAccessor,
  FormControl,
  FormGroup,
  NG_VALUE_ACCESSOR,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { By } from '@angular/platform-browser';
import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Purchase, PurchaseType, Source } from '../../../../core/models/flipbase.models';
import type { PendingPurchaseDocument } from '../../../../core/models/purchase-document.models';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { SyncStatusService } from '../../../../core/services/sync-status.service';
import { InboundTrackingService } from '../../services/inbound-tracking.service';
import { PurchaseService } from '../../../../core/services/purchase.service';
import { SourcesService } from '../../../../core/services/sources.service';
import { SuppliersService } from '../../../../core/services/suppliers.service';
import { PurchaseCostingService } from '../../services/purchase-costing.service';
import { PurchaseDocumentService } from '../../services/purchase-document.service';
import { UnsavedEntryLockService } from '../../../../core/services/unsaved-entry-lock.service';
import { PurchaseCostDraft } from '../purchase-cost-editor/purchase-cost-editor.component';
import { PurchaseCostOverviewValue } from '../purchase-cost-editor/purchase-cost-adjustments';
import { PurchaseEntryFormComponent } from './purchase-entry-form.component';
import { OfflinePurchaseTransferService } from '../../services/offline-purchase-transfer.service';
import { OfflinePurchaseDraftStore } from '../../services/offline-purchase-draft.store';
import { PurchaseBufferService } from '../../services/purchase-buffer.service';
import type {
  OfflinePurchaseDraft,
  OfflinePurchaseReview,
} from '../../models/offline-purchase-draft.models';
import type { PurchaseLineDraft } from '../purchase-line-editor/purchase-line-editor.component';

class PurchaseEntrySelectStubComponent implements ControlValueAccessor {
  actionLabel = '';
  readonly action = output<void>();

  writeValue(_value: unknown): void {
    return undefined;
  }

  registerOnChange(_onChange: (value: unknown) => void): void {
    return undefined;
  }

  registerOnTouched(_onTouched: () => void): void {
    return undefined;
  }

  setDisabledState(_disabled: boolean): void {
    return undefined;
  }
}

class PurchaseEntryDateStubComponent implements ControlValueAccessor {
  writeValue(_value: unknown): void {
    return undefined;
  }

  registerOnChange(_onChange: (value: unknown) => void): void {
    return undefined;
  }

  registerOnTouched(_onTouched: () => void): void {
    return undefined;
  }

  setDisabledState(_disabled: boolean): void {
    return undefined;
  }
}

class PurchaseEntryTextFieldStubComponent implements ControlValueAccessor {
  writeValue(_value: unknown): void {
    return undefined;
  }

  registerOnChange(_onChange: (value: unknown) => void): void {
    return undefined;
  }

  registerOnTouched(_onTouched: () => void): void {
    return undefined;
  }

  setDisabledState(_disabled: boolean): void {
    return undefined;
  }
}

class PurchaseSourceDialogStubComponent {
  readonly closed = output<void>();
  readonly created = output<Source>();

  hasUnsavedChanges(): boolean {
    return false;
  }
}

Component({
  selector: 'app-custom-select',
  inputs: ['actionLabel'],
  outputs: ['action'],
  template:
    '<button type="button" [attr.data-custom-select-action]="actionLabel" (click)="action.emit()">{{ actionLabel }}</button>',
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: PurchaseEntrySelectStubComponent,
      multi: true,
    },
  ],
})(PurchaseEntrySelectStubComponent);

Component({
  selector: 'app-date-picker',
  template: '',
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: PurchaseEntryDateStubComponent,
      multi: true,
    },
  ],
})(PurchaseEntryDateStubComponent);

Component({
  selector: 'app-text-field',
  template: '',
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: PurchaseEntryTextFieldStubComponent,
      multi: true,
    },
  ],
})(PurchaseEntryTextFieldStubComponent);

Component({
  selector: 'app-purchase-source-dialog',
  outputs: ['closed', 'created'],
  template: '',
})(PurchaseSourceDialogStubComponent);

class RenderedPurchaseEntryFormComponent {
  readonly isSubmitting = signal(false);
  readonly offlineLoading = signal(false);
  readonly offlineDraft = signal(null);
  readonly offlineConfirmed = signal(false);
  readonly offlineRetryAvailable = signal(false);
  readonly offlineSaving = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly form = new FormGroup({
    receipt_mode: new FormControl<'external' | 'self'>('external', { nonNullable: true }),
    seller_name: new FormControl('', { nonNullable: true }),
    type: new FormControl<PurchaseType>('single', { nonNullable: true }),
    source_id: new FormControl<string | null>(null),
    supplier_id: new FormControl<string | null>(null),
    purchase_date: new FormControl('2026-08-24', { nonNullable: true }),
    supplier_reference: new FormControl('', { nonNullable: true }),
    notes: new FormControl('', { nonNullable: true }),
  });
  readonly supplierOptions = signal([]);
  readonly sourceOptions = signal([]);
  readonly pricingMode = signal<'individual' | 'total'>('individual');
  readonly purchaseLines = signal([]);
  readonly purchaseBasePrice = signal<number | null>(null);
  readonly orderedItemCount = signal(0);
  readonly discountAmount = signal(0);
  readonly costDrafts = signal([]);
  readonly totalCosts = signal<number | null>(null);
  readonly persistedDraft = signal<Purchase | null>(null);
  readonly purchase = signal<Purchase | null>(null);
  readonly pendingDocuments = signal<readonly PendingPurchaseDocument[]>([]);
  readonly sellerDialogOpen = signal(false);
  readonly sourceDialogOpen = signal(false);
  readonly costDialogOpen = signal(false);
  readonly initialCostDrafts = signal([]);
  readonly purchaseLineOptions = signal([]);

  onSellerCreated(): void {
    return undefined;
  }

  setReceiptMode(mode: 'external' | 'self'): void {
    this.form.controls.receipt_mode.setValue(mode);
  }

  onSourceCreated(source: Source): void {
    PurchaseEntryFormComponent.prototype.onSourceCreated.call(
      this as unknown as PurchaseEntryFormComponent,
      source,
    );
  }

  onPurchaseLinesChanged(): void {
    return undefined;
  }

  openCostEditor(): void {
    return undefined;
  }

  onCostOverviewSaved(): void {
    return undefined;
  }
}

Component({
  selector: 'app-rendered-purchase-entry-form',
  imports: [
    ReactiveFormsModule,
    PurchaseEntrySelectStubComponent,
    PurchaseEntryDateStubComponent,
    PurchaseEntryTextFieldStubComponent,
    PurchaseSourceDialogStubComponent,
  ],
  schemas: [NO_ERRORS_SCHEMA],
  template: readFileSync(
    'src/app/features/purchases/components/purchase-entry-form/purchase-entry-form.component.html',
    'utf8',
  ),
})(RenderedPurchaseEntryFormComponent);

beforeAll(() => TestBed.resetTestingModule());

const purchaseFixture: Purchase = {
  id: 'purchase-1',
  workspace_id: 'workspace-1',
  type: 'single',
  title: 'Konsole',
  purchase_date: '2026-08-24',
  purchase_price: 50,
  shipping_cost: 0,
  source_id: null,
  supplier_id: 'supplier-nord',
  cost_allocation_mode: 'even',
  created_at: '2026-08-24T10:00:00.000Z',
};

interface CreateProblem {
  readonly kind: 'additional_costs' | 'inventory_item' | 'activity_log';
  readonly error: Error;
  readonly reportedBySyncStatus: boolean;
}

interface CreateResponse {
  readonly status: 'success' | 'partial' | 'failed';
  readonly data: Purchase | null;
  readonly error: Error | null;
  readonly reportedBySyncStatus: boolean;
  readonly problems: readonly CreateProblem[];
}

function createComponent(existingPurchase: Purchase | null = null) {
  const toast = new ToastService();
  const syncStatus = new SyncStatusService();
  const created = { emit: vi.fn() };
  const closed = { emit: vi.fn() };
  const purchaseService = {
    createPurchase: vi.fn(async (): Promise<CreateResponse> => ({
      status: 'success',
      data: purchaseFixture,
      error: null,
      reportedBySyncStatus: false,
      problems: [],
    })),
    updatePurchase: vi.fn(async (): Promise<{ error: Error | null }> => ({ error: null })),
    replaceAdditionalCosts: vi.fn(async (): Promise<{ error: Error | null }> => ({ error: null })),
    updatePurchaseDraft: vi.fn(async () => ({
      data: purchaseFixture,
      error: null,
      reportedBySyncStatus: false,
    })),
    refreshAfterCostingChange: vi.fn(async () => undefined),
  };
  const purchaseCostingService = {
    finalizePurchase: vi.fn(
      async (): Promise<{
        data: {
          purchaseId: string;
          totalPurchaseCost: number;
          allocatedTotalCost: number;
          entryStatus: 'finalized';
          eventId: string;
        } | null;
        error: Error | null;
        reportedBySyncStatus: boolean;
      }> => ({
        data: {
          purchaseId: purchaseFixture.id,
          totalPurchaseCost: 50,
          allocatedTotalCost: 50,
          entryStatus: 'finalized' as const,
          eventId: 'event-1',
        },
        error: null,
        reportedBySyncStatus: false,
      }),
    ),
  };
  const documentService = {
    upload: vi.fn(async (): Promise<{ data: null; error: Error | null }> => ({
      data: null,
      error: null,
    })),
  };
  const selfReceipts = {
    ensureForFinalizedPurchase: vi.fn(async (): Promise<{ error: Error | null }> => ({
      error: null,
    })),
  };
  const sourcesService = {
    createSource: vi.fn(
      async (): Promise<{ data: { id: string } | null; error: Error | null }> => ({
        data: { id: 'source-1' },
        error: null,
      }),
    ),
  };
  const suppliersService = {
    suppliers: signal([
      {
        id: 'supplier-nord',
        workspace_id: 'workspace-1',
        name: 'Großhandel Nord',
        seller_type: 'business' as const,
        street: 'Hafenstraße 1',
        postal_code: '20457',
        city: 'Hamburg',
        country_code: 'DE',
        email: 'einkauf@nord.example',
      },
    ]),
    createSupplier: vi.fn(
      async (): Promise<{ data: { id: string } | null; error: Error | null }> => ({
        data: { id: 'supplier-1' },
        error: null,
      }),
    ),
  };
  const component = Object.create(
    PurchaseEntryFormComponent.prototype,
  ) as PurchaseEntryFormComponent;

  Object.assign(component, {
    purchase: () => existingPurchase,
    requestId: 'test-request-id',
    purchaseService,
    purchaseCostingService,
    documentService,
    selfReceipts,
    sourcesService,
    suppliersService,
    trackingService: { autoDetectCarrier: vi.fn(() => 'dhl') },
    toast,
    syncStatus,
    created,
    closed,
    isSubmitting: signal(false),
    offlineDraft: signal(null),
    offlineLoading: signal(false),
    offlineSaving: signal(false),
    offlineConfirmed: signal(false),
    offlineRetryAvailable: signal(false),
    errorMessage: signal<string | null>(null),
    persistedDraft: signal<Purchase | null>(null),
    pendingDocuments: signal<readonly PendingPurchaseDocument[]>([]),
    packagePriceDialogOpen: signal(false),
    confirmedPackageFingerprint: signal<string | null>(null),
    packagePriceStale: signal(false),
    completed: signal(false),
    sellerDialogOpen: signal(false),
    sellerAddressExpanded: signal(false),
    lineEditor: () => undefined,
    costOverviewDialog: () => undefined,
    sourceDialogOpen: signal(false),
    sourceDialog: () => undefined,
    costDialogOpen: signal(false),
    costDrafts: signal<readonly PurchaseCostDraft[]>([]),
    initialCostDrafts: signal<readonly PurchaseCostDraft[]>([]),
    areAdditionalCostsValid: signal(true),
    purchaseBasePrice: signal<number | null>(50),
    purchaseLines: signal([]),
    hasPackages: () => component.purchaseLines().some((line) => line.isPackage),
    baselinePurchaseLines: signal([]),
    baselineCostDrafts: signal([]),
    form: new FormGroup({
      receipt_mode: new FormControl<'external' | 'self'>('external', { nonNullable: true }),
      seller_name: new FormControl('', { nonNullable: true }),
      type: new FormControl<PurchaseType>('single', { nonNullable: true }),
      content_status: new FormControl('known', { nonNullable: true }),
      pricing_mode: new FormControl('individual', { nonNullable: true }),
      supplier_reference: new FormControl('', { nonNullable: true }),
      discount_amount: new FormControl(0, { nonNullable: true }),
      title: new FormControl('Konsole', {
        nonNullable: true,
        validators: [Validators.required, Validators.minLength(2)],
      }),
      source_id: new FormControl<string | null>(null),
      supplier_id: new FormControl<string | null>('supplier-nord', {
        validators: [Validators.required],
      }),
      purchase_date: new FormControl('2026-08-24', {
        nonNullable: true,
        validators: [Validators.required],
      }),
      purchase_price: new FormControl<number | null>(50, {
        validators: [Validators.min(0)],
      }),
      tracking_number: new FormControl('', { nonNullable: true }),
      tracking_carrier: new FormControl<'dhl' | null>(null),
      notes: new FormControl('', { nonNullable: true }),
      single_item_condition: new FormControl<'used'>('used', { nonNullable: true }),
      single_item_expected_value: new FormControl<number | null>(null),
    }),
  });

  return {
    component,
    toast,
    syncStatus,
    created,
    closed,
    purchaseService,
    purchaseCostingService,
    documentService,
    selfReceipts,
    sourcesService,
    suppliersService,
  };
}

function pendingDocument(name: string): PendingPurchaseDocument {
  return {
    id: `pending-${name}`,
    file: new File(['pdf'], name, { type: 'application/pdf' }),
    documentType: 'invoice',
    status: 'pending',
    error: null,
  };
}

describe('normal purchase entry buffer recovery', () => {
  function bufferedComponent() {
    const setup = createComponent();
    const draft: OfflinePurchaseDraft = {
      schemaVersion: 1,
      draftId: 'draft-a',
      requestId: 'request-buffer',
      userId: 'user-a',
      workspaceId: 'workspace-1',
      revision: 2,
      updatedAt: '2026-10-13T10:00:00Z',
      content: { draftName: '', purchaseDate: '2026-10-13', sellerNote: '', notes: '', lines: [] },
      state: 'local',
      purchaseId: null,
      review: null,
    };
    const transfer = {
      getAttempt: vi.fn(async (): Promise<{ state: string; purchaseId?: string } | null> => null),
      queue: vi.fn(async () => undefined),
      transfer: vi.fn(async () => ({
        status: 'success',
        data: purchaseFixture,
        error: null,
        reportedBySyncStatus: false,
        problems: [],
      })),
      lastCompletion: () => 'transferred',
    };
    const store = {
      remove: vi.fn(async (_draftId: string, _revision?: number) => undefined),
      attachOnlinePurchase: vi.fn(
        async (
          _draft: OfflinePurchaseDraft,
          _purchaseId: string,
          _documentIds?: readonly string[],
        ) => undefined,
      ),
    };
    const persistReview = vi.fn(async () => undefined);
    Object.assign(setup.component, {
      bufferEnabled: true,
      reviewQueue: Promise.resolve(),
      persistOfflineReview: persistReview,
      injector: {
        get: (token: unknown) =>
          token === OfflinePurchaseTransferService
            ? transfer
            : token === OfflinePurchaseDraftStore
              ? store
              : token === PurchaseBufferService
                ? {
                    removeConfirmed: async (draft: OfflinePurchaseDraft) =>
                      store.remove(draft.draftId, draft.revision),
                  }
                : undefined,
      },
    });
    setup.component.offlineDraft.set(draft);
    return { ...setup, draft, transfer, store, persistReview };
  }

  afterEach(() => vi.restoreAllMocks());

  it('keeps explicit save available during local buffering and serializes the transfer', async () => {
    const state = bufferedComponent();
    let releaseReview: () => void = () => undefined;
    const reviewGate = new Promise<void>((resolve) => {
      releaseReview = resolve;
    });
    const saveReview = vi.fn(async (draft: OfflinePurchaseDraft, review: OfflinePurchaseReview) => {
      await reviewGate;
      return { ...draft, review, revision: draft.revision + 1 };
    });
    Object.assign(state.transfer, { saveReview });
    const internal = state.component as unknown as { persistOfflineReview(): Promise<void> };
    internal.persistOfflineReview = (
      PurchaseEntryFormComponent.prototype as unknown as { persistOfflineReview(): Promise<void> }
    ).persistOfflineReview;
    const backgroundSave = internal.persistOfflineReview();
    let explicitSave: Promise<void> | undefined;
    try {
      await vi.waitFor(() => expect(state.component.offlineSaving()).toBe(true));
      expect(state.component.canSaveDraft()).toBe(true);
      explicitSave = state.component.onSubmit();
      expect(state.component.isSubmitting()).toBe(true);
      expect(state.component.canSaveDraft()).toBe(false);
      await state.component.onSubmit();
      expect(state.transfer.queue).not.toHaveBeenCalled();
      expect(saveReview).toHaveBeenCalledOnce();
      releaseReview();
      await Promise.all([backgroundSave, explicitSave]);
      expect(state.transfer.queue).toHaveBeenCalledOnce();
      expect(state.transfer.transfer).toHaveBeenCalledOnce();
      expect(state.purchaseService.createPurchase).not.toHaveBeenCalled();
    } finally {
      releaseReview();
      await backgroundSave;
      await explicitSave;
    }
  });

  it('does not queue or create when finalizing offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const state = bufferedComponent();
    await state.component.onFinalize();
    expect(state.transfer.queue).not.toHaveBeenCalled();
    expect(state.purchaseService.createPurchase).not.toHaveBeenCalled();
    expect(state.purchaseCostingService.finalizePurchase).not.toHaveBeenCalled();
    expect(state.component.errorMessage()).toContain('Internetverbindung');
  });

  it('saves online with the same request ID when an unsubmitted buffer exceeds capacity', async () => {
    const state = bufferedComponent();
    state.persistReview.mockRejectedValue(new Error('capacity exhausted'));
    await state.component.onSubmit();
    expect(state.transfer.queue).not.toHaveBeenCalled();
    expect(state.purchaseService.createPurchase).toHaveBeenCalledOnce();
    expect(state.purchaseService.createPurchase).toHaveBeenCalledWith(
      expect.objectContaining({ request_id: 'test-request-id' }),
    );
    expect(state.store.remove).toHaveBeenCalledWith(state.draft.draftId, state.draft.revision);
    expect(state.store.attachOnlinePurchase).toHaveBeenCalledWith(
      state.draft,
      purchaseFixture.id,
      [],
    );
  });

  it('never bypasses an unknown submitted request after a buffer capacity error', async () => {
    const state = bufferedComponent();
    state.transfer.getAttempt.mockResolvedValue({ state: 'outcome_unknown' });
    state.persistReview.mockRejectedValue(new Error('capacity exhausted'));
    await state.component.onSubmit();
    expect(state.purchaseService.createPurchase).not.toHaveBeenCalled();
    expect(state.transfer.queue).not.toHaveBeenCalled();
    expect(state.component.errorMessage()).toContain('capacity exhausted');
  });

  it.each([null, 'rejected', 'outcome_unknown'])(
    'discards only unsubmitted or rejected inputs (%s)',
    async (attemptState) => {
      const state = bufferedComponent();
      state.transfer.getAttempt.mockResolvedValue(attemptState ? { state: attemptState } : null);
      await state.component.discardUnsubmittedBuffer();
      expect(state.store.remove).toHaveBeenCalledTimes(attemptState === 'outcome_unknown' ? 0 : 1);
    },
  );

  it('adopts a confirmed purchase after document failure and updates it on the next normal save', async () => {
    const state = bufferedComponent();
    state.transfer.getAttempt.mockResolvedValue({
      state: 'confirmed',
      purchaseId: purchaseFixture.id,
    });
    state.transfer.transfer.mockRejectedValue(new Error('document forbidden'));
    Object.assign(state.purchaseService, { getPurchaseById: vi.fn(async () => purchaseFixture) });
    state.component.pendingDocuments.set([pendingDocument('invoice.pdf')]);
    await state.component.onSubmit();
    expect(state.component.persistedDraft()?.id).toBe(purchaseFixture.id);
    expect(state.created.emit).not.toHaveBeenCalled();
    state.component.form.controls.notes.setValue('Corrected document');
    await state.component.onSubmit();
    expect(state.purchaseService.updatePurchaseDraft).toHaveBeenCalledOnce();
    expect(state.transfer.queue).toHaveBeenCalledTimes(1);
    expect(state.documentService.upload).toHaveBeenCalledOnce();
    expect(state.created.emit).toHaveBeenCalledWith(purchaseFixture.id);
  });

  it('maps submitted lines once while retaining reordered, changed and newly added rows', () => {
    const state = bufferedComponent();
    const original: PurchaseLineDraft = {
      draftId: 'original',
      catalogProductId: null,
      titleSnapshot: 'Original',
      ean: null,
      lineKind: 'individual',
      orderedQuantity: 1,
      condition: 'used',
      priceMode: 'priced',
      unitPurchasePrice: 10,
      lineTotal: 10,
      estimatedMarketValue: null,
    };
    const second = { ...original, draftId: 'second', titleSnapshot: 'Second' };
    const newLine = { ...original, draftId: 'new', titleSnapshot: 'New' };
    state.component.purchaseLines.set([
      second,
      newLine,
      { ...original, titleSnapshot: 'Changed after save' },
    ]);
    const rebaseDraftIds = vi.fn();
    Object.assign(state.component, { lineEditor: () => ({ rebaseDraftIds }) });
    const purchase = {
      ...purchaseFixture,
      purchase_lines: [second, original].map((line) => ({
        id: `server-${line.draftId}`,
        catalog_product_id: null,
        title_snapshot: line.titleSnapshot,
        ean_snapshot: null,
        line_kind: line.lineKind,
        ordered_quantity: 1,
        unit_purchase_price: 10,
        line_total: 10,
        condition_snapshot: 'used',
        price_mode: 'priced',
        is_package: false,
      })),
    } as unknown as Purchase;
    const component = state.component as unknown as {
      adoptPersistedLineIds(purchase: Purchase, submitted: readonly PurchaseLineDraft[]): void;
    };
    component.adoptPersistedLineIds(purchase, [original, second]);
    expect(
      state.component.purchaseLines().map((line) => [line.draftId, line.titleSnapshot]),
    ).toEqual([
      ['server-second', 'Second'],
      ['new', 'New'],
      ['server-original', 'Changed after save'],
    ]);
    expect(rebaseDraftIds).toHaveBeenCalledOnce();
  });
});

function renderPurchaseEntryForm() {
  TestBed.configureTestingModule({
    imports: [RenderedPurchaseEntryFormComponent],
    providers: [
      { provide: PurchaseService, useValue: {} },
      { provide: SourcesService, useValue: { sources: signal([]) } },
      { provide: SuppliersService, useValue: { suppliers: signal([]) } },
      { provide: InboundTrackingService, useValue: { carrierOptions: [] } },
      { provide: PurchaseCostingService, useValue: {} },
      { provide: PurchaseDocumentService, useValue: {} },
      { provide: UnsavedEntryLockService, useValue: { acquire: () => () => undefined } },
      ToastService,
      SyncStatusService,
    ],
  });
  const fixture = TestBed.createComponent(RenderedPurchaseEntryFormComponent);
  fixture.detectChanges();
  return fixture;
}

describe('PurchaseEntryFormComponent – zentrale Aktionsmeldungen', () => {
  it('öffnet die volle Artikelseite mit gesichertem Einkaufsentwurf', () => {
    const { component } = createComponent();
    const navigate = vi.fn();
    const begin = vi.fn(() => 'return-token');
    const lines = [{ titleSnapshot: 'Bestehender Artikel', draftId: 'line-1' }];
    Object.assign(component, {
      router: { url: '/purchases/new', navigate },
      workspace: { currentWorkspace: () => ({ id: 'workspace-1' }) },
      productReturn: { begin },
      lineEditor: () => ({ getDrafts: () => lines }),
    });
    component.form.controls.notes.setValue('Bitte Lieferung prüfen');

    component.openProductCreation(null);

    expect(begin).toHaveBeenCalledWith(
      '/purchases/new',
      'workspace-1',
      expect.objectContaining({
        form: expect.objectContaining({ notes: 'Bitte Lieferung prüfen' }),
        lines,
      }),
    );
    expect(navigate).toHaveBeenCalledWith(['/catalog/new'], {
      queryParams: { purchaseReturn: 'return-token' },
      state: { initialProduct: null },
    });
  });

  it('stellt den Entwurf wieder her und fügt den erstellten Artikel einmal hinzu', async () => {
    const { component } = createComponent();
    const draft = {
      form: { ...component.form.getRawValue(), notes: 'Entwurf mit Karton' },
      lines: [],
      costs: [],
      formDirty: true,
    };
    const product = { id: 'product-1', workspace_id: 'workspace-1', title: 'Neuer Schuh' };
    const consume = vi.fn().mockReturnValueOnce({ draft, createdProductId: product.id });
    const editor = { resetToLines: vi.fn(), productCreated: vi.fn() };
    Object.assign(component, {
      router: { url: '/purchases/new' },
      productReturn: { consume },
      catalog: { loadProducts: vi.fn(async () => undefined), products: () => [product] },
    });

    await (
      component as unknown as {
        restoreProductReturn(editor: unknown, workspaceId: string): Promise<void>;
      }
    ).restoreProductReturn(editor, 'workspace-1');

    expect(component.form.controls.notes.value).toBe('Entwurf mit Karton');
    expect(component.form.dirty).toBe(true);
    expect(editor.resetToLines).toHaveBeenCalledWith([]);
    expect(editor.productCreated).toHaveBeenCalledExactlyOnceWith(product);
    expect(consume).toHaveBeenCalledWith('/purchases/new', 'workspace-1');
  });

  it('kann einen wiederhergestellten Eigenbeleg ohne Verkäufer speichern', async () => {
    const { component } = createComponent();
    const draft = {
      form: { ...component.form.getRawValue(), receipt_mode: 'self', supplier_id: null },
      lines: [],
      costs: [],
      formDirty: true,
    };
    const editor = { resetToLines: vi.fn() };
    Object.assign(component, {
      router: { url: '/purchases/new' },
      productReturn: {
        consume: vi.fn().mockReturnValueOnce({ draft, createdProductId: null }),
      },
    });

    await (
      component as unknown as {
        restoreProductReturn(editor: unknown, workspaceId: string): Promise<void>;
      }
    ).restoreProductReturn(editor, 'workspace-1');

    expect(component.form.controls.supplier_id.hasError('required')).toBe(false);
    expect(component.canSaveDraft()).toBe(true);
  });

  it('wechselt ohne Pflichtverkäufer zum Eigenbeleg und stellt die Verkäuferpflicht wieder her', () => {
    const { component } = createComponent();

    component.setReceiptMode('self');
    expect(component.form.controls.supplier_id.value).toBeNull();
    expect(component.form.controls.supplier_id.hasError('required')).toBe(false);
    expect(component.form.valid).toBe(true);

    component.form.controls.seller_name.setValue('@vintage_user');
    component.setReceiptMode('external');
    expect(component.form.controls.seller_name.value).toBe('');
    expect(component.form.controls.supplier_id.hasError('required')).toBe(true);
  });

  it('speichert einen Eigenbeleg-Einkauf ohne Verkäuferstammsatz', async () => {
    const { component, purchaseService } = createComponent();
    component.setReceiptMode('self');
    component.form.controls.seller_name.setValue('@vintage_user');

    await component.onSubmit();

    expect(purchaseService.createPurchase).toHaveBeenCalledWith(
      expect.objectContaining({
        receipt_mode: 'self',
        supplier_id: null,
        seller_name: '@vintage_user',
        seller_street: null,
      }),
    );
  });

  it('bewahrt den Verkäufer-Snapshot eines bestehenden Entwurfs bei archiviertem Verkäufer', async () => {
    const existingPurchase: Purchase = {
      ...purchaseFixture,
      supplier_id: 'archived-supplier',
      seller_type: 'private',
      seller_name: 'Bekannte Verkäuferin',
      seller_city: 'Berlin',
    };
    const { component, purchaseService } = createComponent(existingPurchase);
    component.form.controls.supplier_id.setValue('archived-supplier');

    await component.onSubmit();

    expect(purchaseService.updatePurchaseDraft).toHaveBeenCalledWith(
      existingPurchase.id,
      expect.objectContaining({
        seller_type: 'private',
        seller_name: 'Bekannte Verkäuferin',
        seller_city: 'Berlin',
      }),
    );
  });

  it('zeigt die Belegkachel in der rechten Spalte nach ergänzenden Detailkarten', () => {
    const template = readFileSync(
      'src/app/features/purchases/components/purchase-entry-form/purchase-entry-form.component.html',
      'utf8',
    );
    const sidebar = template.indexOf('data-testid="purchase-entry-sidebar"');
    const extras = template.indexOf('data-testid="purchase-entry-sidebar-extra"', sidebar);
    const documents = template.indexOf('<app-purchase-documents-card', sidebar);

    expect(extras).toBeGreaterThan(sidebar);
    expect(documents).toBeGreaterThan(extras);
    expect(template).toContain('[(pendingDocuments)]="pendingDocuments"');
  });

  it('lädt vorgemerkte Belege erst nach erfolgreicher Einkaufserstellung hoch', async () => {
    const { component, purchaseService, documentService } = createComponent();
    component.pendingDocuments.set([pendingDocument('rechnung.pdf')]);

    await component.onSubmit();

    expect(purchaseService.createPurchase).toHaveBeenCalledBefore(documentService.upload);
    expect(documentService.upload).toHaveBeenCalledWith(
      purchaseFixture.id,
      expect.objectContaining({ name: 'rechnung.pdf' }),
      'invoice',
    );
    expect(component.pendingDocuments()).toEqual([]);
  });

  it('behält nur fehlgeschlagene Belege für einen erneuten Versuch', async () => {
    const { component, documentService, created, closed } = createComponent();
    documentService.upload
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: null, error: new Error('Upload fehlgeschlagen') });
    component.pendingDocuments.set([
      pendingDocument('rechnung.pdf'),
      pendingDocument('quittung.pdf'),
    ]);

    await component.onSubmit();

    expect(component.pendingDocuments()).toEqual([
      expect.objectContaining({
        file: expect.objectContaining({ name: 'quittung.pdf' }),
        status: 'error',
        error: 'Upload fehlgeschlagen',
      }),
    ]);
    expect(component.persistedDraft()?.id).toBe(purchaseFixture.id);
    expect(created.emit).not.toHaveBeenCalled();
    expect(closed.emit).not.toHaveBeenCalled();
  });

  it('setzt nach dem Speichern dieselbe Maske zurück und erkennt neue Änderungen', async () => {
    const { component } = createComponent(purchaseFixture);
    const resetToLines = vi.fn();
    Object.assign(component, {
      lineEditor: () => ({
        lineRows: { invalid: false },
        resetToLines,
        isSavingProduct: () => false,
        hasUnsavedChanges: () => false,
      }),
    });
    await component.onSubmit();
    component.form.controls.title.setValue('Verworfene Änderung');
    component.form.markAsDirty();
    component.errorMessage.set('Alter Fehler');

    component.resetToPurchase({
      ...purchaseFixture,
      title: 'Gespeicherter Einkauf',
      purchase_price: 80,
    });

    expect(component.form.controls.title.value).toBe('Gespeicherter Einkauf');
    expect(component.form.controls.purchase_price.value).toBe(80);
    expect(component.form.pristine).toBe(true);
    expect(component.errorMessage()).toBeNull();
    expect(resetToLines).toHaveBeenCalledWith([]);
    expect(component.hasUnsavedChanges()).toBe(false);
    component.form.controls.title.setValue('Neue Änderung');
    component.form.markAsDirty();
    expect(component.hasUnsavedChanges()).toBe(true);
  });

  it('stellt beim Wiederöffnen den Warenwert aus allen vorhandenen Positionen wieder her', () => {
    const existingPurchase: Purchase = {
      ...purchaseFixture,
      entry_status: 'capturing',
      pricing_mode: 'individual',
      purchase_price: null,
      purchase_lines: [
        {
          id: 'line-received',
          workspace_id: purchaseFixture.workspace_id,
          purchase_id: purchaseFixture.id,
          catalog_product_id: 'product-1',
          title_snapshot: 'Bereits erfasster Artikel',
          line_kind: 'quantity',
          ordered_quantity: 2,
          received_quantity: 2,
          price_mode: 'priced',
          unit_purchase_price: 25,
          line_total: 50,
          condition_snapshot: 'used',
          estimated_market_value: null,
        },
      ],
    };
    const { component } = createComponent(existingPurchase);

    component.resetToPurchase(existingPurchase);

    expect(component.form.controls.purchase_price.value).toBe(50);
    expect(component.purchaseBasePrice()).toBe(50);
    expect(component.purchaseLines()).toEqual([
      expect.objectContaining({
        titleSnapshot: 'Bereits erfasster Artikel',
        lineTotal: 50,
        structuralLocked: true,
      }),
    ]);
    expect(component.form.controls.purchase_price.disabled).toBe(true);
  });

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('zeigt den einfachen Einkaufskopf ohne Verkäuferdetails und Mystery-Aktionen', () => {
    const template = readFileSync(
      'src/app/features/purchases/components/purchase-entry-form/purchase-entry-form.component.html',
      'utf8',
    );

    expect(template).not.toContain('Plattform / Bezugsquelle');
    expect(template).not.toContain('Noch nicht vollständig bekannt');
    expect(template).not.toContain('Beleg / Angebotslink');
    expect(template).not.toContain('formControlName="title"');
    expect(template).not.toContain('formControlName="seller_marketplace_username"');
    expect(template).not.toContain('formControlName="seller_type"');
    expect(template).toContain('formControlName="seller_name"');
    expect(template).toContain('Eigenbeleg');
    expect(template).not.toContain('data-seller-address');
    expect(template).not.toContain('formControlName="external_order_id"');
    expect(template).not.toContain('formControlName="original_url"');
    expect(template).not.toContain('Interne Notiz');
    expect(template).not.toContain('Referenz des Verkäufers');
    expect(template).toContain('actionLabel="Verkäufer erstellen"');
    expect(template).not.toContain('Paketpreis verteilen');
    expect(template).not.toContain('(optional)');
    expect(template).toContain('formControlName="notes"');
    expect(template.indexOf('title="Einkaufsdetails"')).toBeLessThan(
      template.indexOf('formControlName="purchase_date"'),
    );
    expect(template.indexOf('formControlName="purchase_date"')).toBeLessThan(
      template.indexOf('formControlName="supplier_reference"'),
    );
  });

  it('öffnet den Bezugsquellendialog und übernimmt dessen Ereignis über die Template-Bindung', () => {
    const fixture = renderPurchaseEntryForm();
    const host = fixture.nativeElement as HTMLElement;
    const sourceSelect = fixture.debugElement
      .queryAll(By.directive(PurchaseEntrySelectStubComponent))
      .find(
        (debugElement) =>
          (debugElement.componentInstance as PurchaseEntrySelectStubComponent).actionLabel ===
          'Bezugsquelle erstellen',
      );
    const sourceAction = (
      sourceSelect?.nativeElement as HTMLElement | undefined
    )?.querySelector<HTMLButtonElement>('button');

    expect(sourceSelect).toBeDefined();
    expect(sourceAction).not.toBeNull();
    expect(host.querySelector('app-purchase-source-dialog')).toBeNull();
    expect(host.querySelector('#new-purchase-source')).toBeNull();

    sourceAction?.click();
    fixture.detectChanges();

    const dialog = fixture.debugElement.query(By.directive(PurchaseSourceDialogStubComponent));
    expect(dialog).not.toBeNull();

    (dialog.componentInstance as PurchaseSourceDialogStubComponent).created.emit({
      id: 'source-1',
      workspace_id: 'workspace-1',
      name: 'Flohmarkt Berlin',
    });
    fixture.detectChanges();

    expect(fixture.componentInstance.form.controls.source_id.value).toBe('source-1');
    expect(fixture.componentInstance.form.dirty).toBe(true);
    expect(fixture.componentInstance.sourceDialogOpen()).toBe(false);
    expect(host.querySelector('app-purchase-source-dialog')).toBeNull();
    expect(host.querySelector('#new-purchase-source')).toBeNull();
  });

  it('aktualisiert den Warenwert unmittelbar aus den Positionen', () => {
    const { component } = createComponent();
    component.purchaseBasePrice.set(null);

    component.onPurchaseLinesChanged([
      {
        catalogProductId: 'product-1',
        titleSnapshot: 'Schuhe',
        lineKind: 'quantity',
        orderedQuantity: 2,
        condition: 'used',
        priceMode: 'priced',
        unitPurchasePrice: 12.5,
        lineTotal: 25,
        estimatedMarketValue: null,
      },
    ]);

    expect(component.purchaseBasePrice()).toBe(25);
    expect(component.form.controls.purchase_price.value).toBe(25);
  });

  it('laesst eine leere Beschreibung auch im Speicherpayload leer', async () => {
    const { component, purchaseService } = createComponent();
    component.form.controls.notes.setValue('');

    await component.onSubmit();

    expect(purchaseService.createPurchase).toHaveBeenCalledWith(
      expect.objectContaining({ title: '', notes: null }),
    );
  });

  it('oeffnet den gemeinsamen Kosteneditor mit dem aktuellen Entwurf', () => {
    const { component } = createComponent();
    const costs: readonly PurchaseCostDraft[] = [
      {
        type: 'shipping',
        amount: 7.5,
        description: '',
        allocationMethod: 'by_value',
        targetPurchaseLineId: null,
      },
    ];
    component.costDrafts.set(costs);

    component.openCostEditor();

    expect(component.initialCostDrafts()).toEqual(costs);
    expect(component.costDialogOpen()).toBe(true);
    expect(component.form.dirty).toBe(false);
  });

  it('uebernimmt Kosten erst aus dem gespeicherten Dialogentwurf', () => {
    const { component } = createComponent();
    component.openCostEditor();
    const value: PurchaseCostOverviewValue = {
      discountAmount: 12,
      costs: [
        {
          type: 'customs',
          amount: 4,
          description: 'Zollgebühren',
          allocationMethod: 'by_value',
          targetPurchaseLineId: null,
        },
      ],
    };

    component.onCostOverviewSaved(value);

    expect(component.form.controls.discount_amount.value).toBe(12);
    expect(component.costDrafts()).toEqual(value.costs);
    expect(component.costDialogOpen()).toBe(false);
    expect(component.form.dirty).toBe(true);
  });

  it('behandelt geladene Positionen und Kosten erst nach einer echten Aenderung als dirty', () => {
    const { component } = createComponent(purchaseFixture);
    const lines = [
      {
        draftId: 'line-1',
        catalogProductId: null,
        titleSnapshot: 'Konsole',
        lineKind: 'individual' as const,
        orderedQuantity: 1,
        condition: 'used' as const,
        priceMode: 'priced' as const,
        unitPurchasePrice: 50,
        lineTotal: 50,
        estimatedMarketValue: null,
      },
    ];
    const costs: readonly PurchaseCostDraft[] = [
      {
        type: 'shipping',
        amount: 5,
        description: 'Versandkosten',
        allocationMethod: 'by_value',
        targetPurchaseLineId: null,
      },
    ];
    Object.assign(component, {
      baselinePurchaseLines: signal(lines),
      baselineCostDrafts: signal(costs),
    });
    component.purchaseLines.set(lines);
    component.costDrafts.set(costs);
    component.form.markAsPristine();

    expect(component.hasUnsavedChanges()).toBe(false);

    component.openCostEditor();
    component.costDialogOpen.set(false);
    expect(component.hasUnsavedChanges()).toBe(false);

    component.onCostsChanged([{ ...costs[0], amount: 6 }]);
    expect(component.hasUnsavedChanges()).toBe(true);

    component.onCostsChanged(costs);
    component.onPurchaseLinesChanged([{ ...lines[0], orderedQuantity: 2 }]);
    expect(component.hasUnsavedChanges()).toBe(true);
  });

  it('speichert ohne Verkäufer keinen Entwurf', async () => {
    const { component, purchaseService, purchaseCostingService } = createComponent();
    component.form.patchValue({
      title: '',
      supplier_id: null,
    });
    await component.onSubmit();
    expect(purchaseService.createPurchase).not.toHaveBeenCalled();
    expect(purchaseCostingService.finalizePurchase).not.toHaveBeenCalled();
  });

  it('speichert Beschreibung, Quelle und den Snapshot des gewählten Verkäufers', async () => {
    const { component, purchaseService } = createComponent();
    component.form.patchValue({
      notes: 'Vinted-Jacke',
      source_id: 'source-vinted',
      supplier_id: 'supplier-nord',
    });

    await component.onSubmit();

    expect(purchaseService.createPurchase).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '',
        notes: 'Vinted-Jacke',
        source_id: 'source-vinted',
        supplier_id: 'supplier-nord',
        seller_type: 'business',
        seller_name: 'Großhandel Nord',
        seller_city: 'Hamburg',
        seller_country_code: 'DE',
      }),
    );
  });

  it('bewahrt technische Bestands- und Versandwerte beim Bearbeiten', async () => {
    const existingPurchase: Purchase = {
      ...purchaseFixture,
      type: 'pallet',
      shipment_status: 'arrived',
      tracking_status: 'delivered',
      cost_allocation_mode: 'value_weighted',
    };
    const { component, purchaseService } = createComponent(existingPurchase);
    component.form.controls.type.setValue('pallet');

    await component.onSubmit();

    expect(purchaseService.updatePurchaseDraft).toHaveBeenCalledWith(
      existingPurchase.id,
      expect.objectContaining({
        type: 'pallet',
        shipment_status: 'arrived',
        tracking_status: 'delivered',
        cost_allocation_mode: 'value_weighted',
      }),
    );
  });

  it('schließt die Erfassung erst über die atomare Finalisierung ab', async () => {
    const { component, purchaseService, purchaseCostingService, created, closed } =
      createComponent();
    component.onPurchaseLinesChanged([
      {
        draftId: 'draft-console',
        catalogProductId: null,
        titleSnapshot: 'Konsole',
        lineKind: 'individual',
        orderedQuantity: 1,
        condition: 'used',
        priceMode: 'priced',
        unitPurchasePrice: 50,
        lineTotal: 50,
        estimatedMarketValue: null,
      },
    ]);

    await component.onFinalize();

    expect(purchaseCostingService.finalizePurchase).toHaveBeenCalledWith(
      purchaseFixture.workspace_id,
      purchaseFixture.id,
    );
    expect(purchaseService.refreshAfterCostingChange).toHaveBeenCalledWith(
      purchaseFixture.workspace_id,
      purchaseFixture.id,
      expect.objectContaining({
        purchaseId: purchaseFixture.id,
        entryStatus: 'finalized',
        totalPurchaseCost: 50,
      }),
    );
    expect(created.emit).toHaveBeenCalledOnce();
    expect(closed.emit).toHaveBeenCalledOnce();
  });

  it('meldet einen fehlenden Eigenbeleg nach erfolgreichem Abschluss mit Wiederholungsweg', async () => {
    const { component, purchaseService, purchaseCostingService, selfReceipts, toast, closed } =
      createComponent();
    purchaseService.createPurchase.mockResolvedValue({
      status: 'success',
      data: { ...purchaseFixture, receipt_mode: 'self', supplier_id: null },
      error: null,
      reportedBySyncStatus: false,
      problems: [],
    });
    selfReceipts.ensureForFinalizedPurchase.mockResolvedValue({
      error: new Error('Belegspeicher nicht erreichbar'),
    });
    component.setReceiptMode('self');
    component.onPurchaseLinesChanged([
      {
        draftId: 'draft-console',
        catalogProductId: null,
        titleSnapshot: 'Konsole',
        lineKind: 'individual',
        orderedQuantity: 1,
        condition: 'used',
        priceMode: 'priced',
        unitPurchasePrice: 50,
        lineTotal: 50,
        estimatedMarketValue: null,
      },
    ]);

    await component.onFinalize();

    expect(purchaseCostingService.finalizePurchase).toHaveBeenCalledOnce();
    expect(selfReceipts.ensureForFinalizedPurchase).toHaveBeenCalledWith(purchaseFixture.id);
    expect(closed.emit).toHaveBeenCalledOnce();
    expect(toast.toasts()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ title: 'Einkauf abgeschlossen, Eigenbeleg fehlt.' }),
      ]),
    );
  });

  it('legt beim Abschließen keinen positionslosen Einkauf an', async () => {
    const { component, purchaseService, purchaseCostingService } = createComponent();

    await component.onFinalize();

    expect(purchaseService.createPurchase).not.toHaveBeenCalled();
    expect(purchaseCostingService.finalizePurchase).not.toHaveBeenCalled();
    expect(component.errorMessage()).toContain('Einkaufsposition');
  });

  it('behält den vollständigen Entwurf offen, wenn die Finalisierung fehlschlägt', async () => {
    const { component, purchaseCostingService, created, closed } = createComponent();
    component.onPurchaseLinesChanged([
      {
        draftId: 'draft-console',
        catalogProductId: null,
        titleSnapshot: 'Konsole',
        lineKind: 'individual',
        orderedQuantity: 1,
        condition: 'used',
        priceMode: 'priced',
        unitPurchasePrice: 50,
        lineTotal: 50,
        estimatedMarketValue: null,
      },
    ]);
    purchaseCostingService.finalizePurchase.mockResolvedValue({
      data: null,
      error: new Error('Die Kostenaufteilung ist noch nicht vollständig.'),
      reportedBySyncStatus: false,
    });

    await component.onFinalize();

    expect(component.form.controls.title.value).toBe('Konsole');
    expect(component.errorMessage()).toContain('Kostenaufteilung');
    expect(created.emit).not.toHaveBeenCalled();
    expect(closed.emit).not.toHaveBeenCalled();
  });

  it('zeigt einen zentral gemeldeten Speicherfehler ohne Erfolg, Schließen oder doppelten Toast', async () => {
    const { component, toast, syncStatus, purchaseCostingService, created, closed } =
      createComponent();
    component.onPurchaseLinesChanged([
      {
        draftId: 'draft-console',
        catalogProductId: null,
        titleSnapshot: 'Konsole',
        lineKind: 'individual',
        orderedQuantity: 1,
        condition: 'used',
        priceMode: 'priced',
        unitPurchasePrice: 50,
        lineTotal: 50,
        estimatedMarketValue: null,
      },
    ]);
    const centralError = syncStatus.report(
      'Finalisieren des Einkaufs',
      new Error('Der Einkauf konnte nicht gespeichert werden.'),
    );
    purchaseCostingService.finalizePurchase.mockResolvedValue({
      data: null,
      error: centralError,
      reportedBySyncStatus: true,
    });

    await component.onFinalize();

    expect(component.errorMessage()).toContain('Der Einkauf konnte nicht gespeichert werden.');
    expect(toast.toasts()).toEqual([]);
    expect(created.emit).not.toHaveBeenCalled();
    expect(closed.emit).not.toHaveBeenCalled();
  });

  it('lädt die Kostenherkunft und speichert auch eine alleinige Änderung der Zuordnung', async () => {
    const existing: Purchase = {
      ...purchaseFixture,
      entry_status: 'draft',
      costs: [
        { id: 'cost-unknown', type: 'shipping', amount: 5, tax_treatment: null },
        { id: 'cost-expense', type: 'transport', amount: 7, tax_treatment: 'expense' },
      ],
    };
    const { component, purchaseService } = createComponent(existing);
    component.resetToPurchase(existing);
    expect(component.costDrafts().map((cost) => cost.taxTreatment)).toEqual([null, 'expense']);
    expect(component.hasUnsavedChanges()).toBe(false);
    component.onCostsChanged(
      component
        .costDrafts()
        .map((cost, index) => (index === 0 ? { ...cost, taxTreatment: 'purchase_price' } : cost)),
    );
    expect(component.hasUnsavedChanges()).toBe(true);
    await component.onSubmit();
    expect(purchaseService.updatePurchaseDraft).toHaveBeenCalledWith(
      purchaseFixture.id,
      expect.objectContaining({
        initial_costs: [
          expect.objectContaining({ taxTreatment: 'purchase_price' }),
          expect.objectContaining({ taxTreatment: 'expense' }),
        ],
      }),
    );
  });

  it('überschreibt vor dem Finalisierungs-Retry denselben Draft atomar mit allen Änderungen', async () => {
    const { component, purchaseService, purchaseCostingService, created, closed } =
      createComponent();
    const persistedLine = {
      id: 'line-persisted',
      workspace_id: purchaseFixture.workspace_id,
      purchase_id: purchaseFixture.id,
      catalog_product_id: null,
      title_snapshot: 'Konsole',
      line_kind: 'individual' as const,
      ordered_quantity: 1,
      received_quantity: 0,
      price_mode: 'priced' as const,
      unit_purchase_price: 50,
      line_total: 50,
      condition_snapshot: 'used',
      estimated_market_value: null,
    };
    purchaseService.createPurchase.mockResolvedValue({
      status: 'success',
      data: {
        ...purchaseFixture,
        entry_status: 'draft',
        purchase_lines: [persistedLine],
        costs: [
          {
            id: 'cost-persisted',
            type: 'shipping',
            amount: 5,
            allocation_method: 'direct',
            target_purchase_line_id: persistedLine.id,
          },
        ],
      },
      error: null,
      reportedBySyncStatus: false,
      problems: [],
    });
    purchaseCostingService.finalizePurchase
      .mockResolvedValueOnce({
        data: null,
        error: new Error('Finalisierung vorübergehend fehlgeschlagen.'),
        reportedBySyncStatus: false,
      })
      .mockResolvedValueOnce({
        data: {
          purchaseId: purchaseFixture.id,
          totalPurchaseCost: 75,
          allocatedTotalCost: 75,
          entryStatus: 'finalized',
          eventId: 'event-retry',
        },
        error: null,
        reportedBySyncStatus: false,
      });
    component.onPurchaseLinesChanged([
      {
        draftId: 'line-draft',
        catalogProductId: null,
        titleSnapshot: 'Konsole',
        lineKind: 'individual',
        orderedQuantity: 1,
        condition: 'used',
        priceMode: 'priced',
        unitPurchasePrice: 50,
        lineTotal: 50,
        estimatedMarketValue: null,
      },
    ]);
    component.onCostsChanged([
      {
        type: 'shipping',
        amount: 5,
        description: 'Erster Versand',
        allocationMethod: 'direct',
        targetPurchaseLineId: 'line-draft',
      },
    ]);

    await component.onFinalize();

    expect(component.purchaseLines()[0]?.draftId).toBe(persistedLine.id);
    expect(component.costDrafts()[0]?.targetPurchaseLineId).toBe(persistedLine.id);
    component.form.controls.notes.setValue('Konsole mit Zubehör');
    component.onPurchaseLinesChanged([
      {
        draftId: persistedLine.id,
        catalogProductId: null,
        titleSnapshot: 'Konsole mit Controller',
        lineKind: 'individual',
        orderedQuantity: 1,
        condition: 'very_good',
        priceMode: 'priced',
        unitPurchasePrice: 70,
        lineTotal: 70,
        estimatedMarketValue: 90,
      },
    ]);
    component.onCostsChanged([
      {
        type: 'shipping',
        amount: 5,
        description: 'Geänderter Direktversand',
        allocationMethod: 'direct',
        targetPurchaseLineId: persistedLine.id,
      },
    ]);

    await component.onFinalize();

    expect(purchaseService.createPurchase).toHaveBeenCalledOnce();
    expect(purchaseService.updatePurchaseDraft).toHaveBeenCalledOnce();
    expect(purchaseService.updatePurchaseDraft).toHaveBeenCalledWith(
      purchaseFixture.id,
      expect.objectContaining({
        title: '',
        purchase_lines: [
          expect.objectContaining({
            draftId: persistedLine.id,
            titleSnapshot: 'Konsole mit Controller',
            condition: 'very_good',
            unitPurchasePrice: 70,
            lineTotal: 70,
            estimatedMarketValue: 90,
          }),
        ],
        initial_costs: [
          expect.objectContaining({
            amount: 5,
            description: 'Geänderter Direktversand',
            allocationMethod: 'direct',
            targetPurchaseLineId: persistedLine.id,
          }),
        ],
      }),
    );
    expect(purchaseService.updatePurchaseDraft.mock.invocationCallOrder[0]).toBeLessThan(
      purchaseCostingService.finalizePurchase.mock.invocationCallOrder[1],
    );
    expect(purchaseCostingService.finalizePurchase).toHaveBeenCalledTimes(2);
    expect(created.emit).toHaveBeenCalledOnce();
    expect(closed.emit).toHaveBeenCalledOnce();
  });

  it('speichert nach einem Finalisierungsfehler denselben Draft statt einen zweiten Einkauf anzulegen', async () => {
    const { component, purchaseService, purchaseCostingService, created, closed } =
      createComponent();
    purchaseCostingService.finalizePurchase.mockResolvedValue({
      data: null,
      error: new Error('Finalisierung vorübergehend fehlgeschlagen.'),
      reportedBySyncStatus: false,
    });
    component.onPurchaseLinesChanged([
      {
        draftId: 'line-draft',
        catalogProductId: null,
        titleSnapshot: 'Konsole',
        lineKind: 'individual',
        orderedQuantity: 1,
        condition: 'used',
        priceMode: 'priced',
        unitPurchasePrice: 50,
        lineTotal: 50,
        estimatedMarketValue: null,
      },
    ]);

    await component.onFinalize();
    component.form.controls.notes.setValue('Konsole als gespeicherter Draft');
    await component.onSubmit();

    expect(purchaseService.createPurchase).toHaveBeenCalledOnce();
    expect(purchaseService.updatePurchaseDraft).toHaveBeenCalledOnce();
    expect(purchaseService.updatePurchaseDraft).toHaveBeenCalledWith(
      purchaseFixture.id,
      expect.objectContaining({ title: '', notes: 'Konsole als gespeicherter Draft' }),
    );
    expect(purchaseCostingService.finalizePurchase).toHaveBeenCalledOnce();
    expect(created.emit).toHaveBeenCalledOnce();
    expect(closed.emit).toHaveBeenCalledOnce();
  });

  it('meldet einen nur teilweise gespeicherten Entwurf nicht als abgeschlossen', async () => {
    const { component, purchaseService, purchaseCostingService, created, closed } =
      createComponent();
    component.onPurchaseLinesChanged([
      {
        draftId: 'draft-console',
        catalogProductId: null,
        titleSnapshot: 'Konsole',
        lineKind: 'individual',
        orderedQuantity: 1,
        condition: 'used',
        priceMode: 'priced',
        unitPurchasePrice: 50,
        lineTotal: 50,
        estimatedMarketValue: null,
      },
    ]);
    purchaseService.createPurchase.mockResolvedValue({
      status: 'partial',
      data: purchaseFixture,
      error: null,
      reportedBySyncStatus: false,
      problems: [
        {
          kind: 'inventory_item',
          error: new Error('Entwurfsartikel unvollständig'),
          reportedBySyncStatus: false,
        },
      ],
    });

    await component.onFinalize();

    expect(purchaseCostingService.finalizePurchase).not.toHaveBeenCalled();
    expect(component.errorMessage()).toContain('Entwurf wurde gespeichert');
    expect(created.emit).not.toHaveBeenCalled();
    expect(closed.emit).not.toHaveBeenCalled();
  });

  it('schließt den Einkaufsdialog bei einem Speicherfehler nicht', async () => {
    const { component, toast, created, closed, purchaseService } = createComponent();
    purchaseService.createPurchase.mockResolvedValue({
      status: 'failed',
      data: null,
      error: new Error('Kein aktives Konto'),
      reportedBySyncStatus: false,
      problems: [],
    });

    await component.onSubmit();

    expect(component.isSubmitting()).toBe(false);
    expect(component.form.controls.title.value).toBe('Konsole');
    expect(created.emit).not.toHaveBeenCalled();
    expect(closed.emit).not.toHaveBeenCalled();
    expect(toast.toasts()[0]).toMatchObject({
      type: 'error',
      title: 'Einkauf konnte nicht angelegt werden.',
      description: 'Kein aktives Konto',
      persistent: true,
    });
  });

  it('erklärt eine ungültige Direktzuordnung und speichert keinen Entwurf stillschweigend', async () => {
    const { component, purchaseService } = createComponent();
    component.areAdditionalCostsValid.set(false);

    await component.onSubmit();

    expect(purchaseService.createPurchase).not.toHaveBeenCalled();
    expect(component.errorMessage()).toContain('Direkte Zusatzkosten');
    expect(component.errorMessage()).toContain('Zielposition');
  });

  it('bietet neue Positions-Draft-IDs als direkte Zuordnungsziele an', () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: PurchaseService, useValue: {} },
        { provide: SourcesService, useValue: { sources: signal([]) } },
        { provide: SuppliersService, useValue: { suppliers: signal([]) } },
        { provide: InboundTrackingService, useValue: {} },
        ToastService,
        SyncStatusService,
      ],
    });
    const component = TestBed.runInInjectionContext(() => new PurchaseEntryFormComponent());
    Object.assign(component, {
      purchase: () => ({
        ...purchaseFixture,
        purchase_lines: [
          {
            id: 'line-old',
            workspace_id: 'workspace-1',
            purchase_id: purchaseFixture.id,
            catalog_product_id: null,
            line_kind: 'individual',
            ordered_quantity: 1,
            title_snapshot: 'Alte Position',
            condition_snapshot: 'used',
            price_mode: 'priced',
            unit_purchase_price: 10,
            line_total: 10,
            created_at: '2026-08-24T10:00:00.000Z',
          },
        ],
      }),
    });

    component.onPurchaseLinesChanged([
      {
        draftId: 'draft-camera',
        catalogProductId: null,
        titleSnapshot: 'Kamera',
        lineKind: 'individual',
        orderedQuantity: 1,
        condition: 'used',
        priceMode: 'priced',
        unitPurchasePrice: 20,
        lineTotal: 20,
        estimatedMarketValue: null,
      },
    ]);

    expect(component.purchaseLineOptions()).toEqual([{ value: 'draft-camera', label: 'Kamera' }]);

    component.onCostsChanged([
      {
        type: 'shipping',
        amount: 5,
        description: '',
        allocationMethod: 'direct',
        targetPurchaseLineId: 'draft-camera',
      },
    ]);

    component.onPurchaseLinesChanged([]);

    expect(component.purchaseLineOptions()).toEqual([]);
    expect(component.areAdditionalCostsValid()).toBe(false);
    expect(component.canSaveDraft()).toBe(false);
  });

  it('beendet den Ladezustand und hält den Einkaufsdialog bei einer Ausnahme geöffnet', async () => {
    const { component, toast, created, closed, purchaseService } = createComponent();
    purchaseService.createPurchase.mockRejectedValue(new Error('Dienst nicht erreichbar'));

    await component.onSubmit();

    expect(component.isSubmitting()).toBe(false);
    expect(created.emit).not.toHaveBeenCalled();
    expect(closed.emit).not.toHaveBeenCalled();
    expect(toast.toasts()[0]).toMatchObject({
      type: 'error',
      title: 'Einkauf konnte nicht angelegt werden.',
      description: 'Dienst nicht erreichbar',
      persistent: true,
    });
  });

  it('bestätigt einen neuen Einkauf und schließt erst nach Erfolg', async () => {
    const { component, toast, created, closed } = createComponent();

    await component.onSubmit();

    expect(created.emit).toHaveBeenCalledWith(purchaseFixture.id);
    expect(closed.emit).toHaveBeenCalledOnce();
    expect(toast.toasts()[0]).toMatchObject({
      type: 'success',
      title: 'Einkauf wurde angelegt.',
    });
  });

  it('übergibt die vollständige Mengenposition beim Anlegen an den Dienst', async () => {
    const { component, purchaseService } = createComponent();
    component.form.controls.type.setValue('lot');
    component.onPurchaseLinesChanged([
      {
        catalogProductId: 'catalog-led',
        titleSnapshot: 'LED-Lampe',
        lineKind: 'quantity',
        orderedQuantity: 5,
        condition: 'used',
        priceMode: 'priced',
        unitPurchasePrice: 4.99,
        lineTotal: 24.95,
        estimatedMarketValue: null,
      },
    ]);

    await component.onSubmit();

    expect(purchaseService.createPurchase).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'lot',
        purchase_price: 24.95,
        purchase_lines: [
          {
            catalogProductId: 'catalog-led',
            titleSnapshot: 'LED-Lampe',
            lineKind: 'quantity',
            orderedQuantity: 5,
            condition: 'used',
            priceMode: 'priced',
            unitPurchasePrice: 4.99,
            lineTotal: 24.95,
            estimatedMarketValue: null,
          },
        ],
      }),
    );
  });

  it('berechnet den Kopfpreis aus den bereits ausgefüllten Positionspreisen, auch wenn eine weitere Position noch unbepreist ist', () => {
    const { component } = createComponent();
    component.form.controls.purchase_price.setValue(null);

    component.onPurchaseLinesChanged([
      {
        catalogProductId: 'catalog-open',
        titleSnapshot: 'Noch unbepreiste Ware',
        lineKind: 'quantity',
        orderedQuantity: 2,
        condition: 'used',
        priceMode: 'priced',
        unitPurchasePrice: null,
        lineTotal: null,
        estimatedMarketValue: null,
      },
      {
        catalogProductId: 'catalog-camera',
        titleSnapshot: 'Kamera',
        lineKind: 'quantity',
        orderedQuantity: 1,
        condition: 'used',
        priceMode: 'priced',
        unitPurchasePrice: 45,
        lineTotal: 45,
        estimatedMarketValue: null,
      },
    ]);

    expect(component.form.controls.purchase_price.value).toBe(45);
    expect(component.purchaseBasePrice()).toBe(45);
  });

  it('setzt den abgeleiteten Kopfpreis auf null zurück, sobald alle Positionen entfernt wurden', () => {
    const { component } = createComponent();

    component.onPurchaseLinesChanged([
      {
        catalogProductId: 'catalog-camera',
        titleSnapshot: 'Kamera',
        lineKind: 'quantity',
        orderedQuantity: 1,
        condition: 'used',
        priceMode: 'priced',
        unitPurchasePrice: 30,
        lineTotal: 30,
        estimatedMarketValue: null,
      },
    ]);
    expect(component.purchaseBasePrice()).toBe(30);

    component.onPurchaseLinesChanged([]);
    expect(component.form.controls.purchase_price.value).toBeNull();
    expect(component.purchaseBasePrice()).toBeNull();
  });

  it('summiert ausdrücklich bepreiste Nullpositionen zu einem echten Kopfpreis von null Euro', () => {
    const { component } = createComponent();
    component.form.controls.purchase_price.setValue(null);

    component.onPurchaseLinesChanged([
      {
        catalogProductId: 'catalog-free',
        titleSnapshot: 'Kostenlose Ware',
        lineKind: 'quantity',
        orderedQuantity: 2,
        condition: 'used',
        priceMode: 'priced',
        unitPurchasePrice: 0,
        lineTotal: 0,
        estimatedMarketValue: null,
      },
    ]);

    expect(component.form.controls.purchase_price.value).toBe(0);
  });

  it('sperrt den aus normalen Positionssummen abgeleiteten Kopfpreis', () => {
    const { component } = createComponent();

    component.onPurchaseLinesChanged([
      {
        catalogProductId: 'catalog-camera',
        titleSnapshot: 'Kamera',
        lineKind: 'quantity',
        orderedQuantity: 2,
        condition: 'used',
        priceMode: 'priced',
        unitPurchasePrice: 12.5,
        lineTotal: 25,
        estimatedMarketValue: null,
      },
    ]);

    expect(component.form.controls.purchase_price.value).toBe(25);
    expect(component.form.controls.purchase_price.disabled).toBe(true);
  });

  it('bewahrt den manuellen Mystery-Kopfpreis bei Marktwertänderungen', () => {
    const { component } = createComponent();
    component.form.controls.type.setValue('mystery_pack');
    component.form.controls.pricing_mode.setValue('total');
    component.form.controls.purchase_price.setValue(60);

    component.onPurchaseLinesChanged([
      {
        catalogProductId: null,
        titleSnapshot: 'Mystery-Figur',
        lineKind: 'individual',
        orderedQuantity: 1,
        condition: 'used',
        priceMode: 'unpriced_mystery',
        unitPurchasePrice: null,
        lineTotal: null,
        estimatedMarketValue: 12,
      },
    ]);
    component.onPurchaseLinesChanged([
      {
        catalogProductId: null,
        titleSnapshot: 'Mystery-Figur',
        lineKind: 'individual',
        orderedQuantity: 1,
        condition: 'used',
        priceMode: 'unpriced_mystery',
        unitPurchasePrice: null,
        lineTotal: null,
        estimatedMarketValue: 18,
      },
    ]);

    expect(component.form.controls.purchase_price.value).toBe(60);
    expect(component.form.controls.purchase_price.disabled).toBe(false);
  });

  it('speichert unbepreiste Mystery-Zeilen mit dem manuellen Kopfpreis', async () => {
    const { component, purchaseService } = createComponent();
    component.form.controls.type.setValue('mystery_pack');
    component.form.controls.pricing_mode.setValue('total');
    component.form.controls.purchase_price.setValue(45);
    component.onPurchaseLinesChanged([
      {
        catalogProductId: null,
        titleSnapshot: 'Mystery-Comic',
        lineKind: 'individual',
        orderedQuantity: 1,
        condition: 'very_good',
        priceMode: 'unpriced_mystery',
        unitPurchasePrice: null,
        lineTotal: null,
        estimatedMarketValue: 15,
      },
    ]);

    await component.onSubmit();

    expect(purchaseService.createPurchase).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'mystery_pack',
        purchase_price: 45,
        purchase_lines: [
          expect.objectContaining({
            priceMode: 'unpriced_mystery',
            unitPurchasePrice: null,
            lineTotal: null,
          }),
        ],
      }),
    );
  });

  it('speichert eine leere Mystery Box mit Kopfpreis und Zusatzkosten als Entwurf', async () => {
    const { component, purchaseService } = createComponent();
    component.form.controls.type.setValue('mystery_pack');
    component.form.controls.pricing_mode.setValue('total');
    component.form.controls.purchase_price.setValue(100);
    component.onCostsChanged([
      {
        type: 'shipping',
        amount: 10,
        description: '',
        allocationMethod: 'by_value',
        targetPurchaseLineId: null,
      },
    ]);

    expect(component.form.valid).toBe(true);
    await component.onSubmit();

    expect(purchaseService.createPurchase).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'mystery_pack',
        purchase_price: 100,
        initial_costs: [expect.objectContaining({ amount: 10 })],
        purchase_lines: [],
      }),
    );
  });

  it('markiert eine bewusst gewählte Einkaufsart als ungespeicherte Änderung', () => {
    const { component } = createComponent();

    component.selectPurchaseType('mystery_pack');

    expect(component.form.controls.type.dirty).toBe(true);
    expect(component.hasUnsavedChanges()).toBe(true);
  });

  it('berücksichtigt unfertige Positionen und blockiert paralleles Einkaufsspeichern', async () => {
    const { component, purchaseService } = createComponent();
    Object.assign(component, {
      lineEditor: () => ({
        lineRows: { invalid: false },
        hasUnsavedChanges: () => true,
      }),
    });

    expect(component.hasUnsavedChanges()).toBe(true);
    component.isSubmitting.set(true);
    expect(component.isSaving()).toBe(true);
    await component.onSubmit();
    expect(purchaseService.createPurchase).not.toHaveBeenCalled();
  });

  it('beruecksichtigt einen unfertigen Kostenentwurf beim Verlassen', () => {
    const { component } = createComponent();
    Object.assign(component, {
      costOverviewDialog: () => ({ hasUnsavedChanges: () => true }),
    });

    expect(component.hasUnsavedChanges()).toBe(true);
  });

  it('berücksichtigt einen ungespeicherten Bezugsquellendialog', () => {
    const { component } = createComponent();
    Object.assign(component, {
      sourceDialog: () => ({ hasUnsavedChanges: () => true }),
    });

    expect(component.hasUnsavedChanges()).toBe(true);
  });

  it('speichert eine nach dem Bepreisen wieder geleerte Position als offenen Entwurf', async () => {
    const { component, purchaseService } = createComponent();
    component.onPurchaseLinesChanged([
      {
        catalogProductId: 'catalog-open',
        titleSnapshot: 'Zunächst bepreiste Ware',
        lineKind: 'quantity',
        orderedQuantity: 1,
        condition: 'used',
        priceMode: 'priced',
        unitPurchasePrice: 5,
        lineTotal: 5,
        estimatedMarketValue: null,
      },
    ]);
    component.onPurchaseLinesChanged([
      {
        catalogProductId: 'catalog-open',
        titleSnapshot: 'Wieder unbepreiste Ware',
        lineKind: 'quantity',
        orderedQuantity: 1,
        condition: 'used',
        priceMode: 'priced',
        unitPurchasePrice: null,
        lineTotal: null,
        estimatedMarketValue: null,
      },
    ]);

    await component.onSubmit();

    expect(purchaseService.createPurchase).toHaveBeenCalledOnce();
    expect(purchaseService.createPurchase).toHaveBeenCalledWith(
      expect.objectContaining({ purchase_price: null }),
    );
    expect(component.errorMessage()).toBeNull();
  });

  it('bestätigt das Speichern eines vorhandenen Einkaufs', async () => {
    const { component, toast, created, closed } = createComponent(purchaseFixture);

    await component.onSubmit();

    expect(created.emit).toHaveBeenCalledOnce();
    expect(closed.emit).toHaveBeenCalledOnce();
    expect(toast.toasts()[0]).toMatchObject({
      type: 'success',
      title: 'Einkauf wurde gespeichert.',
    });
  });

  it('erzeugt für einen zentral gemeldeten Einkaufsfehler keinen zweiten Toast', async () => {
    const { component, toast, purchaseService } = createComponent();
    const syncStatus = new SyncStatusService();
    const error = syncStatus.report(
      'Speichern des Einkaufs',
      new Error('Keine Berechtigung für dieses Konto.'),
    );
    Object.assign(component, { syncStatus });
    purchaseService.createPurchase.mockResolvedValue({
      status: 'failed',
      data: null,
      error,
      reportedBySyncStatus: true,
      problems: [],
    });

    await component.onSubmit();

    expect(toast.toasts()).toEqual([]);
  });

  it('schließt nach persistiertem Einkauf mit Teilproblem ohne grünen Vollerfolg', async () => {
    const { component, toast, created, closed, purchaseService } = createComponent();
    purchaseService.createPurchase.mockResolvedValue({
      status: 'partial',
      data: purchaseFixture,
      error: null,
      reportedBySyncStatus: false,
      problems: [
        {
          kind: 'additional_costs',
          error: new Error('Speichern der Zusatzkosten fehlgeschlagen'),
          reportedBySyncStatus: false,
        },
      ],
    });

    await component.onSubmit();

    expect(created.emit).toHaveBeenCalledOnce();
    expect(closed.emit).toHaveBeenCalledOnce();
    expect(toast.toasts()).toEqual([
      expect.objectContaining({
        type: 'warning',
        title: 'Einkauf wurde angelegt, aber nicht vollständig.',
        description: expect.stringContaining('Zusatzkosten'),
      }),
    ]);
  });

  it('schließt bei einem zentral gemeldeten Teilproblem ohne zweiten Feature-Toast', async () => {
    const { component, toast, created, closed, purchaseService } = createComponent();
    purchaseService.createPurchase.mockResolvedValue({
      status: 'partial',
      data: purchaseFixture,
      error: null,
      reportedBySyncStatus: true,
      problems: [
        {
          kind: 'activity_log',
          error: new Error('Speichern des Aktivitätsprotokolls fehlgeschlagen'),
          reportedBySyncStatus: true,
        },
      ],
    });

    await component.onSubmit();

    expect(created.emit).toHaveBeenCalledOnce();
    expect(closed.emit).toHaveBeenCalledOnce();
    expect(toast.toasts()).toEqual([]);
  });
});
