import type { Page } from 'playwright';

const origin = 'https://www.vinted.de';
const createPath = '/api/v2/item_upload/items';

/** Erkennt ausschließlich das eigene Profil oder eine Artikeladresse nach dem Speichern. */
export function vintedListingSaveDestination(url: URL, accountId: string): string | null {
  if (url.origin !== origin || url.hash) return null;
  if (url.pathname === '/member/' + accountId)
    return !url.search || url.search === '?promo_shown=true' ? 'profile' : null;
  return !url.search
    ? (/^\/items\/([1-9][0-9]{0,31})(?:-[^\s/?#]*)?$/.exec(url.pathname)?.[1] ?? null)
    : null;
}

/** Beobachtet die native Speicherantwort und bei Relists die frische Quittung des Formulars. */
export async function observeVintedListingCreation(
  page: Page,
  timeout: number,
  observeFormReceipt: boolean,
) {
  const session = await page.context().newCDPSession(page);
  let finish: (id: string | null) => void = () => undefined;
  const result = new Promise<string | null>((resolve) => {
    finish = resolve;
  });
  const receipt = new Map<string, string>();
  let ambiguousReceipt = false;
  let rejected = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { frameTree } = await session.send('Page.getFrameTree');
    if (observeFormReceipt) {
      // Nur Änderungen während dieses Speicherversuchs zählen. Das Profil kann die Quittung
      // bei der Weiterleitung sofort verbrauchen. Vorhandene Speicherwerte werden nie gelesen.
      const capture = (event: {
        storageId: { securityOrigin?: string; isLocalStorage: boolean };
        key: string;
        newValue: string;
        oldValue?: string;
      }) => {
        if (
          !event.storageId.isLocalStorage ||
          event.storageId.securityOrigin !== origin ||
          event.oldValue === event.newValue ||
          !['uploaded_item_id', 'upload_session_id'].includes(event.key)
        )
          return;
        const valid =
          event.key === 'uploaded_item_id'
            ? /^[1-9][0-9]{0,31}$/.test(event.newValue)
            : /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(event.newValue);
        if (!valid || (receipt.has(event.key) && receipt.get(event.key) !== event.newValue))
          ambiguousReceipt = true;
        else receipt.set(event.key, event.newValue);
      };
      session.on('DOMStorage.domStorageItemAdded', capture);
      session.on('DOMStorage.domStorageItemUpdated', capture);
      await session.send('DOMStorage.enable').catch(() => undefined);
    }
    session.on('Fetch.requestPaused', async (event) => {
      const request = event.request;
      const url = new URL(request.url);
      const matches =
        event.frameId === frameTree.frame.id &&
        url.origin === origin &&
        url.pathname === createPath &&
        !url.hash &&
        request.method === 'POST' &&
        Object.entries(request.headers).some(
          ([key, value]) => key.toLowerCase() === 'x-upload-form' && value === 'true',
        );
      if (
        matches &&
        event.responseStatusCode &&
        event.responseStatusCode >= 400 &&
        event.responseStatusCode < 500
      )
        rejected = true;
      let id: string | null = null;
      try {
        if (
          matches &&
          event.responseStatusCode &&
          event.responseStatusCode >= 200 &&
          event.responseStatusCode < 300 &&
          !event.responseErrorReason &&
          event.responseHeaders?.some(
            (header) =>
              header.name.toLowerCase() === 'content-type' &&
              /^application\/json(?:\s*;|$)/i.test(header.value),
          )
        ) {
          const response = await session.send('Fetch.getResponseBody', {
            requestId: event.requestId,
          });
          const text = response.base64Encoded
            ? Buffer.from(response.body, 'base64').toString('utf8')
            : response.body;
          if (text.length <= 1_048_576) {
            const body: unknown = JSON.parse(text);
            const item = body && typeof body === 'object' && 'item' in body ? body.item : null;
            const value = item && typeof item === 'object' && 'id' in item ? item.id : null;
            const candidate =
              typeof value === 'string'
                ? value
                : typeof value === 'number' && Number.isSafeInteger(value)
                  ? String(value)
                  : '';
            if (/^[1-9][0-9]{0,31}$/.test(candidate)) id = candidate;
          }
        }
      } catch {
        // Keine Antwortdaten oder native Fehlermeldungen nach außen übernehmen.
      } finally {
        try {
          // Dieselbe Antwort unverändert weiterreichen; kein eigener Schreibaufruf oder Retry.
          await session.send('Fetch.continueResponse', { requestId: event.requestId });
        } catch {
          // Eine bereits gelesene Erstellungsnummer übersteht den Dokumentwechsel.
        }
        if (matches) finish(id);
      }
    });
    await session.send('Fetch.enable', {
      patterns: [{ urlPattern: origin + createPath + '*', requestStage: 'Response' }],
    });
    timer = setTimeout(() => finish(null), timeout);
    return {
      result,
      get formItemId() {
        return !ambiguousReceipt && receipt.has('upload_session_id')
          ? (receipt.get('uploaded_item_id') ?? null)
          : null;
      },
      get rejected() {
        return rejected;
      },
      close: async () => {
        clearTimeout(timer);
        finish(null);
        await session.send('Fetch.disable').catch(() => undefined);
        await session.detach().catch(() => undefined);
      },
    };
  } catch (error) {
    await session.detach().catch(() => undefined);
    throw error;
  }
}
