import { createHash, randomInt } from 'node:crypto';
import { exportVintedListingPhoto } from './vinted-browser-photo-export.ts';
import { setTimeout } from 'node:timers/promises';
import type { Page, Request, Response as PlaywrightResponse } from 'playwright';
import { parseVintedItemPhotos } from './vinted-browser-listing-item.ts';
import type { MarketplaceListingSnapshot } from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import type { MarketplaceListingPhoto } from './marketplace-listing-photo.ts';
import { assertVintedListingAccount } from './vinted-browser-listing-fields.ts';
import {
  vintedListingFormSelector,
  vintedListingPhotoAssetKey,
  collectVintedListingPhotoState as collectPhotoState,
  type VintedListingPhotoState as PhotoState,
} from './vinted-listing-contracts.ts';
import { VintedListingReadError, type VintedListingReadStep } from './vinted-listing-read-error.ts';

export interface VintedUploadedListingPhoto {
  readonly sourceImageId: string;
  /** Bestätigte Fotokachel, kein Beleg für ein gespeichertes Inserat. */
  readonly previewUrl: string;
  readonly localUrl?: string;
}

/** Nur dieselbe geprüfte lokale Vorschau an derselben Stelle darf den Uploadbeleg weiterverwenden. */
export async function readVintedUploadGrid(
  page: Page,
  accepted: readonly VintedUploadedListingPhoto[],
): Promise<PhotoState> {
  const state = await page.evaluate(collectPhotoState);
  for (const [index, photo] of accepted.entries()) {
    const item = state.items[index];
    if (item && photo.localUrl && item.localUrl === photo.localUrl) item.url = photo.previewUrl;
  }
  return state;
}

type PhotoReceipt =
  { url: string } | 'photo_upload_rejected' | 'photo_upload_network' | 'photo_upload_unverified';

async function photoReceipt(
  request: Request,
  response: PlaywrightResponse | null,
  name: string,
  bytes: Buffer,
): Promise<PhotoReceipt> {
  if (!response || response.status() >= 500) return 'photo_upload_network';
  if (response.status() >= 400) return 'photo_upload_rejected';
  if (!response.ok() || response.fromServiceWorker()) return 'photo_upload_unverified';
  const body: unknown = await response.json();
  if (body && typeof body === 'object' && 'code' in body && body.code !== 0)
    return 'photo_upload_unverified';
  const photo = body && typeof body === 'object' && 'photo' in body ? body.photo : body;
  const url = parseVintedItemPhotos([photo])?.[0]?.urls.find((candidate) =>
    vintedListingPhotoAssetKey(candidate),
  );
  const data = request.postDataBuffer();
  const type = request.headers()['content-type'];
  if (
    !url ||
    !data ||
    !type?.startsWith('multipart/form-data;') ||
    data.length > bytes.length + 65536
  )
    return 'photo_upload_unverified';
  const form = await new Response(new Uint8Array(data), {
    headers: { 'content-type': type },
  }).formData();
  const files = [...form.values()].filter((value) => typeof value !== 'string');
  const file = files[0];
  if (
    files.length !== 1 ||
    !file ||
    file.name !== name ||
    file.size !== bytes.length ||
    !bytes.equals(new Uint8Array(await file.arrayBuffer()))
  )
    return 'photo_upload_unverified';
  return { url };
}

async function matchesLocalPreview(page: Page, url: string, bytes: Buffer): Promise<boolean> {
  const digest = await page
    .evaluate(
      async ({ url, size }) => {
        const blob = await (await fetch(url)).blob();
        if (blob.size !== size) return null;
        return Array.from(
          new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())),
        );
      },
      { url, size: bytes.length },
    )
    .catch(() => null);
  return !!digest && createHash('sha256').update(bytes).digest().equals(Buffer.from(digest));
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
    accepted.every(
      (photo, index) => state.items[index]?.url === photo.previewUrl && state.items[index]?.ready,
    )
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
  const input = page.locator(
    vintedListingFormSelector +
      ' input[name="photos"][type="file"][data-testid="add-photos-input"]',
  );
  if ((await input.count()) !== 1 || !(await input.isEnabled())) throw invalid();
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
    let receipt: PhotoReceipt | undefined;
    let requests = 0;
    let otherForms = 0;
    let httpStatus: number | undefined;
    // Nur den vom Formular gestarteten Upload beobachten, nie selbst eine zweite Datei senden.
    const observe = (request: Request) => {
      if (
        request.method() !== 'POST' ||
        request.redirectedFrom() ||
        !request.url().startsWith('https://www.vinted.de/') ||
        request.serviceWorker() ||
        request.frame() !== page.mainFrame()
      )
        return;
      // Fremde Formularwege liefern nur einen Diagnosehinweis, niemals einen Uploadbeleg.
      if (
        !/^https:\/\/www\.vinted\.de\/api\/v2\/(?:item_upload\/)?photos(?:\?|$)/.test(request.url())
      ) {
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
      if (++requests > 1) {
        receipt = 'photo_upload_unverified';
        return;
      }
      void request
        .response()
        .then((response) => {
          if (requests === 1) httpStatus = response?.status();
          return photoReceipt(request, response, uploadFileName, buffer);
        })
        .catch(() => 'photo_upload_unverified' as const)
        .then((result) => {
          if (requests === 1) receipt = result;
        });
    };
    page.on('request', observe);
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
        if (receipt === 'photo_upload_rejected')
          throw new VintedListingReadError(receipt, httpStatus);
        if (current.items.length === accepted.length + 1 && last?.ready && last.url) {
          uploaded = { sourceImageId: original.id, previewUrl: last.url };
          break;
        }
        if (last?.ready && last.localUrl && typeof receipt === 'object') {
          const proof = receipt;
          if ((await matchesLocalPreview(page, last.localUrl, buffer)) && receipt === proof) {
            uploaded = {
              sourceImageId: original.id,
              previewUrl: proof.url,
              localUrl: last.localUrl,
            };
            break;
          }
          receipt = 'photo_upload_unverified';
        }
        await setTimeout(150);
      }
      if (!uploaded) {
        if (typeof receipt === 'string') throw new VintedListingReadError(receipt, httpStatus);
        if (lastState?.items[accepted.length]?.localUrl) {
          if (receipt) throw new VintedListingReadError('photo_preview_timeout_render', httpStatus);
          if (requests) throw new VintedListingReadError('photo_upload_pending', httpStatus);
          if (otherForms) throw new VintedListingReadError('photo_upload_other_form', httpStatus);
          throw new VintedListingReadError('photo_upload_unseen');
        }
        throw new VintedListingReadError(
          classifyVintedPhotoPreviewTimeout(lastState, accepted.length),
          httpStatus,
        );
      }
      await check();
      const expected = [...accepted, uploaded];
      const confirmed = await readVintedUploadGrid(page, expected);
      if (
        (uploaded.localUrl && requests !== 1) ||
        !matchesPrefix(confirmed, expected) ||
        confirmed.items.length !== accepted.length + 1
      )
        throw new VintedListingReadError('photo_preview_confirm');
      accepted.push(Object.freeze(uploaded));
    } finally {
      page.off('request', observe);
    }
  }
  return Object.freeze(accepted);
}
