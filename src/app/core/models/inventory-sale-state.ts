import { InventoryItem, InventoryItemSaleState } from './flipbase.models';

export interface InventorySaleStateRow {
  readonly inventory_item_id: string;
  readonly workspace_id: string;
  readonly sale_state: InventoryItemSaleState;
  readonly active_sale_count: number;
  readonly active_sale_id: string | null;
}

interface QueryError {
  readonly code?: string;
  readonly message: string;
}

interface InventorySaleStateQuery extends PromiseLike<{
  data: InventorySaleStateRow[] | null;
  error: QueryError | null;
}> {
  eq(column: string, value: string): InventorySaleStateQuery;
}

export interface InventoryIntegrityClient {
  from(table: 'inventory_item_sale_states'): {
    select(columns: string): {
      eq(column: string, value: string): InventorySaleStateQuery;
    };
  };
  rpc(
    name: 'resolve_legacy_sold_item',
    parameters: {
      p_workspace_id: string;
      p_inventory_item_id: string;
      p_action: 'restore_stock';
      p_reason: string;
    },
  ): PromiseLike<{
    data: { inventory_item: InventoryItem } | null;
    error: QueryError | null;
  }>;
}

export function mergeSaleState(
  item: InventoryItem,
  saleState: InventorySaleStateRow,
): InventoryItem {
  return {
    ...item,
    sale_state: saleState.sale_state,
    active_sale_count: saleState.active_sale_count,
    active_sale_id: saleState.active_sale_id,
  };
}
