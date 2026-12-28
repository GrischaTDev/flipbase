import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import type { Page } from 'playwright';
import { browserActionError } from '../src/browser-action-errors.ts';
import { isolatedBrowserActions, validateBrowserResult } from '../src/isolated-browser-actions.ts';
import { readVintedAccountImport } from '../src/vinted-account-import.ts';
import {
  VintedImportReadError,
  VintedImportRequestError,
} from '../src/vinted-account-import-errors.ts';
import type { VintedAccountImport } from '../src/vinted-account-import-contracts.ts';
import {
  parseVintedAccountRestrictionProbe,
  readVintedAccountRestrictionFields,
  readVintedForbiddenAccountBan,
  readVintedForbiddenProfileResponse,
  vintedAccountBanSignal,
  VintedRestrictionProbeLog,
} from '../src/vinted-account-restriction-probe.ts';

test('profile probe keeps only restriction-like fields with plain values and all field names', () => {
  const probe = readVintedAccountRestrictionFields({
    user: {
      id: 123,
      login: 'wiehenvintage',
      email: 'privat@example.test',
      is_account_banned: false,
      account_ban_date: null,
      is_on_holiday: true,
      temporary_restriction: { until: '2026-12-22T10:00:00Z', reason_code: 7 },
      moderation_warnings: [{ kind: 'listing', created_at: '2026-12-16' }],
      account_status: 'x'.repeat(500),
    },
  });
  assert.ok(probe);
  assert.equal(probe.source, 'profile');
  assert.deepEqual(Object.keys(probe.fields).sort(), [
    'account_ban_date',
    'account_status',
    'is_account_banned',
    'is_on_holiday',
    'moderation_warnings.length',
    'moderation_warnings[0].created_at',
    'moderation_warnings[0].kind',
    'temporary_restriction.reason_code',
    'temporary_restriction.until',
  ]);
  assert.equal(probe.fields['temporary_restriction.until'], '2026-12-22T10:00:00Z');
  assert.equal(String(probe.fields['account_status']).length, 201);
  assert.ok(!JSON.stringify(probe.fields).includes('privat@example.test'));
  assert.ok(probe.fieldNames?.includes('email'));
  assert.ok(probe.fieldNames?.includes('temporary_restriction.until'));
  assert.equal(readVintedAccountRestrictionFields({ user: 'nope' }), null);
});

test('forbidden probe reads the reason from a JSON or HTML 403 answer', () => {
  assert.deepEqual(
    readVintedForbiddenProfileResponse(
      'application/json; charset=utf-8',
      JSON.stringify({ code: 10, message: 'Account banned', errors: [{ field: 'base' }] }),
    ),
    {
      source: 'forbidden',
      fields: {
        status: 403,
        content_type: 'application/json; charset=utf-8',
        code: 10,
        message: 'Account banned',
        'errors.length': 1,
        'errors[0].field': 'base',
      },
    },
  );
  assert.deepEqual(
    readVintedForbiddenProfileResponse(
      'text/html',
      '<html><title>Access blocked</title><script src="https://ct.captcha-delivery.com"></script></html>',
    ).fields,
    {
      status: 403,
      content_type: 'text/html',
      html_title: 'Access blocked',
      mentions_datadome: true,
      body_length: 97,
    },
  );
});

test('probe parser drops invalid names and values from the browser process', () => {
  assert.equal(parseVintedAccountRestrictionProbe({ source: 'other', fields: {} }), undefined);
  assert.equal(parseVintedAccountRestrictionProbe({ source: 'profile' }), undefined);
  assert.deepEqual(
    parseVintedAccountRestrictionProbe({
      source: 'profile',
      fields: { is_account_banned: true, 'bad name': 1, nested: { a: 1 } },
      fieldNames: ['is_account_banned', 'bad name', 5],
    }),
    { source: 'profile', fields: { is_account_banned: true }, fieldNames: ['is_account_banned'] },
  );
});

test('profile probe is logged once per account until its values change', () => {
  const log = new VintedRestrictionProbeLog();
  const probe = { source: 'profile' as const, fields: { is_account_banned: false } };
  const first = log.line('op-1', '123', probe);
  assert.ok(first);
  assert.deepEqual(JSON.parse(first), {
    event: 'vinted_account_restriction_probe',
    operationId: 'op-1',
    accountId: '123',
    source: 'profile',
    fields: { is_account_banned: false },
  });
  assert.equal(log.line('op-2', '123', probe), null);
  assert.ok(log.line('op-3', '123', { source: 'profile', fields: { is_account_banned: true } }));
  const forbidden = { source: 'forbidden' as const, fields: { status: 403 } };
  assert.ok(log.line('op-4', undefined, forbidden));
  assert.ok(log.line('op-5', undefined, forbidden));
});

test('forbidden probe crosses the isolated browser boundary with the import error', async () => {
  const probe = readVintedForbiddenProfileResponse('application/json', '{"code":10}');
  const event = browserActionError(
    new VintedImportReadError(
      'profile',
      new VintedImportRequestError('forbidden', undefined, undefined, undefined, probe),
    ),
  );
  const browser = isolatedBrowserActions({
    request: async (input) => {
      if (input.action === 'start') return { id: '00000000-0000-0000-0000-000000000001' };
      if (input.action === 'poll') return JSON.parse(JSON.stringify(event)) as unknown;
      return null;
    },
  });
  await assert.rejects(
    browser.importAccount!(() => Promise.resolve()),
    (error) =>
      error instanceof VintedImportReadError &&
      error.cause instanceof VintedImportRequestError &&
      error.cause.reason === 'forbidden' &&
      JSON.stringify(error.cause.restrictionProbe) === JSON.stringify(probe),
  );
});

test('isolated import keeps a valid probe and drops an invalid one without failing', () => {
  const base = {
    identity: { id: '123', username: 'wiehenvintage' },
    observedAt: '2026-12-17T15:00:00.000Z',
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
  const probe = { source: 'profile', fields: { is_account_banned: false } };
  assert.deepEqual(
    (
      validateBrowserResult('importAccount', {
        ...base,
        accountRestrictionProbe: probe,
      }) as VintedAccountImport
    ).accountRestrictionProbe,
    probe,
  );
  assert.equal(
    (
      validateBrowserResult('importAccount', {
        ...base,
        accountRestrictionProbe: { source: 'unknown' },
      }) as VintedAccountImport
    ).accountRestrictionProbe,
    undefined,
  );
});

function pageRunningBrowserScript(): Page {
  return {
    url: () => 'https://www.vinted.de/',
    isClosed: () => false,
    evaluate: async (script: (path: string) => Promise<unknown>, path: string) => script(path),
  } as unknown as Page;
}

test('a 403 on the profile read carries the reason from Vinted into the import error', async (t) => {
  const fetchMock = mock.method(globalThis, 'fetch', async () =>
    Response.json({ code: 10, message: 'Account banned' }, { status: 403 }),
  );
  t.after(() => fetchMock.mock.restore());
  await assert.rejects(
    readVintedAccountImport(pageRunningBrowserScript(), async () => undefined),
    (error) =>
      error instanceof VintedImportReadError &&
      error.stage === 'profile' &&
      error.cause instanceof VintedImportRequestError &&
      error.cause.reason === 'forbidden' &&
      error.cause.restrictionProbe?.source === 'forbidden' &&
      error.cause.restrictionProbe.fields['code'] === 10 &&
      error.cause.restrictionProbe.fields['message'] === 'Account banned',
  );
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('a successful profile read adds the restriction probe to the account import', async () => {
  const page = {
    url: () => 'https://www.vinted.de/',
    evaluate: async (_script: unknown, path: string) =>
      path.includes('/users/current')
        ? { user: { id: 123, login: 'testkonto', is_account_banned: false } }
        : { items: [], conversations: [], user_feedbacks: [], pagination: { total_pages: 1 } },
  } as unknown as Page;
  const snapshot = await readVintedAccountImport(page, async () => undefined);
  assert.deepEqual(snapshot.accountRestrictionProbe?.fields, { is_account_banned: false });
});

test('stuft HTTP 403 mit code 106 nicht als dauerhafte Sperre ein, protokolliert aber das Rohsignal', () => {
  const json = (code: number) =>
    readVintedForbiddenProfileResponse(
      'application/json; charset=utf-8',
      JSON.stringify({ code, message: 'Zugang verweigert', message_code: 'access_denied' }),
    );
  // Belegt am 22.12.2026: code 106 kommt auch bei abgemeldeten Gast-Tokens (scope: "public").
  assert.deepEqual(readVintedForbiddenAccountBan(json(106)), {
    banned: false,
    signal: {
      source: 'forbidden',
      status: 403,
      content_type: 'application/json; charset=utf-8',
      code: 106,
      message: 'Zugang verweigert',
      message_code: 'access_denied',
    },
  });
  assert.equal(readVintedForbiddenAccountBan(json(107))?.banned, false);
  // Eine HTML-Seite stammt vom Bot-Schutz und ist kein Sperrsignal.
  assert.equal(
    readVintedForbiddenAccountBan(
      readVintedForbiddenProfileResponse('text/html', '<html><title>Blocked</title></html>'),
    ),
    null,
  );
  assert.equal(readVintedForbiddenAccountBan({ source: 'profile', fields: { code: 106 } }), null);
});

test('wandelt HTTP 403 auf /api/v2/users/current bei Gast-Token (scope: public) in unauthorized um', async (t) => {
  const fetchMock = mock.method(globalThis, 'fetch', async () =>
    Response.json(
      { code: 106, message: 'Zugang verweigert', message_code: 'access_denied' },
      { status: 403 },
    ),
  );
  t.after(() => fetchMock.mock.restore());
  const makeJwt = (payload: Record<string, unknown>) =>
    `h.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.s`;
  const pageWithCookie = (token: string | null): Page =>
    ({
      url: () => 'https://www.vinted.de/',
      isClosed: () => false,
      context: () => ({
        cookies: async () => (token ? [{ name: 'access_token_web', value: token }] : []),
      }),
      evaluate: async (script: (path: string) => Promise<unknown>, path: string) => script(path),
    }) as unknown as Page;

  // Gast-Token nach /web/api/auth/expire-cookies -> abgemeldet (needs_login), kein Sperrsignal.
  await assert.rejects(
    readVintedAccountImport(
      pageWithCookie(makeJwt({ scope: 'public', exp: 1_900_000_000 })),
      async () => undefined,
    ),
    (error) =>
      error instanceof VintedImportReadError &&
      error.stage === 'profile' &&
      error.cause instanceof VintedImportRequestError &&
      error.cause.reason === 'unauthorized' &&
      error.cause.restrictionProbe === undefined,
  );

  // Fehlendes access_token_web -> ebenfalls abgemeldet.
  await assert.rejects(
    readVintedAccountImport(pageWithCookie(null), async () => undefined),
    (error) =>
      error instanceof VintedImportReadError &&
      error.stage === 'profile' &&
      error.cause instanceof VintedImportRequestError &&
      error.cause.reason === 'unauthorized',
  );

  // Angemeldetes Nutzer-Token (scope: "user") mit HTTP 403 bleibt forbidden mit Signal für die Codeliste.
  await assert.rejects(
    readVintedAccountImport(
      pageWithCookie(makeJwt({ scope: 'user', sub: '123', exp: 1_900_000_000 })),
      async () => undefined,
    ),
    (error) =>
      error instanceof VintedImportReadError &&
      error.stage === 'profile' &&
      error.cause instanceof VintedImportRequestError &&
      error.cause.reason === 'forbidden' &&
      error.cause.restrictionProbe?.fields['code'] === 106,
  );
});

test('kürzt Rohsignale auf flache, kurze Werte für die Codeliste', () => {
  const signal = vintedAccountBanSignal('forbidden', {
    source: 'überschrieben',
    'errors[0].field': 'nicht erlaubt',
    Code: 'Großbuchstaben',
    nested: { value: 1 },
    message: 'x'.repeat(300),
    ...Object.fromEntries(Array.from({ length: 30 }, (_, index) => ['field_' + index, index])),
  });
  assert.equal(signal['source'], 'forbidden');
  assert.equal(Object.hasOwn(signal, 'errors[0].field'), false);
  assert.equal(Object.hasOwn(signal, 'Code'), false);
  assert.equal(Object.hasOwn(signal, 'nested'), false);
  assert.equal(String(signal['message']).length, 200);
  assert.equal(Object.keys(signal).length, 21);
});
