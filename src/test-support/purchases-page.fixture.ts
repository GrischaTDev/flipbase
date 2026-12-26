import type { Purchase } from '../app/core/models/flipbase.models';
import { purchaseWithTotals } from '../app/core/models/purchase-record';
import type {
  PurchasePageRow,
  PurchasesPage,
} from '../app/features/purchases/models/purchases-page.models';

/** Angaben, mit denen die App `read_purchases_page` aufruft. */
export interface PurchasesPageRequest {
  readonly p_search?: string;
  readonly p_status?: string;
  readonly p_supplier_id?: string;
  readonly p_sort?: string;
  readonly p_ascending?: boolean;
}

function purchasePageRow(purchase: Purchase): PurchasePageRow {
  const { total_purchase_cost, items_count } = purchaseWithTotals(purchase);
  return {
    id: purchase.id,
    record_number: purchase.record_number,
    notes: purchase.notes,
    type: purchase.type,
    purchase_date: purchase.purchase_date,
    receipt_mode: purchase.receipt_mode,
    seller_name: purchase.seller_name,
    supplier: purchase.supplier ? { name: purchase.supplier.name } : null,
    entry_status: purchase.entry_status,
    receiving_status: purchase.receiving_status,
    shipment_status: purchase.shipment_status,
    content_status: purchase.content_status,
    total_purchase_cost: total_purchase_cost ?? null,
    total_units: items_count ?? 0,
    purchase_lines: (purchase.purchase_lines ?? []).map((line) => ({
      id: line.id,
      title_snapshot: line.title_snapshot,
      ean_snapshot: line.ean_snapshot,
      ordered_quantity: line.ordered_quantity,
      received_quantity: line.received_quantity,
      image_path: line.catalog_product_id ? `${line.catalog_product_id}.webp` : null,
    })),
  };
}

/** Antwort von `read_purchases_page` für wenige Einkäufe ohne Blättern. */
export function purchasesPage(
  purchases: readonly Purchase[],
  request: PurchasesPageRequest = {},
): PurchasesPage {
  const status = request.p_status ?? 'all';
  const search = request.p_search?.toLowerCase() ?? '';
  const isArchived = (purchase: Purchase) => purchase.receiving_status === 'archived';
  const supplierId = (purchase: Purchase) => purchase.supplier_id ?? purchase.supplier?.id;
  const matches = purchases.filter(
    (purchase) =>
      isArchived(purchase) === (status === 'archived') &&
      (status === 'all' ||
        status === 'archived' ||
        (status === 'draft'
          ? purchase.entry_status === 'draft'
          : purchase.receiving_status === status)) &&
      (!request.p_supplier_id || supplierId(purchase) === request.p_supplier_id) &&
      [
        purchase.record_number,
        purchase.notes,
        purchase.supplier_reference,
        purchase.seller_name,
        purchase.supplier?.name,
      ].some((text) => (text ?? '').toLowerCase().includes(search)),
  );
  const direction = request.p_ascending ? 1 : -1;
  const rows = matches.map(purchasePageRow).sort((first, second) => {
    if (request.p_sort === 'title')
      return direction * (first.notes ?? '').localeCompare(second.notes ?? '', 'de');
    if (request.p_sort === 'total_cost')
      return direction * ((first.total_purchase_cost ?? 0) - (second.total_purchase_cost ?? 0));
    return direction * first.purchase_date.localeCompare(second.purchase_date);
  });
  const costs = rows.map((row) => row.total_purchase_cost);
  return {
    page: 1,
    pageSize: 50,
    total: rows.length,
    totalCost: costs.includes(null) ? null : costs.reduce<number>((sum, cost) => sum + cost!, 0),
    totalUnits: rows.reduce((sum, row) => sum + row.total_units, 0),
    draftCount: rows.filter((row) => row.entry_status === 'draft').length,
    purchaseCount: purchases.length,
    archivedCount: purchases.filter(isArchived).length,
    suppliers: [
      ...new Map(
        purchases.flatMap((purchase) => {
          const id = supplierId(purchase);
          return id ? [[id, { id, name: purchase.supplier?.name ?? null }] as const] : [];
        }),
      ).values(),
    ],
    rows,
  };
}
