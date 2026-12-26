import type {
  ArticleListRow,
  ArticlesPage,
} from '../app/features/catalog/models/articles-page.models';

/** Antwort von `read_articles_page` für wenige Artikel ohne Blättern. */
export function articlesPage(rows: readonly ArticleListRow[], search = ''): ArticlesPage {
  const matches = rows.filter((row) => row.title.toLowerCase().includes(search.toLowerCase()));
  const sum = (key: 'onHand' | 'reserved' | 'inventoryValue') =>
    matches.reduce((total, row) => total + (row[key] ?? 0), 0);
  return {
    page: 1,
    pageSize: 50,
    total: matches.length,
    onHand: sum('onHand'),
    reserved: sum('reserved'),
    inventoryValue: sum('inventoryValue'),
    rows: [...matches].sort((first, second) => first.title.localeCompare(second.title, 'de')),
  };
}
