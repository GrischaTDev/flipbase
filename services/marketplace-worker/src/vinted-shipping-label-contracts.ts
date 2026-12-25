const labelUrlPattern =
  /^https:\/\/svc-shipping-labels\.s3\.eu-central-1\.amazonaws\.com\/[A-Za-z0-9/_.-]+(?:\?[^\s#]*)?$/;
const identifierPattern = /^[1-9][0-9]{0,31}$/;
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

export function vintedCarrierName(shipment: unknown): string | null {
  const name = record(record(shipment)['carrier'])['name'];
  return typeof name === 'string' && name.trim() ? name.trim().slice(0, 120) : null;
}

export function vintedShippingCarrierName(response: unknown): string | null {
  return vintedCarrierName(record(response)['label_options']);
}

export function parseVintedShippingCarrier(value: unknown) {
  const { shipmentId, name } = record(value);
  return typeof shipmentId === 'string' &&
    identifierPattern.test(shipmentId) &&
    typeof name === 'string' &&
    name.trim() &&
    name.length <= 120
    ? { shipmentId, name: name.trim() }
    : null;
}

export function shippingCarrierFromSale(body: Record<string, unknown> | null | undefined) {
  return parseVintedShippingCarrier({
    shipmentId: body?.['shipmentId'],
    name: body?.['shippingCarrierName'],
  });
}

/** Prüft, dass Flipbase ausschließlich Vinteds eigene Versandschein-Ablage herunterlädt. */
export function isVintedShippingLabelUrl(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 4096 && labelUrlPattern.test(value);
}

export interface ShippingPlan {
  shipmentId: string | null;
  mode: 'read' | 'digital' | 'print';
}

export function parseShippingPlan(value: unknown): ShippingPlan {
  const { shipmentId, mode } = record(value);
  if (
    (shipmentId !== null &&
      (typeof shipmentId !== 'string' || !identifierPattern.test(shipmentId))) ||
    (mode !== 'read' && mode !== 'digital' && mode !== 'print')
  )
    throw new Error('Ungültige Versandfreigabe');
  return { shipmentId, mode };
}
