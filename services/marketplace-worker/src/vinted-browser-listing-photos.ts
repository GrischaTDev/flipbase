import { randomInt } from 'node:crypto';
import { exportVintedListingPhoto } from './vinted-browser-photo-export.ts';
import { setTimeout } from 'node:timers/promises';
import type { Page } from 'playwright';
import type { MarketplaceListingSnapshot } from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import type { MarketplaceListingPhoto } from './marketplace-listing-photo.ts';
import { readVintedAccountIdentity } from './vinted-browser-reader.ts';
import {
  vintedListingFormSelector,
  collectVintedListingPhotoState as collectPhotoState,
  type VintedListingPhotoState as PhotoState,
} from './vinted-listing-contracts.ts';
import { VintedListingReadError, type VintedListingReadStep } from './vinted-listing-read-error.ts';

export interface VintedUploadedListingPhoto {
  readonly sourceImageId: string;
  /** Bestätigte Fotokachel, kein Beleg für ein gespeichertes Inserat. */
  readonly previewUrl: string;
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
    if ((await readVintedAccountIdentity(page))?.id !== accountId) throw invalid();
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
    const state = await page.evaluate(collectPhotoState);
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
    const prepared = await page.evaluate(collectPhotoState);
    if (!matchesPrefix(prepared, accepted) || prepared.items.length !== accepted.length)
      throw new VintedListingReadError('photo_preview_grid');
    // Das Auswählen der ersten Datei kann bereits zu Vinted hochladen.
    if (accepted.length === 0) await beforeWrite();
    await check();
    const before = await page.evaluate(collectPhotoState);
    if (!matchesPrefix(before, accepted) || before.items.length !== accepted.length)
      throw new VintedListingReadError('photo_preview_grid');
    options.onStep?.('photo_upload');
    const uploadFileName = createRandomVintedUploadFileName(upload.mimeType, usedUploadNames);
    usedUploadNames.add(uploadFileName);
    await input.setInputFiles(
      {
        name: uploadFileName,
        mimeType: upload.mimeType,
        buffer: Buffer.from(upload.bytes.buffer, upload.bytes.byteOffset, upload.bytes.byteLength),
      },
      { timeout: 10_000 },
    );
    options.onStep?.('photo_preview');
    const deadline = Date.now() + timeout;
    let uploaded: VintedUploadedListingPhoto | undefined;
    let lastState: PhotoState | null = null;
    while (Date.now() < deadline) {
      assertNewForm(page);
      const current = await page.evaluate(collectPhotoState);
      lastState = current;
      if (!matchesPrefix(current, accepted) || current.items.length > accepted.length + 1)
        throw new VintedListingReadError('photo_preview_grid');
      const last = current.items[accepted.length];
      if (current.items.length === accepted.length + 1 && last?.ready && last.url) {
        uploaded = { sourceImageId: original.id, previewUrl: last.url };
        break;
      }
      await setTimeout(150);
    }
    if (!uploaded) {
      throw new VintedListingReadError(
        classifyVintedPhotoPreviewTimeout(lastState, accepted.length),
      );
    }
    await check();
    const confirmed = await page.evaluate(collectPhotoState);
    if (
      !matchesPrefix(confirmed, [...accepted, uploaded]) ||
      confirmed.items.length !== accepted.length + 1
    )
      throw new VintedListingReadError('photo_preview_confirm');
    accepted.push(Object.freeze(uploaded));
  }
  return Object.freeze(accepted);
}
