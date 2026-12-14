import { computed, signal, type Signal } from '@angular/core';
import { FormControl, FormGroup, Validators } from '@angular/forms';
import { CreatePurchasePayload } from '../../../../core/services/purchase.service';
import {
  PurchaseType,
  ItemCondition,
  TrackingCarrier,
} from '../../../../core/models/flipbase.models';
import { SelectOption } from '../../../../shared/components/custom-select/custom-select.component';
import { Purchase, Supplier } from '../../../../core/models/flipbase.models';
import { sellerSnapshotFromSupplier } from '../../utils/purchase-seller';
import {
  PurchaseLineDraft,
  PurchaseLineEditorComponent,
} from '../purchase-line-editor/purchase-line-editor.component';
import {
  PurchaseCostDraft,
  PurchaseCostType,
} from '../purchase-cost-editor/purchase-cost-adjustments';
import type { PendingPurchaseDocument } from '../../../../core/models/purchase-document.models';
import { OfflinePurchaseDraft } from '../../models/offline-purchase-draft.models';
import { offlinePurchaseLines, offlinePurchaseNotes } from '../../utils/offline-purchase-mapping';

export interface PurchaseNavigationDraft {
  requestId?: string;
  localDraftId?: string;
  form: ReturnType<PurchaseDraftForm['form']['getRawValue']>;
  lines: readonly PurchaseLineDraft[];
  costs: readonly PurchaseCostDraft[];
  formDirty: boolean;
}

const purchaseCostTypes = new Set<PurchaseCostType>([
  'shipping',
  'travel',
  'packaging',
  'transport',
  'customs',
  'import',
  'fee',
  'other',
]);

function isPurchaseCostType(value: string): value is PurchaseCostType {
  return purchaseCostTypes.has(value as PurchaseCostType);
}

function purchaseLinesEqual(
  left: readonly PurchaseLineDraft[],
  right: readonly PurchaseLineDraft[],
): boolean {
  if (left.length !== right.length) return false;
  return left.every((line, index) => {
    const other = right[index];
    return (
      other !== undefined &&
      line.draftId === other.draftId &&
      line.catalogProductId === other.catalogProductId &&
      line.titleSnapshot === other.titleSnapshot &&
      line.ean === other.ean &&
      (line.positionKind ?? 'stock') === (other.positionKind ?? 'stock') &&
      line.lineKind === other.lineKind &&
      !!line.isPackage === !!other.isPackage &&
      line.orderedQuantity === other.orderedQuantity &&
      line.condition === other.condition &&
      line.priceMode === other.priceMode &&
      line.unitPurchasePrice === other.unitPurchasePrice &&
      line.lineTotal === other.lineTotal &&
      line.estimatedMarketValue === other.estimatedMarketValue
    );
  });
}

function purchaseCostsEqual(
  left: readonly PurchaseCostDraft[],
  right: readonly PurchaseCostDraft[],
): boolean {
  if (left.length !== right.length) return false;
  return left.every((cost, index) => {
    const other = right[index];
    return (
      other !== undefined &&
      cost.type === other.type &&
      cost.amount === other.amount &&
      cost.description === other.description &&
      (cost.taxTreatment ?? null) === (other.taxTreatment ?? null) &&
      cost.allocationMethod === other.allocationMethod &&
      cost.targetPurchaseLineId === other.targetPurchaseLineId
    );
  });
}

/** Formularzustand für neue, gespeicherte und lokal wiederhergestellte Einkäufe. */
export abstract class PurchaseDraftForm {
  protected abstract readonly lineEditor: Signal<
    Pick<PurchaseLineEditorComponent, 'resetToLines' | 'rebaseDraftIds' | 'getDrafts'> | undefined
  >;
  requestId: string = crypto.randomUUID();
  readonly pricingMode = signal<'individual' | 'total'>('individual');
  readonly discountAmount = signal(0);
  readonly pendingDocuments = signal<readonly PendingPurchaseDocument[]>([]);
  private persistedLineIdsByDraftId = new Map<string, string>();

  /** Die Eingaben selbst leben im Kosteneditor; das Modal hält nur dessen aktuellen Entwurf. */
  readonly costDrafts = signal<readonly PurchaseCostDraft[]>([]);
  readonly initialCostDrafts = signal<readonly PurchaseCostDraft[]>([]);
  readonly areAdditionalCostsValid = signal<boolean>(true);
  readonly purchaseLines = signal<readonly PurchaseLineDraft[]>([]);
  readonly orderedItemCount = computed(() =>
    this.purchaseLines().reduce((total, line) => total + line.orderedQuantity, 0),
  );
  private readonly baselinePurchaseLines = signal<readonly PurchaseLineDraft[]>([]);
  private readonly baselineCostDrafts = signal<readonly PurchaseCostDraft[]>([]);
  readonly purchaseBasePrice = signal<number | null>(null);
  readonly additionalCostsTotal = computed(() =>
    this.costDrafts().reduce((sum, cost) => sum + cost.amount, 0),
  );
  readonly totalCosts = computed(() => {
    const purchaseBasePrice = this.purchaseBasePrice();
    return purchaseBasePrice === null
      ? null
      : Number(
          (purchaseBasePrice - this.discountAmount() + this.additionalCostsTotal()).toFixed(2),
        );
  });
  readonly purchaseLineOptions = computed<SelectOption<string>[]>(() => {
    return this.purchaseLines().flatMap((line) =>
      line.draftId ? [{ value: line.draftId, label: line.titleSnapshot }] : [],
    );
  });

  readonly form = new FormGroup({
    receipt_mode: new FormControl<'external' | 'self'>('external', { nonNullable: true }),
    seller_name: new FormControl('', { nonNullable: true }),
    type: new FormControl<PurchaseType>('single', { nonNullable: true }),
    // Technischer Kompatibilitätswert für ältere Einkaufsdatensätze. Neue Eingaben
    // verwenden ausschließlich `notes` als sichtbare Beschreibung.
    title: new FormControl('', { nonNullable: true }),
    content_status: new FormControl<'known' | 'unknown'>('known', { nonNullable: true }),
    pricing_mode: new FormControl<'individual' | 'total'>('individual', { nonNullable: true }),
    supplier_reference: new FormControl('', { nonNullable: true }),
    discount_amount: new FormControl(0, { nonNullable: true, validators: [Validators.min(0)] }),
    source_id: new FormControl<string | null>(null),
    supplier_id: new FormControl<string | null>(null, { validators: [Validators.required] }),
    purchase_date: new FormControl<string>(new Date().toISOString().split('T')[0], {
      nonNullable: true,
      validators: [Validators.required],
    }),
    purchase_price: new FormControl<number | null>(null, {
      validators: [Validators.min(0)],
    }),
    tracking_number: new FormControl<string>(''),
    tracking_carrier: new FormControl<TrackingCarrier | null>(null),
    notes: new FormControl('', { nonNullable: true }),
    // Single item specific fields
    single_item_condition: new FormControl<ItemCondition>('used', { nonNullable: true }),
    single_item_expected_value: new FormControl<number | null>(null),
  });

  protected constructor() {
    this.form.controls.pricing_mode.valueChanges.subscribe((mode) => {
      this.pricingMode.set(mode);
      this.updatePurchasePriceEditability();
      if (mode === 'individual') this.onPurchaseLinesChanged(this.purchaseLines());
    });
    this.form.controls.discount_amount.valueChanges.subscribe((amount) =>
      this.discountAmount.set(amount),
    );
    this.form.controls.purchase_price.valueChanges.subscribe((price) => {
      this.purchaseBasePrice.set(price);
    });
    this.updatePurchasePriceEditability();
  }

  setReceiptMode(mode: 'external' | 'self'): void {
    if (this.form.controls.receipt_mode.value === mode) return;
    this.form.controls.receipt_mode.setValue(mode);
    this.form.controls.receipt_mode.markAsDirty();
    this.form.controls.supplier_id.setValue(null);
    this.form.controls.seller_name.setValue('');
    this.updateSellerRequirement(mode);
  }

  protected updateSellerRequirement(mode: 'external' | 'self'): void {
    this.form.controls.supplier_id.setValidators(mode === 'external' ? [Validators.required] : []);
    this.form.controls.supplier_id.updateValueAndValidity({ emitEvent: false });
  }

  selectPurchaseType(type: PurchaseType): void {
    if (this.form.controls.type.value === type) return;
    this.form.controls.type.setValue(type);
    this.form.controls.type.markAsDirty();
  }
  protected navigationDraft(
    editor: PurchaseLineEditorComponent,
    localDraftId: string | undefined,
  ): PurchaseNavigationDraft {
    return {
      requestId: this.requestId,
      localDraftId,
      form: this.form.getRawValue(),
      lines: editor.getDrafts(),
      costs: this.costDrafts(),
      formDirty: this.form.dirty,
    };
  }
  protected restoreNavigationDraft(
    editor: PurchaseLineEditorComponent,
    draft: PurchaseNavigationDraft,
  ): void {
    this.form.reset(draft.form);
    this.updateSellerRequirement(draft.form.receipt_mode);
    if (draft.formDirty) this.form.markAsDirty();
    this.costDrafts.set(draft.costs);
    this.initialCostDrafts.set(draft.costs);
    this.purchaseLines.set(draft.lines);
    editor.resetToLines(draft.lines);
    this.updateAdditionalCostsValidity();
  }
  protected restoreOfflineValues(
    draft: OfflinePurchaseDraft,
    editor: PurchaseLineEditorComponent,
  ): void {
    if (draft.review) this.form.patchValue(draft.review.form);
    if (!draft.review || draft.content.purchaseDate !== draft.review.content.purchaseDate)
      this.form.controls.purchase_date.setValue(draft.content.purchaseDate);
    if (
      !draft.review ||
      draft.content.notes !== draft.review.content.notes ||
      draft.content.sellerNote !== draft.review.content.sellerNote
    )
      this.form.controls.notes.setValue(offlinePurchaseNotes(draft.content));
    const lines =
      draft.review &&
      JSON.stringify(draft.review.content.lines) === JSON.stringify(draft.content.lines)
        ? (draft.review.lines as readonly PurchaseLineDraft[])
        : offlinePurchaseLines(
            draft.content,
            draft.review?.lines as readonly PurchaseLineDraft[] | undefined,
          );
    this.purchaseLines.set(lines);
    editor.resetToLines(lines);
    if (draft.review) {
      this.pendingDocuments.set(draft.review.documents ?? []);
      this.costDrafts.set(draft.review.costs as readonly PurchaseCostDraft[]);
      this.initialCostDrafts.set(draft.review.costs as readonly PurchaseCostDraft[]);
    }
    this.form.markAsDirty();
    this.updateSellerRequirement(this.form.controls.receipt_mode.value);
    this.updateAdditionalCostsValidity();
  }

  protected resetDraftValues(existing: Purchase): void {
    this.lineIdMap().clear();
    this.form.reset({
      receipt_mode: existing.receipt_mode ?? 'external',
      seller_name: existing.receipt_mode === 'self' ? (existing.seller_name ?? '') : '',
      type: existing.type,
      content_status: existing.content_status ?? 'known',
      pricing_mode:
        existing.pricing_mode ?? (existing.type === 'mystery_pack' ? 'total' : 'individual'),
      supplier_reference: existing.supplier_reference ?? '',
      discount_amount: existing.discount_amount ?? 0,
      title: existing.title,
      source_id: existing.source_id ?? null,
      supplier_id: existing.supplier_id ?? null,
      purchase_date: existing.purchase_date,
      purchase_price: existing.purchase_price,
      notes: existing.notes ?? '',
      tracking_number: existing.tracking_number ?? '',
      tracking_carrier: existing.tracking_carrier ?? null,
    });
    this.updateSellerRequirement(existing.receipt_mode ?? 'external');

    // Ohne die vorhandenen Zeilen waere das Speichern ein Loeschen: Der
    // Dialog schickt immer die vollstaendige Liste.
    const existingCosts: readonly PurchaseCostDraft[] = (existing.costs ?? []).map((cost) => ({
      type: isPurchaseCostType(cost.type) ? cost.type : 'other',
      amount: Number(cost.amount),
      description: cost.description ?? '',
      taxTreatment: cost.tax_treatment ?? null,
      allocationMethod:
        cost.allocation_method === 'direct'
          ? 'direct'
          : cost.allocation_method === 'quantity'
            ? 'by_quantity'
            : 'by_value',
      targetPurchaseLineId: cost.target_purchase_line_id ?? null,
    }));
    this.initialCostDrafts.set(existingCosts);
    this.costDrafts.set(existingCosts);
    this.baselineCostDrafts.set(existingCosts);
    const existingLines: readonly PurchaseLineDraft[] = (existing.purchase_lines ?? []).map(
      (line) => ({
        draftId: line.id,
        catalogProductId: line.catalog_product_id ?? null,
        titleSnapshot: line.title_snapshot,
        ean: line.ean_snapshot ?? null,
        positionKind: line.position_kind ?? 'stock',
        lineKind: line.line_kind,
        isPackage: line.is_package ?? false,
        orderedQuantity: line.ordered_quantity,
        condition: (line.condition_snapshot ?? 'used') as ItemCondition,
        priceMode: line.price_mode ?? 'priced',
        unitPurchasePrice: line.unit_purchase_price,
        lineTotal: line.line_total,
        estimatedMarketValue: line.estimated_market_value ?? null,
        structuralLocked: line.received_quantity > 0,
      }),
    );
    for (const line of existingLines) {
      if (line.draftId) this.lineIdMap().set(line.draftId, line.draftId);
    }
    this.purchaseLines.set(existingLines);
    this.baselinePurchaseLines.set(existingLines);
    this.lineEditor()?.resetToLines(existingLines);
    this.updateAdditionalCostsValidity();
    if (existingLines.length > 0) this.updatePurchaseBasePriceFromLines(existingLines);
    this.updatePurchasePriceEditability();
  }

  protected hasChangedLinesOrCosts(): boolean {
    return (
      !purchaseLinesEqual(this.purchaseLines(), this.baselinePurchaseLines()) ||
      !purchaseCostsEqual(this.costDrafts(), this.baselineCostDrafts())
    );
  }

  protected purchasePayload(
    existing: Purchase | null,
    supplier: Supplier | undefined,
    detectCarrier: (value: string) => TrackingCarrier | null,
  ): CreatePurchasePayload {
    const purchaseLines = this.purchaseLines();
    const f = this.form.getRawValue();
    const sellerSnapshot = supplier ? sellerSnapshotFromSupplier(supplier) : null;
    const isSelfReceipt = f.receipt_mode === 'self';
    const existingSeller =
      !isSelfReceipt &&
      f.supplier_id &&
      f.supplier_id === existing?.supplier_id &&
      existing.receipt_mode !== 'self'
        ? existing
        : null;
    return {
      receipt_mode: f.receipt_mode,
      type: f.type,
      request_id: this.requestId,
      content_status: f.content_status,
      pricing_mode: f.pricing_mode,
      shipment_status: existing?.shipment_status,
      tracking_status: existing?.tracking_status,
      cost_allocation_mode: existing?.cost_allocation_mode,
      supplier_reference: f.supplier_reference.trim() || null,
      discount_amount: f.discount_amount,
      title: '',
      source_id: f.source_id,
      supplier_id: f.supplier_id,
      purchase_date: f.purchase_date,
      // Die sichtbare Zwischensumme ist bei offenen Einzelpreisen noch kein vollständiger Warenbetrag.
      purchase_price:
        f.pricing_mode === 'individual' &&
        purchaseLines.some(
          (line) =>
            line.priceMode === 'open' ||
            line.priceMode === 'unpriced_mystery' ||
            line.unitPurchasePrice === null ||
            line.lineTotal === null,
        )
          ? null
          : f.purchase_price,
      tracking_number: f.tracking_number?.trim() || null,
      tracking_carrier:
        f.tracking_carrier || (f.tracking_number ? detectCarrier(f.tracking_number) : null),
      seller_type: isSelfReceipt
        ? null
        : (sellerSnapshot?.seller_type ?? existingSeller?.seller_type ?? null),
      seller_name: isSelfReceipt
        ? f.seller_name.trim() || null
        : (sellerSnapshot?.seller_name ?? existingSeller?.seller_name ?? null),
      seller_street: isSelfReceipt
        ? null
        : (sellerSnapshot?.seller_street ?? existingSeller?.seller_street ?? null),
      seller_address_extra: isSelfReceipt
        ? null
        : (sellerSnapshot?.seller_address_extra ?? existingSeller?.seller_address_extra ?? null),
      seller_postal_code: isSelfReceipt
        ? null
        : (sellerSnapshot?.seller_postal_code ?? existingSeller?.seller_postal_code ?? null),
      seller_city: isSelfReceipt
        ? null
        : (sellerSnapshot?.seller_city ?? existingSeller?.seller_city ?? null),
      seller_country_code: isSelfReceipt
        ? null
        : (sellerSnapshot?.seller_country_code ?? existingSeller?.seller_country_code ?? null),
      notes: f.notes.trim() || null,
      initial_costs: this.costDrafts().filter((cost) => cost.amount > 0),
      single_item_condition: f.single_item_condition,
      single_item_expected_value: f.single_item_expected_value || undefined,
      purchase_lines: purchaseLines,
    };
  }

  onPurchaseLinesChanged(lines: readonly PurchaseLineDraft[]): void {
    const lineIds = this.lineIdMap();
    const persistedLines = lines.map((line) => {
      const persistedId = line.draftId ? lineIds.get(line.draftId) : undefined;
      return persistedId ? { ...line, draftId: persistedId } : line;
    });
    this.purchaseLines.set(persistedLines);
    this.updateAdditionalCostsValidity();
    this.updatePurchasePriceEditability();
    this.updatePurchaseBasePriceFromLines(persistedLines);
  }

  onCostsChanged(costs: readonly PurchaseCostDraft[]): void {
    this.costDrafts.set(costs);
    this.updateAdditionalCostsValidity();
  }

  protected updateAdditionalCostsValidity(): void {
    const availableLineIds = new Set(
      this.purchaseLines().flatMap((line) => (line.draftId ? [line.draftId] : [])),
    );
    this.areAdditionalCostsValid.set(
      this.costDrafts().every(
        (cost) =>
          cost.allocationMethod !== 'direct' ||
          (cost.targetPurchaseLineId !== null && availableLineIds.has(cost.targetPurchaseLineId)),
      ),
    );
  }

  private updatePurchaseBasePriceFromLines(lines: readonly PurchaseLineDraft[]): void {
    if (this.form.controls.pricing_mode.value === 'total') return;

    if (lines.length === 0) {
      this.form.controls.purchase_price.setValue(null, { emitEvent: false });
      this.purchaseBasePrice.set(null);
      return;
    }

    const knownTotals = lines
      .map((line) => line.lineTotal)
      .filter((value): value is number => value !== null);
    const purchaseBasePrice = Number(knownTotals.reduce((sum, value) => sum + value, 0).toFixed(2));
    this.form.controls.purchase_price.setValue(purchaseBasePrice, { emitEvent: false });
    this.purchaseBasePrice.set(purchaseBasePrice);
  }

  protected capturePersistedBaseline(): void {
    this.baselinePurchaseLines.set(this.purchaseLines());
    this.baselineCostDrafts.set(this.costDrafts());
    this.form.markAsPristine();
  }

  private updatePurchasePriceEditability(): void {
    const purchasePrice = this.form.controls.purchase_price;
    if (this.form.controls.pricing_mode.value === 'total' || this.purchaseLines().length === 0) {
      purchasePrice.enable({ emitEvent: false });
      this.purchaseBasePrice.set(purchasePrice.value);
      return;
    }
    purchasePrice.disable({ emitEvent: false });
    this.purchaseBasePrice.set(purchasePrice.value);
  }

  protected adoptPersistedLineIds(
    purchase: Purchase,
    submittedLines?: readonly PurchaseLineDraft[],
  ): void {
    const persistedLines = purchase.purchase_lines ?? [];
    const currentLines = this.purchaseLines();
    if (persistedLines.length !== (submittedLines ?? currentLines).length) return;

    const lineIds = this.lineIdMap();
    const available = [...persistedLines];
    for (const line of submittedLines ?? currentLines) {
      const matchingIndex = submittedLines
        ? available.findIndex(
            (persisted) =>
              persisted.catalog_product_id === line.catalogProductId &&
              persisted.title_snapshot === line.titleSnapshot.trim() &&
              (persisted.ean_snapshot ?? null) === (line.ean ?? null) &&
              (persisted.position_kind ?? 'stock') === (line.positionKind ?? 'stock') &&
              persisted.line_kind === line.lineKind &&
              persisted.ordered_quantity === line.orderedQuantity &&
              persisted.unit_purchase_price === line.unitPurchasePrice &&
              persisted.line_total === line.lineTotal &&
              (persisted.condition_snapshot ?? null) === (line.condition ?? null) &&
              persisted.price_mode === line.priceMode &&
              Boolean(persisted.is_package) === Boolean(line.isPackage),
          )
        : 0;
      if (matchingIndex < 0) continue;
      const persistedId = available.splice(matchingIndex, 1)[0].id;
      if (line.draftId) lineIds.set(line.draftId, persistedId);
      lineIds.set(persistedId, persistedId);
    }
    const rebasedLines = currentLines.map((line) => {
      const persistedId = line.draftId ? lineIds.get(line.draftId) : undefined;
      return persistedId ? { ...line, draftId: persistedId } : line;
    });
    this.purchaseLines.set(rebasedLines);
    if (submittedLines && this.lineEditor()?.rebaseDraftIds)
      this.lineEditor()?.rebaseDraftIds(lineIds);

    const rebasedCosts = this.costDrafts().map((cost) => {
      if (cost.allocationMethod !== 'direct' || !cost.targetPurchaseLineId) return cost;
      return {
        ...cost,
        targetPurchaseLineId: lineIds.get(cost.targetPurchaseLineId) ?? cost.targetPurchaseLineId,
      };
    });
    this.costDrafts.set(rebasedCosts);
    this.initialCostDrafts.set(rebasedCosts);
  }

  private lineIdMap(): Map<string, string> {
    this.persistedLineIdsByDraftId ??= new Map<string, string>();
    return this.persistedLineIdsByDraftId;
  }
}
