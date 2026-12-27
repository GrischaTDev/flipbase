import type { Injector } from '@angular/core';
import { InventoryService } from '../../core/services/inventory.service';
import { MediaService } from '../../core/services/media.service';
import { PreparedReadService } from '../../core/services/prepared-read.service';
import { SalesService } from '../../core/services/sales.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import type { PagePreparation } from '../../layout/page-preload.service';
import { prepareRecordHistory } from '../audit/prepare-record-history';
import { itemDetailKey, itemMediaKey } from './item-detail-keys';

/** So viele Bilder zeigt die Artikelansicht ohne Scrollen. */
const VISIBLE_IMAGES = 6;

/** Liest ein Einzelstück mit Bildern, Verlauf und den Verkäufen für seinen Kostenstand. */
export async function preloadItemPage(
  injector: Injector,
  { params, withImages, isCurrent }: PagePreparation,
): Promise<void> {
  const workspaceId = injector.get(WorkspaceService).currentWorkspace()?.id;
  const itemId = params['id'];
  if (!workspaceId || !itemId) return;
  const reads = injector.get(PreparedReadService);
  const media = injector.get(MediaService);
  const sales = injector.get(SalesService);
  await Promise.allSettled([
    reads.prepare(
      itemDetailKey(itemId),
      () => injector.get(InventoryService).readItemDetail(itemId, workspaceId, isCurrent),
      isCurrent,
    ),
    reads
      .prepare(itemMediaKey(itemId), () => media.loadItemMedia(itemId), isCurrent)
      .then((images) =>
        media.preloadMedia(
          images.slice(0, VISIBLE_IMAGES).map(({ storage_path }) => storage_path),
          withImages,
        ),
      ),
    prepareRecordHistory(injector, workspaceId, 'inventory_item', itemId, isCurrent),
    sales.loadedWorkspaceId() === workspaceId ? undefined : sales.loadSales(workspaceId),
  ]);
}
