import type { KleinanzeigenCategoryNode } from '../models/kleinanzeigen-category-source';
import snapshot from './kleinanzeigen-category-data.json';

/** Unveränderter Browser-Scan der nativen Kleinanzeigen-Kategorieauswahl. */
export const KLEINANZEIGEN_CATEGORY_SNAPSHOT: {
  readonly version: number;
  readonly source: string;
  readonly observedAt: string;
  readonly rootCount: number;
  readonly scannedParents: number;
  readonly categories: readonly KleinanzeigenCategoryNode[];
} = snapshot;
