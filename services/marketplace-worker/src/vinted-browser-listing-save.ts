import type { Page, Request, Response } from 'playwright';
import {
  isMeasuredVintedWriteRequest,
  maxMeasuredVintedWrites,
  measuredVintedWriteRequest,
} from './vinted-write-request-shape.ts';

const origin = 'https://www.vinted.de';
const serviceOrigins: readonly string[] = [origin, 'https://api.vinted.de'];
// Vinted veröffentlicht direkt oder über einen Entwurf. Dienst und Vorpfad können wechseln.
const creationPath =
  /\/item[_-]upload(?:\/[a-z0-9_-]+)*?\/(?:items|drafts\/[1-9][0-9]{0,31}\/completion)$/;
// Anmeldung, Prüfung, Zeitüberschreitung und Drosselung lehnen den Artikel nicht ab. Vinteds
// Seite kann danach selbst noch einmal senden.
const undecidedStatuses: ReadonlySet<number> = new Set([401, 403, 408, 425, 429]);

/** Feste Kategorie der beobachteten Vinted-Speicherantwort; keine Antwortdaten. */
export type VintedListingSaveResponse =
  'none' | 'item_id' | 'no_item_id' | 'rejected' | 'server_error' | 'failed' | 'other';

/** Datenfreie Diagnose eines Speicherversuchs ohne erkannte Antwort für das Workerprotokoll. */
export interface VintedListingSaveDiagnostic {
  /** Das Inserat ist belegt, nur Vinteds direkte Antwort wurde nicht erkannt. */
  readonly confirmed?: true;
  readonly step: string;
  readonly relist: boolean;
  readonly clicked: boolean;
  readonly requested?: boolean;
  readonly lookup?: 'item' | 'wardrobe' | 'missing' | 'unavailable' | 'mismatch';
  readonly response: VintedListingSaveResponse;
  readonly status: number | null;
  readonly destination: 'profile' | 'item' | 'other';
  readonly invalidFields: number | null;
  /** Tatsächliche Schreibanfragen nach dem Klick als Muster ohne Kennungen und Inhalte. */
  readonly writes?: readonly string[];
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
  const optionalKeys = ['confirmed', 'requested', 'lookup', 'writes'];
  if (
    keys.some((key) => !Object.hasOwn(value, key)) ||
    Object.keys(value).some((key) => !keys.includes(key) && !optionalKeys.includes(key))
  )
    return null;
  const count = (field: unknown, max: number) =>
    field === null || (Number.isSafeInteger(field) && Number(field) >= 0 && Number(field) <= max);
  if (
    typeof value['step'] !== 'string' ||
    !/^[a-z_]{1,80}$/.test(value['step']) ||
    typeof value['relist'] !== 'boolean' ||
    typeof value['clicked'] !== 'boolean' ||
    ('confirmed' in value && value['confirmed'] !== true) ||
    ('requested' in value && typeof value['requested'] !== 'boolean') ||
    ('writes' in value &&
      (!Array.isArray(value['writes']) ||
        value['writes'].length > maxMeasuredVintedWrites ||
        !value['writes'].every(isMeasuredVintedWriteRequest))) ||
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

interface CreationAnswer {
  response: VintedListingSaveResponse;
  status: number | null;
  item: unknown;
  itemId: string | null;
}

/** Nur eine erfolgreiche Antwort mit Artikelnummer belegt das neue Inserat. */
async function readCreationAnswer(request: Request): Promise<CreationAnswer> {
  const answer: CreationAnswer = {
    response: 'failed',
    status: null,
    item: undefined,
    itemId: null,
  };
  try {
    const response = await request.response();
    if (!response || response.fromServiceWorker() || response.url() !== request.url())
      return answer;
    const status = response.status();
    answer.status = status >= 100 && status <= 599 ? status : null;
    if (!response.ok()) {
      answer.response =
        status >= 500
          ? 'server_error'
          : status >= 400 && !undecidedStatuses.has(status)
            ? 'rejected'
            : 'other';
      return answer;
    }
    answer.response = 'no_item_id';
    if (!/^application\/json(?:\s*;|$)/i.test(response.headers()['content-type'] ?? ''))
      return answer;
    const bytes = await response.body();
    if (bytes.length > 1_048_576) return answer;
    const body: unknown = JSON.parse(bytes.toString('utf8'));
    const item = body && typeof body === 'object' && 'item' in body ? body.item : null;
    answer.item = item;
    const value = item && typeof item === 'object' && 'id' in item ? item.id : null;
    const candidate =
      typeof value === 'string' ? value : Number.isSafeInteger(value) ? String(value) : '';
    if (/^[1-9][0-9]{0,31}$/.test(candidate)) {
      answer.itemId = candidate;
      answer.response = 'item_id';
    }
  } catch {
    // Bei einem Dokumentwechsel kann der Antwortkörper fehlen. Dann helfen Quittung und Fotoabgleich.
  }
  return answer;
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
  let pendingCreations = 0;
  let answer: CreationAnswer = { response: 'none', status: null, item: undefined, itemId: null };
  const writes = new Map<string, number | null>();
  const settleCreation = async (request: Request) => {
    const next = await readCreationAnswer(request);
    pendingCreations--;
    // Eine belegte Artikelnummer bleibt; sonst zählt die Antwort auf Vinteds letzten Versuch.
    if (!answer.itemId) answer = next;
    if (answer.itemId || (!pendingCreations && !undecidedStatuses.has(answer.status ?? 0)))
      finish();
  };
  const onRequest = (request: Request) => {
    try {
      if (request.serviceWorker() || request.frame() !== page.mainFrame()) return;
    } catch {
      // Ohne Frame gehört die Anfrage nicht zur Maske.
      return;
    }
    const write = measuredVintedWriteRequest(request.method(), request.url());
    if (write && !writes.has(write) && writes.size < maxMeasuredVintedWrites)
      writes.set(write, null);
    if (request.method() !== 'POST' || request.redirectedFrom()) return;
    const url = new URL(request.url());
    if (!serviceOrigins.includes(url.origin) || url.hash || !creationPath.test(url.pathname))
      return;
    requested = true;
    pendingCreations++;
    void settleCreation(request);
  };
  const onResponse = (response: Response) => {
    const request = response.request();
    const write = measuredVintedWriteRequest(request.method(), request.url());
    if (write && writes.has(write)) writes.set(write, response.status());
  };
  page.on('request', onRequest);
  page.on('response', onResponse);
  const timer = setTimeout(finish, timeout);
  return {
    result,
    get requested() {
      return requested;
    },
    get createdItem() {
      return answer.item;
    },
    get itemId() {
      return answer.itemId;
    },
    get formItemId() {
      return !ambiguousReceipt && receipt.has('upload_session_id')
        ? (receipt.get('uploaded_item_id') ?? null)
        : null;
    },
    /** Während ein weiterer Versuch von Vinteds Seite läuft, ist nichts endgültig abgelehnt. */
    get rejected() {
      return !pendingCreations && answer.response === 'rejected';
    },
    get response() {
      return answer.response;
    },
    get responseStatus() {
      return answer.status;
    },
    get writes() {
      return [...writes].map(([write, status]) => (status === null ? write : `${write} ${status}`));
    },
    close: async () => {
      page.off('request', onRequest);
      page.off('response', onResponse);
      clearTimeout(timer);
      finish();
      await frame?.evaluate((element) => element?.remove()).catch(() => undefined);
      await frame?.dispose().catch(() => undefined);
    },
  };
}
