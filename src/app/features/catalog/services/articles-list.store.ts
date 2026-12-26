import { inject, Injectable } from '@angular/core';
import {
  LIST_PAGE_SIZE,
  PagedListStore,
  type PagedListPosition,
  type PagedListRequest,
} from '../../../core/services/paged-list.store';
import { StockService } from '../../../core/services/stock.service';
import type { ArticlesListCriteria, ArticlesPage } from '../models/articles-page.models';

/** Seitenweise Artikelübersicht einer geöffneten Ansicht. */
@Injectable()
export class ArticlesListStore extends PagedListStore<ArticlesListCriteria, ArticlesPage> {
  protected readonly changeCount = inject(StockService).changeCount;
  protected readonly operation = 'Laden der Artikel';

  protected queryPage(
    request: PagedListRequest<ArticlesListCriteria>,
    position: PagedListPosition,
  ) {
    return this.supabase.client.rpc('read_articles_page', {
      p_workspace_id: request.workspaceId,
      p_search: request.search || undefined,
      p_view: request.view,
      p_sort: request.sort.field,
      p_ascending: request.sort.direction === 'asc',
      p_page: position.page,
      p_page_size: LIST_PAGE_SIZE,
    });
  }
}
