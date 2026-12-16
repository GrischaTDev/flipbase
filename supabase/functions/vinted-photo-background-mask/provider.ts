const MAX_INPUT_BYTES = 5 * 1024 * 1024;
const MAX_MASK_BYTES = 15 * 1024 * 1024;
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

export function encodeBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 0x8000)));
  }
  return btoa(chunks.join(''));
}

export function decodeBase64(base64: string): Uint8Array {
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index++) bytes[index] = raw.charCodeAt(index);
  return bytes;
}

export function hasPngSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 24 &&
    bytes.length <= MAX_MASK_BYTES &&
    PNG_SIGNATURE.every((expected, index) => bytes[index] === expected)
  );
}

export function matchesAllowedImageHeader(
  bytes: Uint8Array,
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp',
): boolean {
  if (bytes.length < 16 || bytes.length > MAX_INPUT_BYTES) return false;
  if (mimeType === 'image/png') return hasPngSignature(bytes);
  if (mimeType === 'image/jpeg') {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  return (
    String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP'
  );
}

export function parseImageDataUri(dataUri: string): {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  bytes: Uint8Array;
} {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUri.trim());
  if (!match) throw new Error('Ungueltige Bilddaten.');
  const mimeType = match[1] as 'image/jpeg' | 'image/png' | 'image/webp';
  const base64 = match[2]!;
  if (base64.length > 7_200_000) throw new Error('Das Foto ist zu gross.');
  const bytes = decodeBase64(base64);
  if (!matchesAllowedImageHeader(bytes, mimeType)) throw new Error('Ungueltiges Bildformat.');
  return { mimeType, bytes };
}
