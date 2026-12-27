import type { Injector } from '@angular/core';
import type { PagePreparation } from '../../layout/page-preload.service';
import { FulfillmentService } from '../../core/services/fulfillment.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { preloadImage } from '../../core/utils/preload-image';
import { waitUntil } from '../../core/utils/wait-until';
import { VintedShippingService } from './vinted-shipping.service';

const VISIBLE_SHIPMENTS = 15;

export async function preloadShippingPage(
  injector: Injector,
  { withImages }: PagePreparation,
): Promise<void> {
  const workspaceId = injector.get(WorkspaceService).currentWorkspace()?.id;
  if (!workspaceId) return;
  // Lädt die eigenen Aufträge bereits beim Erzeugen selbst.
  const own = injector.get(FulfillmentService);
  await Promise.all([
    waitUntil(injector, () => own.loadedWorkspaceId() === workspaceId),
    preloadVintedShipments(injector, workspaceId, withImages),
  ]);
}

async function preloadVintedShipments(
  injector: Injector,
  workspaceId: string,
  withImages: boolean,
): Promise<void> {
  const shipping = injector.get(VintedShippingService);
  const { items } = shipping.confirmed() ?? (await shipping.list(workspaceId));
  if (withImages)
    await Promise.all(
      items
        .filter(({ stage }) => stage === 'open')
        .slice(0, VISIBLE_SHIPMENTS)
        .map(({ image }) => preloadImage(image)),
    );
}
