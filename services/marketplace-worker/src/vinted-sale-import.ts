import { createHash } from 'crypto';
import type {
  VintedConversationVersion,
  VintedImportAreas,
  VintedImportEntry,
} from './vinted-account-import-contracts.ts';
import { atImportStage, VintedImportRequestError } from './vinted-account-import-errors.ts';
import {
  isVintedConversationSaleTransaction,
  isVintedSellerOrder,
  vintedConversationSaleRead,
} from './vinted-conversation-sale-read.ts';
import { readVintedNegotiationPurchase } from './vinted-negotiation-contracts.ts';
import { identifierOrNull, recordOrNull, textOrNull } from './vinted-response-values.ts';
import {
  readVintedSale,
  readVintedShippingLabelState,
  vintedShipmentInTransit,
} from './vinted-sales.ts';
import {
  parseVintedShippingCarrier,
  vintedCarrierName,
  vintedShippingCarrierName,
} from './vinted-shipping-label-contracts.ts';
import {
  areaReadFailure,
  readVintedJson,
  type SourceReadContext,
  type VintedReadSource,
} from './vinted-source-read.ts';

/** Der Kauf erscheint als eigenes Ereignis im Gesprächsverlauf. */
export function vintedPurchaseEntry(
  transaction: Record<string, unknown> | null,
  conversation: Record<string, unknown> | null,
  conversationId: string,
  accountId: string,
  observedAt: string,
): VintedImportEntry | null {
  const purchase = readVintedNegotiationPurchase(transaction, conversation, accountId, observedAt);
  if (!purchase) return null;
  return {
    kind: 'message',
    externalId: `event:${createHash('sha256')
      .update('purchase:' + purchase.event.transactionId)
      .digest('hex')}`,
    parentExternalId: conversationId,
    sortAt: purchase.occurredAt,
    body: {
      title: 'Kauf',
      text: null,
      occurredAt: purchase.occurredAt,
      direction: 'unknown',
      messageType: 'purchase',
      priceLabel: null,
      negotiationEvent: purchase.event,
    },
  };
}

/** Ein eigenes Angebot ohne Bestellung ist kein Verkauf. */
export function rejectedVintedSaleId(
  conversation: Record<string, unknown> | null,
  transaction: Record<string, unknown> | null,
  accountId: string,
): string | null {
  const relation = recordOrNull(conversation?.['transaction']);
  const saleId = identifierOrNull(transaction?.['id']);
  return saleId &&
    identifierOrNull(relation?.['id']) === saleId &&
    identifierOrNull(transaction?.['seller_id']) === accountId &&
    textOrNull(transaction?.['status_title']) === 'Angebot'
    ? saleId
    : null;
}

/**
 * Ergänzt einen belegten Verkauf und merkt ihn am Gespräch, damit spätere Abgleiche ihn
 * wiedererkennen. Ein bereits übernommener Verkauf wird nicht doppelt angelegt.
 */
export function addVintedSaleEntry(
  entries: VintedImportEntry[],
  conversationEntry: VintedImportEntry,
  detail: Record<string, unknown> | null,
  transaction: Record<string, unknown> | null,
  previous: VintedConversationVersion | undefined,
  accountId: string,
  observedAt: string,
): void {
  const conversation = recordOrNull(detail?.['conversation']);
  const sale = readVintedSale(
    {
      ...conversation,
      item_title: conversation?.['item_title'] ?? conversationEntry.body['itemTitle'],
      item_id: conversation?.['item_id'] ?? conversationEntry.body['itemId'],
    },
    transaction,
    accountId,
    observedAt,
    previous?.saleTransactionId && previous.saleSellerId
      ? { transactionId: previous.saleTransactionId, sellerId: previous.saleSellerId }
      : undefined,
  );
  if (detail?.['saleTrackingChecked'] === true)
    conversationEntry.body['saleTrackingVersion'] = sale ? 3 : 2;
  else if (detail?.['saleTrackingChecked'] === false)
    delete conversationEntry.body['saleTrackingVersion'];
  if (
    !sale ||
    entries.some((entry) => entry.kind === 'sale' && entry.externalId === sale.externalId)
  )
    return;
  const shippingCarrier = parseVintedShippingCarrier({
    shipmentId: sale.body.shipmentId,
    name: detail?.['shippingCarrierName'],
  });
  const publication =
    !sale.body.isBundle && sale.body.itemCount === 1 && sale.body.itemIds.length === 1
      ? entries.find(
          (entry) => entry.kind === 'publication' && entry.externalId === sale.body.itemIds[0],
        )
      : undefined;
  entries.push({
    kind: 'sale',
    ...sale,
    body: {
      ...sale.body,
      imageUrl:
        sale.body.imageUrl ??
        (sale.body.itemIds.length === 1 && sale.body.itemIds[0] === conversationEntry.body['itemId']
          ? (conversationEntry.body['itemImageUrl'] ?? null)
          : null),
      ...(shippingCarrier ? { shippingCarrierName: shippingCarrier.name } : {}),
      brand: publication?.body['brand'] ?? null,
      size: publication?.body['size'] ?? null,
    },
  });
  const sameSale =
    conversationEntry.body['saleTransactionId'] === sale.externalId &&
    conversationEntry.body['saleSellerId'] === accountId;
  conversationEntry.body['saleTransactionId'] = sale.externalId;
  conversationEntry.body['saleSellerId'] = accountId;
  if (shippingCarrier) conversationEntry.body['shippingCarrier'] = shippingCarrier;
  else if (!sameSale || sale.body.shipmentId) delete conversationEntry.body['shippingCarrier'];
}

/** Verkaufsangaben, die zusätzlich zu einem Gespräch gelesen wurden. */
export interface VintedConversationSaleDetails {
  readonly transaction: unknown;
  readonly shippingCarrierName: string | null;
  readonly saleTrackingChecked: boolean;
}

/** Liest Bestellung und Versanddienst zu einem Gespräch, sofern Vinted dort einen Verkauf nennt. */
export async function readVintedConversationSale(options: {
  readonly source: VintedReadSource;
  readonly reads: SourceReadContext;
  readonly areas: VintedImportAreas;
  readonly accountId: string;
  readonly conversationId: string;
  readonly messagingId: string | undefined;
  readonly relation: Record<string, unknown> | null;
  readonly previous: VintedConversationVersion | undefined;
  readonly hasSoldEvent: boolean;
  readonly isRequested: boolean;
  readonly observedAt: string;
  readonly canReadDetail: () => boolean;
}): Promise<VintedConversationSaleDetails> {
  const {
    source,
    reads,
    areas,
    accountId,
    conversationId,
    messagingId,
    relation,
    previous,
    isRequested,
    observedAt,
    canReadDetail,
  } = options;
  const previousSale =
    previous?.saleTransactionId && previous.saleSellerId
      ? { transactionId: previous.saleTransactionId, sellerId: previous.saleSellerId }
      : undefined;
  const saleRead = vintedConversationSaleRead(relation, accountId, observedAt, previousSale);
  const escrowOrderId = identifierOrNull(relation?.['escrowOrderId']);
  const orderSale =
    !!escrowOrderId &&
    (previousSale
      ? previousSale.transactionId === escrowOrderId && previousSale.sellerId === accountId
      : options.hasSoldEvent);
  const transactionId = orderSale ? escrowOrderId : saleRead.transactionId;
  let transaction: unknown = null;
  if (
    transactionId &&
    canReadDetail() &&
    (!isRequested ||
      orderSale ||
      previousSale?.sellerId === accountId ||
      readVintedSale(relation, null, accountId, observedAt) !== null)
  ) {
    await atImportStage('transaction', reads.authorize);
    if (canReadDetail())
      try {
        const response = await readVintedJson(
          source,
          `/api/v2/transactions/${transactionId}`,
          reads,
        );
        const current = recordOrNull(recordOrNull(response)?.['transaction']);
        const buyerId = identifierOrNull(current?.['buyer_id']);
        const valid = orderSale
          ? isVintedSellerOrder(current, transactionId, accountId, conversationId) &&
            current?.['user_msg_thread_id'] === messagingId &&
            buyerId !== null &&
            buyerId === identifierOrNull(recordOrNull(relation?.['opposite_user'])?.['id'])
          : isVintedConversationSaleTransaction(current, transactionId, accountId);
        if (!valid) {
          if (reads.sourceFailures.length < 8)
            reads.sourceFailures.push({ area: 'sales', issue: 'transaction_shape' });
          throw new VintedImportRequestError('invalid_response');
        }
        // Der Chat nennt höchstens die Transaktionsnummer; Sendung und Aktionen stehen im Verkauf.
        if (relation && current) {
          const known = recordOrNull(relation['transaction']);
          relation['transaction'] = {
            ...known,
            id: transactionId,
            seller_id: current['seller_id'] ?? known?.['seller_id'],
            shipment_id: recordOrNull(current['shipment'])?.['id'],
            available_actions: current['available_actions'],
          };
        }
        transaction = response;
      } catch (error) {
        areas.sales = areaReadFailure('transaction', error, true);
      }
  }
  const conversationTransaction = recordOrNull(relation?.['transaction']);
  const shipmentId = identifierOrNull(conversationTransaction?.['shipment_id']);
  const shipment = recordOrNull(
    recordOrNull(recordOrNull(transaction)?.['transaction'])?.['shipment'],
  );
  const previousCarrier = previous?.shippingCarrier;
  const cachedCarrierName =
    previousCarrier &&
    previousCarrier.shipmentId === shipmentId &&
    previousSale?.transactionId === transactionId &&
    previousSale?.sellerId === accountId
      ? previousCarrier.name
      : null;
  let shippingCarrierName = vintedCarrierName(shipment) ?? cachedCarrierName;
  // Im offenen Anforderungsformular kann Vinted den Versanddienst schon vor dem Schein liefern.
  if (
    !shippingCarrierName &&
    transaction &&
    shipmentId &&
    canReadDetail() &&
    (readVintedShippingLabelState(conversationTransaction, relation?.['messages']).action ||
      (isRequested && shipment?.['status_title'] === vintedShipmentInTransit))
  ) {
    await atImportStage('transaction', reads.authorize);
    shippingCarrierName = vintedShippingCarrierName(
      await readVintedJson(source, `/api/v2/shipments/${shipmentId}/label_options`, reads).catch(
        () => null,
      ),
    );
  }
  return {
    transaction,
    shippingCarrierName,
    saleTrackingChecked: transactionId
      ? transaction !== null
      : saleRead.canConfirmWithoutTransaction,
  };
}
