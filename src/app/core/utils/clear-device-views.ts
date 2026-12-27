import { clearLastOverviews } from './last-overview-storage';
import { clearStoredImagePreviews } from './stored-image-preview-cache';

/** Löscht alles, was dieses Gerät zum schnelleren Anzeigen von Geschäftsdaten behält. */
export function clearDeviceViews(): void {
  clearLastOverviews();
  void clearStoredImagePreviews();
}
