import type { Injector } from '@angular/core';
import { PreparedReadService } from '../../core/services/prepared-read.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { preloadImage } from '../../core/utils/preload-image';
import type { PagePreparation } from '../../layout/page-preload.service';
import { ListingImagesService, listingImagesKey } from './services/listing-images.service';
import { ListingService } from './services/listing.service';

/** Liest Bestände und Inserate; beim Bearbeiten zusätzlich die Bilder des Inserats. */
export async function preloadListingEditor(
  injector: Injector,
  { params, withImages, isCurrent }: PagePreparation,
): Promise<void> {
  const workspaceId = injector.get(WorkspaceService).currentWorkspace()?.id;
  if (!workspaceId) return;
  const listings = injector.get(ListingService);
  if (listings.loadedWorkspaceId() !== workspaceId) await listings.load(workspaceId);
  const listingId = params['id'];
  const row = listingId ? listings.getById(listingId) : null;
  if (!row || !isCurrent()) return;
  const images = await injector
    .get(PreparedReadService)
    .prepare(
      listingImagesKey(listingId),
      () =>
        injector
          .get(ListingImagesService)
          .load(listingId, row.item, row.listing.imageSelectionSaved === true),
      isCurrent,
    );
  if (withImages) await Promise.all(images.map(({ previewUrl }) => preloadImage(previewUrl)));
}
