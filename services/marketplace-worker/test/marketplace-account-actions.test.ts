import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MarketplaceAccountActionRunner } from '../src/marketplace-account-action-runner.ts';
import { validateAccountActionPayload } from '../src/marketplace-account-action-payload.ts';
import {
  parseAccountActionClaim,
  SupabaseMarketplaceAccountActionStore,
} from '../src/supabase-marketplace-account-action-store.ts';
import { beforeVintedWrite } from '../src/vinted-write-authorization.ts';
import type { BrowserInfo } from '../src/cloud-browser-contracts.ts';
import { MarketplaceBrowserHttpApi } from '../src/marketplace-browser-http-api.ts';
import { BrowserSessionCommands } from '../src/browser-session-commands.ts';
import { isolatedBrowserActions, validateBrowserResult } from '../src/isolated-browser-actions.ts';
import { parseVintedProfileSaveResult } from '../src/vinted-profile-contracts.ts';
import { MarketplaceBrowserSessionEndedError } from '../src/marketplace-browser-session-broker.ts';
import { BrowserActionFailedError } from '../src/vinted-listing-read-error.ts';
import { listingCurrentContentFixture } from './fixtures/vinted-listing-current-content.ts';
import {
  accountActionFixture as fixture,
  connectionId,
  entryId,
  runnerId,
  sessionId,
  userId,
  workerId,
  workspaceId,
} from './fixtures/marketplace-account-action.ts';
import { VintedImportRequestError } from '../src/vinted-account-import-errors.ts';
import type {
  VintedAccountImport,
  VintedImportEntry,
} from '../src/vinted-account-import-contracts.ts';

for (const afterWrite of [false, true])
  test(`lost provider result retries only before durable write marker: ${afterWrite}`, async () => {
    const { claim, store, calls } = fixture('profile_edit_save', { about: 'Neu' });
    const order: string[] = [];
    const browser: BrowserInfo = {
      version: () => '',
      updateProfileAbout: async (_account, _about, authorize) => {
        if (afterWrite) await beforeVintedWrite(authorize);
        throw new Error('provider transport');
      },
    };
    const runner = new MarketplaceAccountActionRunner({
      url: 'https://db.example',
      serviceRoleKey: 'server',
      publishableKey: 'public',
      store,
      broker: {
        open: async () => sessionId,
        run: async (_scope, _id, operation) => operation(browser),
        close: async () => {
          order.push('stopped');
        },
        discardUnstartedAction: async () => undefined,
      },
    });
    await runner.run(claim);
    assert.deepEqual(order, ['stopped']);
    const names = calls.map((call) => call.name);
    assert.equal(names.includes('marketplace_account_action_retry'), !afterWrite);
    assert.equal(names.includes('marketplace_account_action_begin_write'), afterWrite);
    if (afterWrite) assert.equal(calls.at(-1)?.body.p_state, 'outcome_unknown');
  });
test('read action persists result after browser stop and never reserves a write', async () => {
  const { claim, store, calls } = fixture();
  let stopped = false;
  const original = store.finish.bind(store);
  store.finish = async (...args) => {
    assert.equal(stopped, true);
    return original(...args);
  };
  const runner = new MarketplaceAccountActionRunner({
    url: 'https://db.example',
    serviceRoleKey: 'server',
    publishableKey: 'public',
    store,
    broker: {
      open: async () => sessionId,
      run: async (_scope, _id, operation) =>
        operation({ version: () => '', readProfileAbout: async () => 'Hallo' }),
      close: async () => {
        stopped = true;
      },
      discardUnstartedAction: async () => undefined,
    },
  });
  await runner.run(claim);
  assert.deepEqual(calls.at(-1)?.body.p_result, { about: 'Hallo' });
  assert.equal(calls.at(-1)?.body.p_state, 'succeeded');
  assert.equal(
    calls.some((call) => call.name === 'marketplace_account_action_begin_write'),
    false,
  );
});
test('invalid saved payload cannot launch a browser or be retried', async () => {
  const { claim, store, calls } = fixture('price_save', {
    entryId,
    expectedPriceCents: 1,
    priceCents: -1,
  });
  let discarded = false;
  const runner = new MarketplaceAccountActionRunner({
    url: 'https://db.example',
    serviceRoleKey: 'server',
    publishableKey: 'public',
    store,
    broker: {
      open: async () => {
        throw new Error('must not launch');
      },
      run: async () => {
        throw new Error('must not run');
      },
      close: async () => {
        throw new Error('must not close');
      },
      discardUnstartedAction: async () => {
        discarded = true;
      },
    },
  });
  await runner.run(claim);
  assert.equal(discarded, true);
  assert.equal(calls.at(-1)?.body.p_error_code, 'invalid_payload');
  assert.equal(
    calls.some((call) => call.name === 'marketplace_account_action_retry'),
    false,
  );
});
test('nimmt gekürzte Altbeschreibungen mit ihrem vollständigen Vergleichstext an', () => {
  const fields = { title: 'Artikel', description: 'Kurz', price: '12' };
  const initialFields = { ...fields, description: 'x'.repeat(2400) };
  const intent = {
    base: null,
    fields,
    initialFields,
    extras: null,
    photos: null,
    categoryEdit: null,
  };
  assert.doesNotThrow(() =>
    validateAccountActionPayload('listing_edit_intent', { entryId, intent }),
  );
  assert.throws(() =>
    validateAccountActionPayload('listing_edit_intent', {
      entryId,
      intent: { ...intent, fields: initialFields },
    }),
  );
});
test('action claim is bound to worker, runner, session and server target', () => {
  const { claim } = fixture();
  assert.equal(claim.scope.userAccessToken, '');
  assert.equal(claim.scope.accountAction?.sessionId, sessionId);
  assert.throws(() =>
    parseAccountActionClaim(
      { workerId, workerEpoch: 1, runnerId: workspaceId },
      workerId,
      1,
      runnerId,
    ),
  );
  assert.throws(() =>
    validateAccountActionPayload('price_save', {
      entryId,
      expectedPriceCents: 1,
      priceCents: 2,
      token: 'secret',
    }),
  );
  assert.throws(() => validateAccountActionPayload('profile_cities_read', { query: 'a' }));
});
test('cloud HTTP accepts without browser work, preserves duplicate ID and reports hard queue limit', async () => {
  const { store } = fixture();
  let enqueues = 0;
  store.enqueue = async (_scope, id, kind, payload) => {
    enqueues++;
    assert.equal(id, entryId);
    assert.equal(kind, 'price_save');
    assert.equal(payload.priceCents, 200);
    return { action: { id: entryId, state: 'queued', version: 1 } };
  };
  const server = new MarketplaceBrowserHttpApi({
    users: { userId: async () => userId },
    accountActions: store,
    broker: {
      open: async () => {
        throw new Error('must not open');
      },
      run: async () => {
        throw new Error('must not run');
      },
      close: async () => undefined,
    },
  }).createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  try {
    const capability = await fetch(`http://127.0.0.1:${address.port}/marketplace-browser/healthz`);
    assert.equal((await capability.json()).accountActionsEnabled, true);
    for (let index = 0; index < 2; index++) {
      const response: Response = await fetch(
        `http://127.0.0.1:${address.port}/marketplace-browser/listings/price/save`,
        {
          method: 'POST',
          headers: { Authorization: 'Bearer fixture', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            workspaceId,
            connectionId,
            entryId,
            requestId: entryId,
            expectedPriceCents: 100,
            priceCents: 200,
          }),
        },
      );
      assert.equal(response.status, 202);
      assert.equal((await response.json()).action.id, entryId);
    }
    assert.equal(enqueues, 2);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test('isolated browser waits for durable before-write acknowledgement and never writes after rejection', async () => {
  let writes = 0,
    marks = 0;
  const commands = new BrowserSessionCommands({
    version: () => '',
    updateProfileAbout: async (_account, _about, authorize) => {
      await beforeVintedWrite(authorize);
      writes++;
      return 'confirmed';
    },
  });
  const browser = isolatedBrowserActions({ request: (input) => commands.request(input) });
  const authorized = Object.assign(async () => undefined, {
    beforeWrite: async () => {
      marks++;
    },
  });
  assert.equal(await browser.updateProfileAbout?.('123', 'Hallo', authorized), 'confirmed');
  assert.equal(marks, 1);
  assert.equal(writes, 1);
  const refused = Object.assign(async () => undefined, {
    beforeWrite: async () => {
      throw new Error('begin ack missing');
    },
  });
  await assert.rejects(browser.updateProfileAbout!('123', 'Zweiter', refused));
  assert.equal(writes, 1);
});

test('admits the listing editor payload for removing one photo and rejects oversized bodies', async () => {
  const { store } = fixture();
  const snapshot = listingCurrentContentFixture();
  const { aiPhoto: _schemaAiPhoto, ...schema } = snapshot.schema;
  const sizes = snapshot.schema.fields.find((field) => field.field === 'size')!;
  sizes.choices = Array.from({ length: 300 }, (_, index) => ({
    id: 1000 + index,
    label: 'Größe ' + index,
    selected: false,
    disabled: false,
    sizeGroupId: 31,
  }));
  const fields = {
    title: 'Meine Schuhe',
    description: 'Sehr gut erhalten.',
    price: '20.50',
    categoryId: String(snapshot.content.categoryId),
    accessory_department: '',
    brand: '254956',
    size: '607',
    condition: '2',
    package: '2',
    color: 'Blau · Gelb',
    material: 'Acryl',
  };
  const photos = { base: snapshot.photoUrls, desired: snapshot.photoUrls.slice(1) };
  const base = {
    content: snapshot.content,
    schema,
    photoUrls: snapshot.photoUrls,
  };
  const categoryId = 5;
  const categoryContent = { ...snapshot.content, categoryId, categoryLabel: 'Herren' };
  const categoryEdit = {
    ...base,
    content: { ...categoryContent, aiPhoto: false },
    schema: { ...snapshot.schema, categoryId },
  };
  const request = {
    workspaceId,
    connectionId,
    requestId: entryId,
    entryId,
    intent: {
      base,
      fields,
      initialFields: fields,
      categoryEdit: null,
      extras: null,
      photos,
    },
  };
  const body = JSON.stringify(request);
  assert.ok(Buffer.byteLength(body) > 16 * 1024);
  const admissions: unknown[] = [];
  const wakeAfterAdmissions: number[] = [];
  store.enqueue = async (_scope, id, kind, payload) => {
    assert.equal(kind, 'listing_edit_intent');
    admissions.push(payload);
    return { action: { id, state: 'queued', version: 1 } };
  };
  const server = new MarketplaceBrowserHttpApi({
    users: { userId: async () => userId },
    accountActions: store,
    wakeAccountActions: async () => {
      wakeAfterAdmissions.push(admissions.length);
      throw new Error('Der nächste geplante Abruf übernimmt');
    },
    broker: {
      open: async () => {
        throw new Error('Keine Browserarbeit bei der Annahme');
      },
      run: async () => {
        throw new Error('Keine Browserarbeit bei der Annahme');
      },
      close: async () => undefined,
    },
  }).createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}/marketplace-browser/listings/edit/intent`;
  const headers = { Authorization: 'Bearer fixture', 'Content-Type': 'application/json' };
  const sendIntent = (intent: unknown) =>
    fetch(url, { method: 'POST', headers, body: JSON.stringify({ ...request, intent }) });
  const categoryChange = {
    ...request.intent,
    base: {
      ...base,
      schema: { ...base.schema, aiPhoto: true },
      content: {
        ...base.content,
        aiPhoto: true,
        attributes: { ...base.content.attributes, flipbaseListingForm: '1' },
      },
    },
    categoryEdit,
    fields: { ...fields, categoryId: String(categoryId) },
  };
  try {
    assert.equal((await fetch(url, { method: 'POST', headers, body })).status, 202);
    assert.equal((await sendIntent(categoryChange)).status, 202);
    for (const content of [
      { ...categoryEdit.content, aiPhoto: 'false' },
      { ...categoryEdit.content, unexpected: true },
    ])
      assert.equal(
        (await sendIntent({ ...categoryChange, categoryEdit: { ...categoryEdit, content } }))
          .status,
        400,
      );
    assert.equal(
      (
        await sendIntent({
          ...categoryChange,
          base: { ...base, schema: { ...base.schema, aiPhoto: 'false' } },
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify({ padding: 'x'.repeat(1024 * 1024 + 4096) }),
        })
      ).status,
      413,
    );
    assert.deepEqual(wakeAfterAdmissions, [1, 2]);
    assert.deepEqual(admissions, [
      { entryId, intent: request.intent },
      {
        entryId,
        intent: {
          ...categoryChange,
          base,
          categoryEdit: {
            ...categoryEdit,
            content: categoryContent,
            schema: { ...schema, categoryId },
          },
        },
      },
    ]);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test('hard queue-limit rejection exposes one fixed German validation error', async () => {
  const store = new SupabaseMarketplaceAccountActionStore({
    url: 'https://db.example',
    serviceRoleKey: 'server',
    publishableKey: 'public',
    fetch: async () =>
      Response.json(
        {
          code: 'P0001',
          details: 'account_action_queue_full',
          message: 'untrusted private context',
        },
        { status: 400 },
      ),
  });
  await assert.rejects(
    store.enqueue(
      { workspaceId, connectionId, userId, userAccessToken: 'fixture' },
      entryId,
      'profile_edit_read',
      {},
    ),
    (error: unknown) =>
      error instanceof Error &&
      'code' in error &&
      error.code === 'account_action_queue_full' &&
      error.message.includes('50 Aktionen') &&
      !error.message.includes('private'),
  );
});

test('reconciliation cannot read an item from a different parent account', async () => {
  const { claim, store, calls } = fixture('outcome_reconcile', { actionId: entryId });
  claim.reconciliationContext = {
    actionId: entryId,
    kind: 'price_save',
    payload: { entryId, priceCents: 1000 },
    target: { ...claim.target, accountId: '999' },
  };
  let reads = 0;
  const runner = new MarketplaceAccountActionRunner({
    url: 'https://db.example',
    serviceRoleKey: 'server',
    publishableKey: 'public',
    store,
    broker: {
      open: async () => sessionId,
      run: async (_scope, _id, operation) =>
        operation({
          version: () => '',
          readListingContent: async () => {
            reads++;
            throw new Error('must not read another account');
          },
        }),
      close: async () => undefined,
      discardUnstartedAction: async () => undefined,
    },
  });
  await runner.run(claim);
  assert.equal(reads, 0);
  assert.equal(calls.at(-1)?.body.p_state, 'failed');
  assert.equal(calls.at(-1)?.body.p_error_code, 'authorization_revoked');
});

test('unknown deletion is reconciled by read only evidence without another delete', async () => {
  const { claim, store, calls } = fixture('outcome_reconcile', { actionId: entryId });
  claim.target = { accountId: '123', externalId: null, entryId: null, entryKind: null, body: null };
  claim.reconciliationContext = {
    target: { accountId: '123', externalId: '456', entryId, entryKind: 'publication', body: {} },
    actionId: entryId,
    kind: 'listing_delete',
    payload: { entryId },
  };
  let reads = 0;
  let removals = 0;
  const runner = new MarketplaceAccountActionRunner({
    url: 'https://db.example',
    serviceRoleKey: 'server',
    publishableKey: 'public',
    store,
    fetch: async (input, init) => {
      assert.equal(new URL(String(input)).pathname, '/rest/v1/marketplace_account_entries');
      assert.equal(init?.method, 'DELETE');
      removals++;
      return new Response(null, { status: 204 });
    },
    broker: {
      open: async () => sessionId,
      run: async (_scope, _id, operation) =>
        operation({
          version: () => '',
          readListingPresence: async () => {
            reads++;
            return 'absent';
          },
          deleteListing: async () => {
            throw new Error('must never delete again');
          },
        }),
      close: async () => undefined,
      discardUnstartedAction: async () => undefined,
    },
  });
  await runner.run(claim);
  assert.equal(reads, 1);
  assert.equal(removals, 1);
  assert.equal((calls.at(-1)?.body.p_result as Record<string, unknown>).resolution, 'succeeded');
  assert.deepEqual((calls.at(-1)?.body.p_result as Record<string, unknown>).providerResult, {
    status: 'confirmed',
  });
  assert.equal(
    calls.some((call) => call.name === 'marketplace_account_action_begin_write'),
    false,
  );
});

for (const { status, photoOnly } of [
  { status: 'confirmed', photoOnly: true },
  { status: 'unconfirmed', photoOnly: true },
  { status: 'confirmed', photoOnly: false },
] as const)
  test(`photo removal updates the listing cache only after Vinted confirmation: ${status}, photoOnly=${photoOnly}`, async () => {
    const current = { ...listingCurrentContentFixture(), externalId: '456' };
    const base = { ...current, content: { ...current.content, aiPhoto: false } };
    const photos = { base: base.photoUrls, desired: base.photoUrls.slice(1) };
    const fields = {
      title: base.content.title,
      description: base.content.description,
      price: '20,50',
      categoryId: String(base.content.categoryId),
      brand: '254956',
      size: '607',
      condition: '2',
      package: '2',
      color: 'Blau · Gelb',
      material: 'Acryl',
    };
    const { claim, store, calls } = fixture('listing_edit_intent', {
      entryId,
      intent: {
        base,
        fields: photoOnly ? fields : { ...fields, title: 'Neuer Titel' },
        initialFields: fields,
        categoryEdit: null,
        extras: null,
        photos,
      },
    });
    const persisted: Record<string, unknown>[] = [];
    const runner = new MarketplaceAccountActionRunner({
      url: 'https://db.example',
      serviceRoleKey: 'server',
      publishableKey: 'public',
      store,
      fetch: async (_input, init) => {
        persisted.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return Response.json(true);
      },
      broker: {
        open: async () => sessionId,
        run: async (_scope, _id, operation) =>
          operation({
            version: () => '',
            readListingContent: async () => {
              assert.equal(photoOnly, false);
              return current;
            },
            updateListingPhotos: async (_account, _item, base, arrangement, authorize) => {
              assert.equal(photoOnly, true);
              assert.equal(Object.hasOwn(base, 'aiPhoto'), false);
              assert.deepEqual(arrangement, photos);
              await beforeVintedWrite(authorize);
              return status === 'confirmed'
                ? { status, content: { ...current.content, title: 'Bei Vinted geändert' } }
                : { status };
            },
            updateListingContent: async (
              _account,
              _item,
              _base,
              desired,
              authorize,
              arrangement,
            ) => {
              assert.equal(photoOnly, false);
              assert.equal(Object.hasOwn(desired, 'aiPhoto'), false);
              assert.equal(desired.title, 'Neuer Titel');
              assert.deepEqual(arrangement, photos);
              await beforeVintedWrite(authorize);
              return status;
            },
          }),
        close: async () => undefined,
        discardUnstartedAction: async () => undefined,
      },
    });
    await runner.run(claim);
    assert.equal(
      calls.at(-1)?.body.p_state,
      status === 'confirmed' ? 'succeeded' : 'outcome_unknown',
    );
    assert.equal(persisted.length, status === 'confirmed' ? 1 : 0);
    if (status === 'confirmed') {
      assert.deepEqual(persisted[0]?.p_photo_urls, photos.desired);
      assert.equal(
        (persisted[0]?.p_content as { title: string }).title,
        photoOnly ? 'Bei Vinted geändert' : 'Neuer Titel',
      );
    }
  });

for (const kind of [
  'price_save',
  'listing_content_save',
  'listing_edit_intent',
  'profile_edit_save',
  'profile_details_save',
])
  test(`confirmed reconciliation refreshes the account cache without provider writes: ${kind}`, async () => {
    const { claim, store, calls } = fixture('outcome_reconcile', { actionId: entryId });
    claim.target = {
      accountId: '123',
      externalId: null,
      entryId: null,
      entryKind: null,
      body: null,
    };
    const current = { ...listingCurrentContentFixture(), externalId: '456' };
    const photos = { base: current.photoUrls, desired: current.photoUrls.slice(1) };
    const confirmedPhotoUrls = photos.desired.map(
      (url) => url.replace('/t/', '/tc/').replace('/800x600/', '/f800/') + '?s=' + 'b'.repeat(40),
    );
    const photoEdit = kind === 'listing_content_save' || kind === 'listing_edit_intent';
    const fields = {
      title: current.content.title,
      description: current.content.description,
      price: '20,50',
      brand: '254956',
      size: '607',
      condition: '2',
      package: '2',
      color: 'Blau · Gelb',
      material: 'Acryl',
    };
    const profile = {
      about: 'Neu',
      city: 'Berlin',
      showCity: true,
      language: 'de-DE',
      country: 'Deutschland',
      imageUrl: null,
      languages: [{ id: 'de-DE', label: 'Deutsch' }],
      canUploadPhoto: true,
    };
    const payloads: Record<string, Record<string, unknown>> = {
      price_save: { entryId, priceCents: current.content.priceCents },
      listing_content_save: { entryId, content: current.content, photos },
      listing_edit_intent: {
        entryId,
        intent: {
          base: {
            content: { ...current.content, aiPhoto: false },
            photoUrls: current.photoUrls,
            schema: current.schema,
          },
          fields,
          initialFields: fields,
          categoryEdit: null,
          extras: null,
          photos,
        },
      },
      profile_edit_save: { about: 'Neu' },
      profile_details_save: {
        changes: {
          about: profile.about,
          city: profile.city,
          showCity: profile.showCity,
          language: profile.language,
        },
      },
    };
    claim.reconciliationContext = {
      target: { accountId: '123', externalId: '456', entryId, entryKind: 'publication', body: {} },
      actionId: entryId,
      kind,
      payload: payloads[kind],
    };
    const persisted: Record<string, unknown>[] = [];
    const runner = new MarketplaceAccountActionRunner({
      url: 'https://db.example',
      serviceRoleKey: 'server',
      publishableKey: 'public',
      store,
      fetch: async (_input, init) => {
        if (!init?.method)
          return Response.json([{ body: { foreign: 42 }, observed_at: '2026-01-01T00:00:00Z' }]);
        persisted.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return Response.json(init.method === 'PATCH' ? [{}] : true);
      },
      broker: {
        open: async () => sessionId,
        run: async (_scope, _id, operation) =>
          operation({
            version: () => '',
            readListingContent: async (account, external) => {
              assert.equal(account, '123');
              assert.equal(external, '456');
              return photoEdit ? { ...current, photoUrls: confirmedPhotoUrls } : current;
            },
            readProfileAbout: async () => 'Neu',
            readProfileDetails: async () => profile,
          }),
        close: async () => undefined,
        discardUnstartedAction: async () => undefined,
      },
    });
    await runner.run(claim);
    assert.equal(persisted.length, 1);
    assert.deepEqual(persisted[0]?.p_photo_urls, photoEdit ? confirmedPhotoUrls : undefined);
    assert.equal((calls.at(-1)?.body.p_result as Record<string, unknown>).resolution, 'succeeded');
    const replay = (calls.at(-1)?.body.p_result as Record<string, unknown>)
      .providerResult as Record<string, unknown>;
    assert.equal(replay.status, 'confirmed');
    if (kind === 'price_save')
      assert.deepEqual(validateBrowserResult('updateListingPrice', replay), {
        status: 'confirmed',
        fields: {
          title: current.content.title,
          description: current.content.description,
          price: String(current.content.priceCents / 100),
        },
      });
    if (kind === 'profile_details_save')
      assert.deepEqual(parseVintedProfileSaveResult(replay), { status: 'confirmed', profile });
    assert.equal(
      calls.some((call) => call.name === 'marketplace_account_action_begin_write'),
      false,
    );
    if (kind === 'profile_details_save')
      assert.equal((persisted[0]?.body as Record<string, unknown>).foreign, 42);
    else assert.equal(persisted[0]?.p_connection_id, connectionId);
  });

test('failed cache repair never discards read-only provider confirmation or repeats a write', async () => {
  const { claim, store, calls } = fixture('outcome_reconcile', { actionId: entryId });
  claim.target = { accountId: '123', externalId: null, entryId: null, entryKind: null, body: null };
  claim.reconciliationContext = {
    target: { accountId: '123', externalId: '456', entryId, entryKind: 'publication', body: {} },
    actionId: entryId,
    kind: 'profile_edit_save',
    payload: { about: 'Neu' },
  };
  const runner = new MarketplaceAccountActionRunner({
    url: 'https://db.example',
    serviceRoleKey: 'server',
    publishableKey: 'public',
    store,
    fetch: async () => new Response(null, { status: 503 }),
    broker: {
      open: async () => sessionId,
      run: async (_scope, _id, operation) =>
        operation({ version: () => '', readProfileAbout: async () => 'Neu' }),
      close: async () => undefined,
      discardUnstartedAction: async () => undefined,
    },
  });
  await runner.run(claim);
  const result = calls.at(-1)?.body.p_result as Record<string, unknown>;
  assert.equal(result.resolution, 'succeeded');
  assert.equal(result.cache, 'pending');
  assert.deepEqual(result.providerResult, { status: 'confirmed', cache: 'pending' });
  assert.equal(calls.at(-1)?.body.p_state, 'succeeded');
});

test('a still-present listing yields a replayable failed delete without another delete click', async () => {
  const { claim, store, calls } = fixture('outcome_reconcile', { actionId: entryId });
  claim.target = { accountId: '123', externalId: null, entryId: null, entryKind: null, body: null };
  claim.reconciliationContext = {
    target: { accountId: '123', externalId: '456', entryId, entryKind: 'publication', body: {} },
    actionId: entryId,
    kind: 'listing_delete',
    payload: { entryId },
  };
  const runner = new MarketplaceAccountActionRunner({
    url: 'https://db.example',
    serviceRoleKey: 'server',
    publishableKey: 'public',
    store,
    fetch: async () => {
      throw new Error('must not delete the cache of an existing listing');
    },
    broker: {
      open: async () => sessionId,
      run: async (_scope, _id, operation) =>
        operation({
          version: () => '',
          readListingPresence: async () => 'present',
          deleteListing: async () => {
            throw new Error('must not delete again');
          },
        }),
      close: async () => undefined,
      discardUnstartedAction: async () => undefined,
    },
  });
  await runner.run(claim);
  const result = calls.at(-1)?.body.p_result as Record<string, unknown>;
  assert.equal(result.resolution, 'failed');
  assert.deepEqual(result.providerResult, { status: 'failed' });
  assert.equal(
    calls.some((call) => call.name === 'marketplace_account_action_begin_write'),
    false,
  );
});

for (const [label, currentCents, resolution] of [
  ['the unchanged original price proves an unsaved price change', 1000, 'failed'],
  ['a third price leaves the price change unresolved', 1100, null],
] as const)
  test(`price reconciliation without another write: ${label}`, async () => {
    const { claim, store, calls } = fixture('outcome_reconcile', { actionId: entryId });
    claim.target = {
      accountId: '123',
      externalId: null,
      entryId: null,
      entryKind: null,
      body: null,
    };
    claim.reconciliationContext = {
      target: { accountId: '123', externalId: '456', entryId, entryKind: 'publication', body: {} },
      actionId: entryId,
      kind: 'price_save',
      payload: { entryId, expectedPriceCents: 1000, priceCents: 1200 },
    };
    const current = listingCurrentContentFixture();
    current.content = { ...current.content, priceCents: currentCents };
    const runner = new MarketplaceAccountActionRunner({
      url: 'https://db.example',
      serviceRoleKey: 'server',
      publishableKey: 'public',
      store,
      fetch: async () => {
        throw new Error('an unconfirmed price must not refresh the cache');
      },
      broker: {
        open: async () => sessionId,
        run: async (_scope, _id, operation) =>
          operation({
            version: () => '',
            readListingContent: async () => current,
            updateListingPrice: async () => {
              throw new Error('must not save the price again');
            },
          }),
        close: async () => undefined,
        discardUnstartedAction: async () => undefined,
      },
    });
    await runner.run(claim);
    const result = calls.at(-1)?.body.p_result as Record<string, unknown>;
    assert.equal(result.resolution, resolution);
    if (resolution === 'failed') assert.deepEqual(result.providerResult, { status: 'failed' });
    else assert.equal(result.providerResult, undefined);
    assert.equal(
      calls.some((call) => call.name === 'marketplace_account_action_begin_write'),
      false,
    );
  });

test('unconfirmed price results keep only a fixed reason through the isolated browser boundary', () => {
  assert.deepEqual(
    validateBrowserResult('updateListingPrice', { status: 'unconfirmed', reason: 'price_pending' }),
    {
      status: 'unconfirmed',
      reason: 'price_pending',
    },
  );
  assert.deepEqual(validateBrowserResult('updateListingPrice', { status: 'unconfirmed' }), {
    status: 'unconfirmed',
  });
  assert.throws(() =>
    validateBrowserResult('updateListingPrice', { status: 'unconfirmed', reason: 'Preis 12,00 €' }),
  );
  assert.throws(() =>
    validateBrowserResult('updateListingPrice', {
      status: 'confirmed',
      reason: 'price_pending',
      fields: { title: 'A', description: 'B', price: '12,00' },
    }),
  );
});

test('matching profile text cannot confirm an unverified profile photo or fabricate a replay result', async () => {
  const { claim, store, calls } = fixture('outcome_reconcile', { actionId: entryId });
  claim.target = { accountId: '123', externalId: null, entryId: null, entryKind: null, body: null };
  const profile = {
    about: 'Neu',
    city: 'Berlin',
    showCity: true,
    language: 'de-DE',
    country: 'Deutschland',
    imageUrl: null,
    languages: [{ id: 'de-DE', label: 'Deutsch' }],
    canUploadPhoto: true,
  };
  claim.reconciliationContext = {
    target: { accountId: '123', externalId: '456', entryId, entryKind: 'publication', body: {} },
    actionId: entryId,
    kind: 'profile_details_save',
    payload: {
      changes: {
        about: profile.about,
        city: profile.city,
        showCity: profile.showCity,
        language: profile.language,
        photo: {
          mimeType: 'image/jpeg',
          base64: Buffer.from([255, 216, 255, 0, 255, 217]).toString('base64'),
        },
      },
    },
  };
  const runner = new MarketplaceAccountActionRunner({
    url: 'https://db.example',
    serviceRoleKey: 'server',
    publishableKey: 'public',
    store,
    fetch: async () => {
      throw new Error('unconfirmed profile must not be cached as completed');
    },
    broker: {
      open: async () => sessionId,
      run: async (_scope, _id, operation) =>
        operation({ version: () => '', readProfileDetails: async () => profile }),
      close: async () => undefined,
      discardUnstartedAction: async () => undefined,
    },
  });
  await runner.run(claim);
  const result = calls.at(-1)?.body.p_result as Record<string, unknown>;
  assert.equal(result.resolution, null);
  assert.equal('providerResult' in result, false);
  assert.equal(
    calls.some((call) => call.name === 'marketplace_account_action_begin_write'),
    false,
  );
});

test('confirmed broker cleanup after an action error does not stop the whole worker or close twice', async () => {
  const { claim, store, calls } = fixture();
  const runner = new MarketplaceAccountActionRunner({
    url: 'https://db.example',
    serviceRoleKey: 'server',
    publishableKey: 'public',
    store,
    broker: {
      open: async () => sessionId,
      run: async () => {
        throw new MarketplaceBrowserSessionEndedError('interrupted', { isSessionClosed: true });
      },
      close: async () => {
        throw new Error('must not close an already released session');
      },
      discardUnstartedAction: async () => undefined,
    },
  });
  await runner.run(claim);
  assert.equal(calls.at(-1)?.name, 'marketplace_account_action_retry');
});

test('lost initial begin acknowledgement cannot perform a provider write and is only retried by the database', async () => {
  const { claim, store, calls } = fixture('profile_edit_save', { about: 'Neu' });
  let writes = 0;
  store.begin = async () => {
    throw new Error('lost begin ACK');
  };
  const runner = new MarketplaceAccountActionRunner({
    url: 'https://db.example',
    serviceRoleKey: 'server',
    publishableKey: 'public',
    store,
    broker: {
      open: async () => sessionId,
      run: async (_scope, _id, operation) =>
        operation({
          version: () => '',
          updateProfileAbout: async (_account, _about, authorize) => {
            await beforeVintedWrite(authorize);
            writes++;
            return 'confirmed';
          },
        }),
      close: async () => undefined,
      discardUnstartedAction: async () => undefined,
    },
  });
  await runner.run(claim);
  assert.equal(writes, 0);
  assert.equal(calls.at(-1)?.name, 'marketplace_account_action_retry');
  assert.equal(calls.at(-1)?.body.p_error_code, 'begin_unconfirmed');
});

test('already confirmed target price completes as a no-op without pretending to have written', async () => {
  const { claim, store, calls } = fixture('price_save', {
    entryId,
    expectedPriceCents: 100,
    priceCents: 100,
  });
  const runner = new MarketplaceAccountActionRunner({
    url: 'https://db.example',
    serviceRoleKey: 'server',
    publishableKey: 'public',
    store,
    fetch: async () => Response.json(true),
    broker: {
      open: async () => sessionId,
      run: async (_scope, _id, operation) =>
        operation({
          version: () => '',
          updateListingPrice: async () => ({
            status: 'confirmed',
            fields: { title: 'Artikel', description: 'Beschreibung', price: '1,00' },
          }),
        }),
      close: async () => undefined,
      discardUnstartedAction: async () => undefined,
    },
  });
  await runner.run(claim);
  assert.equal(
    calls.some((call) => call.name === 'marketplace_account_action_begin_write'),
    false,
  );
  assert.equal(calls.at(-1)?.body.p_state, 'succeeded');
  assert.equal((calls.at(-1)?.body.p_result as Record<string, unknown>).noWriteNeeded, true);
});
function conversationReadRunner(
  store: SupabaseMarketplaceAccountActionStore,
  importAccount: NonNullable<BrowserInfo['importAccount']>,
) {
  const written: VintedAccountImport[] = [];
  const runner = new MarketplaceAccountActionRunner({
    url: 'https://db.example',
    serviceRoleKey: 'server',
    publishableKey: 'public',
    store,
    broker: {
      open: async () => sessionId,
      run: async (_scope, _id, operation) => operation({ version: () => '', importAccount }),
      close: async () => undefined,
      discardUnstartedAction: async () => undefined,
    },
  });
  Reflect.set(Reflect.get(runner, 'stores') as object, 'imports', {
    conversationVersions: async () => [],
    write: async (_scope: unknown, _session: string, snapshot: VintedAccountImport) => {
      written.push(snapshot);
      return { profile: 1, publication: 0, conversation: 1, message: 1, sale: 0 };
    },
  });
  return { runner, written };
}
test('conversation read stores the requested conversation and its verified sale in a partial snapshot', async () => {
  const { claim, store, calls } = fixture('conversations_read', { conversationId: entryId });
  const observedAt = new Date().toISOString();
  const entry = (
    kind: VintedImportEntry['kind'],
    externalId: string,
    extra: Partial<VintedImportEntry> = {},
  ): VintedImportEntry => ({
    kind,
    externalId,
    sortAt: observedAt,
    body: {},
    ...extra,
  });
  const { runner, written } = conversationReadRunner(
    store,
    async (): Promise<VintedAccountImport> => ({
      identity: { id: '123', username: 'konto' },
      observedAt,
      entries: [
        entry('profile', '123'),
        entry('conversation', '456', {
          body: {
            detailCheckedAt: observedAt,
            saleTrackingVersion: 3,
            saleTransactionId: '555',
            saleSellerId: '123',
          },
        }),
        entry('conversation', '789'),
        entry('message', '4561', { parentExternalId: '456' }),
        entry('message', '7891', { parentExternalId: '789' }),
        entry('sale', '555', { body: { externalConversationId: '456', sellerId: '123' } }),
        entry('sale', '556', { body: { externalConversationId: '456', sellerId: '123' } }),
        entry('sale', '557', { body: { externalConversationId: '789', sellerId: '123' } }),
        entry('sale', '999'),
      ],
      areas: {
        profile: { status: 'complete' },
        publications: { status: 'partial' },
        conversations: { status: 'complete' },
        messages: { status: 'partial' },
        sales: { status: 'partial' },
        feedback: { status: 'partial' },
      },
      rejectedSaleIds: ['999'],
      inboxEvents: {
        version: 1,
        observedAt,
        events: [],
        complete: true,
        coveredConversationIds: ['456', '789'],
      },
    }),
  );
  await runner.run(claim);
  assert.equal(calls.at(-1)?.body.p_state, 'succeeded');
  assert.equal(written.length, 1);
  const snapshot = written[0]!;
  assert.deepEqual(
    snapshot.entries.map((item) => `${item.kind}:${item.externalId}`),
    ['profile:123', 'conversation:456', 'message:4561', 'sale:555'],
  );
  assert.equal(snapshot.areas.conversations.status, 'partial');
  assert.equal(snapshot.rejectedSaleIds, undefined);
  assert.equal(snapshot.inboxEvents?.complete, false);
  assert.deepEqual(snapshot.inboxEvents?.coveredConversationIds, ['456']);
});
test('a provider failure after browser start is retried as provider_failed, not browser_unavailable', async () => {
  const { claim, store, calls } = fixture('conversations_read', { conversationId: entryId });
  const { runner } = conversationReadRunner(store, async () => {
    throw new Error('Gespräch nicht bestätigt');
  });
  await runner.run(claim);
  const retry = calls.find((call) => call.name === 'marketplace_account_action_retry');
  assert.equal(retry?.body.p_error_code, 'provider_failed');
});

test('a browser action failure wrapped by broker session cleanup still reports provider_failed and logs its safe detail', async () => {
  const { claim, store, calls } = fixture('price_save', {
    entryId,
    expectedPriceCents: 5999,
    priceCents: 5699,
  });
  let closedTwice = false;
  const runner = new MarketplaceAccountActionRunner({
    url: 'https://db.example',
    serviceRoleKey: 'server',
    publishableKey: 'public',
    store,
    broker: {
      open: async () => sessionId,
      run: async (_scope, _id, operation) => {
        try {
          return await operation({
            version: () => '',
            updateListingPrice: async () => {
              throw new BrowserActionFailedError('Error: Speichern abgebrochen bei lesen');
            },
          });
        } catch {
          throw new MarketplaceBrowserSessionEndedError('interrupted', { isSessionClosed: true });
        }
      },
      close: async () => {
        closedTwice = true;
      },
      discardUnstartedAction: async () => undefined,
    },
  });
  const logged: string[] = [];
  const originalWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array) => {
    logged.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
    return true;
  }) as typeof process.stdout.write;
  try {
    await runner.run(claim);
  } finally {
    process.stdout.write = originalWrite;
  }
  assert.equal(closedTwice, false);
  const retry = calls.find((call) => call.name === 'marketplace_account_action_retry');
  assert.equal(retry?.body.p_error_code, 'provider_failed');
  const event = logged
    .map((line) => {
      try {
        return JSON.parse(line.trim()) as Record<string, unknown>;
      } catch {
        return null;
      }
    })
    .find((entry) => entry?.event === 'marketplace_account_action_failed');
  assert.equal(event?.errorCode, 'provider_failed');
  assert.equal(event?.detail, 'Error: Speichern abgebrochen bei lesen');
});

test('sold listing source read uses the item in the sale and never writes its historic entry', async () => {
  const { claim, store, calls } = fixture('listing_content_read', { entryId, saleItemId: '789' });
  claim.target.externalId = '456';
  claim.target.entryKind = 'sale';
  claim.target.body = { itemIds: ['789'], sellerId: '123' };
  const source = {
    externalAccountId: '123',
    externalId: '789',
    title: 'Schuhe',
    description: 'Vollständig',
    priceCents: 2000,
    currency: 'EUR',
    photoReferences: ['https://images1.vinted.net/one.jpg'],
    attributeHints: { category_id: '1453', category: 'Laufschuhe' },
  };
  const runner = new MarketplaceAccountActionRunner({
    url: 'https://db.example',
    serviceRoleKey: 'server',
    publishableKey: 'public',
    store,
    fetch: async () => {
      throw new Error('historic entry must not change');
    },
    broker: {
      open: async () => sessionId,
      run: async (_scope, _id, operation) =>
        operation({
          version: () => '',
          readSoldListingSource: async (account, item, authorize, transactionId) => {
            assert.equal(account, '123');
            assert.equal(item, '789');
            assert.equal(transactionId, '456');
            await authorize();
            return source;
          },
        }),
      close: async () => undefined,
      discardUnstartedAction: async () => undefined,
    },
  });
  await runner.run(claim);
  assert.equal(calls.at(-1)?.body.p_state, 'succeeded');
  assert.deepEqual(calls.at(-1)?.body.p_result, { source });
  assert.equal(
    calls.some((call) => call.name === 'marketplace_account_action_begin_write'),
    false,
  );
  for (const saleItemId of [null, 789, '', '../789'])
    assert.throws(() =>
      validateAccountActionPayload('listing_content_read', { entryId, saleItemId }),
    );
  assert.throws(() =>
    validateAccountActionPayload('listing_content_save', { entryId, saleItemId: '789' }),
  );
});

const measuredShape = {
  method: 'PUT',
  path: '/api/v2/item_upload/items/:id',
  contentType: 'json',
  fields: ['item:object', 'item.price:object', 'item.price.amount:string'],
  status: 200,
};

test('gemessener Anfrageaufbau kommt ins Worker-Protokoll, nicht ins gespeicherte Ergebnis', async () => {
  const { claim, store, calls } = fixture('price_save', {
    entryId,
    expectedPriceCents: 100,
    priceCents: 100,
  });
  const runner = new MarketplaceAccountActionRunner({
    url: 'https://db.example',
    serviceRoleKey: 'server',
    publishableKey: 'public',
    store,
    fetch: async () => Response.json(true),
    broker: {
      open: async () => sessionId,
      run: async (_scope, _id, operation) =>
        operation({
          version: () => '',
          updateListingPrice: async () => ({
            status: 'confirmed',
            fields: { title: 'Artikel', description: 'Beschreibung', price: '1,00' },
            requestShapes: [measuredShape],
          }),
        } as unknown as BrowserInfo),
      close: async () => undefined,
      discardUnstartedAction: async () => undefined,
    },
  });
  const logged: string[] = [];
  const originalWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array) => {
    logged.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
    return true;
  }) as typeof process.stdout.write;
  try {
    await runner.run(claim);
  } finally {
    process.stdout.write = originalWrite;
  }
  const result = calls.at(-1)?.body.p_result as Record<string, unknown>;
  assert.equal(calls.at(-1)?.body.p_state, 'succeeded');
  assert.equal(Object.hasOwn(result, 'requestShapes'), false);
  const events = logged
    .map((line) => {
      try {
        return JSON.parse(line.trim()) as Record<string, unknown>;
      } catch {
        return null;
      }
    })
    .filter((entry) => entry?.event === 'marketplace_vinted_write_request_shape');
  assert.deepEqual(events, [
    { event: 'marketplace_vinted_write_request_shape', kind: 'price_save', ...measuredShape },
  ]);
});

test('der Anfrageaufbau passiert die Browsergrenze nur vollständig geprüft', () => {
  assert.deepEqual(
    validateBrowserResult('updateListingPrice', {
      status: 'unconfirmed',
      reason: 'price_pending',
      requestShapes: [measuredShape],
    }),
    { status: 'unconfirmed', reason: 'price_pending', requestShapes: [measuredShape] },
  );
  assert.throws(() =>
    validateBrowserResult('updateListingPrice', {
      status: 'unconfirmed',
      requestShapes: [{ ...measuredShape, path: '/api/v2/item_upload/items/10789520736' }],
    }),
  );
  assert.throws(() =>
    validateBrowserResult('updateListingPrice', {
      status: 'conflict',
      priceCents: 1200,
      requestShapes: [measuredShape],
    }),
  );
  assert.deepEqual(
    validateBrowserResult('deleteListing', {
      status: 'confirmed',
      step: 'verify',
      requestShapes: [{ ...measuredShape, method: 'POST', path: '/api/v2/items/:id/delete' }],
    }),
    {
      status: 'confirmed',
      step: 'verify',
      requestShapes: [{ ...measuredShape, method: 'POST', path: '/api/v2/items/:id/delete' }],
    },
  );
  assert.throws(() =>
    validateBrowserResult('deleteListing', {
      status: 'failed',
      step: 'open',
      requestShapes: [measuredShape],
    }),
  );
});

test('der Löschweg passiert die Browsergrenze nur als fester Wert und landet nur im Protokoll', () => {
  assert.deepEqual(
    validateBrowserResult('deleteListing', { status: 'confirmed', step: 'verify', via: 'direct' }),
    { status: 'confirmed', step: 'verify', via: 'direct' },
  );
  assert.throws(() =>
    validateBrowserResult('deleteListing', { status: 'confirmed', step: 'verify', via: 'api' }),
  );
  assert.throws(() =>
    validateBrowserResult('deleteListing', { status: 'failed', step: 'source', via: 'form' }),
  );
});

test('liest nur die Fälligkeit der geplanten Statusprüfung für das betroffene Inserat', async () => {
  const { claim } = fixture('listing_state_read', { entryId });
  const due = '2026-12-23T12:00:05.321012+00:00';
  let response = Response.json([{ not_before: due }]);
  const store = new SupabaseMarketplaceAccountActionStore({
    url: 'https://db.example',
    serviceRoleKey: 'server',
    fetch: async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.pathname, '/rest/v1/marketplace_account_actions');
      assert.equal(init?.method ?? 'GET', 'GET');
      assert.deepEqual(Object.fromEntries(url.searchParams), {
        select: 'not_before',
        workspace_id: 'eq.' + workspaceId,
        connection_id: 'eq.' + connectionId,
        entry_id: 'eq.' + entryId,
        kind: 'eq.listing_state_read',
        state: 'eq.queued',
        limit: '1',
      });
      return response;
    },
  });
  assert.equal(await store.nextListingStateReadAt(claim.scope, entryId), Date.parse(due));
  for (response of [
    Response.json([]),
    Response.json([{ not_before: 'ungültig' }]),
    new Response(null, { status: 503 }),
  ])
    assert.equal(await store.nextListingStateReadAt(claim.scope, entryId), null);
});

for (const [state, delay] of [
  ['active', null],
  ['processing', 5_000],
  ['processing', 15_000],
  ['processing', null],
  ['processing', 'offline'],
  ['unknown', null],
  ['rate_limited', null],
  ['already_active', null],
] as const)
  test(`listing state read stays a read and reports only the bound listing: ${state}, next: ${delay}`, async (context) => {
    const { claim, store, calls } = fixture('listing_state_read', { entryId });
    context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
    const wake = context.mock.fn();
    const due = context.mock.method(store, 'nextListingStateReadAt', async () => {
      if (delay === 'offline') throw new Error('offline');
      return delay === null ? null : Date.now() + delay;
    });
    claim.target = {
      ...claim.target,
      body: {
        title: 'Strickjacke',
        publicationState: state === 'already_active' ? 'active' : 'processing',
      },
    };
    const reads: unknown[][] = [];
    const runner = new MarketplaceAccountActionRunner({
      wake,
      url: 'https://db.example',
      serviceRoleKey: 'server',
      publishableKey: 'public',
      store,
      broker: {
        open: async () => sessionId,
        run: async (_scope, _id, operation) =>
          operation({
            version: () => '',
            readListingPublicationState: async (account, external, title) => {
              reads.push([account, external, title]);
              if (state === 'rate_limited') throw new VintedImportRequestError('rate_limited');
              if (state === 'already_active') throw new Error('Already confirmed');
              return state;
            },
          }),
        close: async () => undefined,
        discardUnstartedAction: async () => undefined,
      },
    });
    await runner.run(claim);
    assert.deepEqual(reads, state === 'already_active' ? [] : [['123', '456', 'Strickjacke']]);
    assert.equal(due.mock.callCount(), state === 'processing' ? 1 : 0);
    if (state === 'processing')
      assert.deepEqual(due.mock.calls[0]?.arguments, [claim.scope, entryId]);
    if (typeof delay === 'number') {
      context.mock.timers.tick(delay - 1);
      assert.equal(wake.mock.callCount(), 0);
      context.mock.timers.tick(101);
      assert.equal(wake.mock.callCount(), 1);
    }
    context.mock.timers.tick(30_000);
    assert.equal(wake.mock.callCount(), typeof delay === 'number' ? 1 : 0);
    if (state === 'rate_limited') {
      assert.equal(calls.at(-1)?.name, 'marketplace_account_action_finish');
      assert.equal(calls.at(-1)?.body.p_error_code, 'rate_limited');
      return;
    }
    const result = calls.at(-1)?.body.p_result as Record<string, unknown>;
    assert.equal(calls.at(-1)?.body.p_state, 'succeeded');
    assert.deepEqual(Object.keys(result).sort(), ['externalId', 'publicationState', 'verifiedAt']);
    assert.equal(result.externalId, '456');
    assert.equal(result.publicationState, state === 'already_active' ? 'unknown' : state);
    assert.ok(Number.isFinite(Date.parse(String(result.verifiedAt))));
    assert.equal(
      calls.some((call) => call.name === 'marketplace_account_action_begin_write'),
      false,
    );
  });

test('listing state read payload accepts only the entry binding', () => {
  assert.deepEqual(validateAccountActionPayload('listing_state_read', { entryId }), { entryId });
  assert.throws(() => validateAccountActionPayload('listing_state_read', {}));
  assert.throws(() =>
    validateAccountActionPayload('listing_state_read', { entryId, externalId: '456' }),
  );
});

test('chat and listing checks may begin without a browser, price changes cannot', () => {
  const chat = fixture('conversations_read', { conversationId: entryId });
  const price = fixture('price_save', { entryId, expectedPriceCents: 5999, priceCents: 5699 });
  const listing = fixture('listing_state_read', { entryId });
  assert.equal(chat.claim.scope.accountAction?.readPurpose, 'conversation');
  assert.equal(listing.claim.scope.accountAction?.readPurpose, 'listing');
  assert.equal(price.claim.scope.accountAction?.readPurpose, undefined);
});

test('Versandauftrag liest nur oder bricht nach widerrufener Freigabe vor dem Schreiben ab', async () => {
  for (const scenario of ['fetch', 'order', 'noWrite']) {
    const automation = scenario === 'noWrite' ? 'order' : scenario;
    const { claim, store, calls } = fixture('shipping_label_request', {
      saleId: entryId,
      shipmentId: '78',
      automation,
    });
    claim.target.entryKind = 'sale';
    claim.target.body = { externalConversationId: '789' };
    const rpc = store.rpc.bind(store);
    let plans = 0;
    let opened = false;
    store.rpc = async (name, ...args) =>
      name === 'vinted_shipping_plan'
        ? ++plans === 1
          ? { shipmentId: '78', mode: automation === 'fetch' ? 'read' : 'print' }
          : null
        : rpc(name, ...args);
    const runner = new MarketplaceAccountActionRunner({
      url: 'https://db.example',
      serviceRoleKey: 'server',
      publishableKey: 'public',
      store,
      broker: {
        open: async (_scope, mode) => {
          assert.equal(mode, 'shipping');
          return sessionId;
        },
        close: async () => undefined,
        discardUnstartedAction: async () => undefined,
        run: async (_scope, _id, operation) =>
          operation({
            version: () => '',
            requestShippingLabel: async (_a, _c, transactionId, authorize, plan) => {
              opened = true;
              if (scenario === 'order')
                await (
                  authorize as { beforeWrite: () => Promise<void> } & typeof authorize
                ).beforeWrite();
              assert.deepEqual(plan, {
                shipmentId: '78',
                mode: automation === 'fetch' ? 'read' : 'print',
              });
              return {
                outcome: 'pending',
                transactionId,
                shipmentId: '78',
                labelType: null,
                carrierName: null,
                labelUrl: null,
                requested: false,
              };
            },
          }),
      },
    });
    await runner.run(claim);
    assert.equal(opened, true);
    assert.equal(plans, scenario === 'order' ? 2 : 1);
    assert.equal(
      calls.some((c) => c.name === 'marketplace_account_action_begin_write'),
      false,
    );
    assert.equal(calls.at(-1)?.body.p_state, automation === 'fetch' ? 'succeeded' : 'failed');
  }
});

test('Ein unklarer Versandauftrag wird ausschließlich direkt und lesend nachgeprüft', async () => {
  const { claim, store, calls } = fixture('outcome_reconcile', { actionId: entryId });
  claim.reconciliationContext = {
    actionId: entryId,
    kind: 'shipping_label_request',
    payload: { saleId: entryId },
    target: { ...claim.target, entryKind: 'sale', body: { externalConversationId: '789' } },
  };
  let checked = false;
  const runner = new MarketplaceAccountActionRunner({
    url: 'https://db.example',
    serviceRoleKey: 'server',
    publishableKey: 'public',
    store,
    broker: {
      open: async (_scope, mode) => {
        assert.equal(mode, 'shipping');
        return sessionId;
      },
      run: async (_scope, _id, operation) =>
        operation({
          version: () => 'direct',
          requestShippingLabel: async (
            _account,
            _conversation,
            transactionId,
            _authorize,
            plan,
          ) => {
            assert.equal(plan, true);
            checked = true;
            return {
              outcome: 'pending',
              transactionId,
              shipmentId: '78',
              labelType: null,
              carrierName: null,
              labelUrl: null,
              requested: false,
            };
          },
        }),
      close: async () => undefined,
      discardUnstartedAction: async () => undefined,
    },
  });
  await runner.run(claim);
  assert.ok(checked);
  assert.ok(!calls.some((c) => c.name === 'marketplace_account_action_begin_write'));
});

function localEditPayload(photos: unknown) {
  const { content, schema } = listingCurrentContentFixture();
  const fields = {
    title: content.title,
    description: content.description,
    price: '20,50',
    brand: '254956',
    size: '607',
    condition: '2',
    package: '2',
    color: 'Blau · Gelb',
    material: 'Acryl',
  };
  return {
    entryId,
    intent: {
      base: { content, schema, photoUrls: ['fb:1', 'fb:2'] },
      fields,
      initialFields: fields,
      categoryEdit: null,
      extras: null,
      photos,
    },
  };
}

test('local edits reject mixed URLs, changed bases, unknown keys and reused files', () => {
  const base = ['fb:1', 'fb:2'];
  const desired = ['fb:2', 'fb:1'];
  for (const edit of [
    { base: desired, desired: base },
    { base, desired: [base[0], base[0]] },
    { base, desired: [listingCurrentContentFixture().photoUrls[0]] },
    { base, desired: ['fb:3'], replacements: { 'fb:1': 'fb:4' } },
    { base, desired: ['fb:1', 'fb:3'], replacements: { 'fb:3': 'fb:4' } },
    { base, desired: ['fb:1', 'fb:3'], replacements: { 'fb:1': 'fb:3' } },
    { base, desired: ['fb:1', 'added:neu'] },
    { base, desired, crops: {} },
    { base, desired, replacementIndexes: [1] },
    { base, desired, replacements: { 'fb:1': 'fb:2' } },
    { base, desired, replacements: { 'fb:2': 'fb:3', 'fb:1': 'fb:3' } },
    { base, desired: ['fb:1'], replacements: { 'fb:2': 'fb:3' } },
  ])
    assert.throws(() =>
      validateAccountActionPayload('listing_edit_intent', localEditPayload(edit)),
    );
});

for (const scenario of [
  'replace',
  'reorder',
  'conflict',
  'unconfirmed',
  'wrong slot',
  'reconcile',
  'ambiguous',
  'verified pair',
  'pair swapped',
  'pair after timeout',
  'pair swapped after timeout',
  'text only',
]) {
  test('Flipbase gallery save: ' + scenario, async () => {
    const current = { ...listingCurrentContentFixture(), externalId: '456' };
    const [first, second] = current.photoUrls as [string, string];
    const replace = scenario !== 'reorder' && scenario !== 'text only';
    const fresh = 'https://images2.vinted.net/tc/fixtureC/f800/1788288108.webp';
    const pair = scenario.includes('pair');
    const ambiguous = scenario === 'ambiguous';
    const multi = pair || ambiguous;
    const folders = ['a'.repeat(33), 'b'.repeat(33)];
    const receipt = folders.map((id) => 'id:' + id);
    const final = multi
      ? folders.map((folder) => 'https://images2.vinted.net/t/' + folder + '/f800/00000001.jpeg')
      : [second, replace ? fresh : first];
    if (scenario.includes('swapped')) final.reverse();
    const payload = localEditPayload(
      scenario === 'text only'
        ? null
        : {
            base: ['fb:1', 'fb:2'],
            desired: pair ? ['fb:1', 'fb:2'] : ['fb:2', 'fb:1'],
            ...(replace
              ? { replacements: { 'fb:1': 'fb:3', ...(multi ? { 'fb:2': 'fb:4' } : {}) } }
              : {}),
          },
    );
    if (scenario === 'text only')
      payload.intent.fields = { ...payload.intent.fields, title: 'Neuer Titel' };
    const reconciling = scenario === 'reconcile' || ambiguous || scenario.includes('after timeout');
    const imagePath = workspaceId + '/14/' + sessionId + '.jpg';
    const bytes = new Uint8Array([255, 216, 255, 1, 255, 217]);
    const { claim, store, calls } = fixture(
      reconciling ? 'outcome_reconcile' : 'listing_edit_intent',
      reconciling ? { actionId: entryId } : payload,
      {
        images: [{ id: '1' }, { id: '2' }],
        providerUrls: scenario === 'conflict' ? [second, first] : current.photoUrls,
        replacements: replace
          ? (multi ? ['3', '4'] : ['3']).map((id) => ({
              id,
              byteSize: bytes.length,
              fileName: 'edit.jpg',
              storagePath: imagePath,
              mimeType: 'image/jpeg',
            }))
          : [],
      },
    );
    if (reconciling) {
      claim.reconciliationContext = {
        target: claim.target,
        actionId: entryId,
        kind: 'listing_edit_intent',
        ...(pair ? { photoUrls: receipt, userId: runnerId } : {}),
        payload,
      };
      claim.target = { ...claim.target, externalId: null, entryId: null, entryKind: null };
    }
    const downloads: string[] = [];
    let updates = 0;
    let directReads = 0;
    const runner = new MarketplaceAccountActionRunner({
      url: 'https://db.example',
      serviceRoleKey: 'server',
      publishableKey: 'public',
      store,
      fetch: async (url, init) => {
        if (init?.method === 'POST' && scenario === 'text only') {
          assert.equal(JSON.parse(String(init.body)).p_photo_urls, undefined);
          return Response.json(true);
        }
        downloads.push(String(url));
        return new Response(bytes, { headers: { 'Content-Type': 'image/jpeg' } });
      },
      broker: {
        open: async () => sessionId,
        run: async (_scope, _id, operation) =>
          operation({
            version: () => '',
            readListingPhotoUrls: async () => {
              directReads++;
              return pair ? (reconciling ? final : current.photoUrls) : null;
            },
            readListingContent: async () =>
              reconciling || updates
                ? { ...current, photoUrls: scenario === 'wrong slot' ? [fresh, second] : final }
                : current,
            updateListingContent: async (
              _account,
              _item,
              _base,
              content,
              authorize,
              photos,
              files,
              onSaved,
              onPrepared,
            ) => {
              if (pair) {
                assert.deepEqual(
                  files?.map((file) => file.index),
                  [0, 1],
                );
                await onPrepared!(receipt);
              } else if (scenario === 'text only') {
                assert.equal(content.title, 'Neuer Titel');
                assert.equal(photos, undefined);
                assert.equal(files, undefined);
              } else {
                assert.deepEqual(photos?.base, current.photoUrls);
                assert.deepEqual(photos?.desired, [second, first]);
                assert.deepEqual(
                  files?.map(({ index, bytes }) => ({ index, bytes })),
                  replace ? [{ index: 1, bytes }] : [],
                );
                if (replace) assert.deepEqual(photos?.replacementIndexes, [1]);
              }
              await beforeVintedWrite(authorize);
              updates++;
              if (pair) onSaved!(final);
              return scenario === 'unconfirmed' ? 'unconfirmed' : 'confirmed';
            },
          }),
        close: async () => undefined,
        discardUnstartedAction: async () => undefined,
      },
    });
    await runner.run(claim);
    const plan = calls.find(({ name }) => name === 'marketplace_listing_edit_photos')?.body;
    if (scenario === 'text only') assert.equal(plan, undefined);
    else {
      assert.deepEqual(plan?.p_live_urls, reconciling ? null : current.photoUrls);
      assert.deepEqual(plan?.p_base, ['1', '2']);
      assert.deepEqual(plan?.p_desired, pair ? ['1', '2'] : ['2', '1']);
      assert.equal(plan?.p_user_id, pair && reconciling ? runnerId : userId);
      assert.deepEqual(
        plan?.p_replacements,
        multi ? { '1': '3', '2': '4' } : replace ? { '1': '3' } : {},
      );
    }
    const shouldWrite = !reconciling && scenario !== 'conflict';
    if (pair) {
      assert.equal(directReads, 1);
      if (shouldWrite) {
        const index = calls.findIndex(
          (call) => call.name === 'marketplace_account_action_prepare_photos',
        );
        assert.deepEqual(calls[index]?.body.p_photo_urls, receipt);
        assert.ok(
          index < calls.findIndex((call) => call.name === 'marketplace_account_action_begin_write'),
        );
      }
    }
    assert.equal(updates, Number(shouldWrite));
    assert.deepEqual(
      downloads,
      shouldWrite && replace
        ? Array(multi ? 2 : 1).fill(
            'https://db.example/storage/v1/object/marketplace-listing-media/' + imagePath,
          )
        : [],
    );
    const commits = calls.filter(({ name }) => name === 'marketplace_confirm_listing_edit_photos');
    const confirmed = [
      'replace',
      'reorder',
      'reconcile',
      'verified pair',
      'pair after timeout',
    ].includes(scenario);
    assert.equal(commits.length, Number(confirmed));
    if (confirmed) assert.deepEqual(commits[0]?.body.p_photo_urls, final);
    if (ambiguous || scenario === 'pair swapped after timeout')
      assert.equal((calls.at(-1)?.body.p_result as Record<string, unknown>).resolution, null);
    assert.equal(
      calls.at(-1)?.body.p_state,
      scenario === 'conflict'
        ? 'failed'
        : confirmed || reconciling || scenario === 'text only'
          ? 'succeeded'
          : 'outcome_unknown',
    );
  });
}

for (const catalogAvailable of [true, false]) {
  test(`listing_edit_intent with a category change ${catalogAvailable ? 'loads and forwards the category path' : 'falls back when the catalog path is missing'}`, async () => {
    const current = listingCurrentContentFixture();
    const targetCategoryId = 2614;
    const categoryEdit = {
      content: {
        ...current.content,
        categoryId: targetCategoryId,
        categoryLabel: 'Damen > Kleidung > Jacken & Mäntel > Jacken > Daunenjacken',
      },
      schema: { ...current.schema, categoryId: targetCategoryId },
      photoUrls: current.photoUrls,
    };
    const fields = {
      title: current.content.title,
      description: current.content.description,
      price: '20,00',
      categoryId: String(targetCategoryId),
      brand: String(current.content.brandId),
      size: String(current.content.sizeId),
      condition: String(current.content.conditionId),
      package: String(current.content.packageSizeId),
      color: current.content.colorLabels.join(' · '),
      material: current.content.materialLabels.join(' · '),
      accessory_department: '',
    };
    const initialFields = { ...fields, categoryId: String(current.content.categoryId) };
    const { claim, store, calls } = fixture('listing_edit_intent', {
      entryId,
      intent: {
        base: current,
        categoryEdit,
        fields,
        initialFields,
        extras: null,
        photos: null,
      },
    });
    const categoryRows = new Map<
      number,
      { id: number; parent_id: number | null; is_leaf: boolean }
    >([
      [2614, { id: 2614, parent_id: 1908, is_leaf: true }],
      [1908, { id: 1908, parent_id: 1037, is_leaf: false }],
      [1037, { id: 1037, parent_id: 4, is_leaf: false }],
      [4, { id: 4, parent_id: 1904, is_leaf: false }],
      [1904, { id: 1904, parent_id: null, is_leaf: false }],
    ]);
    const receivedPaths: (readonly number[] | undefined)[] = [];
    const runner = new MarketplaceAccountActionRunner({
      url: 'https://db.example',
      serviceRoleKey: 'server',
      publishableKey: 'public',
      store,
      fetch: async (input) => {
        const url = new URL(
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
        );
        if (url.pathname === '/rest/v1/vinted_listing_categories') {
          if (!catalogAvailable) return new Response('not found', { status: 404 });
          const id = Number(url.searchParams.get('id')?.replace('eq.', ''));
          const row = categoryRows.get(id);
          return Response.json(row ? [{ ...row, tree_observed_at: '2026-12-30T10:00:00Z' }] : []);
        }
        return Response.json(true);
      },
      broker: {
        open: async () => sessionId,
        run: async (_scope, _id, operation) =>
          operation({
            version: () => '',
            readListingContent: async () => current,
            updateListingContent: async (
              _account,
              _item,
              _base,
              desired,
              authorize,
              _photos,
              _files,
              _onSaved,
              _onPrepared,
              categoryPath,
            ) => {
              assert.equal(desired.categoryId, targetCategoryId);
              receivedPaths.push(categoryPath);
              await beforeVintedWrite(authorize);
              return 'confirmed';
            },
          }),
        close: async () => undefined,
        discardUnstartedAction: async () => undefined,
      },
    });
    await runner.run(claim);
    assert.deepEqual(receivedPaths, [catalogAvailable ? [1904, 4, 1037, 1908] : undefined]);
    assert.equal(calls.at(-1)?.body.p_state, 'succeeded');
  });
}
