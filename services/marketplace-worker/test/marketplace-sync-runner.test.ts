import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BrowserSessionCommands } from '../src/browser-session-commands.ts';
import { isolatedBrowserActions } from '../src/isolated-browser-actions.ts';
import { vintedBrowserActions } from '../src/vinted-browser-actions.ts';
import { installWorkerLogArchive } from '../src/worker-log-archive.ts';
import { test } from 'node:test';
import { MarketplaceSyncRunner } from '../src/marketplace-sync-runner.ts';
import type { BrowserConnection, BrowserInfo } from '../src/cloud-browser-contracts.ts';
import {
  CloudBrowserStoppedUncleanlyError,
  CloudBrowserStopUncertainError,
} from '../src/cloud-browser-contracts.ts';
import {
  MarketplaceBrowserSessionBroker,
  MarketplaceBrowserSessionEndedError,
} from '../src/marketplace-browser-session-broker.ts';
import { SupabaseMarketplaceOperationStore } from '../src/supabase-marketplace-operation-store.ts';
import {
  VintedImportReadError,
  VintedImportRequestError,
  type VintedBrowserReadFailure,
} from '../src/vinted-account-import-errors.ts';
import type { VintedImportAreas } from '../src/vinted-account-import-contracts.ts';
import type { MarketplaceOperationEvent } from '../src/marketplace-operation-events.ts';
import type { VintedAccountImport } from '../src/vinted-account-import-contracts.ts';

const scope = {
  workspaceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  connectionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  userId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  userAccessToken: 'private-user-token',
};
const operationId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const sessionId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

test('Frühe Vinted-Abmeldung gelangt über den Sitzungskanal zum Auftrag im Worker-Archiv', async (t) => {
  const page = Object.assign(new EventEmitter(), {
    url: () => 'https://www.vinted.de/',
    goto: async () => {
      for (const [path, status] of [
        ['refresh', 401],
        ['expire-cookies', 302],
      ]) {
        page.emit('response', {
          url: () => `https://www.vinted.de/web/api/auth/${path}?secret=private`,
          status: () => status,
        });
      }
    },
    context: () => ({ cookies: async () => [] }),
    evaluate: async () => ({
      flipbaseRequestFailure: 'forbidden',
      forbiddenProfileResponse: {
        contentType: 'application/json',
        body: '{"code":106,"message":"private"}',
      },
    }),
  });
  const commands = new BrowserSessionCommands(
    vintedBrowserActions({
      contexts: () => [{ pages: () => [page] }],
    } as unknown as BrowserConnection),
  );
  const browser = isolatedBrowserActions({
    request: async (input) => JSON.parse(JSON.stringify(await commands.request(input))),
  });
  await browser.initialize!();
  const directory = mkdtempSync(join(tmpdir(), 'session-refresh-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const restore = installWorkerLogArchive({
    directory,
    now: () => new Date('2026-12-22T13:00:00Z'),
  });
  let failure: unknown[] = [];
  let reports = 0;
  const runner = new MarketplaceSyncRunner(
    {
      open: async () => sessionId,
      run: async (_scope, _id, operation) => operation(browser),
      close: async () => undefined,
    },
    { write: async () => assert.fail('Kein Import bei abgemeldeter Sitzung') },
    {
      claim: async () => true,
      stage: async () => undefined,
      reportAccountBan: async () => {
        reports++;
      },
      fail: async (...args: unknown[]) => {
        failure = args.slice(3);
      },
    } as unknown as SupabaseMarketplaceOperationStore,
    { record: () => undefined },
  );
  try {
    await runner.runDispatched({
      ...scope,
      syncRead: {
        operationId,
        runnerId: operationId,
        workerEpoch: 2,
        sessionId,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        absoluteExpiresAt: new Date(Date.now() + 600_000).toISOString(),
      },
    });
  } finally {
    restore();
  }
  assert.deepEqual(failure, ['identity', 'unauthorized', undefined, false]);
  assert.equal(reports, 0);
  assert.deepEqual(page.eventNames(), []);
  const log = readFileSync(join(directory, 'worker-2026-12-22.log'), 'utf8');
  const outcome = JSON.parse(log.slice(log.indexOf('{')));
  assert.deepEqual(outcome, {
    event: 'vinted_session_refresh_outcome',
    operationId,
    refreshStatuses: [401],
    expiredCookies: true,
    elapsedMs: outcome.elapsedMs,
    guestProfileStatus: 403,
    profileCode: 106,
  });
  assert.ok(Number.isInteger(outcome.elapsedMs));
});

for (const failure of [
  'conversation_cache',
  'publication_cache',
  'initial_parser',
  'revoked_session',
  'pre_persist_access',
] as const) {
  test(`keeps technical import failures separate from revoked access: ${failure}`, async () => {
    const dispatched = {
      ...scope,
      userAccessToken: '',
      syncRead: {
        operationId,
        runnerId: operationId,
        workerEpoch: 2,
        sessionId,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        absoluteExpiresAt: new Date(Date.now() + 600_000).toISOString(),
      },
    };
    let outcome: Record<string, unknown> | undefined;
    let runs = 0;
    let writes = 0;
    let closes = 0;
    const events: MarketplaceOperationEvent[] = [];
    const operations = new SupabaseMarketplaceOperationStore({
      url: 'https://db.example.test',
      publishableKey: 'public-key',
      serviceRoleKey: 'server-key',
      fetch: async (input, init) => {
        const path = new URL(String(input)).pathname;
        if (path.endsWith('marketplace_sync_check'))
          return Response.json({ active: true, sessionId });
        if (path.endsWith('marketplace_sync_finish')) {
          outcome = JSON.parse(String(init?.body))['p_outcome'];
          return Response.json(true);
        }
        assert.fail(`Unexpected operation request: ${path}`);
      },
    });
    const runner = new MarketplaceSyncRunner(
      {
        open: async () => sessionId,
        run: async (_scope, _id, operation) => {
          runs++;
          if (failure === 'revoked_session' || (failure === 'pre_persist_access' && runs === 2))
            throw new MarketplaceBrowserSessionEndedError('expired');
          return operation({
            version: () => 'fixture',
            importAccount: async () => {
              if (failure === 'initial_parser') throw new Error('private parser detail');
              return {
                identity: { id: '123', username: 'test' },
                observedAt: '2026-11-03T10:00:00Z',
                entries: [],
                areas,
              };
            },
          });
        },
        close: async () => {
          closes++;
        },
      },
      {
        conversationVersions: async () => {
          if (failure === 'conversation_cache') throw new Error('private cache RPC detail');
          return [];
        },
        publicationVersions: async () => {
          if (failure === 'publication_cache') throw new Error('private cache RPC detail');
          return [];
        },
        write: async () => {
          writes++;
          return { profile: 0, publication: 0, conversation: 0, message: 0, sale: 0 };
        },
      },
      operations,
      { record: (event) => events.push(event) },
    );
    await runner.runDispatched(dispatched);
    const accessRevoked = failure === 'revoked_session' || failure === 'pre_persist_access';
    assert.equal(outcome?.['state'], 'failed');
    assert.equal(outcome?.['errorCode'], accessRevoked ? 'access' : 'parse');
    assert.equal(outcome?.['pausedReason'], accessRevoked ? 'access_revoked' : 'read_failed');
    assert.equal(writes, 0);
    assert.equal(closes, 1);
    assert.equal(events.at(-1)?.errorCode, accessRevoked ? 'access' : 'parse');
    assert.equal(JSON.stringify(outcome).includes('private'), false);
  });
}

test('reads exact favorite notifications without enabling message automation', async () => {
  const favoriteEvents = [
    {
      externalId: 'a43bc2e8-f2d5-4f2d-97d7-e0c82166d3a7',
      actorId: '73',
      itemId: '42',
      eventAt: '2026-10-08T11:59:00Z',
    },
  ];
  let saved: VintedAccountImport | undefined;
  const runner = new MarketplaceSyncRunner(
    {
      open: async () => sessionId,
      run: async (_scope, _id, operation) =>
        operation({
          version: () => 'fixture',
          importAccount: async () => ({
            identity: { id: '123', username: 'test' },
            observedAt: '2026-10-08T12:00:00Z',
            entries: [],
            areas,
          }),
          readFavoriteEvents: async (accountId) => {
            assert.equal(accountId, '123');
            return favoriteEvents;
          },
        }),
      close: async () => undefined,
    },
    {
      favoriteSettingsActive: async () => false,
      favoriteNotificationReadEnabled: async () => true,
      write: async (_scope, _id, snapshot) => {
        saved = snapshot;
        return { profile: 1, publication: 0, conversation: 0, message: 0, sale: 0 };
      },
    },
    {
      claim: async () => true,
      stage: async () => undefined,
      succeed: async () => undefined,
      fail: async () => assert.fail('Read-only favorites must not fail the sync'),
    } as unknown as SupabaseMarketplaceOperationStore,
    { record: () => undefined },
  );
  await runner.runDispatched({
    ...scope,
    userAccessToken: '',
    syncRead: {
      operationId,
      runnerId: operationId,
      workerEpoch: 2,
      sessionId,
      expiresAt: new Date(Date.now() + 60000).toISOString(),
      absoluteExpiresAt: new Date(Date.now() + 600000).toISOString(),
    },
  });
  assert.deepEqual(saved?.nativeFavoriteEvents, favoriteEvents);
  assert.equal(saved?.favoriteEvents, undefined);
});

for (const isDispatched of [false, true])
  for (const reason of ['unauthorized', 'forbidden', 'rate_limited'] as const) {
    test(`optional favorite failure ${reason} preserves verified normal data and its diagnosis (dispatched=${isDispatched})`, async () => {
      let saved: VintedAccountImport | undefined;
      let failed: unknown[] = [];
      let closed = false;
      const runner = new MarketplaceSyncRunner(
        {
          open: async () => sessionId,
          run: async (_scope, _id, operation) =>
            operation({
              version: () => 'fixture',
              importAccount: async () => ({
                identity: { id: '123', username: 'test' },
                observedAt: '2026-10-08T12:00:00Z',
                entries: [],
                areas,
              }),
              readFavoriteEvents: async () => {
                throw new VintedImportRequestError(reason, '900');
              },
            }),
          close: async () => {
            closed = true;
          },
        },
        {
          favoriteSettingsActive: async () => true,
          write: async (_scope, _id, snapshot) => {
            saved = snapshot;
            return { profile: 1, publication: 0, conversation: 0, message: 0, sale: 0 };
          },
        },
        {
          enqueue: async () => ({ id: operationId, requestedBy: scope.userId }),
          claim: async () => true,
          stage: async () => undefined,
          succeed: async () => assert.fail('Optional failure cannot count as complete success'),
          fail: async (...argumentsList: unknown[]) => {
            failed = argumentsList;
          },
        } as unknown as SupabaseMarketplaceOperationStore,
        { record: () => undefined },
      );
      if (isDispatched)
        await runner.runDispatched({
          ...scope,
          userAccessToken: '',
          syncRead: {
            operationId,
            runnerId: operationId,
            workerEpoch: 2,
            sessionId,
            expiresAt: new Date(Date.now() + 60000).toISOString(),
            absoluteExpiresAt: new Date(Date.now() + 600000).toISOString(),
          },
        });
      else {
        await runner.start(scope);
        await new Promise<void>((resolve) => setTimeout(resolve, 10));
      }
      assert.equal(saved?.identity.id, '123');
      assert.equal(saved?.favoriteEvents, undefined);
      assert.deepEqual(failed.slice(3), [
        reason === 'unauthorized' ? 'identity' : 'access',
        reason,
        '900',
        false,
      ]);
      assert.equal(closed, true);
    });
  }

for (const enabled of [false, true]) {
  test(`favorites are read in the same authorized import only when enabled=${enabled}`, async () => {
    let reads = 0;
    let checks = 0;
    let saved: VintedAccountImport | undefined;
    let closed = false;
    const dispatched = {
      ...scope,
      userAccessToken: '',
      syncRead: {
        operationId,
        runnerId: operationId,
        workerEpoch: 2,
        sessionId,
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        absoluteExpiresAt: new Date(Date.now() + 600000).toISOString(),
      },
    };
    const favoriteEvents = [
      { externalId: 'favorite-7', actorId: '456', itemId: '99', eventAt: '2026-10-08T12:00:00Z' },
    ];
    const runner = new MarketplaceSyncRunner(
      {
        open: async () => sessionId,
        run: async (_scope, id, operation) => {
          assert.equal(id, sessionId);
          checks++;
          return operation({
            version: () => 'fixture',
            importAccount: async () => ({
              identity: { id: '123', username: 'test' },
              observedAt: '2026-10-08T12:00:00Z',
              entries: [],
              areas,
            }),
            readFavoriteEvents: async (account, authorize) => {
              assert.equal(account, '123');
              await authorize();
              reads++;
              return favoriteEvents;
            },
          });
        },
        close: async () => {
          closed = true;
        },
      },
      {
        favoriteSettingsActive: async (binding, id) => {
          assert.equal(binding, dispatched);
          assert.equal(id, sessionId);
          return enabled;
        },
        write: async (_scope, id, snapshot) => {
          assert.equal(id, sessionId);
          saved = snapshot;
          return { profile: 1, publication: 0, conversation: 0, message: 0, sale: 0 };
        },
      },
      {
        claim: async () => true,
        stage: async () => undefined,
        succeed: async () => undefined,
        fail: async () => {
          assert.fail('Der Fixtureimport muss gelingen');
        },
      } as unknown as SupabaseMarketplaceOperationStore,
      { record: () => undefined },
    );
    await runner.runDispatched(dispatched);
    assert.equal(reads, enabled ? 1 : 0);
    assert.deepEqual(saved?.favoriteEvents, enabled ? favoriteEvents : undefined);
    assert.equal(checks, enabled ? 4 : 2);
    assert.equal(closed, true);
  });
}
const areas: VintedImportAreas = {
  profile: { status: 'complete' },
  publications: { status: 'complete' },
  conversations: { status: 'complete' },
  messages: { status: 'partial' },
  sales: { status: 'partial' },
  feedback: { status: 'failed', failure: 'network' },
};

for (const failure of ['denied', 'lost', 'open_failed'] as const) {
  test(`preclaimed browser requires recovery if authorization or startup is uncertain: ${failure}`, async () => {
    const dispatched = {
      ...scope,
      userAccessToken: '',
      syncRead: {
        operationId,
        runnerId: operationId,
        workerEpoch: 2,
        sessionId,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        absoluteExpiresAt: new Date(Date.now() + 600_000).toISOString(),
      },
    };
    let opens = 0;
    const operations = {
      claim: async () => {
        if (failure === 'lost') throw new Error('network');
        return failure !== 'denied';
      },
      fail: async () => undefined,
    } as unknown as SupabaseMarketplaceOperationStore;
    const runner = new MarketplaceSyncRunner(
      {
        open: async () => {
          opens++;
          throw new Error('startup');
        },
        run: async () => {
          throw new Error('not started');
        },
        close: async () => {
          assert.fail('No known local handle');
        },
      },
      {
        write: async () => {
          throw new Error('not started');
        },
      },
      operations,
      { record: () => undefined },
    );
    await assert.rejects(runner.runDispatched(dispatched));
    assert.equal(opens, failure === 'open_failed' ? 1 : 0);
  });
}

// Vorfall 17.12.2026: Ein Chromium-Container endete vor der Bereitschaft. Der Broker hatte
// die Reservierung bereits freigegeben, trotzdem verlangte der Abgleich eine Wiederherstellung
// und beendete den ganzen Worker. Nur ungeklärte Fälle dürfen weiter eskalieren.
for (const startFailure of [
  'released',
  'stopped_uncleanly',
  'stop_uncertain',
  'release_lost',
  'fail_lost',
] as const) {
  test(`gescheiterter Browserstart im Abgleich: ${startFailure}`, async () => {
    const dispatched = {
      ...scope,
      userAccessToken: '',
      syncRead: {
        operationId,
        runnerId: operationId,
        workerEpoch: 2,
        sessionId,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        absoluteExpiresAt: new Date(Date.now() + 600_000).toISOString(),
      },
    };
    const failures: string[] = [];
    let released = false;
    let writes = 0;
    const broker = new MarketplaceBrowserSessionBroker({
      leases: {
        acquire: async (leaseScope) => ({
          id: sessionId,
          scope: leaseScope,
          expiresAt: Date.now() + 60_000,
          active: true,
        }),
        assertActive: async () => !released,
        release: async () => {
          if (startFailure === 'release_lost') throw new Error('network');
          released = true;
        },
      },
      profiles: { resolve: async () => 'sync-profile' },
      recovery: { recover: async () => undefined },
      browsers: {
        open: async () => {
          if (startFailure === 'stopped_uncleanly') throw new CloudBrowserStoppedUncleanlyError();
          if (startFailure === 'stop_uncertain') throw new CloudBrowserStopUncertainError();
          throw new Error('Chromium-Containerstart fehlgeschlagen');
        },
        stop: async () => undefined,
      },
    });
    const operations = {
      claim: async () => true,
      stage: async () => undefined,
      succeed: async () => assert.fail('Ohne Browser darf kein Abgleich gelingen'),
      fail: async (_scope: unknown, _id: string, _runnerId: string, code: string) => {
        if (startFailure === 'fail_lost') throw new Error('network');
        failures.push(code);
      },
    } as unknown as SupabaseMarketplaceOperationStore;
    const runner = new MarketplaceSyncRunner(
      broker,
      {
        write: async () => {
          writes++;
          return { profile: 0, publication: 0, conversation: 0, message: 0, sale: 0 };
        },
      },
      operations,
      { record: () => undefined },
    );
    if (startFailure === 'released' || startFailure === 'stopped_uncleanly') {
      await runner.runDispatched(dispatched);
      assert.deepEqual(failures, [startFailure === 'released' ? 'browser' : 'cleanup']);
      assert.equal(released, true);
    } else {
      await assert.rejects(runner.runDispatched(dispatched), /Wiederherstellung/);
      if (startFailure !== 'fail_lost') assert.equal(released, false);
    }
    assert.equal(writes, 0);
  });
}

test('new durable dispatcher queues a manual read without opening an inline browser', async () => {
  let nudges = 0;
  let opens = 0;
  const operations = {
    enqueue: async () => ({ id: operationId, requestedBy: scope.userId }),
    claim: async () => true,
    fail: async () => undefined,
  } as unknown as SupabaseMarketplaceOperationStore;
  const runner = new MarketplaceSyncRunner(
    {
      open: async () => {
        opens++;
        return sessionId;
      },
      run: async () => {
        throw new Error('Must not execute inline');
      },
      close: async () => undefined,
    },
    { write: async () => ({ profile: 0, publication: 0, conversation: 0, message: 0, sale: 0 }) },
    operations,
    undefined,
    () => {
      nudges++;
    },
  );
  assert.equal(await runner.start(scope), operationId);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(opens, 0);
  assert.equal(nudges, 1);
});

test('doppelter Start nutzt einen Auftrag und öffnet nur einen Browser', async () => {
  let claimed = false;
  let opens = 0;
  let writes = 0;
  let closes = 0;
  let savedSources: unknown;
  const events: MarketplaceOperationEvent[] = [];
  let done!: () => void;
  const completed = new Promise<void>((resolve) => {
    done = resolve;
  });
  const operations = {
    enqueue: async () => ({ id: operationId, requestedBy: scope.userId }),
    claim: async () => {
      if (claimed) return false;
      claimed = true;
      return true;
    },
    stage: async () => undefined,
    succeed: async (...args: unknown[]) => {
      savedSources = args[6];
      done();
    },
    fail: async () => {
      throw new Error('Auftrag darf nicht fehlschlagen');
    },
  } as unknown as SupabaseMarketplaceOperationStore;
  const broker = {
    open: async () => {
      opens += 1;
      return sessionId;
    },
    run: async <T>(
      _scope: typeof scope,
      _id: string,
      operation: (browser: BrowserInfo) => Promise<T>,
    ) =>
      operation({
        version: () => 'test',
        importAccount: async (authorize, onStage) => {
          await authorize();
          await onStage?.('profile');
          return {
            identity: { id: '123', username: 'test' },
            observedAt: '2026-09-28T10:00:00Z',
            entries: [],
            areas,
            sourceRequestCount: 7,
            browserReadFailures: ['navigation'] as VintedBrowserReadFailure[],
            sourceReadFailures: [
              { area: 'messages' as const, issue: 'http_status' as const, status: 404 },
            ],
          };
        },
      }),
    close: async () => {
      closes += 1;
    },
  };
  const imports = {
    write: async () => {
      writes += 1;
      return { profile: 1, publication: 0, conversation: 0, message: 0, sale: 0 };
    },
  };
  const runner = new MarketplaceSyncRunner(broker, imports, operations, {
    record: (event) => events.push(event),
  });
  assert.equal(await runner.start(scope), operationId);
  assert.equal(await runner.start(scope), operationId);
  await completed;
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(savedSources, areas);
  assert.equal(opens, 1);
  assert.equal(writes, 1);
  assert.equal(closes, 1);
  assert.equal(
    events.find((event) => event.stage === 'cleanup' && event.outcome === 'completed')
      ?.sourceRequestCount,
    7,
  );
  assert.deepEqual(events.at(-1)?.browserReadFailures, ['navigation']);
  assert.deepEqual(events.at(-1)?.sourceReadFailures, [
    { area: 'messages', issue: 'http_status', status: 404 },
  ]);
});

test('abgelaufener Zugriff beendet den Auftrag ohne Datenübernahme', async () => {
  let failedCode: string | null = null;
  let writes = 0;
  let done!: () => void;
  const completed = new Promise<void>((resolve) => {
    done = resolve;
  });
  const operations = {
    enqueue: async () => ({ id: operationId, requestedBy: scope.userId }),
    claim: async () => true,
    stage: async () => undefined,
    succeed: async () => {
      throw new Error('Darf nicht erfolgreich sein');
    },
    fail: async (_scope: typeof scope, _id: string, _runnerId: string, code: string) => {
      failedCode = code;
      done();
    },
  } as unknown as SupabaseMarketplaceOperationStore;
  const runner = new MarketplaceSyncRunner(
    {
      open: async () => sessionId,
      run: async () => {
        throw new MarketplaceBrowserSessionEndedError('expired');
      },
      close: async () => undefined,
    },
    {
      write: async () => {
        writes += 1;
        return { profile: 0, publication: 0, conversation: 0, message: 0, sale: 0 };
      },
    },
    operations,
  );
  await runner.start(scope);
  await completed;
  assert.equal(failedCode, 'access');
  assert.equal(writes, 0);
});

for (const requestFailure of [
  'unauthorized',
  'browser_context',
  'rate_limited',
  'timeout',
] as const) {
  test(`Erhält die Fehlerursache bei Profil- und Postfachabrufen: ${requestFailure}`, async () => {
    const direct = requestFailure === 'rate_limited' || requestFailure === 'timeout';
    const retryAfter =
      requestFailure === 'rate_limited' ? new Date(Date.now() + 900_000).toISOString() : undefined;
    let failureDetails: unknown[] = [];
    let failedCode: string | null = null;
    let writes = 0;
    let closes = 0;
    let done!: () => void;
    const completed = new Promise<void>((resolve) => {
      done = resolve;
    });
    const events: MarketplaceOperationEvent[] = [];
    const operations = {
      enqueue: async () => ({ id: operationId, requestedBy: scope.userId }),
      claim: async () => true,
      stage: async () => undefined,
      succeed: async () => assert.fail('Eine ungültige Anmeldung darf nicht bestätigt werden'),
      fail: async (
        _scope: typeof scope,
        _id: string,
        _runnerId: string,
        code: string,
        ...args: unknown[]
      ) => {
        failedCode = code;
        failureDetails = args;
        done();
      },
    } as unknown as SupabaseMarketplaceOperationStore;
    const runner = new MarketplaceSyncRunner(
      {
        open: async () => sessionId,
        run: async <T>(
          _scope: typeof scope,
          _id: string,
          operation: (browser: BrowserInfo) => Promise<T>,
        ) =>
          operation({
            version: () => 'test',
            importAccount: async (_authorize, onStage) => {
              if (direct) {
                await onStage?.('conversations');
                throw new VintedImportRequestError(requestFailure, retryAfter);
              }
              await onStage?.('profile');
              throw new VintedImportReadError(
                'profile',
                new VintedImportRequestError(
                  requestFailure,
                  undefined,
                  requestFailure === 'browser_context' ? 'navigation' : undefined,
                ),
              );
            },
          }),
        close: async () => {
          closes += 1;
        },
      },
      {
        write: async () => {
          writes += 1;
          return { profile: 0, publication: 0, conversation: 0, message: 0, sale: 0 };
        },
      },
      operations,
      { record: (event) => events.push(event) },
    );
    await runner.start(scope);
    await completed;
    assert.equal(
      failedCode,
      direct ? 'conversations' : requestFailure === 'unauthorized' ? 'identity' : 'profile',
    );
    assert.deepEqual(failureDetails, [requestFailure, retryAfter, false]);
    assert.equal(writes, 0);
    assert.equal(closes, 1);
    assert.equal(events.at(-1)?.requestFailure, requestFailure);
    assert.deepEqual(
      events.at(-1)?.browserReadFailures,
      requestFailure === 'browser_context' ? ['navigation'] : undefined,
    );
  });
}

for (const outcome of ['saved', 'read_failed', 'nothing_due'] as const) {
  test(`liest fällige Teile des Vinted-Katalogs nach, ohne den Abgleich zu gefährden: ${outcome}`, async () => {
    const dispatched = {
      ...scope,
      userAccessToken: '',
      syncRead: {
        operationId,
        runnerId: operationId,
        workerEpoch: 2,
        sessionId,
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        absoluteExpiresAt: new Date(Date.now() + 600000).toISOString(),
      },
    };
    const catalogRead = { observedAt: '2026-11-06T12:00:00Z', categories: [] };
    let catalogReads = 0;
    let catalogSaves = 0;
    let writes = 0;
    let succeeded = false;
    const runner = new MarketplaceSyncRunner(
      {
        open: async () => sessionId,
        run: async (_scope, id, operation) => {
          assert.equal(id, sessionId);
          return operation({
            version: () => 'fixture',
            importAccount: async () => ({
              identity: { id: '123', username: 'test' },
              observedAt: '2026-11-06T12:00:00Z',
              entries: [],
              areas,
            }),
            readListingCatalog: async (account, request, authorize) => {
              assert.equal(account, '123');
              assert.deepEqual(request, { includeTree: true, categoryIds: [1819] });
              await authorize();
              catalogReads++;
              if (outcome === 'read_failed') throw new Error('Vinted blockiert');
              return catalogRead;
            },
          });
        },
        close: async () => undefined,
      },
      {
        listingCatalogWork: async (binding, id) => {
          assert.equal(binding, dispatched);
          assert.equal(id, sessionId);
          return outcome === 'nothing_due' ? null : { includeTree: true, categoryIds: [1819] };
        },
        saveListingCatalog: async (_binding, id, read) => {
          assert.equal(id, sessionId);
          assert.equal(read, catalogRead);
          catalogSaves++;
          return { categories: 0, failed: 0 };
        },
        write: async () => {
          writes++;
          return { profile: 1, publication: 0, conversation: 0, message: 0, sale: 0 };
        },
      },
      {
        claim: async () => true,
        stage: async () => undefined,
        succeed: async () => {
          succeeded = true;
        },
        fail: async () => {
          assert.fail('Der Katalog darf den Abgleich nicht scheitern lassen');
        },
      } as unknown as SupabaseMarketplaceOperationStore,
      { record: () => undefined },
    );
    await runner.runDispatched(dispatched);
    assert.equal(catalogReads, outcome === 'nothing_due' ? 0 : 1);
    assert.equal(catalogSaves, outcome === 'saved' ? 1 : 0);
    assert.equal(writes, 1);
    assert.equal(succeeded, true);
  });
}

test('nutzt den aktuellen Verkaufsbaum beim geplanten Abruf und holt ihn beim Kontoabgleich neu', async () => {
  const dispatched = {
    ...scope,
    userAccessToken: '',
    syncRead: {
      operationId,
      authorizationKind: 'scheduled_read' as const,
      runnerId: operationId,
      workerEpoch: 2,
      sessionId,
      expiresAt: new Date(Date.now() + 60000).toISOString(),
      absoluteExpiresAt: new Date(Date.now() + 600000).toISOString(),
    },
  };
  let receivedOptions: { cachedSellingTreeAccountId?: string } | undefined;
  const runner = new MarketplaceSyncRunner(
    {
      open: async () => sessionId,
      run: async (_scope, _id, operation) =>
        operation({
          version: () => 'fixture',
          importAccount: async (
            _authorize,
            _onStage,
            _previousConversations,
            _requestedConversation,
            _previousPublications,
            options,
          ) => {
            receivedOptions = options;
            return {
              identity: { id: '123', username: 'test' },
              observedAt: '2026-11-15T12:00:00Z',
              entries: [],
              areas,
            };
          },
        }),
      close: async () => undefined,
    },
    {
      freshSellingTreeAccountId: async (binding, id) => {
        assert.equal(binding, dispatched);
        assert.equal(id, sessionId);
        return '123';
      },
      write: async () => ({ profile: 1, publication: 0, conversation: 0, message: 0, sale: 0 }),
    },
    {
      claim: async () => true,
      stage: async () => undefined,
      succeed: async () => undefined,
      fail: async () => assert.fail('Der Abgleich muss gelingen'),
    } as unknown as SupabaseMarketplaceOperationStore,
    { record: () => undefined },
  );
  await runner.runDispatched(dispatched);
  assert.deepEqual(receivedOptions, { cachedSellingTreeAccountId: '123' });
  await runner.runDispatched({
    ...dispatched,
    syncRead: { ...dispatched.syncRead, authorizationKind: 'manual_read' },
  });
  assert.equal(receivedOptions, undefined);
});

test('überspringt Favoriten- und Katalogabruf bei gesperrtem Vinted-Konto', async () => {
  let favoriteChecks = 0;
  let catalogChecks = 0;
  let writes = 0;
  const dispatched = {
    ...scope,
    userAccessToken: '',
    syncRead: {
      operationId,
      authorizationKind: 'scheduled_read' as const,
      runnerId: operationId,
      workerEpoch: 2,
      sessionId,
      expiresAt: new Date(Date.now() + 60000).toISOString(),
      absoluteExpiresAt: new Date(Date.now() + 600000).toISOString(),
    },
  };
  const runner = new MarketplaceSyncRunner(
    {
      open: async () => sessionId,
      run: async (_scope, _id, operation) =>
        operation({
          version: () => 'fixture',
          importAccount: async () => ({
            identity: { id: '123', username: 'wiehenvintage' },
            observedAt: '2026-12-06T13:00:00Z',
            entries: [],
            areas,
            accountBan: { banned: true, banDate: null },
          }),
          readFavoriteEvents: async () => assert.fail('Favoriten dürfen bei Sperre nicht laufen'),
        }),
      close: async () => undefined,
    },
    {
      favoriteSettingsActive: async () => {
        favoriteChecks += 1;
        return true;
      },
      listingCatalogWork: async () => {
        catalogChecks += 1;
        return null;
      },
      write: async () => {
        writes += 1;
        return { profile: 1, publication: 0, conversation: 0, message: 0, sale: 0 };
      },
    },
    {
      claim: async () => true,
      stage: async () => undefined,
      succeed: async () => undefined,
      fail: async () => assert.fail('Der Abgleich muss gelingen'),
    } as unknown as SupabaseMarketplaceOperationStore,
    { record: () => undefined },
  );
  await runner.runDispatched(dispatched);
  assert.equal(favoriteChecks, 0);
  assert.equal(catalogChecks, 0);
  assert.equal(writes, 1);
});

for (const reading of [
  { code: 106, banned: false, report: 'ok' },
  { code: 999, banned: false, report: 'ok' },
  { code: 106, banned: false, report: 'error' },
] as const) {
  test(`meldet eine abgelehnte Profilabfrage als Kontosperre oder Codelisteneintrag: ${reading.code}/${reading.report}`, async () => {
    const dispatched = {
      ...scope,
      userAccessToken: '',
      syncRead: {
        operationId,
        runnerId: operationId,
        workerEpoch: 2,
        sessionId,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        absoluteExpiresAt: new Date(Date.now() + 600_000).toISOString(),
      },
    };
    let outcome: Record<string, unknown> | undefined;
    let reported: Record<string, unknown> | undefined;
    let closedBeforeReport = false;
    let closes = 0;
    const operations = new SupabaseMarketplaceOperationStore({
      url: 'https://db.example.test',
      publishableKey: 'public-key',
      serviceRoleKey: 'server-key',
      fetch: async (input, init) => {
        const path = new URL(String(input)).pathname;
        if (path.endsWith('marketplace_sync_check'))
          return Response.json({ active: true, sessionId });
        if (path.endsWith('marketplace_sync_stage')) return Response.json(true);
        if (path.endsWith('marketplace_sync_report_account_ban')) {
          closedBeforeReport = closes > 0;
          reported = JSON.parse(String(init?.body))['p_ban'];
          return reading.report === 'ok'
            ? Response.json(true)
            : Response.json({ message: 'private' }, { status: 500 });
        }
        if (path.endsWith('marketplace_sync_finish')) {
          outcome = JSON.parse(String(init?.body))['p_outcome'];
          return Response.json(true);
        }
        assert.fail(`Unexpected operation request: ${path}`);
      },
    });
    const runner = new MarketplaceSyncRunner(
      {
        open: async () => sessionId,
        run: async (_scope, _id, operation) =>
          operation({
            version: () => 'fixture',
            importAccount: async () => {
              throw new VintedImportReadError(
                'profile',
                new VintedImportRequestError('forbidden', undefined, undefined, undefined, {
                  source: 'forbidden',
                  fields: {
                    status: 403,
                    content_type: 'application/json',
                    code: reading.code,
                    message_code: 'access_denied',
                    'errors[0].field': 'ignored',
                  },
                }),
              );
            },
          }),
        close: async () => {
          closes++;
        },
      },
      {
        write: async () => assert.fail('Ein abgelehnter Abruf darf nichts übernehmen'),
      },
      operations,
      { record: () => undefined },
    );
    const log = process.stderr.write;
    process.stderr.write = (() => true) as typeof process.stderr.write;
    try {
      await runner.runDispatched(dispatched);
    } finally {
      process.stderr.write = log;
    }
    assert.equal(closedBeforeReport, false);
    assert.deepEqual(reported, {
      ...(reading.banned ? { banned: true } : {}),
      signal: {
        source: 'forbidden',
        status: 403,
        content_type: 'application/json',
        code: reading.code,
        message_code: 'access_denied',
      },
    });
    assert.equal(outcome?.['state'], 'failed');
    assert.equal(
      outcome?.['pausedReason'],
      reading.banned && reading.report === 'ok' ? null : 'forbidden',
    );
  });
}
