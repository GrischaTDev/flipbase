import assert from 'node:assert/strict';
import { test, mock } from 'node:test';
import type { Page } from 'playwright';
import {
  VintedImportReadError,
  VintedImportRequestError,
} from '../src/vinted-account-import-errors.ts';
import { readVintedAccountImport, importPage } from './vinted-account-import-fixture.ts';

test('retries a read once after navigation destroys its execution context', async () => {
  let interrupted = false;
  let loadWaits = 0;
  let authorizations = 0;
  const page = importPage((path) => {
    if (path.includes('/users/current') && !interrupted) {
      interrupted = true;
      throw new Error(
        'page.evaluate: Execution context was destroyed, most likely because of a navigation.',
      );
    }
    return undefined;
  });
  page.isClosed = () => false;
  page.waitForFunction = async () => {
    loadWaits++;
    return { dispose: async () => undefined } as Awaited<ReturnType<Page['waitForFunction']>>;
  };
  const snapshot = await readVintedAccountImport(page, async () => {
    authorizations++;
  });
  assert.equal(snapshot.identity.id, '123');
  assert.equal(snapshot.sourceRequestCount, 6); // inklusive Geldbeutel
  assert.equal(loadWaits, 1);
  assert.ok(authorizations >= 6);
});

test('a revoked authorization prevents the navigation retry', async () => {
  let reads = 0;
  let authorizations = 0;
  const page = importPage(() => {
    reads++;
    throw new Error('Execution context was destroyed, most likely because of a navigation.');
  });
  page.isClosed = () => false;
  await assert.rejects(
    readVintedAccountImport(page, async () => {
      if (++authorizations > 1) throw new Error('access revoked');
    }),
    VintedImportReadError,
  );
  assert.equal(reads, 1);
  assert.equal(authorizations, 2);
});

test('a repeated context loss ends after one retry and keeps only a fixed diagnosis', async () => {
  let reads = 0;
  const page = importPage(() => {
    reads++;
    throw new Error('Execution context was destroyed: private provider details');
  });
  page.isClosed = () => false;
  page.waitForFunction = async () =>
    ({ dispose: async () => undefined }) as Awaited<ReturnType<Page['waitForFunction']>>;
  await assert.rejects(
    readVintedAccountImport(page, async () => undefined),
    (error: unknown) =>
      error instanceof VintedImportReadError &&
      error.cause instanceof VintedImportRequestError &&
      error.cause.browserReadFailure === 'navigation' &&
      error.cause.cause === undefined,
  );
  assert.equal(reads, 2);
});

test('navigation to a login challenge prevents another account request', async () => {
  let reads = 0;
  let address = 'https://www.vinted.de/';
  const page = importPage(() => {
    reads++;
    address = 'https://www.vinted.de/member/login/2fa';
    throw new Error('Execution context was destroyed');
  });
  page.url = () => address;
  page.isClosed = () => false;
  page.waitForFunction = async () =>
    ({ dispose: async () => undefined }) as Awaited<ReturnType<Page['waitForFunction']>>;
  await assert.rejects(
    readVintedAccountImport(page, async () => undefined),
    VintedImportReadError,
  );
  assert.equal(reads, 1);
});

test('closed pages and script failures are not retried or exposed', async () => {
  for (const [message, diagnosis] of [
    ['Target page, context or browser has been closed', 'closed'],
    ['ReferenceError: private script error', 'script'],
    ['private script error', 'unknown'],
  ] as const) {
    let reads = 0;
    const page = importPage(() => {
      reads++;
      throw new Error(message);
    });
    await assert.rejects(
      readVintedAccountImport(page, async () => undefined),
      (error: unknown) =>
        error instanceof VintedImportReadError &&
        error.cause instanceof VintedImportRequestError &&
        error.cause.reason === 'browser_context' &&
        error.cause.browserReadFailure === diagnosis &&
        !error.message.includes(message),
    );
    assert.equal(reads, 1);
  }
});

test('a provider rate limit stops subsequent source requests and retains its normalized waiting time', async () => {
  const calls: string[] = [];
  const retryAfter = new Date(Date.now() + 3_600_000).toISOString();
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      calls.push(path);
      return path.includes('/wardrobe/')
        ? { flipbaseRequestFailure: 'rate_limited', retryAfter }
        : undefined;
    }),
    async () => undefined,
  );
  assert.equal(calls.length, 2);
  assert.equal(snapshot.areas.publications.retryAfter, retryAfter);
  assert.equal(snapshot.areas.conversations.failure, 'rate_limited');
  assert.equal(snapshot.sourceRequestCount, 2);
});

test('normalizes Retry-After seconds from a real response without exposing the provider body', async () => {
  const before = Date.now();
  const replacement = mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response('private provider body', { status: 429, headers: { 'Retry-After': '1800' } }),
  );
  const page = {
    url: () => 'https://www.vinted.de/',
    evaluate: async (callback: (path: string) => Promise<unknown>, path: string) => callback(path),
  } as unknown as Page;
  try {
    await assert.rejects(
      readVintedAccountImport(page, async () => undefined),
      (error: unknown) => {
        if (
          !(error instanceof VintedImportReadError) ||
          !(error.cause instanceof VintedImportRequestError)
        )
          return false;
        const retry = Date.parse(error.cause.retryAfter ?? '');
        return (
          retry >= before + 1_800_000 &&
          retry <= Date.now() + 1_800_000 &&
          !error.message.includes('private provider')
        );
      },
    );
  } finally {
    replacement.mock.restore();
  }
});

test('ordnet HTTP-Ablehnungen nur festen Diagnosekategorien zu', async () => {
  const page = {
    url: () => 'https://www.vinted.de/',
    goto: async () => null,
    evaluate: async (callback: (path: string) => Promise<unknown>, path: string) => callback(path),
  } as unknown as Page;
  const originalFetch = globalThis.fetch;
  try {
    for (const [status, reason] of [
      [401, 'unauthorized'],
      [403, 'forbidden'],
      [429, 'rate_limited'],
      [503, 'provider_unavailable'],
    ] as const) {
      globalThis.fetch = async () => new Response(null, { status });
      await assert.rejects(
        readVintedAccountImport(page, async () => undefined),
        (error: unknown) => {
          assert.ok(error instanceof VintedImportReadError);
          assert.equal(error.stage, 'profile');
          assert.ok(error.cause instanceof VintedImportRequestError);
          assert.equal(error.cause.reason, reason);
          assert.equal(error.message.includes(String(status)), false);
          return true;
        },
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('ordnet einen geheimen Anbieterfehler nur dem fehlgeschlagenen Profilschritt zu', async () => {
  let requests = 0;
  const page = {
    goto: async () => undefined,
    url: () => 'https://www.vinted.de/',
    evaluate: async () => {
      requests += 1;
      throw new Error('private-provider-response');
    },
  } as unknown as Page;
  await assert.rejects(
    readVintedAccountImport(page, async () => undefined),
    (error: unknown) => {
      assert.ok(error instanceof VintedImportReadError);
      assert.equal(error.stage, 'profile');
      assert.equal(error.message.includes('private-provider-response'), false);
      return true;
    },
  );
  assert.equal(requests, 1);
});
