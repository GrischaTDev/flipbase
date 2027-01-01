import type { VintedListingPhotoArrangement as PhotoEdit } from '../../../supabase/functions/_shared/vinted-listing-edit-form.d.mts';
import { loadMarketplaceListingPhotoAsset } from './marketplace-listing-photo.ts';
import type { AccountActionStoreOptions } from './supabase-marketplace-account-action-store.ts';
import type { BrowserSessionScope } from './marketplace-browser-session-broker.ts';
import {
  parseVintedListingPhotoEdit,
  type VintedListingPhotoArrangement,
  type VintedListingPhotoReplacement,
} from './vinted-browser-listing-photo-order.ts';
import { createRandomVintedUploadFileName } from './vinted-browser-listing-photos.ts';

/** Lädt fertige Fotos eines importierten Inserats aus dem eigenen Arbeitsbereich. */
export async function loadUploadedListingPhotos(
  options: AccountActionStoreOptions,
  scope: BrowserSessionScope,
  edit: PhotoEdit | null,
  authorize: () => Promise<void>,
): Promise<
  | {
      readonly photos: VintedListingPhotoArrangement;
      readonly files: readonly VintedListingPhotoReplacement[];
    }
  | undefined
> {
  if (!edit?.assets) return undefined;
  const { assets, ...photos } = parseVintedListingPhotoEdit(edit);
  const names = new Set<string>();
  const files: VintedListingPhotoReplacement[] = [];
  for (const [index, key] of photos.desired.entries()) {
    const id = assets?.[key];
    if (!id) continue;
    const bytes = await loadMarketplaceListingPhotoAsset(
      { url: options.url, serviceRoleKey: options.serviceRoleKey, request: options.fetch ?? fetch },
      'marketplace-listing-backgrounds',
      scope.workspaceId,
      id,
      async () => {
        await authorize();
        return true;
      },
      'image/jpeg',
    );
    const fileName = createRandomVintedUploadFileName('image/jpeg', names);
    names.add(fileName);
    files.push({ index, bytes, fileName, mimeType: 'image/jpeg' });
  }
  return { photos: { ...photos, replacementIndexes: files.map(({ index }) => index) }, files };
}
