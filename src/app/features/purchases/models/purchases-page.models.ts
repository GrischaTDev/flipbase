import type { PurchasesSortField } from '../../../core/config/table-defaults.config';
import type { Purchase, PurchaseLine } from '../../../core/models/flipbase.models';
import type { TableSortState } from '../../../core/models/table-preferences.models';
import type { PagedListCriteria } from '../../../core/services/paged-list.store';

export type PurchaseStatusFilter =
  'all' | 'draft' | 'ordered' | 'partially_received' | 'received' | 'archived';

export interface PurchasesListCriteria extends PagedListCriteria {
  readonly status: PurchaseStatusFilter;
  readonly supplierId: string | null;
  readonly sort: TableSortState<PurchasesSortField>;
}

export interface PurchasePageRow extends Pick<
  Purchase,
  | 'id'
  | 'record_number'
  | 'notes'
  | 'type'
  | 'purchase_date'
  | 'receipt_mode'
  | 'seller_name'
  | 'entry_status'
  | 'receiving_status'
  | 'shipment_status'
  | 'content_status'
> {
  readonly supplier: { readonly name: string } | null;
  readonly total_purchase_cost: number | null;
  readonly total_units: number;
  readonly purchase_lines: readonly (Pick<
    PurchaseLine,
    'id' | 'title_snapshot' | 'ean_snapshot' | 'ordered_quantity' | 'received_quantity'
  > & { readonly image_path: string | null })[];
}

/** Eine Seite; Trefferzahl und Summen gelten für alle Treffer. */
export interface PurchasesPage {
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  /** `null`, solange der Preis mindestens eines Treffers offen ist. */
  readonly totalCost: number | null;
  readonly totalUnits: number;
  readonly draftCount: number;
  /** Alle Einkäufe des Kontos, unabhängig von Suche und Filter. */
  readonly purchaseCount: number;
  readonly archivedCount: number;
  readonly suppliers: readonly { readonly id: string; readonly name: string | null }[];
  readonly rows: readonly PurchasePageRow[];
}
