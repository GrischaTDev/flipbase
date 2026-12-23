import type { MarketplaceListingSnapshot } from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import type { MarketplaceListingPhoto } from './marketplace-listing-photo.ts';
import type {
  VintedListingPhotoArrangement,
  VintedListingPhotoReplacement,
} from './vinted-browser-listing-photo-order.ts';

export const listingPhotoChunkBytes = 1024 * 1024;
type Original = Pick<
  MarketplaceListingSnapshot['images'][number],
  'id' | 'fileName' | 'mimeType' | 'byteSize'
>;
type PhotoOptions = MarketplaceListingSnapshot['photoOptions'];
export type ListingPhotoAsset = 'replacement' | 'mask';
type ReadChunk = (id: string, offset: number, asset?: ListingPhotoAsset) => Promise<unknown>;
const MAX_ASSET_BYTES = 15 * 1024 * 1024;
interface PhotoChunk {
  id: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  offset: number;
  data: string;
  done: boolean;
}
function invalid(): Error {
  return new Error('Originalfotoübergabe ungültig.');
}
function validOriginal(original: Original): boolean {
  return (
    typeof original.id === 'string' &&
    /^[1-9][0-9]{0,18}$/.test(original.id) &&
    Number.isSafeInteger(original.byteSize) &&
    original.byteSize > 0 &&
    original.byteSize <= 50 * 1024 * 1024 &&
    typeof original.fileName === 'string' &&
    original.fileName.length > 0 &&
    original.fileName.length <= 255 &&
    !/[/\\\p{Cc}]/u.test(original.fileName) &&
    ['image/jpeg', 'image/png', 'image/webp'].includes(original.mimeType)
  );
}

function selectedAsset(id: string, options?: PhotoOptions): ListingPhotoAsset | undefined {
  if (options?.backgroundReplacements?.[id]) return 'replacement';
  if (options?.backgroundCalm?.[id]) return 'mask';
  return undefined;
}

function validPng(bytes: Uint8Array): boolean {
  return (
    bytes.length > 8 &&
    bytes.length <= MAX_ASSET_BYTES &&
    [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte)
  );
}

/** Die Fototeile enthalten ausschließlich Bytes und Metadaten, keine Speicherpfade oder Schlüssel. */
export function createVintedListingPhotoSender(
  originals: readonly Original[],
  loadPhoto: (id: string) => Promise<MarketplaceListingPhoto>,
  authorize: () => Promise<void>,
  options?: PhotoOptions,
) {
  if (
    originals.length < 1 ||
    originals.length > 20 ||
    originals.some((image) => !validOriginal(image)) ||
    new Set(originals.map((image) => image.id)).size !== originals.length
  )
    throw invalid();
  let closed = false,
    busy = false,
    current:
      | {
          photo: MarketplaceListingPhoto;
          offset: number;
          asset?: ListingPhotoAsset;
          assetBytes?: Uint8Array;
          sendingAsset: boolean;
        }
      | undefined;
  const completed = new Set<string>();
  const check = async () => {
    if (closed) throw invalid();
    await authorize();
    if (closed) throw invalid();
  };
  return {
    complete: () => completed.size === originals.length,
    close: () => {
      closed = true;
      current = undefined;
    },
    chunk: async (id: string, offset: number, asset?: ListingPhotoAsset): Promise<PhotoChunk> => {
      const original = originals.find((image) => image.id === id);
      if (
        closed ||
        busy ||
        !original ||
        completed.has(id) ||
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        (current
          ? current.photo.id !== id ||
            current.offset !== offset ||
            asset !== (current.sendingAsset ? current.asset : undefined)
          : offset !== 0 || asset !== undefined)
      )
        throw invalid();
      busy = true;
      try {
        await check();
        if (!current) {
          const photo = await loadPhoto(id);
          await check();
          if (
            photo.id !== id ||
            photo.fileName !== original.fileName ||
            photo.mimeType !== original.mimeType ||
            !(photo.bytes instanceof Uint8Array) ||
            photo.bytes.byteLength !== original.byteSize
          )
            throw invalid();
          const selected = selectedAsset(id, options);
          const assetBytes =
            selected === 'replacement' ? photo.backgroundReplacementBytes : photo.maskBytes;
          if (selected && (!assetBytes || !validPng(assetBytes))) throw invalid();
          current = { photo, offset: 0, asset: selected, assetBytes, sendingAsset: false };
        }
        await check();
        const source = current.sendingAsset ? current.assetBytes! : current.photo.bytes;
        const bytes = source.subarray(offset, offset + listingPhotoChunkBytes),
          next = offset + bytes.byteLength;
        const chunk = {
          id,
          fileName: original.fileName,
          mimeType: current.sendingAsset ? 'image/png' : original.mimeType,
          byteSize: source.byteLength,
          offset,
          data: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64'),
          done: next === source.byteLength,
        };
        current.offset = next;
        if (chunk.done && current.asset && !current.sendingAsset) {
          current.sendingAsset = true;
          current.offset = 0;
        } else if (chunk.done) {
          completed.add(id);
          current = undefined;
        }
        return chunk;
      } finally {
        busy = false;
      }
    },
  };
}

/** Der Browser setzt ausschließlich vollständig bestätigte Teile desselben Originals zusammen. */
export async function receiveVintedListingPhoto(
  original: Original,
  readChunk: ReadChunk,
  options?: PhotoOptions,
): Promise<MarketplaceListingPhoto> {
  if (!validOriginal(original)) throw invalid();
  const bytes = await receivePhotoBytes(original, readChunk);
  const asset = selectedAsset(original.id, options);
  const assetBytes = asset ? await receivePhotoBytes(original, readChunk, asset) : undefined;
  return {
    id: original.id,
    fileName: original.fileName,
    mimeType: original.mimeType,
    bytes,
    ...(assetBytes && asset === 'replacement' ? { backgroundReplacementBytes: assetBytes } : {}),
    ...(assetBytes && asset === 'mask' ? { maskBytes: assetBytes, maskMimeType: 'image/png' } : {}),
  };
}

/** Bei Bearbeitungen ist die positive Übergabe-ID die Position im Zielraster plus eins. */
export function createVintedListingEditPhotoSender(
  files: readonly VintedListingPhotoReplacement[],
  authorize: () => Promise<void>,
) {
  const originals = files.map(({ index, fileName, mimeType, bytes }) => ({
    id: String(index + 1),
    fileName,
    mimeType,
    byteSize: bytes.byteLength,
  }));
  const sender = createVintedListingPhotoSender(
    originals,
    async (id) => {
      const file = files.find((entry) => String(entry.index + 1) === id);
      if (!file) throw invalid();
      return { id, fileName: file.fileName, mimeType: file.mimeType, bytes: file.bytes };
    },
    authorize,
  );
  return { ...sender, originals };
}

/** Alle Positionen und Metadaten vor der ersten Teilanforderung prüfen. */
export async function receiveVintedListingEditPhotos(
  input: unknown,
  photos: VintedListingPhotoArrangement,
  readChunk: ReadChunk,
): Promise<readonly VintedListingPhotoReplacement[]> {
  if (!Array.isArray(input) || !input.length || input.length > photos.desired.length)
    throw invalid();
  const originals = input.map((entry: unknown) => {
    if (
      !entry ||
      typeof entry !== 'object' ||
      Array.isArray(entry) ||
      Object.keys(entry).length !== 4
    )
      throw invalid();
    const original = entry as Original;
    if (
      !validOriginal(original) ||
      original.mimeType !== 'image/jpeg' ||
      !/\.jpe?g$/i.test(original.fileName) ||
      original.byteSize < 5 ||
      original.byteSize > MAX_ASSET_BYTES ||
      Number(original.id) > photos.desired.length ||
      photos.crops?.[photos.desired[Number(original.id) - 1]!]
    )
      throw invalid();
    return original;
  });
  if (
    new Set(originals.map((file) => file.id)).size !== input.length ||
    new Set(originals.map((file) => file.fileName)).size !== input.length
  )
    throw invalid();
  const replacements: VintedListingPhotoReplacement[] = [];
  for (const original of originals) {
    const { id, bytes, fileName } = await receiveVintedListingPhoto(original, readChunk);
    replacements.push({ index: Number(id) - 1, bytes, fileName, mimeType: 'image/jpeg' });
  }
  return replacements;
}

async function receivePhotoBytes(
  original: Original,
  readChunk: ReadChunk,
  asset?: ListingPhotoAsset,
): Promise<Uint8Array> {
  let bytes = asset ? undefined : new Uint8Array(original.byteSize);
  let offset = 0;
  do {
    const input = await readChunk(original.id, offset, asset);
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid();
    const chunk = input as Record<string, unknown>;
    if (
      Object.keys(chunk).length !== 7 ||
      Object.keys(chunk).some(
        (key) =>
          !['id', 'fileName', 'mimeType', 'byteSize', 'offset', 'data', 'done'].includes(key),
      ) ||
      chunk['id'] !== original.id ||
      chunk['fileName'] !== original.fileName ||
      chunk['mimeType'] !== (asset ? 'image/png' : original.mimeType) ||
      typeof chunk['byteSize'] !== 'number' ||
      !Number.isSafeInteger(chunk['byteSize']) ||
      chunk['byteSize'] < 1 ||
      chunk['byteSize'] > (asset ? MAX_ASSET_BYTES : original.byteSize) ||
      (bytes && chunk['byteSize'] !== bytes.byteLength) ||
      chunk['offset'] !== offset ||
      typeof chunk['data'] !== 'string' ||
      chunk['data'].length > Math.ceil(listingPhotoChunkBytes / 3) * 4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(chunk['data']) ||
      typeof chunk['done'] !== 'boolean'
    )
      throw invalid();
    bytes ??= new Uint8Array(chunk['byteSize']);
    const part = Buffer.from(chunk['data'], 'base64'),
      expected = Math.min(listingPhotoChunkBytes, bytes.byteLength - offset);
    if (
      part.byteLength !== expected ||
      part.toString('base64') !== chunk['data'] ||
      chunk['done'] !== (offset + expected === bytes.byteLength)
    )
      throw invalid();
    bytes.set(part, offset);
    offset += part.byteLength;
  } while (offset < bytes.byteLength);
  if (asset && !validPng(bytes)) throw invalid();
  return bytes;
}
