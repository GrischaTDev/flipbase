import { randomUUID } from 'node:crypto';
import type { Locator, Page } from 'playwright';
import {
  parseCheckoutCommand,
  parseCheckoutState,
  VintedCheckoutError,
  type CheckoutCommand,
  type CheckoutState,
} from '../../../supabase/functions/_shared/vinted-buyer.mts';
import { readVintedAccountIdentity } from './vinted-browser-reader.ts';
import { openVintedBuyerItem } from './vinted-buyer-item.ts';
import { buildVintedCheckout } from './vinted-buyer-action.ts';
import { parseCheckoutDraft, type CheckoutDraft } from './vinted-checkout-draft.ts';
import {
  observeVintedSessionRefresh,
  waitForVintedSessionRenewal,
} from './vinted-session-renewal.ts';
import { readVintedBuyer } from './vinted-buyer-read.ts';
import { beforeVintedWrite } from './vinted-write-authorization.ts';

type Target = Extract<CheckoutCommand, { kind: 'open' }>;
type Method = 'shipping' | 'payment';
const timeout = 4000;

function invalid(): never {
  throw new Error('Die Vinted-Kasse stimmt nicht mehr mit deiner Auswahl überein.');
}
function clean(text: string) {
  return text.replace(/\s+/gu, ' ').trim();
}

function verify(page: Page, address: string) {
  const url = new URL(page.url());
  if (
    url.origin !== 'https://www.vinted.de' ||
    url.pathname !== '/checkout' ||
    url.searchParams.getAll('purchase_id').length !== 1 ||
    !url.searchParams.get('purchase_id') ||
    url.searchParams.getAll('order_type').length !== 1 ||
    url.searchParams.getAll('order_id').length > 1 ||
    url.searchParams.get('order_type') !== 'transaction' ||
    url.href !== address
  )
    return invalid();
}

function summary(page: Page) {
  return page.getByRole('complementary').filter({ hasText: 'Gesamtpreis' });
}
function payButton(page: Page) {
  return summary(page).getByRole('button', { name: 'Zahlen', exact: true });
}
function paymentGroup(page: Page) {
  return page.getByRole('radiogroup', { name: 'Andere Zahlungsmethoden', exact: true });
}
const allowedPayment =
  /^(?:PayPal|Klarna|Apple Pay|Google Pay|Bankkonto|Visa|Mastercard|Banküberweisung|Sofortüberweisung|Vinted-Guthaben)\b/i;
async function selectedPayment(page: Page) {
  // Vinted lässt die Liste nach der Auswahl teilweise offen. Die Bankkarten-Schaltfläche ist keine Auswahl.
  const group = paymentGroup(page);
  if (!(await group.isVisible())) return labelOf(changeButton(page, 'payment'));
  const selected = group.getByRole('radio', { checked: true });
  if ((await selected.count()) !== 1 || !(await selected.isEnabled({ timeout }))) return null;
  const name = await labelOf(selected);
  return name && allowedPayment.test(name) ? name : null;
}
function changeButton(page: Page, kind: Method) {
  if (kind === 'shipping')
    return page.locator('#shipping_pickup_details').getByRole('button').first();
  return page
    .locator('#payment-method-heading')
    .locator('xpath=ancestor::*[.//button or .//*[@role="button"]][1]')
    .getByRole('button')
    .first();
}

// Innerhalb der Preisübersicht lesen, da Gesamtpreis und Geldbeutel in getrennten Blöcken stehen.
function readCheckoutPrices(element: Element) {
  const isPriceText = (node: Element) =>
    node.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
    !node.closest('[role="tooltip"],[aria-hidden="true"]');
  if (element.querySelector('[data-testid="checkout-order-summary-v2"]')) {
    const field = (id: string) => {
      const nodes = element.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`);
      const node = nodes[0];
      if (!node) return null;
      if (nodes.length > 1 || !isPriceText(node))
        throw new Error('Betrag nicht eindeutig sichtbar.');
      return node.innerText;
    };
    return {
      item: field('checkout-order-summary-v2-price-item-price'),
      fee: field('checkout-order-summary-v2-price-buyer-protection-fee-price'),
      shipping: field('checkout-order-summary-v2-price-shipping-price'),
      subtotal: field('checkout-order-summary-v2-subtotal-price'),
      wallet: field('checkout-order-summary-v2-price-order-summary-wallet-deduction'),
      total: field('single-checkout-order-summary-total-to-pay-price'),
    };
  }
  // Ältere Ansichten haben nur Beschriftungen. Unsichtbare Tooltips stehen zwischen Titel und Preis.
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const parts = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (parent && isPriceText(parent)) parts.push(node.textContent);
  }
  return parts.join(' ');
}

function labelledPrices(raw: string) {
  const text = clean(raw).replace(/Informationen (?:zur Vinted-Gebühr|zum Käuferschutz) /gi, '');
  const amount = (label: string) => {
    const matches = [
      ...text.matchAll(new RegExp('(?:^| )' + label + ' ([0-9.]+,[0-9]{2} ?€)', 'gi')),
    ];
    if (matches.length > 1) return invalid();
    return matches[0]?.[1] ?? null;
  };
  return {
    item: amount('Artikel'),
    fee: amount('(?:Vinted-Gebühr|Käuferschutz)'),
    shipping: amount('Versand'),
    subtotal: amount('Zwischensumme'),
    wallet: text.match(/(?:Geldbeutel|Guthaben)[^€]{0,40}([-−] ?[0-9.,]+ ?€)/i)?.[1] ?? null,
    total: amount('Gesamtpreis'),
  };
}

export function checkoutAmounts(raw: ReturnType<typeof readCheckoutPrices>) {
  const fields = typeof raw === 'string' ? labelledPrices(raw) : raw;
  const cents = (value: string | null, deduction = false) => {
    if (value === null) return null;
    const match = /^([-−] ?)?([0-9]+|[0-9]{1,3}(?:[.][0-9]{3})+),([0-9]{2}) ?€$/.exec(clean(value));
    if (!match || !!match[1] !== deduction) return invalid();
    const price = Number(match[2]!.replaceAll('.', '') + match[3]);
    return Number.isSafeInteger(price) ? price : invalid();
  };
  const itemCents = cents(fields.item);
  const feeCents = cents(fields.fee);
  const shippingCents = cents(fields.shipping);
  const totalCents = cents(fields.total);
  const subtotal = cents(fields.subtotal);
  const balanceCents = cents(fields.wallet, true) ?? 0;
  if (
    !itemCents ||
    feeCents === null ||
    (subtotal !== null &&
      shippingCents !== null &&
      itemCents + feeCents + shippingCents !== subtotal) ||
    (totalCents !== null &&
      shippingCents !== null &&
      itemCents + feeCents + shippingCents !== totalCents + balanceCents)
  )
    return invalid();
  return { itemCents, feeCents, shippingCents, totalCents, balanceCents };
}

async function labelOf(locator: Locator) {
  if (!(await locator.isVisible())) return null;
  const accessible = (await locator.ariaSnapshot({ timeout, depth: 1 }))
    .split('\n')[0]
    ?.match(/^- (?:radio|button|checkbox) "(.+?)"(?: \[|:|$)/)?.[1];
  const text =
    accessible ||
    (await locator.evaluate((node) => {
      const input = node as HTMLInputElement;
      const label = input.labels?.[0] ?? node.closest('label');
      return (
        node.getAttribute('aria-label') || label?.innerText || (node as HTMLElement).innerText || ''
      );
    }));
  return (
    clean(text)
      .replace(/,? ?Ändern$/i, '')
      .trim() || null
  );
}

function deliveryBox(page: Page, mode: 'home' | 'pickup') {
  return page.locator('#shipping_pickup_options').getByRole('checkbox', {
    name: mode === 'home' ? /^Lieferung nach Hause/ : /^Versand an Abholstelle/,
  });
}

function matchesShipping(
  shipping: string,
  delivery: CheckoutState['delivery'],
  cents: number | null,
) {
  const prices = [...shipping.matchAll(/([0-9]+),([0-9]{2})\s*€/gu)];
  return (
    prices.length === 1 &&
    Number(prices[0]![1]) * 100 + Number(prices[0]![2]) === cents &&
    delivery !== null &&
    (delivery === 'home' ? /Hauslieferung/i : /Abholstelle/i).test(shipping)
  );
}

async function review(page: Page, address: string, quote: string): Promise<CheckoutState> {
  verify(page, address);
  const home = deliveryBox(page, 'home'),
    pickup = deliveryBox(page, 'pickup');
  const [values, homeLabel, pickupLabel, addressText, shippingText, paymentText, enabled] =
    await Promise.all([
      summary(page).evaluate(readCheckoutPrices, undefined, { timeout }),
      labelOf(home),
      labelOf(pickup),
      labelOf(page.locator('#shipping_address').getByRole('button').first()),
      labelOf(changeButton(page, 'shipping')),
      selectedPayment(page),
      payButton(page)
        .isEnabled({ timeout: 1000 })
        .catch(() => false),
    ]);
  const amounts = checkoutAmounts(values);
  const isHome = homeLabel && (await home.isChecked({ timeout }));
  const isPickup = pickupLabel && (await pickup.isChecked({ timeout }));
  const delivery = isHome && !isPickup ? 'home' : isPickup && !isHome ? 'pickup' : null;
  const selected = (text: string | null) =>
    text && !/^(?:Wähle |Wähl )|(?:wählen|hinzufügen|eintragen|auswählen)$/i.test(text)
      ? text
      : null;
  const shipping = selected(shippingText);
  if (delivery && !shippingText) return invalid();
  if (shipping && !matchesShipping(shipping, delivery, amounts.shippingCents)) return invalid();
  if (!shipping) {
    amounts.shippingCents = null;
    amounts.totalCents = null;
    amounts.balanceCents = 0;
  }
  const payment =
    amounts.totalCents === 0 ||
    /^(?:Informationen zur Zahlung|Bankkarte Kredit- oder Debitkarte verwenden)/i.test(
      paymentText ?? '',
    )
      ? null
      : selected(paymentText);
  const canPay = !!(
    enabled &&
    delivery &&
    shipping &&
    selected(addressText) &&
    amounts.totalCents !== null &&
    amounts.shippingCents !== null &&
    (amounts.totalCents === 0 || payment)
  );
  verify(page, address);
  return parseCheckoutState({
    phase: 'review',
    quote,
    ...amounts,
    delivery,
    homeLabel,
    pickupLabel,
    address: addressText,
    shipping,
    payment,
    canPay,
    choices: [],
  });
}

async function choices(page: Page, kind: Method) {
  const available = new Map<string, Locator>();
  const shipping = page
    .locator('#shipping_pickup_details')
    .getByRole('checkbox', { name: /€.*Hauslieferung/i });
  const stations = page.getByRole('listitem').getByRole('button', { name: /€.*Abholstelle/i });
  const controls =
    kind === 'payment'
      ? ((await paymentGroup(page).isVisible()) ? paymentGroup(page) : page).getByRole('radio')
      : shipping.or(stations);
  await controls
    .first()
    .waitFor({ state: 'visible', timeout })
    .catch(() => undefined);
  for (const option of (await controls.all()).slice(0, 80)) {
    const label = await labelOf(option);
    if (
      !label ||
      label.length > 400 ||
      !(await option.isEnabled({ timeout })) ||
      /Zahlen|bestellen|hinzufügen|abschließen/i.test(label)
    )
      continue;
    if (kind === 'payment' && !allowedPayment.test(label)) continue;
    if (available.has(label)) continue;
    available.set(label, option);
  }
  return available;
}

type Selection =
  | { kind: 'shipping' | 'payment'; choice: string; delivery: CheckoutState['delivery'] }
  | { kind: 'delivery'; delivery: 'home' | 'pickup' };

function matchesSelection(state: CheckoutState, selection: Selection) {
  if (state.delivery !== selection.delivery) return false;
  if (selection.kind === 'delivery') return true;
  return state[selection.kind] === selection.choice;
}

async function changedReview(page: Page, address: string, selection?: Selection, limit = 6500) {
  const quote = randomUUID();
  // Die Auswahl und die neu berechneten Beträge treffen im Anbieterformular getrennt ein.
  let last: CheckoutState | undefined;
  const until = Date.now() + limit;
  do {
    verify(page, address);
    const state = await review(page, address, quote).catch(() => undefined);
    if (
      state &&
      last &&
      JSON.stringify(state) === JSON.stringify(last) &&
      (!selection || matchesSelection(state, selection))
    )
      return state;
    last = state;
    await new Promise((resolve) => setTimeout(resolve, 250));
  } while (Date.now() < until);
  return invalid();
}

async function confirmed(
  page: Page,
  accountId: string,
  target: Target,
  amounts: CheckoutState,
  start: number,
) {
  // Ein Klick oder eine Weiterleitung ist kein Beleg. Nur eine neue passende Abbuchung zählt.
  const list = await readVintedBuyer(page, accountId, { kind: 'orders', page: 1 });
  if (list.kind !== 'orders') return false;
  const latest = list.orders[0];
  if (!latest) return false;
  const result = await readVintedBuyer(page, accountId, { kind: 'order', orderId: latest.orderId });
  if (result.kind !== 'order') return false;
  const order = result.order;
  return (
    !!order.paidAt &&
    Date.parse(order.paidAt) >= start - 1000 &&
    order.buyerId === accountId &&
    order.sellerId === target.sellerId &&
    order.orderUuid === latest.orderUuid &&
    order.items.length === 1 &&
    order.items[0]?.itemId === target.itemId &&
    order.currency === 'EUR' &&
    order.itemsCents === target.priceCents &&
    order.feeCents === amounts.feeCents &&
    order.shippingCents === amounts.shippingCents &&
    order.totalCents === amounts.totalCents! + amounts.balanceCents
  );
}

interface OpenCheckout {
  accountId: string;
  target: Target;
  page: Page;
  address: string;
  current: CheckoutState;
}

async function reloadReview(session: OpenCheckout, selection?: Selection) {
  const { page, address, accountId } = session;
  // Nur die bereits geöffnete Bestellung erneut lesen. Keine Auswahl oder Zahlung wiederholen.
  verify(page, address);
  await page.goto(address, { waitUntil: 'domcontentloaded', timeout: 15000 });
  await summary(page).waitFor({ state: 'visible', timeout: 12000 });
  verify(page, address);
  const [identity, state] = await Promise.all([
    readVintedAccountIdentity(page),
    changedReview(page, address, selection),
  ]);
  verify(page, address);
  if (identity?.id !== accountId || state.itemCents !== session.target.priceCents) return invalid();
  return state;
}

async function selectedReview(session: OpenCheckout, selection: Selection) {
  const { page, address } = session;
  const result = await changedReview(page, address, selection, 4500).catch(() => undefined);
  if (!result) return reloadReview(session, selection);
  if (result.itemCents !== session.target.priceCents) return invalid();
  return result;
}

async function changeChoice(
  session: OpenCheckout,
  command: Extract<CheckoutCommand, { kind: 'choose' | 'back' }>,
) {
  const { page, current, address } = session;
  const mode = current.phase;
  if (mode !== 'payment' && mode !== 'shipping') return invalid();
  if (command.kind === 'back') return reloadReview(session);
  if (!current.choices.includes(command.choice)) return invalid();
  const options = await choices(page, mode);
  const option = options.get(command.choice);
  if (!option || (await labelOf(option)) !== command.choice) return invalid();
  verify(page, address);
  await option.click({ timeout });
  if (mode === 'shipping' && current.delivery === 'pickup') {
    const save = page.getByRole('button', { name: 'Bestätigen', exact: true });
    await save.waitFor({ state: 'visible', timeout });
    verify(page, address);
    if (
      !(await page
        .getByRole('listitem')
        .getByRole('button', { name: /€.*Abholstelle/i })
        .count())
    )
      return invalid();
    await save.click({ timeout });
    await save.waitFor({ state: 'hidden', timeout });
  }
  return selectedReview(session, {
    kind: mode,
    choice: command.choice,
    delivery: current.delivery,
  });
}

async function resumeCheckout(
  page: Page,
  accountId: string,
  command: Target,
  authorize: () => Promise<void>,
  input: CheckoutDraft,
) {
  const known = parseCheckoutDraft(input);
  let prepared;
  if (!known.purchaseId) {
    await openVintedBuyerItem(
      page,
      `vinted_buy:${accountId}:${command.itemId}`,
      authorize,
      command,
      true,
    );
    prepared = await buildVintedCheckout(
      page,
      { accountId, command },
      known.transactionId,
      authorize,
    );
  } else observeVintedSessionRefresh(page);
  const draft = prepared?.draft ?? known;
  if (!draft.purchaseId) return invalid();
  const url = new URL('https://www.vinted.de/checkout');
  url.searchParams.set('purchase_id', draft.purchaseId);
  url.searchParams.set('order_id', draft.transactionId);
  url.searchParams.set('order_type', 'transaction');
  await beforeVintedWrite(authorize);
  // Während die gesperrte Vorschau sichtbar ist, darf nur diese Bestellung laden.
  const loaded = page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 15000 }).then(
    (response) => response?.ok() === true,
    () => false,
  );
  return { page, accountId, target: command, address: url.href, loaded, review: prepared?.review };
}

export function createVintedCheckout(currentPage: () => Page) {
  let session: OpenCheckout | undefined;
  let pending: Awaited<ReturnType<typeof resumeCheckout>> | undefined;
  let started = false;
  return async (
    accountId: string,
    input: CheckoutCommand,
    authorize: () => Promise<void>,
    draft?: CheckoutDraft,
  ): Promise<CheckoutState> => {
    const command = parseCheckoutCommand(input);
    const page = currentPage();
    if (command.kind === 'open') {
      if (started || command.sellerId === accountId) return invalid();
      started = true;
      if (draft) {
        pending = await resumeCheckout(page, accountId, command, authorize, draft);
        if (pending.review?.delivery) return pending.review;
      } else
        await openVintedBuyerItem(
          page,
          `vinted_buy:${accountId}:${command.itemId}`,
          authorize,
          command,
        );
    }
    if (command.kind === 'open' || pending) {
      const opening = pending;
      const openingTarget = command.kind === 'open' ? command : opening?.target;
      if (!openingTarget) return invalid();
      if (opening) {
        if (
          opening.page !== page ||
          opening.accountId !== accountId ||
          !['open', 'shipping', 'payment', 'delivery'].includes(command.kind)
        )
          return invalid();
        pending = undefined;
        if (!(await opening.loaded)) throw new VintedCheckoutError('checkout_navigation');
        if (!(await waitForVintedSessionRenewal(page, authorize, 20000)))
          throw new VintedCheckoutError('checkout_account');
        verify(page, opening.address);
      }
      try {
        await page.waitForURL(
          (url) => url.origin === 'https://www.vinted.de' && url.pathname === '/checkout',
          { waitUntil: 'domcontentloaded', timeout: 15000 },
        );
      } catch {
        throw new VintedCheckoutError('checkout_navigation');
      }
      const initial = new URL(page.url());
      verify(page, initial.href);
      await summary(page)
        .waitFor({ state: 'visible', timeout: 12000 })
        .catch(() => {
          throw new VintedCheckoutError('checkout_summary');
        });
      // Erst die geladene Übersicht an die endgültige Adresse derselben Bestellung binden.
      const address = page.url();
      verify(page, address);
      const params = new URL(address).searchParams;
      if (
        ['purchase_id', 'order_id'].some(
          (key) =>
            initial.searchParams.has(key) && initial.searchParams.get(key) !== params.get(key),
        )
      )
        throw new VintedCheckoutError('checkout_navigation');
      const [identity, current] = await Promise.all([
        readVintedAccountIdentity(page),
        changedReview(page, address).catch(() => {
          throw new VintedCheckoutError('checkout_summary');
        }),
      ]);
      if (identity?.id !== accountId) throw new VintedCheckoutError('checkout_account');
      verify(page, address);
      if (current.itemCents !== openingTarget.priceCents)
        throw new VintedCheckoutError('checkout_item');
      if (command.kind === 'shipping' && current.delivery !== opening?.review?.delivery)
        return invalid();
      session = { accountId, target: openingTarget, page, address, current };
      page.once('close', () => {
        session = undefined;
      });
      if (
        command.kind === 'open' ||
        (command.kind === 'delivery' && command.delivery === current.delivery)
      )
        return current;
    }
    const active = session;
    if (!active || active.page !== page || active.accountId !== accountId) return invalid();
    const { address, current, target } = active;
    verify(page, address);
    if ((await readVintedAccountIdentity(page))?.id !== accountId) return invalid();
    await beforeVintedWrite(authorize);
    verify(page, address);
    if (command.kind === 'choose' || command.kind === 'back') {
      active.current = await changeChoice(active, command);
      return active.current;
    }
    if (current.phase !== 'review') return invalid();
    if (command.kind === 'pay') {
      if (
        command.quote !== current.quote ||
        !current.canPay ||
        current.itemCents !== target.priceCents
      )
        return invalid();
      session = undefined;
      const snapshot = await review(page, address, command.quote);
      if (JSON.stringify(snapshot) !== JSON.stringify(current)) return invalid();
      const start = Date.now();
      let paid = false;
      try {
        verify(page, address);
        await payButton(page).click({ timeout });
        await page
          .waitForURL((url) => url.href !== address, {
            waitUntil: 'domcontentloaded',
            timeout: 6500,
          })
          .catch(() => undefined);
        if (new URL(page.url()).origin === 'https://www.vinted.de')
          paid = await confirmed(page, accountId, target, current, start);
      } catch {
        // Nach einem Zahlungsversuch niemals erneut klicken.
      }
      return { ...current, canPay: false, phase: paid ? 'submitted' : 'unknown' };
    }
    if (command.kind === 'delivery') {
      const option = deliveryBox(page, command.delivery);
      if (command.delivery === current.delivery || !(await option.isEnabled({ timeout })))
        return invalid();
      await option.click({ timeout });
      active.current = await selectedReview(active, command);
    } else {
      if (command.kind === 'payment' && current.totalCents === 0) return invalid();
      if (command.kind !== 'payment' || !(await paymentGroup(page).isVisible())) {
        const button = changeButton(page, command.kind);
        const label = await labelOf(button);
        if (
          !label ||
          /zahlen|zahlungspflichtig|bestellen|abschließen|Informationen zur Zahlung/i.test(label) ||
          (await button.evaluate((node) => !!node.closest('aside,[role="complementary"]')))
        )
          return invalid();
        verify(page, address);
        await button.click({ timeout });
      }
      const available = await choices(page, command.kind);
      verify(page, address);
      active.current = {
        ...current,
        phase: command.kind,
        choices: [...available.keys()],
        canPay: false,
      };
    }
    return active.current;
  };
}
