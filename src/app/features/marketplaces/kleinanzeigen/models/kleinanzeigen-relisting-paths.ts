import { KLEINANZEIGEN_CATEGORY_SNAPSHOT } from '../data/kleinanzeigen-category-snapshot';
import { kleinanzeigenCategories } from './kleinanzeigen-categories';

// Eigene Datei, weil die Kategorietabelle groß ist und nur beim Neueinstellen gebraucht wird.
/** Dieselben Originalpfade wie im Kategoriepicker; keine zweite Kategoriequelle in der Erweiterung. */
export const kleinanzeigenRelistingPaths: Readonly<Record<string, string>> = Object.fromEntries(
  KLEINANZEIGEN_CATEGORY_SNAPSHOT.categories
    .filter((category) => !category.isParent)
    .map((category) => [
      kleinanzeigenCategories.getCategory(category.path)!.fullName,
      category.path,
    ]),
);
