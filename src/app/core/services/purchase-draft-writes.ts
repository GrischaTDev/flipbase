import {
  Purchase,
  PurchaseCost,
  PurchaseLine,
  CostAllocationMode,
} from '../models/flipbase.models';
import { MutationResult } from '../models/mutation-result.model';
import {
  CreatePurchaseLineInput,
  CreatePurchasePayload,
  CreatePurchaseResult,
} from '../models/purchase-entry';
import {
  normalizePurchaseLines,
  validatePurchaseMoney,
  toPersistedAllocationMethod,
  sellerSnapshotFields,
} from '../models/purchase-line-input';
import { PurchaseWriteTarget, PurchaseEntrySources } from './purchase-write-target';
import { SupabaseService } from './supabase.service';
import { WorkspaceService } from './workspace.service';

export async function createPurchaseDraft(
  { supabase, syncStatus }: PurchaseWriteTarget,
  { workspaceService, sourcesService, suppliersService }: PurchaseEntrySources,
  onCreated: (purchase: Purchase, lines: PurchaseLine[]) => void,
  payload: CreatePurchasePayload,
): Promise<CreatePurchaseResult> {
  const ws = workspaceService.currentWorkspace();
  if (!ws) {
    return {
      status: 'failed',
      data: null,
      error: new Error('Kein aktives Konto'),
      reportedBySyncStatus: false,
      problems: [],
    };
  }

  const moneyError = validatePurchaseMoney(payload);
  if (moneyError) {
    return {
      status: 'failed',
      data: null,
      error: moneyError,
      reportedBySyncStatus: false,
      problems: [],
    };
  }

  const normalizedLines = normalizePurchaseLines(
    payload.purchase_lines ?? [],
    payload.pricing_mode ?? (payload.type === 'mystery_pack' ? 'total' : 'individual'),
  );
  if (normalizedLines.error) {
    return {
      status: 'failed',
      data: null,
      error: normalizedLines.error,
      reportedBySyncStatus: false,
      problems: [],
    };
  }

  const mode: CostAllocationMode = payload.cost_allocation_mode || 'even';
  // Leerzeilen aus dem Formular sind keine Kosten und haetten sonst dauerhaft
  // mit 0 EUR in der Aufstellung des Einkaufs gestanden.
  const kostenZeilen = (payload.initial_costs || [])
    .filter((c) => Number(c.amount) > 0)
    .map((c) => ({
      type: c.type,
      amount: Number(c.amount),
      description: c.description?.trim() || null,
      tax_treatment: c.taxTreatment ?? null,
      allocation_method: toPersistedAllocationMethod(
        payload.pricing_mode === 'total' ? 'by_quantity' : (c.allocationMethod ?? 'by_value'),
      ),
      target_purchase_line_id:
        c.allocationMethod === 'direct' ? (c.targetPurchaseLineId ?? null) : null,
    }));
  const extraCostsSum = kostenZeilen.reduce((acc, c) => acc + c.amount, 0);
  const totalCost =
    payload.purchase_price === null
      ? null
      : Number(
          (payload.purchase_price - (payload.discount_amount ?? 0) + extraCostsSum).toFixed(2),
        );

  // Aus den geladenen Stammdaten, nicht aus dem lokalen Spiegel: Der ist im
  // angemeldeten Betrieb leer, wodurch die frische Kachel weder Quelle noch
  // Lieferant anzeigte, bis die Seite neu geladen wurde.
  const source = payload.source_id
    ? sourcesService.sources().find((s) => s.id === payload.source_id)
    : undefined;
  const supplier = payload.supplier_id
    ? suppliersService.suppliers().find((s) => s.id === payload.supplier_id)
    : undefined;

  const newPurchase: Purchase = {
    id: `pur-${Date.now()}`,
    workspace_id: ws.id,
    source_id: payload.source_id || null,
    supplier_id: payload.supplier_id || null,
    receipt_mode: payload.receipt_mode ?? 'external',
    source,
    supplier,
    type: payload.type,
    title: payload.title.trim(),
    purchase_date: payload.purchase_date,
    purchase_price: payload.purchase_price,
    discount_amount: payload.discount_amount ?? 0,
    content_status: payload.content_status ?? 'known',
    pricing_mode: payload.pricing_mode ?? null,
    shipment_status: payload.shipment_status ?? 'not_shipped',
    supplier_reference: payload.supplier_reference?.trim() || null,
    ...sellerSnapshotFields(payload),
    seller_details_version: 0,
    request_id: payload.request_id ?? null,
    total_purchase_cost: totalCost,
    cost_allocation_mode: mode,
    notes: payload.notes || null,
    tracking_number: payload.tracking_number?.trim() || null,
    tracking_carrier: payload.tracking_carrier || (payload.tracking_number ? 'dhl' : null),
    tracking_status: payload.tracking_status || (payload.tracking_number ? 'in_transit' : null),
    receiving_status: 'draft',
    items_count:
      normalizedLines.data.length > 0
        ? normalizedLines.data.reduce(
            (count, line) => count + (line.isPackage ? 0 : line.orderedQuantity),
            0,
          )
        : payload.items_count || 0,
    costs: kostenZeilen,
    created_at: new Date().toISOString(),
  };

  try {
    const { data, error } = await supabase.client.rpc('create_purchase', {
      p_workspace_id: ws.id,
      p_purchase: {
        request_id: payload.request_id ?? null,
        source_id: payload.source_id || null,
        supplier_id: payload.supplier_id || null,
        receipt_mode: payload.receipt_mode ?? 'external',
        type: payload.type,
        title: payload.title.trim(),
        purchase_date: payload.purchase_date,
        purchase_price: payload.purchase_price,
        discount_amount: payload.discount_amount ?? 0,
        content_status: payload.content_status ?? 'known',
        pricing_mode:
          payload.pricing_mode ?? (payload.type === 'mystery_pack' ? 'total' : 'individual'),
        shipment_status: payload.shipment_status ?? 'not_shipped',
        supplier_reference: payload.supplier_reference?.trim() || null,
        cost_allocation_mode: mode,
        notes: payload.notes?.trim() || null,
        tracking_number: payload.tracking_number?.trim() || null,
        tracking_carrier: payload.tracking_carrier || (payload.tracking_number ? 'dhl' : null),
        tracking_status:
          payload.tracking_status || (payload.tracking_number ? 'in_transit' : 'pending'),
        ...sellerSnapshotFields(payload),
      },
      p_expenses: kostenZeilen.map((cost) => ({
        type: cost.type,
        amount: cost.amount,
        description: cost.description,
        tax_treatment: cost.tax_treatment,
        allocation_method: cost.allocation_method,
        target_purchase_line_ref:
          cost.allocation_method === 'direct' ? cost.target_purchase_line_id : null,
      })),
      p_lines: normalizedLines.data.map((line) => ({
        client_ref: line.draftId ?? null,
        catalog_product_id: line.catalogProductId,
        title_snapshot: line.titleSnapshot,
        ean_snapshot: line.ean ?? null,
        position_kind: line.positionKind ?? 'stock',
        line_kind: line.lineKind,
        is_package: line.isPackage ?? false,
        ordered_quantity: line.orderedQuantity,
        price_mode: line.priceMode ?? 'priced',
        unit_purchase_price: line.unitPurchasePrice,
        line_total: line.lineTotal,
        condition_snapshot: line.condition ?? null,
        estimated_market_value: line.estimatedMarketValue ?? null,
        allocated_additional_cost: line.allocatedAdditionalCost ?? 0,
      })),
    });
    if (error || !data || typeof data !== 'object') {
      const reported = syncStatus.melde(
        'Speichern des Einkaufs',
        error ?? new Error('Der Einkauf wurde nicht zurückgegeben.'),
      );
      return {
        status: 'failed',
        data: null,
        error: reported,
        reportedBySyncStatus: true,
        problems: [],
      };
    }

    const response = data as unknown as Record<string, unknown>;
    const dbPurchase = response['purchase'] as Purchase | undefined;
    if (!dbPurchase?.id) throw new Error('Der Einkauf wurde nicht zurückgegeben.');
    const lines = Array.isArray(response['purchase_lines'])
      ? (response['purchase_lines'] as PurchaseLine[])
      : [];
    // Der RPC speichert EANs bereits; Wiederholungen dürfen die anders sortierte Antwort nicht per Index überschreiben.
    const persistedLines = lines;
    const costs = Array.isArray(response['purchase_costs'])
      ? (response['purchase_costs'] as PurchaseCost[])
      : [];
    const finalPurchase: Purchase = {
      ...newPurchase,
      ...dbPurchase,
      source,
      supplier,
      costs,
      purchase_lines: persistedLines,
      items_count: persistedLines.reduce((count, line) => count + line.ordered_quantity, 0),
      total_purchase_cost: dbPurchase.total_purchase_cost ?? newPurchase.total_purchase_cost,
    };
    onCreated(finalPurchase, persistedLines);
    return {
      status: 'success',
      data: finalPurchase,
      error: null,
      reportedBySyncStatus: false,
      problems: [],
    };
  } catch (error: unknown) {
    const reported = syncStatus.melde('Erstellen des Einkaufs', error);
    return {
      status: 'failed',
      data: null,
      error: reported,
      reportedBySyncStatus: true,
      problems: [],
    };
  }
}

export async function updatePurchaseDraft(
  { supabase, syncStatus }: PurchaseWriteTarget,
  { workspaceService, sourcesService, suppliersService }: PurchaseEntrySources,
  onUpdated: (purchase: Purchase, lines: PurchaseLine[]) => Purchase,
  purchaseId: string,
  payload: CreatePurchasePayload,
): Promise<MutationResult<Purchase>> {
  const workspace = workspaceService.currentWorkspace();
  if (!workspace) {
    return {
      data: null,
      error: new Error('Kein aktives Konto'),
      reportedBySyncStatus: false,
    };
  }

  const moneyError = validatePurchaseMoney(payload);
  if (moneyError) {
    return { data: null, error: moneyError, reportedBySyncStatus: false };
  }

  const normalizedLines = normalizePurchaseLines(
    payload.purchase_lines ?? [],
    payload.pricing_mode ?? (payload.type === 'mystery_pack' ? 'total' : 'individual'),
  );
  if (normalizedLines.error) {
    return { data: null, error: normalizedLines.error, reportedBySyncStatus: false };
  }

  const mode: CostAllocationMode = payload.cost_allocation_mode || 'even';
  const costs = (payload.initial_costs ?? [])
    .filter((cost) => Number(cost.amount) > 0)
    .map((cost) => ({
      type: cost.type,
      amount: Number(cost.amount),
      description: cost.description?.trim() || null,
      tax_treatment: cost.taxTreatment ?? null,
      allocation_method: toPersistedAllocationMethod(
        payload.pricing_mode === 'total' ? 'by_quantity' : (cost.allocationMethod ?? 'by_value'),
      ),
      target_purchase_line_ref:
        cost.allocationMethod === 'direct' ? (cost.targetPurchaseLineId ?? null) : null,
    }));
  const source = payload.source_id
    ? sourcesService.sources().find((entry) => entry.id === payload.source_id)
    : undefined;
  const supplier = payload.supplier_id
    ? suppliersService.suppliers().find((entry) => entry.id === payload.supplier_id)
    : undefined;

  try {
    const { data, error } = await supabase.client.rpc('update_purchase_draft', {
      p_workspace_id: workspace.id,
      p_purchase_id: purchaseId,
      p_purchase: {
        source_id: payload.source_id || null,
        supplier_id: payload.supplier_id || null,
        receipt_mode: payload.receipt_mode ?? 'external',
        type: payload.type,
        title: payload.title.trim(),
        purchase_date: payload.purchase_date,
        purchase_price: payload.purchase_price,
        discount_amount: payload.discount_amount ?? 0,
        content_status: payload.content_status ?? 'known',
        pricing_mode:
          payload.pricing_mode ?? (payload.type === 'mystery_pack' ? 'total' : 'individual'),
        shipment_status: payload.shipment_status ?? 'not_shipped',
        supplier_reference: payload.supplier_reference?.trim() || null,
        cost_allocation_mode: mode,
        notes: payload.notes?.trim() || null,
        tracking_number: payload.tracking_number?.trim() || null,
        tracking_carrier: payload.tracking_carrier || (payload.tracking_number ? 'dhl' : null),
        tracking_status:
          payload.tracking_status || (payload.tracking_number ? 'in_transit' : 'pending'),
        ...sellerSnapshotFields(payload),
      },
      p_expenses: costs,
      p_lines: normalizedLines.data.map((line) => ({
        client_ref: line.draftId ?? null,
        catalog_product_id: line.catalogProductId,
        title_snapshot: line.titleSnapshot,
        ean_snapshot: line.ean ?? null,
        position_kind: line.positionKind ?? 'stock',
        line_kind: line.lineKind,
        is_package: line.isPackage ?? false,
        ordered_quantity: line.orderedQuantity,
        price_mode: line.priceMode ?? 'priced',
        unit_purchase_price: line.unitPurchasePrice,
        line_total: line.lineTotal,
        condition_snapshot: line.condition ?? null,
        estimated_market_value: line.estimatedMarketValue ?? null,
        allocated_additional_cost: line.allocatedAdditionalCost ?? 0,
      })),
    });
    if (error || !data || typeof data !== 'object') {
      const reported = syncStatus.melde(
        'Speichern des Einkaufsentwurfs',
        error ?? new Error('Der Einkaufsentwurf wurde nicht zurückgegeben.'),
      );
      return { data: null, error: reported, reportedBySyncStatus: true };
    }

    const response = data as unknown as Record<string, unknown>;
    const dbPurchase = response['purchase'] as Purchase | undefined;
    if (!dbPurchase?.id) throw new Error('Der Einkaufsentwurf wurde nicht zurückgegeben.');
    const lines = Array.isArray(response['purchase_lines'])
      ? (response['purchase_lines'] as PurchaseLine[])
      : [];
    const eanUpdates = lines.flatMap((line, index) => {
      const ean = normalizedLines.data[index]?.ean;
      return ean === undefined ? [] : [{ id: line.id, ean: ean ?? null }];
    });
    const eanError = await persistPurchaseLineEans(supabase, workspace.id, eanUpdates);
    if (eanError) {
      const reported = syncStatus.melde('Speichern der EAN/GTIN', eanError);
      return { data: null, error: reported, reportedBySyncStatus: true };
    }
    const persistedLines = lines.map((line, index) => ({
      ...line,
      ean_snapshot:
        normalizedLines.data[index]?.ean === undefined
          ? (line.ean_snapshot ?? null)
          : (normalizedLines.data[index]?.ean ?? null),
    }));
    const persistedCosts = Array.isArray(response['purchase_costs'])
      ? (response['purchase_costs'] as PurchaseCost[])
      : [];
    const confirmedTotal =
      dbPurchase.purchase_price === null
        ? null
        : Number(
            (
              Number(dbPurchase.purchase_price) -
              Number(dbPurchase.discount_amount ?? 0) +
              persistedCosts.reduce((sum, cost) => sum + Number(cost.amount || 0), 0)
            ).toFixed(2),
          );
    const confirmedPurchase: Purchase = {
      ...dbPurchase,
      source,
      supplier,
      costs: persistedCosts,
      purchase_lines: persistedLines,
      items_count: persistedLines.reduce((count, line) => count + line.ordered_quantity, 0),
      total_purchase_cost: confirmedTotal,
    };
    return {
      data: onUpdated(confirmedPurchase, persistedLines),
      error: null,
      reportedBySyncStatus: false,
    };
  } catch (cause: unknown) {
    return {
      data: null,
      error: syncStatus.melde('Speichern des Einkaufsentwurfs', cause),
      reportedBySyncStatus: true,
    };
  }
}

export async function createPurchaseLines(
  { supabase, syncStatus }: PurchaseWriteTarget,
  workspaceService: WorkspaceService,
  selectedPurchase: () => Purchase | null,
  onAppended: (lines: PurchaseLine[]) => void,
  purchaseId: string,
  inputs: readonly CreatePurchaseLineInput[],
): Promise<MutationResult<readonly PurchaseLine[]>> {
  const workspaceId = workspaceService.currentWorkspace()?.id;
  if (!workspaceId) {
    return {
      data: null,
      error: new Error('Kein aktives Konto'),
      reportedBySyncStatus: false,
    };
  }

  const normalized = normalizePurchaseLines(
    inputs,
    selectedPurchase()?.pricing_mode ??
      (selectedPurchase()?.type === 'mystery_pack' ? 'total' : 'individual'),
  );
  if (normalized.error) {
    return { data: null, error: normalized.error, reportedBySyncStatus: false };
  }
  if (normalized.data.some((line) => line.priceMode === 'open')) {
    return {
      data: null,
      error: new Error(
        'Offene Preise können nur zusammen mit dem Einkaufsentwurf gespeichert werden.',
      ),
      reportedBySyncStatus: false,
    };
  }
  if (normalized.data.length === 0) {
    return { data: [], error: null, reportedBySyncStatus: false };
  }

  const rows = normalized.data.map((line) => ({
    catalog_product_id: line.catalogProductId,
    title_snapshot: line.titleSnapshot,
    ean_snapshot: line.ean ?? null,
    position_kind: line.positionKind ?? 'stock',
    line_kind: line.lineKind,
    is_package: line.isPackage ?? false,
    ordered_quantity: line.orderedQuantity,
    received_quantity: 0,
    unit_purchase_price: line.unitPurchasePrice,
    line_total: line.lineTotal,
    price_mode: line.priceMode ?? 'priced',
    condition_snapshot: line.condition ?? null,
    estimated_market_value: line.estimatedMarketValue ?? null,
    allocated_additional_cost: line.allocatedAdditionalCost ?? 0,
  }));

  try {
    const { data, error } = await supabase.client.rpc('add_purchase_lines', {
      p_workspace_id: workspaceId,
      p_purchase_id: purchaseId,
      p_lines: rows,
    });
    if (error || !data || typeof data !== 'object') {
      const reported = syncStatus.melde(
        'Speichern der Einkaufspositionen',
        error ?? new Error('Die Einkaufspositionen wurden nicht zurückgegeben.'),
      );
      return { data: null, error: reported, reportedBySyncStatus: true };
    }
    const response = data as unknown as Record<string, unknown>;
    const lines = Array.isArray(response['purchase_lines'])
      ? (response['purchase_lines'] as PurchaseLine[])
      : [];
    const eanUpdates = lines.flatMap((line, index) => {
      const ean = normalized.data[index]?.ean;
      return ean === undefined ? [] : [{ id: line.id, ean: ean ?? null }];
    });
    const eanError = await persistPurchaseLineEans(supabase, workspaceId, eanUpdates);
    if (eanError) {
      const reported = syncStatus.melde('Speichern der EAN/GTIN', eanError);
      return { data: null, error: reported, reportedBySyncStatus: true };
    }
    const persistedLines = lines.map((line, index) => ({
      ...line,
      ean_snapshot:
        normalized.data[index]?.ean === undefined
          ? (line.ean_snapshot ?? null)
          : (normalized.data[index]?.ean ?? null),
    }));
    if (selectedPurchase()?.id === purchaseId) onAppended(persistedLines);
    return { data: persistedLines, error: null, reportedBySyncStatus: false };
  } catch (error: unknown) {
    const reported = syncStatus.melde('Speichern der Einkaufspositionen', error);
    return { data: null, error: reported, reportedBySyncStatus: true };
  }
}

async function persistPurchaseLineEans(
  supabase: SupabaseService,
  workspaceId: string,
  lines: readonly { readonly id: string; readonly ean: string | null }[],
): Promise<Error | null> {
  if (lines.length === 0) return null;
  try {
    const { error } = await supabase.client.rpc('set_purchase_line_eans', {
      p_workspace_id: workspaceId,
      p_lines: lines.map((line) => ({ id: line.id, ean: line.ean })),
    });
    return error ?? null;
  } catch (cause: unknown) {
    return cause instanceof Error
      ? cause
      : new Error('Die EAN/GTIN konnte nicht gespeichert werden.');
  }
}
