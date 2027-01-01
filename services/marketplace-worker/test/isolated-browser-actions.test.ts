import assert from 'node:assert/strict';
import { test } from 'node:test';
import { messagingIdFor } from './messaging-conversation-fixture.ts';
import { BrowserSessionCommands } from '../src/browser-session-commands.ts';
import { SupabaseVintedImportWriter } from '../src/supabase-vinted-import-writer.ts';
import { browserActionError } from '../src/browser-action-errors.ts';
import {
  executeBrowserAction,
  isolatedBrowserActions,
  validateBrowserResult,
} from '../src/isolated-browser-actions.ts';
import { parseVintedAccountImport, readVintedAccountImport } from '../src/vinted-account-import.ts';
import type { VintedAccountImport } from '../src/vinted-account-import-contracts.ts';
import { VintedInteractionRequiredError } from '../src/vinted-browser-reader.ts';
import { listingCurrentContentFixture } from './fixtures/vinted-listing-current-content.ts';
import type { VintedLoginDiagnosticEvent } from '../src/vinted-browser-login.ts';
import {
  parseVintedLoginDiagnostic,
  parseVintedLoginDiagnosticContext,
  vintedLoginDiagnosticLimit,
} from '../src/vinted-login-diagnostics.ts';

const loginContext = { attemptId: '00000000-0000-0000-0000-000000000001', elapsedMs: 125 };
const loginCredentials = { username: 'test-member', password: 'test-password' };
const submittedLoginDiagnostic: VintedLoginDiagnosticEvent = {
  event: 'marketplace_login_diagnostic',
  attemptId: loginContext.attemptId,
  elapsedMs: 130,
  phase: 'submit_started',
  submissionAttempts: 1,
  submissionStarted: true,
  responseConfirmed: false,
  challengeDetected: false,
  outcome: 'unknown',
  abortKind: 'none',
};

test(
  'isolated login relays submission before completion and keeps the attempt for challenge and 2FA',
  { timeout: 5000 },
  async () => {
    for (const outcome of ['interaction_required', 'verification_required'] as const) {
      let release!: () => void;
      const submissionObserved = new Promise<void>((resolve) => {
        release = resolve;
      });
      const diagnostics: VintedLoginDiagnosticEvent[] = [];
      const runtime = new BrowserSessionCommands({
        version: () => 'fixture',
        login: async (credentials, authorize, context, onDiagnostic) => {
          assert.deepEqual(credentials, loginCredentials);
          assert.deepEqual(context, loginContext);
          await authorize();
          onDiagnostic?.(submittedLoginDiagnostic);
          await submissionObserved;
          onDiagnostic?.({
            ...submittedLoginDiagnostic,
            elapsedMs: 140,
            phase: 'post_submit',
            responseConfirmed: true,
            challengeDetected: outcome === 'interaction_required',
            outcome,
            abortKind: outcome === 'interaction_required' ? 'interaction_required' : 'none',
          });
          return outcome;
        },
      });
      const browser = isolatedBrowserActions({
        request: async (input) =>
          JSON.parse(JSON.stringify(await runtime.request(JSON.parse(JSON.stringify(input))))),
      });
      try {
        assert.equal(
          await browser.login!(
            loginCredentials,
            async () => undefined,
            loginContext,
            (event) => {
              diagnostics.push(event);
              if (event.phase === 'submit_started') release();
            },
          ),
          outcome,
        );
      } finally {
        release();
      }
      assert.deepEqual(
        diagnostics.map((event) => event.phase),
        ['submit_started', 'post_submit'],
      );
      assert.ok(
        diagnostics.every(
          (event) =>
            event.attemptId === loginContext.attemptId &&
            event.submissionStarted &&
            event.submissionAttempts === 1,
        ),
      );
    }
  },
);

test('isolated login relays submission before revoked authority or a command error', async () => {
  for (const failure of ['authority', 'command'] as const) {
    let authorizations = 0;
    const diagnostics: VintedLoginDiagnosticEvent[] = [];
    const browser = isolatedBrowserActions({
      request: async (input) =>
        input.action === 'start'
          ? { id: '00000000-0000-0000-0000-000000000002' }
          : input.action === 'poll'
            ? {
                ...(failure === 'authority'
                  ? { kind: 'result', value: 'interaction_required' }
                  : { kind: 'error', code: 'failed' }),
                loginDiagnostics: [submittedLoginDiagnostic],
              }
            : {},
    });
    await assert.rejects(
      browser.login!(
        loginCredentials,
        async () => {
          authorizations++;
          if (failure === 'authority' && authorizations > 1) throw new Error('revoked');
        },
        loginContext,
        (event) => {
          diagnostics.push(event);
        },
      ),
    );
    assert.deepEqual(diagnostics, [submittedLoginDiagnostic]);
  }
});

test('login diagnostics reject private, malformed and mismatched fields without changing the result', async () => {
  const invalid = [
    { event: 'password' },
    { attemptId: 'private-member-name' },
    { elapsedMs: -1 },
    { elapsedMs: Number.NaN },
    { elapsedMs: Number.MAX_SAFE_INTEGER + 1 },
    { phase: 'private-password' },
    { submissionAttempts: 2 },
    { submissionStarted: false },
    { responseConfirmed: 'true' },
    { challengeDetected: 'false' },
    { outcome: 'private-password' },
    { abortKind: 'private-password' },
    { detail: 'private-password' },
    { password: 'private-password' },
  ].map((fields) => ({ ...submittedLoginDiagnostic, ...fields }));
  for (const event of invalid) assert.equal(parseVintedLoginDiagnostic(event), undefined);
  assert.deepEqual(
    parseVintedLoginDiagnostic({
      ...submittedLoginDiagnostic,
      abortKind: 'error',
      detail: 'pointer_missed',
    }),
    {
      ...submittedLoginDiagnostic,
      abortKind: 'error',
      detail: 'pointer_missed',
    },
  );
  for (const context of [
    null,
    [],
    { ...loginContext, elapsedMs: -1 },
    { ...loginContext, attemptId: 'member' },
    { ...loginContext, password: 'private' },
  ])
    assert.equal(parseVintedLoginDiagnosticContext(context), undefined);
  const diagnostics: VintedLoginDiagnosticEvent[] = [];
  const browser = isolatedBrowserActions({
    request: async (input) =>
      input.action === 'start'
        ? { id: '00000000-0000-0000-0000-000000000002' }
        : input.action === 'poll'
          ? {
              kind: 'result',
              value: 'verification_required',
              loginDiagnostics: [
                ...invalid,
                { ...submittedLoginDiagnostic, attemptId: '00000000-0000-0000-0000-000000000003' },
                submittedLoginDiagnostic,
              ],
            }
          : {},
  });
  assert.equal(
    await browser.login!(
      loginCredentials,
      async () => undefined,
      loginContext,
      (event) => {
        diagnostics.push(event);
      },
    ),
    'verification_required',
  );
  assert.deepEqual(diagnostics, [submittedLoginDiagnostic]);
});

test('login diagnostic buffers stay bounded and throwing sinks preserve the result', async () => {
  const runtime = new BrowserSessionCommands({
    version: () => 'fixture',
    login: async (_credentials, _authorize, _context, onDiagnostic) => {
      for (let elapsedMs = 0; elapsedMs < vintedLoginDiagnosticLimit + 1; elapsedMs++)
        onDiagnostic?.({ ...submittedLoginDiagnostic, elapsedMs });
      return 'submitted';
    },
  });
  const browser = isolatedBrowserActions(runtime);
  const diagnostics: VintedLoginDiagnosticEvent[] = [];
  assert.equal(
    await browser.login!(
      loginCredentials,
      async () => undefined,
      loginContext,
      (event) => {
        diagnostics.push(event);
      },
    ),
    'submitted',
  );
  assert.equal(diagnostics.length, vintedLoginDiagnosticLimit);
  assert.equal(diagnostics[0]?.elapsedMs, 1);
  assert.equal(
    await browser.login!(
      loginCredentials,
      async () => undefined,
      loginContext,
      () => {
        throw new Error('log sink failed');
      },
    ),
    'submitted',
  );
  assert.equal(
    await executeBrowserAction(
      {
        version: () => 'fixture',
        login: async (_credentials, _authorize, _context, onDiagnostic) => {
          onDiagnostic?.(submittedLoginDiagnostic);
          return 'submitted';
        },
      },
      { name: 'login', arguments: [loginCredentials, loginContext] },
      async () => undefined,
      async () => undefined,
      undefined,
      undefined,
      undefined,
      () => {
        throw new Error('runtime log sink failed');
      },
    ),
    'submitted',
  );
});

test('isolated login preserves the original one-argument command', async () => {
  const runtime = new BrowserSessionCommands({
    version: () => 'fixture',
    login: async (credentials, _authorize, context, onDiagnostic) => {
      assert.deepEqual(credentials, loginCredentials);
      assert.equal(context, undefined);
      assert.equal(onDiagnostic, undefined);
      return 'form_unavailable';
    },
  });
  assert.equal(
    await isolatedBrowserActions(runtime).login!(loginCredentials, async () => undefined),
    'form_unavailable',
  );
});

test('isolated seller offers reach the browser only without unrelated buyer offer evidence', async () => {
  const command = {
    kind: 'seller_offer',
    externalConversationId: '77',
    itemId: '42',
    buyerId: '73',
    originalPriceCents: 10000,
    priceCents: 9000,
    currency: 'EUR',
  };
  let writes = 0;
  const browser = {
    version: () => 'fixture',
    sendNegotiation: async () => {
      writes++;
      return { outcome: 'sent' as const, externalId: '98' };
    },
  };
  const authorize = async () => undefined;
  const failWrite = async () => {
    throw new Error('unexpected write callback');
  };
  assert.deepEqual(
    await executeBrowserAction(
      browser,
      { name: 'sendNegotiation', arguments: ['9', command, null, null] },
      authorize,
      failWrite,
    ),
    { outcome: 'sent', externalId: '98' },
  );
  const buyerOffer = {
    offerId: '44',
    transactionId: '66',
    itemId: '42',
    buyerId: '73',
    sellerId: '9',
    originalPriceCents: 10000,
    offeredPriceCents: 8000,
    currency: 'EUR',
    status: 'pending',
  };
  await assert.rejects(
    executeBrowserAction(
      browser,
      { name: 'sendNegotiation', arguments: ['9', command, buyerOffer, null] },
      authorize,
      failWrite,
    ),
    /Ungültiger Verhandlungsauftrag/,
  );
  assert.equal(writes, 1);
});

test('isolated sold source read forwards only a validated transaction identifier', async () => {
  const source = {
    externalAccountId: '123',
    externalId: '789',
    title: 'Schuhe',
    description: 'Vollständig',
    priceCents: 2000,
    currency: 'EUR',
    photoReferences: ['https://images1.vinted.net/one.jpg'],
    attributeHints: { package_size_id: '2' },
  };
  let reads = 0;
  const browser = {
    version: () => 'fixture',
    readSoldListingSource: async (
      account: string,
      item: string,
      authorize: () => Promise<void>,
      transaction?: string,
    ) => {
      reads++;
      assert.equal(account, '123');
      assert.equal(item, '789');
      assert.equal(transaction, '456');
      await authorize();
      return source;
    },
  };
  assert.deepEqual(
    await executeBrowserAction(
      browser,
      { name: 'readSoldListingSource', arguments: ['123', '789', '456'] },
      async () => undefined,
      async () => {
        throw new Error('must not write');
      },
    ),
    source,
  );
  for (const transaction of ['../456', '', 456, null])
    await assert.rejects(
      executeBrowserAction(
        browser,
        { name: 'readSoldListingSource', arguments: ['123', '789', transaction] },
        async () => undefined,
        async () => {
          throw new Error('must not write');
        },
      ),
    );
  assert.equal(reads, 1);
});

test('isolated sold source read preserves its account and item binding', async () => {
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
  let result: unknown = source;
  const browser = isolatedBrowserActions({
    request: async (input) =>
      input.action === 'start'
        ? { id: '00000000-0000-0000-0000-000000000001' }
        : input.action === 'poll'
          ? { kind: 'result', value: result }
          : null,
  });
  assert.deepEqual(
    await browser.readSoldListingSource!('123', '789', async () => undefined),
    source,
  );
  result = { ...source, externalId: '790' };
  await assert.rejects(browser.readSoldListingSource!('123', '789', async () => undefined));
  result = { ...source, externalAccountId: '124' };
  await assert.rejects(browser.readSoldListingSource!('123', '789', async () => undefined));
  assert.deepEqual(
    await executeBrowserAction(
      { version: () => 'fixture', readSoldListingSource: async () => source },
      { name: 'readSoldListingSource', arguments: ['123', '789'] },
      async () => undefined,
      async () => {
        throw new Error('must not write');
      },
    ),
    source,
  );
  assert.deepEqual(validateBrowserResult('readSoldListingSource', source), source);
});
import {
  BrowserActionFailedError,
  unexpectedFailureDetail,
  VintedListingReadError,
  vintedListingReadSteps,
} from '../src/vinted-listing-read-error.ts';

const listingCategory = {
  categoryId: 1223,
  fields: [
    {
      field: 'condition',
      sizeGroupId: null,
      choices: [{ id: 2, label: 'Sehr gut', selected: false, disabled: false, sizeGroupId: null }],
    },
  ],
  unknownFields: [],
  acceptedPhotoMimeTypes: ['image/jpeg'],
  titleMaxLength: 100,
  descriptionMaxLength: 2000,
  aiPhoto: false,
  bump: false,
};
test('Profilfelder und echte Städte bleiben beim isolierten Transport gebunden und validiert', async () => {
  const profile = {
    about: 'Shop',
    city: 'Berlin',
    showCity: true,
    language: 'de-DE',
    country: 'Deutschland',
    imageUrl: null,
    languages: [{ id: 'de-DE', label: 'Deutsch' }],
    canUploadPhoto: true,
  };
  const changes = { about: 'Neu', city: 'Berlin', showCity: true, language: 'de-DE' };
  const browser = isolatedBrowserActions(
    new BrowserSessionCommands({
      version: () => 'fixture',
      readProfileDetails: async (accountId) => {
        assert.equal(accountId, '123');
        return profile;
      },
      searchProfileCities: async (accountId, query) => {
        assert.equal(accountId, '123');
        assert.equal(query, 'Hamburg');
        return [{ id: '796', label: 'Hamburg' }];
      },
      updateProfileDetails: async (accountId, desired, expected, authorize) => {
        assert.equal(accountId, '123');
        assert.deepEqual(desired, changes);
        assert.deepEqual(expected, profile);
        await authorize();
        return { status: 'confirmed', profile: { ...profile, about: 'Neu' } };
      },
    }),
  );
  assert.deepEqual(await browser.readProfileDetails?.('123'), profile);
  assert.deepEqual(await browser.searchProfileCities?.('123', 'Hamburg'), [
    { id: '796', label: 'Hamburg' },
  ]);
  assert.deepEqual(
    await browser.updateProfileDetails?.('123', changes, profile, async () => undefined),
    { status: 'confirmed', profile: { ...profile, about: 'Neu' } },
  );
  assert.throws(() =>
    validateBrowserResult('updateProfileDetails', { status: 'unconfirmed', profile }),
  );
  await assert.rejects(
    executeBrowserAction(
      { version: () => 'fixture' },
      { name: 'readProfileDetails', arguments: ['https://other.invalid'] },
      async () => undefined,
      async () => undefined,
    ),
  );
});

test('Preisaktion bleibt über den isolierten Transport typisiert und verwirft unbestätigte Felder', async () => {
  const commands = new BrowserSessionCommands({
    version: () => 'fixture',
    updateListingPrice: async (_item, _account, _expected, _price, authorize) => {
      await authorize();
      return {
        status: 'confirmed',
        fields: { title: 'Titel', description: 'Text', price: '10,00' },
      };
    },
  });
  const browser = isolatedBrowserActions(commands);
  assert.deepEqual(
    await browser.updateListingPrice!('98765', '123', 2050, 1000, async () => undefined),
    {
      status: 'confirmed',
      fields: { title: 'Titel', description: 'Text', price: '10,00' },
    },
  );
  assert.throws(() => validateBrowserResult('updateListingPrice', { status: 'confirmed' }));
  assert.deepEqual(
    validateBrowserResult('updateListingPrice', { status: 'conflict', priceCents: 1800 }),
    { status: 'conflict', priceCents: 1800 },
  );
  assert.throws(() =>
    validateBrowserResult('updateListingPrice', { status: 'conflict', priceCents: -1 }),
  );
  assert.throws(() =>
    validateBrowserResult('updateListingPrice', { status: 'unconfirmed', fields: {} }),
  );
  assert.throws(() =>
    validateBrowserResult('updateListingPrice', {
      status: 'confirmed',
      fields: { title: 'T', description: '', price: '10', token: 'secret' },
    }),
  );
  await assert.rejects(
    executeBrowserAction(
      { version: () => 'fixture' },
      { name: 'updateListingPrice', arguments: ['98765', '123', 2050, 0] },
      async () => undefined,
      async () => undefined,
    ),
  );
});
test('isolated category read uses a fixed action and rejects a response for another category', async () => {
  const calls: unknown[] = [];
  let category = listingCategory;
  const browser = isolatedBrowserActions({
    request: async (input) => {
      calls.push(input);
      if (input.action === 'start') return { id: '00000000-0000-0000-0000-000000000001' };
      if (input.action === 'poll') return { kind: 'result', value: category };
      return null;
    },
  });
  assert.deepEqual(
    await browser.readListingCategory!('123', 1223, [5], () => Promise.resolve()),
    category,
  );
  assert.ok(
    calls.some((input) =>
      JSON.stringify(input).includes('"name":"readListingCategory","arguments":["123",1223,[5]]'),
    ),
  );
  category = { ...listingCategory, categoryId: 2738 };
  await assert.rejects(browser.readListingCategory!('123', 1223, [5], () => Promise.resolve()));
});
test('category read action rejects malformed IDs and category paths before invoking the browser', async () => {
  let reads = 0;
  const browser = {
    version: () => 'fixture',
    readListingCategory: () => {
      reads++;
      return Promise.resolve(listingCategory);
    },
  } as unknown as import('../src/cloud-browser-contracts.ts').BrowserInfo;
  for (const argumentsList of [
    ['123', '1223', [5]],
    ['123', 1223, [5, 5]],
    ['123', 1223, [1223]],
    ['123', 1223, [0]],
    ['123', 1223, Array.from({ length: 31 }, (_, index) => index + 1)],
  ])
    await assert.rejects(
      executeBrowserAction(
        browser,
        { name: 'readListingCategory', arguments: argumentsList },
        () => Promise.resolve(),
        () => Promise.resolve(),
      ),
    );
  assert.equal(reads, 0);
  assert.deepEqual(
    await executeBrowserAction(
      browser,
      { name: 'readListingCategory', arguments: ['123', 1223, [5]] },
      () => Promise.resolve(),
      () => Promise.resolve(),
    ),
    listingCategory,
  );
  assert.equal(reads, 1);
});

test('isolated content read uses a fixed action and rejects a response for another item or account', async () => {
  const calls: unknown[] = [];
  let listing: unknown = listingCurrentContentFixture();
  const browser = isolatedBrowserActions({
    request: async (input) => {
      calls.push(input);
      if (input.action === 'start') return { id: '00000000-0000-0000-0000-000000000001' };
      if (input.action === 'poll') return { kind: 'result', value: listing };
      return null;
    },
  });
  assert.deepEqual(
    await browser.readListingContent!('123', '98765', () => Promise.resolve()),
    listingCurrentContentFixture(),
  );
  assert.ok(
    calls.some((input) =>
      JSON.stringify(input).includes('"name":"readListingContent","arguments":["123","98765"]'),
    ),
  );
  listing = { ...listingCurrentContentFixture(), externalId: '98766' };
  await assert.rejects(browser.readListingContent!('123', '98765', () => Promise.resolve()));
  listing = { ...listingCurrentContentFixture(), externalAccountId: '124' };
  await assert.rejects(browser.readListingContent!('123', '98765', () => Promise.resolve()));
});
test('content read action rejects malformed IDs before invoking the browser', async () => {
  let reads = 0;
  const browser = {
    version: () => 'fixture',
    readListingContent: () => {
      reads++;
      return Promise.resolve(listingCurrentContentFixture());
    },
  } as unknown as import('../src/cloud-browser-contracts.ts').BrowserInfo;
  for (const argumentsList of [
    ['123', 98765],
    ['123', '98765/edit'],
    ['0123', '98765'],
    ['123', '98765', 'extra'],
  ])
    await assert.rejects(
      executeBrowserAction(
        browser,
        { name: 'readListingContent', arguments: argumentsList },
        () => Promise.resolve(),
        () => Promise.resolve(),
      ),
    );
  assert.equal(reads, 0);
  assert.deepEqual(
    await executeBrowserAction(
      browser,
      { name: 'readListingContent', arguments: ['123', '98765'] },
      () => Promise.resolve(),
      () => Promise.resolve(),
    ),
    listingCurrentContentFixture(),
  );
  assert.equal(reads, 1);
  assert.deepEqual(
    validateBrowserResult('readListingContent', listingCurrentContentFixture()),
    listingCurrentContentFixture(),
  );
  assert.throws(() =>
    validateBrowserResult('readListingContent', {
      ...listingCurrentContentFixture(),
      cookies: 'private',
    }),
  );
});

test('überträgt beim Bearbeiten nur die geänderte Datei stückweise an ihren Zielplatz', async () => {
  const { content, photoUrls } = listingCurrentContentFixture();
  const photos = { base: photoUrls, desired: [...photoUrls].reverse(), replacementIndexes: [1] };
  const bytes = new Uint8Array(1024 * 1024 + 5);
  bytes.set([255, 216, 255]);
  bytes.set([255, 217], bytes.length - 2);
  const file = { index: 1, bytes, fileName: 'edit.jpg', mimeType: 'image/jpeg' as const };
  let updates = 0;
  const runtime = new BrowserSessionCommands({
    version: () => 'fixture',
    updateListingContent: async (
      _account,
      _external,
      _base,
      _desired,
      _authorize,
      arrangement,
      files,
    ) => {
      assert.deepEqual(arrangement, photos);
      assert.deepEqual(files, [file]);
      updates++;
      return 'confirmed';
    },
  });
  const chunks: unknown[] = [];
  const browser = isolatedBrowserActions({
    request: async (input) => {
      const request = JSON.parse(JSON.stringify(input));
      if (request.action === 'start') {
        assert.ok(JSON.stringify(request).length < 4096);
        assert.deepEqual(request.operation.arguments.slice(4), [
          { base: photoUrls, desired: photos.desired },
          [
            {
              id: '2',
              fileName: file.fileName,
              mimeType: file.mimeType,
              byteSize: bytes.byteLength,
            },
          ],
        ]);
      }
      const event = await runtime.request(request);
      if (event && typeof event === 'object' && 'kind' in event && event.kind === 'listing_photo')
        chunks.push(event);
      return event;
    },
  });
  assert.equal(
    await browser.updateListingContent!(
      '123',
      '98765',
      content,
      content,
      async () => undefined,
      photos,
      [file],
    ),
    'confirmed',
  );
  assert.deepEqual(chunks, [
    { kind: 'listing_photo', sequence: 2, imageId: '2', offset: 0 },
    { kind: 'listing_photo', sequence: 3, imageId: '2', offset: 1024 * 1024 },
  ]);
  assert.equal(updates, 1);
});

test('weist ungültige Zuordnungen vor der Dateiübergabe und vor dem Browserstart ab', async () => {
  const { content, photoUrls } = listingCurrentContentFixture();
  const photos = { base: photoUrls, desired: photoUrls, replacementIndexes: [1] };
  const file = {
    index: 1,
    bytes: Uint8Array.of(255, 216, 255, 255, 217),
    fileName: 'edit.jpg',
    mimeType: 'image/jpeg' as const,
  };
  let requests = 0;
  const browser = isolatedBrowserActions({
    request: async () => {
      requests++;
      throw new Error('unerwarteter Browserstart');
    },
  });
  const allow = async () => undefined;
  for (const files of [
    [],
    [file, file],
    [{ ...file, index: 0 }],
    [{ ...file, index: 2 }],
    [{ ...file, fileName: '../edit.jpg' }],
    [{ ...file, bytes: Uint8Array.of(1, 2, 3, 4, 5) }],
  ]) {
    await assert.rejects(
      browser.updateListingContent!('123', '98765', content, content, allow, photos, files),
    );
  }
  await assert.rejects(
    browser.updateListingContent!('123', '98765', content, content, allow, undefined, [file]),
  );
  await assert.rejects(
    browser.updateListingContent!(
      '123',
      '98765',
      content,
      content,
      allow,
      {
        ...photos,
        crops: { [photoUrls[1]!]: { x: 0, y: 0, width: 0.5, height: 1, rotation: 0 } },
      },
      [file],
    ),
  );
  assert.equal(requests, 0);

  const meta = { id: '2', fileName: 'edit.jpg', mimeType: 'image/jpeg', byteSize: 5 };
  const arrangement = { base: photoUrls, desired: photoUrls };
  for (const wire of [
    [photos],
    [arrangement, []],
    [arrangement, [meta, meta]],
    [arrangement, [{ ...meta, id: '3' }]],
    [arrangement, [{ ...meta, bytes: file.bytes }]],
  ]) {
    await assert.rejects(
      executeBrowserAction(
        {
          version: () => 'fixture',
          updateListingContent: async () => {
            requests++;
            return 'confirmed';
          },
        },
        { name: 'updateListingContent', arguments: ['123', '98765', content, content, ...wire] },
        allow,
        allow,
        undefined,
        {
          beginWrite: allow,
          recordSourceDeletion: allow,
          readPhotoChunk: async () => {
            requests++;
            throw new Error('unerwartete Fotoanforderung');
          },
        },
      ),
    );
  }
  assert.equal(requests, 0);
});

test('content update action passes only complete listing content and a fixed result', async () => {
  const base = listingCurrentContentFixture().content,
    desired = { ...base, priceCents: 1800 };
  const calls: unknown[] = [];
  const browser = {
    version: () => 'fixture',
    updateListingContent: (...input: unknown[]) => {
      calls.push(input.slice(0, 4));
      return Promise.resolve('confirmed');
    },
  } as unknown as import('../src/cloud-browser-contracts.ts').BrowserInfo;
  const run = (argumentsList: unknown[]) =>
    executeBrowserAction(
      browser,
      { name: 'updateListingContent', arguments: argumentsList },
      () => Promise.resolve(),
      () => Promise.resolve(),
    );
  for (const argumentsList of [
    ['123', '98765/edit', base, desired],
    ['123', '98765', base, { ...desired, script: 'private' }],
    ['123', '98765', base, { ...desired, priceCents: 0 }],
    ['123', '98765', base, { ...desired, colorIds: [1, 2, 3], colorLabels: ['a', 'b', 'c'] }],
    ['123', '98765', null, desired],
  ])
    await assert.rejects(run(argumentsList));
  assert.equal(calls.length, 0);
  assert.equal(await run(['123', '98765', base, desired]), 'confirmed');
  assert.deepEqual(calls, [['123', '98765', base, desired]]);
  assert.equal(validateBrowserResult('updateListingContent', 'conflict'), 'conflict');
  const { photoUrls } = listingCurrentContentFixture();
  for (const invalid of [
    [],
    ['id:' + 'a'.repeat(33)],
    ['blob:https://www.vinted.de/local'],
    ['https://other.invalid/image.jpg'],
    [photoUrls[0], photoUrls[0]],
  ])
    assert.throws(() => validateBrowserResult('readListingPhotoUrls', invalid));
  assert.throws(() => validateBrowserResult('updateListingContent', 'saved'));
});

test('content update action forwards a validated category path across the isolated browser boundary', async () => {
  const { content, photoUrls } = listingCurrentContentFixture();
  const changed = { ...content, categoryId: 2614, categoryLabel: 'Daunenjacken' };
  const received: (readonly number[] | undefined)[] = [];
  const runtime = new BrowserSessionCommands({
    version: () => 'fixture',
    updateListingContent: async (
      _account,
      _external,
      _base,
      _desired,
      _authorize,
      _photos,
      _files,
      _onSaved,
      _onPrepared,
      categoryPath,
    ) => {
      received.push(categoryPath);
      return 'confirmed';
    },
  });
  const browser = isolatedBrowserActions({
    request: async (input) => runtime.request(JSON.parse(JSON.stringify(input))),
  });
  const allow = async () => undefined;
  assert.equal(
    await browser.updateListingContent!(
      '123',
      '98765',
      content,
      changed,
      allow,
      undefined,
      [],
      undefined,
      undefined,
      [1904, 4, 1037, 1908],
    ),
    'confirmed',
  );
  assert.deepEqual(received, [[1904, 4, 1037, 1908]]);

  for (const badPath of [[], [0], [1904, 1904], [1904, 2614]])
    await assert.rejects(
      executeBrowserAction(
        {
          version: () => 'fixture',
          updateListingContent: async () => 'confirmed',
        },
        {
          name: 'updateListingContent',
          arguments: ['123', '98765', content, changed, null, null, badPath],
        },
        allow,
        allow,
      ),
    );
  await assert.rejects(
    executeBrowserAction(
      {
        version: () => 'fixture',
        updateListingContent: async () => 'confirmed',
      },
      {
        name: 'updateListingContent',
        arguments: ['123', '98765', content, changed, null],
      },
      allow,
      allow,
    ),
  );
  assert.deepEqual(photoUrls.length, 2);
});

test('a failed listing read keeps only a fixed step and valid HTTP status across the isolated transport', async () => {
  const event = browserActionError(new VintedListingReadError('photos'));
  assert.deepEqual(event, { kind: 'error', code: 'listing_read', stage: 'photos' });
  const rejected = browserActionError(new VintedListingReadError('photo_upload_rejected', 429));
  assert.deepEqual(rejected, {
    kind: 'error',
    code: 'listing_read',
    stage: 'photo_upload_rejected',
    httpStatus: 429,
  });
  for (const [stage, expected, httpStatus] of [
    ['photo_upload_rejected', 'photo_upload_rejected', 429],
    ['photo_upload_other_form', 'photo_upload_other_form', 'private response'],
    ['photo_upload_pending', 'photo_upload_pending', 600],
    ['photos', 'photos'],
    ['brand_open', 'brand_open'],
    ['brand_options', 'brand_options'],
    ['brand_parse', 'brand_parse'],
    ['brand_search', 'brand_search'],
    ['brand_match', 'brand_match'],
    ['brand_choice', 'brand_choice'],
    ['brand_selected', 'brand_selected'],
    ['package_options', 'package_options'],
    ['package_label', 'package_label'],
    ['package_parse', 'package_parse'],
    ['package_match', 'package_match'],
    ['package_choice', 'package_choice'],
    ...vintedListingReadSteps
      .filter((stage) => /^(?:size|condition|color|material)_|_close$/.test(stage))
      .map((stage) => [stage, stage] as const),
    ['private page text', null],
  ] as const) {
    const browser = isolatedBrowserActions({
      request: async (input) => {
        if (input.action === 'start') return { id: '00000000-0000-0000-0000-000000000001' };
        if (input.action === 'poll')
          return { kind: 'error', code: 'listing_read', stage, httpStatus };
        return null;
      },
    });
    await assert.rejects(
      browser.readListingContent!('123', '98765', () => Promise.resolve()),
      (error) =>
        expected
          ? error instanceof VintedListingReadError &&
            error.step === expected &&
            error.httpStatus === (httpStatus === 429 ? 429 : undefined)
          : !(error instanceof VintedListingReadError) &&
            !String((error as Error).message).includes('private'),
    );
  }
});

test('an unexpected browser failure crosses the transport only as a short safe description', async () => {
  class TimeoutError extends Error {
    override name = 'TimeoutError';
  }
  assert.equal(
    unexpectedFailureDetail(new Error('Browserseite fehlt')),
    'Error: Browserseite fehlt',
  );
  // Meldungen mit Ziffern, Adressen oder Selektoren entfallen; die Fehlerart bleibt.
  for (const message of [
    'page.goto: Timeout 15000ms exceeded',
    'waiting for locator("#content input[name=title]")',
    'https://www.vinted.de/items/98765/edit',
    'token eyJhbGciOi',
  ])
    assert.equal(unexpectedFailureDetail(new TimeoutError(message)), 'TimeoutError');
  assert.equal(unexpectedFailureDetail('text'), 'Unknown');
  assert.deepEqual(browserActionError(new TimeoutError('page.goto: Timeout 15000ms exceeded')), {
    kind: 'error',
    code: 'failed',
    reason: 'TimeoutError',
  });
  for (const [reason, expected] of [
    ['Error: Browserseite fehlt', 'Error: Browserseite fehlt'],
    ['TimeoutError', 'TimeoutError'],
    ['Error: https://www.vinted.de/items/98765', null],
    ['Error: token eyJhbGciOi', null],
    ['x'.repeat(200), null],
  ] as const) {
    const browser = isolatedBrowserActions({
      request: async (input) => {
        if (input.action === 'start') return { id: '00000000-0000-0000-0000-000000000001' };
        if (input.action === 'poll') return { kind: 'error', code: 'failed', reason };
        return null;
      },
    });
    await assert.rejects(
      browser.readListingContent!('123', '98765', () => Promise.resolve()),
      (error) =>
        expected
          ? error instanceof BrowserActionFailedError && error.detail === expected
          : !(error instanceof BrowserActionFailedError),
    );
  }
});

test('isolated terminal write proof survives a subsequent revocation without granting another action', async () => {
  for (const name of ['sendMessage', 'sendFavoriteMessage', 'sendFavoriteOffer'] as const) {
    let authorizations = 0;
    let starts = 0;
    const proof =
      name === 'sendFavoriteOffer'
        ? { outcome: 'sent', externalOfferId: '22' }
        : {
            outcome: 'sent',
            externalMessageId: '11',
            ...(name === 'sendFavoriteMessage' ? { conversationId: '777' } : {}),
          };
    const browser = isolatedBrowserActions({
      request: async (input) => {
        if (input.action === 'start') {
          starts++;
          return { id: '00000000-0000-0000-0000-000000000001' };
        }
        if (input.action === 'poll') return { kind: 'result', value: proof };
        return null;
      },
    });
    const authorize = async () => {
      if (++authorizations > 1) throw new Error('revoked');
    };
    if (name === 'sendMessage')
      assert.deepEqual(
        await browser.sendMessage?.(
          '123',
          { externalConversationId: '777', text: 'Hallo', attachment: null },
          authorize,
        ),
        proof,
      );
    else if (name === 'sendFavoriteMessage')
      assert.deepEqual(
        await browser.sendFavoriteMessage?.(
          '123',
          { recipientId: '456', itemId: '99', text: 'Danke' },
          authorize,
        ),
        proof,
      );
    else
      assert.deepEqual(
        await browser.sendFavoriteOffer?.(
          '123',
          {
            recipientId: '456',
            itemId: '99',
            text: 'Danke',
            conversationId: '777',
            transactionId: '888',
            externalMessageId: '11',
            offer: { type: 'amount', value: 5 },
          },
          authorize,
          async () => true,
        ),
        proof,
      );
    await assert.rejects(
      browser.sendMessage?.(
        '123',
        { externalConversationId: '777', text: 'Noch einmal', attachment: null },
        authorize,
      ) ?? Promise.reject(),
      /revoked/,
    );
    assert.equal(starts, 1);
  }
});

test('isolated terminal reads still require current authorization', async () => {
  let authorizations = 0;
  const browser = isolatedBrowserActions({
    request: async (input) =>
      input.action === 'start'
        ? { id: '00000000-0000-0000-0000-000000000001' }
        : { kind: 'result', value: [] },
  });
  await assert.rejects(
    browser.readFavoriteEvents?.('123', async () => {
      if (++authorizations > 1) throw new Error('revoked');
    }) ?? Promise.reject(),
    /revoked/,
  );
});

test('isolated inbox supports a manual reply and both favorite phases with central price approval', async () => {
  const message = { externalConversationId: '777', text: 'Hallo', attachment: null };
  const favorite = { recipientId: '456', itemId: '99', text: 'Danke!' };
  const offer = {
    ...favorite,
    conversationId: '777',
    transactionId: '888',
    externalMessageId: '11',
    offer: { type: 'amount' as const, value: 5 },
  };
  let priceChecks = 0;
  let offerWrites = 0;
  let authorizations = 0;
  const runtime = new BrowserSessionCommands({
    version: () => 'fixture',
    sendMessage: async (account, command, authorize) => {
      assert.equal(account, '123');
      assert.deepEqual(command, message);
      await authorize();
      return { outcome: 'sent', externalMessageId: '11' };
    },
    readFavoriteEvents: async (_account, authorize) => {
      await authorize();
      return [];
    },
    sendFavoriteMessage: async (account, command, authorize) => {
      assert.equal(account, '123');
      assert.deepEqual(command, favorite);
      await authorize();
      return {
        outcome: 'sent',
        externalMessageId: '11',
        conversationId: '777',
        transactionId: '888',
      };
    },
    sendFavoriteOffer: async (_account, command, authorize, confirmPrice) => {
      assert.deepEqual(command, offer);
      await authorize();
      if (!(await confirmPrice(4000, 3500)))
        return { outcome: 'skipped', errorCode: 'price_unconfirmed' };
      offerWrites++;
      return { outcome: 'sent', externalOfferId: '22' };
    },
  });
  const browser = isolatedBrowserActions({ request: (input) => runtime.request(input) });
  const authorize = async () => {
    authorizations++;
  };
  assert.deepEqual(await browser.sendMessage?.('123', message, authorize), {
    outcome: 'sent',
    externalMessageId: '11',
  });
  assert.deepEqual(await browser.readFavoriteEvents?.('123', authorize), []);
  assert.deepEqual(await browser.sendFavoriteMessage?.('123', favorite, authorize), {
    outcome: 'sent',
    externalMessageId: '11',
    conversationId: '777',
    transactionId: '888',
  });
  assert.deepEqual(
    await browser.sendFavoriteOffer?.('123', offer, authorize, async (original, offered) => {
      assert.equal(original, 4000);
      assert.equal(offered, 3500);
      priceChecks++;
      return true;
    }),
    { outcome: 'sent', externalOfferId: '22' },
  );
  assert.equal(priceChecks, 1);
  assert.equal(offerWrites, 1);
  assert.ok(authorizations >= 12);
  await assert.rejects(
    browser.sendFavoriteOffer?.('123', offer, authorize, async () => false) ?? Promise.reject(),
  );
  assert.equal(offerWrites, 1);
});

test('isolated results reject success without message/offer evidence and retain a versioned inbox batch', () => {
  for (const name of ['sendMessage', 'sendFavoriteMessage', 'sendFavoriteOffer'] as const) {
    assert.throws(() => validateBrowserResult(name, { outcome: 'sent' }));
    assert.throws(() =>
      validateBrowserResult(name, {
        outcome: 'sent',
        externalMessageId: '11',
        externalOfferId: '22',
        script: 'unexpected',
      }),
    );
  }
  assert.deepEqual(validateBrowserResult('readFavoriteEvents', []), []);
});

test('isolated import preserves central authorizations, article cache and inbox events without a nested RPC', async () => {
  let authorizations = 0;
  const stages: unknown[] = [];
  const snapshot: VintedAccountImport = {
    identity: { id: '12', username: 'fixture' },
    observedAt: '2026-10-08T00:00:00Z',
    entries: [],
    inboxEvents: {
      version: 1,
      observedAt: '2026-10-08T00:00:00.000Z',
      complete: true,
      coveredConversationIds: ['777'],
      events: [
        {
          externalId: 'message:10',
          externalConversationId: '777',
          occurredAt: '2026-10-07T23:59:00.000Z',
          direction: 'inbound',
          source: 'conversation_snapshot',
        },
        {
          externalId: `payment_message:event:${'ab'.repeat(32)}`,
          externalConversationId: '777',
          occurredAt: '2026-10-07T23:59:30.000Z',
          direction: 'inbound',
          source: 'conversation_snapshot',
        },
      ],
    },
    areas: {
      profile: { status: 'complete' },
      publications: { status: 'complete' },
      conversations: { status: 'complete' },
      messages: { status: 'complete' },
      sales: { status: 'complete' },
      feedback: { status: 'complete' },
    },
  };
  const runtime = new BrowserSessionCommands({
    version: () => '',
    importAccount: async (authorize, onStage, previous, _target, publications) => {
      assert.equal(publications?.length, 0);
      if (previous?.length) {
        assert.equal(previous[0]?.itemTitle, 'Vintage Jacke');
        assert.equal(previous[0]?.saleTrackingVersion, 3);
        assert.deepEqual(previous[0]?.shippingCarrier, { shipmentId: '987', name: 'DHL' });
      }
      await authorize();
      await onStage?.('profile');
      await onStage?.('publications', { current: 20, total: 100 });
      await onStage?.('conversations', { current: 25, total: null });
      await authorize();
      return snapshot;
    },
  });
  const browser = isolatedBrowserActions({ request: (input) => runtime.request(input) });
  assert.deepEqual(
    await browser.importAccount?.(
      async () => {
        authorizations++;
      },
      async (stage, progress) => {
        stages.push([stage, progress]);
      },
      [
        {
          externalId: '777',
          sourceUpdatedAt: snapshot.observedAt,
          detailCheckedAt: snapshot.observedAt,
          saleTrackingVersion: 3,
          saleTransactionId: '71',
          saleSellerId: '123',
          shippingCarrier: { shipmentId: '987', name: 'DHL' },
          text: null,
          occurredAt: null,
          itemId: '99',
          itemTitle: 'Vintage Jacke',
          itemImageUrl: null,
          itemPrice: 40,
          itemCurrency: 'EUR',
          transactionStatus: 'Offen',
        },
      ],
    ),
    snapshot,
  );
  assert.ok(authorizations >= 5);
  assert.deepEqual(stages, [
    ['profile', undefined],
    ['publications', { current: 20, total: 100 }],
    ['conversations', { current: 25, total: null }],
  ]);
  // Dieselbe Sitzung verarbeitet einen weiteren Auftrag ohne Browserstart.
  assert.deepEqual(await browser.importAccount?.(async () => undefined), snapshot);
});

test('revoked central authorization prevents the write and cancels the pending action', async () => {
  let writes = 0;
  let checks = 0;
  const runtime = new BrowserSessionCommands({
    version: () => '',
    updateProfileAbout: async (_id, _about, authorize) => {
      await authorize();
      writes++;
      return 'confirmed';
    },
  });
  const browser = isolatedBrowserActions({ request: (input) => runtime.request(input) });
  await assert.rejects(
    browser.updateProfileAbout?.('12', 'fixture', async () => {
      if (++checks === 3) throw new Error('revoked');
    }) ?? Promise.reject(),
    /revoked/,
  );
  assert.equal(writes, 0);
});

test('registration action crosses the transport only with accepted terms and fixed fields', async () => {
  const registrations: unknown[] = [];
  const browser = {
    version: () => 'fixture',
    register: async (details: unknown) => {
      registrations.push(details);
      return 'submitted';
    },
  } as unknown as import('../src/cloud-browser-contracts.ts').BrowserInfo;
  const details = {
    username: 'synthetic1',
    email: 'synthetic@example.com',
    password: 'secret12',
    termsAccepted: true,
  };
  for (const argumentsList of [
    [{ ...details, termsAccepted: false }],
    [{ ...details, newsletter: true }],
    [details, 'extra'],
  ])
    await assert.rejects(
      executeBrowserAction(
        browser,
        { name: 'register', arguments: argumentsList },
        async () => undefined,
        async () => undefined,
      ),
    );
  assert.deepEqual(registrations, []);
  assert.equal(
    await executeBrowserAction(
      browser,
      { name: 'register', arguments: [details] },
      async () => undefined,
      async () => undefined,
    ),
    'submitted',
  );
  assert.deepEqual(registrations, [details]);
  assert.equal(validateBrowserResult('register', 'submitted'), 'submitted');
  assert.throws(() => validateBrowserResult('register', 'verification_required'));
});

test('fixed browser actions reject scripts, URLs, extra arguments and unknown fields', async () => {
  for (const input of [
    { name: 'evaluate', arguments: ['process.env'] },
    { name: 'identify', arguments: [], script: 'process.env' },
    { name: 'readProfileAbout', arguments: ['https://other.invalid'] },
    { name: 'type', arguments: ['fixture', 'extra'] },
  ])
    await assert.rejects(
      executeBrowserAction(
        { version: () => '' },
        input,
        async () => undefined,
        async () => undefined,
      ),
    );
});

test('foreign write targets and malformed import entries never cross the result boundary', () => {
  assert.throws(() =>
    validateBrowserResult('identify', { id: '12', username: 'fixture', workspaceId: 'other' }),
  );
  assert.throws(() =>
    validateBrowserResult('importAccount', {
      identity: { id: '12', username: 'fixture' },
      entries: [],
      workspaceId: 'other',
    }),
  );
  assert.throws(() => validateBrowserResult('updateListing', 'anything'));
  assert.throws(() => validateBrowserResult('updateListing', ['confirmed']));
  assert.throws(() => validateBrowserResult('capture', '*'.repeat(1024)));
});

test('malformed diagnostics from a compromised interpreter are rejected before persistence or logging', () => {
  const snapshot = {
    identity: { id: '12', username: 'fixture' },
    observedAt: new Date().toISOString(),
    entries: [],
    areas: Object.fromEntries(
      ['profile', 'publications', 'conversations', 'messages', 'sales', 'feedback'].map((area) => [
        area,
        { status: 'complete' },
      ]),
    ),
  };
  assert.deepEqual(
    validateBrowserResult('importAccount', {
      ...snapshot,
      browserReadFailures: ['navigation'],
      sourceReadFailures: [{ area: 'messages', issue: 'http_status', status: 404 }],
      listingReadFailures: ['accessory_department_parse'],
      rejectedSaleIds: ['13'],
      sourceRequestCount: 2,
    }),
    {
      ...snapshot,
      browserReadFailures: ['navigation'],
      sourceReadFailures: [{ area: 'messages', issue: 'http_status', status: 404 }],
      listingReadFailures: ['accessory_department_parse'],
      rejectedSaleIds: ['13'],
      sourceRequestCount: 2,
    },
  );
  for (const diagnostics of [
    { browserReadFailures: {} },
    { browserReadFailures: ['private-text'] },
    { sourceReadFailures: {} },
    { listingReadFailures: 'accessory_department_parse' },
    { listingReadFailures: ['private-text'] },
    { listingReadFailures: Array(11).fill('accessory_department_parse') },
    { sourceReadFailures: [{ area: 'other', issue: 'http_status', status: 404 }] },
    { sourceReadFailures: [{ area: 'messages', issue: 'http_status', status: '404' }] },
    { sourceReadFailures: [{ area: 'messages', issue: 'private-text' }] },
    { sourceReadFailures: [{ area: 'messages', issue: 'http_status', status: 99 }] },
    { sourceReadFailures: [{ area: 'messages', issue: 'http_status', status: 600 }] },
    { sourceReadFailures: [{ area: 'messages', issue: 'http_status', status: 404.5 }] },
    { sourceReadFailures: [{ area: 'messages', issue: 'http_status', url: 'private-url' }] },
    { sourceReadFailures: Array(9).fill({ area: 'messages', issue: 'http_status', status: 404 }) },
    { rejectedSaleIds: ['other/workspace'] },
    { sourceRequestCount: -1 },
    { areas: { ...snapshot.areas, messages: { status: ['complete'] } } },
    { areas: { ...snapshot.areas, messages: { status: 'partial', retryAfter: {} } } },
  ])
    assert.throws(() => validateBrowserResult('importAccount', { ...snapshot, ...diagnostics }));
});

test('public challenge errors survive the isolated transport without private messages', async () => {
  const runtime = new BrowserSessionCommands({
    version: () => '',
    identify: async () => {
      throw new VintedInteractionRequiredError();
    },
  });
  const browser = isolatedBrowserActions({ request: (input) => runtime.request(input) });
  await assert.rejects(browser.identify?.() ?? Promise.reject(), VintedInteractionRequiredError);
});

test('stolen or stale task IDs and out-of-order acknowledgments are rejected', async () => {
  const runtime = new BrowserSessionCommands({ version: () => '', identify: async () => null });
  const started = (await runtime.request({
    action: 'start',
    operation: { name: 'identify', arguments: [] },
  })) as { id: string };
  await assert.rejects(runtime.request({ action: 'poll', id: 'other-task', sequence: 0 }));
  await assert.rejects(runtime.request({ action: 'poll', id: started.id, sequence: 99 }));
  await runtime.request({ action: 'cancel', id: started.id });
});

test('isolated import passes validated publication ages through the real command channel', async () => {
  const publications = [
    {
      externalId: '41',
      publicationState: 'draft' as const,
      createdAt: '2026-10-01T08:00:00.000Z',
      occurredAt: null,
      publicationAge: { value: 2, unit: 'day' as const, observedAt: '2026-10-15T10:00:00Z' },
      checkedAt: '2026-10-15T10:00:00Z',
    },
  ];
  const largerCache = [
    ...publications,
    ...Array.from({ length: 1000 }, (_, i) => ({
      ...publications[0]!,
      externalId: String(1000 + i),
      descriptionAttemptedAt: '2026-10-15T10:01:00Z',
    })),
  ];
  let received: unknown;
  const snapshot = {
    identity: { id: '123', username: 'test' },
    observedAt: '2026-10-16T10:00:00Z',
    entries: [],
    areas: Object.fromEntries(
      ['profile', 'publications', 'conversations', 'messages', 'sales', 'feedback'].map((area) => [
        area,
        { status: 'complete' },
      ]),
    ),
  } as unknown as VintedAccountImport;
  const runtime = new BrowserSessionCommands({
    version: () => '',
    importAccount: async (_authorize, _stage, _previous, _requested, cached) => {
      received = cached;
      return snapshot;
    },
  });
  const browser = isolatedBrowserActions({ request: (input) => runtime.request(input) });
  await browser.importAccount?.(async () => undefined, undefined, [], undefined, largerCache);
  assert.deepEqual(received, largerCache);
  await assert.rejects(
    executeBrowserAction(
      { version: () => '' },
      {
        name: 'importAccount',
        arguments: [
          [],
          null,
          [
            {
              ...publications[0],
              publicationAge: { ...publications[0]!.publicationAge, value: -1 },
            },
          ],
        ],
      },
      async () => undefined,
      async () => undefined,
    ),
    /Inseratcache/,
  );
  for (const values of [
    { publicationState: 'published' },
    { publicationState: null },
    { publicationState: true },
    { createdAt: false },
    { createdAt: 'not-a-date' },
  ]) {
    await assert.rejects(
      executeBrowserAction(
        {
          version: () => '',
          importAccount: async () => assert.fail('invalid cache reached browser'),
        },
        { name: 'importAccount', arguments: [[], null, [{ ...publications[0], ...values }]] },
        async () => undefined,
        async () => undefined,
      ),
    );
  }
});

test('cached descriptions from the import writer reach the next isolated import unchanged', async () => {
  const sessionId = '44444444-4444-4444-8444-444444444444';
  const scope = {
    workspaceId: '11111111-1111-4111-8111-111111111111',
    connectionId: '22222222-2222-4222-8222-222222222222',
    userId: '33333333-3333-4333-8333-333333333333',
    userAccessToken: '',
    syncRead: {
      operationId: '55555555-5555-4555-8555-555555555555',
      runnerId: '66666666-6666-4666-8666-666666666666',
      workerEpoch: 1,
      sessionId,
      expiresAt: '2099-11-03T08:06:30.000Z',
      absoluteExpiresAt: '2099-11-03T08:20:00.000Z',
    },
  };
  const cached = [
    {
      text: '  Originaltext\r\nmit\tZeilen und Leerzeichen  ',
      descriptionReadAt: '2026-11-03T08:00:00.000Z',
      descriptionSourceUpdatedAt: '2026-11-02T10:00:00.000Z',
      listingContent: listingCurrentContentFixture().content,
      listingDetailsReadAt: '2026-11-03T08:00:00.000Z',
      listingDetailsSourceUpdatedAt: '2026-11-02T10:00:00.000Z',
    },
    { text: '', descriptionReadAt: null, descriptionSourceUpdatedAt: null },
    { text: 'a'.repeat(2000), descriptionReadAt: null, descriptionSourceUpdatedAt: null },
  ];
  let requests = 0;
  const writer = new SupabaseVintedImportWriter({
    url: 'https://database.test',
    publishableKey: 'fixture-publishable-key',
    serviceRoleKey: 'fixture-service-role-key',
    fetch: async (input) => {
      requests++;
      const path = new URL(String(input)).pathname;
      if (path === '/rest/v1/rpc/marketplace_sync_check')
        return Response.json({ active: true, sessionId });
      assert.equal(path, '/rest/v1/rpc/marketplace_publication_versions');
      return Response.json(
        cached.map((entry, index) => ({
          external_id: String(41 + index),
          flipbase_published_at: null,
          body: { textState: 'loaded', ...entry },
        })),
      );
    },
  });
  const publications = await writer.publicationVersions(scope, sessionId);
  assert.equal(requests, 2);
  assert.deepEqual(
    publications.map((entry) => ({
      text: entry.description,
      descriptionReadAt: entry.descriptionReadAt,
      descriptionSourceUpdatedAt: entry.descriptionSourceUpdatedAt,
      ...('listingContent' in entry
        ? {
            listingContent: entry.listingContent,
            listingDetailsReadAt: entry.listingDetailsReadAt,
            listingDetailsSourceUpdatedAt: entry.listingDetailsSourceUpdatedAt,
          }
        : {}),
    })),
    cached,
  );
  const snapshot = {
    identity: { id: '123', username: 'fixture' },
    observedAt: '2026-11-03T08:05:00.000Z',
    entries: [],
    areas: Object.fromEntries(
      ['profile', 'publications', 'conversations', 'messages', 'sales', 'feedback'].map((area) => [
        area,
        { status: 'complete' },
      ]),
    ),
  } as unknown as VintedAccountImport;
  let imports = 0;
  const commands = new BrowserSessionCommands({
    version: () => 'fixture',
    importAccount: async (_authorize, _onStage, _previous, _requested, received) => {
      imports++;
      assert.deepEqual(received, publications);
      return snapshot;
    },
  });
  const browser = isolatedBrowserActions({ request: (input) => commands.request(input) });
  assert.deepEqual(
    await browser.importAccount?.(async () => undefined, undefined, [], undefined, publications),
    snapshot,
  );
  assert.equal(imports, 1);
});

test('isolated import rejects malformed cached descriptions and metadata before any provider read', async () => {
  const publication = {
    externalId: '41',
    occurredAt: null,
    publicationAge: null,
    checkedAt: null,
    description: 'Bestätigter Text',
    descriptionReadAt: null,
    descriptionSourceUpdatedAt: null,
  };
  for (const changes of [
    { description: null },
    { listingContent: { categoryId: '2738' } },
    { listingDetailsReadAt: 'not-a-date' },
    { listingDetailsSourceUpdatedAt: false },
    { listingDetailsAttemptedAt: {} },
    { description: 123 },
    { description: {} },
    { description: 'a'.repeat(2001) },
    { description: '\u0000' },
    { description: '\u001b' },
    { description: '\u007f' },
    { descriptionReadAt: false },
    { descriptionReadAt: 'not-a-date' },
    { descriptionReadAt: '2026-11-03T08:00:00Z'.padEnd(65, ' ') },
    { descriptionSourceUpdatedAt: false },
    { descriptionSourceUpdatedAt: 'not-a-date' },
    { descriptionSourceUpdatedAt: {} },
    { descriptionSourceUpdatedAt: '2026-11-03T08:00:00Z'.padEnd(65, ' ') },
    { unexpectedDescriptionField: 'not part of the contract' },
  ]) {
    await assert.rejects(
      executeBrowserAction(
        {
          version: () => 'fixture',
          importAccount: async () => assert.fail('invalid cached fields reached the provider'),
        },
        { name: 'importAccount', arguments: [[], null, [{ ...publication, ...changes }]] },
        async () => undefined,
        async () => undefined,
      ),
    );
  }
});

test('isolated import keeps pending chat activity with a null detail check through the browser action boundary', async () => {
  const previous = {
    externalId: '51',
    sourceUpdatedAt: '2026-10-04T09:45:00.000Z',
    detailCheckedAt: null,
    text: 'Passt, danke!',
    occurredAt: '2026-10-03T08:00:00.000Z',
  };
  const snapshot = (await executeBrowserAction(
    {
      version: () => '',
      importAccount: async (_authorize, _onStage, versions) =>
        parseVintedAccountImport(
          { id: '123', username: 'testkonto' },
          { user: { id: 123 } },
          [],
          [
            {
              id: 51,
              updated_at: '2026-10-04T09:45:00.000Z',
              description: 'Dieser Artikel ist nicht mehr verfügbar.',
            },
          ],
          [],
          '2026-10-04T10:00:00.000Z',
          versions,
        ),
    },
    { name: 'importAccount', arguments: [[previous], null, []] },
    async () => undefined,
    async () => undefined,
  )) as VintedAccountImport;
  const conversation = snapshot.entries.find((entry) => entry.kind === 'conversation');
  assert.equal(conversation?.body['text'], 'Passt, danke!');
  assert.equal(conversation?.body['occurredAt'], '2026-10-03T08:00:00.000Z');
  assert.equal(conversation?.body['detailCheckedAt'], null);
});

test('überträgt die Käuferrolle nur gebunden an eine bestätigte Gesprächsversion', async () => {
  const time = '2026-10-04T09:45:00.000Z';
  const previous = {
    externalId: '51',
    sourceUpdatedAt: time,
    detailCheckedAt: time,
    text: null,
    occurredAt: time,
    itemId: '81',
    partnerId: '91',
    buyerConversationId: '51',
    messagingId: messagingIdFor(51),
  };
  const result = (await executeBrowserAction(
    {
      version: () => 'fixture',
      importAccount: async (_authorize, _onStage, versions) =>
        parseVintedAccountImport(
          { id: '123', username: 'testkonto' },
          { user: { id: 123 } },
          [],
          [
            {
              id: 51,
              updated_at: time,
              messagingId: previous.messagingId,
              opposite_user: { id: 91 },
              item: { inventory_item_id: 81 },
            },
          ],
          [],
          time,
          versions,
        ),
    },
    { name: 'importAccount', arguments: [[previous], null, []] },
    async () => undefined,
    async () => undefined,
  )) as VintedAccountImport;
  const chat = result.entries.find((entry) => entry.kind === 'conversation')!;
  assert.equal(chat.body['buyerConversationId'], '51');
  validateBrowserResult('importAccount', result);
  chat.body['buyerConversationId'] = '52';
  assert.throws(() => validateBrowserResult('importAccount', result));
});

test('attempted conversation versions survive the real writer and isolated command channel without becoming checked', async () => {
  const scope = {
    workspaceId: '11111111-1111-4111-8111-111111111111',
    connectionId: '22222222-2222-4222-8222-222222222222',
    userId: '33333333-3333-4333-8333-333333333333',
    userAccessToken: '',
    syncRead: {
      operationId: '55555555-5555-4555-8555-555555555555',
      runnerId: '66666666-6666-4666-8666-666666666666',
      workerEpoch: 1,
      sessionId: '44444444-4444-4444-8444-444444444444',
      expiresAt: '2099-11-03T08:06:30.000Z',
      absoluteExpiresAt: '2099-11-03T08:20:00.000Z',
    },
  };
  const sourceUpdatedAt = '2026-11-03T08:00:00.000Z';
  const attemptedAt = '2026-11-03T08:01:00.000Z';
  const writer = new SupabaseVintedImportWriter({
    url: 'https://database.test',
    publishableKey: 'fixture-publishable-key',
    serviceRoleKey: 'fixture-service-role-key',
    fetch: async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('marketplace_sync_check'))
        return Response.json({ active: true, sessionId: scope.syncRead.sessionId });
      assert.equal(path, '/rest/v1/marketplace_account_entries');
      return Response.json(
        [attemptedAt, null].map((detailAttemptedAt, index) => ({
          external_id: String(51 + index),
          body: { sourceUpdatedAt, detailCheckedAt: null, detailAttemptedAt },
        })),
      );
    },
  });
  const previous = await writer.conversationVersions(scope, scope.syncRead.sessionId);
  assert.deepEqual(
    previous.map((version) => version.detailAttemptedAt),
    [attemptedAt, null],
  );
  const commands = new BrowserSessionCommands({
    version: () => 'fixture',
    importAccount: async (_authorize, _onStage, received) => {
      assert.deepEqual(received, previous);
      return parseVintedAccountImport(
        { id: '123', username: 'fixture' },
        { user: { id: 123 } },
        [],
        [
          { id: 51, updated_at: sourceUpdatedAt },
          { id: 52, updated_at: sourceUpdatedAt },
        ],
        [],
        '2026-11-03T08:02:00.000Z',
        received,
      );
    },
  });
  const browser = isolatedBrowserActions({ request: (input) => commands.request(input) });
  const snapshot = await browser.importAccount?.(async () => undefined, undefined, previous);
  const conversation = snapshot?.entries.find((entry) => entry.externalId === '51');
  assert.equal(conversation?.body['detailAttemptedAt'], attemptedAt);
  assert.equal(conversation?.body['detailCheckedAt'], null);
});

test('ten bounded conversation details and two thousand events pass the actual isolated inbox result boundary', async () => {
  const ids = Array.from(
    { length: 10 },
    (_, index) => '9'.repeat(30) + String(index).padStart(2, '0'),
  );
  const page = {
    url: () => 'https://www.vinted.de/',
    evaluate: async (_script: unknown, path: string) => {
      if (path.includes('/users/current')) return { user: { id: 123, login: 'fixture' } };
      if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
        return {
          conversations: ids.map((_, index) => ({
            id: messagingIdFor(index + 1),
            unread: false,
            opposite_user: { id: 91 },
          })),
          pagination: { total_pages: 1 },
        };
      const position = ids.findIndex((_, index) => path.endsWith(messagingIdFor(index + 1)));
      if (position >= 0)
        return {
          id: messagingIdFor(position + 1),
          core_id_deprecated: ids[position],
          is_unread_by_current_user: false,
          opposite_users: [{ data: { id: 91 } }],
          messages: Array.from({ length: 200 }, (_, index) => ({
            conversation_id: messagingIdFor(position + 1),
            data: {
              entity_type: 'offer_request_message',
              id: '8'.repeat(28) + String(position * 200 + index).padStart(4, '0'),
              entity: { user_id: 91, body: 'Hallo' },
              created_at_ts: '2026-10-08T08:01:00.000Z',
            },
          })),
        };
      return { items: [], user_feedbacks: [], pagination: { total_pages: 1 } };
    },
  } as unknown as Parameters<typeof readVintedAccountImport>[0];
  const commands = new BrowserSessionCommands({
    version: () => 'fixture',
    importAccount: (authorize, onStage) => readVintedAccountImport(page, authorize, onStage),
  });
  const browser = isolatedBrowserActions({ request: (input) => commands.request(input) });
  const snapshot = await browser.importAccount?.(async () => undefined);
  assert.deepEqual(snapshot?.inboxEvents?.coveredConversationIds, ids.map(String));
  assert.equal(snapshot?.inboxEvents?.events.length, 2000);
  assert.ok(
    snapshot?.inboxEvents?.events.every(
      (event) =>
        event.externalConversationId.length === 32 &&
        /^offer_request_message:[0-9]{32}$/.test(event.externalId),
    ),
  );
  assert.ok(
    snapshot?.inboxEvents?.events.every((event) => event.notificationKind === 'offer_received'),
  );
  assert.ok(Buffer.byteLength(JSON.stringify(snapshot?.inboxEvents)) < 768 * 1024);
});

test('the inbox result boundary rejects eleven conversations, excess events and oversized batches', () => {
  const snapshot = parseVintedAccountImport(
    { id: '123', username: 'fixture' },
    { user: { id: 123 } },
    [],
    [],
    [],
    '2026-11-03T08:00:00.000Z',
  );
  const event = {
    externalId: 'message:1',
    externalConversationId: '700',
    occurredAt: snapshot.observedAt,
    direction: 'inbound',
    source: 'conversation_snapshot',
  };
  const batch = {
    version: 1,
    observedAt: snapshot.observedAt,
    events: [],
    complete: true,
    coveredConversationIds: ['700'],
  };
  const longTimestamp = '2026-11-03T08:00:00.' + '0'.repeat(43) + 'Z';
  assert.equal(longTimestamp.length, 64);
  assert.ok(Number.isFinite(Date.parse(longTimestamp)));
  for (const changes of [
    { coveredConversationIds: Array.from({ length: 11 }, (_, index) => String(700 + index)) },
    { events: Array.from({ length: 2001 }, () => event) },
    {
      events: Array.from({ length: 2000 }, () => ({
        ...event,
        externalId: 'offer_request_message:' + '9'.repeat(768),
        externalConversationId: '9'.repeat(32),
        occurredAt: longTimestamp,
      })),
    },
  ])
    assert.throws(
      () =>
        validateBrowserResult('importAccount', {
          ...snapshot,
          inboxEvents: { ...batch, ...changes },
        }),
      /Ungültige Postfachereignisse/,
    );
});

test('the isolated inbox boundary preserves legacy events and enforces optional notification kind source bindings', () => {
  const snapshot = parseVintedAccountImport(
    { id: '123', username: 'fixture' },
    { user: { id: 123 } },
    [],
    [],
    [],
    '2026-11-03T08:00:00.000Z',
  );
  const event = {
    externalId: 'message:1',
    externalConversationId: '700',
    occurredAt: snapshot.observedAt,
    direction: 'inbound',
    source: 'conversation_snapshot',
  };
  const check = (events: unknown[]) =>
    validateBrowserResult('importAccount', {
      ...snapshot,
      inboxEvents: {
        version: 1,
        observedAt: snapshot.observedAt,
        events,
        complete: true,
        coveredConversationIds: ['700'],
      },
    });
  assert.doesNotThrow(() => check([event]));
  assert.doesNotThrow(() => check([{ ...event, notificationKind: 'message' }]));
  assert.doesNotThrow(() =>
    check([
      { ...event, externalId: 'offer_request_message:1', notificationKind: 'offer_received' },
    ]),
  );
  assert.doesNotThrow(() =>
    check(
      Array.from({ length: 2000 }, (_, index) => ({
        ...event,
        externalConversationId: '9'.repeat(32),
        externalId: `payment_message:event:${index.toString(16).padStart(64, '0')}`,
        notificationKind: 'transaction_cancelled',
      })),
    ),
  );
  for (const changes of [
    { notificationKind: 'refund_completed' },
    { notificationKind: 'unknown' },
    { notificationKind: 'constructor' },
    { notificationKind: 'x'.repeat(10000) },
    { notificationKind: null },
    { notificationKind: undefined },
    { notificationKind: 'message', privateText: 'forbidden' },
    { externalId: 'offer_request_message:1', notificationKind: 'message' },
    { externalId: 'status_message:1', notificationKind: 'message' },
    { externalId: 'action_message:1', notificationKind: 'offer_received' },
  ])
    assert.throws(() => check([{ ...event, ...changes }]), /Ungültiges Postfachereignis/);
});

test('the conversation attempt transport rejects malformed timestamps and unknown fields before a provider call', async () => {
  const previous = {
    externalId: '51',
    sourceUpdatedAt: '2026-11-03T08:00:00.000Z',
    detailCheckedAt: null,
    text: null,
    occurredAt: null,
  };
  for (const changes of [
    { detailAttemptedAt: 123 },
    { detailAttemptedAt: false },
    { detailAttemptedAt: {} },
    { detailAttemptedAt: 'not-a-date' },
    { detailAttemptedAt: '2026-11-03T08:00:00Z'.padEnd(65, ' ') },
    { unknownAttemptField: 'not part of the contract' },
    { buyerConversationId: '52', partnerId: '91', itemId: '81' },
    { buyerConversationId: '51', partnerId: 'kein-konto', itemId: '81' },
    { buyerConversationId: '51', partnerId: '91' },
  ]) {
    await assert.rejects(
      executeBrowserAction(
        {
          version: () => 'fixture',
          importAccount: async () => assert.fail('invalid attempt reached provider'),
        },
        { name: 'importAccount', arguments: [[{ ...previous, ...changes }], null, []] },
        async () => undefined,
        async () => undefined,
      ),
    );
  }
});

test('Löschbefehle transportieren nur zwei gebundene IDs und akzeptieren keine erfundene Bestätigung', async () => {
  assert.deepEqual(
    validateBrowserResult('deleteListing', { status: 'confirmed', step: 'verify' }),
    { status: 'confirmed', step: 'verify' },
  );
  for (const value of [
    { status: 'confirmed', step: 'open' },
    { status: 'confirmed', step: 'verify', extra: true },
    { status: 'yes', step: 'verify' },
  ])
    assert.throws(() => validateBrowserResult('deleteListing', value));
  const calls: unknown[] = [];
  const result = await executeBrowserAction(
    {
      version: () => 'fixture',
      deleteListing: async (account, externalId, authorize) => {
        await authorize();
        calls.push([account, externalId]);
        return { status: 'confirmed', step: 'verify' };
      },
    },
    { name: 'deleteListing', arguments: ['123', '98765'] },
    async () => {
      calls.push('authorize');
    },
    async () => undefined,
  );
  assert.deepEqual(result, { status: 'confirmed', step: 'verify' });
  assert.deepEqual(calls, ['authorize', 'authorize', ['123', '98765']]);
});

test('isolated import forwards a validated cachedSellingTreeAccountId and rejects invalid options', async () => {
  let receivedOptions: unknown;
  const snapshot = {
    identity: { id: '123', username: 'test' },
    observedAt: '2026-10-16T10:00:00Z',
    entries: [],
    areas: Object.fromEntries(
      ['profile', 'publications', 'conversations', 'messages', 'sales', 'feedback'].map((area) => [
        area,
        { status: 'complete' },
      ]),
    ),
  } as unknown as VintedAccountImport;
  const runtime = new BrowserSessionCommands({
    version: () => '',
    importAccount: async (_authorize, _stage, _previous, _requested, _publications, options) => {
      receivedOptions = options;
      return snapshot;
    },
  });
  const browser = isolatedBrowserActions({ request: (input) => runtime.request(input) });
  await browser.importAccount?.(async () => undefined, undefined, [], undefined, [], {
    cachedSellingTreeAccountId: '123',
  });
  assert.deepEqual(receivedOptions, { cachedSellingTreeAccountId: '123' });
  for (const invalidOption of [
    { cachedSellingTreeAccountId: '0' },
    { cachedSellingTreeAccountId: 'not-numeric' },
    { cachedSellingTreeAccountId: '123', extra: true },
  ]) {
    await assert.rejects(
      executeBrowserAction(
        { version: () => '', importAccount: async () => snapshot },
        { name: 'importAccount', arguments: [[], null, [], invalidOption] },
        async () => undefined,
        async () => undefined,
      ),
    );
  }
});

test('payout page jump crosses the isolated transport only as a fixed action without arguments', async () => {
  let opened = 0;
  const browser = {
    version: () => 'fixture',
    openWalletPayout: async () => {
      opened++;
    },
  };
  const noWrite = async () => {
    throw new Error('must not write');
  };
  assert.equal(
    await executeBrowserAction(
      browser,
      { name: 'openWalletPayout', arguments: [] },
      async () => undefined,
      noWrite,
    ),
    null,
  );
  await assert.rejects(
    executeBrowserAction(
      browser,
      { name: 'openWalletPayout', arguments: ['https://evil.example'] },
      async () => undefined,
      noWrite,
    ),
  );
  assert.equal(opened, 1);
  assert.equal(validateBrowserResult('openWalletPayout', null), null);
  assert.throws(() => validateBrowserResult('openWalletPayout', 'unexpected'));
});

test('the username dialog takes only the bound numeric account ID through the transport', async () => {
  const members: string[] = [];
  const browser = {
    version: () => 'fixture',
    openUsernameChange: async (id: string) => {
      members.push(id);
    },
  };
  const run = (args: unknown[]) =>
    executeBrowserAction(
      browser,
      { name: 'openUsernameChange', arguments: args },
      async () => undefined,
      async () => {
        throw new Error('must not write');
      },
    );
  assert.equal(await run(['123']), null);
  await assert.rejects(run(['https://www.vinted.de/']));
  await assert.rejects(run([]));
  assert.deepEqual(members, ['123']);
  assert.equal(validateBrowserResult('openUsernameChange', null), null);
});

test('isolated import validates accountBan across the browser action boundary', () => {
  const base = {
    identity: { id: '123', username: 'wiehenvintage' },
    observedAt: '2026-12-06T13:00:00.000Z',
    entries: [],
    areas: {
      profile: { status: 'complete' },
      publications: { status: 'partial' },
      conversations: { status: 'complete' },
      messages: { status: 'partial' },
      sales: { status: 'partial' },
      feedback: { status: 'partial' },
    },
  };
  assert.deepEqual(
    (
      validateBrowserResult('importAccount', {
        ...base,
        accountBan: { banned: true, banDate: null },
      }) as VintedAccountImport
    ).accountBan,
    { banned: true, banDate: null },
  );
  assert.deepEqual(
    (
      validateBrowserResult('importAccount', {
        ...base,
        accountBan: { banned: false, banDate: null },
      }) as VintedAccountImport
    ).accountBan,
    { banned: false, banDate: null },
  );
  for (const invalid of [
    { banned: 'yes', banDate: null },
    { banned: false, banDate: '2026-12-20T12:00:00.000Z' },
    { banned: true, banDate: null, reason: 'extra' },
  ]) {
    assert.throws(() => validateBrowserResult('importAccount', { ...base, accountBan: invalid }));
  }
});
