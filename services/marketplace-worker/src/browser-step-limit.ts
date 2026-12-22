import type { Page } from 'playwright';

/** Ein Browserschritt hat nicht rechtzeitig geantwortet; seine Wirkung bleibt offen. */
export class BrowserStepTimeoutError extends Error {
  constructor() {
    super('Browserschritt hat nicht geantwortet');
  }
}

/**
 * Begrenzt einen einzelnen Browserschritt. `page.evaluate`, `count` oder `close` warten sonst
 * unbegrenzt, wenn eine Seite nicht mehr reagiert, und belegen den Browser bis zum Sitzungsende.
 */
export async function withBrowserStepLimit<T>(operation: Promise<T>, limitMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new BrowserStepTimeoutError()), limitMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Nur für den vom Worker selbst geöffneten Tab. Ein bestätigter Versand bleibt auch bei einem hängenden Tab erhalten. */
export async function closeReservedListingPage(page: Page): Promise<void> {
  // Firefox hängt gelegentlich beim Wechsel zum übrigen Tab, wenn das Formular noch geladen ist.
  if (page.context().pages().length > 1 && page.url() !== 'about:blank')
    await page.goto('about:blank', { waitUntil: 'commit', timeout: 1_000 }).catch(() => undefined);
  await withBrowserStepLimit(page.close(), 5_000).catch(() => undefined);
}
