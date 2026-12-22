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

/** Hört nur auf neue Quittungen des offenen Formulars. Keine vorhandenen Speicherwerte lesen. */
async function observeFormReceipt(page: Page, capture: (key: string, value: string) => void) {
  // Das storage-Ereignis geht nur an andere Dokumente desselben Ursprungs.
  // Das leere Unterfenster erhält die Änderungen, auch wenn die Zielseite die Quittung gleich löscht.
  const binding = '__flipbaseFormReceipt';
  await page.exposeBinding(binding, ({ frame }, key: unknown, value: unknown) => {
    if (frame === page.mainFrame() && typeof key === 'string' && typeof value === 'string')
      capture(key, value);
  });
  return page.evaluateHandle(
    ({ binding, url }) => {
      if (location.href !== url) return null;
      const frame = document.createElement('iframe');
      frame.hidden = true;
      document.body.append(frame);
      const target = frame.contentWindow;
      if (!target) {
        frame.remove();
        return null;
      }
      const store = target.localStorage;
      target.addEventListener('storage', (event) => {
        if (
          !event.isTrusted ||
          event.storageArea !== store ||
          event.url !== url ||
          (event.key !== 'uploaded_item_id' && event.key !== 'upload_session_id') ||
          event.newValue === null ||
          event.newValue === event.oldValue
        )
          return;
        const send = (
          window as unknown as Record<string, (key: string, value: string) => Promise<void>>
        )[binding]!;
        void send(event.key, event.newValue.slice(0, 40)).catch(() => undefined);
      });
      return frame;
    },
    { binding, url: origin + '/items/new' },
  );
}

/** Beobachtet die native Speicherantwort und die frische Quittung des Formulars. */
export async function observeVintedListingCreation(
  page: Page,
  timeout: number,
  observeReceipt: boolean,
) {
  let finish: () => void = () => undefined;
  const result = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const receipt = new Map<string, string>();
  let ambiguousReceipt = false;
  const capture = (key: string, value: string) => {
    if (key !== 'uploaded_item_id' && key !== 'upload_session_id') return;
    const valid =
      key === 'uploaded_item_id'
        ? /^[1-9][0-9]{0,31}$/.test(value)
        : /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
    if (!valid || (receipt.has(key) && receipt.get(key) !== value)) ambiguousReceipt = true;
    else receipt.set(key, value);
  };
  const frame = observeReceipt ? await observeFormReceipt(page, capture).catch(() => null) : null;
  let requested = false;
  let createdItem: unknown;
  let itemId: string | null = null;
  let rejected = false;
  let saveResponse: VintedListingSaveResponse = 'none';
  let responseStatus: number | null = null;
  const readResponse = async (request: Request) => {
    try {
      const response = await request.response();
      if (!response || response.fromServiceWorker() || response.url() !== request.url()) {
        saveResponse = 'failed';
        return;
      }
      const status = response.status();
      responseStatus = status >= 100 && status <= 599 ? status : null;
      rejected = status >= 400 && status < 500;
      if (!response.ok()) {
        saveResponse = rejected ? 'rejected' : status >= 500 ? 'server_error' : 'other';
        return;
      }
      saveResponse = 'no_item_id';
      if (!/^application\/json(?:\s*;|$)/i.test(response.headers()['content-type'] ?? '')) return;
      const bytes = await response.body();
      if (bytes.length > 1_048_576) return;
      const body: unknown = JSON.parse(bytes.toString('utf8'));
      const item = body && typeof body === 'object' && 'item' in body ? body.item : null;
      createdItem = item;
      const value = item && typeof item === 'object' && 'id' in item ? item.id : null;
      const candidate =
        typeof value === 'string' ? value : Number.isSafeInteger(value) ? String(value) : '';
      if (/^[1-9][0-9]{0,31}$/.test(candidate)) {
        itemId = candidate;
        saveResponse = 'item_id';
      }
    } catch {
      // Bei einem Dokumentwechsel kann der Antwortkörper fehlen. Dann helfen Quittung und Fotoabgleich.
      if (saveResponse === 'none') saveResponse = 'failed';
    } finally {
      finish();
    }
  };
  const onRequest = (request: Request) => {
    if (
      requested ||
      request.method() !== 'POST' ||
      request.redirectedFrom() ||
      request.serviceWorker()
    )
      return;
    const url = new URL(request.url());
    if (
      url.origin !== origin ||
      url.pathname !== createPath ||
      url.hash ||
      request.headers()['x-upload-form'] !== 'true' ||
      request.frame() !== page.mainFrame()
    )
      return;
    requested = true;
    void readResponse(request);
  };
  page.on('request', onRequest);
  const timer = setTimeout(finish, timeout);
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
      await frame?.evaluate((element) => element?.remove()).catch(() => undefined);
      await frame?.dispose().catch(() => undefined);
    },
  };
}
