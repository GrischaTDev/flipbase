import type { MarketplaceEntry } from '../../../shared/models/marketplace-read.models';
import { emptyVintedListingContent, type VintedListingContent } from './vinted-listing-content';
import type { VintedListingJob } from './vinted-listing-job';

/** Übergibt die sichtbare Lesekopie nur während der Navigation, ohne sie im Verlauf abzulegen. */
export class VintedListingCopyNavigation {
  constructor(
    readonly entry: MarketplaceEntry,
    readonly userId: string,
  ) {}
}

/** Übergibt den geplanten Relist-Auftrag beim Wechsel auf die Vollseiten-Planungsansicht. */
export class VintedListingRelistPlanNavigation {
  constructor(
    readonly job: VintedListingJob,
    readonly userId: string,
  ) {}
}

/** Verkaufskennungen sind keine Artikelkennungen; Pakete behalten ihre einzelnen Artikel. */
export function vintedSaleItemIds(sale: MarketplaceEntry): readonly string[] {
  return [
    ...new Set(sale.itemIds?.length ? sale.itemIds : sale.itemId ? [sale.itemId] : []),
  ].filter((id) => /^[1-9][0-9]{0,31}$/.test(id));
}

/** Öffnet mit dem letzten lokalen Stand; ein fehlender Text löst keinen Anbieterabruf aus. */
export function vintedListingSourceContent(
  entry: MarketplaceEntry,
  description: string | null = null,
): VintedListingContent {
  const content = entry.listingContent ?? emptyVintedListingContent();
  return {
    ...content,
    title: entry.title,
    description: description ?? entry.text ?? content.description,
    priceCents: entry.price === null ? content.priceCents : Math.round(entry.price * 100),
    brandLabel: content.brandLabel || entry.brand || '',
    sizeLabel: content.sizeLabel || entry.size || '',
    conditionLabel: content.conditionLabel || entry.status || '',
  };
}
