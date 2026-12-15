import type { SniperQuery } from '../domain/query.js';
import { searchFilterRequest } from '../domain/search-filter-request.js';
import { buildVintedCatalogUrl } from '../vinted/collector.js';

export interface SearchRequestPlan {
  key: string;
  sourceQuery: SniperQuery;
  consumers: SniperQuery[];
  validationError?: unknown;
  brandMembers?: SearchRequestPlan[];
}

export function brandKey(value: string | null | undefined): string {
  return value?.trim().toLowerCase().replace(/\s+/gu, ' ') ?? '';
}

/** Nur laufende, ungefilterte Einzelmarken mit eigenem bestätigtem Ausschnitt teilen. */
export function bundleBrandSources(plans: SearchRequestPlan[]): SearchRequestPlan[] {
  const members: SearchRequestPlan[] = [];
  const names = new Set<string>();
  for (const plan of plans) {
    const query = plan.consumers[0]!;
    const name = brandKey(query.brandNames?.[0]);
    if (
      plan.validationError ||
      plan.consumers.length !== 1 ||
      !query.brandId ||
      query.queryKey !== `vinted-source|brand|${query.brandId}` ||
      query.catalogId !== null ||
      query.priceFrom !== null ||
      query.priceTo !== null ||
      plan.sourceQuery.searchText ||
      query.brandIds?.length !== 1 ||
      query.brandIds[0] !== query.brandId ||
      query.brandNames?.length !== 1 ||
      !name ||
      query.coverageStatus !== 'caught_up' ||
      !query.seededRequests?.includes(0) ||
      !query.lastSourceExternalIds?.length ||
      (query.resultsResetAt && query.resetBaselineExternalId == null)
    )
      continue;
    if (names.has(name)) return plans;
    names.add(name);
    members.push(plan);
    if (members.length === 3) break;
  }
  if (members.length < 2) return plans;
  const bundle = {
    ...members[0]!,
    brandMembers: members,
    consumers: members.flatMap((p) => p.consumers),
  };
  return plans
    .filter((p) => p === members[0] || !members.includes(p))
    .map((p) => (p === members[0] ? bundle : p));
}

/** Eine fällige Quelle kann einen engeren Preisfilter derselben Suche mit bedienen. */
export function coversPriceRange(source: SearchRequestPlan, target: SearchRequestPlan): boolean {
  const a = source.sourceQuery;
  const b = target.sourceQuery;
  if (
    a.filterFormatVersion !== 1 ||
    source.brandMembers ||
    target.brandMembers ||
    b.filterFormatVersion !== 1 ||
    source.validationError ||
    target.validationError ||
    source.key === target.key
  )
    return false;
  return (
    a.catalogId === b.catalogId &&
    a.brandId === b.brandId &&
    a.searchText === b.searchText &&
    (a.priceFrom === null || (b.priceFrom !== null && a.priceFrom <= b.priceFrom)) &&
    (a.priceTo === null || (b.priceTo !== null && a.priceTo >= b.priceTo))
  );
}

/** Nur wirklich identische Quellparameter teilen. Lokale Titelregeln bleiben je Filter erhalten. */
export function planSearchRequests(queries: readonly SniperQuery[]): SearchRequestPlan[] {
  const groups = new Map<string, SearchRequestPlan>();
  for (const query of queries) {
    if (!query.isActive || query.runState === 'invalid') continue;
    if (query.filterFormatVersion !== 1) {
      groups.set(`legacy:${query.id}`, {
        key: `legacy:${query.id}`,
        sourceQuery: query,
        consumers: [query],
      });
      continue;
    }
    let selected: ReturnType<typeof searchFilterRequest>;
    let key: string;
    try {
      selected = searchFilterRequest(query);
      key = buildVintedCatalogUrl(query, 'https://catalog.invalid').search;
    } catch (validationError) {
      const invalidKey = `invalid:${query.id}`;
      groups.set(invalidKey, {
        key: invalidKey,
        sourceQuery: query,
        consumers: [query],
        validationError,
      });
      continue;
    }
    const existing = groups.get(key);
    if (existing) {
      existing.consumers.push(query);
    } else {
      groups.set(key, {
        key,
        sourceQuery: {
          ...query,
          queryKey: key,
          searchText: selected.searchText,
          brandId: selected.brandId,
          brandIds: selected.brandId === null ? [] : [selected.brandId],
          titleKeywords: [],
          excludedTitleKeywords: [],
          keywordMode: 'all',
          requestCursor: 0,
        },
        consumers: [query],
      });
    }
  }
  return [...groups.values()];
}
