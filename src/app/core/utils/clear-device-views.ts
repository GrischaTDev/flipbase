import { clearCroppedImages } from './cropped-image-cache';
import { clearLastKnownValues } from './last-known-value-storage';
import { clearPreloadedImages } from './preload-image';
import { clearLastOverviews } from './last-overview-storage';
import { clearStoredImagePreviews } from './stored-image-preview-cache';

/** Löscht alles, was dieses Gerät zum schnelleren Anzeigen von Geschäftsdaten behält. */
export function clearDeviceViews(): void {
  clearLastOverviews();
  clearLastKnownValues();
  clearCroppedImages();
  clearPreloadedImages();
  void clearStoredImagePreviews();
}
