import {
  Purchase,
  PurchaseCostTaxTreatment,
  PurchaseLine,
  PurchaseType,
  CostAllocationMode,
  InventoryItem,
  ItemCondition,
  TrackingCarrier,
  InboundTrackingStatus,
  TrackingMode,
} from './flipbase.models';
import { PurchaseLinePriceMode } from './purchase-costing.models';

export interface CreatePurchaseLineInput {
  readonly positionKind?: 'stock' | 'free';
  readonly isPackage?: boolean;
  readonly draftId?: string;
  readonly catalogProductId: string | null;
  readonly titleSnapshot: string;
  readonly ean?: string | null;
  readonly lineKind: TrackingMode;
  readonly orderedQuantity: number;
  readonly condition?: ItemCondition;
  readonly priceMode?: PurchaseLinePriceMode;
  readonly unitPurchasePrice: number | null;
  readonly lineTotal: number | null;
  readonly estimatedMarketValue?: number | null;
  readonly allocatedAdditionalCost?: number;
}

export interface CreatePurchaseCostInput {
  readonly type: string;
  readonly amount: number;
  readonly description?: string;
  readonly allocationMethod?: 'by_value' | 'by_quantity' | 'direct';
  readonly taxTreatment?: PurchaseCostTaxTreatment | null;
  readonly targetPurchaseLineId?: string | null;
}

export interface ReceiveIndividualPurchaseLineInput {
  readonly title: string;
  readonly condition: ItemCondition;
}

export interface ReceiveIndividualPurchaseResult {
  readonly purchaseLine: PurchaseLine;
  readonly inventoryItem: InventoryItem;
  readonly purchase: Purchase;
}

export interface CreatePurchasePayload {
  receipt_mode?: 'external' | 'self';
  request_id?: string;
  source_id?: string | null;
  supplier_id?: string | null;
  type: PurchaseType;
  title: string;
  purchase_date: string;
  purchase_price: number | null;
  discount_amount?: number;
  content_status?: 'known' | 'unknown';
  pricing_mode?: 'individual' | 'total';
  shipment_status?: 'not_shipped' | 'in_transit' | 'arrived';
  supplier_reference?: string | null;
  seller_type?: Purchase['seller_type'];
  seller_name?: string | null;
  seller_street?: string | null;
  seller_address_extra?: string | null;
  seller_postal_code?: string | null;
  seller_city?: string | null;
  seller_country_code?: string | null;
  cost_allocation_mode?: CostAllocationMode;
  notes?: string | null;
  tracking_number?: string | null;
  tracking_carrier?: TrackingCarrier | null;
  tracking_status?: InboundTrackingStatus | null;
  items_count?: number;
  initial_costs?: readonly CreatePurchaseCostInput[];
  single_item_title?: string;
  single_item_condition?: string;
  single_item_expected_value?: number;
  purchase_lines?: readonly CreatePurchaseLineInput[];
}

export type PurchaseCreateProblemKind =
  'additional_costs' | 'purchase_lines' | 'inventory_item' | 'activity_log';

export interface PurchaseCreateProblem {
  readonly kind: PurchaseCreateProblemKind;
  readonly error: Error;
  readonly reportedBySyncStatus: boolean;
}

export type CreatePurchaseResult =
  | {
      readonly status: 'success';
      readonly data: Purchase;
      readonly error: null;
      readonly reportedBySyncStatus: false;
      readonly problems: readonly [];
    }
  | {
      readonly status: 'partial';
      readonly data: Purchase;
      readonly error: null;
      readonly reportedBySyncStatus: boolean;
      readonly problems: readonly PurchaseCreateProblem[];
    }
  | {
      readonly status: 'failed';
      readonly data: null;
      readonly error: Error;
      readonly reportedBySyncStatus: boolean;
      readonly problems: readonly [];
    };

export function beschreibePurchaseProblem(problem: PurchaseCreateProblem): string {
  const schritt: Record<PurchaseCreateProblemKind, string> = {
    additional_costs: 'Zusatzkosten',
    purchase_lines: 'Einkaufspositionen',
    inventory_item: 'Inventarartikel',
    activity_log: 'Aktivitätsprotokoll',
  };
  return `${schritt[problem.kind]}: ${problem.error.message}`;
}

export const PURCHASE_SELLER_DETAILS_CONFLICT_MESSAGE =
  'Der Einkauf wurde zwischenzeitlich geändert. Bitte neu laden.';
