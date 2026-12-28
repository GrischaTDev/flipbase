import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright';
import { knownConversations } from './messaging-conversation-fixture.ts';
import { parseVintedAccountImport } from '../src/vinted-account-import.ts';
import { vintedFieldNames } from '../src/vinted-response-values.ts';
import { VintedImportReadError } from '../src/vinted-account-import-errors.ts';
import { readVintedAccountImport, importPage } from './vinted-account-import-fixture.ts';

test('provider creation dates stay separate from publication time and never sort by import or edit time', () => {
  const values = [
    { created_at_ts: 1790850600 },
    { created_at: '2026-10-01T12:30:00+02:00' },
    { created_at_ts: '1790850600000' },
    { updated_at: '2026-10-14T09:00:00Z' },
    { created_at_ts: '2026-02-30T12:00:00Z' },
    { created_at_ts: 1e30 },
    { created_at_ts: '2027-10-01T10:30:00Z' },
  ];
  for (const observedAt of ['2026-10-15T10:00:00Z', '2026-10-16T10:00:00Z']) {
    const snapshot = parseVintedAccountImport(
      { id: '123', username: 'testkonto' },
      { user: { id: 123, login: 'testkonto' } },
      values.map((value, index) => ({ id: 41 + index, user_id: 123, title: 'Artikel', ...value })),
      [],
      [],
      observedAt,
    );
    assert.deepEqual(
      snapshot.entries
        .filter((entry) => entry.kind === 'publication')
        .map((entry) => entry.body['createdAt']),
      [
        '2026-10-01T10:30:00.000Z',
        '2026-10-01T10:30:00.000Z',
        '2026-10-01T10:30:00.000Z',
        null,
        null,
        null,
        null,
      ],
    );
    const publications = snapshot.entries.filter((entry) => entry.kind === 'publication');
    assert.ok(publications.every((entry) => entry.body['occurredAt'] === null));
    assert.deepEqual(
      publications.map((entry) => entry.sortAt),
      publications.map((entry) => entry.body['createdAt'] ?? '1970-01-01T00:00:00.000Z'),
    );
  }
});

test('known drafts remain cached without publication time, age enrichment or inherited active evidence', async () => {
  const paths: string[] = [];
  const createdAt = '2026-10-01T08:00:00.000Z';
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path.startsWith('/api/v2/wardrobe/'))
        return {
          items: [
            { id: 41, user_id: 123, is_draft: true, is_visible: true, created_at: createdAt },
          ],
          pagination: { total_pages: 1 },
        };
      if (path === '/items/41') return { publicationAgeLabel: '2 Tagen' };
      return undefined;
    }),
    async () => undefined,
    undefined,
    [],
    undefined,
    {
      previousPublications: [
        {
          externalId: '41',
          publicationState: 'active',
          createdAt,
          occurredAt: '2026-10-02T10:00:00.000Z',
          publicationAge: { value: 2, unit: 'day', observedAt: '2026-10-15T10:00:00Z' },
          checkedAt: '2026-10-15T10:00:00Z',
        },
      ],
    },
  );
  const entry = snapshot.entries.find((entry) => entry.kind === 'publication')!;
  assert.ok(entry);
  assert.equal(entry.body['publicationState'], 'draft');
  assert.equal(entry.body['createdAt'], createdAt);
  assert.equal(entry.body['occurredAt'], null);
  assert.equal(entry.body['publicationAge'], null);
  assert.equal(entry.sortAt, createdAt);
  assert.deepEqual(
    paths.filter((path) => path.startsWith('/items/')),
    [],
  );
});

test('a draft becoming visible gets fresh age evidence without inheriting a publication timestamp', async () => {
  const paths: string[] = [];
  const createdAt = '2026-10-01T08:00:00.000Z';
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path.startsWith('/api/v2/wardrobe/'))
        return {
          items: [{ id: 41, user_id: 123, is_visible: true }],
          pagination: { total_pages: 1 },
        };
      if (path === '/items/41') return { publicationAgeLabel: 'vor 3 Stunden' };
      return undefined;
    }),
    async () => undefined,
    undefined,
    [],
    undefined,
    {
      previousPublications: [
        {
          externalId: '41',
          publicationState: 'draft',
          createdAt,
          occurredAt: createdAt,
          publicationAge: { value: 20, unit: 'day', observedAt: '2026-10-15T10:00:00Z' },
          checkedAt: '2099-10-15T10:00:00Z',
        },
      ],
    },
  );
  const entry = snapshot.entries.find((entry) => entry.kind === 'publication')!;
  assert.equal(entry.body['publicationState'], 'active');
  assert.equal(entry.body['occurredAt'], null);
  assert.equal(entry.body['createdAt'], createdAt);
  assert.deepEqual(entry.body['publicationAge'], {
    value: 3,
    unit: 'hour',
    observedAt: snapshot.observedAt,
  });
  assert.equal(
    entry.sortAt,
    new Date(Date.parse(snapshot.observedAt) - 3 * 60 * 60 * 1000).toISOString(),
  );
  assert.deepEqual(
    paths.filter((path) => path.startsWith('/items/')),
    ['/items/41'],
  );
});

test('hidden and unknown states do not inherit a confirmed publication timestamp', async () => {
  for (const flags of [{ is_hidden: true }, { is_visible: false }, {}]) {
    const snapshot = await readVintedAccountImport(
      importPage((path) =>
        path.startsWith('/api/v2/wardrobe/')
          ? { items: [{ id: 41, user_id: 123, ...flags }], pagination: { total_pages: 1 } }
          : undefined,
      ),
      async () => undefined,
      undefined,
      [],
      undefined,
      {
        previousPublications: [
          {
            externalId: '41',
            publicationState: 'active',
            occurredAt: '2026-10-01T10:00:00.000Z',
            publicationAge: null,
            checkedAt: null,
          },
        ],
      },
    );
    const entry = snapshot.entries.find((entry) => entry.kind === 'publication')!;
    assert.equal(entry.body['occurredAt'], null);
    assert.equal(entry.sortAt, '1970-01-01T00:00:00.000Z');
  }
});

test('delayed_publication is imported as processing before hidden and reads age once published', async () => {
  const paths: string[] = [];
  const underReview = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path.startsWith('/api/v2/wardrobe/')) {
        return {
          items: [
            {
              id: 51,
              user_id: 123,
              is_draft: false,
              is_closed: false,
              is_reserved: false,
              is_hidden: true,
              is_processing: false,
              item_alert_type: 'delayed_publication',
              title: 'Kurzarmbluse',
            },
            {
              id: 52,
              user_id: 123,
              is_draft: false,
              is_closed: true,
              is_hidden: true,
              item_alert_type: 'delayed_publication',
              title: 'Beendetes Inserat',
            },
          ],
          pagination: { total_pages: 1 },
        };
      }
      return undefined;
    }),
    async () => undefined,
  );
  const reviewEntry = underReview.entries.find(
    (entry) => entry.kind === 'publication' && entry.externalId === '51',
  )!;
  assert.equal(reviewEntry.body['publicationState'], 'processing');
  assert.equal(reviewEntry.body['occurredAt'], null);
  assert.equal(reviewEntry.body['publicationAge'], null);
  assert.equal(
    underReview.entries.some((entry) => entry.kind === 'publication' && entry.externalId === '52'),
    false,
  );
  assert.deepEqual(
    paths.filter((path) => path.startsWith('/items/')),
    [],
  );

  const publishedPaths: string[] = [];
  const published = await readVintedAccountImport(
    importPage((path) => {
      publishedPaths.push(path);
      if (path.startsWith('/api/v2/wardrobe/')) {
        return {
          items: [
            {
              id: 51,
              user_id: 123,
              is_draft: false,
              is_closed: false,
              is_reserved: false,
              is_hidden: false,
              is_processing: false,
              item_alert_type: null,
              title: 'Kurzarmbluse',
            },
          ],
          pagination: { total_pages: 1 },
        };
      }
      if (path === '/items/51') return { publicationAgeLabel: 'vor 5 Minuten' };
      return undefined;
    }),
    async () => undefined,
    undefined,
    [],
    undefined,
    {
      previousPublications: [
        {
          externalId: '51',
          publicationState: 'processing',
          occurredAt: null,
          publicationAge: null,
          checkedAt: null,
        },
      ],
    },
  );
  const activeEntry = published.entries.find(
    (entry) => entry.kind === 'publication' && entry.externalId === '51',
  )!;
  assert.equal(activeEntry.body['publicationState'], 'active');
  assert.deepEqual(activeEntry.body['publicationAge'], {
    value: 5,
    unit: 'minute',
    observedAt: published.observedAt,
  });
  assert.deepEqual(
    publishedPaths.filter((path) => path.startsWith('/items/')),
    ['/items/51'],
  );
});

test('cached relative ages keep their original sort anchor across repeated wardrobe imports', async () => {
  const cached = { value: 2, unit: 'day' as const, observedAt: '2026-10-01T10:00:00Z' };
  for (let attempt = 0; attempt < 2; attempt++) {
    const snapshot = await readVintedAccountImport(
      importPage((path) =>
        path.startsWith('/api/v2/wardrobe/')
          ? { items: [{ id: 41, user_id: 123, is_visible: true }], pagination: { total_pages: 1 } }
          : undefined,
      ),
      async () => undefined,
      undefined,
      [],
      undefined,
      {
        previousPublications: [
          {
            externalId: '41',
            publicationState: 'active',
            occurredAt: null,
            publicationAge: cached,
            createdAt: '2026-09-01T10:00:00Z',
            checkedAt: cached.observedAt,
          },
        ],
      },
    );
    const entry = snapshot.entries.find((entry) => entry.kind === 'publication')!;
    assert.equal(entry.sortAt, '2026-09-29T10:00:00.000Z');
    assert.deepEqual(entry.body['publicationAge'], cached);
  }
});

test('scheduled wardrobe import fills descriptions without navigating and reuses unchanged stored text', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-03T10:00:00Z') });
  const paths: string[] = [];
  const item = { id: 41, user_id: 123, title: 'Artikel', updated_at: '2026-11-02T08:00:00Z' };
  const page = importPage((path) => {
    paths.push(path);
    if (path.startsWith('/api/v2/wardrobe/'))
      return { items: [item], pagination: { total_pages: 1 } };
    if (path === '/api/v2/item_upload/items/41')
      return {
        item: {
          ...item,
          updated_at: '2026-11-02T08:00:00.123Z',
          description: 'Originaltext\r\nZweite Zeile',
        },
      };
    return undefined;
  });
  const first = await readVintedAccountImport(
    page,
    async () => undefined,
    undefined,
    [],
    undefined,
    {
      previousPublications: [
        {
          externalId: '41',
          occurredAt: '2026-11-01T08:00:00Z',
          publicationAge: null,
          checkedAt: null,
        },
      ],
    },
  );
  const entry = first.entries.find((entry) => entry.kind === 'publication')!;
  assert.equal(entry.body.text, 'Originaltext\nZweite Zeile');
  assert.equal(entry.body.textState, 'loaded');
  assert.equal(entry.body.descriptionSourceUpdatedAt, '2026-11-02T08:00:00.000Z');
  assert.equal(entry.body.descriptionReadAt, first.observedAt);
  assert.deepEqual(
    paths.filter((path) => path.includes('/item_upload/')),
    ['/api/v2/item_upload/items/41'],
  );
  paths.length = 0;
  const next = await readVintedAccountImport(
    page,
    async () => undefined,
    undefined,
    [],
    undefined,
    {
      previousPublications: [
        {
          externalId: '41',
          occurredAt: '2026-11-01T08:00:00Z',
          publicationAge: null,
          checkedAt: null,
          description: entry.body.text as string,
          descriptionReadAt: first.observedAt,
          descriptionSourceUpdatedAt: entry.body.descriptionSourceUpdatedAt as string,
        },
      ],
    },
  );
  assert.deepEqual(
    paths.filter((path) => path.includes('/item_upload/')),
    [],
  );
  assert.equal(
    next.entries.find((entry) => entry.kind === 'publication')?.body.text,
    entry.body.text,
  );
  // Fehlt updated_at im Kleiderschrank-Eintrag, übernimmt das Inserat die Version aus der Detailabfrage.
  const withoutListTimestamp = await readVintedAccountImport(
    importPage((path) => {
      if (path.startsWith('/api/v2/wardrobe/'))
        return {
          items: [{ id: 41, user_id: 123, title: 'Artikel' }],
          pagination: { total_pages: 1 },
        };
      if (path === '/api/v2/item_upload/items/41')
        return {
          item: {
            id: 41,
            user_id: 123,
            updated_at: '2026-11-02T08:00:00.123Z',
            description: 'Originaltext',
          },
        };
      return undefined;
    }),
    async () => undefined,
    undefined,
    [],
  );
  assert.equal(
    withoutListTimestamp.entries.find((candidate) => candidate.kind === 'publication')?.body
      .listingSourceUpdatedAt,
    '2026-11-02T08:00:00.123Z',
  );
});

test('scheduled description retries make room for an unattempted listing without exceeding the budget', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-16T10:00:00Z') });
  const items = Array.from({ length: 31 }, (_, i) => ({
    id: 41 + i,
    user_id: 123,
    title: 'Artikel',
    updated_at: '2026-12-15T10:00:00Z',
  }));
  const detailIds: number[] = [];
  let wardrobeReads = 0;
  const page = importPage((path) => {
    if (path.startsWith('/api/v2/wardrobe/')) {
      wardrobeReads++;
      return { items, pagination: { total_pages: 1, total_entries: items.length } };
    }
    if (path.startsWith('/api/v2/item_upload/items/')) {
      const id = Number(path.split('/').at(-1));
      detailIds.push(id);
      return { item: { id, user_id: 123, ...(id === 71 ? { description: 'Erreichbar' } : {}) } };
    }
    return undefined;
  });
  const input = items.map(({ id }) => ({
    externalId: String(id),
    occurredAt: '2026-12-14T10:00:00Z',
    publicationAge: null,
    checkedAt: null,
    descriptionReadAt: null as string | null,
    descriptionSourceUpdatedAt: null as string | null,
    descriptionAttemptedAt: null as string | null,
  }));
  const read = (versions: typeof input) =>
    readVintedAccountImport(page, async () => undefined, undefined, [], undefined, {
      previousPublications: versions,
    });
  const toVersions = (snapshot: Awaited<ReturnType<typeof read>>) =>
    snapshot.entries
      .filter(({ kind }) => kind === 'publication')
      .map((entry) => ({
        externalId: entry.externalId,
        occurredAt: '2026-12-14T10:00:00Z',
        publicationAge: null,
        checkedAt: null,
        ...(typeof entry.body.text === 'string' ? { description: entry.body.text } : {}),
        descriptionReadAt: (entry.body.descriptionReadAt as string | null) ?? null,
        descriptionSourceUpdatedAt:
          (entry.body.descriptionSourceUpdatedAt as string | null) ?? null,
        descriptionAttemptedAt: (entry.body.descriptionAttemptedAt as string | null) ?? null,
      }));
  const first = await read(input);
  assert.deepEqual(
    detailIds,
    items.slice(0, 30).map(({ id }) => id),
  );
  detailIds.length = 0;
  t.mock.timers.tick(5 * 60 * 1000);
  const next = await read(toVersions(first));
  assert.deepEqual(detailIds, [71]);
  assert.equal(next.entries.find(({ externalId }) => externalId === '71')?.body.text, 'Erreichbar');
  detailIds.length = 0;
  t.mock.timers.tick(5 * 60 * 1000);
  await read(toVersions(next));
  assert.deepEqual(detailIds, []);
  assert.equal(wardrobeReads, 3);
});

test('background description refresh follows provider changes, keeps known text on failure, and rejects another item or owner', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-03T10:00:00Z') });
  for (const response of [
    { item: { id: 41, user_id: 123, description: 'Geänderter Text' } },
    { item: { id: 41, user_id: null, description: 'Geänderter Text' } },
    { item: { id: 42, user_id: 123, description: 'Fremder Artikel' } },
    { item: { id: 41, user_id: 456, description: 'Fremdes Konto' } },
    { flipbaseRequestFailure: 'network' },
  ]) {
    const paths: string[] = [];
    const snapshot = await readVintedAccountImport(
      importPage((path) => {
        paths.push(path);
        if (path.startsWith('/api/v2/wardrobe/'))
          return {
            items: [{ id: 41, user_id: 123, updated_at: '2026-11-03T09:00:00Z' }],
            pagination: { total_pages: 1 },
          };
        if (path === '/api/v2/item_upload/items/41') return response;
        return undefined;
      }),
      async () => undefined,
      undefined,
      [],
      undefined,
      {
        previousPublications: [
          {
            externalId: '41',
            occurredAt: '2026-11-01T08:00:00Z',
            publicationAge: null,
            checkedAt: null,
            description: 'Gespeicherter Text',
            descriptionReadAt: '2026-11-03T08:00:00Z',
            descriptionSourceUpdatedAt: '2026-11-02T08:00:00Z',
          },
        ],
      },
    );
    const fresh =
      'item' in response &&
      response.item?.id === 41 &&
      (response.item.user_id == null || response.item.user_id === 123);
    const body = snapshot.entries.find((entry) => entry.kind === 'publication')!.body;
    assert.equal(body.text, fresh ? 'Geänderter Text' : 'Gespeicherter Text');
    assert.equal(body.textState, 'loaded');
    assert.equal(
      body.descriptionSourceUpdatedAt,
      fresh ? '2026-11-03T09:00:00.000Z' : '2026-11-02T08:00:00.000Z',
    );
    assert.deepEqual(
      paths.filter((path) => path.includes('/item_upload/')),
      ['/api/v2/item_upload/items/41'],
    );
  }
});

test('description fallback refreshes once a day without provider versions and accepts a direct complete list description', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-03T10:00:00Z') });
  for (const scenario of ['recent', 'stale', 'listed'] as const) {
    const paths: string[] = [];
    const snapshot = await readVintedAccountImport(
      importPage((path) => {
        paths.push(path);
        if (path.startsWith('/api/v2/wardrobe/'))
          return {
            items: [
              {
                id: 41,
                user_id: 123,
                ...(scenario === 'listed' ? { description: 'Text aus der Liste' } : {}),
              },
            ],
            pagination: { total_pages: 1 },
          };
        if (path === '/api/v2/item_upload/items/41')
          return { item: { id: 41, user_id: 123, description: 'Aktueller Text' } };
        return undefined;
      }),
      async () => undefined,
      undefined,
      [],
      undefined,
      {
        previousPublications: [
          {
            externalId: '41',
            occurredAt: '2026-11-01T08:00:00Z',
            publicationAge: null,
            checkedAt: null,
            description: 'Gespeicherter Text',
            descriptionReadAt:
              scenario === 'stale' ? '2026-11-02T08:00:00Z' : '2026-11-03T08:00:00Z',
          },
        ],
      },
    );
    assert.equal(
      snapshot.entries.find((entry) => entry.kind === 'publication')?.body.text,
      scenario === 'listed'
        ? 'Text aus der Liste'
        : scenario === 'stale'
          ? 'Aktueller Text'
          : 'Gespeicherter Text',
    );
    assert.equal(
      paths.filter((path) => path.includes('/item_upload/')).length,
      scenario === 'stale' ? 1 : 0,
    );
  }
});

test('background description filling stops on provider blocking and never turns a failed first read into an empty description', async () => {
  for (const reason of [
    'forbidden',
    'rate_limited',
    'network',
    'timeout',
    'provider_unavailable',
  ]) {
    const paths: string[] = [];
    const snapshot = await readVintedAccountImport(
      importPage((path) => {
        paths.push(path);
        if (path.startsWith('/api/v2/wardrobe/'))
          return {
            items: [41, 42].map((id) => ({ id, user_id: 123 })),
            pagination: { total_pages: 1 },
          };
        if (path.includes('/item_upload/')) return { flipbaseRequestFailure: reason };
        return undefined;
      }),
      async () => undefined,
      undefined,
      [],
      undefined,
      {
        previousPublications: [41, 42].map((id) => ({
          externalId: String(id),
          occurredAt: '2026-11-01T08:00:00Z',
          publicationAge: null,
          checkedAt: null,
        })),
      },
    );
    assert.deepEqual(
      paths.filter((path) => path.includes('/item_upload/')),
      ['/api/v2/item_upload/items/41'],
    );
    assert.ok(
      snapshot.entries
        .filter((entry) => entry.kind === 'publication')
        .every((entry) => entry.body.text === null && entry.body.textState === 'not_loaded'),
    );
  }
});

test('reports only field names of a provider listing, never its values', () => {
  const names = vintedFieldNames({
    id: 81,
    title: 'Privater Titel',
    catalog_id: 1223,
    brand_dto: { id: 254956, title: 'Jako' },
    photos: [{ url: 'https://images.example.test/private.jpg', is_main: true }],
    'Unsafe Key': 1,
    color1_id: 3,
  });
  assert.deepEqual(names, [
    'brand_dto',
    'brand_dto.id',
    'brand_dto.title',
    'catalog_id',
    'color1_id',
    'id',
    'photos',
    'photos.is_main',
    'photos.url',
    'title',
  ]);
  assert.doesNotMatch(JSON.stringify(names), /Privater|Jako|private\.jpg|1223/);
  assert.deepEqual(vintedFieldNames(null), []);
});

test('ein Inseratfehler verwirft keine erfolgreichen Gespräche', async () => {
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      if (path.includes('/wardrobe/')) return { flipbaseRequestFailure: 'network' };
      if (path.includes('/inbox'))
        return { conversations: [{ id: 51, unread: true }], pagination: { total_pages: 1 } };
      return undefined;
    }),
    async () => undefined,
    undefined,
    knownConversations([51]),
  );
  assert.deepEqual(snapshot.areas.publications, { status: 'failed', failure: 'network' });
  assert.equal(snapshot.areas.conversations.status, 'complete');
  assert.equal(snapshot.areas.messages.status, 'partial');
  assert.equal(snapshot.entries.filter((entry) => entry.kind === 'conversation').length, 1);
});

test('fehlerhafte Folgeseite behält gelesene Inserate ohne Vollständigkeitsbehauptung', async () => {
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      if (path.includes('/wardrobe/') && path.includes('page=1&'))
        return { items: [{ id: 41, user_id: 123 }], pagination: { total_pages: 2 } };
      if (path.includes('/wardrobe/')) return { flipbaseRequestFailure: 'rate_limited' };
      return undefined;
    }),
    async () => undefined,
  );
  assert.deepEqual(snapshot.areas.publications, { status: 'partial', failure: 'rate_limited' });
  assert.equal(
    snapshot.entries.some((entry) => entry.externalId === '41'),
    true,
  );
});

test('fehlende oder fremde Inseratzuordnung gilt nicht als vollständige leere Liste', async () => {
  for (const item of [{ id: 41 }, { id: 41, user_id: 999 }]) {
    const snapshot = await readVintedAccountImport(
      importPage((path) =>
        path.includes('/wardrobe/') ? { items: [item], pagination: { total_pages: 1 } } : undefined,
      ),
      async () => undefined,
    );
    assert.deepEqual(snapshot.areas.publications, {
      status: 'partial',
      failure: 'invalid_response',
    });
    assert.equal(snapshot.entries.filter((entry) => entry.kind === 'publication').length, 0);
  }
});

test('Seitengrenze liefert Teilstand und beendet den Abruf nach genau hundert Seiten', async () => {
  let pagesRead = 0;
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      if (!path.includes('/wardrobe/')) return undefined;
      pagesRead++;
      return { items: [{ id: pagesRead, user_id: 123 }], pagination: { total_pages: 101 } };
    }),
    async () => undefined,
  );
  assert.equal(pagesRead, 100);
  assert.equal(snapshot.entries.filter((entry) => entry.kind === 'publication').length, 100);
  assert.deepEqual(snapshot.areas.publications, { status: 'partial', failure: 'invalid_response' });
});

test('übernimmt eine vorhandene Inseratbeschreibung einschließlich leerem Text', () => {
  const result = parseVintedAccountImport(
    { id: '123', username: 'testkonto' },
    { user: { id: 123, login: 'testkonto' } },
    [
      { id: 41, user_id: 123, description: '' },
      { id: 42, user_id: 123, description: 'Gelesener Text' },
    ],
    [],
    [],
    '2026-09-28T10:00:00Z',
  );
  const publications = result.entries.filter((entry) => entry.kind === 'publication');
  assert.deepEqual(
    publications.map((entry) => entry.body['textState']),
    ['loaded', 'loaded'],
  );
  assert.deepEqual(
    publications.map((entry) => entry.body['text']),
    ['', 'Gelesener Text'],
  );
});

test('leere Inseratseite vor dem angegebenen Listenende beendet keinen Abruf', async () => {
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      if (path.includes('/wardrobe/') && path.includes('page=1&'))
        return { items: [], pagination: { total_pages: 2 } };
      if (path.includes('/wardrobe/')) return { flipbaseRequestFailure: 'network' };
      return undefined;
    }),
    async () => undefined,
  );
  assert.deepEqual(snapshot.areas.publications, { status: 'partial', failure: 'network' });
});

test('wardrobe import enriches missing creation dates from the matching item page', async () => {
  const paths: string[] = [];
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path.startsWith('/api/v2/wardrobe/'))
        return {
          items: [{ id: 41, user_id: 123, title: 'Artikel' }],
          pagination: { total_pages: 1 },
        };
      if (path === '/items/41') return { publicationAgeLabel: '2 Tagen' };
      return undefined;
    }),
    async () => undefined,
  );
  assert.ok(paths.includes('/items/41'));
  const entry = snapshot.entries.find((entry) => entry.kind === 'publication')!;
  assert.equal(entry.body['occurredAt'], null);
  assert.deepEqual(entry.body['publicationAge'], {
    value: 2,
    unit: 'day',
    observedAt: snapshot.observedAt,
  });
});

test('publication age is read even when the wardrobe already supplies a creation date', async () => {
  const paths: string[] = [];
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path.startsWith('/api/v2/wardrobe/'))
        return {
          items: [{ id: 41, user_id: 123, created_at: '2026-10-01T10:00:00Z', is_visible: true }],
          pagination: { total_pages: 1 },
        };
      if (path === '/items/41') return { publicationAgeLabel: 'vor einer Minute' };
      return undefined;
    }),
    async () => undefined,
  );
  assert.ok(paths.includes('/items/41'));
  const entry = snapshot.entries.find((entry) => entry.kind === 'publication')!;
  assert.equal(entry.body['createdAt'], '2026-10-01T10:00:00.000Z');
  assert.equal(entry.body['occurredAt'], null);
  assert.deepEqual(entry.body['publicationAge'], {
    value: 1,
    unit: 'minute',
    observedAt: snapshot.observedAt,
  });
});

test('missing scarf age is retried on the same day after an unsuccessful morning read', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-10-26T22:00:00Z') });
  const paths: string[] = [];
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path.startsWith('/api/v2/wardrobe/'))
        return {
          items: [{ id: 41, user_id: 123, is_visible: true }],
          pagination: { total_pages: 1 },
        };
      if (path === '/items/41') return { publicationAgeLabel: '16 h' };
      return undefined;
    }),
    async () => undefined,
    undefined,
    [],
    undefined,
    {
      previousPublications: [
        {
          externalId: '41',
          publicationState: 'active',
          occurredAt: null,
          publicationAge: null,
          checkedAt: '2026-10-26T06:03:25.411Z',
        },
      ],
    },
  );
  assert.deepEqual(
    paths.filter((path) => path.startsWith('/items/')),
    ['/items/41'],
  );
  const entry = snapshot.entries.find((entry) => entry.kind === 'publication')!;
  assert.deepEqual(entry.body['publicationAge'], {
    value: 16,
    unit: 'hour',
    observedAt: snapshot.observedAt,
  });
  assert.equal(entry.body['publicationAgeCheckedAt'], snapshot.observedAt);
  assert.equal(entry.body['occurredAt'], null);
});

test('missing ages retry at the hourly boundary without reading on every sync', async (t) => {
  const now = Date.parse('2026-10-26T22:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now });
  for (const elapsed of [10 * 60_000, 3_599_999, 3_600_000]) {
    const paths: string[] = [];
    const checkedAt = new Date(now - elapsed).toISOString();
    const snapshot = await readVintedAccountImport(
      importPage((path) => {
        paths.push(path);
        if (path.startsWith('/api/v2/wardrobe/'))
          return {
            items: [{ id: 41, user_id: 123, is_visible: true }],
            pagination: { total_pages: 1 },
          };
        if (path === '/items/41') return { publicationAgeLabel: null };
        return undefined;
      }),
      async () => undefined,
      undefined,
      [],
      undefined,
      {
        previousPublications: [
          {
            externalId: '41',
            publicationState: 'active',
            occurredAt: null,
            publicationAge: null,
            checkedAt,
          },
        ],
      },
    );
    const retried = elapsed >= 3_600_000;
    assert.deepEqual(
      paths.filter((path) => path.startsWith('/items/')),
      retried ? ['/items/41'] : [],
    );
    const entry = snapshot.entries.find((entry) => entry.kind === 'publication')!;
    assert.equal(entry.body['publicationAge'], null);
    assert.equal(entry.body['publicationAgeCheckedAt'], retried ? snapshot.observedAt : checkedAt);
  }
});

test('publication enrichment keeps old cached ages and enriches every missing item', async () => {
  const paths: string[] = [];
  const observedAt = '2026-01-01T10:00:00Z';
  const publications = Array.from({ length: 8 }, (_, index) => ({ id: 41 + index, user_id: 123 }));
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path.startsWith('/api/v2/wardrobe/'))
        return { items: publications, pagination: { total_pages: 1 } };
      if (path.startsWith('/items/')) return { publicationAgeLabel: 'vor 3 Stunden' };
      return undefined;
    }),
    async () => undefined,
    undefined,
    [],
    undefined,
    {
      previousPublications: [
        {
          externalId: '41',
          occurredAt: null,
          publicationAge: { value: 2, unit: 'day', observedAt },
          checkedAt: observedAt,
        },
      ],
    },
  );
  assert.deepEqual(
    paths.filter((path) => path.startsWith('/items/')),
    publications.slice(1).map((item) => `/items/${item.id}`),
  );
  assert.deepEqual(
    snapshot.entries.find((entry) => entry.externalId === '41')?.body['publicationAge'],
    { value: 2, unit: 'day', observedAt },
  );
});

test('first wardrobe import reads every missing publication age across all pages', async () => {
  const paths: string[] = [];
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path.startsWith('/api/v2/wardrobe/')) {
        const pageNumber = Number(new URL(path, 'https://www.vinted.de').searchParams.get('page'));
        return {
          items: Array.from({ length: pageNumber === 1 ? 20 : 5 }, (_, index) => ({
            id: 41 + (pageNumber - 1) * 20 + index,
            user_id: 123,
          })),
          pagination: { total_pages: 2 },
        };
      }
      if (path.startsWith('/items/')) return { publicationAgeLabel: '2 Tagen' };
      return undefined;
    }),
    async () => undefined,
  );
  assert.equal(snapshot.entries.filter((entry) => entry.kind === 'publication').length, 25);
  assert.deepEqual(
    paths.filter((path) => path.startsWith('/items/')),
    Array.from({ length: 25 }, (_, index) => `/items/${41 + index}`),
  );
  assert.ok(
    snapshot.entries
      .filter((entry) => entry.kind === 'publication')
      .every((entry) => (entry.body['publicationAge'] as { value: number }).value === 2),
  );
});

test('later wardrobe imports fetch ages only for newly added items and preserve cached observation times', async () => {
  const paths: string[] = [];
  let itemCount = 8;
  const page = importPage((path) => {
    paths.push(path);
    if (path.startsWith('/api/v2/wardrobe/'))
      return {
        items: Array.from({ length: itemCount }, (_, index) => ({ id: 41 + index, user_id: 123 })),
        pagination: { total_pages: 1 },
      };
    if (path.startsWith('/items/')) return { publicationAgeLabel: '2 Tagen' };
    return undefined;
  });
  const first = await readVintedAccountImport(page, async () => undefined);
  assert.equal(paths.filter((path) => path.startsWith('/items/')).length, 8);
  paths.length = 0;
  itemCount = 9;
  const next = await readVintedAccountImport(
    page,
    async () => undefined,
    undefined,
    [],
    undefined,
    {
      previousPublications: first.entries
        .filter((entry) => entry.kind === 'publication')
        .map((entry) => ({
          externalId: entry.externalId,
          occurredAt: null,
          publicationAge: { value: 2, unit: 'day', observedAt: first.observedAt },
          checkedAt: first.observedAt,
        })),
    },
  );
  assert.deepEqual(
    paths.filter((path) => path.startsWith('/items/')),
    ['/items/49'],
  );
  assert.deepEqual(
    next.entries.find((entry) => entry.externalId === '41')?.body['publicationAge'],
    first.entries.find((entry) => entry.externalId === '41')?.body['publicationAge'],
  );
});

test('full age enrichment stops immediately on provider blocking or rate limiting', async () => {
  for (const reason of ['forbidden', 'rate_limited']) {
    const paths: string[] = [];
    await readVintedAccountImport(
      importPage((path) => {
        paths.push(path);
        if (path.startsWith('/api/v2/wardrobe/'))
          return {
            items: Array.from({ length: 8 }, (_, index) => ({ id: 41 + index, user_id: 123 })),
            pagination: { total_pages: 1 },
          };
        if (path.startsWith('/items/')) return { flipbaseRequestFailure: reason };
        return undefined;
      }),
      async () => undefined,
    );
    assert.deepEqual(
      paths.filter((path) => path.startsWith('/items/')),
      ['/items/41'],
    );
    assert.equal(paths.at(-1), '/items/41');
  }
});

test('full age enrichment respects revoked access before reading the next item', async () => {
  const paths: string[] = [];
  await assert.rejects(
    readVintedAccountImport(
      importPage((path) => {
        paths.push(path);
        if (path.startsWith('/api/v2/wardrobe/'))
          return {
            items: Array.from({ length: 8 }, (_, index) => ({ id: 41 + index, user_id: 123 })),
            pagination: { total_pages: 1 },
          };
        if (path.startsWith('/items/')) return { publicationAgeLabel: '2 Tagen' };
        return undefined;
      }),
      async () => {
        if (paths.filter((path) => path.startsWith('/items/')).length >= 2)
          throw new Error('access revoked');
      },
    ),
    VintedImportReadError,
  );
  assert.deepEqual(
    paths.filter((path) => path.startsWith('/items/')),
    ['/items/41', '/items/42'],
  );
});

test('confirmed Flipbase publication time takes priority over provider dates without an age request', async () => {
  const paths: string[] = [];
  const publishedAt = '2026-10-01T10:00:00.000Z';
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path.startsWith('/api/v2/wardrobe/'))
        return {
          items: [{ id: 41, user_id: 123, is_visible: true, created_at: '2026-10-02T10:00:00Z' }],
          pagination: { total_pages: 1 },
        };
      return undefined;
    }),
    async () => undefined,
    undefined,
    [],
    undefined,
    {
      previousPublications: [
        { externalId: '41', occurredAt: publishedAt, publicationAge: null, checkedAt: null },
      ],
    },
  );
  assert.equal(
    snapshot.entries.find((entry) => entry.externalId === '41')?.body['occurredAt'],
    publishedAt,
  );
  assert.equal(snapshot.entries.find((entry) => entry.externalId === '41')?.sortAt, publishedAt);
  assert.deepEqual(
    paths.filter((path) => path.startsWith('/items/')),
    [],
  );
});

test('cloud publication enrichment reads the measured HTML attribute and rejects foreign canonical pages', async () => {
  const { readVintedAccountImport } = await import('../src/vinted-account-import.ts');
  const { vintedPublicationAgeLabel, parseVintedPublicationAge } =
    await import('../src/vinted-publication-age.ts');
  const observation = '2026-10-15T10:00:00Z';
  for (const [label, unit, value] of [
    ['2 Tagen', 'day', 2],
    ['vor einer Stunde', 'hour', 1],
    ['1 h', 'hour', 1],
    ['11 Min.', 'minute', 11],
    ['vor 1 Min.', 'minute', 1],
    ['3 weeks ago', 'week', 3],
    ['1 Monat', 'month', 1],
  ]) {
    assert.deepEqual(vintedPublicationAgeLabel(label, observation), {
      value,
      unit,
      observedAt: observation,
    });
  }
  for (const label of ['unbekannt', '-2 Tage', '10001 Tage', '2 Tage<script>', '2026-10-01'])
    assert.equal(vintedPublicationAgeLabel(label, observation), null);
  const { JSDOM } = createRequire(import.meta.url)('jsdom') as {
    JSDOM: new () => { window: { DOMParser: typeof DOMParser; close(): void } };
  };
  const dom = new JSDOM();
  const originalParser = globalThis.DOMParser;
  const originalFetch = globalThis.fetch;
  try {
    globalThis.DOMParser = dom.window.DOMParser;
    for (const scenario of ['valid', 'minute', 'hour', 'foreign', 'rate_limited']) {
      const paths: string[] = [];
      globalThis.fetch = async (input, init = {}) => {
        const path = String(input);
        paths.push(path);
        assert.equal(init.method, 'GET');
        let response;
        if (path === '/items/41') {
          response =
            scenario === 'rate_limited'
              ? new Response('', { status: 429, headers: { 'Retry-After': '60' } })
              : new Response(
                  `<link rel="canonical" href="https://www.vinted.de/items/${scenario === 'foreign' ? '42' : '41'}-artikel"><script type="application/json">{"user":{"id":123,"created_at":"2020-01-01T00:00:00Z"}}</script><div data-testid="item-attributes-upload_date"><div>Hochgeladen</div><div itemprop="upload_date"><span>${scenario === 'hour' ? '1 h' : scenario === 'minute' ? '11 Min.' : '2 Tagen'}</span></div></div>`,
                  { headers: { 'Content-Type': 'text/html' } },
                );
        } else if (path === '/api/v2/item_upload/items/41') {
          response = Response.json({
            item: { id: 41, user_id: 123, description: 'Anbieterbeschreibung\r\nZweite Zeile' },
          });
        } else {
          const body =
            path === '/api/v2/users/current'
              ? { user: { id: 123, login: 'testkonto' } }
              : path.startsWith('/api/v2/wardrobe/')
                ? {
                    items: [{ id: 41, user_id: 123, title: 'Artikel', is_visible: true }],
                    pagination: { total_pages: 1 },
                  }
                : {
                    items: [],
                    conversations: [],
                    user_feedbacks: [],
                    pagination: { total_pages: 1 },
                  };
          response = Response.json(body);
        }
        Object.defineProperty(response, 'url', { value: 'https://www.vinted.de' + path });
        return response;
      };
      const snapshot = await readVintedAccountImport(
        {
          url: () => 'https://www.vinted.de/',
          evaluate: async (callback: (path: string) => unknown, path: string) => callback(path),
        } as unknown as Page,
        async () => undefined,
      );
      const publication = snapshot.entries.find((entry) => entry.kind === 'publication')!;
      assert.equal(
        publication.body.text,
        scenario === 'rate_limited' ? null : 'Anbieterbeschreibung\nZweite Zeile',
      );
      assert.equal(
        publication.body.textState,
        scenario === 'rate_limited' ? 'not_loaded' : 'loaded',
      );
      assert.equal(publication.body.occurredAt, null);
      assert.equal(publication.body.createdAt, null);
      assert.equal(
        parseVintedPublicationAge(publication.body.publicationAge)?.unit ?? null,
        scenario === 'valid'
          ? 'day'
          : scenario === 'hour'
            ? 'hour'
            : scenario === 'minute'
              ? 'minute'
              : null,
      );
      assert.equal(
        parseVintedPublicationAge(publication.body.publicationAge)?.value ?? null,
        scenario === 'valid' ? 2 : scenario === 'hour' ? 1 : scenario === 'minute' ? 11 : null,
      );
      assert.equal(
        publication.sortAt,
        scenario === 'valid' || scenario === 'hour' || scenario === 'minute'
          ? new Date(
              Date.parse(snapshot.observedAt) -
                (scenario === 'valid' ? 2 * 24 * 60 : scenario === 'hour' ? 60 : 11) * 60 * 1000,
            ).toISOString()
          : '1970-01-01T00:00:00.000Z',
      );
      if (scenario === 'rate_limited') assert.equal(paths.at(-1), '/items/41');
    }
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.DOMParser = originalParser;
    dom.window.close();
  }
});
