interface ListingCategoryOptions {
  readonly url: string;
  readonly serviceRoleKey: string;
  readonly request: typeof fetch;
}

const validCategoryId = (id: unknown): id is number =>
  typeof id === 'number' && Number.isInteger(id) && id > 0 && id <= 2147483647;

/** Liest den Kategoriepfad aus einem Stand des zentralen Vinted-Katalogs. */
export async function loadMarketplaceListingCategoryPath(
  options: ListingCategoryOptions,
  targetId: number,
  authorize: () => Promise<boolean>,
): Promise<readonly number[]> {
  try {
    if (!validCategoryId(targetId) || !options.serviceRoleKey.trim()) throw new Error();
    const url = new URL('/rest/v1/vinted_listing_categories', options.url);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
      throw new Error();
    url.searchParams.set('select', 'id,parent_id,is_leaf,tree_observed_at');
    url.searchParams.set('limit', '2');
    if (!(await authorize())) throw new Error();

    const signal = AbortSignal.timeout(10000);
    const ancestors: number[] = [];
    const visited = new Set<number>();
    let observedAt: string | null = null;
    let id: number | null = targetId;
    while (id !== null) {
      if (visited.has(id) || visited.size >= 30) throw new Error();
      visited.add(id);
      url.searchParams.set('id', 'eq.' + id);
      const response = await options.request(url, {
        method: 'GET',
        redirect: 'error',
        signal,
        headers: {
          apikey: options.serviceRoleKey,
          Authorization: 'Bearer ' + options.serviceRoleKey,
          'Accept-Profile': 'public',
        },
      });
      if (response.status !== 200 || response.redirected) throw new Error();
      const rows: unknown = await response.json();
      if (!Array.isArray(rows) || rows.length !== 1) throw new Error();
      const row: unknown = rows[0];
      if (
        !row ||
        typeof row !== 'object' ||
        !('id' in row) ||
        row.id !== id ||
        !('parent_id' in row) ||
        (row.parent_id !== null && !validCategoryId(row.parent_id)) ||
        !('is_leaf' in row) ||
        row.is_leaf !== (id === targetId) ||
        !('tree_observed_at' in row) ||
        typeof row.tree_observed_at !== 'string' ||
        !row.tree_observed_at ||
        (observedAt !== null && row.tree_observed_at !== observedAt)
      )
        throw new Error();
      observedAt = row.tree_observed_at;
      if (id !== targetId) ancestors.unshift(id);
      id = row.parent_id;
    }

    if (!(await authorize())) throw new Error();
    return Object.freeze(ancestors);
  } catch {
    throw new Error('Der Kategoriepfad konnte nicht aus dem Vinted-Katalog geladen werden.');
  }
}
