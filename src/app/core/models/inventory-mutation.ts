import { ActivityLog, InventoryItem, ItemStatus, ItemCondition } from './flipbase.models';
import type { TablesInsert, TablesUpdate } from './supabase.types';

export interface CreateItemPayload {
  purchase_id?: string | null;
  purchase_line_id?: string | null;
  /** Verweis auf eine Produktkategorie; den Anzeigetext setzt der Trigger. */
  categoryId?: string | null;
  title: string;
  /** Verweis auf eine Marke; ohne Verweis bleibt der alte Markentext möglich. */
  brandId?: string | null;
  /** Legacy-Freitext für Übernahmen und bestehende Importwege. */
  category?: string | null;
  brand?: string | null;
  model?: string | null;
  condition: ItemCondition;
  status?: ItemStatus;
  sku?: string | null;
  ean?: string | null;
  description?: string | null;
  allocated_purchase_cost: number | null;
  expected_value?: number | null;
}

export type UpdateItemPayload = Partial<Omit<InventoryItem, 'category_id' | 'brand_id'>> & {
  /** Verweis auf eine Produktkategorie; null entfernt die Auswahl. */
  categoryId?: string | null;
  /** Verweis auf eine Marke; null entfernt die Auswahl. */
  brandId?: string | null;
};

const CATEGORY_BRAND_TEXT_FIELDS = ['category', 'brand'] as const;

export function touchesCategoryOrBrand(updates: UpdateItemPayload): boolean {
  return (
    updates.categoryId !== undefined ||
    updates.brandId !== undefined ||
    CATEGORY_BRAND_TEXT_FIELDS.some((field) => updates[field] !== undefined)
  );
}

export function mapItemUpdates(updates: UpdateItemPayload): Partial<InventoryItem> {
  const { categoryId, brandId, ...legacyUpdates } = updates;
  const mapped: Partial<InventoryItem> = { ...legacyUpdates };
  if (categoryId !== undefined) mapped.category_id = categoryId;
  if (brandId !== undefined) mapped.brand_id = brandId;
  return mapped;
}

export interface CreateItemProblem {
  readonly kind: 'activity_log';
  readonly error: Error;
  readonly reportedBySyncStatus: boolean;
}

export interface CreateItemResult {
  readonly data: InventoryItem | null;
  readonly error: Error | null;
  readonly reportedBySyncStatus: boolean;
  readonly problems: readonly CreateItemProblem[];
}

export function enrichItemTotals(raw: InventoryItem): InventoryItem {
  const additionalCostsSum = (raw.costs || []).reduce(
    (sum, cost) => sum + Number(cost.amount || 0),
    0,
  );
  const purchaseCost = raw.allocated_purchase_cost;
  const totalCost =
    purchaseCost == null || !Number.isFinite(purchaseCost)
      ? undefined
      : Number((purchaseCost + additionalCostsSum).toFixed(2));
  const expectedVal = raw.expected_value == null ? null : Number(raw.expected_value);
  const profitPotential =
    expectedVal !== null && totalCost !== undefined
      ? Number((expectedVal - totalCost).toFixed(2))
      : undefined;

  return {
    ...raw,
    total_item_cost: totalCost,
    profit_potential: profitPotential,
  } as InventoryItem;
}

export function inventoryItemInsert(
  workspaceId: string,
  payload: CreateItemPayload,
): TablesInsert<'inventory_items'> {
  return {
    workspace_id: workspaceId,
    purchase_id: payload.purchase_id || null,
    purchase_line_id: payload.purchase_line_id || null,
    category_id: payload.categoryId ?? null,
    title: payload.title.trim(),
    brand_id: payload.brandId ?? null,
    model: payload.model?.trim() || null,
    condition: payload.condition,
    status: payload.status || 'received',
    sku: payload.sku?.trim() || null,
    ean: payload.ean?.trim() || null,
    description: payload.description?.trim() || null,
    allocated_purchase_cost: payload.allocated_purchase_cost,
    expected_value: payload.expected_value || null,
    ...(payload.categoryId === undefined ? { category: payload.category?.trim() || null } : {}),
    ...(payload.brandId === undefined ? { brand: payload.brand?.trim() || null } : {}),
  };
}
export function inventoryItemUpdate(updates: UpdateItemPayload): TablesUpdate<'inventory_items'> {
  const {
    categoryId,
    brandId,
    category: legacyCategory,
    brand: legacyBrand,
    total_item_cost,
    profit_potential,
    costs,
    media,
    purchase,
    sale,
    sale_state: _saleState,
    active_sale_count: _activeSaleCount,
    active_sale_id: _activeSaleId,
    activity_logs,
    notes: _notes,
    condition_notes: _conditionNotes,
    ...dbUpdates
  } = updates as UpdateItemPayload & { activity_logs?: ActivityLog[] };

  const payload: TablesUpdate<'inventory_items'> = {
    ...dbUpdates,
    updated_at: new Date().toISOString(),
  };
  if (categoryId !== undefined) payload.category_id = categoryId;
  else if (legacyCategory !== undefined) payload.category = legacyCategory;
  if (brandId !== undefined) payload.brand_id = brandId;
  else if (legacyBrand !== undefined) payload.brand = legacyBrand;
  return payload;
}
