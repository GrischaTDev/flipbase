import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BrowserSessionCommands } from '../src/browser-session-commands.ts';
import { isolatedBrowserActions } from '../src/isolated-browser-actions.ts';
import type { BrowserInfo, VintedListingSubmitReports } from '../src/cloud-browser-contracts.ts';
import { listingPhotoChunkBytes } from '../src/vinted-listing-photo-transfer.ts';
import { listingClaimFixture } from './fixtures/marketplace-listing-claim.ts';

const reports: VintedListingSubmitReports = {
  recordSourceDeletion: () => Promise.reject(new Error('not used')),
};
const proof = {
  outcome: 'confirmed' as const,
  action: 'publish' as const,
  externalId: '456',
  externalAccountId: '123',
  providerState: 'active' as const,
  verifiedAt: '2026-10-10T12:00:00.000Z',
};

test('isolated listing transport transfers originals beyond the message limit and waits for central Begin', async () => {
  const bytes = new Uint8Array(9 * 1024 * 1024 + 13).fill(31);
  const snapshot = {
    ...listingClaimFixture.snapshot,
    images: [{ ...listingClaimFixture.snapshot.images[0]!, byteSize: bytes.length }],
  };
  const calls: string[] = [];
  let revoked = false,
    packets = 0;
  const native: BrowserInfo = {
    version: () => 'fixture',
    submitListing: async (account, action, received, beginWrite, authorize, loadPhoto, path) => {
      assert.equal(account, '123');
      assert.equal(action, 'publish');
      assert.deepEqual(received, snapshot);
      assert.deepEqual(path, [5]);
      await authorize();
      const photo = await loadPhoto(received.images[0]!.id);
      assert.deepEqual(photo.bytes, bytes);
      calls.push('photo');
      await beginWrite();
      calls.push('write');
      revoked = true;
      return proof;
    },
  };
  const commands = new BrowserSessionCommands(native);
  const browser = isolatedBrowserActions({
    request: async (request) => {
      const wire = JSON.stringify(request);
      assert.ok(Buffer.byteLength(wire) < 2 * 1024 * 1024);
      assert.equal(wire.includes('service_role'), false);
      if (request.payload) {
        packets++;
        assert.equal(JSON.stringify(request.payload).includes('storagePath'), false);
      }
      return JSON.parse(JSON.stringify(await commands.request(JSON.parse(wire)))) as unknown;
    },
  });
  const result = await browser.submitListing!(
    '123',
    'publish',
    snapshot,
    () => {
      calls.push('begin');
      return Promise.resolve();
    },
    () => (revoked ? Promise.reject(new Error('revoked')) : Promise.resolve()),
    (id) => {
      calls.push('load');
      return Promise.resolve({ id, fileName: 'jacke.jpg', mimeType: 'image/jpeg', bytes });
    },
    [5],
    reports,
  );
  assert.deepEqual(result, proof);
  assert.deepEqual(calls, ['load', 'photo', 'begin', 'write']);
  assert.equal(packets, 10);
});

test('a revocation between photo chunks never hands a partial original to the browser', async () => {
  const bytes = new Uint8Array(listingPhotoChunkBytes + 17);
  const snapshot = {
    ...listingClaimFixture.snapshot,
    images: [{ ...listingClaimFixture.snapshot.images[0]!, byteSize: bytes.length }],
  };
  let isLoaded = false;
  let isReceived = false;
  const commands = new BrowserSessionCommands({
    version: () => 'fixture',
    submitListing: async (_account, _action, received, _beginWrite, _authorize, loadPhoto) => {
      await loadPhoto(received.images[0]!.id);
      isReceived = true;
      return proof;
    },
  });
  const browser = isolatedBrowserActions({ request: (input) => commands.request(input) });
  await assert.rejects(
    browser.submitListing!(
      '123',
      'publish',
      snapshot,
      () => Promise.resolve(),
      () => (isLoaded ? Promise.reject(new Error('revoked')) : Promise.resolve()),
      (id) => {
        isLoaded = true;
        return Promise.resolve({ id, fileName: 'jacke.jpg', mimeType: 'image/jpeg', bytes });
      },
      [5],
      reports,
    ),
    /revoked/,
  );
  assert.equal(isReceived, false);
});

test('isolated listing transport delivers the selected PNG asset alongside the unchanged original', async () => {
  const image = listingClaimFixture.snapshot.images[0]!;
  const assetId = '66666666-6666-4666-8666-666666666666';
  const original = new Uint8Array(image.byteSize).fill(31);
  const asset = new Uint8Array(2 * 1024 * 1024 + 17).fill(42);
  asset.set([137, 80, 78, 71, 13, 10, 26, 10]);

  for (const mode of ['replacement', 'mask'] as const) {
    const snapshot = {
      ...listingClaimFixture.snapshot,
      photoOptions: {
        resize: null,
        crops: {},
        ...(mode === 'replacement'
          ? { backgroundReplacements: { [image.id]: assetId } }
          : { backgroundCalm: { [image.id]: { maskId: assetId, strength: 60 } } }),
      },
    };
    let begins = 0;
    const commands = new BrowserSessionCommands({
      version: () => 'fixture',
      submitListing: async (_account, _action, received, beginWrite, _authorize, loadPhoto) => {
        assert.deepEqual(received.photoOptions, snapshot.photoOptions);
        const photo = await loadPhoto(image.id);
        assert.deepEqual(photo.bytes, original);
        assert.deepEqual(
          mode === 'replacement' ? photo.backgroundReplacementBytes : photo.maskBytes,
          asset,
        );
        await beginWrite();
        return proof;
      },
    });
    const browser = isolatedBrowserActions({
      request: (request) => commands.request(request),
    });
    const result = await browser.submitListing!(
      '123',
      'publish',
      snapshot,
      async () => {
        begins++;
      },
      async () => undefined,
      async () => ({
        id: image.id,
        fileName: image.fileName,
        mimeType: image.mimeType,
        bytes: original,
        ...(mode === 'replacement'
          ? { backgroundReplacementBytes: asset }
          : { maskBytes: asset, maskMimeType: 'image/png' as const }),
      }),
      [5],
      reports,
    );
    assert.deepEqual(result, proof);
    assert.equal(begins, 1);
  }
});

test('a refused write start stops the isolated adapter before its write', async () => {
  let writes = 0;
  const commands = new BrowserSessionCommands({
    version: () => 'fixture',
    submitListing: async (_account, _action, _snapshot, beginWrite) => {
      await beginWrite();
      writes++;
      return proof;
    },
  });
  const browser = isolatedBrowserActions({ request: (input) => commands.request(input) });
  await assert.rejects(
    browser.submitListing!(
      '123',
      'publish',
      listingClaimFixture.snapshot,
      () => Promise.reject(new Error('ACK fehlt')),
      () => Promise.resolve(),
      () => Promise.reject(new Error('not used')),
      [5],
      reports,
    ),
    /ACK fehlt/,
  );
  assert.equal(writes, 0);
});

test('the deletion receipt is stored even after a revocation and decides about publishing', async () => {
  const receipt = { externalId: '98765', verifiedAt: '2026-10-09T12:00:00.000Z' };
  for (const isPublishDue of [true, false]) {
    const received: unknown[] = [];
    let isRevoked = false;
    let answer: boolean | undefined;
    const postponed = {
      outcome: 'relisting_deleted' as const,
      externalAccountId: '123',
      ...receipt,
    };
    const commands = new BrowserSessionCommands({
      version: () => 'fixture',
      submitListing: async (_a, _b, _c, beginWrite, _d, _e, _f, { recordSourceDeletion }) => {
        await beginWrite();
        isRevoked = true;
        answer = await recordSourceDeletion(receipt);
        return answer ? proof : postponed;
      },
    });
    const browser = isolatedBrowserActions({ request: (input) => commands.request(input) });
    const result = await browser.submitListing!(
      '123',
      'publish',
      listingClaimFixture.snapshot,
      () => Promise.resolve(),
      () => (isRevoked ? Promise.reject(new Error('revoked')) : Promise.resolve()),
      () => Promise.reject(new Error('not used')),
      [5],
      {
        recordSourceDeletion: async (value) => {
          received.push(value);
          return isPublishDue;
        },
      },
    );
    assert.deepEqual(received, [receipt]);
    assert.equal(answer, isPublishDue);
    assert.deepEqual(result, isPublishDue ? proof : postponed);
  }
});

test('isolated result and original-photo events remain bound to the claimed action and account', async () => {
  for (const wrongAccount of [false, true]) {
    let loads = 0;
    const commands = new BrowserSessionCommands({
      version: () => 'fixture',
      submitListing: async (_account, _action, _snapshot, _beginWrite, _authorize, loadPhoto) => {
        if (!wrongAccount) await loadPhoto('999');
        return { ...proof, externalAccountId: '999' };
      },
    });
    const browser = isolatedBrowserActions({ request: (input) => commands.request(input) });
    await assert.rejects(
      browser.submitListing!(
        '123',
        'publish',
        listingClaimFixture.snapshot,
        () => Promise.resolve(),
        () => Promise.resolve(),
        () => {
          loads++;
          return Promise.reject(new Error('not used'));
        },
        [5],
        reports,
      ),
    );
    assert.equal(loads, 0);
  }
});

test('payloads cannot acknowledge ordinary authority pauses', async () => {
  const commands = new BrowserSessionCommands({
    version: () => 'fixture',
    submitListing: () => Promise.resolve(proof),
  });
  const start = (await commands.request({
    action: 'start',
    operation: {
      name: 'submitListing',
      arguments: ['123', 'publish', listingClaimFixture.snapshot, [5]],
    },
  })) as { id: string };
  const event = (await commands.request({ action: 'poll', id: start.id, sequence: 0 })) as {
    sequence: number;
  };
  await assert.rejects(
    commands.request({
      action: 'poll',
      id: start.id,
      sequence: event.sequence,
      payload: { data: 'AA==' },
    }),
    /Browserantwortdaten/,
  );
  await commands.request({ action: 'cancel', id: start.id });
});

test('isolated transport retains an unconfirmed creation receipt after Begin and rejects a foreign account', async () => {
  for (const account of ['123', '999']) {
    const receipt = {
      outcome: 'outcome_unknown' as const,
      errorCode: 'provider_unconfirmed_saved_form',
      externalId: '456',
      externalAccountId: account,
    };
    const commands = new BrowserSessionCommands({
      version: () => 'fixture',
      submitListing: async (_account, _action, _snapshot, beginWrite) => {
        await beginWrite();
        return receipt;
      },
    });
    const browser = isolatedBrowserActions({ request: (input) => commands.request(input) });
    const submitListing = browser.submitListing;
    assert.ok(submitListing);
    const result = submitListing(
      '123',
      'publish',
      listingClaimFixture.snapshot,
      () => Promise.resolve(),
      () => Promise.resolve(),
      () => Promise.reject(new Error('not used')),
      [5],
      reports,
    );
    if (account === '123') assert.deepEqual(await result, receipt);
    else await assert.rejects(result);
  }
});

test('isolated transport forwards only the fixed save diagnostic next to an unchanged result', async () => {
  const receipt = {
    outcome: 'outcome_unknown' as const,
    errorCode: 'provider_unconfirmed_save_response',
  };
  const valid = {
    step: 'save_response',
    relist: false,
    clicked: true,
    response: 'rejected' as const,
    status: 422,
    destination: 'other' as const,
    invalidFields: 2,
  };
  for (const [sent, expected] of [
    [valid, [valid]],
    [
      { ...valid, requested: true, lookup: 'unavailable' },
      [{ ...valid, requested: true, lookup: 'unavailable' }],
    ],
    [{ ...valid, requested: 'true' }, []],
    [{ ...valid, lookup: 'https://www.vinted.de' }, []],
    [{ ...valid, url: 'https://www.vinted.de/items/new' }, []],
    [{ ...valid, step: 'Speichern fehlgeschlagen' }, []],
    [{ ...valid, status: 1000 }, []],
    [undefined, []],
  ] as const) {
    const commands = new BrowserSessionCommands({
      version: () => 'fixture',
      submitListing: async (_a, _b, _c, beginWrite, _d, _e, _f, reports) => {
        await beginWrite();
        if (sent) reports.onSaveUnconfirmed?.(sent as typeof valid);
        return receipt;
      },
    });
    const browser = isolatedBrowserActions({ request: (input) => commands.request(input) });
    const received: unknown[] = [];
    const result = await browser.submitListing!(
      '123',
      'publish',
      listingClaimFixture.snapshot,
      () => Promise.resolve(),
      () => Promise.resolve(),
      () => Promise.reject(new Error('not used')),
      [5],
      { ...reports, onSaveUnconfirmed: (diagnostic) => received.push(diagnostic) },
    );
    assert.deepEqual(result, receipt);
    assert.deepEqual(received, expected, JSON.stringify(sent));
  }
});

test('a caller without a diagnostic callback still receives the unchanged result', async () => {
  const receipt = {
    outcome: 'outcome_unknown' as const,
    errorCode: 'provider_unconfirmed_save_response',
  };
  const commands = new BrowserSessionCommands({
    version: () => 'fixture',
    submitListing: async (_a, _b, _c, beginWrite, _d, _e, _f, reports) => {
      await beginWrite();
      reports.onSaveUnconfirmed?.({
        step: 'save_response',
        relist: true,
        clicked: false,
        response: 'none',
        status: null,
        destination: 'other',
        invalidFields: null,
      });
      return receipt;
    },
  });
  const browser = isolatedBrowserActions({ request: (input) => commands.request(input) });
  assert.deepEqual(
    await browser.submitListing!(
      '123',
      'publish',
      listingClaimFixture.snapshot,
      () => Promise.resolve(),
      () => Promise.resolve(),
      () => Promise.reject(new Error('not used')),
      [5],
      reports,
    ),
    receipt,
  );
});
