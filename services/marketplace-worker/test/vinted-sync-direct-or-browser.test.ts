import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CloudBrowserStopUncertainError,
  type BrowserInfo,
  type CloudBrowserHandle,
} from '../src/cloud-browser-contracts.ts';
import type { VintedAccountImport } from '../src/vinted-account-import-contracts.ts';
import {
  openVintedSyncDirectOrBrowser,
  type VintedReadAttempt,
} from '../src/vinted-sync-direct-or-browser.ts';
import type { VintedDirectResponse } from '../src/vinted-direct-allowed-addresses.ts';
import { VintedDirectBlockPause } from '../src/vinted-direct-block-pause.ts';

const pagination = { total_pages: 1, total_entries: 1 };
const listingContent = { title: 'Jacke', priceCents: 1000, description: 'Warm' };

function response(body: unknown, changes: Partial<VintedDirectResponse> = {}) {
  return {
    status: 200,
    isJson: true,
    isChallenge: false,
    retryAfter: null,
    failure: null,
    body: JSON.stringify(body),
    ...changes,
  };
}
function vinted(path: string): VintedDirectResponse {
  if (path === '/api/v2/users/current') return response({ user: { id: 123, login: 'testkonto' } });
  if (path.startsWith('/api/v2/wardrobe/'))
    return response({
      items: [
        {
          id: 41,
          user_id: 123,
          title: 'Jacke',
          description: 'Warm',
          path: '/items/41-jacke',
          is_visible: true,
        },
      ],
      pagination,
    });
  if (path === '/items/41-jacke')
    return {
      status: 200,
      isJson: false,
      isHtml: true,
      isChallenge: false,
      retryAfter: null,
      failure: null,
      body: '<link rel="canonical" href="https://www.vinted.de/items/41-jacke"/><div data-testid="item-attributes-upload_date"><div class="details-list__item-value"><span>Hochgeladen</span></div><div class="details-list__item-value" itemProp="upload_date"><span>4 Tagen</span></div></div>',
    };
  if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
    return response({ conversations: [], pagination: { total_pages: 0 } });
  if (path.startsWith('/api/v2/feedbacks')) return response({ user_feedbacks: [], pagination });
  if (path.startsWith('/web/api/notifications/'))
    return response({ notifications: [], pagination });
  return response({}, { status: 404 });
}

interface Setup {
  answer?: (path: string) => VintedDirectResponse;
  accessExpiresAt?: number | null;
  policy?: VintedDirectBlockPause;
  startBrowser?: () => Promise<CloudBrowserHandle>;
  waitForBrowser?: () => Promise<void>;
}
function setup({
  answer = vinted,
  accessExpiresAt,
  policy,
  startBrowser,
  waitForBrowser,
}: Setup = {}) {
  const events: string[] = [];
  const paths: string[] = [];
  const attempts: VintedReadAttempt[] = [];
  const browserSnapshot = {
    identity: { id: '123' },
    entries: [],
  } as unknown as VintedAccountImport;
  const fallbackBrowser: BrowserInfo = {
    version: () => 'browser',
    readBuyer: async (accountId, query) => {
      events.push('browser:preview');
      assert.equal(accountId, '123');
      assert.deepEqual(query, { kind: 'item', itemId: '41' });
      return { kind: 'rate_limited', retryAt: null };
    },
    importAccount: async () => {
      events.push('browser:import');
      return browserSnapshot;
    },
    readListingPublicationState: async () => {
      events.push('browser:listing');
      return 'processing';
    },
    readFavoriteEvents: async () => {
      events.push('browser:favorites');
      return [];
    },
    readListingCatalog: async () => null as never,
  };
  const handle = openVintedSyncDirectOrBrowser({
    profileId: 'account-a',
    policy: policy ?? new VintedDirectBlockPause(),
    openDirect: async () => {
      events.push('direct:open');
      return {
        accessExpiresAt: accessExpiresAt === undefined ? Date.now() + 3_600_000 : accessExpiresAt,
        read: async (path) => {
          paths.push(path);
          return answer(path);
        },
        close: async () => {
          events.push('direct:close');
        },
      };
    },
    waitForBrowser: waitForBrowser ?? (async () => undefined),
    startBrowser:
      startBrowser ??
      (async () => {
        events.push('browser:start');
        return {
          run: (operation) => operation(fallbackBrowser),
          close: async () => {
            events.push('browser:close');
          },
        };
      }),
    stopBrowser: async () => {
      events.push('browser:stop');
    },
    release: async () => {
      events.push('release');
    },
    onAttempts: (values) => attempts.push(...values),
  });
  const sync = () =>
    handle.run((browser) =>
      browser.importAccount!(async () => undefined, undefined, [], undefined, [
        {
          externalId: '41',
          publicationState: 'active',
          listingContent,
          listingDetailsReadAt: '2026-12-18T10:00:00.000Z',
          listingDetailsAttemptedAt: '2026-12-18T10:00:00.000Z',
        } as never,
      ]),
    );
  const checkListing = () =>
    handle.run((browser) =>
      browser.readListingPublicationState!('123', '41', 'Jacke', async () => undefined),
    );
  return { handle, sync, checkListing, events, paths, attempts, browserSnapshot };
}

test('lässt die Vorschau bei abgelaufener Sitzung durch den Browser übernehmen, nie bei Fremdkonto oder Sperre', async () => {
  for (const scenario of ['expired', 'document', 'foreign', 'banned', 'limited']) {
    const { handle, events, paths } = setup({
      accessExpiresAt: scenario === 'expired' ? null : undefined,
      answer: (path) => {
        if (path === '/api/v2/users/current')
          return response({
            user: {
              id: scenario === 'foreign' ? 999 : 123,
              login: 'testkonto',
              is_account_banned: scenario === 'banned',
            },
          });
        if (scenario === 'limited')
          return response({}, { status: 429, retryAfter: '60', isChallenge: true });
        return response({}, { status: 503 });
      },
    });
    const read = () =>
      handle.run((browser) => browser.readBuyer!('123', { kind: 'item', itemId: '41' }));
    if (scenario === 'foreign' || scenario === 'banned') {
      await assert.rejects(read());
      assert.deepEqual(paths, ['/api/v2/users/current']);
    } else {
      const result = await read();
      assert.ok(result.kind === 'rate_limited');
      if (scenario === 'limited') assert.ok(result.retryAt);
    }
    await handle.close();
    assert.equal(
      events.includes('browser:preview'),
      scenario === 'expired' || scenario === 'document',
    );
    assert.equal(
      events.includes('browser:start'),
      scenario === 'expired' || scenario === 'document',
    );
  }
});

test('confirms one published item directly without a browser or a full sync', async () => {
  const { handle, checkListing, events, paths } = setup();
  assert.equal(await checkListing(), 'active');
  await handle.close();
  assert.deepEqual(paths, [
    '/api/v2/users/current',
    '/api/v2/wardrobe/123/items?page=1&per_page=20',
  ]);
  assert.deepEqual(events, ['direct:open', 'direct:close', 'release']);
});

test('only an unambiguous active listing for this account and title clears processing', async () => {
  const item = {
    id: 41,
    user_id: 123,
    title: 'Jacke',
    is_draft: false,
    is_hidden: false,
    is_closed: false,
    is_reserved: false,
    is_processing: false,
  };
  for (const [items, expected] of [
    [[item], 'active'],
    [[{ ...item, is_processing: true }], 'processing'],
    [[{ ...item, item_alert_type: 'delayed_publication' }], 'processing'],
    [[{ ...item, is_hidden: true }], 'unknown'],
    [[{ ...item, user_id: 234 }], 'unknown'],
    [[{ ...item, title: 'Hose' }], 'unknown'],
    [[{ ...item, id: 42 }], 'unknown'],
    [[item, item], 'unknown'],
    [[], 'unknown'],
  ] as const) {
    const { handle, checkListing } = setup({
      answer: (path) =>
        path.includes('/wardrobe/') ? response({ items, pagination }) : vinted(path),
    });
    assert.equal(await checkListing(), expected);
    await handle.close();
  }
});

test('stops at the page with the new listing and checks the permission before each read', async () => {
  const { handle, paths } = setup({
    answer: (path) => {
      if (!path.includes('/wardrobe/')) return vinted(path);
      return response({
        items: path.includes('page=2&')
          ? [{ id: 41, user_id: 123, title: 'Jacke', is_visible: true }]
          : [],
        pagination: { total_pages: 8 },
      });
    },
  });
  let checks = 0;
  const state = await handle.run((browser) =>
    browser.readListingPublicationState!('123', '41', 'Jacke', async () => {
      assert.equal(checks++, paths.length);
    }),
  );
  await handle.close();
  assert.equal(state, 'active');
  assert.equal(checks, 3);
  assert.equal(paths.length, 3);
});

test('does not request a wardrobe on account mismatch or start the browser when throttled', async () => {
  const wrong = setup({ answer: () => response({ user: { id: 124, login: 'other' } }) });
  assert.equal(await wrong.checkListing(), 'unknown');
  await wrong.handle.close();
  assert.deepEqual(wrong.paths, ['/api/v2/users/current']);
  const limited = setup({ answer: () => response({}, { status: 429 }) });
  await assert.rejects(limited.checkListing());
  await limited.handle.close();
  assert.deepEqual(limited.events, ['direct:open', 'direct:close', 'release']);
});

test('uses the browser for the same listing check if the session must be renewed', async () => {
  const { handle, checkListing, events } = setup({ accessExpiresAt: null });
  assert.equal(await checkListing(), 'processing');
  await handle.close();
  assert.deepEqual(events, [
    'direct:open',
    'direct:close',
    'browser:start',
    'browser:listing',
    'browser:close',
  ]);
});

test('a successful sync needs no browser, reads missing publication age directly and keeps stored details', async () => {
  const { handle, sync, events, paths, attempts } = setup();
  const snapshot = await sync();
  const listing = snapshot.entries.find((entry) => entry.kind === 'publication');
  assert.equal(snapshot.identity.id, '123');
  assert.deepEqual(listing?.body['listingContent'], listingContent);
  assert.equal(listing?.body['listingDetailsAttemptedAt'], '2026-12-18T10:00:00.000Z');
  assert.equal(listing?.body['publicationAgeCheckedAt'], snapshot.observedAt);
  assert.deepEqual(listing?.body['publicationAge'], {
    value: 4,
    unit: 'day',
    observedAt: snapshot.observedAt,
  });
  assert.ok(paths.includes('/items/41-jacke'));
  assert.deepEqual(
    await handle.run((browser) => browser.readFavoriteEvents!('123', async () => undefined)),
    [],
  );
  assert.equal(await handle.run(async (browser) => browser.readListingCatalog), undefined);
  await handle.close();
  assert.deepEqual(events, ['direct:open', 'direct:close', 'release']);
  assert.deepEqual(
    attempts.map(({ method, result }) => [method, result]),
    [['direct', 'ok']],
  );
});

test('a 403 or mismatched canonical on the optional direct item page never fails the sync or starts the browser', async () => {
  for (const itemResponse of [
    response({}, { status: 403, isJson: false }),
    {
      status: 200,
      isJson: false,
      isHtml: true,
      isChallenge: false,
      retryAfter: null,
      failure: null,
      body: '<link rel="canonical" href="https://www.vinted.de/items/99-andere"/><div data-testid="item-attributes-upload_date"><div itemProp="upload_date"><span>2 Tagen</span></div></div>',
    },
  ]) {
    const { handle, sync, events } = setup({
      answer: (path) => (path === '/items/41-jacke' ? itemResponse : vinted(path)),
    });
    const snapshot = await sync();
    const listing = snapshot.entries.find((entry) => entry.kind === 'publication');
    assert.equal(listing?.body['publicationAge'], null);
    assert.equal(listing?.body['publicationAgeCheckedAt'], snapshot.observedAt);
    await handle.close();
    assert.deepEqual(events, ['direct:open', 'direct:close', 'release']);
  }
});

for (const [name, changes, result] of [
  ['browser check', { status: 403, isChallenge: true }, 'blocked'],
  ['rejected login', { status: 401 }, 'unauthorized'],
  ['refusal', { status: 403 }, 'forbidden'],
  ['connection failure', { status: 0, failure: 'network' }, 'network'],
] as const)
  test(`The browser finishes the same sync after a ${name}`, async () => {
    const { handle, sync, events, attempts, browserSnapshot, paths } = setup({
      answer: () => response({}, changes),
    });
    assert.equal(await sync(), browserSnapshot);
    await handle.close();
    assert.equal(paths.length, 1);
    assert.deepEqual(events, [
      'direct:open',
      'direct:close',
      'browser:start',
      'browser:import',
      'browser:close',
    ]);
    assert.deepEqual(
      attempts.map((attempt) => [attempt.method, attempt.result]),
      [
        ['direct', result],
        ['browser', 'ok'],
      ],
    );
  });

test('a rejection in an optional read never stores a partial direct result', async () => {
  const { sync, events, browserSnapshot } = setup({
    answer: (path) =>
      path.startsWith('/api/v2/wallet/')
        ? response({}, { status: 403, isChallenge: true })
        : vinted(path),
  });
  assert.equal(await sync(), browserSnapshot);
  assert.ok(events.includes('browser:import'));
});

test('an expiring login goes to the browser before any request reaches Vinted', async () => {
  for (const accessExpiresAt of [null, Date.now() + 60_000]) {
    const { sync, paths, browserSnapshot } = setup({ accessExpiresAt });
    assert.equal(await sync(), browserSnapshot);
    assert.deepEqual(paths, []);
  }
});

test('an unexpected answer is checked with the browser before it can affect the account', async () => {
  const { sync, browserSnapshot } = setup({ answer: () => response({ user: null }) });
  assert.equal(await sync(), browserSnapshot);
});

test('a requested pause is respected instead of starting the browser', async () => {
  const { handle, sync, events, attempts } = setup({
    answer: () => response({}, { status: 429, retryAfter: '600' }),
  });
  await assert.rejects(sync());
  await handle.close();
  assert.equal(events.includes('browser:start'), false);
  assert.equal(attempts[0]?.result, 'rate_limited');
});

test('four blocks in a row suspend direct reads for two syncs, a success resets the count', () => {
  const policy = new VintedDirectBlockPause();
  const block = () => {
    assert.equal(policy.mayReadDirectly('a'), true);
    policy.blocked('a');
  };
  for (let count = 0; count < 4; count++) block();
  assert.deepEqual([policy.mayReadDirectly('a'), policy.mayReadDirectly('a')], [false, false]);
  assert.equal(policy.mayReadDirectly('b'), true);
  block();
  assert.equal(policy.mayReadDirectly('a'), false);
  assert.equal(policy.mayReadDirectly('a'), false);
  assert.equal(policy.mayReadDirectly('a'), true);
  policy.succeeded('a');
  block();
  assert.equal(policy.mayReadDirectly('a'), true);
});

test('an unconfirmed browser start is stopped before the profile is released', async () => {
  const { handle, sync, events } = setup({
    accessExpiresAt: null,
    startBrowser: async () => {
      throw new CloudBrowserStopUncertainError();
    },
  });
  await assert.rejects(sync(), CloudBrowserStopUncertainError);
  await handle.close();
  assert.equal(events.at(-1), 'browser:stop');
  assert.equal(events.includes('release'), false);
});

test('a closed session never starts the browser afterwards', async () => {
  let blocked!: () => void;
  const context = setup({ answer: () => response({}, { status: 403, isChallenge: true }) });
  const gate = new Promise<void>((resolve) => {
    blocked = resolve;
  });
  let calls = 0;
  const running = context.handle.run((browser) =>
    browser.importAccount!(async () => {
      if (++calls === 2) await gate;
    }),
  );
  while (calls < 2) await new Promise((resolve) => setImmediate(resolve));
  await context.handle.close();
  blocked();
  await assert.rejects(running, /Browsersitzung beendet/);
  assert.equal(context.events.includes('browser:start'), false);
});

test('The browser starts only once its slot is granted, after the direct read has ended', async () => {
  let grant!: () => void;
  const slot = new Promise<void>((resolve) => {
    grant = resolve;
  });
  let requests = 0;
  const { handle, sync, events, browserSnapshot } = setup({
    answer: () => response({}, { status: 401 }),
    waitForBrowser: () => {
      requests += 1;
      return slot;
    },
  });
  const running = sync();
  while (!requests) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ['direct:open', 'direct:close']);
  grant();
  assert.equal(await running, browserSnapshot);
  await handle.run((browser) => browser.readFavoriteEvents!('123', async () => undefined));
  assert.equal(requests, 1);
});

test('without a browser slot the profile is released and the browser never starts', async () => {
  const { handle, sync, events } = setup({
    accessExpiresAt: null,
    waitForBrowser: async () => {
      throw new Error('kein Platz');
    },
  });
  await assert.rejects(sync(), /kein Platz/);
  await handle.close();
  assert.deepEqual(events, ['direct:open', 'direct:close', 'release']);
});

test('targeted conversation read resolves an unmapped messaging UUID for a newly created chat', async () => {
  const messagingUuid = '01a29a7c-1fa7-74ea-a1d7-08599527477b';
  const { handle, events } = setup({
    answer: (path) => {
      if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
        return response({
          conversations: [
            {
              id: messagingUuid,
              is_unread_by_current_user: false,
              created_at: '2026-12-21T21:22:36Z',
              opposite_users: [{ data: { id: 999, login_name: 'marylule' } }],
              last_message: {
                conversation_id: messagingUuid,
                created_at: '2026-12-21T21:22:46Z',
                data: { content: 'Angebot gesendet' },
              },
            },
          ],
          pagination: { has_next: false },
        });
      if (path === `https://api.vinted.de/messaging/main/conversations/${messagingUuid}`)
        return response({
          id: messagingUuid,
          core_id_deprecated: 502428291743,
          is_unread_by_current_user: false,
          opposite_users: [{ data: { id: 999, login_name: 'marylule' } }],
          messages: [
            {
              conversation_id: messagingUuid,
              data: {
                entity_type: 'message',
                created_at_ts: '2026-12-21T21:22:36Z',
                entity: { id: 78719606613, user_id: 123, body: 'Hallo!' },
              },
            },
          ],
        });
      return vinted(path);
    },
  });
  const snapshot = await handle.run((browser) =>
    browser.importAccount!(
      async () => undefined,
      undefined,
      [],
      { accountId: '123', externalId: '502428291743' },
      [],
    ),
  );
  await handle.close();
  assert.deepEqual(events, ['direct:open', 'direct:close', 'release']);
  const conversation = snapshot.entries.find(
    (entry) => entry.kind === 'conversation' && entry.externalId === '502428291743',
  );
  assert.equal(conversation?.body['messagingId'], messagingUuid);
  assert.equal(conversation?.body['detailCheckedAt'], snapshot.observedAt);
});
