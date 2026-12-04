export interface AutomaticRelistPhotoFrame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly frameWidth: number;
  readonly frameHeight: number;
}

export const AUTOMATIC_RELIST_PHOTO_FRAME_COLOR = '#f5f4f1';
export const AUTOMATIC_RELIST_PHOTO_ASPECT_TOLERANCE = 0.035;
export const AUTOMATIC_RELIST_MINIMUM_ALPHA_CLASS_RATIO = 0.02;
export const AUTOMATIC_RELIST_OPAQUE_ALPHA_THRESHOLD = 234;
export const AUTOMATIC_RELIST_TRANSPARENT_ALPHA_THRESHOLD = 4;

export function fitAutomaticRelistPhoto(
  originalWidth: number,
  originalHeight: number,
  modelWidth: number,
  modelHeight: number,
): AutomaticRelistPhotoFrame | null {
  const sourceRatio = originalWidth / originalHeight;
  const frameRatio = modelWidth / modelHeight;
  if (Math.abs(frameRatio / sourceRatio - 1) <= AUTOMATIC_RELIST_PHOTO_ASPECT_TOLERANCE) {
    return null;
  }
  const scale = Math.min(modelWidth / originalWidth, modelHeight / originalHeight);
  const width = Math.max(1, Math.round(originalWidth * scale));
  const height = Math.max(1, Math.round(originalHeight * scale));
  return {
    x: Math.floor((modelWidth - width) / 2),
    y: Math.floor((modelHeight - height) / 2),
    width,
    height,
    frameWidth: modelWidth,
    frameHeight: modelHeight,
  };
}

export const RELIST_ALIGNMENT_MESSAGE =
  'Der Artikel konnte auf diesem Foto nicht sicher zugeordnet werden.';
export const RELIST_CUTOUT_MESSAGE =
  'Der Artikel konnte nicht eindeutig erkannt werden. Du kannst ihn markieren.';
