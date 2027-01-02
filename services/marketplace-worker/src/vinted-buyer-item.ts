import type { Page, Response } from 'playwright';
import { VintedCheckoutError } from '../../../supabase/functions/_shared/vinted-buyer.mts';
import { readVintedAccountIdentity } from './vinted-browser-reader.ts';
import { buyerListing, requestForItem } from './vinted-buyer-read.ts';
import {
  observeVintedSessionRefresh,
  waitForVintedSessionRenewal,
} from './vinted-session-renewal.ts';
import { beforeVintedWrite } from './vinted-write-authorization.ts';

export type VintedBuyerTarget = `vinted_buy:${string}` | `vinted_offer:${string}`;

export function isVintedBuyerTarget(value: unknown): value is VintedBuyerTarget {
  return (
    typeof value === 'string' &&
    (/^vinted_buy:[1-9]\d{0,31}:[1-9]\d{0,31}$/.test(value) ||
      /^vinted_offer:[1-9]\d{0,31}:[1-9]\d{0,31}(?::[1-9]\d{0,8}:[1-9]\d{0,8})?$/.test(value))
  );
}

/** Nur die Kasse oder den Preisentwurf öffnen. Zahlen und Absenden bleiben manuell. */
export async function openVintedBuyerItem(
  page: Page,
  target: VintedBuyerTarget,
  authorize: () => Promise<void>,
  expected?: { sellerId: string; priceCents: number },
  verifyOnly = false,
): Promise<void> {
  if (!isVintedBuyerTarget(target)) throw new Error('Ungültiges Vinted-Artikelziel');
  const [action, accountId, itemId, priceCents, originalPriceCents] = target.split(':');
  let rateLimited = false;
  let offerOptionsLoaded = false;
  const observeLimit = (response: Response) => {
    if (expected && itemId && requestForItem(response, itemId)) offerOptionsLoaded = true;
    if (
      response.status() === 429 &&
      /^https:\/\/(?:www|core|api)\.vinted\.de\//.test(response.url())
    )
      rateLimited = true;
  };
  const verifyItem = () => {
    if (rateLimited) throw new Error('Vinted begrenzt derzeit die Anfragen');
    const url = new URL(page.url());
    if (
      url.origin !== 'https://www.vinted.de' ||
      /^\/items\/(\d+)(?:-[^/]+)?\/?$/.exec(url.pathname)?.[1] !== itemId
    )
      throw new Error('Vinted-Artikel stimmt nicht überein');
  };
  const verifyAccount = async () => {
    if ((await readVintedAccountIdentity(page))?.id !== accountId)
      throw new Error('Vinted-Konto stimmt nicht überein');
  };

  const checkout = action === 'vinted_buy';
  const freshCheckout = checkout && expected && page.url() === 'about:blank';
  if (freshCheckout) observeVintedSessionRefresh(page);
  else await verifyAccount();
  page.on('response', observeLimit);
  try {
    const response = await page.goto(`https://www.vinted.de/items/${itemId}`, {
      waitUntil: 'domcontentloaded',
      timeout: 20_000,
    });
    if (!response?.ok()) throw new Error('Vinted-Artikel nicht verfügbar');
    if (freshCheckout && !(await waitForVintedSessionRenewal(page, authorize, 20000)))
      throw new VintedCheckoutError('checkout_account');
    verifyItem();
    const trigger = checkout
      ? page
          .getByTestId('item-buy-button')
          .and(page.getByRole('button', { name: 'Kaufen', exact: true }))
      : page.getByRole('button', { name: 'Verhandeln', exact: true });
    await trigger.waitFor({ state: 'visible', timeout: 8_000 });
    verifyItem();
    if (expected && itemId) {
      const listing = buyerListing(
        await page.locator('script:not([src])').allTextContents(),
        itemId,
      );
      if (
        !checkout ||
        listing.currency !== 'EUR' ||
        listing.priceCents !== expected.priceCents ||
        listing.sellerId === accountId ||
        listing.sellerId !== expected.sellerId ||
        listing.canBuy === false
      )
        throw new VintedCheckoutError('checkout_item');
      // Vinted zeigt den Knopf bereits im HTML. Erst die Seite selbst fragt die Preisoptionen an.
      const waitForControls = async () => {
        if (listing.canOffer && !offerOptionsLoaded) {
          await page
            .waitForResponse((response) => !!requestForItem(response, itemId), { timeout: 3500 })
            .catch(() => undefined);
        }
        if (!offerOptionsLoaded) await page.waitForLoadState('load', { timeout: 4000 });
      };
      // Für die bekannte Transaktion wird kein Kaufknopf mehr betätigt.
      await Promise.all([verifyAccount(), verifyOnly ? undefined : waitForControls()]);
    } else await verifyAccount();
    verifyItem();
    if (verifyOnly) return;
    // Schon das Öffnen eines Entwurfs kann bei Vinted einen Vorgang vorbereiten.
    await beforeVintedWrite(authorize);
    verifyItem();
    await trigger.click({ timeout: 3_000 });
    if (checkout) return;
    verifyItem();
    const field = page.locator('input#offer[type="number"]');
    await field.waitFor({ state: 'visible', timeout: 5_000 });
    verifyItem();
    if (!priceCents || !originalPriceCents) return;
    const original = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(
      Number(originalPriceCents) / 100,
    );
    // Bei Preisänderung bleibt der Originaldialog zur manuellen Eingabe offen.
    const unchanged = await page
      .getByText('Artikelpreis: ' + original, { exact: true })
      .isVisible();
    verifyItem();
    if (unchanged) {
      await field.fill((Number(priceCents) / 100).toFixed(2), { timeout: 2_000 });
      verifyItem();
    }
  } finally {
    page.off('response', observeLimit);
  }
}
