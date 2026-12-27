import { Injector } from '@angular/core';
import type { PagePreparation } from '../../layout/page-preload.service';
import type { SalesSortField } from '../../core/config/sales-table.config';
import { MediaService } from '../../core/services/media.service';
import { TablePreferencesService } from '../../core/services/table-preferences.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import type { SalesColumnId } from '../../core/config/sales-table.config';
import { waitUntil } from '../../core/utils/wait-until';
import { EbaySaleActivityStore } from './services/ebay-sale-activity.store';
import { SaleDraftService } from './services/sale-draft.service';
import { SalesListStore } from './services/sales-list.store';

/** Liest offene Entwürfe und die erste Seite so, wie die Ansicht sie ohne Filter öffnet. */
export async function preloadSalesPage(
  parent: Injector,
  { withImages }: PagePreparation,
): Promise<void> {
  const workspaceId = parent.get(WorkspaceService).currentWorkspace()?.id;
  if (!workspaceId) return;
  const ebay = parent.get(EbaySaleActivityStore);
  const drafts = parent.get(SaleDraftService);
  await Promise.all([
    preloadSalesList(parent, workspaceId, withImages),
    // Die Übersicht hat sie oft schon gelesen; aktualisieren wird sie die Seite selbst.
    drafts.loadedWorkspaceId() === workspaceId ? undefined : drafts.load(workspaceId),
    waitUntil(parent, () => ebay.checked() || !ebay.loading()),
  ]);
}

async function preloadSalesList(
  parent: Injector,
  workspaceId: string,
  withImages: boolean,
): Promise<void> {
  const preferences = parent
    .get(TablePreferencesService)
    .getTablePreferences<SalesColumnId, SalesSortField>('sales', workspaceId)();
  const injector = Injector.create({ providers: [SalesListStore], parent });
  try {
    const page = await injector.get(SalesListStore).preload({
      search: '',
      platform: null,
      platformGroup: null,
      returnedOnly: false,
      range: null,
      sort: preferences.sort,
      linkedEntryId: null,
    });
    if (page && withImages)
      await parent
        .get(MediaService)
        .preloadProductThumbnails(page.rows.flatMap(({ imagePath }) => imagePath ?? []));
  } finally {
    injector.destroy();
  }
}
