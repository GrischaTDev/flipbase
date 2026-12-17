import { BankTransaction } from '../../../core/models/bank-reconciliation.models';
import { PurchaseService } from '../../../core/services/purchase.service';
import { SalesService } from '../../../core/services/sales.service';
import { StoreService } from '../../../core/services/store.service';

/**
 * Intelligent Matching Engine: Correlates a Bank Transaction with Webshop Orders, Sales, and Purchases.
 */
export function matchBankTransaction(
  tx: BankTransaction,
  store: Pick<StoreService, 'orders'>,
  salesSource: Pick<SalesService, 'sales'>,
  purchaseSource: Pick<PurchaseService, 'purchases'>,
): BankTransaction {
  const purposeLower = (tx.purpose || '').toLowerCase();
  const counterpartyLower = (tx.counterpartyName || '').toLowerCase();
  const absAmount = Math.abs(tx.amount);

  // 1. Positive Amount -> Matching incoming customer payments (Store Orders / Sales)
  if (tx.amount > 0) {
    // Check Store Orders (SEPA Vorkasse or direct)
    const storeOrders = store.orders();
    for (const ord of storeOrders) {
      const ordNumberLower = ord.orderNumber.toLowerCase();
      const custLastLower = ord.customer.lastName.toLowerCase();
      const isExactAmount = Math.abs(ord.total - absAmount) < 0.02;

      // Perfect Match: Order Number + Exact Amount
      if (purposeLower.includes(ordNumberLower) && isExactAmount) {
        return {
          ...tx,
          status: ord.paymentStatus === 'paid' ? 'booked' : 'matched',
          match: {
            targetType: 'store_order',
            targetId: ord.id,
            targetReference: ord.orderNumber,
            targetName: `${ord.customer.firstName} ${ord.customer.lastName}`,
            targetAmount: ord.total,
            confidence: 100,
            confidenceLabel: 'exact',
            reason: `Exakter Treffer für Webshop-Bestellung ${ord.orderNumber} (Betrag & Bestellnummer stimmen 100% überein)`,
            order: ord,
          },
        };
      }

      // High Confidence: Customer Last Name + Exact Amount
      if (
        custLastLower.length > 2 &&
        (purposeLower.includes(custLastLower) || counterpartyLower.includes(custLastLower)) &&
        isExactAmount
      ) {
        return {
          ...tx,
          status: ord.paymentStatus === 'paid' ? 'booked' : 'matched',
          match: {
            targetType: 'store_order',
            targetId: ord.id,
            targetReference: ord.orderNumber,
            targetName: `${ord.customer.firstName} ${ord.customer.lastName}`,
            targetAmount: ord.total,
            confidence: 95,
            confidenceLabel: 'high',
            reason: `Kundenname "${ord.customer.lastName}" und Rechnungsbetrag (${ord.total.toFixed(2)} €) stimmen überein`,
            order: ord,
          },
        };
      }

      // Probable Match: Exact Amount only for pending store order
      if (isExactAmount && ord.paymentStatus === 'pending') {
        return {
          ...tx,
          status: 'matched',
          match: {
            targetType: 'store_order',
            targetId: ord.id,
            targetReference: ord.orderNumber,
            targetName: `${ord.customer.firstName} ${ord.customer.lastName}`,
            targetAmount: ord.total,
            confidence: 80,
            confidenceLabel: 'probable',
            reason: `Offener Bestellbetrag (${ord.total.toFixed(2)} €) stimmt exakt überein`,
            order: ord,
          },
        };
      }
    }

    // Check Sales records (e.g. eBay Payout, Kleinanzeigen direct transfer)
    const sales = salesSource.sales().filter((sale) => !sale.voided_at);
    for (const sale of sales) {
      const extOrder = (sale.external_order_id || '').toLowerCase();
      const isExactSalePrice = Math.abs(sale.sale_price - absAmount) < 0.02;

      if (extOrder && purposeLower.includes(extOrder) && isExactSalePrice) {
        return {
          ...tx,
          status: 'matched',
          match: {
            targetType: 'sale',
            targetId: sale.id,
            targetReference: sale.external_order_id || 'Verkauf',
            targetName: sale.platform || 'Online-Verkauf',
            targetAmount: sale.sale_price,
            confidence: 95,
            confidenceLabel: 'high',
            reason: `Verkauf auf ${sale.platform} (${sale.external_order_id}) zugeordnet`,
            sale,
          },
        };
      }
    }
  }

  // 2. Negative Amount -> Matching Outgoing Expenses (Purchases & OPEX)
  if (tx.amount < 0) {
    // Check Purchases (Wareneinkauf / Ankäufe)
    const purchases = purchaseSource.purchases();
    for (const pur of purchases) {
      if (pur.purchase_price === null) continue;
      const isExactCost = Math.abs(pur.purchase_price - absAmount) < 0.05;
      const batchNameLower = (pur.title || '').toLowerCase();
      const sellerLower = (pur.supplier?.name || pur.source?.name || '').toLowerCase();

      if (
        (purposeLower.includes(batchNameLower) || counterpartyLower.includes(sellerLower)) &&
        isExactCost
      ) {
        return {
          ...tx,
          status: 'matched',
          match: {
            targetType: 'purchase',
            targetId: pur.id,
            targetReference: pur.title || 'Ankauf',
            targetName: pur.supplier?.name || 'Lieferant / Verkäufer',
            targetAmount: pur.purchase_price,
            confidence: 95,
            confidenceLabel: 'high',
            reason: `Wareneinkauf "${pur.title}" zugeordnet (${pur.purchase_price.toFixed(2)} €)`,
            purchase: pur,
          },
        };
      }

      if (isExactCost) {
        return {
          ...tx,
          status: 'matched',
          match: {
            targetType: 'purchase',
            targetId: pur.id,
            targetReference: pur.title || 'Ankauf',
            targetName: pur.supplier?.name || 'Lieferant',
            targetAmount: pur.purchase_price,
            confidence: 80,
            confidenceLabel: 'probable',
            reason: `Einkaufsbetrag (${pur.purchase_price.toFixed(2)} €) passt zu Ankauf "${pur.title}"`,
            purchase: pur,
          },
        };
      }
    }

    // Check Operating Expenses (DHL Paketmarken, eBay Gebühren, Verpackung)
    if (
      purposeLower.includes('dhl') ||
      counterpartyLower.includes('dhl') ||
      purposeLower.includes('hermes')
    ) {
      return {
        ...tx,
        status: 'matched',
        match: {
          targetType: 'operating_expense',
          targetId: 'opex-shipping',
          targetReference: 'DHL / Versandmarken',
          targetName: 'DHL Paket GmbH',
          targetAmount: absAmount,
          confidence: 95,
          confidenceLabel: 'high',
          reason: 'Betriebsausgabe: Porto & Versandmarken',
        },
      };
    }

    if (purposeLower.includes('ebay') || counterpartyLower.includes('ebay')) {
      return {
        ...tx,
        status: 'matched',
        match: {
          targetType: 'operating_expense',
          targetId: 'opex-fees',
          targetReference: 'eBay Plattformgebühren',
          targetName: 'eBay GmbH',
          targetAmount: absAmount,
          confidence: 95,
          confidenceLabel: 'high',
          reason: 'Betriebsausgabe: Marktplatz-Gebühren',
        },
      };
    }
  }

  // No match found
  return {
    ...tx,
    status: 'pending',
  };
}
