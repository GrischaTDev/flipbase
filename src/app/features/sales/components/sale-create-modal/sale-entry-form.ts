import { remainingLineQuantity } from '../../utils/sale-article-selection';
import { type Signal, computed, inject, signal } from '@angular/core';
import { Validators } from '@angular/forms';
import { toSignal } from '@angular/core/rxjs-interop';
import { Sale, SaleCostCategory, ShippingMode } from '../../../../core/models/flipbase.models';
import { LegacySaleReconciliation, SaleTarget } from '../../../../core/models/sale-target.models';
import { CreateSalePayload, RecordSaleInput } from '../../../../core/services/sales.service';
import { InventoryService } from '../../../../core/services/inventory.service';
import { StockService } from '../../../../core/services/stock.service';
import { calculateSaleMetrics } from '../../../../core/utils/sale-metrics';
import { SelectOption } from '../../../../shared/components/custom-select/custom-select.component';
import {
  isVintedSaleDraftCancelled,
  type SaleDraft,
  type SaleDraftSnapshot,
} from '../../models/sale-draft.models';
import type { ExternalSaleEntryDraft } from '../../models/external-sale-entry.models';
import {
  SaleLineForm,
  ShippingFormMode,
  createSaleForm,
  createLineForm,
  createAdditionalCostForm,
  targetValue,
  isFreeLine,
  freeTitle,
} from './sale-form-controls';

/** Formulareingaben, Positionsgrenzen und Kosten für die Verkaufserfassung. */
export abstract class SaleEntryForm {
  abstract readonly sale: Signal<Sale | null>;
  abstract readonly legacyReconciliation: Signal<LegacySaleReconciliation | null>;
  abstract readonly externalDraft: Signal<ExternalSaleEntryDraft | null>;
  abstract readonly draft: Signal<SaleDraft | null>;
  abstract shopActive(): boolean;

  readonly purchaseReferences = signal<ReadonlyMap<SaleLineForm, string>>(new Map());
  setPurchaseReference(line: SaleLineForm, value: string | null): void {
    this.purchaseReferences.update((current) => new Map(current).set(line, value ?? ''));
    this.form.markAsDirty();
  }
  readonly draftId = signal<string | null>(null);
  protected readonly vintedLineTitles = signal<ReadonlyMap<SaleLineForm, string>>(new Map());
  vintedSource() {
    return this.draft?.()?.vintedSource;
  }

  readonly showVintedStockLinks = computed(
    () =>
      !!this.vintedSource() &&
      this.shopActive() &&
      !this.istBearbeitung() &&
      !this.legacyReconciliation(),
  );

  vintedDraftCancelled(): boolean {
    return isVintedSaleDraftCancelled(this.vintedSource());
  }

  draftSnapshot(): SaleDraftSnapshot {
    const raw = this.form.getRawValue();
    const references = this.purchaseReferences();
    const vintedSource = this.vintedSource();
    return {
      version: 1,
      lines: this.lines.controls
        .filter((line) => vintedSource || !!line.controls.target.value)
        .map((line) => ({
          target: line.controls.target.value,
          quantity: line.controls.quantity.value,
          unitSalePrice: line.controls.unitSalePrice.value,
          purchaseId: references.get(line) || null,
          ...(vintedSource && { sourceTitle: this.vintedLineTitles().get(line) ?? null }),
        })),
      platform: raw.platform,
      saleDate: raw.saleDate,
      platformFee: raw.platformFee,
      shippingCost: raw.shippingCost,
      shippingRevenue: raw.shippingRevenue,
      shippingMode: raw.shippingMode,
      additionalCosts: raw.additionalCosts.map((cost) => ({
        category: cost.category,
        description: cost.description,
        amount: cost.amount,
      })),
      externalOrderId: raw.externalOrderId,
      buyerNotes: raw.buyerNotes,
    };
  }

  readonly inventoryService = inject(InventoryService);
  readonly stockService = inject(StockService);
  readonly isSubmitting = signal(false);
  readonly istBearbeitung = computed(() => this.sale() !== null);
  readonly versandOptionen: SelectOption<ShippingMode>[] = [
    { value: 'seller_arranged', label: 'Eigener Versand' },
    { value: 'platform_prepaid', label: 'Versandschein der Plattform' },
    { value: 'pickup', label: 'Abholung' },
  ];
  readonly kostenKategorieOptionen: SelectOption<SaleCostCategory>[] = [
    { value: 'packaging', label: 'Verpackung' },
    { value: 'payment_fee', label: 'Zahlungsgebühr' },
    { value: 'promotion', label: 'Verkaufsförderung' },
    { value: 'other', label: 'Sonstige Kosten' },
  ];
  protected ownedQuantity(kind: 'catalogProductId' | 'inventoryItemId', id: string): number {
    return (this.externalDraft()?.reservations ?? []).reduce(
      (sum, row) =>
        sum +
        ((
          kind === 'catalogProductId'
            ? 'catalogProductId' in row.target && row.target.catalogProductId === id
            : 'inventoryItemId' in row.target && row.target.inventoryItemId === id
        )
          ? row.quantity
          : 0),
      0,
    );
  }
  readonly form = createSaleForm();
  readonly lines = this.form.controls.lines;
  readonly additionalCosts = this.form.controls.additionalCosts;
  protected readonly formValue = toSignal(this.form.valueChanges, {
    initialValue: this.form.getRawValue(),
  });
  readonly showShippingSection = computed(() => {
    this.formValue();
    return !!this.form.controls.platform.value || this.istBearbeitung() || !!this.externalDraft();
  });
  readonly isVintedShipping = computed(() => {
    this.formValue();
    return (
      this.form.controls.platform.value === 'vinted' &&
      !this.istBearbeitung() &&
      !this.externalDraft() &&
      (!this.vintedSource() || this.form.controls.shippingMode.value === 'platform_prepaid')
    );
  });
  readonly showPlatformFee = computed(() => {
    this.formValue();
    return (
      this.istBearbeitung() ||
      (!!this.externalDraft() && this.lines.controls.some((line) => !this.isFreeLine(line))) ||
      ['ebay', 'stockx'].includes(this.form.controls.platform.value)
    );
  });
  readonly showShippingAmounts = computed(() => {
    this.formValue();
    return (
      this.istBearbeitung() ||
      !!this.externalDraft() ||
      (!this.isVintedShipping() &&
        ['seller_arranged', 'unknown'].includes(this.form.controls.shippingMode.value))
    );
  });
  readonly hasSelectedSaleLines = computed(() => {
    this.formValue();
    return this.lines.controls.some((line) => !!line.controls.target.value);
  });
  readonly freePurchaseLines = computed(() => {
    this.formValue();
    return this.externalDraft() ? [] : this.lines.controls.filter((line) => this.isFreeLine(line));
  });
  readonly purchaseSummary = computed<'linked' | 'unlinked' | 'hidden'>(() => {
    this.formValue();
    const references = this.purchaseReferences();
    const sale = this.sale();
    const hasLinkedPurchase =
      !!sale?.lines?.some(
        (line) => line.purchase_id || line.catalog_product_id || line.inventory_item_id,
      ) ||
      !!sale?.inventory_item_id ||
      this.lines.controls.some((line) => {
        const target = line.controls.target.value;
        return this.isFreeLine(line)
          ? !!references.get(line)
          : /^(inventory|catalog):.+/.test(target);
      });

    if (!this.shopActive()) return hasLinkedPurchase ? 'linked' : 'hidden';
    const hasUnlinkedVintedLine =
      this.showVintedStockLinks() &&
      this.lines.controls.some((line) => !line.controls.target.value);
    return hasLinkedPurchase && !hasUnlinkedVintedLine ? 'linked' : 'unlinked';
  });
  readonly versandAuswahl = computed<SelectOption<ShippingFormMode>[]>(() => {
    this.formValue();
    const options: SelectOption<ShippingFormMode>[] = [...this.versandOptionen];
    if (this.form.controls.shippingMode.value === 'unknown') {
      options.push({
        value: 'unknown',
        label: this.externalDraft() ? 'Versandart nicht angegeben' : 'Nicht bekannt (Altdaten)',
      });
    }
    return options;
  });
  readonly totalPrice = computed(() => {
    this.formValue();
    return this.lines.controls.reduce(
      (sum, line) => sum + line.controls.quantity.value * (line.controls.unitSalePrice.value ?? 0),
      0,
    );
  });
  readonly grossRevenue = computed(() => {
    this.formValue();
    return Number((this.totalPrice() + this.form.controls.shippingRevenue.value).toFixed(2));
  });
  readonly liveMetrics = computed(() => {
    this.formValue();
    const raw = this.form.getRawValue();
    const lineCosts = this.lines.controls.map((line) => this.lineCost(line));
    const costOfGoods = lineCosts.some((cost) => cost === null)
      ? null
      : lineCosts.reduce<number>((sum, cost) => sum + (cost ?? 0), 0);
    const additionalCosts = this.additionalCostTotal();
    const metrics = calculateSaleMetrics({
      itemRevenue: this.totalPrice(),
      buyerShippingRevenue: raw.shippingRevenue,
      costOfGoodsSold: costOfGoods,
      platformFees: raw.platformFee ?? 0,
      sellerShippingCost: raw.shippingCost ?? 0,
      extraCosts: [{ amount: additionalCosts }],
    });
    const costsConfirmed =
      !this.externalDraft() || (raw.platformFee !== null && raw.shippingCost !== null);
    const totalCosts =
      costOfGoods === null || !costsConfirmed
        ? null
        : Number((costOfGoods + metrics.sellingCosts).toFixed(2));
    return {
      costOfGoods,
      sellingCosts: costsConfirmed ? metrics.sellingCosts : null,
      totalCosts,
      profit: costsConfirmed ? metrics.resultAfterDirectCosts : null,
      margin: costsConfirmed ? metrics.marginPercent : null,
    };
  });

  private isApplyingShippingDefault = false;
  protected hasExplicitShippingMode = false;
  isFreeLine(line: SaleLineForm): boolean {
    return isFreeLine(line);
  }
  freeTitle(line: SaleLineForm): string {
    return freeTitle(line);
  }
  setFreeTitle(line: SaleLineForm, title: string): void {
    line.controls.target.setValue('free:' + title);
    line.controls.target.setErrors(title.trim() ? null : { required: true });
    this.form.markAsDirty();
  }
  addFreeLine(): void {
    if (this.externalDraft() || this.isSubmitting()) return;
    let line = this.lines.controls.find((entry) => !entry.controls.target.value);
    if (!line) {
      this.addLine();
      line = this.lines.at(this.lines.length - 1);
    }
    line.controls.target.setValue('free:');
    this.updateQuantityValidator(line);
    this.form.markAsDirty();
  }

  setExternalLineFree(line: SaleLineForm): void {
    const draft = this.externalDraft();
    const index = this.lines.controls.indexOf(line);
    const source = draft?.lines[index];
    if (!draft || !source || this.isSubmitting()) return;
    this.lines.controls.forEach((group, position) => {
      if (draft.lines[position].sourceLineId === source.sourceLineId)
        this.setFreeTitle(group, draft.lines[position].title);
    });
  }
  addLine(): void {
    if (this.externalDraft()) return;
    this.lines.push(createLineForm());
  }
  addAdditionalCost(): void {
    this.additionalCosts.push(createAdditionalCostForm());
  }
  removeAdditionalCost(index: number): void {
    this.additionalCosts.removeAt(index);
  }
  removeLine(index: number): void {
    if (
      this.externalDraft() ||
      this.istBearbeitung() ||
      this.legacyReconciliation() ||
      this.isSubmitting()
    )
      return;
    if (!this.lines.controls[index]) return;
    if (this.lines.length === 1) {
      const line = this.lines.at(0);
      line.reset({ target: '', quantity: 1, unitSalePrice: 0 });
      this.updateQuantityValidator(line);
      this.form.markAsDirty();
      return;
    }
    this.lines.removeAt(index);
    this.form.markAsDirty();
  }
  onTargetChange(index: number, value: string): void {
    if (this.istBearbeitung() || this.legacyReconciliation()) return;
    const line = this.lines.at(index);
    const draft = this.externalDraft();
    if (draft) {
      const sourceLineId = draft.lines[index]?.sourceLineId;
      if (!sourceLineId) return;
      this.lines.controls.forEach((entry, current) => {
        if (draft.lines[current]?.sourceLineId === sourceLineId) {
          entry.controls.target.setValue(value);
          this.updateQuantityValidator(entry);
        }
      });
      return;
    }
    line.controls.target.setValue(value);
    this.updateQuantityValidator(line);
  }
  targetForLine(line: SaleLineForm): SaleTarget | null {
    return this.parseTarget(line.controls.target.value);
  }
  availableQuantity(line: SaleLineForm): number | null {
    if (this.isFreeLine(line)) return null;
    if (this.istBearbeitung()) return line.controls.quantity.value;
    if (this.legacyReconciliation()) return 1;
    const target = this.targetForLine(line);
    if (!target) return null;
    const capacity = target.kind === 'catalog_product' ? target.availableQuantity : 1;
    return remainingLineQuantity(
      capacity,
      this.lines.controls.map((entry) => entry.getRawValue()),
      line.controls.target.value,
      this.lines.controls.indexOf(line),
    );
  }

  protected applyDraft(draft: SaleDraft): void {
    const snapshot = draft.snapshot;
    this.draftId.set(draft.id);
    this.lines.clear();
    this.purchaseReferences.set(new Map());
    const vintedLineTitles = new Map<SaleLineForm, string>();
    for (const source of snapshot.lines.length
      ? snapshot.lines
      : [{ target: '', quantity: 1, unitSalePrice: 0, purchaseId: null }]) {
      const line = createLineForm();
      const isFreeTarget = source.target.startsWith('free:');
      let target = source.target;
      if (draft.vintedSource) {
        const sourceTitle = source.sourceTitle ?? (isFreeTarget ? source.target.slice(5) : '');
        if (sourceTitle) vintedLineTitles.set(line, sourceTitle);
        if (this.shopActive() && isFreeTarget) target = '';
        if (!this.shopActive() && !isFreeTarget) target = 'free:' + sourceTitle;
      }
      line.setValue({
        target,
        quantity: source.quantity,
        unitSalePrice: source.unitSalePrice,
      });
      this.lines.push(line);
      const purchaseId = source.purchaseId;
      if (purchaseId && target === source.target)
        this.purchaseReferences.update((current) => new Map(current).set(line, purchaseId));
      this.updateQuantityValidator(line);
    }
    this.vintedLineTitles?.set(vintedLineTitles);
    this.additionalCosts.clear();
    for (const cost of snapshot.additionalCosts)
      this.additionalCosts.push(createAdditionalCostForm(cost));
    // Die gespeicherte Versandart gilt; der Plattform-Standard soll sie nicht überschreiben.
    this.hasExplicitShippingMode = true;
    this.form.patchValue({
      platform: snapshot.platform,
      saleDate: snapshot.saleDate,
      platformFee: snapshot.platformFee,
      shippingCost: snapshot.shippingCost,
      shippingRevenue: snapshot.shippingRevenue,
      shippingMode: snapshot.shippingMode,
      externalOrderId: snapshot.externalOrderId,
      buyerNotes: snapshot.buyerNotes,
    });
    if (draft.vintedSource) {
      this.form.controls.platform.disable({ emitEvent: false });
      this.form.controls.externalOrderId.disable({ emitEvent: false });
    }
    this.form.markAsPristine();
  }

  protected validatedLegacyInput(
    reconciliation: LegacySaleReconciliation,
    input: RecordSaleInput,
  ): RecordSaleInput {
    const line = input.lines[0];
    if (
      input.lines.length !== 1 ||
      line?.inventoryItemId !== reconciliation.inventoryItemId ||
      line.quantity !== 1
    ) {
      throw new Error('Der historische Verkaufsnachtrag ist unvollständig oder wurde verändert.');
    }
    return input;
  }
  protected legacyUpdatePayload(): CreateSalePayload {
    const raw = this.form.getRawValue();
    const target = this.targetForLine(this.lines.at(0));
    if (!target || target.kind !== 'inventory_item')
      throw new Error('Bestehende Mengenverkäufe können nicht nachträglich geändert werden.');
    return {
      inventory_item_id: target.inventoryItemId,
      platform: raw.platform,
      sale_price: this.grossRevenue(),
      sale_date: raw.saleDate,
      platform_fee: raw.platformFee ?? 0,
      shipping_cost: raw.shippingCost ?? 0,
      packaging_cost: this.costTotalFor('packaging'),
      other_costs: this.costTotalExcept('packaging'),
      external_order_id: raw.externalOrderId.trim() || null,
      buyer_notes: raw.buyerNotes.trim() || null,
    };
  }
  protected fillExistingSale(sale: Sale): void {
    this.hasExplicitShippingMode = true;
    const sources = sale.lines?.length
      ? sale.lines.map((line) => ({
          target: line.catalog_product_id
            ? targetValue({
                kind: 'catalog_product',
                catalogProductId: line.catalog_product_id,
                title: line.title_snapshot,
                availableQuantity: line.quantity,
              })
            : targetValue({
                kind: 'inventory_item',
                inventoryItemId: line.inventory_item_id ?? '',
                title: line.title_snapshot,
              }),
          quantity: line.quantity,
          unitSalePrice: line.unit_sale_price,
        }))
      : sale.inventory_item_id
        ? [
            {
              target: targetValue({
                kind: 'inventory_item',
                inventoryItemId: sale.inventory_item_id,
                title: sale.inventory_item?.title ?? 'Artikel',
              }),
              quantity: 1,
              unitSalePrice: sale.sale_price,
            },
          ]
        : [];
    this.lines.clear();
    sources.forEach((source) => {
      const line = createLineForm();
      line.setValue(source);
      line.controls.target.disable({ emitEvent: false });
      line.controls.quantity.disable({ emitEvent: false });
      this.updateQuantityValidator(line);
      this.lines.push(line);
    });
    if (this.lines.length === 0) this.addLine();
    this.additionalCosts.clear();
    if (sale.cost_entries?.length) {
      sale.cost_entries.forEach((cost) => {
        this.additionalCosts.push(
          createAdditionalCostForm({
            category: cost.category,
            description: cost.description ?? '',
            amount: cost.amount,
          }),
        );
      });
    } else {
      if ((sale.packaging_cost ?? 0) > 0) {
        this.additionalCosts.push(
          createAdditionalCostForm({ category: 'packaging', amount: sale.packaging_cost }),
        );
      }
      if ((sale.other_costs ?? 0) > 0) {
        this.additionalCosts.push(
          createAdditionalCostForm({
            category: 'other',
            description: 'Übernommene Altdaten-Kosten',
            amount: sale.other_costs,
          }),
        );
      }
    }
    this.form.patchValue({
      platform: sale.platform,
      saleDate: sale.sale_date,
      platformFee: sale.platform_fee ?? 0,
      shippingCost: sale.shipping_cost ?? 0,
      shippingRevenue: sale.shipping_revenue ?? 0,
      shippingMode: sale.shipping_mode ?? 'unknown',
      packagingCost: sale.packaging_cost ?? 0,
      otherCosts: sale.other_costs ?? 0,
      externalOrderId: sale.external_order_id ?? '',
      buyerNotes: sale.buyer_notes ?? '',
    });
  }
  protected setLineTarget(index: number, target: SaleTarget): void {
    if (this.externalDraft()) {
      this.onTargetChange(index, targetValue(target));
      return;
    }
    const line = this.lines.at(index);
    line.controls.target.setValue(targetValue(target));
    line.controls.quantity.setValue(1);
    if (this.legacyReconciliation()) {
      line.controls.target.disable({ emitEvent: false });
      line.controls.quantity.disable({ emitEvent: false });
    }
    this.updateQuantityValidator(line);
  }
  protected updateQuantityValidator(line: SaleLineForm): void {
    const available = this.availableQuantity(line);
    line.controls.quantity.setValidators([
      Validators.required,
      Validators.min(1),
      (control) => (Number.isSafeInteger(control.value) ? null : { integer: true }),
      ...(available === null ? [] : [Validators.max(available)]),
    ]);
    line.controls.quantity.updateValueAndValidity({ emitEvent: false });
  }
  private lineCost(line: SaleLineForm): number | null {
    const target = this.targetForLine(line);
    const quantity = line.controls.quantity.value;
    if (!target) return null;
    const item =
      target.kind === 'inventory_item'
        ? this.inventoryService.items().find((entry) => entry.id === target.inventoryItemId)
        : undefined;
    const unitCost =
      target.kind === 'catalog_product'
        ? this.stockService
            .positions()
            .find((position) => position.catalog_product_id === target.catalogProductId)
            ?.oldest_available_unit_cost
        : item?.allocated_purchase_cost == null
          ? null
          : (item.total_item_cost ?? item.allocated_purchase_cost);
    return typeof unitCost === 'number' && Number.isFinite(unitCost) && unitCost >= 0
      ? unitCost * quantity
      : null;
  }
  private additionalCostTotal(): number {
    return Number(
      this.additionalCosts.controls
        .reduce((sum, cost) => sum + cost.controls.amount.value, 0)
        .toFixed(2),
    );
  }
  protected costTotalFor(category: SaleCostCategory): number {
    return Number(
      this.additionalCosts.controls
        .filter((cost) => cost.controls.category.value === category)
        .reduce((sum, cost) => sum + cost.controls.amount.value, 0)
        .toFixed(2),
    );
  }
  private costTotalExcept(category: SaleCostCategory): number {
    return Number(
      this.additionalCosts.controls
        .filter((cost) => cost.controls.category.value !== category)
        .reduce((sum, cost) => sum + cost.controls.amount.value, 0)
        .toFixed(2),
    );
  }
  private applyShippingDefault(platform: string): void {
    const isNewManualSale = !this.istBearbeitung() && !this.externalDraft() && !this.vintedSource();
    if (isNewManualSale) {
      if (['ebay', 'stockx'].includes(platform)) {
        this.form.controls.platformFee.enable({ emitEvent: false });
      } else {
        this.form.controls.platformFee.setValue(0, { emitEvent: false });
        this.form.controls.platformFee.disable({ emitEvent: false });
      }
    } else {
      this.form.controls.platformFee.enable({ emitEvent: false });
    }
    const useVintedShipping = isNewManualSale && platform === 'vinted';
    if (this.hasExplicitShippingMode && !useVintedShipping) return;
    if (useVintedShipping) this.hasExplicitShippingMode = false;
    this.isApplyingShippingDefault = true;
    try {
      this.form.controls.shippingMode.setValue(this.shippingDefaultFor(platform));
    } finally {
      this.isApplyingShippingDefault = false;
    }
  }
  private shippingDefaultFor(platform: string): ShippingMode {
    if (platform === 'vinted') return 'platform_prepaid';
    if (platform === 'kleinanzeigen' || platform === 'direct') return 'pickup';
    return 'seller_arranged';
  }
  protected enforceShippingMode(mode: ShippingFormMode): void {
    if (this.externalDraft()) {
      this.form.controls.shippingRevenue.disable({ emitEvent: false });
      this.form.controls.shippingCost.enable({ emitEvent: false });
      return;
    }
    if (mode === 'seller_arranged' || mode === 'unknown') {
      this.form.controls.shippingRevenue.enable({ emitEvent: false });
      this.form.controls.shippingCost.enable({ emitEvent: false });
      return;
    }
    this.form.patchValue({ shippingRevenue: 0, shippingCost: 0 }, { emitEvent: false });
    this.form.controls.shippingRevenue.disable({ emitEvent: false });
    this.form.controls.shippingCost.disable({ emitEvent: false });
  }
  protected parseTarget(value: string): SaleTarget | null {
    if (value.startsWith('catalog:')) {
      const id = value.slice(8);
      const position = this.stockService
        .positions()
        .find((entry) => entry.catalog_product_id === id);
      return position
        ? {
            kind: 'catalog_product',
            catalogProductId: id,
            title: position.title,
            availableQuantity:
              position.available_quantity + this.ownedQuantity('catalogProductId', id),
          }
        : null;
    }
    if (value.startsWith('inventory:')) {
      const id = value.slice(10);
      const item = this.inventoryService.items().find((entry) => entry.id === id);
      return item ? { kind: 'inventory_item', inventoryItemId: id, title: item.title } : null;
    }
    return null;
  }
  protected applyCorrection(original: Sale): void {
    this.lines.clear();
    for (const source of original.lines ?? []) {
      const line = createLineForm();
      line.setValue({
        target: 'free:' + source.title_snapshot,
        quantity: source.quantity,
        unitSalePrice: source.unit_sale_price,
      });
      this.lines.push(line);
      if (source.purchase_id)
        this.purchaseReferences.update((current) =>
          new Map(current).set(line, source.purchase_id!),
        );
    }
    this.additionalCosts.clear();
    for (const cost of original.cost_entries ?? [])
      this.additionalCosts.push(
        createAdditionalCostForm({ ...cost, description: cost.description ?? '' }),
      );
    this.form.patchValue({
      platform: original.platform,
      saleDate: original.sale_date,
      platformFee: original.platform_fee,
      shippingCost: original.shipping_cost,
      shippingMode: original.shipping_mode ?? 'seller_arranged',
      shippingRevenue: original.shipping_revenue ?? 0,
      externalOrderId: original.external_order_id ?? '',
      buyerNotes: original.buyer_notes ?? '',
    });
  }
  protected connectShippingControls(): void {
    this.form.controls.platform.valueChanges.subscribe((platform) =>
      this.applyShippingDefault(platform),
    );
    this.form.controls.shippingMode.valueChanges.subscribe((mode) => {
      if (!this.isApplyingShippingDefault) this.hasExplicitShippingMode = true;
      this.enforceShippingMode(mode);
    });
    this.applyShippingDefault(this.form.controls.platform.value);
  }
  protected prepareSaleInput(
    bookingKey: string,
    correctionSaleId: string | undefined,
    correctionReason: string,
    articleLabel: (line: SaleLineForm) => string,
  ): RecordSaleInput {
    const raw = this.form.getRawValue();
    const additionalCosts = raw.additionalCosts.map((cost) => ({
      category: cost.category,
      description: cost.description.trim() || null,
      amount: cost.amount,
    }));
    return {
      bookingKey,
      ...(this.vintedSource() && { vintedDraftId: this.draftId() ?? undefined }),
      correctionSaleId,
      correctionReason,
      platform: raw.platform,
      saleDate: raw.saleDate,
      platformFee: raw.platformFee ?? 0,
      shippingCost: raw.shippingCost ?? 0,
      shippingRevenue: raw.shippingRevenue,
      shippingMode: raw.shippingMode === 'unknown' ? undefined : raw.shippingMode,
      additionalCosts,
      packagingCost: this.costTotalFor('packaging'),
      otherCosts: Number(
        additionalCosts
          .filter((cost) => cost.category !== 'packaging')
          .reduce((sum, cost) => sum + cost.amount, 0)
          .toFixed(2),
      ),
      externalOrderId: raw.externalOrderId.trim() || null,
      buyerNotes: raw.buyerNotes.trim() || null,
      lines: this.lines.controls.map((line) => {
        if (this.isFreeLine(line))
          return {
            positionKind: 'free' as const,
            purchaseId: this.purchaseReferences?.().get(line) || null,
            titleSnapshot: this.freeTitle(line).trim(),
            quantity: line.controls.quantity.value,
            unitSalePrice: line.controls.unitSalePrice.value ?? 0,
          };
        const target = this.targetForLine(line);
        if (!target) throw new Error('Bitte wähle für jede Position einen Artikel.');
        const value = line.getRawValue();
        return target.kind === 'catalog_product'
          ? {
              catalogProductId: target.catalogProductId,
              titleSnapshot: articleLabel(line),
              quantity: value.quantity,
              unitSalePrice: value.unitSalePrice ?? 0,
            }
          : {
              inventoryItemId: target.inventoryItemId,
              titleSnapshot: articleLabel(line),
              quantity: value.quantity,
              unitSalePrice: value.unitSalePrice ?? 0,
            };
      }),
    };
  }
}
