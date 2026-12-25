import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SupabaseMarketplaceListingStore } from '../src/supabase-marketplace-listing-store.ts';
import { listingClaimFixture as fixtureClaim } from './fixtures/marketplace-listing-claim.ts';
const binding = fixtureClaim.scope.listingWrite!;
const response = {
  jobId: fixtureClaim.jobId,
  claimToken: fixtureClaim.claimToken,
  workspaceId: fixtureClaim.scope.workspaceId,
  connectionId: fixtureClaim.scope.connectionId,
  userId: fixtureClaim.scope.userId,
  workerId: binding.workerId,
  workerEpoch: binding.workerEpoch,
  runnerId: binding.runnerId,
  authorizationVersion: 1,
  externalAccountId: fixtureClaim.accountId,
  sessionId: binding.sessionId,
  expiresAt: binding.expiresAt,
  absoluteExpiresAt: binding.absoluteExpiresAt,
  action: fixtureClaim.action,
  snapshot: fixtureClaim.snapshot,
};
function fixture(
  overrides: Record<string, unknown> = {},
  receiptOverrides: Record<string, unknown> = {},
  lostFinishes = 0,
) {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  const store = new SupabaseMarketplaceListingStore({
    url: 'https://example.test',
    serviceRoleKey: 'server-test',
    now: () => Date.parse('2026-10-09T12:00:00Z'),
    fetch: async (input, init) => {
      const path = new URL(String(input)).pathname;
      calls.push({ path, body: JSON.parse(String(init?.body)) });
      assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer server-test');
      if (path.endsWith('_claim')) return Response.json({ ...response, ...overrides });
      if (path.endsWith('_check'))
        return Response.json({
          active: true,
          sessionId: binding.sessionId,
          expiresAt: binding.expiresAt,
          absoluteExpiresAt: binding.absoluteExpiresAt,
        });
      if (path.endsWith('_begin')) return Response.json({ ok: true });
      if (path.endsWith('_finish') && lostFinishes-- > 0) throw new Error('lost');
      return Response.json({
        id: fixtureClaim.jobId,
        workspaceId: fixtureClaim.scope.workspaceId,
        draftId: '12',
        connectionId: fixtureClaim.scope.connectionId,
        externalAccountId: '123',
        action: 'publish',
        state: 'outcome_unknown',
        ...receiptOverrides,
      });
    },
  });
  return { store, calls };
}
test('only a bound cloud claim becomes a tokenless frozen listing scope', async () => {
  const f = fixture(),
    claim = await f.store.claim(binding.workerId, 4, binding.runnerId);
  assert.ok(claim);
  assert.equal(claim.jobId, '9007199254740993');
  assert.equal(claim.scope.userAccessToken, '');
  assert.ok(Object.isFrozen(claim.snapshot.content));
  assert.equal(await f.store.check(claim), true);
  await f.store.begin(claim);
  await f.store.finish(
    claim,
    { outcome: 'outcome_unknown', errorCode: 'timeout' },
    { isRetryable: false },
  );
  assert.equal(f.calls.at(-1)?.body.p_job_id, '9007199254740993');
  assert.deepEqual(f.calls.at(-1)?.body.p_result, {
    outcome: 'outcome_unknown',
    errorCode: 'timeout',
  });
  assert.equal('p_stage' in (f.calls.at(-1)?.body ?? {}), false);
  // Die nachgebildete Antwort gehört zum vorigen Ergebnis; hier zählt nur die gesendete Anfrage.
  await f.store
    .finish(
      claim,
      { outcome: 'failed', errorCode: 'provider_unavailable' },
      { stage: 'values', isRetryable: false },
    )
    .catch(() => undefined);
  assert.equal(f.calls.at(-1)?.body.p_stage, 'values');
  await assert.rejects(
    f.store.finish(
      claim,
      { outcome: 'failed', errorCode: 'provider_unavailable' },
      { stage: 'Werte!', isRetryable: false },
    ),
  );
});

test('photo output options stay frozen separately from immutable original image metadata', async () => {
  const imageId = response.snapshot.images[0]!.id;
  const photoOptions = {
    resize: 1600,
    filter: 'natural',
    border: 'medium',
    crops: { [imageId]: { x: 0, y: 0, width: 1, height: 1, rotation: 0 } },
    adjustments: {
      exposure: 10,
      contrast: 8,
      warmth: 6,
      saturation: 4,
      sharpness: 20,
      denoise: 10,
      straighten: 1.5,
      flipX: false,
    },
    photoAdjustments: {
      [imageId]: {
        exposure: -5,
        contrast: 12,
        warmth: -4,
        saturation: 0,
        sharpness: 30,
        denoise: 0,
        straighten: -2,
        flipX: true,
      },
    },
    backgroundCalm: {
      [imageId]: {
        maskId: '55555555-5555-4555-8555-555555555555',
        strength: 75,
      },
    },
  };
  const f = fixture({ snapshot: { ...response.snapshot, photoOptions } });
  const claim = await f.store.claim(binding.workerId, 4, binding.runnerId);
  assert.ok(claim);
  assert.deepEqual(claim.snapshot.photoOptions, photoOptions);
  assert.ok(Object.isFrozen(claim.snapshot.photoOptions));
  assert.ok(Object.isFrozen(claim.snapshot.photoOptions?.crops));
  assert.ok(Object.isFrozen(claim.snapshot.photoOptions?.crops[imageId]));
  assert.ok(Object.isFrozen(claim.snapshot.photoOptions?.adjustments));
  assert.ok(Object.isFrozen(claim.snapshot.photoOptions?.photoAdjustments));
  assert.ok(Object.isFrozen(claim.snapshot.photoOptions?.photoAdjustments?.[imageId]));
  assert.ok(Object.isFrozen(claim.snapshot.photoOptions?.backgroundCalm));
  assert.ok(Object.isFrozen(claim.snapshot.photoOptions?.backgroundCalm?.[imageId]));
  assert.deepEqual(claim.snapshot.images, response.snapshot.images);
});

test('receipt confirms the same external item, provider state and verification time', async () => {
  const result = {
    outcome: 'confirmed',
    action: 'publish',
    externalAccountId: '123',
    externalId: '999',
    providerState: 'processing',
    verifiedAt: '2026-10-09T12:00:00.000Z',
  } as const;
  for (const receipt of [
    { externalId: '998' },
    { providerState: 'active' },
    { verifiedAt: '2026-10-09T12:01:00Z' },
    { draftId: '13' },
  ]) {
    const f = fixture(
      {},
      {
        state: 'confirmed',
        externalId: '999',
        providerState: 'processing',
        verifiedAt: result.verifiedAt,
        ...receipt,
      },
    );
    const claim = await f.store.claim(binding.workerId, 4, binding.runnerId);
    assert.ok(claim);
    await assert.rejects(f.store.finish(claim, result, { isRetryable: false }), /ungültig/);
  }
});

test('a preparation cancelled by revocation can acknowledge failure without recovery', async () => {
  const f = fixture({}, { state: 'cancelled' }),
    claim = await f.store.claim(binding.workerId, 4, binding.runnerId);
  assert.ok(claim);
  await f.store.finish(
    claim,
    { outcome: 'failed', errorCode: 'authorization_expired' },
    { isRetryable: false },
  );
});
test('claim rejects rounded identifiers, foreign worker, account, connection and unsafe photos', async () => {
  const cases = [
    { jobId: Number('9007199254740993') },
    { workerEpoch: 5 },
    { externalAccountId: 123 },
    { action: 'update' },
    { snapshot: { ...response.snapshot, connectionId: 'other' } },
    { snapshot: { ...response.snapshot, bump: true } },
    { snapshot: { ...response.snapshot, photoOptions: { resize: 42, crops: {} } } },
    {
      snapshot: {
        ...response.snapshot,
        photoOptions: { resize: null, crops: {}, filter: 'unknown' },
      },
    },
    { snapshot: { ...response.snapshot, photoOptions: { resize: null, crops: {}, border: null } } },
    {
      snapshot: {
        ...response.snapshot,
        photoOptions: {
          resize: null,
          crops: { unknown: { x: 0, y: 0, width: 1, height: 1, rotation: 0 } },
        },
      },
    },
    {
      snapshot: {
        ...response.snapshot,
        photoOptions: {
          resize: null,
          crops: {},
          adjustments: {
            exposure: 55,
            contrast: 0,
            warmth: 0,
            saturation: 0,
            sharpness: 0,
            denoise: 0,
            straighten: 0,
            flipX: false,
          },
        },
      },
    },
    {
      snapshot: {
        ...response.snapshot,
        photoOptions: {
          resize: null,
          crops: {},
          photoAdjustments: {
            unknown: {
              exposure: 0,
              contrast: 0,
              warmth: 0,
              saturation: 0,
              sharpness: 0,
              denoise: 0,
              straighten: 0,
              flipX: true,
            },
          },
        },
      },
    },
    {
      snapshot: {
        ...response.snapshot,
        images: [{ ...response.snapshot.images[0], storagePath: 'other-workspace/12/photo.jpg' }],
      },
    },
    {
      snapshot: { ...response.snapshot, images: [{ ...response.snapshot.images[0], byteSize: 0 }] },
    },
    {
      snapshot: {
        ...response.snapshot,
        content: { ...response.snapshot.content, categoryId: '1223' },
      },
    },
  ];
  for (const bad of cases)
    await assert.rejects(
      fixture(bad).store.claim(binding.workerId, 4, binding.runnerId),
      /ungültig/,
    );
});
test('mixed write permissions and wrong-account receipts are rejected before the RPC', async () => {
  const f = fixture(),
    claim = await f.store.claim(binding.workerId, 4, binding.runnerId);
  assert.ok(claim);
  f.calls.length = 0;
  await assert.rejects(
    f.store.begin({
      ...claim,
      scope: { ...claim.scope, messageWrite: { ...binding, messageId: 'other' } },
    }),
  );
  await assert.rejects(
    f.store.finish(
      claim,
      {
        outcome: 'confirmed',
        action: 'publish',
        externalAccountId: '124',
        externalId: '999',
        providerState: 'active',
        verifiedAt: '2026-10-09T12:00:00.000Z',
      },
      { isRetryable: false },
    ),
  );
  assert.deepEqual(f.calls, []);
});

test('a deletion receipt is stored only for its delete claim and tells whether to publish now', async () => {
  const receipt = { externalId: '98765', verifiedAt: '2026-10-09T12:00:00.000Z' };
  for (const [stage, state] of [
    ['delete', 'claimed'],
    ['delete', 'queued'],
    ['delete', 'cancelled'],
    ['publish', 'claimed'],
  ] as const) {
    const f = fixture(
      { snapshot: { ...fixtureClaim.snapshot, relistExternalId: '98765', relistStage: stage } },
      { state },
    );
    const claim = await f.store.claim(binding.workerId, 4, binding.runnerId);
    assert.ok(claim);
    const before = f.calls.length;
    if (stage === 'publish') {
      await assert.rejects(f.store.recordSourceDeletion(claim, receipt));
      assert.equal(f.calls.length, before);
      continue;
    }
    if (state === 'cancelled') await assert.rejects(f.store.recordSourceDeletion(claim, receipt));
    else assert.equal(await f.store.recordSourceDeletion(claim, receipt), state === 'claimed');
    assert.deepEqual(f.calls.at(-1)?.body.p_result, {
      outcome: 'relisting_deleted',
      externalAccountId: '123',
      ...receipt,
    });
    assert.equal(f.calls.at(-1)?.body.p_can_continue, true);
    await assert.rejects(f.store.recordSourceDeletion(claim, { ...receipt, externalId: '99999' }));
  }
});

test('a lost deletion receipt answer is requested once more with the same proof', async () => {
  const f = fixture(
    { snapshot: { ...fixtureClaim.snapshot, relistExternalId: '98765', relistStage: 'delete' } },
    { state: 'claimed' },
    1,
  );
  const claim = await f.store.claim(binding.workerId, 4, binding.runnerId);
  assert.ok(claim);
  const receipt = { externalId: '98765', verifiedAt: '2026-10-09T12:00:00.000Z' };
  assert.equal(await f.store.recordSourceDeletion(claim, receipt), true);
  const finishes = f.calls.filter((call) => call.path.endsWith('_finish'));
  assert.equal(finishes.length, 2);
  assert.deepEqual(finishes[0], finishes[1]);
});

test('only a retryable failure may leave the job queued for another attempt', async () => {
  for (const isRetryable of [true, false]) {
    const f = fixture({}, { state: 'queued' });
    const claim = await f.store.claim(binding.workerId, 4, binding.runnerId);
    assert.ok(claim);
    const finish = f.store.finish(
      claim,
      { outcome: 'failed', errorCode: 'provider_unavailable' },
      { stage: 'photo_upload_network', isRetryable },
    );
    if (isRetryable) await finish;
    else await assert.rejects(finish);
    assert.equal(f.calls.at(-1)?.body.p_is_retryable, isRetryable || undefined);
  }
});
