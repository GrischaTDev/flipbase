import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright';
import { parseVintedAccountImport } from '../src/vinted-account-import.ts';
import {
  VintedImportReadError,
  VintedImportRequestError,
} from '../src/vinted-account-import-errors.ts';
import { readVintedAccountImport, importPage } from './vinted-account-import-fixture.ts';

test('erneuert eine vorhandene Sitzung nach initialer 401 ohne erneute Zugangsdaten', async () => {
  let restored = false;
  let profileReads = 0;
  let authorizations = 0;
  const page = importPage((path) => {
    if (path.includes('/users/current')) {
      profileReads++;
      if (!restored) return { flipbaseRequestFailure: 'unauthorized' };
    }
    return undefined;
  });
  page.goto = async (url) => {
    assert.equal(url, 'https://www.vinted.de/');
    assert.ok(authorizations >= 2);
    restored = true;
    return null;
  };
  const snapshot = await readVintedAccountImport(page, async () => {
    authorizations++;
  });
  assert.equal(snapshot.identity.id, '123');
  assert.equal(profileReads, 2);
  assert.equal(snapshot.sourceRequestCount, 6); // inklusive Geldbeutel
});

test('failed session reloads preserve only a fixed browser diagnosis without another read', async () => {
  for (const [message, diagnosis] of [
    ['Navigation is interrupted by another navigation: private URL', 'navigation_interrupted'],
    ['page.goto: net::ERR_ABORTED at https://private.example', 'navigation_aborted'],
    ['page.goto: net::ERR_PROXY_CONNECTION_FAILED at https://private.example', 'network'],
    ['page.goto: Timeout 20000ms exceeded: private URL', 'timeout'],
    ['Target page, context or browser has been closed: private details', 'closed'],
    ['private browser error', 'unknown'],
  ] as const) {
    let profileReads = 0;
    let navigations = 0;
    const page = importPage(() => {
      profileReads++;
      return { flipbaseRequestFailure: 'unauthorized' };
    });
    page.goto = async () => {
      navigations++;
      throw new Error(message);
    };
    await assert.rejects(
      readVintedAccountImport(page, async () => undefined),
      (error: unknown) =>
        error instanceof VintedImportReadError &&
        error.stage === 'profile' &&
        error.cause instanceof VintedImportRequestError &&
        error.cause.reason === 'browser_context' &&
        error.cause.browserReadFailure === diagnosis &&
        error.cause.cause === undefined &&
        !error.cause.message.includes('private'),
    );
    assert.equal(profileReads, 1);
    assert.equal(navigations, 1);
  }
});

test('entzogener Zugriff verhindert bereits das Neuladen zur Sitzungswiederherstellung', async () => {
  let authorizations = 0;
  let navigations = 0;
  const page = importPage(() => ({ flipbaseRequestFailure: 'unauthorized' }));
  page.goto = async () => {
    navigations++;
    return null;
  };
  await assert.rejects(
    readVintedAccountImport(page, async () => {
      if (++authorizations > 1) throw new Error('access revoked');
    }),
    VintedImportReadError,
  );
  assert.equal(navigations, 0);
  assert.equal(authorizations, 2);
});

test('403 und 429 starten keine Wiederherstellung und keine weitere Quellanfrage', async () => {
  for (const failure of ['forbidden', 'rate_limited']) {
    let reads = 0;
    let navigations = 0;
    const page = importPage(() => {
      reads++;
      return { flipbaseRequestFailure: failure };
    });
    page.goto = async () => {
      navigations++;
      return null;
    };
    await assert.rejects(
      readVintedAccountImport(page, async () => undefined),
      VintedImportReadError,
    );
    assert.equal(reads, 1);
    assert.equal(navigations, 0);
  }
});

test('fehlende Sterne und Herkunft werden nicht erfunden', () => {
  const snapshot = parseVintedAccountImport(
    { id: '123', username: 'testkonto' },
    { user: { id: 123 } },
    [],
    [],
    [],
    '2026-09-30T09:00:00Z',
    [],
    [
      { id: 901 },
      { id: 902, rating: 8, feedback: 'automatisch klingt gut', author: { login: 'Anna' } },
    ],
  );
  const feedbacks = snapshot.entries[0]?.body['feedbacks'] as Record<string, unknown>[];
  assert.equal(feedbacks[0]?.['rating'], null);
  assert.equal(feedbacks[0]?.['isAutomatic'], null);
  assert.equal(feedbacks[0]?.['authorName'], null);
  assert.equal(feedbacks[0]?.['text'], '');
  assert.equal(feedbacks[1]?.['rating'], null);
  assert.equal(feedbacks[1]?.['isAutomatic'], null);
});

test('fehlgeschlagene Bewertungen bleiben von einer erfolgreichen leeren Liste unterscheidbar', async () => {
  const failed = await readVintedAccountImport(
    importPage((path) =>
      path.includes('/feedbacks') ? { flipbaseRequestFailure: 'provider_unavailable' } : undefined,
    ),
    async () => undefined,
  );
  assert.deepEqual(failed.areas.feedback, { status: 'failed', failure: 'provider_unavailable' });
  assert.equal(Object.hasOwn(failed.entries[0]?.body ?? {}, 'feedbacks'), false);
  const empty = await readVintedAccountImport(
    importPage(() => undefined),
    async () => undefined,
  );
  assert.deepEqual(empty.areas.feedback, { status: 'complete' });
  assert.deepEqual(empty.entries[0]?.body['feedbacks'], []);
});

test('entzogener Zugriff und Anmeldeverlust werden auch bei Bewertungen nicht verschluckt', async () => {
  let requestedFeedback = false;
  const page = importPage((path) => {
    if (path.includes('/feedbacks')) {
      requestedFeedback = true;
      return { flipbaseRequestFailure: 'unauthorized' };
    }
    return undefined;
  });
  await assert.rejects(
    readVintedAccountImport(page, async () => undefined),
    VintedImportReadError,
  );
  assert.equal(requestedFeedback, true);
  let revoked = false;
  const revokedPage = importPage((path) => {
    if (path.includes('/wardrobe/')) revoked = true;
    return undefined;
  });
  await assert.rejects(
    readVintedAccountImport(revokedPage, async () => {
      if (revoked) throw new Error('Kontozugriff abgelaufen');
    }),
    /Kontozugriff abgelaufen|Vinted-Datenabruf fehlgeschlagen/,
  );
});

test('nutzt eine bereits geöffnete Vinted-Seite und liest das Profil nur einmal', async () => {
  let navigations = 0;
  let requests = 0;
  const page = {
    url: () => 'https://www.vinted.de/',
    goto: async () => {
      navigations += 1;
    },
    evaluate: async () => {
      requests += 1;
      if (requests === 1) return { user: { id: 123, login: 'testkonto' } };
      if (requests === 2) return { items: [], pagination: { total_pages: 1 } };
      if (requests === 3) return { conversations: [], pagination: { total_pages: 1 } };
      return { user_feedbacks: [], pagination: { total_pages: 1 } };
    },
  } as unknown as Page;
  const result = await readVintedAccountImport(page, async () => undefined);
  assert.equal(result.identity.id, '123');
  assert.equal(navigations, 0);
  assert.equal(requests, 5); // inklusive Geldbeutel
});

test('ordnet aktuelle Vinted-Bewertungen nach system_feedback und ISO-Zeitstempel zu', () => {
  const snapshot = parseVintedAccountImport(
    { id: '123', username: 'testkonto' },
    { user: { id: 123 } },
    [],
    [],
    [],
    '2026-10-07T09:00:00Z',
    [],
    [
      {
        id: 901,
        feedback: 'Alles super!',
        rating: 5,
        system_feedback: false,
        is_system_comment: null,
        external_type: null,
        created_at: '29.09. 11:45 Uhr',
        created_at_ts: '2026-09-29T11:45:54+02:00',
        user: { login: 'member_1' },
      },
      {
        id: 902,
        feedback: 'Die Transaktion wurde erfolgreich abgeschlossen.',
        rating: 5,
        system_feedback: true,
        created_at: '23.09. 16:40 Uhr',
        created_at_ts: '2026-09-23T16:40:35+02:00',
        user: { login: 'member_2' },
      },
      { id: 903, system_feedback: 'false', is_system_comment: false },
    ],
  );
  const feedbacks = snapshot.entries[0]?.body['feedbacks'] as Record<string, unknown>[];
  assert.equal(feedbacks[0]?.['isAutomatic'], false);
  assert.equal(feedbacks[0]?.['occurredAt'], '2026-09-29T09:45:54.000Z');
  assert.equal(feedbacks[1]?.['isAutomatic'], true);
  assert.equal(feedbacks[1]?.['occurredAt'], '2026-09-23T14:40:35.000Z');
  assert.equal(feedbacks[2]?.['isAutomatic'], null);
});

test('ordnet Feedbacks mit Kennzeichnung für automatische Bewertungen dem Profil zu', () => {
  const result = parseVintedAccountImport(
    { id: '123', username: 'testkonto' },
    { user: { id: 123, login: 'testkonto', feedback_count: 2, feedback_reputation: 5 } },
    [],
    [],
    [],
    '2026-09-28T10:00:00Z',
    [],
    [
      {
        id: 901,
        feedback: 'Super lieber Kontakt!',
        rating: 5,
        created_at: '2026-09-25T12:00:00Z',
        is_automatic: false,
        author: { login: 'kaeufer_1', photo: { url: 'https://example.com/p1.jpg' } },
        item: { id: 45, title: 'Sommerkleid', photo: { url: 'https://example.com/kleid.jpg' } },
        transaction: { conversation_id: 678 },
      },
      {
        id: 902,
        feedback: 'Automatische Bewertung: Die Transaktion wurde erfolgreich abgeschlossen.',
        rating: 5,
        created_at: '2026-09-24T10:00:00Z',
        is_automatic: true,
      },
    ],
  );
  const profile = result.entries.find((entry) => entry.kind === 'profile');
  assert.ok(profile);
  const feedbacks = profile.body['feedbacks'] as Record<string, unknown>[];
  assert.equal(feedbacks.length, 2);
  const first = feedbacks[0];
  const second = feedbacks[1];
  assert.ok(first);
  assert.ok(second);
  assert.equal(first['authorName'], 'kaeufer_1');
  assert.equal(first['isAutomatic'], false);
  assert.equal(first['itemTitle'], 'Sommerkleid');
  assert.equal(first['itemId'], '45');
  assert.equal(first['conversationId'], '678');
  assert.equal(first['itemImageUrl'], 'https://example.com/kleid.jpg');
  assert.equal(second['itemImageUrl'], undefined);
  assert.equal(second['isAutomatic'], true);
  assert.equal(second['authorName'], 'Vinted System');
});

test('distinguishes verified feedback provider times from the display fallback without inventing a source date', () => {
  const observedAt = '2026-10-07T09:00:00.000Z';
  const snapshot = parseVintedAccountImport(
    { id: '123', username: 'fixture' },
    { user: { id: 123 } },
    [],
    [],
    [],
    observedAt,
    [],
    [
      { id: 901, created_at_ts: '2026-10-06T10:00:00+02:00' },
      { id: 902, created_at: '2026-10-06T08:00:00Z' },
      { id: 903, updated_at: '2026-10-06T08:00:00Z' },
      { id: 904 },
      { id: 905, created_at_ts: 'invalid', created_at: 'Gestern' },
      { id: 906, created_at_ts: '2026-02-30T08:00:00Z' },
      {
        id: 907,
        created_at_ts: 'invalid',
        created_at: 'Gestern',
        updated_at: '2026-10-06T08:00:00Z',
      },
      { id: 908, created_at_ts: '2027-01-01T08:00:00Z' },
    ],
  );
  const feedbacks = snapshot.entries[0]?.body['feedbacks'] as Record<string, unknown>[];
  assert.deepEqual(
    feedbacks.map((feedback) => feedback['occurredAtVerified']),
    [true, true, true, false, false, false, true, false],
  );
  assert.deepEqual(
    feedbacks.map((feedback) => feedback['occurredAt']),
    [
      '2026-10-06T08:00:00.000Z',
      '2026-10-06T08:00:00.000Z',
      '2026-10-06T08:00:00.000Z',
      observedAt,
      observedAt,
      observedAt,
      '2026-10-06T08:00:00.000Z',
      observedAt,
    ],
  );
});
