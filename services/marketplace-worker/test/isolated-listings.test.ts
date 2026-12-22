import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BrowserSessionCommands } from '../src/browser-session-commands.ts';
import { isolatedBrowserActions } from '../src/isolated-browser-actions.ts';
import type { BrowserInfo } from '../src/cloud-browser-contracts.ts';
import { listingClaimFixture } from './fixtures/marketplace-listing-claim.ts';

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
    submitListing: async (account, action, received, beforeWrite, authorize, loadPhoto, path) => {
      assert.equal(account, '123');
      assert.equal(action, 'publish');
      assert.deepEqual(received, snapshot);
      assert.deepEqual(path, [5]);
      await authorize();
      const photo = await loadPhoto(received.images[0]!.id);
      assert.deepEqual(photo.bytes, bytes);
      calls.push('photo');
      await beforeWrite();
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
  );
  assert.deepEqual(result, proof);
  assert.deepEqual(calls, ['load', 'photo', 'begin', 'write']);
  assert.equal(packets, 10);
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
      submitListing: async (_account, _action, received, beforeWrite, _authorize, loadPhoto) => {
        assert.deepEqual(received.photoOptions, snapshot.photoOptions);
        const photo = await loadPhoto(image.id);
        assert.deepEqual(photo.bytes, original);
        assert.deepEqual(
          mode === 'replacement' ? photo.backgroundReplacementBytes : photo.maskBytes,
          asset,
        );
        await beforeWrite();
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
    );
    assert.deepEqual(result, proof);
    assert.equal(begins, 1);
  }
});

test('lost or repeated Begin acknowledgment never grants another isolated listing write', async () => {
  for (const duplicate of [false, true]) {
    let begins = 0,
      writes = 0;
    const commands = new BrowserSessionCommands({
      version: () => 'fixture',
      submitListing: async (_account, _action, _snapshot, beforeWrite) => {
        await beforeWrite();
        if (duplicate) await beforeWrite();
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
        () => {
          begins++;
          return duplicate ? Promise.resolve() : Promise.reject(new Error('ACK fehlt'));
        },
        () => Promise.resolve(),
        () => Promise.reject(new Error('not used')),
        [5],
      ),
    );
    assert.equal(begins, 1);
    assert.equal(writes, 0);
  }
});

test('isolated result and original-photo events remain bound to the claimed action and account', async () => {
  for (const wrongAccount of [false, true]) {
    let loads = 0;
    const commands = new BrowserSessionCommands({
      version: () => 'fixture',
      submitListing: async (_account, _action, _snapshot, _beforeWrite, _authorize, loadPhoto) => {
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
      ),
    );
    assert.equal(loads, 0);
  }
});

test('photo payloads cannot acknowledge ordinary authority pauses and proof without Begin is rejected', async () => {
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
    /Originalfotoantwort/,
  );
  await commands.request({ action: 'cancel', id: start.id });
  const separate = new BrowserSessionCommands({
    version: () => 'fixture',
    submitListing: () => Promise.resolve(proof),
  });
  const browser = isolatedBrowserActions({ request: (input) => separate.request(input) });
  await assert.rejects(
    browser.submitListing!(
      '123',
      'publish',
      listingClaimFixture.snapshot,
      () => Promise.resolve(),
      () => Promise.resolve(),
      () => Promise.reject(),
      [5],
    ),
    /nicht gebunden/,
  );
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
      submitListing: async (_account, _action, _snapshot, beforeWrite) => {
        await beforeWrite();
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
      submitListing: async (_a, _b, _c, beforeWrite, _d, _e, _f, onSaveUnconfirmed) => {
        await beforeWrite();
        if (sent) onSaveUnconfirmed?.(sent as typeof valid);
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
      (diagnostic) => received.push(diagnostic),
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
    submitListing: async (_a, _b, _c, beforeWrite, _d, _e, _f, onSaveUnconfirmed) => {
      await beforeWrite();
      onSaveUnconfirmed?.({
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
    ),
    receipt,
  );
});
