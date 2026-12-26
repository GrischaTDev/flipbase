import { Injector } from '@angular/core';
import type { SalesSortField } from '../../core/config/sales-table.config';
import { MediaService } from '../../core/services/media.service';
import { TablePreferencesService } from '../../core/services/table-preferences.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import type { SalesColumnId } from '../../core/config/sales-table.config';
import { SalesListStore } from './services/sales-list.store';

/** Liest die erste Seite der Verkäufe so, wie die Ansicht sie ohne Filter öffnet. */
export async function preloadSalesPage(parent: Injector, withImages: boolean): Promise<void> {
  const workspaceId = parent.get(WorkspaceService).currentWorkspace()?.id;
  if (!workspaceId) return;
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
