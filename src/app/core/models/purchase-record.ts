import { Purchase, PurchaseLine, InventoryItem } from './flipbase.models';

/**
 * Zaehlt fachliche Einkaufspositionen. Eine Position bleibt auch nach dem
 * Wareneingang genau einmal enthalten: Mengenpositionen über ihre bestellte
 * Menge, Einzelpositionen über die Positionsmenge. Nur alte Inventarartikel
 * ohne passende Einkaufsposition kommen zusätzlich hinzu.
 */
export function countPurchaseItems(
  purchase: Purchase,
  items: readonly InventoryItem[],
  lines: readonly PurchaseLine[] = [],
): number {
  const purchaseItems = items.filter((item) => item.purchase_id === purchase.id);
  const purchaseLines = lines.filter((line) => line.purchase_id === purchase.id);
  if (purchaseLines.length === 0) {
    if (
      purchase.purchase_lines !== undefined &&
      (purchase.receiving_status === 'ordered' ||
        purchase.receiving_status === 'partially_received')
    ) {
      return purchaseItems.length;
    }
    return Math.max(purchaseItems.length, purchase.items_count ?? 0);
  }

  const representedLineIds = new Set(purchaseLines.map((line) => line.id));
  const positionCount = purchaseLines.reduce(
    (count, line) => count + (line.is_package ? 0 : line.ordered_quantity),
    0,
  );
  const legacyItemCount = purchaseItems.filter(
    (item) =>
      item.source_package_line_id ||
      !item.purchase_line_id ||
      !representedLineIds.has(item.purchase_line_id),
  ).length;
  return positionCount + legacyItemCount;
}

/** Einkauf mit Summen; Artikel und Positionen nur aus demselben Konto. */
export function purchaseForWorkspace(purchase: Purchase, workspaceId: string): Purchase {
  return purchaseWithTotals({
    ...purchase,
    items: (purchase.items ?? []).filter((item) => item.workspace_id === workspaceId),
    purchase_lines: (purchase.purchase_lines ?? []).filter(
      (line) => line.workspace_id === workspaceId,
    ),
  });
}

export function newestPurchaseFirst(first: Purchase, second: Purchase): number {
  return (
    second.purchase_date.localeCompare(first.purchase_date) ||
    (second.created_at ?? '').localeCompare(first.created_at ?? '') ||
    second.id.localeCompare(first.id)
  );
}

export function mergePurchaseMutation(existing: Purchase, mutation: Purchase): Purchase {
  const definedMutation = Object.fromEntries(
    Object.entries(mutation).filter(([, value]) => value !== undefined),
  );
  return { ...existing, ...definedMutation };
}

export function purchaseFromMutationResult(data: unknown): Purchase | null {
  if (!data || typeof data !== 'object' || !('purchase' in data)) return null;
  const purchase = data.purchase;
  if (!purchase || typeof purchase !== 'object' || !('id' in purchase)) return null;
  return purchase as Purchase;
}

export function purchaseWithTotals(purchase: Purchase): Purchase {
  const additionalCosts = (purchase.costs ?? []).reduce(
    (sum, cost) => sum + Number(cost.amount || 0),
    0,
  );
  const total =
    purchase.purchase_price === null
      ? null
      : Number(purchase.purchase_price) - Number(purchase.discount_amount ?? 0) + additionalCosts;
  return {
    ...purchase,
    items_count: countPurchaseItems(purchase, purchase.items ?? [], purchase.purchase_lines ?? []),
    total_purchase_cost: total === null ? null : Number(total.toFixed(2)),
  };
}
