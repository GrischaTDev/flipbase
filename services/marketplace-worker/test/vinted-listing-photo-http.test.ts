import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { MarketplaceBrowserHttpApi } from '../src/marketplace-browser-http-api.ts';
import type { BrowserSessionScope } from '../src/marketplace-browser-session-broker.ts';
import { listingCurrentContentFixture } from './fixtures/vinted-listing-current-content.ts';
import { SupabaseVintedListingCache } from '../src/supabase-vinted-listing-cache.ts';
import { VintedListingPhotoSource } from '../src/vinted-listing-photo-source.ts';
const workspaceId = '46700000-0000-4000-8000-000000000001',
  connectionId = '46700000-0000-4000-8000-000000000002',
  entryId = '46700000-0000-4000-8000-000000000005';
const scope: BrowserSessionScope = {
  workspaceId,
  connectionId,
  userId: '46700000-0000-4000-8000-000000000003',
  userAccessToken: 'user-token',
};

test('reicht Verkaufsartikel nur mit gültiger Artikelkennung an den geschützten Fotoleser weiter', async () => {
  let calls = 0;
  const photos = new VintedListingPhotoSource({
    url: 'https://database.example',
    publishableKey: 'public-key',
  });
  photos.read = async (scope, id, photoUrl, saleItemId) => {
    calls++;
    assert.equal(scope.workspaceId, workspaceId);
    assert.equal(scope.connectionId, connectionId);
    assert.equal(id, entryId);
    assert.equal(photoUrl, 'https://images1.vinted.net/sale.jpg');
    assert.equal(saleItemId, '777');
    return { bytes: Buffer.from([255, 216, 255, 1, 255, 217]), mimeType: 'image/jpeg' };
  };
  const f = await photoServer(photos);
  try {
    assert.equal((await f.photo('https://images1.vinted.net/sale.jpg', '777')).status, 200);
    for (const invalid of ['', 'sale-a', '0'])
      assert.equal((await f.photo('https://images1.vinted.net/sale.jpg', invalid)).status, 400);
    assert.equal(calls, 1);
  } finally {
    await f.close();
  }
});

test('bestätigt eine neue Vollbildvariante vor dem Fotoabruf durch die gespeicherte vollständige Quelle', async () => {
  const cover = 'https://images1.vinted.net/tc/fixtureA/f310/1788288106.webp';
  const full = listingCurrentContentFixture().photoUrls[0]!;
  const storedBody: Record<string, unknown> = { imageUrls: [cover] };
  let downloads = 0;
  const bytes = new Uint8Array([255, 216, 255, 1, 255, 217]);
  const cache = new SupabaseVintedListingCache({
    url: 'https://database.example',
    serviceRoleKey: 'server-only',
    fetch: async (input, init) => {
      assert.equal(
        new URL(String(input)).pathname,
        '/rest/v1/rpc/kleinanzeigen_cache_transfer_source',
      );
      const body = JSON.parse(String(init?.body));
      assert.equal(body.p_workspace_id, workspaceId);
      assert.equal(body.p_connection_id, connectionId);
      assert.equal(body.p_entry_id, entryId);
      storedBody['transferSource'] = body.p_source;
      return Response.json({ entryId, fingerprint: 'a'.repeat(64) });
    },
  });
  const photos = new VintedListingPhotoSource({
    url: 'https://database.example',
    publishableKey: 'public-key',
    fetch: async (input, init) => {
      const url = new URL(String(input));
      if (url.href === full) {
        downloads++;
        assert.equal(new Headers(init?.headers).get('authorization'), null);
        return new Response(bytes, { headers: { 'Content-Type': 'image/jpeg' } });
      }
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer user-token');
      assert.equal(url.searchParams.get('workspace_id'), 'eq.' + workspaceId);
      if (url.pathname.endsWith('/marketplace_connections'))
        return Response.json([
          { external_account_id: '123', status: 'connected', execution_mode: 'cloud' },
        ]);
      assert.equal(url.searchParams.get('connection_id'), 'eq.' + connectionId);
      assert.equal(url.searchParams.get('id'), 'eq.' + entryId);
      return Response.json([
        {
          external_id: '98765',
          ...(url.searchParams.get('select')?.includes('body') ? { body: storedBody } : {}),
        },
      ]);
    },
  });
  const f = await photoServer(photos);
  try {
    assert.equal(
      (await f.photo(full)).ok,
      false,
      'Nicht gespeicherte Variante wird noch nicht geladen',
    );
    assert.equal(downloads, 0);
    await cache.saveTransferSource(scope, entryId, listingCurrentContentFixture());
    assert.deepEqual(
      (storedBody['transferSource'] as { photoReferences: string[] }).photoReferences,
      listingCurrentContentFixture().photoUrls,
    );
    const loaded = await f.photo(full);
    assert.equal(loaded.status, 200);
    assert.deepEqual(new Uint8Array(await loaded.arrayBuffer()), bytes);
    assert.equal(downloads, 1);
    assert.deepEqual(
      storedBody['imageUrls'],
      [cover],
      'Cover und bestätigte Vollbildquelle bleiben getrennt',
    );
  } finally {
    await f.close();
  }
});

async function photoServer(listingPhotos: VintedListingPhotoSource) {
  const unused = () => Promise.reject(new Error('Ein Foto braucht keinen Browser'));
  const server = new MarketplaceBrowserHttpApi({
    users: { userId: () => Promise.resolve(scope.userId) },
    listingPhotos,
    broker: { open: unused, run: unused, close: unused },
  }).createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  return {
    photo: (photoUrl: string, saleItemId?: string) =>
      fetch(`http://127.0.0.1:${address.port}/marketplace-browser/listings/photo/read`, {
        method: 'POST',
        headers: { Authorization: 'Bearer user-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspaceId,
          connectionId,
          entryId,
          photoUrl,
          ...(saleItemId !== undefined ? { saleItemId } : {}),
        }),
      }),
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}
