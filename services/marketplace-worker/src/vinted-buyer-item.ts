import type { Page, Response } from 'playwright';
import { readVintedAccountIdentity } from './vinted-browser-reader.ts';
import { beforeVintedWrite } from './vinted-write-authorization.ts';

export type VintedBuyerTarget = `vinted_buy:${string}` | `vinted_offer:${string}`;

export function isVintedBuyerTarget(value: unknown): value is VintedBuyerTarget {
  return (
    typeof value === 'string' &&
    (/^vinted_buy:[1-9]\d{0,31}:[1-9]\d{0,31}$/.test(value) ||
      /^vinted_offer:[1-9]\d{0,31}:[1-9]\d{0,31}(?::[1-9]\d{0,8}:[1-9]\d{0,8})?$/.test(value))
  );
}

/** Nur die Artikelseite oder den Preisentwurf öffnen. Über das Absenden entscheidet das Mitglied. */
export async function openVintedBuyerItem(
  page: Page,
  target: VintedBuyerTarget,
  authorize: () => Promise<void>,
): Promise<void> {
  if (!isVintedBuyerTarget(target)) throw new Error('Ungültiges Vinted-Artikelziel');
  const [action, accountId, itemId, priceCents, originalPriceCents] = target.split(':');
  let rateLimited = false;
  const observeLimit = (response: Response) => {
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

  await verifyAccount();
  page.on('response', observeLimit);
  try {
    const response = await page.goto(`https://www.vinted.de/items/${itemId}`, {
      waitUntil: 'domcontentloaded',
      timeout: 20_000,
    });
    if (!response?.ok()) throw new Error('Vinted-Artikel nicht verfügbar');
    verifyItem();
    const negotiate =
      action === 'vinted_offer'
        ? page.getByRole('button', { name: 'Verhandeln', exact: true })
        : null;
    await negotiate?.waitFor({ state: 'visible', timeout: 8_000 });
    verifyItem();
    await verifyAccount();
    verifyItem();
    if (!negotiate) return;

    // Schon das Öffnen des Entwurfs kann bei Vinted ein Gespräch vorbereiten.
    await beforeVintedWrite(authorize);
    verifyItem();
    await negotiate.click({ timeout: 3_000 });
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
