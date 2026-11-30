import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadMarketplaceListingCategoryPath } from '../src/marketplace-listing-category.ts';
import { SupabaseMarketplaceListingStore } from '../src/supabase-marketplace-listing-store.ts';
import { listingClaimFixture } from './fixtures/marketplace-listing-claim.ts';
const observedAt = '2026-11-04T12:00:00+00:00';
const categories = [
  { id: 5, parent_id: null, is_leaf: false, tree_observed_at: observedAt },
  { id: 6, parent_id: 5, is_leaf: false, tree_observed_at: observedAt },
  { id: 1223, parent_id: 6, is_leaf: true, tree_observed_at: observedAt },
];
function fixture(
  options: {
    categories?: typeof categories;
    deniedAt?: number;
    fail?: boolean;
    wrongId?: boolean;
  } = {},
) {
  const calls: URL[] = [];
  let checks = 0;
  const request: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    calls.push(url);
    if (url.pathname.endsWith('_check'))
      return Response.json({
        active: true,
        sessionId: listingClaimFixture.scope.listingWrite?.sessionId,
        expiresAt: listingClaimFixture.scope.listingWrite?.expiresAt,
        absoluteExpiresAt: listingClaimFixture.scope.listingWrite?.absoluteExpiresAt,
      });
    assert.equal(url.pathname, '/rest/v1/vinted_listing_categories');
    assert.equal(url.searchParams.get('select'), 'id,parent_id,is_leaf,tree_observed_at');
    assert.equal(url.searchParams.get('limit'), '2');
    assert.equal(init?.redirect, 'error');
    if (options.fail) throw new Error('private-category-test/private-path');
    const id = Number(url.searchParams.get('id')?.slice(3));
    const rows = (options.categories ?? categories).filter((row) => row.id === id);
    return Response.json(options.wrongId ? rows.map((row) => ({ ...row, id: -1 })) : rows);
  };
  return {
    calls,
    request,
    run: (id = 1223) =>
      loadMarketplaceListingCategoryPath(
        { url: 'https://database.example', serviceRoleKey: 'private-category-test', request },
        id,
        async () => ++checks !== options.deniedAt,
      ),
  };
}
test('lädt den vollständigen Pfad aus einem Stand des gemeinsamen Katalogs', async () => {
  const f = fixture();
  const path = await f.run();
  assert.deepEqual(path, [5, 6]);
  assert.ok(Object.isFrozen(path));
  assert.deepEqual(
    f.calls.map((url) => url.searchParams.get('id')),
    ['eq.1223', 'eq.6', 'eq.5'],
  );
});
test('lehnt fehlende Eltern, Zyklen, Oberkategorien und widersprüchliche Katalogstände ab', async () => {
  for (const rows of [
    categories.slice(1),
    [{ ...categories[0]!, parent_id: 6 }, ...categories.slice(1)],
    [{ ...categories[0]!, is_leaf: true }, ...categories.slice(1)],
    [...categories, categories[0]!],
    [{ ...categories[0]!, tree_observed_at: '2026-11-05T12:00:00+00:00' }, ...categories.slice(1)],
  ])
    await assert.rejects(fixture({ categories: rows }).run(), /Kategoriepfad/);
  await assert.rejects(fixture().run(5), /Kategoriepfad/);
  await assert.rejects(fixture({ wrongId: true }).run(), /Kategoriepfad/);
});
test('checks access before and after the catalog read and rejects invalid IDs', async () => {
  for (const deniedAt of [1, 2]) await assert.rejects(fixture({ deniedAt }).run(), /Kategoriepfad/);
  for (const id of [0, -1, 1.5, 2147483648]) {
    const f = fixture();
    await assert.rejects(f.run(id));
    assert.equal(f.calls.length, 0);
  }
});
test('never leaks credentials on request failure', async () => {
  await assert.rejects(fixture({ fail: true }).run(), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.doesNotMatch(error.message, /private-category-test|private-path/);
    return true;
  });
});
test('cloud job uses its immutable account binding', async () => {
  const f = fixture();
  const store = new SupabaseMarketplaceListingStore({
    url: 'https://database.example',
    serviceRoleKey: 'private-category-test',
    fetch: f.request,
    now: () => Date.parse('2026-10-09T12:00:00Z'),
  });
  assert.deepEqual(await store.loadCategoryPath(listingClaimFixture), [5, 6]);
  f.calls.length = 0;
  await assert.rejects(
    store.loadCategoryPath({
      ...listingClaimFixture,
      scope: { ...listingClaimFixture.scope, userAccessToken: 'user-token' },
    }),
  );
  assert.equal(f.calls.length, 0);
});
