import { Injector } from '@angular/core';
import type { CatalogColumnId, CatalogSortField } from '../../core/config/table-defaults.config';
import { MediaService } from '../../core/services/media.service';
import { TablePreferencesService } from '../../core/services/table-preferences.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { openingQueryParams } from '../../core/utils/opening-query-params';
import type { PagePreparation } from '../../layout/page-preload.service';
import { parseArticleView } from './models/article-view';
import { ArticlesListStore } from './services/articles-list.store';
import { CatalogViewStateService } from './services/catalog-view-state.service';

/** Liest die Artikelliste mit der gemerkten Suche und der Ansicht aus der geöffneten Adresse. */
export async function preloadCatalogPage(
  parent: Injector,
  { withImages }: PagePreparation,
): Promise<void> {
  const workspaceId = parent.get(WorkspaceService).currentWorkspace()?.id;
  if (!workspaceId) return;
  const view = parseArticleView(openingQueryParams(parent).get('view'));
  const { sort } = parent
    .get(TablePreferencesService)
    .getTablePreferences<CatalogColumnId, CatalogSortField>('catalog', workspaceId)();
  const injector = Injector.create({ providers: [ArticlesListStore], parent });
  try {
    const page = await injector.get(ArticlesListStore).preload({
      search: parent.get(CatalogViewStateService).searchFor(workspaceId),
      view,
      sort,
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
