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

/** Lädt Fotos einer leeren Neuanlagemaske; speichert oder veröffentlicht kein Inserat. */
export async function uploadVintedListingPhotos(
  page: Page,
  accountId: string,
  originals: MarketplaceListingSnapshot['images'],
  loadPhoto: (id: string) => Promise<MarketplaceListingPhoto>,
  beforeWrite: () => Promise<void>,
  authorize: () => Promise<void>,
  options: {
    uploadTimeoutMs?: number;
    photoOptions?: MarketplaceListingSnapshot['photoOptions'];
    onStep?: (step: VintedListingReadStep) => void;
  } = {},
): Promise<readonly VintedUploadedListingPhoto[]> {
  const timeout = options.uploadTimeoutMs ?? 45_000;
  if (
    !/^[1-9][0-9]{0,31}$/.test(accountId) ||
    originals.length < 1 ||
    originals.length > 20 ||
    new Set(originals.map((image) => image.id)).size !== originals.length ||
    !Number.isSafeInteger(timeout) ||
    timeout < 200 ||
    timeout > 60_000 ||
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
  const check = async () => {
    assertNewForm(page);
    await authorize();
    await assertVintedListingAccount(page, accountId);
    assertNewForm(page);
  };
  await check();
  const input = page.locator(photoInputSelector);
  const photoInputState = () => page.evaluate(collectPhotoInput, { selector: photoInputSelector });
  const waitForInput = async () => {
    const deadline = Date.now() + Math.min(timeout, 10_000);
    let state = await photoInputState();
    // Nach einer Quittung kann das Formular die Auswahl noch sperren. Nur vor der Übergabe warten.
    while (!state?.ready) {
      if (Date.now() >= deadline)
        throw new VintedListingReadError(
          state?.error ? 'photo_form_error' : 'photo_input_not_ready',
        );
      await setTimeout(100);
      assertNewForm(page);
      state = await photoInputState();
      if (state?.ready) {
        await check();
        state = await photoInputState();
      }
    }
    return state;
  };
  await waitForInput();
  await assertVintedPhotoExport(page);
  const acceptedMimeTypes =
    (await input.getAttribute('accept'))?.split(',').map((type) => type.trim().toLowerCase()) ?? [];
  if (
    options.photoOptions
      ? !acceptedMimeTypes.includes('image/jpeg')
      : originals.some((image) => !acceptedMimeTypes.includes(image.mimeType))
  )
    throw invalid();
  const initial = await page.evaluate(collectPhotoState);
  if (!initial.valid || initial.items.length !== 0) throw invalid();
  const accepted: VintedUploadedListingPhoto[] = [];
  const usedUploadNames = new Set<string>();
  for (const original of originals) {
    options.onStep?.('photo_preview');
    await check();
    const state = await readVintedUploadGrid(page, accepted);
    if (!matchesPrefix(state, accepted) || state.items.length !== accepted.length)
      throw new VintedListingReadError('photo_preview_grid');
    options.onStep?.('photo_download');
    const photo = await loadPhoto(original.id);
    const hasReplacement = !!options.photoOptions?.backgroundReplacements?.[original.id];
    const hasCalmMask = !hasReplacement && !!options.photoOptions?.backgroundCalm?.[original.id];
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
    options.onStep?.('photo_prepare');
    const upload = options.photoOptions
      ? await exportVintedListingPhoto(page, photo, options.photoOptions)
      : photo;
    await check();
    const prepared = await readVintedUploadGrid(page, accepted);
    if (!matchesPrefix(prepared, accepted) || prepared.items.length !== accepted.length)
      throw new VintedListingReadError('photo_preview_grid');
    // Das Auswählen der ersten Datei kann bereits zu Vinted hochladen.
    if (accepted.length === 0) await beforeWrite();
    await check();
    const picker = await waitForInput();
    const before = await readVintedUploadGrid(page, accepted);
    if (!matchesPrefix(before, accepted) || before.items.length !== accepted.length)
      throw new VintedListingReadError('photo_preview_grid');
    options.onStep?.('photo_upload');
    const uploadFileName = createRandomVintedUploadFileName(upload.mimeType, usedUploadNames);
    usedUploadNames.add(uploadFileName);
    const buffer = Buffer.from(
      upload.bytes.buffer,
      upload.bytes.byteOffset,
      upload.bytes.byteLength,
    );
    const uploadWatch = observeVintedPhotoUpload(page, accountId);
    const hints = new AbortController();
    let fieldError = false;
    // Kurz eingeblendete Hinweise direkt im Browser erkennen. Die Bestätigung hat Vorrang.
    if (!picker.error) {
      void page
        .waitForFunction(
          collectPhotoInput,
          { selector: photoInputSelector, watchError: true },
          { polling: 100, timeout: 0, signal: hints.signal },
        )
        .then((handle) => {
          fieldError = true;
          return handle.dispose();
        })
        .catch(() => undefined);
    }

    try {
      await input.setInputFiles(
        {
          name: uploadFileName,
          mimeType: upload.mimeType,
          buffer,
        },
        { timeout: 10_000 },
      );
      options.onStep?.('photo_preview');
      const deadline = Date.now() + timeout;
      let uploaded: VintedUploadedListingPhoto | undefined;
      let lastState: PhotoState | null = null;
      while (Date.now() < deadline) {
        assertNewForm(page);
        const current = await readVintedUploadGrid(page, accepted);
        lastState = current;
        if (!matchesPrefix(current, accepted) || current.items.length > accepted.length + 1)
          throw new VintedListingReadError('photo_preview_grid');
        const last = current.items[accepted.length];
        if (uploadWatch.receipt === 'photo_upload_rejected')
          throw new VintedListingReadError(uploadWatch.receipt, uploadWatch.httpStatus);
        if (
          !uploadWatch.directRequest &&
          current.items.length === accepted.length + 1 &&
          last?.ready &&
          last.url
        ) {
          uploaded = { sourceImageId: original.id, previewUrl: last.url };
          break;
        }
        if (last?.ready && last.localUrl && typeof uploadWatch.receipt === 'object') {
          uploaded = {
            sourceImageId: original.id,
            ...('url' in uploadWatch.receipt
              ? { previewUrl: uploadWatch.receipt.url }
              : { previewUrl: last.localUrl, directImageId: uploadWatch.receipt.directImageId }),
            localUrl: last.localUrl,
          };
          break;
        }
        await setTimeout(150);
      }
      if (!uploaded) {
        if (typeof uploadWatch.receipt === 'string')
          throw new VintedListingReadError(uploadWatch.receipt, uploadWatch.httpStatus);
        const tile = lastState?.items[accepted.length];
        if (fieldError)
          throw new VintedListingReadError('photo_form_error', uploadWatch.httpStatus);
        if (!tile && uploadWatch.receipt)
          throw new VintedListingReadError('photo_receipt_without_tile', uploadWatch.httpStatus);
        if (uploadWatch.requests && !uploadWatch.receipt)
          throw new VintedListingReadError('photo_upload_pending', uploadWatch.httpStatus);
        if (uploadWatch.otherForms && !uploadWatch.requests)
          throw new VintedListingReadError('photo_upload_other_form', uploadWatch.httpStatus);
        if (tile?.localUrl) {
          if (uploadWatch.receipt)
            throw new VintedListingReadError(
              'photo_preview_timeout_render',
              uploadWatch.httpStatus,
            );
          throw new VintedListingReadError('photo_upload_unseen');
        }
        throw new VintedListingReadError(
          classifyVintedPhotoPreviewTimeout(lastState, accepted.length),
          uploadWatch.httpStatus,
        );
      }
      await check();
      let confirmed = await readVintedUploadGrid(page, [...accepted, uploaded]);
      const currentUrl = confirmed.items[accepted.length]?.localUrl;
      // Firefox kann die Quittung liefern, bevor das Formular die vorläufige Vorschau ersetzt.
      // Nur die neue letzte Kachel mit genau einem Upload darf sich dabei noch ändern.
      if (
        uploaded.directImageId &&
        uploadWatch.requests === 1 &&
        currentUrl &&
        currentUrl !== uploaded.localUrl &&
        matchesPrefix(confirmed, accepted) &&
        confirmed.items.length === accepted.length + 1
      ) {
        uploaded = { ...uploaded, localUrl: currentUrl, previewUrl: currentUrl };
        confirmed = await readVintedUploadGrid(page, [...accepted, uploaded]);
      }
      if (
        (uploaded.localUrl && uploadWatch.requests !== 1) ||
        (uploaded.directImageId &&
          accepted.some(
            (photo) =>
              photo.directImageId === uploaded.directImageId ||
              photo.localUrl === uploaded.localUrl,
          )) ||
        !matchesPrefix(confirmed, [...accepted, uploaded]) ||
        confirmed.items.length !== accepted.length + 1
      )
        throw new VintedListingReadError('photo_preview_confirm');
      accepted.push(Object.freeze(uploaded));
    } finally {
      hints.abort();
      uploadWatch.close();
    }
  }
  return Object.freeze(accepted);
}
