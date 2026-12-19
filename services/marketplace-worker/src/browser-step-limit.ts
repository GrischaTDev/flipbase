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
