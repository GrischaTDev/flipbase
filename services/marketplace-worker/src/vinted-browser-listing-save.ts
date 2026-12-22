import type { Page, Request } from 'playwright';

const origin = 'https://www.vinted.de';
const createPath = '/api/v2/item_upload/items';

/** Feste Kategorie der beobachteten Vinted-Speicherantwort; keine Antwortdaten. */
export type VintedListingSaveResponse =
  'none' | 'item_id' | 'no_item_id' | 'rejected' | 'server_error' | 'failed' | 'other';

/** Datenfreie Diagnose eines unbestätigten Speicherversuchs für das Workerprotokoll. */
export interface VintedListingSaveDiagnostic {
  readonly step: string;
  readonly relist: boolean;
  readonly clicked: boolean;
  readonly requested?: boolean;
  readonly lookup?: 'item' | 'wardrobe' | 'missing' | 'unavailable' | 'mismatch';
  readonly response: VintedListingSaveResponse;
  readonly status: number | null;
  readonly destination: 'profile' | 'item' | 'other';
  readonly invalidFields: number | null;
}

const saveResponses: readonly VintedListingSaveResponse[] = [
  'none',
  'item_id',
  'no_item_id',
  'rejected',
  'server_error',
  'failed',
  'other',
];

/** Lässt nur die festen Diagnosefelder aus dem isolierten Browser zu. */
export function parseVintedListingSaveDiagnostic(
  input: unknown,
): VintedListingSaveDiagnostic | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const value = input as Record<string, unknown>;
  const keys = ['step', 'relist', 'clicked', 'response', 'status', 'destination', 'invalidFields'];
  if (
    keys.some((key) => !Object.hasOwn(value, key)) ||
    Object.keys(value).some((key) => !keys.includes(key) && key !== 'requested' && key !== 'lookup')
  )
    return null;
  const count = (field: unknown, max: number) =>
    field === null || (Number.isSafeInteger(field) && Number(field) >= 0 && Number(field) <= max);
  if (
    typeof value['step'] !== 'string' ||
    !/^[a-z_]{1,80}$/.test(value['step']) ||
    typeof value['relist'] !== 'boolean' ||
    typeof value['clicked'] !== 'boolean' ||
    ('requested' in value && typeof value['requested'] !== 'boolean') ||
    ('lookup' in value &&
      (typeof value['lookup'] !== 'string' ||
        !['item', 'wardrobe', 'missing', 'unavailable', 'mismatch'].includes(value['lookup']))) ||
    !saveResponses.includes(value['response'] as VintedListingSaveResponse) ||
    !count(value['status'], 599) ||
    !['profile', 'item', 'other'].includes(String(value['destination'])) ||
    !count(value['invalidFields'], 100)
  )
    return null;
  return value as unknown as VintedListingSaveDiagnostic;
}

// Wird im Browser ausgeführt. Nur feste Feldnamen zurückgeben, niemals Texte oder echte DOM-Kennungen.
export function invalidListingFields(elements: Element[]) {
  const selectors: Record<string, string> = {
    title: '[name="title"]',
    description: '[name="description"]',
    price: '[name="price"]',
    category: '#category,[data-testid="catalog-select-dropdown-input"]',
    brand: '#brand,[data-testid="brand-select-dropdown-input"]',
    size: '#size,[data-testid="category-size-single-grid-input"],[data-testid="category-size-single-grid_chips-input"]',
    condition: '#condition,[data-testid="category-condition-single-list-input"]',
    color: '#color,[data-testid="color-select-dropdown-input"]',
    material: '#material,[data-testid="category-material-multi-list-input"]',
    accessory_department:
      '#accessory_department,[data-testid="category-accessory_department-single-list-input"]',
    package: '[id^="package_type_selector_"]',
    photos: '[name="photos"]',
    ai_photo: '#ai_photo',
    bump: '#bump',
    height: '#height,#measurement_length',
    shoulder_width: '#shoulder_width,#measurement_width',
    isbn: '#isbn',
  };
  const names = Object.keys(selectors).filter((name) =>
    elements.some((element) => element.matches(selectors[name]!)),
  );
  return { count: Math.min(100, elements.length), field: names[0] };
}

/** Erkennt ausschließlich das eigene Profil oder eine Artikeladresse nach dem Speichern. */
export function vintedListingSaveDestination(url: URL, accountId: string): string | null {
  if (url.origin !== origin || url.hash) return null;
  if (url.pathname === '/member/' + accountId)
    return !url.search || url.search === '?promo_shown=true' ? 'profile' : null;
  return !url.search
    ? (/^\/items\/([1-9][0-9]{0,31})(?:-[^\s/?#]*)?$/.exec(url.pathname)?.[1] ?? null)
    : null;
}

/** Beobachtet die native Speicherantwort und die frische Quittung des Formulars. */
export async function observeVintedListingCreation(
  page: Page,
  timeout: number,
  observeFormReceipt: boolean,
) {
  const session = await page.context().newCDPSession(page);
  let finish: () => void = () => undefined;
  const result = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const receipt = new Map<string, string>();
  let ambiguousReceipt = false;
  let requested = false;
  let createdItem: unknown;
  let itemId: string | null = null;
  const onRequest = (request: Request) => {
    if (request.method() !== 'POST' || request.redirectedFrom() || request.serviceWorker()) return;
    const url = new URL(request.url());
    if (
      url.origin === origin &&
      url.pathname === createPath &&
      !url.hash &&
      request.headers()['x-upload-form'] === 'true' &&
      request.frame() === page.mainFrame()
    )
      requested = true;
  };
  let rejected = false;
  let saveResponse: VintedListingSaveResponse = 'none';
  let responseStatus: number | null = null;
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
      if (matches) {
        requested = true;
        const status = event.responseStatusCode;
        responseStatus = status && status >= 100 && status <= 599 ? status : null;
        saveResponse = event.responseErrorReason
          ? 'failed'
          : !status
            ? 'other'
            : status >= 400 && status < 500
              ? 'rejected'
              : status >= 500
                ? 'server_error'
                : status >= 200 && status < 300
                  ? 'no_item_id'
                  : 'other';
      }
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
            createdItem = item;
            const value = item && typeof item === 'object' && 'id' in item ? item.id : null;
            const candidate =
              typeof value === 'string'
                ? value
                : typeof value === 'number' && Number.isSafeInteger(value)
                  ? String(value)
                  : '';
            if (/^[1-9][0-9]{0,31}$/.test(candidate)) {
              itemId = candidate;
              saveResponse = 'item_id';
            }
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
        if (matches) finish();
      }
    });
    await session.send('Fetch.enable', {
      patterns: [{ urlPattern: origin + createPath + '*', requestStage: 'Response' }],
    });
    page.on('request', onRequest);
    timer = setTimeout(finish, timeout);
    return {
      result,
      get requested() {
        return requested;
      },
      get createdItem() {
        return createdItem;
      },
      get itemId() {
        return itemId;
      },
      get formItemId() {
        return !ambiguousReceipt && receipt.has('upload_session_id')
          ? (receipt.get('uploaded_item_id') ?? null)
          : null;
      },
      get rejected() {
        return rejected;
      },
      get response() {
        return saveResponse;
      },
      get responseStatus() {
        return responseStatus;
      },
      close: async () => {
        page.off('request', onRequest);
        clearTimeout(timer);
        finish();
        await session.send('Fetch.disable').catch(() => undefined);
        await session.detach().catch(() => undefined);
      },
    };
  } catch (error) {
    await session.detach().catch(() => undefined);
    throw error;
  }
}
