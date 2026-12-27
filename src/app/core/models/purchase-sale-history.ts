export type PurchaseSaleHistoryState =
  'idle' | 'loading' | 'recorded' | 'review_required' | 'none' | 'error';

type ResolvedPurchaseSaleHistoryState = Extract<
  PurchaseSaleHistoryState,
  'recorded' | 'review_required' | 'none'
>;

export interface PurchaseSaleHistoryOutcome {
  readonly state: ResolvedPurchaseSaleHistoryState;
  readonly reviewInventoryItemId: string | null;
}

export interface PurchaseSaleHistoryRpcClient {
  rpc(
    name: 'get_purchase_sale_history',
    args: Readonly<{ p_workspace_id: string; p_purchase_id: string }>,
  ): Promise<{ data: unknown; error: unknown }>;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parsePurchaseSaleHistoryOutcome(data: unknown): PurchaseSaleHistoryOutcome | null {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return null;

  const record = data as Readonly<Record<string, unknown>>;
  const state = record['state'];
  const reviewInventoryItemId = record['review_inventory_item_id'];
  if (state !== 'recorded' && state !== 'review_required' && state !== 'none') return null;

  if (state === 'review_required') {
    if (typeof reviewInventoryItemId !== 'string' || !uuidPattern.test(reviewInventoryItemId)) {
      return null;
    }
    return { state, reviewInventoryItemId };
  }

  return reviewInventoryItemId === null ? { state, reviewInventoryItemId: null } : null;
}
