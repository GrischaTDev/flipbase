import { randomUUID } from 'node:crypto';
import {
  parseCheckoutCommand,
  parseCheckoutState,
  VintedCheckoutError,
  type CheckoutCommand,
  type CheckoutState,
} from '../../../supabase/functions/_shared/vinted-buyer.mts';
import { buyerPriceCents } from './vinted-buyer-read.ts';
import {
  identifierOrNull as id,
  recordOrNull as record,
  textOrNull as text,
} from './vinted-response-values.ts';

export type CheckoutOpening = Extract<CheckoutCommand, { kind: 'open' }>;
export interface CheckoutPreparation {
  accountId: string;
  command: CheckoutOpening;
}
export interface CheckoutDraft {
  transactionId: string;
  purchaseId: string | null;
}

export function parseCheckoutPreparation(input: unknown): CheckoutPreparation {
  const target = record(input);
  const accountId = target?.['accountId'];
  const command = parseCheckoutCommand(target?.['command']);
  if (
    !target ||
    Object.keys(target).length !== 2 ||
    typeof accountId !== 'string' ||
    !id(accountId) ||
    command.kind !== 'open' ||
    command.sellerId === accountId
  )
    throw new VintedCheckoutError('checkout_account');
  return { accountId, command };
}

export function parseCheckoutDraft(input: unknown): CheckoutDraft {
  const draft = record(input);
  const transactionId = draft?.['transactionId'];
  const purchaseId = draft?.['purchaseId'];
  if (
    !draft ||
    Object.keys(draft).length !== 2 ||
    typeof transactionId !== 'string' ||
    !id(transactionId) ||
    (purchaseId !== null &&
      (typeof purchaseId !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(purchaseId)))
  )
    throw new VintedCheckoutError('checkout_navigation');
  return { transactionId, purchaseId };
}

export const checkoutBuildUrl = 'https://core.vinted.de/api/v2/purchases/checkout/build';
export function checkoutBuildBody(transactionId: string) {
  return { purchase_items: [{ id: transactionId, type: 'transaction' as const }] };
}

function invalid(): never {
  throw new VintedCheckoutError('checkout_summary');
}

function euros(value: unknown, deduction = false) {
  const price = record(value);
  if (!price) return invalid();
  const amount = price['amount'];
  if (deduction && !/^-\d+(\.\d{1,2})?$/.test(String(amount))) return invalid();
  return (
    buyerPriceCents(deduction ? { ...price, amount: String(amount).slice(1) } : price, 'EUR') ??
    invalid()
  );
}

function preview(
  components: Record<string, unknown>,
  summary: Record<string, unknown>,
  target: CheckoutPreparation,
): CheckoutState {
  const lines = summary['fees_and_discounts'];
  const deductions = summary['deductions'] ?? [];
  if (
    !Array.isArray(lines) ||
    lines.length !== 3 ||
    !Array.isArray(deductions) ||
    deductions.length > 1
  )
    return invalid();
  const price = (title: RegExp) => {
    const line = lines.map(record).find((row) => title.test(text(row?.['title']) ?? ''));
    return euros(line?.['price']);
  };
  const itemCents = price(/^Artikel$/);
  const feeCents = price(/^(Vinted-Gebühr|Käuferschutz)$/);
  const shippingCents = price(/^Versand$/);
  const wallet = record(deductions[0]);
  if (deductions.length && !/Geldbeutel|Guthaben/.test(text(wallet?.['title']) ?? ''))
    return invalid();
  const balanceCents = deductions.length ? euros(wallet?.['price'], true) : 0;
  const totalCents = euros(record(record(components['pay_button_v2'])?.['total'])?.['price']);
  if (itemCents !== target.command.priceCents) throw new VintedCheckoutError('checkout_item');
  if (itemCents + feeCents + shippingCents !== euros(record(summary['subtotal'])?.['price']))
    return invalid();

  const address = record(record(components['shipping_address'])?.['address']);
  const options = record(components['shipping_pickup_options']);
  const modes = record(options?.['pickup_options']);
  const selected = options?.['selected_pickup_option'];
  const label = (key: 'home' | 'pickup', name: string) => {
    const option = record(modes?.[key]);
    if (!option) return null;
    const cost = euros(option['price']) / 100;
    return (
      name +
      (option['contains_different_prices'] === true ? ' Ab ' : ' ') +
      cost.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })
    );
  };
  const homeLabel = label('home', 'Lieferung nach Hause');
  const pickupLabel = label('pickup', 'Versand an Abholstelle');
  if (
    (!homeLabel && !pickupLabel) ||
    !address ||
    address['is_complete'] !== true ||
    options?.['address_is_missing'] !== false
  )
    return invalid();
  if (id(address['user_id']) !== target.accountId)
    throw new VintedCheckoutError('checkout_account');
  const street = text(address['line1'] ?? address['line_1']),
    city = text(address['city']),
    zip = text(address['postal_code']);
  if (!street || !city || !zip) return invalid();
  const payment = record(record(components['payment_method'])?.['selected_payment_method']);
  // Die erste Summe kann bereits einen Versandpreis enthalten, obwohl noch keine Station feststeht.
  return parseCheckoutState({
    phase: 'review',
    quote: randomUUID(),
    itemCents,
    feeCents,
    shippingCents,
    balanceCents,
    totalCents,
    homeLabel,
    pickupLabel,
    delivery:
      selected === 2 && pickupLabel ? 'pickup' : selected === 1 && homeLabel ? 'home' : null,
    address: [
      text(address['full_name']),
      street,
      text(address['line2'] ?? address['line_2']),
      zip + ' ' + city,
    ]
      .filter(Boolean)
      .join(', '),
    shipping: null,
    payment:
      totalCents === 0 ? null : text(record(payment?.['pay_in_method'])?.['translated_name']),
    choices: [],
    canPay: false,
  });
}

export function checkoutDraftFromResponse(
  value: unknown,
  transactionId: string,
  target: CheckoutPreparation,
) {
  const payload = record(value);
  const checkout = record(payload?.['checkout']);
  const components = record(checkout?.['components']);
  const summary = record(components?.['order_summary_v2']);
  const items = summary?.['order_items'];
  if (
    payload?.['code'] !== 0 ||
    !components ||
    !summary ||
    !Array.isArray(items) ||
    items.length !== 1 ||
    id(record(items[0])?.['id']) !== target.command.itemId
  )
    throw new VintedCheckoutError('checkout_item');
  const draft = parseCheckoutDraft({ transactionId, purchaseId: checkout?.['id'] });
  if (!draft.purchaseId) throw new VintedCheckoutError('checkout_navigation');
  try {
    return { draft, review: preview(components, summary, target) };
  } catch (error) {
    if (error instanceof VintedCheckoutError && error.code !== 'checkout_summary') throw error;
    // Unbekannte Preis- oder Versanddarstellung nur am selben Entwurf im Browser prüfen.
    return { draft, review: null };
  }
}
