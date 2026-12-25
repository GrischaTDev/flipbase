import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { MarketplaceListingRunner } from '../src/marketplace-listing-runner.ts';
import type { BrowserInfo } from '../src/cloud-browser-contracts.ts';
import { SupabaseMarketplaceListingStore } from '../src/supabase-marketplace-listing-store.ts';
import { listingClaimFixture } from './fixtures/marketplace-listing-claim.ts';

const bytes = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=',
    'base64',
  ),
);
const image = {
  ...listingClaimFixture.snapshot.images[0]!,
  storagePath: listingClaimFixture.snapshot.images[0]!.storagePath.replace('.jpg', '.png'),
  fileName: 'jacke.png',
  mimeType: 'image/png' as const,
  byteSize: bytes.length,
};
const claim = {
  ...listingClaimFixture,
  snapshot: { ...listingClaimFixture.snapshot, images: [image] },
};
function fixture(
  options: {
    response?: (url: URL) => Response;
    revoked?: boolean;
    storageThrows?: boolean;
  } = {},
) {
  const calls: { url: URL; init: RequestInit | undefined }[] = [];
  const store = new SupabaseMarketplaceListingStore({
    url: 'https://supabase.example.test',
    serviceRoleKey: 'private-test-secret',
    now: () => Date.parse('2026-10-09T12:00:00Z'),
    fetch: async (input, init) => {
      const url = new URL(String(input));
      calls.push({ url, init });
      if (url.pathname.endsWith('_check')) {
        if (options.revoked)
          return Response.json({
            active: false,
            sessionId: null,
            expiresAt: null,
            absoluteExpiresAt: null,
          });
        return Response.json({
          active: true,
          sessionId: claim.scope.listingWrite!.sessionId,
          expiresAt: claim.scope.listingWrite!.expiresAt,
          absoluteExpiresAt: claim.scope.listingWrite!.absoluteExpiresAt,
        });
      }
      if (options.storageThrows) throw new Error('private-test-secret/sensitive-object-path');
      return (
        options.response?.(url) ??
        new Response(bytes, {
          headers: {
            'Content-Type': 'image/png',
            'Content-Length': String(bytes.length),
          },
        })
      );
    },
  });
  return { store, calls };
}
test('downloads only a claimed original through the private bucket after one permission check', async () => {
  const f = fixture();
  const photo = await f.store.loadPhoto(claim, image.id);
  assert.deepEqual(photo, { id: image.id, fileName: 'jacke.png', mimeType: 'image/png', bytes });
  assert.deepEqual(Object.keys(photo).sort(), ['bytes', 'fileName', 'id', 'mimeType']);
  assert.equal(f.calls.length, 2);
  const download = f.calls[1]!;
  assert.equal(download.url.origin, 'https://supabase.example.test');
  assert.equal(
    download.url.pathname,
    '/storage/v1/object/marketplace-listing-media/' + image.storagePath,
  );
  assert.equal(download.url.search, '');
  assert.equal(download.init?.redirect, 'error');
  assert.equal(
    new Headers(download.init?.headers).get('Authorization'),
    'Bearer private-test-secret',
  );
});
test('revoked permission prevents the download', async () => {
  const f = fixture({ revoked: true });
  await assert.rejects(f.store.loadPhoto(claim, image.id), /Foto/);
  assert.equal(f.calls.length, 1);
});
test('foreign, absent or unsafe photo references never produce an HTTP request', async () => {
  for (const storagePath of [
    'other/12/photo.png',
    image.storagePath + '?token=x',
    image.storagePath.replace('/12/', '/../'),
  ]) {
    const f = fixture();
    await assert.rejects(
      f.store.loadPhoto(
        { ...claim, snapshot: { ...claim.snapshot, images: [{ ...image, storagePath }] } },
        image.id,
      ),
      /Foto/,
    );
    assert.equal(f.calls.length, 0);
  }
  const f = fixture();
  await assert.rejects(f.store.loadPhoto(claim, '9007199254740995'), /Foto/);
  assert.equal(f.calls.length, 0);
});
test('metadata, partial replies and invalid image signatures are rejected', async () => {
  for (const response of [
    () => new Response(bytes, { status: 206, headers: { 'Content-Type': 'image/png' } }),
    () => new Response(bytes, { headers: { 'Content-Type': 'text/html' } }),
    () =>
      new Response(bytes, {
        headers: { 'Content-Type': 'image/png', 'Content-Length': String(bytes.length + 1) },
      }),
    () => new Response(new Uint8Array(bytes.length), { headers: { 'Content-Type': 'image/png' } }),
    () => new Response(bytes.slice(0, -1), { headers: { 'Content-Type': 'image/png' } }),
  ]) {
    await assert.rejects(fixture({ response }).store.loadPhoto(claim, image.id), /Foto/);
  }
});
test('chunked originals with no length header are checked after the complete stream', async () => {
  const f = fixture({
    response: () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(bytes.slice(0, 7));
            controller.enqueue(bytes.slice(7, 30));
            controller.enqueue(bytes.slice(30));
            controller.close();
          },
        }),
        { headers: { 'Content-Type': 'image/png' } },
      ),
  });
  assert.deepEqual((await f.store.loadPhoto(claim, image.id)).bytes, bytes);
});
test('oversized metadata and mixed browser rights cannot open the private download route', async () => {
  for (const unsafeClaim of [
    {
      ...claim,
      snapshot: { ...claim.snapshot, images: [{ ...image, byteSize: 50 * 1024 * 1024 + 1 }] },
    },
    { ...claim, scope: { ...claim.scope, userAccessToken: 'other-token' } },
  ]) {
    const f = fixture();
    await assert.rejects(f.store.loadPhoto(unsafeClaim, image.id), /Foto/);
    assert.equal(f.calls.length, 0);
  }
});
test('stream overflow is cancelled before reading the rest', async () => {
  let cancelled = false;
  const f = fixture({
    response: () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array(bytes.length + 1));
          },
          cancel() {
            cancelled = true;
          },
        }),
        { headers: { 'Content-Type': 'image/png' } },
      ),
  });
  await assert.rejects(f.store.loadPhoto(claim, image.id), /Foto/);
  assert.equal(cancelled, true);
  assert.equal(f.calls.length, 2);
});
test('network errors do not expose server credentials or private object paths', async () => {
  const f = fixture({ storageThrows: true });
  await assert.rejects(f.store.loadPhoto(claim, image.id), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.ok(!error.message.includes('private-test-secret'));
    assert.ok(!error.message.includes('sensitive-object-path'));
    assert.equal(error.cause, undefined);
    return true;
  });
});

test('loads the foreground PNG mask for backgroundCalm from the private masks bucket and fails closed if missing', async () => {
  const maskId = '66666666-6666-4666-8666-666666666666';
  const claimWithMask = {
    ...claim,
    snapshot: {
      ...claim.snapshot,
      photoOptions: {
        resize: null,
        crops: {},
        backgroundCalm: {
          [image.id]: { maskId, strength: 80 },
        },
      },
    },
  };
  const okFixture = fixture();
  const loaded = await okFixture.store.loadPhoto(claimWithMask, image.id);
  assert.deepEqual(loaded.maskBytes, bytes);
  assert.equal(loaded.maskMimeType, 'image/png');
  assert.ok(
    okFixture.calls.some((call) =>
      call.url.pathname.endsWith(
        `/storage/v1/object/marketplace-listing-masks/${claim.scope.workspaceId}/${maskId}.png`,
      ),
    ),
  );

  const missingMaskFixture = fixture({
    response: (() => {
      let count = 0;
      return () =>
        ++count === 1
          ? new Response(bytes, {
              headers: { 'Content-Type': 'image/png', 'Content-Length': String(bytes.length) },
            })
          : new Response('missing', { status: 404 });
    })(),
  });
  await assert.rejects(missingMaskFixture.store.loadPhoto(claimWithMask, image.id), /Foto/);
});

test('loads a selected background replacement separately and requires a valid private PNG', async () => {
  const replacementId = '66666666-6666-4666-8666-666666666666';
  const snapshot = {
    ...claim.snapshot,
    photoOptions: {
      resize: null,
      crops: {},
      backgroundReplacements: { [image.id]: replacementId },
      backgroundCalm: { [image.id]: { maskId: replacementId, strength: 60 } },
    },
  };
  const f = fixture();
  const loaded = await f.store.loadPhoto({ ...claim, snapshot }, image.id);
  assert.deepEqual(loaded.bytes, bytes);
  assert.deepEqual(loaded.backgroundReplacementBytes, bytes);
  assert.equal(loaded.maskBytes, undefined);
  assert.deepEqual(
    f.calls.filter(({ url }) => url.pathname.includes('/storage/')).map(({ url }) => url.pathname),
    [
      '/storage/v1/object/marketplace-listing-media/' + image.storagePath,
      `/storage/v1/object/marketplace-listing-backgrounds/${claim.scope.workspaceId}/${replacementId}.png`,
    ],
  );
  const invalidReplacement = fixture({
    response: (() => {
      let calls = 0;
      return () =>
        ++calls === 1
          ? new Response(bytes, { headers: { 'Content-Type': 'image/png' } })
          : new Response('missing', { status: 404 });
    })(),
  });
  await assert.rejects(
    invalidReplacement.store.loadPhoto({ ...claim, snapshot }, image.id),
    /Foto/,
  );
  const unbound = fixture();
  await assert.rejects(
    unbound.store.loadPhoto(
      {
        ...claim,
        snapshot: {
          ...snapshot,
          photoOptions: {
            ...snapshot.photoOptions,
            backgroundReplacements: { other: replacementId },
          },
        },
      },
      image.id,
    ),
    /Foto/,
  );
  assert.equal(unbound.calls.length, 0);
});

test('HTTP 200 with a truncated original has a safe diagnostic and an unchanged message', async () => {
  const f = fixture({
    response: () =>
      new Response(bytes.slice(0, -1), {
        headers: { 'Content-Type': 'image/png', 'Content-Length': String(bytes.length) },
      }),
  });
  await assert.rejects(f.store.loadPhoto(claim, image.id), {
    message: 'Das Foto konnte nicht geladen werden.',
    reason: 'response_body_short',
  });
});

test('every original is loaded once; a short one stops before publishing', async () => {
  const output: Record<string, unknown>[] = [];
  const stderr = mock.method(process.stderr, 'write', (chunk: string | Uint8Array) => {
    output.push(JSON.parse(String(chunk)));
    return true;
  });
  const image2 = {
    ...image,
    id: String(BigInt(image.id) + 1n),
    storagePath: image.storagePath.replace(/[^/]+$/, '20000000-0000-4000-8000-000000000099.png'),
  };
  const current = { ...claim, snapshot: { ...claim.snapshot, images: [image, image2] } };
  try {
    for (const isShort of [false, true]) {
      const f = fixture({
        response: (url) =>
          new Response(
            isShort && url.pathname.endsWith(image2.storagePath) ? bytes.slice(0, -1) : bytes,
            { headers: { 'Content-Type': 'image/png', 'Content-Length': String(bytes.length) } },
          ),
      });
      const calls: string[] = [];
      const browser: Pick<BrowserInfo, 'submitListing'> = {
        submitListing: async (_account, _action, snapshot, beginWrite, _authorize, loadPhoto) => {
          for (const original of snapshot.images) await loadPhoto(original.id);
          await beginWrite();
          calls.push('publish');
          return {
            outcome: 'confirmed',
            action: 'publish',
            externalId: '999',
            externalAccountId: claim.accountId,
            providerState: 'active',
            verifiedAt: '2026-10-09T12:00:00.000Z',
          };
        },
      };
      const runner = new MarketplaceListingRunner(
        {
          open: async () => current.scope.listingWrite!.sessionId,
          run: async (_scope, _id, operation) => operation(browser as BrowserInfo),
          close: async () => undefined,
        },
        {
          loadPhoto: f.store.loadPhoto.bind(f.store),
          check: f.store.check.bind(f.store),
          loadCategoryPath: async () => [5],
          begin: async () => {
            calls.push('begin');
          },
          recordSourceDeletion: async () => assert.fail('Kein Relist'),
          finish: async (_claim, result, { stage, isRetryable }) => {
            calls.push([result.outcome, stage, isRetryable].join(':'));
          },
        },
        () => Date.parse('2026-10-09T12:00:00Z'),
      );
      await runner.run(current);
      assert.deepEqual(
        calls,
        isShort ? ['failed:photo_download:true'] : ['begin', 'publish', 'confirmed::false'],
      );
      assert.equal(f.calls.filter(({ url }) => url.pathname.includes('/storage/')).length, 2);
    }
    assert.deepEqual(
      output.filter((entry) => entry.event === 'marketplace_listing_original_photo_failed'),
      [
        {
          event: 'marketplace_listing_original_photo_failed',
          reason: 'response_body_short',
          ordinal: 2,
        },
      ],
    );
  } finally {
    stderr.mock.restore();
  }
});
