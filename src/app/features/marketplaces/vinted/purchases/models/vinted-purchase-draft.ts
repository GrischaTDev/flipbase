import type { CreatePurchasePayload } from '../../../../../core/models/purchase-entry';
import type {
  VintedBuyerOrder,
  VintedBuyerOrderDetail,
} from '../../accounts/services/vinted-buyer.service';

const berlin = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' });

export function vintedPurchaseDate(date: string | null): string | null {
  return date && Number.isFinite(Date.parse(date)) ? berlin.format(new Date(date)) : null;
}

function cents(value: number | null): value is number {
  return value !== null && Number.isSafeInteger(value) && value >= 0;
}

export function vintedPurchaseDraft(
  order: VintedBuyerOrder,
  detail: VintedBuyerOrderDetail,
  buyerId: string | null,
): CreatePurchasePayload | null {
  const { items, itemsCents, shippingCents, feeCents, totalCents } = detail;
  const date = vintedPurchaseDate(order.date);
  if (
    !buyerId ||
    detail.buyerId !== buyerId ||
    !detail.sellerId ||
    detail.sellerId === buyerId ||
    detail.orderId !== order.orderId ||
    detail.orderUuid !== order.orderUuid ||
    detail.conversationUuid !== order.conversationUuid
  )
    throw new Error('Bestellung passt nicht zum Konto.');
  if (
    !date ||
    order.status !== 'completed' ||
    !detail.completedAt ||
    detail.canceledAt ||
    detail.suspended ||
    /erstatt|rückzahl|stornier|refund|cancel/iu.test(order.statusLabel) ||
    detail.currency !== 'EUR' ||
    (order.currency !== null && order.currency !== 'EUR') ||
    !cents(itemsCents) ||
    !cents(feeCents) ||
    !cents(shippingCents) ||
    !cents(totalCents) ||
    itemsCents + shippingCents + feeCents !== totalCents ||
    !items.length ||
    items.some((item) => !item.itemId || !item.title.trim()) ||
    new Set(items.map((item) => item.itemId)).size !== items.length
  )
    return null;

  // Bei einem Paketrabatt ohne belegbare Aufteilung bleibt der bezahlte Paketpreis zusammen.
  const bundle = items.length > 1;
  const split =
    bundle &&
    items.every((item) => cents(item.priceCents)) &&
    items.reduce((sum, item) => sum + (item.priceCents ?? 0), 0) === itemsCents;
  const title = order.title.trim() || items[0].title;
  const lines = split ? items : [{ title, priceCents: itemsCents }];
  return {
    request_id: order.orderUuid,
    type: bundle ? 'lot' : 'single',
    title,
    purchase_date: date,
    supplier_reference: 'Vinted ' + order.orderId,
    seller_name: detail.sellerName,
    purchase_price: itemsCents / 100,
    cost_allocation_mode: 'value_weighted',
    purchase_lines: lines.map((item) => ({
      catalogProductId: null,
      lineKind: 'individual',
      orderedQuantity: 1,
      titleSnapshot: item.title,
      isPackage: bundle && !split,
      unitPurchasePrice: item.priceCents! / 100,
      lineTotal: item.priceCents! / 100,
    })),
    initial_costs: [
      { type: 'shipping', amount: shippingCents / 100, description: 'Versandkosten' },
      { type: 'fee', amount: feeCents / 100, description: 'Käuferschutzgebühr' },
    ].filter((cost) => cost.amount > 0),
  };
}
