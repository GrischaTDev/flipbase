export const PROFILE_AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const PROFILE_AVATAR_MAX_DIMENSION = 8192;

export type ProfileAvatarExtension = 'png' | 'jpg' | 'webp';

const EXTENSION_BY_MIME: Readonly<Record<string, ProfileAvatarExtension>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

function readHeader(file: File): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(new Error('Das Profilbild konnte nicht gelesen werden.'));
    reader.readAsArrayBuffer(file.slice(0, 12));
  });
}

function hasExpectedSignature(bytes: Uint8Array, extension: ProfileAvatarExtension): boolean {
  if (extension === 'jpg') return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (extension === 'png') {
    return [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value);
  }
  return (
    [82, 73, 70, 70].every((value, index) => bytes[index] === value) &&
    [87, 69, 66, 80].every((value, index) => bytes[index + 8] === value)
  );
}

async function readDimensions(file: File): Promise<{ width: number; height: number }> {
  if (typeof globalThis.createImageBitmap === 'function') {
    const bitmap = await globalThis.createImageBitmap(file);
    try {
      return { width: bitmap.width, height: bitmap.height };
    } finally {
      bitmap.close();
    }
  }

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ width: image.naturalWidth, height: image.naturalHeight });
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Das Profilbild konnte nicht gelesen werden.'));
    };
    image.src = url;
  });
}

export async function validateProfileAvatar(
  file: File,
): Promise<{ extension: ProfileAvatarExtension }> {
  const extension = EXTENSION_BY_MIME[file.type];
  if (!extension) throw new Error('Bitte verwende für dein Profilbild PNG, JPEG oder WebP.');
  if (file.size === 0) throw new Error('Die Bilddatei ist leer.');
  if (file.size > PROFILE_AVATAR_MAX_BYTES) {
    throw new Error('Dein Profilbild darf höchstens 5 MiB groß sein.');
  }
  if (!hasExpectedSignature(await readHeader(file), extension)) {
    throw new Error('Die Bilddatei entspricht nicht dem angegebenen Bildformat.');
  }

  let dimensions: { width: number; height: number };
  try {
    dimensions = await readDimensions(file);
  } catch {
    throw new Error('Das Profilbild konnte nicht gelesen werden.');
  }
  const { width, height } = dimensions;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('Die Bildabmessungen sind ungültig.');
  }
  if (width > PROFILE_AVATAR_MAX_DIMENSION || height > PROFILE_AVATAR_MAX_DIMENSION) {
    throw new Error('Dein Profilbild darf höchstens 8192 × 8192 Pixel groß sein.');
  }
  return { extension };
}
