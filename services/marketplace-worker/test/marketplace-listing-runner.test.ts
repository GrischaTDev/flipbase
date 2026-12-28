import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { classifyVintedPhotoPreviewTimeout } from '../src/vinted-browser-listing-photos.ts';
import {
  VintedListingReadError,
  vintedListingReadSteps,
} from '../src/vinted-listing-read-error.ts';
import { MarketplaceOriginalPhotoReadError } from '../src/marketplace-listing-photo.ts';
import {
  MarketplaceBrowserSessionBroker,
  MarketplaceBrowserSessionEndedError,
} from '../src/marketplace-browser-session-broker.ts';
import { CloudBrowserStopUncertainError } from '../src/cloud-browser-contracts.ts';
import type { CloudListingClaim } from '../src/marketplace-listing-claim.ts';
import { MarketplaceListingRunner } from '../src/marketplace-listing-runner.ts';
import type { BrowserInfo } from '../src/cloud-browser-contracts.ts';
import type { VintedListingSaveDiagnostic } from '../src/vinted-browser-listing-save.ts';
import type { MarketplaceListingResult } from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';

import { listingClaimFixture as claim } from './fixtures/marketplace-listing-claim.ts';

const confirmed: MarketplaceListingResult = {
  outcome: 'confirmed',
  action: 'publish',
  externalId: '999',
  externalAccountId: '123',
  providerState: 'processing',
  verifiedAt: '2026-10-09T12:00:00.000Z',
};
const fixtureNow = () => Date.parse('2026-10-09T12:00:00Z');
function fixture(
  options: {
    beginLost?: boolean;
    finishLost?: boolean;
    stopLost?: boolean;
    providerThrows?: boolean | Error;
    authorized?: boolean;
    unsupported?: boolean;
    readPhoto?: boolean;
    photoThrows?: boolean | Error;
    revokeAfterPhoto?: boolean;
    concurrentBegin?: boolean;
    categoryThrows?: boolean;
    requireCategory?: boolean;
    preflightError?: Error;
    photoFailure?: Error;
    result?: MarketplaceListingResult;
    saveDiagnostic?: VintedListingSaveDiagnostic;
    /** Ablauf eines Relists; `missing` heißt, das alte Inserat war schon weg. */
    deletion?: 'deleted' | 'missing' | 'unconfirmed';
    isPublishDue?: boolean;
    now?: () => number;
  } = {},
) {
  const calls: string[] = [],
    results: MarketplaceListingResult[] = [],
    stages: (string | undefined)[] = [],
    retries: boolean[] = [];
  let revoked = false;
  let latePhoto: (() => Promise<unknown>) | undefined;
  const browser: BrowserInfo = {
    version: () => 'fixture',
    ...(options.unsupported
      ? {}
      : ({
          submitListing: async (
            _account,
            _action,
            _snapshot,
            beginWrite,
            authorize,
            loadPhoto,
            categoryPath,
            { recordSourceDeletion, onSaveDiagnostic },
          ) => {
            if (options.requireCategory) assert.deepEqual(categoryPath, [5, 6]);
            calls.push('preflight');
            await authorize();
            if (options.preflightError) throw options.preflightError;
            latePhoto = () => loadPhoto(claim.snapshot.images[0]!.id);
            if (options.readPhoto) {
              await latePhoto();
              calls.push('photo-received');
              if (options.photoFailure) throw options.photoFailure;
            }
            if (options.deletion) {
              if (options.deletion !== 'missing') {
                await beginWrite();
                calls.push('delete');
              }
              if (options.deletion === 'unconfirmed')
                return { outcome: 'failed', errorCode: 'relisting_delete_verify_unconfirmed' };
              const receipt = { externalId: '23', verifiedAt: '2026-10-09T12:00:00.000Z' };
              if (!(await recordSourceDeletion(receipt)))
                return {
                  outcome: 'relisting_deleted',
                  externalAccountId: claim.accountId,
                  ...receipt,
                };
            }
            if (options.concurrentBegin) {
              const starts = await Promise.allSettled([beginWrite(), beginWrite()]);
              assert.equal(starts.filter((start) => start.status === 'fulfilled').length, 1);
              assert.equal(starts.filter((start) => start.status === 'rejected').length, 1);
            } else await beginWrite();
            calls.push('provider');
            if (options.providerThrows)
              throw options.providerThrows instanceof Error
                ? options.providerThrows
                : new Error('secret-provider-detail');
            if (options.saveDiagnostic) onSaveDiagnostic?.(options.saveDiagnostic);
            return options.result ?? confirmed;
          },
        } satisfies Pick<BrowserInfo, 'submitListing'>)),
  };
  const store = {
    loadCategoryPath: async (_claim: CloudListingClaim) => {
      assert.equal(_claim.jobId, claim.jobId);
      calls.push('category');
      if (options.categoryThrows) throw new Error('private-category-path');
      return Object.freeze([5, 6]);
    },
    check: async () => {
      calls.push('check');
      return options.authorized !== false && !revoked;
    },
    begin: async () => {
      calls.push('begin');
      if (options.beginLost) throw new Error('lost');
    },
    recordSourceDeletion: async () => {
      calls.push('record');
      return options.isPublishDue !== false;
    },
    finish: async (
      _job: CloudListingClaim,
      result: MarketplaceListingResult,
      details: { stage?: string; isRetryable: boolean },
    ) => {
      calls.push('finish');
      results.push(result);
      stages.push(details.stage);
      retries.push(details.isRetryable);
      if (options.finishLost) throw new Error('lost');
    },
    loadPhoto: async (_job: CloudListingClaim, imageId: string) => {
      assert.equal(_job.jobId, claim.jobId);
      assert.equal(imageId, claim.snapshot.images[0]!.id);
      calls.push('photo');
      if (options.photoThrows)
        throw options.photoThrows instanceof Error
          ? options.photoThrows
          : new Error('private-photo-path');
      revoked = options.revokeAfterPhoto === true;
      return {
        id: imageId,
        fileName: 'jacke.jpg',
        mimeType: 'image/jpeg' as const,
        bytes: new Uint8Array([1]),
      };
    },
  };
  const broker = {
    open: async () => {
      calls.push('open');
      return claim.scope.listingWrite!.sessionId;
    },
    run: async <T>(_scope: unknown, _id: string, operation: (browser: BrowserInfo) => Promise<T>) =>
      operation(browser),
    close: async () => {
      calls.push('close');
      if (options.stopLost) throw new Error('lost');
    },
  };
  return {
    browser,
    store,
    calls,
    results,
    stages,
    retries,
    runner: new MarketplaceListingRunner(broker, store, options.now ?? fixtureNow),
    latePhoto: () => latePhoto!(),
  };
}

test('the real session broker preserves a safe failure and confirms cleanup once for the listing runner', async () => {
  const output: string[] = [];
  const stderr = mock.method(process.stderr, 'write', (chunk: string | Uint8Array) => {
    output.push(String(chunk));
    return true;
  });
  try {
    for (const mode of [
      'preflight',
      'private',
      'after_begin',
      'upload',
      'uncertain_stop',
    ] as const) {
      output.length = 0;
      const listing = fixture(
        mode === 'after_begin'
          ? { providerThrows: true }
          : mode === 'upload'
            ? {
                readPhoto: true,
                photoFailure: new VintedListingReadError('photo_upload_other_form', 201),
              }
            : {
                preflightError:
                  mode === 'private'
                    ? new Error('Private provider response 123')
                    : new VintedListingReadError('category'),
              },
      );
      let stops = 0;
      let released = false;
      const broker = new MarketplaceBrowserSessionBroker({
        leases: {
          acquire: async (scope) => ({
            id: claim.scope.listingWrite?.sessionId ?? '',
            scope,
            expiresAt: Date.now() + 60000,
            active: true,
          }),
          assertActive: async () => !released,
          release: async () => {
            released = true;
          },
        },
        profiles: { resolve: async () => 'listing-profile' },
        recovery: { recover: async () => undefined },
        browsers: {
          open: async () => ({
            run: async (operation) => operation(listing.browser),
            close: async () => {
              stops++;
              if (mode === 'uncertain_stop') throw new Error('Private stop failure');
            },
          }),
          stop: async () => undefined,
        },
      });
      const runner = new MarketplaceListingRunner(broker, listing.store, fixtureNow);
      if (mode === 'uncertain_stop') {
        await assert.rejects(runner.run(claim), /Wiederherstellung/);
        assert.equal(released, false);
      } else {
        await runner.run(claim);
        assert.equal(released, true);
        assert.equal(stops, 1);
        assert.equal(
          listing.results[0]?.outcome,
          mode === 'after_begin' ? 'outcome_unknown' : 'failed',
        );
        assert.deepEqual(
          output.map((line) => JSON.parse(line)),
          [
            {
              event:
                mode === 'after_begin'
                  ? 'marketplace_listing_write_failed'
                  : 'marketplace_listing_preflight_failed',
              jobId: claim.jobId,
              stage:
                mode === 'preflight'
                  ? 'category'
                  : mode === 'upload'
                    ? 'photo_upload_other_form'
                    : 'provider',
              ...(mode === 'upload' && { lastPhotoOrdinal: 1, httpStatus: 201 }),
            },
          ],
        );
      }
      assert.ok(output.every((line) => !line.includes('Private')));
    }
  } finally {
    stderr.mock.restore();
  }
});

test('private photo preparation precedes Begin and closed adapters cannot load more photos', async () => {
  const f = fixture({ readPhoto: true });
  await f.runner.run(claim);
  assert.ok(f.calls.indexOf('photo') < f.calls.indexOf('begin'));
  assert.ok(f.calls.includes('photo-received'));
  const count = f.calls.length;
  await assert.rejects(f.latePhoto());
  assert.equal(f.calls.length, count);
});
test('photo failure before Begin cannot create an uncertain write or trigger the provider', async () => {
  const f = fixture({ readPhoto: true, photoThrows: true });
  await f.runner.run(claim);
  assert.ok(f.calls.includes('photo'));
  assert.ok(!f.calls.includes('begin'));
  assert.ok(!f.calls.includes('provider'));
  assert.equal(f.results[0]?.outcome, 'failed');
});
test('revocation between photo download and transfer blocks the adapter and Begin', async () => {
  const f = fixture({ readPhoto: true, revokeAfterPhoto: true });
  await f.runner.run(claim);
  assert.ok(f.calls.includes('photo'));
  assert.ok(!f.calls.includes('photo-received'));
  assert.ok(!f.calls.includes('begin'));
});
test('preflight happens before the single durable write start and receipt', async () => {
  const f = fixture();
  await f.runner.run(claim);
  assert.ok(f.calls.indexOf('preflight') < f.calls.indexOf('begin'));
  assert.ok(f.calls.indexOf('begin') < f.calls.indexOf('provider'));
  assert.equal(f.calls.filter((x) => x === 'begin').length, 1);
  assert.deepEqual(f.results, [confirmed]);
  assert.equal(f.calls.at(-1), 'close');
});

test('concurrent write callbacks cannot request a second Begin while authorization is pending', async () => {
  const f = fixture({ concurrentBegin: true });
  await f.runner.run(claim);
  assert.equal(f.calls.filter((call) => call === 'begin').length, 1);
  assert.equal(f.calls.filter((call) => call === 'provider').length, 1);
  assert.deepEqual(f.results, [confirmed]);
});

test('passes the verified category navigation path to preparation before Begin', async () => {
  const f = fixture({ requireCategory: true });
  await f.runner.run(claim);
  assert.ok(f.calls.indexOf('category') < f.calls.indexOf('preflight'));
  assert.deepEqual(f.results, [confirmed]);
});

test('an unreadable category cache reports its cause before provider preparation or Begin', async () => {
  const f = fixture({ categoryThrows: true });
  await f.runner.run(claim);
  assert.deepEqual(f.results, [{ outcome: 'failed', errorCode: 'category_unavailable' }]);
  assert.ok(!f.calls.includes('preflight'));
  assert.ok(!f.calls.includes('begin'));
  assert.equal(f.results[0]?.outcome, 'failed');
});
test('a missing Begin acknowledgment prevents every provider write and may be tried again', async () => {
  const f = fixture({ beginLost: true });
  await f.runner.run(claim);
  assert.ok(!f.calls.includes('provider'));
  assert.deepEqual(f.results, [{ outcome: 'failed', errorCode: 'provider_unavailable' }]);
  assert.deepEqual(f.stages, ['begin']);
  assert.deepEqual(f.retries, [true]);
});
test('too little session time stops before Begin instead of risking an unclear publication', async () => {
  const absoluteExpiresAt = Date.parse(claim.scope.listingWrite!.absoluteExpiresAt);
  for (const [remainingMs, isStarted] of [
    [59_999, false],
    [60_000, true],
  ] as const) {
    const f = fixture({ now: () => absoluteExpiresAt - remainingMs });
    await f.runner.run(claim);
    assert.equal(f.calls.includes('begin'), isStarted);
    assert.equal(f.calls.includes('provider'), isStarted);
    if (!isStarted) {
      assert.deepEqual(f.stages, ['session_timeout']);
      assert.deepEqual(f.retries, [true]);
    }
  }
});
test('unavailable adapter fails without recording a write start', async () => {
  const f = fixture({ unsupported: true });
  await f.runner.run(claim);
  assert.ok(!f.calls.includes('begin'));
  assert.deepEqual(f.results, [{ outcome: 'failed', errorCode: 'unsupported' }]);
});
test('authorization failure prevents provider preparation and write', async () => {
  const f = fixture({ authorized: false });
  await f.runner.run(claim);
  assert.ok(!f.calls.includes('preflight'));
  assert.ok(!f.calls.includes('begin'));
});
test('technical failures before publishing may be retried, rejections and wrong details may not', async () => {
  for (const [step, isRetryable] of [
    ['photo_preview_timeout_url', true],
    ['photo_upload_network', true],
    ['photo_input_not_ready', true],
    ['save_button_blocked', true],
    ['brand_open_covered', true],
    ['photo_upload_rejected', false],
    ['photo_form_error', false],
    ['identity_login', false],
    ['brand_match', false],
  ] as const) {
    const f = fixture({ preflightError: new VintedListingReadError(step) });
    await f.runner.run(claim);
    assert.deepEqual(f.results, [{ outcome: 'failed', errorCode: 'provider_unavailable' }]);
    assert.deepEqual(f.retries, [isRetryable], step);
    assert.ok(!f.calls.includes('begin'));
  }
  const ended = fixture({
    preflightError: new MarketplaceBrowserSessionEndedError('interrupted', {
      listingReadStep: 'photo_preview_confirm',
      isSessionClosed: true,
    }),
  });
  await ended.runner.run(claim);
  assert.deepEqual(ended.stages, ['photo_preview_confirm']);
  assert.ok(!ended.calls.includes('close'));
});
test('provider exception after Begin is unknown, never retried and hides provider details', async () => {
  for (const [error, stage] of [
    [new VintedListingReadError('identity'), 'identity'],
    [new VintedListingReadError('photo_upload_network'), 'photo_upload_network'],
    [new Error('secret-provider-detail'), 'provider'],
  ] as const) {
    const f = fixture({ providerThrows: error });
    await f.runner.run(claim);
    assert.deepEqual(f.results, [
      { outcome: 'outcome_unknown', errorCode: 'provider_unavailable' },
    ]);
    assert.deepEqual(f.stages, [stage]);
    assert.deepEqual(f.retries, [false]);
  }
});

test('an ended session is named as a timeout, a withdrawn permission stays an authorization failure', async () => {
  const absoluteExpiresAt = Date.parse(claim.scope.listingWrite!.absoluteExpiresAt);
  for (const [now, stage] of [
    [absoluteExpiresAt, 'session_timeout'],
    [absoluteExpiresAt - 600_000, 'authorization'],
  ] as const) {
    const f = fixture({ readPhoto: true, revokeAfterPhoto: true, now: () => now });
    await f.runner.run(claim);
    assert.equal(f.results[0]?.outcome, 'failed');
    assert.deepEqual(f.stages, [stage]);
  }
});

test('preflight diagnostics contain only the fixed step and keep the failed write boundary', async () => {
  const output: string[] = [];
  const stderr = mock.method(process.stderr, 'write', (chunk: string | Uint8Array) => {
    output.push(String(chunk));
    return true;
  });
  try {
    for (const stage of [
      'size',
      'brand_open',
      'brand_options',
      'brand_parse',
      'brand_search',
      'brand_match',
      'brand_choice',
      'brand_selected',
      'package_options',
      'package_label',
      'package_parse',
      'package_match',
      'package_choice',
      ...vintedListingReadSteps.filter((stage) =>
        /^(?:size|condition|color|material)_|_close$/.test(stage),
      ),
    ] as const) {
      const diagnostic = fixture({ preflightError: new VintedListingReadError(stage) });
      await diagnostic.runner.run(claim);
      assert.deepEqual(diagnostic.results, [
        { outcome: 'failed', errorCode: 'provider_unavailable' },
      ]);
      // Der Schritt geht mit dem Ergebnis an die Datenbank und erscheint im Fehlerprotokoll.
      assert.deepEqual(diagnostic.stages, [stage]);
      assert.ok(!diagnostic.calls.includes('begin'));
      assert.deepEqual(
        output.map((line) => JSON.parse(line)),
        [{ event: 'marketplace_listing_preflight_failed', jobId: claim.jobId, stage }],
      );
      output.length = 0;
    }
    output.length = 0;
    const privateFailure = fixture({ preflightError: new Error('Private provider response 123') });
    await privateFailure.runner.run(claim);
    assert.deepEqual(
      output.map((line) => JSON.parse(line)),
      [{ event: 'marketplace_listing_preflight_failed', jobId: claim.jobId, stage: 'provider' }],
    );
    output.length = 0;
    const photoFailure = fixture({ readPhoto: true, photoThrows: true });
    await photoFailure.runner.run(claim);
    assert.deepEqual(
      output.map((line) => JSON.parse(line)),
      [
        {
          event: 'marketplace_listing_preflight_failed',
          jobId: claim.jobId,
          stage: 'photo_download',
        },
      ],
    );
    output.length = 0;
    const afterBegin = fixture({ providerThrows: new VintedListingReadError('photos') });
    await afterBegin.runner.run(claim);
    assert.deepEqual(afterBegin.results, [
      { outcome: 'outcome_unknown', errorCode: 'provider_unavailable' },
    ]);
    assert.deepEqual(
      output.map((line) => JSON.parse(line)),
      [{ event: 'marketplace_listing_write_failed', jobId: claim.jobId, stage: 'photos' }],
    );
    assert.deepEqual(afterBegin.stages, ['photos']);
    output.length = 0;
    for (const stage of ['finish', 'cleanup'] as const) {
      const recovery = fixture(stage === 'finish' ? { finishLost: true } : { stopLost: true });
      await assert.rejects(recovery.runner.run(claim), /Wiederherstellung/);
      assert.deepEqual(
        output.map((line) => JSON.parse(line)),
        [{ event: 'marketplace_listing_recovery_required', jobId: claim.jobId, stage }],
      );
      output.length = 0;
    }
  } finally {
    stderr.mock.restore();
  }
});
// Vorfall 17.12.2026: Ein sauber gescheiterter Browserstart darf nur den Inseratversuch
// beenden, nicht den ganzen Worker. Ungeklärte Starts und verlorene Belege eskalieren weiter.
test('a released browser start failure fails only the listing attempt', async () => {
  const stderr = mock.method(process.stderr, 'write', () => true);
  try {
    for (const mode of ['released', 'stop_uncertain', 'finish_lost'] as const) {
      const listing = fixture(mode === 'finish_lost' ? { finishLost: true } : {});
      let released = false;
      const broker = new MarketplaceBrowserSessionBroker({
        leases: {
          acquire: async (scope) => ({
            id: claim.scope.listingWrite?.sessionId ?? '',
            scope,
            expiresAt: Date.now() + 60000,
            active: true,
          }),
          assertActive: async () => !released,
          release: async () => {
            released = true;
          },
        },
        profiles: { resolve: async () => 'listing-profile' },
        recovery: { recover: async () => undefined },
        browsers: {
          open: async () => {
            if (mode === 'stop_uncertain') throw new CloudBrowserStopUncertainError();
            throw new Error('Chromium-Containerstart fehlgeschlagen');
          },
          stop: async () => undefined,
        },
      });
      const runner = new MarketplaceListingRunner(broker, listing.store, fixtureNow);
      if (mode === 'released') {
        await runner.run(claim);
        assert.equal(released, true);
        assert.deepEqual(listing.results, [
          { outcome: 'failed', errorCode: 'provider_unavailable' },
        ]);
        assert.deepEqual(listing.stages, ['browser']);
      } else {
        await assert.rejects(runner.run(claim), /Wiederherstellung/);
        assert.equal(released, mode === 'finish_lost');
      }
      assert.equal(listing.calls.includes('provider'), false);
      assert.equal(listing.calls.includes('preflight'), false);
    }
  } finally {
    stderr.mock.restore();
  }
});
test('wrong-account provider success never becomes a confirmed receipt', async () => {
  const f = fixture({ result: { ...confirmed, externalAccountId: '124' } });
  await f.runner.run(claim);
  assert.deepEqual(f.results, [
    { outcome: 'outcome_unknown', errorCode: 'provider_result_invalid' },
  ]);
});
test('lost receipt or physical stop requires recovery without a second write', async () => {
  for (const options of [{ finishLost: true }, { stopLost: true }]) {
    const f = fixture(options);
    await assert.rejects(f.runner.run(claim), /Wiederherstellung/);
    assert.equal(f.calls.filter((x) => x === 'provider').length, 1);
    assert.equal(f.calls.at(-1), 'close');
  }
});
test('mixed internal permissions are rejected before opening a browser', async () => {
  const f = fixture();
  await assert.rejects(
    f.runner.run({
      ...claim,
      scope: { ...claim.scope, negotiationWrite: { ...claim.scope.listingWrite!, jobId: 'other' } },
    }),
    /ungültig/,
  );
  assert.deepEqual(f.calls, []);
});

test('persists the exact creation receipt after failed readback without retrying publication', async () => {
  const receipt: MarketplaceListingResult = {
    outcome: 'outcome_unknown',
    errorCode: 'provider_unconfirmed_saved_form',
    externalId: '999',
    externalAccountId: '123',
  };
  const f = fixture({ result: receipt });
  await f.runner.run(claim);
  assert.deepEqual(f.results, [receipt]);
  assert.equal(f.calls.filter((call) => call === 'provider').length, 1);
  assert.equal(f.calls.filter((call) => call === 'begin').length, 1);
});

test('a confirmed listing without a recognized response logs the measured requests separately', async () => {
  const output: string[] = [];
  const stderr = mock.method(process.stderr, 'write', (chunk: string | Uint8Array) => {
    output.push(String(chunk));
    return true;
  });
  const saveDiagnostic = {
    confirmed: true as const,
    step: 'save_response_unrecognized',
    relist: true,
    clicked: true,
    response: 'none' as const,
    status: null,
    destination: 'profile' as const,
    invalidFields: null,
    writes: ['POST www/api/v2/listing_forms/:id/submissions 200'],
  };
  try {
    const f = fixture({ saveDiagnostic });
    await f.runner.run(claim);
    assert.equal(f.results[0]?.outcome, 'confirmed');
  } finally {
    stderr.mock.restore();
  }
  assert.deepEqual(
    output.map((line) => JSON.parse(line)),
    [{ event: 'marketplace_listing_save_unrecognized', jobId: claim.jobId, ...saveDiagnostic }],
  );
});

test('an unconfirmed save logs only the job and the fixed save diagnostic', async () => {
  const output: string[] = [];
  const stderr = mock.method(process.stderr, 'write', (chunk: string | Uint8Array) => {
    output.push(String(chunk));
    return true;
  });
  const saveDiagnostic = {
    step: 'save_response',
    relist: false,
    clicked: true,
    response: 'no_item_id' as const,
    status: 200,
    destination: 'other' as const,
    invalidFields: 0,
  };
  const result: MarketplaceListingResult = {
    outcome: 'outcome_unknown',
    errorCode: 'provider_unconfirmed_save_response',
  };
  try {
    const f = fixture({ saveDiagnostic, result });
    await f.runner.run(claim);
    assert.deepEqual(f.results, [result]);
    assert.deepEqual(f.stages, ['save_response']);
  } finally {
    stderr.mock.restore();
  }
  assert.deepEqual(
    output.map((line) => JSON.parse(line)),
    [{ event: 'marketplace_listing_save_unconfirmed', jobId: claim.jobId, ...saveDiagnostic }],
  );
});

const relistClaim: CloudListingClaim = {
  ...claim,
  snapshot: { ...claim.snapshot, relistExternalId: '23', relistStage: 'delete' },
};

test('a due relist deletes, records the proof and publishes within one attempt', async () => {
  for (const deletion of ['deleted', 'missing'] as const) {
    const f = fixture({ deletion });
    await f.runner.run(relistClaim);
    assert.deepEqual(
      f.calls.filter((call) => !['check', 'category', 'preflight'].includes(call)),
      [
        'open',
        'begin',
        ...(deletion === 'deleted' ? ['delete'] : []),
        'record',
        'begin',
        'provider',
        'finish',
        'close',
      ],
    );
    assert.deepEqual(f.results, [confirmed]);
  }
});

test('a postponed relist ends after the stored proof without another result', async () => {
  const f = fixture({ deletion: 'deleted', isPublishDue: false });
  await f.runner.run(relistClaim);
  assert.ok(f.calls.includes('record'));
  assert.ok(!f.calls.includes('provider'));
  assert.ok(!f.calls.includes('finish'));
  assert.equal(f.calls.at(-1), 'close');
});

test('an unconfirmed deletion is retried because a missing source proves it, only publishing can stay unknown', async () => {
  const unconfirmed = fixture({ deletion: 'unconfirmed' });
  await unconfirmed.runner.run(relistClaim);
  assert.deepEqual(unconfirmed.results, [
    { outcome: 'failed', errorCode: 'relisting_delete_verify_unconfirmed' },
  ]);
  assert.deepEqual(unconfirmed.stages, ['relisting_delete_verify']);
  assert.deepEqual(unconfirmed.retries, [true]);
  const publishing = fixture({ deletion: 'deleted', providerThrows: true });
  await publishing.runner.run(relistClaim);
  assert.equal(publishing.results[0]?.outcome, 'outcome_unknown');
  assert.deepEqual(publishing.retries, [false]);
});

test('an explicit rejection by Vinted releases the draft without an automatic retry', async () => {
  const result = { outcome: 'failed', errorCode: 'provider_rejected' } as const;
  const f = fixture({
    result,
    saveDiagnostic: {
      step: 'save_rejected',
      relist: false,
      clicked: true,
      response: 'rejected',
      status: 422,
      destination: 'other',
      invalidFields: 0,
    },
  });
  await f.runner.run(claim);
  assert.deepEqual(f.results, [result]);
  assert.deepEqual(f.stages, ['save_rejected']);
  assert.deepEqual(f.retries, [false]);
});

test('original photo diagnostics contain only the ordinal and fixed reason without changing lock states', async () => {
  const output: Record<string, unknown>[] = [];
  const stderr = mock.method(process.stderr, 'write', (chunk: string | Uint8Array) => {
    output.push(JSON.parse(String(chunk)));
    return true;
  });
  try {
    const error = new MarketplaceOriginalPhotoReadError('response_body_short');
    error.message = 'fixture private photo path';
    const f = fixture({ readPhoto: true, photoThrows: error });
    await f.runner.run(claim);
    assert.deepEqual(f.results, [{ outcome: 'failed', errorCode: 'provider_unavailable' }]);
    const photoEvents = output.filter(
      (event) => event.event === 'marketplace_listing_original_photo_failed',
    );
    assert.deepEqual(photoEvents, [
      {
        event: 'marketplace_listing_original_photo_failed',
        reason: 'response_body_short',
        ordinal: 1,
      },
    ]);
    assert.ok(!JSON.stringify(output).includes('fixture private photo path'));
  } finally {
    stderr.mock.restore();
  }
});

test('photo preview timeout classification distinguishes grid, missing tile, pending upload url and image render', () => {
  assert.equal(classifyVintedPhotoPreviewTimeout(null, 0), 'photo_preview_grid');
  assert.equal(
    classifyVintedPhotoPreviewTimeout({ valid: false, items: [] }, 0),
    'photo_preview_grid',
  );
  assert.equal(
    classifyVintedPhotoPreviewTimeout({ valid: true, items: [] }, 0),
    'photo_preview_timeout_empty',
  );
  assert.equal(
    classifyVintedPhotoPreviewTimeout(
      { valid: true, items: [{ index: 0, url: null, ready: true }] },
      0,
    ),
    'photo_preview_timeout_url',
  );
  assert.equal(
    classifyVintedPhotoPreviewTimeout(
      {
        valid: true,
        items: [{ index: 0, url: 'https://images1.vinted.net/t/photo.jpeg', ready: false }],
      },
      0,
    ),
    'photo_preview_timeout_render',
  );
});
