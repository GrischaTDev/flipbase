import { BundleCandidate, CarrierRate, ShippingOrder } from './fulfillment.models';

export function findShippingBundles(
  orders: readonly ShippingOrder[],
  bundleRate: CarrierRate,
): BundleCandidate[] {
  const unfulfilled = orders.filter(
    (o) => (o.status === 'ready_to_pack' || o.status === 'label_printed') && !o.is_bundled,
  );

  const grouped = new Map<string, ShippingOrder[]>();

  for (const ord of unfulfilled) {
    const key = `${ord.customer.name.trim().toLowerCase()}_${ord.customer.postal_code.trim()}_${ord.customer.street.trim().toLowerCase()}`;
    const list = grouped.get(key) || [];
    list.push(ord);
    grouped.set(key, list);
  }

  const candidates: BundleCandidate[] = [];

  for (const [key, group] of grouped.entries()) {
    if (group.length > 1) {
      const totalItems = group.length;
      const individualShippingTotal = totalItems * 5.49;

      const bundleShippingCost = bundleRate.price;
      const savings = Math.max(0, individualShippingTotal - bundleShippingCost);

      candidates.push({
        customerKey: key,
        customerName: group[0].customer.name,
        customerCity: group[0].customer.city,
        orders: group,
        itemsCount: totalItems,
        totalOrderValue: Number(group.reduce((sum, o) => sum + o.sale_price, 0).toFixed(2)),
        individualShippingCost: Number(individualShippingTotal.toFixed(2)),
        suggestedRate: bundleRate,
        bundledShippingCost: Number(bundleShippingCost.toFixed(2)),
        potentialSavings: Number(savings.toFixed(2)),
      });
    }
  }

  return candidates;
}

export function commonSaleId(aufträge: readonly ShippingOrder[]): string | null {
  const saleIds = new Set(aufträge.map((auftrag) => auftrag.sale_id).filter(Boolean));
  return saleIds.size === 1 && aufträge.every((auftrag) => Boolean(auftrag.sale_id))
    ? (aufträge[0].sale_id ?? null)
    : null;
}
