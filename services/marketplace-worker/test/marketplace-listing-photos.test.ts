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
    simulatedNow?: () => number;
    revokeAfterRead?: boolean;
    revoked?: boolean;
    storageThrows?: boolean;
  } = {},
) {
  const calls: { url: URL; init: RequestInit | undefined }[] = [];
  let checks = 0;
  const store = new SupabaseMarketplaceListingStore({
    url: 'https://supabase.example.test',
    serviceRoleKey: 'private-test-secret',
    now: options.simulatedNow ?? (() => Date.parse('2026-10-09T12:00:00Z')),
    fetch: async (input, init) => {
      const url = new URL(String(input));
      calls.push({ url, init });
      if (url.pathname.endsWith('_check')) {
        checks++;
        const absolute = Date.parse(claim.scope.listingWrite!.absoluteExpiresAt);
        const now = options.simulatedNow?.();
        if (
          options.revoked ||
          (options.revokeAfterRead && checks > 1) ||
          (now !== undefined && now >= absolute)
        )
          return Response.json({
            active: false,
            sessionId: null,
            expiresAt: null,
            absoluteExpiresAt: null,
          });
        return Response.json({
          active: true,
          sessionId: claim.scope.listingWrite!.sessionId,
          expiresAt:
            now === undefined
              ? claim.scope.listingWrite!.expiresAt
              : new Date(Math.min(now + 90_000, absolute)).toISOString(),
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
test('downloads only a claimed original through the private bucket and rechecks permission', async () => {
  const f = fixture();
  const photo = await f.store.loadPhoto(claim, image.id);
  assert.deepEqual(photo, { id: image.id, fileName: 'jacke.png', mimeType: 'image/png', bytes });
  assert.deepEqual(Object.keys(photo).sort(), ['bytes', 'fileName', 'id', 'mimeType']);
  assert.equal(f.calls.length, 3);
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
test('revoked permission prevents download and revocation during reading prevents handing over bytes', async () => {
  const f = fixture({ revoked: true });
  await assert.rejects(f.store.loadPhoto(claim, image.id), /Foto/);
  assert.equal(f.calls.length, 1);
  const late = fixture({ revokeAfterRead: true });
  await assert.rejects(late.store.loadPhoto(claim, image.id), /Foto/);
  assert.equal(late.calls.length, 3);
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
test('stream overflow is cancelled before reading the rest or rechecking authorization', async () => {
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

test('cloud preflight rejects a short second original before any adapter mutation; relist continuation is publish-only', async () => {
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
  try {
    for (const mode of ['fresh_short', 'relist_short', 'relist_ok', 'late_short'] as const) {
      const current = {
        ...claim,
        snapshot: {
          ...claim.snapshot,
          images: [image, image2],
          ...(mode.startsWith('relist')
            ? { relistExternalId: '98765', relistStage: 'publish' as const }
            : {}),
        },
      };
      let secondReads = 0;
      const f = fixture({
        response: (url) => {
          const second = url.pathname.endsWith(image2.storagePath);
          if (second) secondReads++;
          const short =
            second &&
            ((mode.endsWith('_short') && mode !== 'late_short') ||
              (mode === 'late_short' && secondReads === 2));
          return new Response(short ? bytes.slice(0, -1) : bytes, {
            status: 200,
            headers: { 'Content-Type': 'image/png', 'Content-Length': String(bytes.length) },
          });
        },
      });
      const calls: string[] = [];
      const browser: Pick<BrowserInfo, 'submitListing'> = {
        submitListing: async (_account, _action, s, begin, _authorize, load) => {
          calls.push('adapter');
          if (mode.startsWith('relist')) assert.equal(s.relistStage, 'publish');
          await load(image.id);
          await begin();
          calls.push('picker');
          await load(image2.id);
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
          close: async () => {
            calls.push('close');
          },
        },
        {
          preflightPhotos: f.store.preflightPhotos.bind(f.store),
          loadPhoto: f.store.loadPhoto.bind(f.store),
          check: f.store.check.bind(f.store),
          loadCategoryPath: async () => [5],
          begin: async () => {
            calls.push('begin');
          },
          finish: async (_claim, result, stage) => {
            calls.push(result.outcome + ':' + (stage ?? ''));
          },
        },
      );
      await runner.run(current);
      const shortPreflight = mode === 'fresh_short' || mode === 'relist_short';
      const expected = shortPreflight
        ? ['failed:photo_download', 'close']
        : mode === 'late_short'
          ? ['adapter', 'begin', 'picker', 'outcome_unknown:photo_download', 'close']
          : ['adapter', 'begin', 'picker', 'publish', 'confirmed:', 'close'];
      assert.deepEqual(calls, expected, mode);
      assert.equal(
        f.calls.filter(({ url }) => url.pathname.includes('/storage/')).length,
        shortPreflight ? 2 : 4,
        mode,
      );
    }
    assert.deepEqual(
      output.filter((entry) => entry.event === 'marketplace_listing_original_photo_failed'),
      Array.from({ length: 3 }, () => ({
        event: 'marketplace_listing_original_photo_failed',
        reason: 'response_body_short',
        ordinal: 2,
      })),
    );
  } finally {
    stderr.mock.restore();
  }
});

test('preflight handles the full twenty-photo count with one sequential storage read and two lease checks each', async () => {
  const images = Array.from({ length: 20 }, (_, index) => ({
    ...image,
    id: String(BigInt(image.id) + BigInt(index)),
    storagePath: image.storagePath.replace(
      /[^/]+$/,
      `20000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}.png`,
    ),
  }));
  const f = fixture();
  let refreshes = 0;
  await f.store.preflightPhotos(
    { ...claim, snapshot: { ...claim.snapshot, images } },
    () => assert.fail('Unexpected photo failure'),
    async () => {
      assert.equal(f.calls.length, refreshes++ * 3);
    },
  );
  assert.equal(refreshes, 20);
  assert.equal(f.calls.length, 60);
  for (const [index, original] of images.entries()) {
    assert.ok(f.calls[index * 3]!.url.pathname.endsWith('_check'));
    assert.ok(f.calls[index * 3 + 1]!.url.pathname.endsWith(original.storagePath));
    assert.ok(f.calls[index * 3 + 2]!.url.pathname.endsWith('_check'));
  }
});

test('photo preflight renews the broker idle lease but respects the 10-minute hard cap', async () => {
  for (const [imageCount, secondsPerPhoto, expectedReads, expectedOutcome] of [
    [20, 25, 20, 'confirmed'],
    [20, 40, 15, 'failed'],
  ] as const) {
    const start = Date.parse('2026-10-09T12:00:00Z');
    const absolute = Date.parse(claim.scope.listingWrite!.absoluteExpiresAt);
    let now = start;
    let brokerExpiry = start + 90_000;
    let reads = 0;
    let began = false;
    let adapterCalls = 0;
    let closes = 0;
    let outcome = '';
    let failedAt: string | undefined;
    const images = Array.from({ length: imageCount }, (_, index) => ({
      ...image,
      id: String(BigInt(image.id) + BigInt(index)),
      storagePath: image.storagePath.replace(
        /[^/]+$/,
        `20000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}.png`,
      ),
    }));
    const current = { ...claim, snapshot: { ...claim.snapshot, images } };
    const f = fixture({
      simulatedNow: () => now,
      response: () => {
        reads++;
        now += 1_000 * secondsPerPhoto;
        return new Response(bytes, { headers: { 'Content-Type': 'image/png' } });
      },
    });
    const adapter: Pick<BrowserInfo, 'submitListing'> = {
      submitListing: async (_account, _action, _snapshot, beforeWrite) => {
        adapterCalls++;
        assert.equal(reads, imageCount, 'every photo must pass before the native adapter runs');
        assert.ok(now > start + 90_000 && now < absolute);
        await beforeWrite();
        return {
          outcome: 'confirmed',
          action: 'publish',
          externalId: '999',
          externalAccountId: claim.accountId,
          providerState: 'active',
          verifiedAt: new Date(now).toISOString(),
        };
      },
    };
    const runner = new MarketplaceListingRunner(
      {
        open: async () => current.scope.listingWrite!.sessionId,
        run: async (_scope, _id, operation) => {
          assert.ok(
            now < brokerExpiry && now < absolute,
            'the broker may not renew an expired lease',
          );
          brokerExpiry = Math.min(now + 90_000, absolute);
          return operation(adapter as BrowserInfo);
        },
        close: async () => {
          closes++;
        },
      },
      {
        preflightPhotos: f.store.preflightPhotos.bind(f.store),
        loadPhoto: f.store.loadPhoto.bind(f.store),
        check: f.store.check.bind(f.store),
        loadCategoryPath: async () => [5],
        begin: async () => {
          began = true;
        },
        finish: async (_claim, result, stage) => {
          outcome = result.outcome;
          failedAt = stage;
        },
      },
    );
    await runner.run(current);
    assert.equal(outcome, expectedOutcome);
    assert.equal(reads, expectedReads);
    assert.equal(began, expectedOutcome === 'confirmed');
    assert.equal(adapterCalls, expectedOutcome === 'confirmed' ? 1 : 0);
    assert.equal(failedAt, expectedOutcome === 'failed' ? 'photo_download' : undefined);
    assert.equal(closes, 1);
    assert.ok(brokerExpiry <= absolute && now <= absolute);
  }
});
