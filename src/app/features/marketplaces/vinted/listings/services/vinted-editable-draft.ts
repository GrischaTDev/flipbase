import type { ListingImageDraft } from '../../../../../shared/components/listing-image-editor/listing-image-draft';
import type { VintedListingDraft } from '../models/vinted-listing-draft';
import type { VintedListingDraftService } from './vinted-listing-draft.service';
import type { VintedListingImageService } from '../../photos/services/vinted-listing-image.service';

export interface VintedEditableDraft {
  readonly draft: VintedListingDraft;
  readonly images: readonly ListingImageDraft[];
}

/** Ein Entwurf mit Fotoadressen, wie ihn die Bearbeiten-Maske beim Öffnen braucht. */
export async function readVintedEditableDraft(
  drafts: Pick<VintedListingDraftService, 'load'>,
  photos: Pick<VintedListingImageService, 'previews'>,
  workspaceId: string,
  draftId: string,
): Promise<VintedEditableDraft> {
  const draft = await drafts.load(workspaceId, draftId);
  return { draft, images: await photos.previews(draft) };
}
