import { PurchaseCostAllocationMethod } from './purchase-costing.models';
import {
  CreatePurchaseLineInput,
  CreatePurchaseCostInput,
  CreatePurchasePayload,
} from './purchase-entry';

/**
 * Wandelt einen Geldbetrag in ganze Cent um, ohne typische binäre
 * Gleitkommaartefakte wie bei 0,07 als Dezimalbruch zu verwerfen.
 */
export function toExactCents(value: number): number | null {
  if (!Number.isFinite(value)) return null;
  const scaled = value * 100;
  const cents = Math.round(scaled);
  const floatingPointTolerance = Number.EPSILON * Math.max(1, Math.abs(scaled)) * 8;
  return Number.isSafeInteger(cents) && Math.abs(scaled - cents) <= floatingPointTolerance
    ? cents
    : null;
}

export function normalizePurchaseLines(
  inputs: readonly CreatePurchaseLineInput[],
  pricingMode: 'individual' | 'total' = 'individual',
): {
  data: readonly CreatePurchaseLineInput[];
  error: Error | null;
} {
  const lines = inputs.map((line) => ({
    ...line,
    titleSnapshot: line.titleSnapshot.trim(),
    ean: line.ean === undefined ? undefined : line.ean?.trim() || null,
    orderedQuantity: Number(line.orderedQuantity),
    priceMode:
      pricingMode === 'individual' && line.priceMode === 'unpriced_mystery'
        ? 'open'
        : (line.priceMode ?? 'priced'),
    unitPurchasePrice: line.unitPurchasePrice === null ? null : Number(line.unitPurchasePrice),
    lineTotal: line.lineTotal === null ? null : Number(line.lineTotal),
    estimatedMarketValue:
      line.estimatedMarketValue === null || line.estimatedMarketValue === undefined
        ? null
        : Number(line.estimatedMarketValue),
    allocatedAdditionalCost:
      line.allocatedAdditionalCost === undefined ? undefined : Number(line.allocatedAdditionalCost),
  }));
  for (const line of lines) {
    if (line.isPackage !== undefined && typeof line.isPackage !== 'boolean')
      return { data: [], error: new Error('Die Paketkennzeichnung ist ungültig.') };
    if (
      line.isPackage &&
      (line.lineKind !== 'individual' ||
        line.catalogProductId !== null ||
        line.orderedQuantity !== 1 ||
        line.priceMode !== 'priced' ||
        line.unitPurchasePrice === null ||
        line.lineTotal === null)
    ) {
      return {
        data: [],
        error: new Error(
          'Ein Paket benötigt Menge eins, einen bekannten Preis und darf keinen Artikelstamm verwenden.',
        ),
      };
    }
    if (
      !line.titleSnapshot ||
      !Number.isInteger(line.orderedQuantity) ||
      line.orderedQuantity < 1
    ) {
      return { data: [], error: new Error('Jede Einkaufsposition benötigt Titel und Menge.') };
    }
    if (line.lineKind === 'quantity' && !line.catalogProductId) {
      return { data: [], error: new Error('Mengenartikel benötigen einen Artikelstamm.') };
    }
    if (
      line.positionKind !== 'free' &&
      line.lineKind === 'individual' &&
      line.orderedQuantity !== 1
    ) {
      return { data: [], error: new Error('Einzelartikel haben immer die Menge eins.') };
    }
    if (
      line.estimatedMarketValue !== null &&
      (!Number.isFinite(line.estimatedMarketValue) ||
        line.estimatedMarketValue < 0 ||
        toExactCents(line.estimatedMarketValue) === null)
    ) {
      return { data: [], error: new Error('Der geschätzte Marktwert ist ungültig.') };
    }
    if (
      line.allocatedAdditionalCost !== undefined &&
      (!Number.isFinite(line.allocatedAdditionalCost) ||
        line.allocatedAdditionalCost < 0 ||
        toExactCents(line.allocatedAdditionalCost) === null)
    ) {
      return { data: [], error: new Error('Die manuelle Kostenzuordnung ist ungültig.') };
    }
    if (pricingMode === 'total') {
      const isLegacyUnpricedLine =
        line.priceMode === 'unpriced_mystery' &&
        line.unitPurchasePrice === null &&
        line.lineTotal === null;
      if (isLegacyUnpricedLine) continue;
    }
    const isOpenPriceLine =
      pricingMode === 'individual' &&
      line.priceMode === 'open' &&
      line.unitPurchasePrice === null &&
      line.lineTotal === null;
    if (isOpenPriceLine) continue;
    if (
      line.priceMode !== 'priced' ||
      line.unitPurchasePrice === null ||
      line.lineTotal === null ||
      !Number.isFinite(line.unitPurchasePrice) ||
      line.unitPurchasePrice < 0 ||
      !Number.isFinite(line.lineTotal) ||
      line.lineTotal < 0
    ) {
      return { data: [], error: new Error('Die Einkaufskosten müssen gültige Beträge sein.') };
    }
    const lineTotalCents = toExactCents(line.lineTotal);
    if (
      lineTotalCents === null ||
      Math.abs(line.unitPurchasePrice * line.orderedQuantity - line.lineTotal) > 0.00000001
    ) {
      return {
        data: [],
        error: new Error(
          'Positionssumme und durchschnittlicher EK je Stück müssen zusammenpassen.',
        ),
      };
    }
  }
  return { data: lines, error: null };
}

export function validatePurchaseMoney(payload: CreatePurchasePayload): Error | null {
  if (
    payload.purchase_price !== null &&
    (typeof payload.purchase_price !== 'number' ||
      payload.purchase_price < 0 ||
      toExactCents(payload.purchase_price) === null)
  ) {
    return new Error('Der Kaufpreis muss centgenau und darf nicht negativ sein.');
  }

  if (
    payload.discount_amount !== undefined &&
    (!Number.isFinite(payload.discount_amount) ||
      payload.discount_amount < 0 ||
      toExactCents(payload.discount_amount) === null ||
      (payload.purchase_price !== null && payload.discount_amount > payload.purchase_price))
  ) {
    return new Error('Der Rabatt muss centgenau sein und darf den Warenbetrag nicht übersteigen.');
  }

  for (const cost of payload.initial_costs ?? []) {
    if (
      typeof cost.amount !== 'number' ||
      !Number.isFinite(cost.amount) ||
      cost.amount < 0 ||
      (cost.amount > 0 && toExactCents(cost.amount) === null)
    ) {
      return new Error('Zusatzkosten müssen positive centgenaue Beträge sein.');
    }
  }

  return null;
}

export function toPersistedAllocationMethod(
  method: NonNullable<CreatePurchaseCostInput['allocationMethod']>,
): PurchaseCostAllocationMethod {
  if (method === 'by_quantity') return 'quantity';
  if (method === 'direct') return 'direct';
  return 'value_weighted';
}

export function sellerSnapshotFields(payload: CreatePurchasePayload) {
  return {
    seller_type: payload.seller_type ?? null,
    seller_name: payload.seller_name?.trim() || null,
    seller_street: payload.seller_street?.trim() || null,
    seller_address_extra: payload.seller_address_extra?.trim() || null,
    seller_postal_code: payload.seller_postal_code?.trim() || null,
    seller_city: payload.seller_city?.trim() || null,
    seller_country_code: payload.seller_country_code?.trim().toUpperCase() || null,
  };
}
