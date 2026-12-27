import { Injector } from '@angular/core';
import type { PagePreparation } from '../../layout/page-preload.service';
import type {
  PurchasesColumnId,
  PurchasesSortField,
} from '../../core/config/table-defaults.config';
import { MediaService } from '../../core/services/media.service';
import { TablePreferencesService } from '../../core/services/table-preferences.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { PurchasesListStore } from './services/purchases-list.store';

/** Liest die erste Seite der Einkäufe so, wie die Ansicht sie ohne Filter öffnet. */
export async function preloadPurchasesPage(
  parent: Injector,
  { withImages }: PagePreparation,
): Promise<void> {
  const workspaceId = parent.get(WorkspaceService).currentWorkspace()?.id;
  if (!workspaceId) return;
  const preferences = parent
    .get(TablePreferencesService)
    .getTablePreferences<PurchasesColumnId, PurchasesSortField>('purchases', workspaceId)();
  const injector = Injector.create({ providers: [PurchasesListStore], parent });
  try {
    const page = await injector.get(PurchasesListStore).preload({
      search: '',
      status: 'all',
      supplierId: null,
      sort: preferences.sort,
      linkedEntryId: null,
    });
    // Neben der Liste ist der erste Einkauf mit seinen Artikelbildern geöffnet.
    if (page && withImages)
      await parent
        .get(MediaService)
        .preloadProductThumbnails(
          page.rows[0]?.purchase_lines.flatMap(({ image_path }) => image_path ?? []) ?? [],
        );
  } finally {
    injector.destroy();
  }
}
