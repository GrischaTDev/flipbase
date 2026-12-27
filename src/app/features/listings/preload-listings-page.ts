import type { Injector } from '@angular/core';
import type { PagePreparation } from '../../layout/page-preload.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { preloadImage } from '../../core/utils/preload-image';
import { ListingService } from './services/listing.service';

const VISIBLE_ROWS = 15;

export async function preloadListingsPage(
  injector: Injector,
  { withImages }: PagePreparation,
): Promise<void> {
  const workspaceId = injector.get(WorkspaceService).currentWorkspace()?.id;
  if (!workspaceId) return;
  const listings = injector.get(ListingService);
  if (listings.loadedWorkspaceId() !== workspaceId) await listings.load(workspaceId);
  if (withImages)
    await Promise.all(
      listings
        .rows()
        .slice(0, VISIBLE_ROWS)
        .map(({ primaryImagePath }) => preloadImage(primaryImagePath)),
    );
}
