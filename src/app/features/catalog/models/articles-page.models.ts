import type { CatalogSortField } from '../../../core/config/table-defaults.config';
import type { TableSortState } from '../../../core/models/table-preferences.models';
import type { PagedListCriteria } from '../../../core/services/paged-list.store';
import type { ArticleKind, ArticleView } from './article-view';

export interface ArticlesListCriteria extends PagedListCriteria {
  readonly view: ArticleView;
  readonly sort: TableSortState<CatalogSortField>;
}

/** Stammartikel oder Einzelstück ohne Stammartikel; `null` bedeutet „Zu prüfen“. */
export interface ArticleListRow {
  readonly id: string;
  readonly kind: ArticleKind;
  readonly title: string;
  readonly brand: string | null;
  readonly ean: string | null;
  readonly category: string | null;
  readonly imagePath: string | null;
  readonly onHand: number | null;
  readonly available: number | null;
  readonly reserved: number | null;
  /** Menge, die ein neuer Verkauf höchstens buchen kann. */
  readonly sellableQuantity: number;
  readonly inventoryValue: number | null;
  readonly archivedAt: string | null;
  readonly canOfferDelete: boolean;
}

/** Eine Seite; Trefferzahl und Summen gelten für alle Treffer. */
export interface ArticlesPage {
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly onHand: number | null;
  readonly reserved: number | null;
  readonly inventoryValue: number | null;
  readonly rows: readonly ArticleListRow[];
}
