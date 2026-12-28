import { randomInt } from 'node:crypto';
import {
  assertVintedPhotoExport,
  exportVintedListingPhoto,
} from './vinted-browser-photo-export.ts';
import { setTimeout } from 'node:timers/promises';
import type { Page, Request, Response as PlaywrightResponse } from 'playwright';
import { parseVintedItemPhotos } from './vinted-browser-listing-item.ts';
import type { MarketplaceListingSnapshot } from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import type { MarketplaceListingPhoto } from './marketplace-listing-photo.ts';
import { assertVintedListingAccount } from './vinted-browser-listing-fields.ts';
import {
  vintedListingFormSelector,
  vintedListingPhotoAssetKey,
  vintedListingPhotosMatch,
  collectVintedListingPhotoState as collectPhotoState,
  type VintedListingPhotoState as PhotoState,
} from './vinted-listing-contracts.ts';
import { VintedListingReadError, type VintedListingReadStep } from './vinted-listing-read-error.ts';

export interface VintedUploadedListingPhoto {
  readonly sourceImageId: string;
  /** Bestätigte Fotokachel, kein Beleg für ein gespeichertes Inserat. */
  readonly previewUrl: string;
  readonly localUrl?: string;
  /** Beim direkten Upload vergibt Vinted die Bildkennung vor der öffentlichen CDN-Adresse. */
  readonly directImageId?: string;
}

// Das native Formular entscheidet zwischen Fotodienst und direktem Bilderdienst.
const directUpload =
  /^https:\/\/(?:api\.vinted\.de|www\.vinted\.de\/web\/gateway)\/images\/public\/api\/v2\/images(?:\?|$)/;
const photoUpload = /^https:\/\/www\.vinted\.de\/api\/v2\/(?:item_upload\/)?photos(?:\?|$)/;
const imageFolder = /^[A-Za-z0-9_-]{33}$/;
const photoInputSelector =
  vintedListingFormSelector + ' input[name="photos"][type="file"][data-testid="add-photos-input"]';

/** Das native Dateifeld selbst darf unsichtbar sein. Nur Zustände, keine Seitentexte auslesen. */
function collectPhotoInput({ selector, watchError }: { selector: string; watchError?: boolean }) {
  const inputs = document.querySelectorAll<HTMLInputElement>(selector);
  const input = inputs[0];
  const panel =
    input?.closest('#photos, [data-testid="media-upload"]') ??
    document.querySelector('[data-testid="media-upload-grid"]');
  const visible = (query: string) =>
    Array.from(panel?.querySelectorAll(query) ?? []).some(
      (element) =>
        !element.closest('[hidden],[aria-hidden="true"]') &&
        element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
        (element.getAttribute('role') !== 'alert' || !!element.textContent?.trim()),
    );
  const error =
    input?.getAttribute('aria-invalid') === 'true' ||
    visible('[role="alert"],[aria-invalid="true"]');
  if (watchError && !error) return null;
  return {
    ready:
      inputs.length === 1 &&
      !!input &&
      !input.matches(':disabled') &&
      !input.closest('[inert],[aria-disabled="true"],[aria-busy="true"]') &&
      !visible('[aria-busy="true"],[role="progressbar"],progress'),
    error,
  };
}

/** Nur dieselbe geprüfte lokale Vorschau an derselben Stelle darf den Uploadbeleg weiterverwenden. */
export async function readVintedUploadGrid(
  page: Page,
  accepted: readonly VintedUploadedListingPhoto[],
): Promise<PhotoState> {
  const state = await page.evaluate(collectPhotoState);
  for (const [index, photo] of accepted.entries()) {
    const item = state.items[index];
    if (item && !photo.directImageId && photo.localUrl && item.localUrl === photo.localUrl)
      item.url = photo.previewUrl;
  }
  return state;
}

type PhotoReceipt =
  | { url: string }
  | { directImageId: string }
  | 'photo_upload_rejected'
  | 'photo_upload_network'
  | 'photo_upload_unverified';

function unverified(
  reason:
    | 'response'
    | 'json'
    | 'code'
    | 'content_type'
    | 'multipart'
    | 'file_count'
    | 'photo_type'
    | 'account'
    | 'signature'
    | 'image_id'
    | 'photo_url'
    | 'multiple_requests'
    | 'read_error',
): 'photo_upload_unverified' {
  // Keine Antwortdaten, Kontokennungen, Dateinamen oder Signaturen protokollieren.
  process.stderr.write(JSON.stringify({ event: 'vinted_photo_receipt_unverified', reason }) + '\n');
  return 'photo_upload_unverified';
}

/** Je Auswahl zählt ein bestätigtes Inseratsfoto. Vinted darf die Datei und Vorschau umkodieren. */
export async function readVintedPhotoReceipt(
  request: Request,
  response: PlaywrightResponse | null,
  accountId: string,
  direct: boolean,
): Promise<PhotoReceipt> {
  if (!response || response.status() >= 500) return 'photo_upload_network';
  if (response.status() >= 400) return 'photo_upload_rejected';
  if (!response.ok() || response.fromServiceWorker()) return unverified('response');
  const body: unknown = await response.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return unverified('json');
  if ('code' in body && body.code !== 0) return unverified('code');
  const type = request.headers()['content-type'];
  if (!type?.startsWith('multipart/form-data;')) return unverified('content_type');
  // Chromium lässt bei normalen Datei-Uploads den Anfragekörper für Beobachter weg.
  // Wenn Formulardaten vorliegen, schließen wir widersprüchliche Angaben weiterhin aus.
  const data = request.postDataBuffer();
  if (data) {
    const form = await new Response(new Uint8Array(data), {
      headers: { 'content-type': type },
    })
      .formData()
      .catch(() => null);
    if (!form) return unverified('multipart');
    const fileFields = [...form.entries()].filter(([, value]) => typeof value !== 'string');
    if (fileFields.length !== 1) return unverified('file_count');
    if (
      direct &&
      (fileFields[0]?.[0] !== 'stream' ||
        form.getAll('photo_type').length !== 1 ||
        form.get('photo_type') !== 'item')
    )
      return unverified('photo_type');
  }
  if (direct) {
    // Die Signatur bleibt beim Formular. Nur die zum Konto gehörige Bildkennung übernehmen.
    if (
      !('user_id' in body) ||
      !(
        body.user_id === accountId ||
        (Number.isSafeInteger(body.user_id) && String(body.user_id) === accountId)
      )
    )
      return unverified('account');
    if (!('signature' in body) || typeof body.signature !== 'string' || !body.signature.trim())
      return unverified('signature');
    if (!('id' in body) || typeof body.id !== 'string' || !imageFolder.test(body.id))
      return unverified('image_id');
    return { directImageId: body.id };
  }
  const photo = 'photo' in body ? body.photo : body;
  const url = parseVintedItemPhotos([photo])?.[0]?.urls.find((candidate) =>
    vintedListingPhotoAssetKey(candidate),
  );
  return url ? { url } : unverified('photo_url');
}

/** Genau die vom Formular ausgelöste Übertragung beobachten, auch bei einer lokalen Vorschau. */
export function observeVintedPhotoUpload(page: Page, accountId: string) {
  let receipt: PhotoReceipt | undefined;
  let requests = 0;
  let directRequest = false;
  let otherForms = 0;
  let httpStatus: number | undefined;
  // Nur den vom Formular gestarteten Upload beobachten, nie selbst eine zweite Datei senden.
  const observe = (request: Request) => {
    const direct = directUpload.test(request.url());
    if (
      request.method() !== 'POST' ||
      request.redirectedFrom() ||
      (!request.url().startsWith('https://www.vinted.de/') && !direct) ||
      request.serviceWorker() ||
      request.frame() !== page.mainFrame()
    )
      return;
    // Fremde Formularwege liefern nur einen Diagnosehinweis, niemals einen Uploadbeleg.
    if (!photoUpload.test(request.url()) && !direct) {
      if (requests || !request.headers()['content-type']?.startsWith('multipart/form-data;'))
        return;
      otherForms++;
      httpStatus = undefined;
      void request
        .response()
        .then((response) => {
          if (!requests && otherForms === 1) httpStatus = response?.status();
        })
        .catch(() => undefined);
      return;
    }
    httpStatus = undefined;
    directRequest ||= direct;
    if (++requests > 1) {
      receipt = unverified('multiple_requests');
      return;
    }
    void request
      .response()
      .then((response) => {
        if (requests === 1) httpStatus = response?.status();
        return readVintedPhotoReceipt(request, response, accountId, direct);
      })
      .catch(() => unverified('read_error'))
      .then((result) => {
        if (requests === 1) receipt = result;
      });
  };
  page.on('request', observe);
  return {
    get receipt() {
      return receipt;
    },
    get directRequest() {
      return directRequest;
    },
    get requests() {
      return requests;
    },
    get otherForms() {
      return otherForms;
    },
    get httpStatus() {
      return httpStatus;
    },
    close() {
      page.off('request', observe);
    },
  };
}

function invalid(): Error {
  return new Error('Die Vinted-Fotoübertragung konnte nicht bestätigt werden.');
}
function assertNewForm(page: Page): void {
  const url = new URL(page.url());
  if (url.origin !== 'https://www.vinted.de' || url.pathname !== '/items/new') throw invalid();
}
function matchesPrefix(
  state: PhotoState,
  accepted: readonly VintedUploadedListingPhoto[],
): boolean {
  return (
    state.valid &&
    state.items.length >= accepted.length &&
    accepted.every((photo, index) => {
      const current = state.items[index];
      return (
        current?.ready &&
        (photo.directImageId
          ? !!photo.localUrl && current.localUrl === photo.localUrl
          : current.url === photo.previewUrl)
      );
    })
  );
}

/** Unmittelbar vor dem Absenden alle lokal gebliebenen Kacheln in ihrer gebundenen Reihenfolge prüfen. */
export function vintedUploadGridMatches(
  uploaded: readonly VintedUploadedListingPhoto[],
  state: PhotoState,
  originalIds: readonly string[],
): boolean {
  if (!uploaded.some((photo) => photo.directImageId))
    return vintedListingPhotosMatch(uploaded, state, originalIds);
  return (
    uploaded.length === originalIds.length &&
    uploaded.length === state.items.length &&
    matchesPrefix(state, uploaded) &&
    new Set(originalIds).size === uploaded.length &&
    new Set(uploaded.map((photo) => photo.directImageId)).size === uploaded.length &&
    new Set(uploaded.map((photo) => photo.localUrl)).size === uploaded.length &&
    uploaded.every(
      (photo, index) =>
        !!photo.directImageId &&
        imageFolder.test(photo.directImageId) &&
        photo.sourceImageId === originalIds[index] &&
        state.items[index]?.index === index,
    )
  );
}

/** Beim Nachlesen gibt es keine Blob-URLs mehr. Die Bildkennung muss je Position eindeutig im CDN-Pfad stehen. */
export function directPhotosMatchSaved(
  uploaded: readonly VintedUploadedListingPhoto[],
  originalIds: readonly string[],
  saved: readonly (readonly string[])[],
): boolean {
  return (
    uploaded.length > 0 &&
    uploaded.length === originalIds.length &&
    uploaded.length === saved.length &&
    new Set(uploaded.map((photo) => photo.directImageId)).size === uploaded.length &&
    uploaded.every((photo, index) => {
      if (!photo.directImageId || photo.sourceImageId !== originalIds[index]) return false;
      const folders = new Set(
        saved[index]!.map((url) => vintedListingPhotoAssetKey(url)?.split('/')[0]).filter(Boolean),
      );
      return folders.size === 1 && folders.has(photo.directImageId);
    })
  );
}

/** Ordnet eine ausgebliebene Vinted-Fotovorschau einem festen Diagnose-Schritt zu. */
export function classifyVintedPhotoPreviewTimeout(
  state: PhotoState | null,
  expectedIndex: number,
):
  | 'photo_preview_grid'
  | 'photo_preview_timeout_empty'
  | 'photo_preview_timeout_url'
  | 'photo_preview_timeout_render' {
  if (!state || !state.valid) return 'photo_preview_grid';
  if (state.items.length <= expectedIndex) return 'photo_preview_timeout_empty';
  const last = state.items[expectedIndex];
  if (!last?.url) return 'photo_preview_timeout_url';
  return 'photo_preview_timeout_render';
}

/** Erzeugt pro Upload einen frischen, kryptischen Ziffern-Dateinamen passend zum Bildformat. */
export function createRandomVintedUploadFileName(
  mimeType: string,
  usedNames?: ReadonlySet<string>,
): string {
  const extension = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
  for (;;) {
    const candidate = `${randomInt(100_000, 1_000_000)}${randomInt(100_000, 1_000_000)}${randomInt(1000, 10_000)}.${extension}`;
    if (!usedNames?.has(candidate)) return candidate;
  }
}

/** So lange muss eine quittierte Vorschau unverändert bleiben, bevor das nächste Foto folgt. */
const previewSettleMs = 250;

interface VintedPhotoUploadOptions {
  uploadTimeoutMs?: number;
  photoOptions?: MarketplaceListingSnapshot['photoOptions'];
  onStep?: (step: VintedListingReadStep) => void;
}
type OriginalPhoto = MarketplaceListingSnapshot['images'][number];
type PhotoUploadWatch = ReturnType<typeof observeVintedPhotoUpload>;

function assertUploadableOriginals(
  accountId: string,
  originals: readonly OriginalPhoto[],
  timeoutMs: number,
): void {
  if (
    !/^[1-9][0-9]{0,31}$/.test(accountId) ||
    originals.length < 1 ||
    originals.length > 20 ||
    new Set(originals.map((image) => image.id)).size !== originals.length ||
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 200 ||
    timeoutMs > 60_000 ||
    originals.some(
      (image) =>
        !Number.isSafeInteger(image.byteSize) ||
        image.byteSize < 1 ||
        image.byteSize > 50 * 1024 * 1024 ||
        !/^[1-9][0-9]{0,18}$/.test(image.id) ||
        !['image/jpeg', 'image/png', 'image/webp'].includes(image.mimeType) ||
        !image.fileName ||
        image.fileName.length > 255 ||
        /[/\\\p{Cc}]/u.test(image.fileName),
    )
  )
    throw invalid();
}

/** Das geladene Original muss dem Entwurf entsprechen und alle gewählten Bearbeitungen mitbringen. */
function assertLoadedPhoto(
  photo: MarketplaceListingPhoto,
  original: OriginalPhoto,
  photoOptions: VintedPhotoUploadOptions['photoOptions'],
): void {
  const hasReplacement = !!photoOptions?.backgroundReplacements?.[original.id];
  const hasCalmMask = !hasReplacement && !!photoOptions?.backgroundCalm?.[original.id];
  if (
    photo.id !== original.id ||
    photo.fileName !== original.fileName ||
    photo.mimeType !== original.mimeType ||
    !(photo.bytes instanceof Uint8Array) ||
    photo.bytes.byteLength !== original.byteSize ||
    (hasReplacement &&
      (!(photo.backgroundReplacementBytes instanceof Uint8Array) ||
        !photo.backgroundReplacementBytes.byteLength)) ||
    (hasCalmMask &&
      (!(photo.maskBytes instanceof Uint8Array) ||
        !photo.maskBytes.byteLength ||
        photo.maskMimeType !== 'image/png'))
  )
    throw invalid();
}

/** Nach einer Quittung kann das Formular die Auswahl noch sperren. Nur vor der Übergabe warten. */
async function waitForPhotoInput(page: Page, timeoutMs: number) {
  const readState = () => page.evaluate(collectPhotoInput, { selector: photoInputSelector });
  const deadline = Date.now() + Math.min(timeoutMs, 10_000);
  let state = await readState();
  while (!state?.ready) {
    if (Date.now() >= deadline)
      throw new VintedListingReadError(state?.error ? 'photo_form_error' : 'photo_input_not_ready');
    await setTimeout(100);
    assertNewForm(page);
    state = await readState();
  }
  return state;
}

/** Erkennt kurz eingeblendete Hinweise direkt im Browser. Die Bestätigung hat Vorrang. */
function watchPhotoFieldError(page: Page) {
  const stop = new AbortController();
  let isSeen = false;
  return {
    get isSeen() {
      return isSeen;
    },
    start() {
      void page
        .waitForFunction(
          collectPhotoInput,
          { selector: photoInputSelector, watchError: true },
          { polling: 100, timeout: 0, signal: stop.signal },
        )
        .then((handle) => {
          isSeen = true;
          return handle.dispose();
        })
        .catch(() => undefined);
    },
    stop: () => stop.abort(),
  };
}

/** Wartet auf die fertige Kachel des gerade übergebenen Fotos. */
async function waitForUploadedPhoto(
  page: Page,
  sourceImageId: string,
  accepted: readonly VintedUploadedListingPhoto[],
  uploadWatch: PhotoUploadWatch,
  timeoutMs: number,
): Promise<{ uploaded?: VintedUploadedListingPhoto; lastState: PhotoState | null }> {
  const deadline = Date.now() + timeoutMs;
  let lastState: PhotoState | null = null;
  let settling: { localUrl: string; since: number } | undefined;
  while (Date.now() < deadline) {
    assertNewForm(page);
    const current = await readVintedUploadGrid(page, accepted);
    lastState = current;
    if (!matchesPrefix(current, accepted) || current.items.length > accepted.length + 1)
      throw new VintedListingReadError('photo_preview_grid');
    const last = current.items[accepted.length];
    const { receipt, directRequest } = uploadWatch;
    // Abgelehnte und gescheiterte Übertragungen sind endgültig; weiteres Warten hilft nicht.
    // Beim Fotodienst kann die fertige Kachel eine unlesbare Quittung noch ersetzen.
    if (
      receipt === 'photo_upload_rejected' ||
      receipt === 'photo_upload_network' ||
      (receipt === 'photo_upload_unverified' && directRequest)
    )
      throw new VintedListingReadError(receipt, uploadWatch.httpStatus);
    if (!directRequest && current.items.length === accepted.length + 1 && last?.ready && last.url)
      return { uploaded: { sourceImageId, previewUrl: last.url }, lastState };
    // Firefox kann die Quittung liefern, bevor das Formular die vorläufige Vorschau ersetzt.
    // Deshalb zählt erst eine Kachel, die nach der Quittung kurz unverändert bereitsteht.
    if (!last?.ready || !last.localUrl || typeof receipt !== 'object') settling = undefined;
    else if (settling?.localUrl !== last.localUrl)
      settling = { localUrl: last.localUrl, since: Date.now() };
    else if (Date.now() - settling.since >= previewSettleMs)
      return {
        uploaded: {
          sourceImageId,
          ...('url' in receipt
            ? { previewUrl: receipt.url }
            : { previewUrl: last.localUrl, directImageId: receipt.directImageId }),
          localUrl: last.localUrl,
        },
        lastState,
      };
    await setTimeout(100);
  }
  return { lastState };
}

/** Ordnet eine ausgebliebene Fotobestätigung dem genauesten festen Schritt zu. */
function missingPhotoStep(
  lastState: PhotoState | null,
  expectedIndex: number,
  uploadWatch: PhotoUploadWatch,
  hasFieldError: boolean,
): VintedListingReadStep {
  const { receipt, requests, otherForms } = uploadWatch;
  const tile = lastState?.items[expectedIndex];
  if (typeof receipt === 'string') return receipt;
  if (hasFieldError) return 'photo_form_error';
  if (!tile && receipt) return 'photo_receipt_without_tile';
  if (requests && !receipt) return 'photo_upload_pending';
  if (otherForms && !requests) return 'photo_upload_other_form';
  if (tile?.localUrl) return receipt ? 'photo_preview_timeout_render' : 'photo_upload_unseen';
  return classifyVintedPhotoPreviewTimeout(lastState, expectedIndex);
}

/** Übergibt genau ein Foto an das native Dateifeld und bestätigt seine Kachel. */
async function uploadVintedListingPhoto(
  page: Page,
  accountId: string,
  sourceImageId: string,
  file: { name: string; mimeType: string; buffer: Buffer },
  accepted: readonly VintedUploadedListingPhoto[],
  timeoutMs: number,
  /** Ein schon vorher sichtbarer Hinweis gehört nicht zu diesem Foto. */
  hadFieldError: boolean,
  onStep: VintedPhotoUploadOptions['onStep'],
): Promise<VintedUploadedListingPhoto> {
  const uploadWatch = observeVintedPhotoUpload(page, accountId);
  const fieldError = watchPhotoFieldError(page);
  if (!hadFieldError) fieldError.start();
  try {
    await page.locator(photoInputSelector).setInputFiles(file, { timeout: 10_000 });
    onStep?.('photo_preview');
    const { uploaded, lastState } = await waitForUploadedPhoto(
      page,
      sourceImageId,
      accepted,
      uploadWatch,
      timeoutMs,
    );
    if (!uploaded) {
      const step = missingPhotoStep(lastState, accepted.length, uploadWatch, fieldError.isSeen);
      // Ohne beobachtete Übertragung gibt es auch keinen passenden Antwortstatus.
      throw step === 'photo_upload_unseen'
        ? new VintedListingReadError(step)
        : new VintedListingReadError(step, uploadWatch.httpStatus);
    }
    const confirmed = await readVintedUploadGrid(page, [...accepted, uploaded]);
    if (
      (uploaded.localUrl && uploadWatch.requests !== 1) ||
      (uploaded.directImageId &&
        accepted.some(
          (photo) =>
            photo.directImageId === uploaded.directImageId || photo.localUrl === uploaded.localUrl,
        )) ||
      !matchesPrefix(confirmed, [...accepted, uploaded]) ||
      confirmed.items.length !== accepted.length + 1
    )
      throw new VintedListingReadError('photo_preview_confirm');
    return Object.freeze(uploaded);
  } finally {
    fieldError.stop();
    uploadWatch.close();
  }
}

/** Lädt Fotos einer leeren Neuanlagemaske; speichert oder veröffentlicht kein Inserat. */
export async function uploadVintedListingPhotos(
  page: Page,
  accountId: string,
  originals: MarketplaceListingSnapshot['images'],
  loadPhoto: (id: string) => Promise<MarketplaceListingPhoto>,
  authorize: () => Promise<void>,
  options: VintedPhotoUploadOptions = {},
): Promise<readonly VintedUploadedListingPhoto[]> {
  const { photoOptions, onStep, uploadTimeoutMs: timeoutMs = 45_000 } = options;
  assertUploadableOriginals(accountId, originals, timeoutMs);
  const authorizeForm = async () => {
    await authorize();
    assertNewForm(page);
  };
  await authorizeForm();
  // Das Konto genügt einmal vor der Auswahl; vor dem Veröffentlichen wird es erneut geprüft.
  await assertVintedListingAccount(page, accountId);
  await waitForPhotoInput(page, timeoutMs);
  await assertVintedPhotoExport(page);
  const acceptedMimeTypes =
    (await page.locator(photoInputSelector).getAttribute('accept'))
      ?.split(',')
      .map((type) => type.trim().toLowerCase()) ?? [];
  if (
    photoOptions
      ? !acceptedMimeTypes.includes('image/jpeg')
      : originals.some((image) => !acceptedMimeTypes.includes(image.mimeType))
  )
    throw invalid();
  const initial = await page.evaluate(collectPhotoState);
  if (!initial.valid || initial.items.length !== 0) throw invalid();
  const accepted: VintedUploadedListingPhoto[] = [];
  const usedUploadNames = new Set<string>();
  for (const original of originals) {
    onStep?.('photo_download');
    const photo = await loadPhoto(original.id);
    assertLoadedPhoto(photo, original, photoOptions);
    onStep?.('photo_prepare');
    const upload = photoOptions ? await exportVintedListingPhoto(page, photo, photoOptions) : photo;
    await authorizeForm();
    onStep?.('photo_preview');
    const picker = await waitForPhotoInput(page, timeoutMs);
    const before = await readVintedUploadGrid(page, accepted);
    if (!matchesPrefix(before, accepted) || before.items.length !== accepted.length)
      throw new VintedListingReadError('photo_preview_grid');
    onStep?.('photo_upload');
    const name = createRandomVintedUploadFileName(upload.mimeType, usedUploadNames);
    usedUploadNames.add(name);
    const { buffer, byteOffset, byteLength } = upload.bytes;
    accepted.push(
      await uploadVintedListingPhoto(
        page,
        accountId,
        original.id,
        { name, mimeType: upload.mimeType, buffer: Buffer.from(buffer, byteOffset, byteLength) },
        accepted,
        timeoutMs,
        picker.error,
        onStep,
      ),
    );
  }
  return Object.freeze(accepted);
}
