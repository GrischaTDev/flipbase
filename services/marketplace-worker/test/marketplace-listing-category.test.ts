import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadMarketplaceListingCategoryPath } from '../src/marketplace-listing-category.ts';

test('lehnt eine aus dem zentralen Katalog entfernte Kategorie ab', async () => {
  const request: typeof fetch = async (input) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, '/rest/v1/vinted_listing_categories');
    assert.equal(url.searchParams.get('id'), 'eq.89');
    return Response.json([]);
  };
  await assert.rejects(
    loadMarketplaceListingCategoryPath(
      { url: 'https://database.example', serviceRoleKey: 'fixture', request },
      89,
      async () => true,
    ),
    /Kategoriepfad/,
  );
});
