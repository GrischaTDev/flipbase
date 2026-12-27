import type { MarketplaceEntry } from '../../../shared/models/marketplace-read.models';

const PREVIEW_ROWS = 3;

/** Die drei Zeilen einer Vorschau; Listen mit `ordered` kommen schon neueste zuerst. */
export function vintedOverviewEntries(
  entries: readonly MarketplaceEntry[],
  ordered: boolean,
): readonly MarketplaceEntry[] {
  const shown = entries.filter((entry) => entry.saleState !== 'relisted');
  return (ordered ? shown : shown.sort(newestFirst)).slice(0, PREVIEW_ROWS);
}

function newestFirst(left: MarketplaceEntry, right: MarketplaceEntry): number {
  const leftTime = left.occurredAt ? Date.parse(left.occurredAt) : null;
  const rightTime = right.occurredAt ? Date.parse(right.occurredAt) : null;
  if (leftTime === null) return rightTime === null ? 0 : 1;
  if (rightTime === null) return -1;
  return rightTime - leftTime;
}
