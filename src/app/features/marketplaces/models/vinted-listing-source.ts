import type { MarketplaceEntry } from './marketplace-read.models';
import { emptyVintedListingContent, type VintedListingContent } from './vinted-listing-content';
import type { VintedListingJob } from './vinted-listing-job';

export interface VintedListingEditorSource {
  readonly entry: MarketplaceEntry;
  readonly mode: 'relist';
}

/** Übergibt die sichtbare Lesekopie nur während der Navigation, ohne sie im Verlauf abzulegen. */
export class VintedListingTemplateNavigation {
  constructor(
    readonly entry: MarketplaceEntry,
    readonly userId: string,
  ) {}
}

/** Übergibt das ausgewählte Inserat beim Wechsel auf die Vollseiten-Relist-Ansicht. */
export class VintedListingRelistNavigation {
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

/** Prüft die unveränderten Bildbytes unabhängig von signierten oder erneuerten Bild-URLs. */
export async function vintedListingPhotoDigest(photo: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await photo.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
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

/** Längste Kante; das ursprüngliche Seitenverhältnis und der gesamte Ausschnitt bleiben erhalten. */
export function vintedListingPhotoDimensions(
  width: number,
  height: number,
  longestEdge: number | null,
) {
  if (
    ![width, height].every((value) => Number.isSafeInteger(value) && value > 0) ||
    (longestEdge !== null && ![1200, 1600, 2400].includes(longestEdge))
  )
    throw new Error('Die Bildgröße ist ungültig.');
  const scale = longestEdge === null ? 1 : longestEdge / Math.max(width, height);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}
