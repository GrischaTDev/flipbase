import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BrowserInfo } from '../src/cloud-browser-contracts.ts';
import { validateAccountActionPayload } from '../src/marketplace-account-action-payload.ts';
import { MarketplaceAccountActionRunner } from '../src/marketplace-account-action-runner.ts';
import type { VintedAccountImport } from '../src/vinted-account-import-contracts.ts';
import { beforeVintedWrite } from '../src/vinted-write-authorization.ts';
import { accountActionFixture, entryId, sessionId } from './fixtures/marketplace-account-action.ts';
import { listingCurrentContentFixture } from './fixtures/vinted-listing-current-content.ts';

const about = 'Shop';
const profile = {
  about,
  city: 'Berlin',
  showCity: true,
  language: 'de-DE',
  country: 'Deutschland',
  imageUrl: null,
  languages: [{ id: 'de-DE', label: 'Deutsch' }],
  canUploadPhoto: true,
};
const profileChanges = { about: 'Neu', city: 'Berlin', showCity: true, language: 'de-DE' };
const listing = { ...listingCurrentContentFixture(), externalId: '456' };
const listingFields = { title: 'Schuhe', description: 'Gut erhalten', price: '20,50' };

interface RunOptions {
  /** Antwort der Datenbank je Pfad; ohne Angabe gelingt jede Ablage. */
  readonly database?: (path: string, url: URL) => Response | undefined;
  /** Die Freigabe des Auftrags wird nach so vielen Prüfungen entzogen. */
  readonly revokeAfter?: number;
  readonly target?: { entryKind?: string; body?: Record<string, unknown> };
}

/** Führt einen Kontoauftrag vollständig aus und meldet Ergebnis, Schreibbeginn und jede Ablage. */
async function runAction(
  kind: string,
  payload: Record<string, unknown>,
  browser: Partial<BrowserInfo>,
  options: RunOptions = {},
) {
  const { claim, store, calls } = accountActionFixture(kind, payload);
  Object.assign(claim.target, options.target);
  const databaseWrites: string[] = [];
  let checks = 0;
  const rpc = store.rpc.bind(store);
  store.rpc = async (name, ...args) => {
    if (name === 'vinted_shipping_plan') return { shipmentId: '78', mode: 'print' };
    if (name === 'marketplace_account_action_check' && ++checks > (options.revokeAfter ?? Infinity))
      return { active: false };
    return rpc(name, ...args);
  };
  const runner = new MarketplaceAccountActionRunner({
    url: 'https://db.example',
    serviceRoleKey: 'server',
    publishableKey: 'public',
    store,
    fetch: async (input, init) => {
      const url = new URL(String(input));
      const path = url.pathname.split('/').at(-1)!;
      if (init?.method && init.method !== 'GET') databaseWrites.push(path);
      return options.database?.(path, url) ?? Response.json(true);
    },
    broker: {
      open: async () => sessionId,
      run: async (_scope, _id, operation) => operation({ version: () => '', ...browser }),
      close: async () => undefined,
      discardUnstartedAction: async () => undefined,
    },
  });
  Reflect.set(Reflect.get(runner, 'stores') as object, 'imports', {
    conversationVersions: async () => [],
    write: async () => databaseWrites.push('import'),
  });
  await runner.run(claim);
  const finished = calls.find((call) => call.name === 'marketplace_account_action_finish')?.body;
  return {
    state: finished?.p_state,
    errorCode: finished?.p_error_code,
    result: finished?.p_result as Record<string, unknown> | null | undefined,
    began: calls.some((call) => call.name === 'marketplace_account_action_begin_write'),
    databaseWrites,
  };
}

test('Profilabruf liest nur das gebundene Konto und beginnt nie eine Änderung', async () => {
  const details = await runAction(
    'profile_details_read',
    {},
    {
      readProfileDetails: async (account) => {
        assert.equal(account, '123');
        return profile;
      },
    },
  );
  assert.equal(details.state, 'succeeded');
  assert.deepEqual(details.result, { profile });
  assert.equal(details.began, false);
  const cities = await runAction(
    'profile_cities_read',
    { query: 'Hamburg' },
    {
      searchProfileCities: async (account, query) => {
        assert.deepEqual([account, query], ['123', 'Hamburg']);
        return [{ id: '796', label: 'Hamburg' }];
      },
    },
  );
  assert.deepEqual(cities.result, { cities: [{ id: '796', label: 'Hamburg' }] });
  assert.deepEqual(cities.databaseWrites, []);
});

test('Profilaufträge lehnen fremde und falsch belegte Felder ab', () => {
  for (const [kind, payload] of [
    ['profile_details_read', { changes: profileChanges }],
    ['profile_edit_read', { about: 'Neu' }],
    [
      'profile_details_save',
      { changes: { ...profileChanges, username: 'other' }, expected: profile },
    ],
    [
      'profile_details_save',
      { changes: { ...profileChanges, showCity: 'false' }, expected: profile },
    ],
    ['profile_edit_save', { about: 42 }],
    ['profile_edit_save', { about: 'x'.repeat(2001) }],
  ] as const)
    assert.throws(() => validateAccountActionPayload(kind, payload), Error, kind);
});

test('Profiltext wird nur gegen den erwarteten Ausgangstext und bestätigt übernommen', async () => {
  for (const status of ['confirmed', 'conflict'] as const) {
    const saved = await runAction(
      'profile_edit_save',
      { about: 'Neu', expectedAbout: about },
      {
        updateProfileAbout: async (account, text, authorize, expected) => {
          assert.deepEqual([account, text, expected], ['123', 'Neu', about]);
          if (status === 'confirmed') await beforeVintedWrite(authorize);
          return status;
        },
      },
    );
    assert.equal(saved.state, status === 'confirmed' ? 'succeeded' : 'failed');
    assert.equal(saved.began, status === 'confirmed');
    assert.deepEqual(
      saved.databaseWrites,
      status === 'confirmed' ? ['marketplace_cache_profile_about'] : [],
    );
  }
});

test('Textbearbeitung bleibt an Inserat und Konto gebunden und speichert nur Bestätigtes', async () => {
  const read = await runAction(
    'listing_edit_read',
    { entryId },
    {
      readListingEdit: async (item, account) => {
        assert.deepEqual([item, account], ['456', '123']);
        return listingFields;
      },
    },
  );
  assert.deepEqual(read.result, { fields: listingFields });
  assert.deepEqual([read.began, read.databaseWrites], [false, []]);
  for (const status of ['confirmed', 'conflict', 'unconfirmed'] as const) {
    const saved = await runAction(
      'listing_edit_save',
      { entryId, fields: listingFields },
      {
        updateListing: async (item, account, fields, authorize) => {
          assert.deepEqual([item, account, fields], ['456', '123', listingFields]);
          if (status !== 'conflict') await beforeVintedWrite(authorize);
          return status;
        },
      },
    );
    assert.equal(
      saved.state,
      { confirmed: 'succeeded', conflict: 'failed', unconfirmed: 'outcome_unknown' }[status],
    );
    assert.deepEqual(
      saved.databaseWrites,
      status === 'confirmed' ? ['marketplace_cache_listing_text'] : [],
    );
  }
});

test('Inserataufträge lehnen ungültige Ziele, Zusatzfelder und Werte ab', () => {
  const content = { ...listing.content };
  const photos = { base: listing.photoUrls, desired: ['https://images1.vinted.net/fremd.jpg'] };
  for (const [kind, payload] of [
    ['listing_edit_read', { entryId: 'fremd' }],
    ['listing_edit_read', { entryId, externalId: '1' }],
    ['listing_content_read', { entryId, accountId: '1' }],
    ['listing_delete', { entryId, externalId: '1' }],
    ['listing_edit_save', { entryId, fields: { ...listingFields, title: ' ' } }],
    ['listing_edit_save', { entryId, fields: { ...listingFields, price: '0' } }],
    ['listing_edit_save', { entryId, fields: { ...listingFields, brand: 'x' } }],
    ['price_save', { entryId, expectedPriceCents: 100, priceCents: 0 }],
    ['price_save', { entryId, expectedPriceCents: 100, priceCents: 1.5 }],
    ['listing_content_save', { entryId, base: content, content, photos }],
    ['listing_content_save', { entryId, base: content, content: { ...content, title: '' } }],
    ['listing_category_read', { categoryId: 0 }],
    ['listing_category_read', { categoryId: '2738' }],
    ['listing_category_read', { categoryId: 2738, accountId: '1' }],
    ['conversations_read', { conversationId: 'fremd' }],
    ['shipping_label_request', { saleId: 'fremd' }],
  ] as const)
    assert.throws(() => validateAccountActionPayload(kind, payload), Error, kind);
});

test('Inseratabruf sichert nur den eigenen Artikel und meldet eine gescheiterte Ablage', async () => {
  const fingerprint = 'a'.repeat(64);
  const read = (externalId: string, options: RunOptions) =>
    runAction(
      'listing_content_read',
      { entryId },
      {
        readListingContent: async (account, item, authorize) => {
          assert.deepEqual([account, item], ['123', '456']);
          await authorize();
          return { ...listing, externalId };
        },
      },
      options,
    );
  const stored = (path: string) =>
    path === 'kleinanzeigen_cache_transfer_source'
      ? Response.json({ entryId, fingerprint })
      : undefined;
  const own = await read('456', { database: stored });
  assert.equal(own.state, 'succeeded');
  assert.equal(own.began, false);
  assert.equal(own.databaseWrites[0], 'kleinanzeigen_cache_transfer_source');
  const foreign = await read('457', { database: stored });
  assert.notEqual(foreign.state, 'succeeded');
  assert.deepEqual(foreign.databaseWrites, []);
  const unsaved = await read('456', {
    database: (path) =>
      path === 'kleinanzeigen_cache_transfer_source'
        ? new Response(null, { status: 500 })
        : undefined,
  });
  assert.notEqual(unsaved.state, 'succeeded');
});

test('Kategorieabruf übernimmt nur die gefragte Kategorie und nichts nach entzogener Freigabe', async () => {
  const database = (path: string, url: URL) =>
    path === 'vinted_listing_categories'
      ? Response.json(
          [
            { id: 5, parent_id: null, is_leaf: false },
            { id: 2738, parent_id: 5, is_leaf: true },
          ]
            .filter(({ id }) => url.searchParams.get('id') === `eq.${id}`)
            .map((row) => ({ ...row, tree_observed_at: '2026-11-04T12:00:00+00:00' })),
        )
      : undefined;
  let reads = 0;
  const read = (categoryId: number, options: RunOptions = {}) =>
    runAction(
      'listing_category_read',
      { categoryId: 2738 },
      {
        readListingCategory: async (account, category, path) => {
          reads++;
          assert.deepEqual([account, category, path], ['123', 2738, [5]]);
          return { ...listing.schema, categoryId };
        },
      },
      { database, ...options },
    );
  const own = await read(2738);
  assert.equal(reads, 1);
  assert.equal(own.state, 'succeeded');
  assert.equal((own.result?.fields as { categoryId: number }).categoryId, 2738);
  assert.ok(own.databaseWrites.includes('marketplace_save_vinted_category_fields'));
  assert.equal(own.began, false);
  // Die vierte Prüfung folgt auf das Lesen und steht unmittelbar vor der Ablage.
  for (const refused of [await read(1), await read(2738, { revokeAfter: 3 })]) {
    assert.notEqual(refused.state, 'succeeded');
    assert.deepEqual(refused.databaseWrites, []);
  }
  assert.equal(reads, 3);
});

test('Löschen entfernt die Lesekopie nur nach Bestätigung und bleibt ohne Ablage bestätigt', async () => {
  for (const [status, databaseFails] of [
    ['confirmed', false],
    ['confirmed', true],
    ['failed', false],
    ['outcome_unknown', false],
  ] as const) {
    const removed = await runAction(
      'listing_delete',
      { entryId },
      {
        deleteListing: async (account, item, authorize) => {
          assert.deepEqual([account, item], ['123', '456']);
          await beforeVintedWrite(authorize);
          return { status, step: 'verify' };
        },
      },
      { database: () => (databaseFails ? new Response(null, { status: 500 }) : undefined) },
    );
    assert.equal(
      removed.state,
      { confirmed: 'succeeded', failed: 'failed', outcome_unknown: 'outcome_unknown' }[status],
    );
    assert.equal(removed.databaseWrites.length, status === 'confirmed' ? 1 : 0);
    assert.equal(removed.result?.cache, databaseFails ? 'pending' : undefined);
  }
});

test('Preis- und Inhaltsänderung melden Abweichungen, ohne den gespeicherten Stand anzufassen', async () => {
  const priced = await runAction(
    'price_save',
    { entryId, expectedPriceCents: 2050, priceCents: 1000 },
    {
      updateListingPrice: async (item, account, expected, price) => {
        assert.deepEqual([item, account, expected, price], ['456', '123', 2050, 1000]);
        return { status: 'conflict', priceCents: 1800 };
      },
    },
  );
  assert.deepEqual([priced.state, priced.result?.priceCents], ['failed', 1800]);
  const { content } = listing;
  const changed = await runAction(
    'listing_content_save',
    { entryId, base: content, content: { ...content, title: 'Neu' } },
    {
      updateListingContent: async (account, item, base, desired) => {
        assert.deepEqual(
          [account, item, base.title, desired.title],
          ['123', '456', content.title, 'Neu'],
        );
        return 'conflict';
      },
    },
  );
  assert.equal(changed.state, 'failed');
  for (const refused of [priced, changed])
    assert.deepEqual([refused.began, refused.databaseWrites], [false, []]);
});

test('entzogene Freigabe verhindert Schreibbeginn, Klick und Ablage', async () => {
  let writes = 0;
  const refused = await runAction(
    'price_save',
    { entryId, expectedPriceCents: 2050, priceCents: 1000 },
    {
      updateListingPrice: async (_item, _account, _expected, _price, authorize) => {
        await beforeVintedWrite(authorize);
        writes++;
        return { status: 'confirmed' };
      },
    },
    { revokeAfter: 0 },
  );
  assert.equal(refused.state, 'failed');
  assert.deepEqual([writes, refused.began, refused.databaseWrites], [0, false, []]);
});

test('Gesprächsabruf verwirft fremde Konten und nicht vollständig gelesene Gespräche', async () => {
  const observedAt = new Date().toISOString();
  for (const [identityId, detailCheckedAt] of [
    ['999', observedAt],
    ['123', null],
  ]) {
    const snapshot: VintedAccountImport = {
      identity: { id: identityId!, username: 'konto' },
      observedAt,
      entries: [
        { kind: 'conversation', externalId: '456', sortAt: observedAt, body: { detailCheckedAt } },
      ],
      areas: {
        profile: { status: 'complete' },
        publications: { status: 'partial' },
        conversations: { status: 'complete' },
        messages: { status: 'partial' },
        sales: { status: 'partial' },
        feedback: { status: 'partial' },
      },
    };
    const refused = await runAction(
      'conversations_read',
      { conversationId: entryId },
      {
        importAccount: async (_authorize, _stage, _previous, target) => {
          assert.deepEqual(target, { accountId: '123', externalId: '456' });
          return snapshot;
        },
      },
    );
    assert.notEqual(refused.state, 'succeeded');
    assert.deepEqual(refused.databaseWrites, []);
  }
});

test('Versandauftrag speichert ohne fertigen Schein nichts und lehnt einen fremden Verkauf ab', async () => {
  const target = { entryKind: 'sale', body: { externalConversationId: '789' } };
  let requests = 0;
  const request = (saleId: string) =>
    runAction(
      'shipping_label_request',
      { saleId },
      {
        requestShippingLabel: async (account, conversation, transactionId) => {
          requests++;
          assert.deepEqual([account, conversation, transactionId], ['123', '789', '456']);
          return {
            outcome: 'failed',
            errorCode: 'label_choice_required',
            transactionId,
            shipmentId: null,
            labelType: null,
            carrierName: null,
            labelUrl: null,
            requested: false,
          };
        },
      },
      { target },
    );
  const refused = await request(entryId);
  assert.deepEqual(
    [refused.state, refused.errorCode, refused.databaseWrites],
    ['failed', 'label_choice_required', []],
  );
  const foreign = await request(sessionId);
  assert.deepEqual([foreign.state, foreign.errorCode], ['failed', 'authorization_revoked']);
  assert.equal(requests, 1);
});
