import type {
  MarketplaceListingSnapshot,
  VintedListingContent,
} from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import type { VintedListingPhotoArrangement as PhotoEdit } from '../../../supabase/functions/_shared/vinted-listing-edit-form.d.mts';
import { loadMarketplaceListingPhoto } from './marketplace-listing-photo.ts';
import {
  actionRecord,
  type AccountActionStoreOptions,
  type SupabaseMarketplaceAccountActionStore,
} from './supabase-marketplace-account-action-store.ts';
import type { BrowserSessionScope } from './marketplace-browser-session-broker.ts';
import {
  sameVintedListingPhotoAssets,
  sameVintedListingPhotos,
  type VintedListingPhotoArrangement,
  type VintedListingPhotoReplacement,
} from './vinted-browser-listing-photo-order.ts';
import { createRandomVintedUploadFileName } from './vinted-browser-listing-photos.ts';
import {
  parseVintedListingEditContent,
  vintedListingPhotoAssetKey,
} from './vinted-listing-contracts.ts';

function photoId(key: string): string {
  return key.slice(3);
}

function invalid(): Error {
  return new Error('Die Fotos passen nicht mehr zum gespeicherten Inserat.');
}

/** Erst beim Speichern lokale Positionen an die aktuelle Vinted-Maske binden.
 * Bei einer Nachprüfung zählt ausschließlich die vor dem Schreiben gesicherte Zuordnung.
 */
export async function prepareLocalListingPhotos(
  options: AccountActionStoreOptions & { store: SupabaseMarketplaceAccountActionStore },
  scope: BrowserSessionScope,
  entryId: string,
  account: string,
  external: string,
  edit: PhotoEdit,
  authorize: () => Promise<void>,
  live?: readonly string[],
) {
  const base = edit.base.map(photoId);
  const desired = edit.desired.map(photoId);
  const changes = Object.entries(edit.replacements ?? {});
  /** Neue Datei je Stelle: Ersatz für ein bisheriges oder ein zusätzliches Foto. */
  const files = new Map(
    edit.desired.flatMap((key, index) => {
      const file = edit.base.includes(key) ? edit.replacements?.[key] : key;
      return file ? [[index, photoId(file)]] : [];
    }),
  );
  const binding = {
    p_workspace_id: scope.workspaceId,
    p_connection_id: scope.connectionId,
    p_entry_id: entryId,
    p_external_id: external,
    p_account_id: account,
    p_user_id: scope.userId,
    p_base: base,
    p_desired: desired,
    p_replacements: Object.fromEntries(changes.map(([key, next]) => [photoId(key), photoId(next)])),
  };
  if (
    live &&
    (live.length !== base.length ||
      !live.every(vintedListingPhotoAssetKey) ||
      !sameVintedListingPhotoAssets(live, live))
  )
    return null;
  await authorize();
  const result = await options.store.rpc('marketplace_listing_edit_photos', {
    ...binding,
    p_live_urls: live ?? null,
  });
  if (result === null) return null;
  const { images, providerUrls, replacements } = actionRecord(result);
  if (
    !Array.isArray(images) ||
    !sameVintedListingPhotos(
      images.map((image) => actionRecord(image).id as string),
      base,
    ) ||
    !Array.isArray(providerUrls) ||
    providerUrls.length !== base.length ||
    !providerUrls.every(vintedListingPhotoAssetKey) ||
    !Array.isArray(replacements) ||
    replacements.length !== files.size
  )
    throw invalid();
  if (!sameVintedListingPhotoAssets(live ?? providerUrls, providerUrls)) return null;

  const urls: readonly string[] = live ?? providerUrls;
  const photos: VintedListingPhotoArrangement = {
    base: urls,
    desired: edit.desired.map((key) => urls[edit.base.indexOf(key)] ?? `added:${photoId(key)}`),
    ...(files.size ? { replacementIndexes: [...files.keys()] } : {}),
  };
  const prepared: VintedListingPhotoReplacement[] = [];
  if (live) {
    const names = new Set<string>();
    for (const [index, id] of files) {
      const image = (replacements as MarketplaceListingSnapshot['images']).find(
        (image) => image.id === id,
      );
      if (!image || image.mimeType !== 'image/jpeg' || image.byteSize > 15 * 1024 * 1024)
        throw invalid();
      const { bytes } = await loadMarketplaceListingPhoto(
        {
          url: options.url,
          serviceRoleKey: options.serviceRoleKey,
          request: options.fetch ?? fetch,
        },
        scope.workspaceId,
        image,
        async () => {
          await authorize();
          return true;
        },
      );
      const fileName = createRandomVintedUploadFileName('image/jpeg', names);
      names.add(fileName);
      prepared.push({ index, bytes, fileName, mimeType: 'image/jpeg' });
    }
  }
  return {
    photos,
    files: prepared,
    async confirm(content: VintedListingContent, saved: readonly string[]) {
      await authorize();
      return (
        (await options.store.rpc('marketplace_confirm_listing_edit_photos', {
          ...binding,
          p_photo_urls: saved,
          p_content: parseVintedListingEditContent(content),
        })) === true
      );
    },
  };
}
