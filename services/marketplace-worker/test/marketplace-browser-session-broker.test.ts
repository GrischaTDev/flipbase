import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MarketplaceBrowserSessionEndedError,
  MarketplaceBrowserSessionBroker,
  type BrowserLease,
  type BrowserSessionScope,
  type BrowserSessionTelemetryEvent,
} from '../src/marketplace-browser-session-broker.ts';
import {
  ChromiumStartError,
  CloudBrowserStopUncertainError,
  CloudBrowserStoppedUncleanlyError,
} from '../src/cloud-browser-contracts.ts';
import { SupabaseBrowserSessionStore } from '../src/supabase-browser-session-store.ts';
import { ChromiumBoundProfileStore } from '../src/chromium-bound-profile-store.ts';

type BrokerOptions = ConstructorParameters<typeof MarketplaceBrowserSessionBroker>[0];

function createTestBroker(
  options: Omit<BrokerOptions, 'recovery'> & { recovery?: BrokerOptions['recovery'] },
): MarketplaceBrowserSessionBroker {
  return new MarketplaceBrowserSessionBroker({
    ...options,
    recovery: options.recovery ?? { recover: async () => undefined },
  });
}

test('closed setup presence still permits immutable session cleanup through the real bound profile path', async () => {
  const id = '57000000-0000-4000-8000-000000000001',
    profileId = 'chromium_57000000-0000-4000-8000-000000000002';
  const scope: BrowserSessionScope = {
    workspaceId: id,
    connectionId: id,
    userId: id,
    userAccessToken: '',
    accountAction: {
      actionId: id,
      claimToken: id,
      workerId: id,
      workerEpoch: 1,
      runnerId: id,
      sessionId: id,
      setupId: id,
      expiresAt: new Date(Date.now() + 90_000).toISOString(),
      absoluteExpiresAt: new Date(Date.now() + 600_000).toISOString(),
    },
  };
  const events: string[] = [];
  const leases = new SupabaseBrowserSessionStore({
    url: 'https://db.example',
    publishableKey: 'public',
    serviceRoleKey: 'server',
    runtime: { workerId: id, workerEpoch: 1 },
    fetch: async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.pathname, '/rest/v1/marketplace_browser_sessions');
      assert.equal(url.searchParams.get('public_id'), 'eq.' + id);
      if (init?.method === 'PATCH') {
        events.push('release');
        assert.equal(JSON.parse(String(init.body)).state, 'closed');
        return Response.json([{}]);
      }
      if (url.searchParams.get('state') === 'eq.closed') return Response.json([]);
      assert.equal(url.searchParams.get('cloud_setup_id'), 'eq.' + id);
      events.push('profile-read');
      return Response.json([{ provider_profile_id: profileId }]);
    },
  });
  const bound = new ChromiumBoundProfileStore({
    profiles: leases,
    registry: { resolve: async () => ({ profileId, workspaceId: id, connectionId: id }) },
    assertNetwork: async () => {
      events.push('execution-denied');
      throw new Error('dialog presence revoked');
    },
  });
  const lease = { id, scope, expiresAt: Date.now() + 90_000, active: true };
  await assert.rejects(bound.resolve(lease), /dialog presence revoked/);
  events.length = 0;
  const broker = createTestBroker({
    leases,
    profiles: bound,
    authorizeRuntime: async () => true,
    browsers: {
      open: async () => {
        throw new Error('must not launch');
      },
      stop: async (profile) => {
        assert.equal(profile, profileId);
        events.push('physical-stop');
      },
    },
  });
  await broker.discardUnstartedAction(scope);
  assert.deepEqual(events, ['profile-read', 'physical-stop', 'release']);
});

const scopeA: BrowserSessionScope = {
  workspaceId: 'workspace-a',
  connectionId: 'account-a',
  userId: 'user-a',
  userAccessToken: 'test-token-a',
};
const scopeB = { ...scopeA, connectionId: 'account-b' };

test('listing browser cannot be borrowed by an interactive scope or another attempt', async () => {
  const { broker } = setup();
  const listingWrite = {
    jobId: '9007199254740993',
    claimToken: 'claim-a',
    workerId: 'worker-a',
    workerEpoch: 1,
    runnerId: 'runner-a',
    sessionId: 'lease-1',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    absoluteExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  };
  const writeScope = { ...scopeA, userAccessToken: '', listingWrite },
    id = await broker.open(writeScope);
  await assert.rejects(
    broker.run(scopeA, id, async () => undefined),
    /Sitzungszugriff/,
  );
  for (const replacement of [
    { claimToken: 'other' },
    { jobId: '9007199254740994' },
    { workerEpoch: 2 },
    { runnerId: 'other' },
    { sessionId: 'other' },
  ]) {
    await assert.rejects(
      broker.run(
        { ...writeScope, listingWrite: { ...listingWrite, ...replacement } },
        id,
        async () => undefined,
      ),
      /Sitzungszugriff/,
    );
  }
  await assert.rejects(
    broker.open({ ...writeScope, negotiationWrite: { ...listingWrite } }),
    /Sitzungszugriff/,
  );
  await broker.close(writeScope, id);
});

for (const failureStage of ['lease_acquire', 'profile_resolve', 'browser_start'] as const) {
  test(`reports ${failureStage} without private startup details`, async () => {
    const failures: unknown[][] = [];
    let released = false;
    const privateFailure = new Error('private-password-and-account-data');
    const broker = createTestBroker({
      onStartFailure: (...fields) => failures.push(fields),
      leases: {
        acquire: async (scope) => {
          if (failureStage === 'lease_acquire') throw privateFailure;
          return { id: 'lease', scope, expiresAt: Date.now() + 60_000, active: true };
        },
        assertActive: async () => true,
        release: async () => {
          released = true;
        },
      },
      profiles: {
        resolve: async () => {
          if (failureStage === 'profile_resolve') throw privateFailure;
          return 'profile';
        },
      },
      browsers: {
        open: async () => {
          throw privateFailure;
        },
        stop: async () => undefined,
      },
    });
    await assert.rejects(broker.open(scopeA));
    assert.deepEqual(failures, [[failureStage]]);
    assert.equal(released, failureStage !== 'lease_acquire');
    assert.equal(JSON.stringify(failures).includes('private-password'), false);
  });
}

test('reports the checked phase and detail of a failed browser start', async () => {
  const failures: unknown[][] = [];
  const broker = createTestBroker({
    onStartFailure: (...fields) => failures.push(fields),
    leases: {
      acquire: async (scope) => ({
        id: 'lease',
        scope,
        expiresAt: Date.now() + 60_000,
        active: true,
      }),
      assertActive: async () => true,
      release: async () => undefined,
    },
    profiles: { resolve: async () => 'profile' },
    browsers: {
      open: async () => {
        throw new ChromiumStartError('initialize', 'Error: Startseite nicht geladen');
      },
      stop: async () => undefined,
    },
  });
  await assert.rejects(broker.open(scopeA), /Browserstart fehlgeschlagen/);
  assert.deepEqual(failures, [['browser_start', 'initialize: Error: Startseite nicht geladen']]);
});

test('message claims cannot be borrowed by another claim or an interactive login', async () => {
  const { broker } = setup();
  const writeScope = {
    ...scopeA,
    userAccessToken: '',
    messageWrite: {
      messageId: 'message-a',
      claimToken: 'claim-a',
      workerId: 'worker-a',
      workerEpoch: 1,
      runnerId: 'runner-a',
      sessionId: 'lease-1',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      absoluteExpiresAt: new Date(Date.now() + 600_000).toISOString(),
    },
  };
  const id = await broker.open(writeScope);
  await assert.rejects(
    broker.run(scopeA, id, async () => undefined),
    /Sitzungszugriff/,
  );
  await assert.rejects(
    broker.run(
      { ...writeScope, messageWrite: { ...writeScope.messageWrite, claimToken: 'other-claim' } },
      id,
      async () => undefined,
    ),
    /Sitzungszugriff/,
  );
  await assert.rejects(
    broker.run(
      { ...writeScope, messageWrite: { ...writeScope.messageWrite, workerEpoch: 2 } },
      id,
      async () => undefined,
    ),
    /Sitzungszugriff/,
  );
  await broker.close(writeScope, id);
});

test('a write claim cannot coexist with a read or setup authorization', async () => {
  const { broker } = setup();
  const mixedScope = {
    ...scopeA,
    cloudSetup: { setupId: 'setup-a' },
    messageWrite: {
      messageId: 'message-a',
      claimToken: 'claim-a',
      workerId: 'worker-a',
      workerEpoch: 1,
      runnerId: 'runner-a',
      sessionId: 'lease-1',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      absoluteExpiresAt: new Date(Date.now() + 600_000).toISOString(),
    },
  };
  await assert.rejects(broker.open(mixedScope), /Sitzungszugriff/);
});

test('setup session cannot be reused through normal or another setup scope', async () => {
  const { broker } = setup();
  const setupScope = { ...scopeA, cloudSetup: { setupId: 'setup-a' } };
  const id = await broker.open(setupScope);
  await assert.rejects(
    broker.run(scopeA, id, async () => undefined),
    /Sitzungszugriff/,
  );
  await assert.rejects(
    broker.run({ ...scopeA, cloudSetup: { setupId: 'setup-b' } }, id, async () => undefined),
    /Sitzungszugriff/,
  );
  await broker.close(setupScope, id);
});

function setup(
  options: {
    now?: () => number;
    authorizeScope?: (scope: BrowserSessionScope) => Promise<void>;
    onSessionEvent?: (event: BrowserSessionTelemetryEvent) => void;
  } = {},
) {
  const leases = new Map<string, BrowserLease>();
  const stopped: string[] = [];
  const broker = createTestBroker({
    now: options.now,
    onSessionEvent: options.onSessionEvent,
    leases: {
      authorizeScope: options.authorizeScope ?? (async () => undefined),
      acquire: async (scope) => {
        if (
          [...leases.values()].some(
            (lease) => lease.scope.connectionId === scope.connectionId && lease.active,
          )
        ) {
          throw new Error('Konto wird bereits bedient');
        }
        const lease = {
          id: `lease-${leases.size + 1}`,
          scope: { ...scope },
          expiresAt: Date.now() + 600_000,
          active: true,
        };
        leases.set(lease.id, lease);
        return lease;
      },
      assertActive: async (lease) => Boolean(leases.get(lease.id)?.active),
      release: async (lease) => {
        lease.active = false;
      },
    },
    profiles: { resolve: async (lease) => `provider-${lease.scope.connectionId}` },
    browsers: {
      open: async (profileId) => ({
        close: async () => {
          stopped.push(profileId);
        },
        run: async (operation) => operation({ version: () => profileId }),
      }),
      stop: async (profileId) => {
        stopped.push(profileId);
      },
    },
  });
  return { broker, leases, stopped };
}

test('binds access to workspace, account, and operator', async () => {
  const { broker, leases, stopped } = setup();
  const id = await broker.open(scopeA);
  await assert.rejects(
    broker.run(scopeB, id, async (browser) => browser.version()),
    /Sitzungszugriff verweigert/,
  );
  await assert.rejects(
    broker.run({ ...scopeA, workspaceId: 'workspace-b' }, id, async (browser) => browser.version()),
    /Sitzungszugriff verweigert/,
  );
  await assert.rejects(
    broker.run({ ...scopeA, userId: 'user-b' }, id, async (browser) => browser.version()),
    /Sitzungszugriff verweigert/,
  );
  assert.equal(
    await broker.run({ ...scopeA, userAccessToken: 'renewed-token' }, id, async (browser) =>
      browser.version(),
    ),
    'provider-account-a',
  );
  assert.equal(leases.get(id)?.scope.userAccessToken, 'renewed-token');
  assert.equal(
    await broker.run(scopeA, id, async (browser) => browser.version()),
    'provider-account-a',
  );
  assert.deepEqual(stopped, []);
});

test('interactive access cannot operate a background read session of the same account', async () => {
  const { broker } = setup();
  const readScope = {
    ...scopeA,
    userAccessToken: '',
    syncRead: {
      operationId: 'operation-a',
      runnerId: 'runner-a',
      workerEpoch: 1,
      sessionId: 'lease-1',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      absoluteExpiresAt: new Date(Date.now() + 600_000).toISOString(),
    },
  };
  const id = await broker.open(readScope);
  await assert.rejects(
    broker.run(scopeA, id, async (browser) => browser.version()),
    /Sitzungszugriff verweigert/,
  );
  await assert.rejects(
    broker.run(
      { ...readScope, syncRead: { ...readScope.syncRead, workerEpoch: 2 } },
      id,
      async (browser) => browser.version(),
    ),
    /Sitzungszugriff verweigert/,
  );
  await broker.close(readScope, id);
});

test('a worker that lost its runtime cannot stop a profile reused by its successor', async () => {
  let permitted = true;
  let stopped = 0;
  const broker = createTestBroker({
    authorizeRuntime: async () => permitted,
    leases: {
      acquire: async (scope) => ({
        id: 'lease-a',
        scope,
        expiresAt: Date.now() + 60_000,
        active: true,
      }),
      assertActive: async () => true,
      release: async () => undefined,
    },
    profiles: { resolve: async () => 'profile-a' },
    browsers: {
      open: async () => ({
        close: async () => {
          stopped++;
        },
        run: async (op) => op({ version: () => '' }),
      }),
      stop: async () => {
        stopped++;
      },
    },
  });
  await broker.open(scopeA);
  permitted = false;
  await assert.rejects(broker.shutdown(), /Browser-Stopp fehlgeschlagen/);
  assert.equal(stopped, 0);
});

test('recovers before serving and stops every active profile on shutdown', async () => {
  const { broker, leases, stopped } = setup();
  await broker.ready();
  const first = await broker.open(scopeA);
  const second = await broker.open(scopeB);
  await broker.shutdown();
  assert.deepEqual(stopped, ['provider-account-a', 'provider-account-b']);
  assert.equal(leases.get(first)?.active, false);
  assert.equal(leases.get(second)?.active, false);
  await assert.rejects(broker.run(scopeA, first, async (browser) => browser.version()));
});

test('does not start a new browser before restart cleanup succeeds', async () => {
  let recoveries = 0;
  let acquisitions = 0;
  const broker = createTestBroker({
    recovery: {
      recover: async () => {
        recoveries += 1;
        if (recoveries === 1) throw new Error('private provider error');
      },
    },
    leases: {
      acquire: async (scope) => {
        acquisitions += 1;
        return { id: 'lease-a', scope, expiresAt: Date.now() + 60_000, active: true };
      },
      assertActive: async () => true,
      release: async () => undefined,
    },
    profiles: { resolve: async () => 'profile-a' },
    browsers: {
      open: async () => ({
        close: async () => undefined,
        run: async (operation) => operation({ version: () => 'test' }),
      }),
      stop: async () => undefined,
    },
  });
  await assert.rejects(broker.open(scopeA), /Browser-Bereinigung fehlgeschlagen/);
  assert.equal(acquisitions, 0);
  await broker.open(scopeA);
  assert.equal(recoveries, 2);
  assert.equal(acquisitions, 1);
});

test('expires access and explicitly stops its provider profile', async () => {
  const { broker, leases, stopped } = setup();
  const id = await broker.open(scopeA);
  leases.get(id)!.expiresAt = Date.now() - 1;
  await assert.rejects(
    broker.run(scopeA, id, async (browser) => browser.version()),
    MarketplaceBrowserSessionEndedError,
  );
  assert.deepEqual(stopped, ['provider-account-a']);
  assert.equal(leases.get(id)!.active, false);
});

test('rechecks the lease before every operation and stops after revocation', async () => {
  const { broker, leases, stopped } = setup();
  const id = await broker.open(scopeA);
  leases.get(id)!.active = false;
  await assert.rejects(
    broker.run(scopeA, id, async (browser) => browser.version()),
    /Sitzung abgelaufen/,
  );
  assert.deepEqual(stopped, ['provider-account-a']);
});

test('stops and releases on browser interruption', async () => {
  const { broker, leases, stopped } = setup();
  const id = await broker.open(scopeA);
  await assert.rejects(
    broker.run(scopeA, id, async () => {
      throw new Error('private CDP URL');
    }),
    MarketplaceBrowserSessionEndedError,
  );
  assert.deepEqual(stopped, ['provider-account-a']);
  assert.equal(leases.get(id)!.active, false);
  await assert.rejects(
    broker.run(scopeA, id, async (browser) => browser.version()),
    /Sitzungszugriff verweigert/,
  );
});

test('releases a lease if the provider fails to start', async () => {
  const { broker, leases } = setup();
  const broken = createTestBroker({
    leases: {
      acquire: async (scope) => {
        const lease = { id: 'failed', scope, expiresAt: Date.now() + 60_000, active: true };
        leases.set(lease.id, lease);
        return lease;
      },
      assertActive: async () => true,
      release: async (lease) => {
        lease.active = false;
      },
    },
    profiles: { resolve: async () => 'profile' },
    browsers: {
      open: async () => {
        throw new Error('private token');
      },
      stop: async () => undefined,
    },
  });
  await assert.rejects(broken.open(scopeA), /Browserstart fehlgeschlagen/);
  assert.equal(leases.get('failed')!.active, false);
  void broker;
});

test('a single failed lease check is retried instead of stopping a running browser', async () => {
  let checks = 0;
  let failing = false;
  let stops = 0;
  const broker = createTestBroker({
    leaseRetryDelayMs: 1,
    leases: {
      acquire: async (scope) => ({
        id: 'lease',
        scope,
        expiresAt: Date.now() + 60_000,
        active: true,
      }),
      assertActive: async () => {
        checks += 1;
        if (failing) throw new Error('connection reset');
        if (checks === 3) throw new Error('connection reset');
        return true;
      },
      release: async () => undefined,
    },
    profiles: { resolve: async () => 'profile' },
    browsers: {
      open: async () => ({
        run: async (operation) => operation({ version: () => 'browser' }),
        close: async () => {
          stops += 1;
        },
      }),
      stop: async () => undefined,
    },
  });
  const id = await broker.open(scopeA);
  assert.equal(await broker.run(scopeA, id, async (browser) => browser.version()), 'browser');
  assert.equal(checks, 4);
  // Bleibt der Server ganz stumm, bleibt der Browser bis zur nächsten Runde bestehen.
  failing = true;
  await broker.reconcile();
  assert.equal(stops, 0);
  await broker.close(scopeA, id);
  assert.equal(stops, 1);
});

test('keeps the lease and retries cleanup when provider stop fails', async () => {
  let stops = 0;
  let active = true;
  const broker = createTestBroker({
    leases: {
      acquire: async (scope) => ({
        id: 'lease',
        scope,
        expiresAt: Date.now() + 60_000,
        active: true,
      }),
      assertActive: async () => active,
      release: async () => {
        active = false;
      },
    },
    profiles: { resolve: async () => 'profile' },
    browsers: {
      open: async () => ({
        run: async (operation) => operation({ version: () => 'browser' }),
        close: async () => {
          stops += 1;
          if (stops === 1) throw new Error('provider private response');
        },
      }),
      stop: async () => undefined,
    },
  });
  const id = await broker.open(scopeA);
  await assert.rejects(broker.close(scopeA, id), /Browser-Stopp fehlgeschlagen/);
  assert.equal(active, true);
  await assert.rejects(
    broker.run(scopeA, id, async (browser) => browser.version()),
    /Sitzung wird beendet/,
  );
  await broker.reconcile();
  assert.equal(stops, 2);
  assert.equal(active, false);
});

test('an unclean but physically confirmed stop releases the first account and lets both other accounts run', async () => {
  let active: BrowserLease | undefined;
  const stopped: string[] = [];
  const broker = createTestBroker({
    leases: {
      acquire: async (scope) => {
        assert.equal(active, undefined, 'Globaler Browserplatz muss freigegeben sein');
        active = { id: scope.connectionId, scope, expiresAt: Date.now() + 60_000, active: true };
        return active;
      },
      assertActive: async () => true,
      release: async () => {
        active = undefined;
      },
    },
    profiles: { resolve: async (lease) => lease.scope.connectionId },
    browsers: {
      open: async (profileId) => ({
        run: async (operation) => operation({ version: () => 'fixture' }),
        close: async () => {
          stopped.push(profileId);
          if (profileId === 'account-a') throw new CloudBrowserStoppedUncleanlyError();
        },
      }),
      stop: async () => undefined,
    },
  });
  const first = await broker.open(scopeA);
  await assert.rejects(broker.close(scopeA, first), CloudBrowserStoppedUncleanlyError);
  await broker.reconcile();
  for (const scope of [scopeB, { ...scopeA, connectionId: 'account-c' }]) {
    const id = await broker.open(scope);
    await broker.close(scope, id);
  }
  assert.deepEqual(stopped, ['account-a', 'account-b', 'account-c']);
  assert.equal(active, undefined);
});

test('keeps the lease when provider startup cleanup is uncertain', async () => {
  let released = false;
  let stopped = false;
  const broker = createTestBroker({
    leases: {
      acquire: async (scope) => ({
        id: 'uncertain',
        scope,
        expiresAt: Date.now() + 60_000,
        active: true,
      }),
      assertActive: async () => true,
      release: async () => {
        released = true;
      },
    },
    profiles: { resolve: async () => 'profile' },
    browsers: {
      open: async () => {
        throw new CloudBrowserStopUncertainError();
      },
      stop: async () => {
        stopped = true;
      },
    },
  });
  await assert.rejects(broker.open(scopeA), /Browserstart fehlgeschlagen/);
  assert.equal(released, false);
  await broker.reconcile();
  assert.equal(stopped, true);
  assert.equal(released, true);
});

test('does not start an already expired lease at the provider', async () => {
  let opened = false;
  let released = false;
  const broker = createTestBroker({
    leases: {
      acquire: async (scope) => ({ id: 'expired', scope, expiresAt: Date.now() - 1, active: true }),
      assertActive: async () => true,
      release: async () => {
        released = true;
      },
    },
    profiles: { resolve: async () => 'profile' },
    browsers: {
      open: async () => {
        opened = true;
        throw new Error('must not start');
      },
      stop: async () => undefined,
    },
  });
  await assert.rejects(broker.open(scopeA), /Browserstart fehlgeschlagen/);
  assert.equal(opened, false);
  assert.equal(released, true);
});

test('rejects a lease returned for a different workspace before provider access', async () => {
  let opened = false;
  const broker = createTestBroker({
    leases: {
      acquire: async () => ({
        id: 'wrong-scope',
        scope: { ...scopeA, workspaceId: 'workspace-b' },
        expiresAt: Date.now() + 60_000,
        active: true,
      }),
      assertActive: async () => true,
      release: async () => undefined,
    },
    profiles: { resolve: async () => 'profile' },
    browsers: {
      open: async () => {
        opened = true;
        throw new Error('must not open');
      },
      stop: async () => undefined,
    },
  });
  await assert.rejects(broker.open(scopeA), /Sitzungszugriff verweigert/);
  assert.equal(opened, false);
});

test('reconcile checks the second account even if the first provider stop fails', async () => {
  let active = true;
  let firstStopFails = true;
  const released: string[] = [];
  const broker = createTestBroker({
    leases: {
      acquire: async (scope) => ({
        id: scope.connectionId,
        scope,
        expiresAt: Date.now() + 60_000,
        active: true,
      }),
      assertActive: async () => active,
      release: async (lease) => {
        released.push(lease.id);
      },
    },
    profiles: { resolve: async (lease) => lease.scope.connectionId },
    browsers: {
      open: async (profileId) => ({
        run: async (operation) => operation({ version: () => profileId }),
        close: async () => {
          if (profileId === 'account-a' && firstStopFails) {
            firstStopFails = false;
            throw new Error('private provider response');
          }
        },
      }),
      stop: async () => undefined,
    },
  });
  await broker.open(scopeA);
  await broker.open(scopeB);
  active = false;
  await assert.rejects(broker.reconcile(), /Browser-Stopp fehlgeschlagen/);
  assert.deepEqual(released, ['account-b']);
  await broker.reconcile();
  assert.deepEqual(released, ['account-b', 'account-a']);
});

test('blocks an operation when close begins during the lease check', async () => {
  let continueCheck!: (active: boolean) => void;
  let checks = 0;
  let operations = 0;
  const checkGate = new Promise<boolean>((resolve) => {
    continueCheck = resolve;
  });
  const broker = createTestBroker({
    leases: {
      acquire: async (scope) => ({
        id: 'lease',
        scope,
        expiresAt: Date.now() + 60_000,
        active: true,
      }),
      assertActive: async () => (++checks === 3 ? checkGate : true),
      release: async () => undefined,
    },
    profiles: { resolve: async () => 'profile' },
    browsers: {
      open: async () => ({
        run: async (operation) => operation({ version: () => 'browser' }),
        close: async () => {
          throw new Error('stop failed');
        },
      }),
      stop: async () => undefined,
    },
  });
  const id = await broker.open(scopeA);
  const operation = broker.run(scopeA, id, async () => {
    operations += 1;
  });
  await assert.rejects(broker.close(scopeA, id), /Browser-Stopp fehlgeschlagen/);
  continueCheck(true);
  await assert.rejects(operation, /Sitzung wird beendet/);
  assert.equal(operations, 0);
});

test('parallel reconciliation never stops a profile twice after release', async () => {
  let continueCheck!: (active: boolean) => void;
  const checkGate = new Promise<boolean>((resolve) => {
    continueCheck = resolve;
  });
  let checks = 0;
  let stops = 0;
  let releases = 0;
  const broker = createTestBroker({
    leases: {
      acquire: async (scope) => ({
        id: 'uncertain',
        scope,
        expiresAt: Date.now() + 60_000,
        active: true,
      }),
      assertActive: async () => (++checks === 2 ? checkGate : true),
      release: async () => {
        releases += 1;
      },
    },
    profiles: { resolve: async () => 'profile' },
    browsers: {
      open: async () => {
        throw new CloudBrowserStopUncertainError();
      },
      stop: async () => {
        stops += 1;
      },
    },
  });
  await assert.rejects(broker.open(scopeA), /Browserstart fehlgeschlagen/);
  const first = broker.reconcile();
  await Promise.resolve();
  await broker.reconcile();
  continueCheck(true);
  await first;
  assert.equal(stops, 1);
  assert.equal(releases, 1);
});

test('expires a lease that times out while authorization is pending', async () => {
  let continueCheck!: (active: boolean) => void;
  const checkGate = new Promise<boolean>((resolve) => {
    continueCheck = resolve;
  });
  let checks = 0;
  let lease!: BrowserLease;
  let stopped = false;
  const broker = createTestBroker({
    leases: {
      acquire: async (scope) => {
        lease = { id: 'lease', scope, expiresAt: Date.now() + 60_000, active: true };
        return lease;
      },
      assertActive: async () => (++checks === 3 ? checkGate : true),
      release: async () => undefined,
    },
    profiles: { resolve: async () => 'profile' },
    browsers: {
      open: async () => ({
        run: async (operation) => operation({ version: () => 'browser' }),
        close: async () => {
          stopped = true;
        },
      }),
      stop: async () => undefined,
    },
  });
  const id = await broker.open(scopeA);
  const operation = broker.run(scopeA, id, async (browser) => browser.version());
  lease.expiresAt = Date.now() - 1;
  continueCheck(true);
  await assert.rejects(operation, /Sitzung abgelaufen/);
  assert.equal(stopped, true);
});

test('retries lease release without allowing actions after provider stop', async () => {
  let releaseAttempts = 0;
  let stops = 0;
  const broker = createTestBroker({
    leases: {
      acquire: async (scope) => ({
        id: 'lease',
        scope,
        expiresAt: Date.now() + 60_000,
        active: true,
      }),
      assertActive: async () => true,
      release: async () => {
        releaseAttempts += 1;
        if (releaseAttempts === 1) throw new Error('database unavailable');
      },
    },
    profiles: { resolve: async () => 'profile' },
    browsers: {
      open: async () => ({
        run: async (operation) => operation({ version: () => 'browser' }),
        close: async () => {
          stops += 1;
        },
      }),
      stop: async () => undefined,
    },
  });
  const id = await broker.open(scopeA);
  await assert.rejects(broker.close(scopeA, id), /Browser-Stopp fehlgeschlagen/);
  await assert.rejects(
    broker.run(scopeA, id, async (browser) => browser.version()),
    /Sitzung wird beendet/,
  );
  await broker.reconcile();
  assert.equal(releaseAttempts, 2);
  assert.equal(stops, 2);
});

test('short account action session keeps its lease until confirmed stop and reuses one browser', async () => {
  const { broker, leases, stopped } = setup();
  const first = await broker.openAction(scopeA);
  await broker.finishAction(scopeA, first);
  assert.equal(leases.get(first)?.active, true);
  assert.deepEqual(stopped, []);
  assert.equal(await broker.openAction({ ...scopeA, userAccessToken: 'renewed' }), first);
  await broker.finishAction(scopeA, first);
  const second = await broker.openAction(scopeB);
  assert.notEqual(second, first);
  assert.equal(leases.get(first)?.active, true);
  assert.deepEqual(stopped, []);
  await broker.close(scopeB, second);
  await broker.close(scopeA, first);
});

test('idle reusable session yields to the existing queue only after confirmed cleanup', async () => {
  const { broker, leases, stopped } = setup();
  const id = await broker.openAction(scopeA);
  await broker.prepareDispatch();
  assert.deepEqual(stopped, []);
  await broker.finishAction(scopeA, id);
  await broker.prepareDispatch();
  assert.deepEqual(stopped, ['provider-account-a']);
  assert.equal(leases.get(id)?.active, false);
});

test('another action cannot borrow a held session even for the same account', async () => {
  const { broker } = setup();
  const id = await broker.openAction(scopeA);
  await assert.rejects(broker.openAction(scopeA), /Browsersitzung/);
  const other = await broker.openAction(scopeB);
  await broker.close(scopeB, other);
  await broker.close(scopeA, id);
});

test('reuse cannot bypass a revoked account lease', async () => {
  const { broker, leases, stopped } = setup();
  const id = await broker.openAction(scopeA);
  await broker.finishAction(scopeA, id);
  const lease = leases.get(id);
  assert.ok(lease);
  lease.active = false;
  await assert.rejects(broker.openAction(scopeA), /abgelaufen/);
  assert.deepEqual(stopped, ['provider-account-a']);
});

test('unauthorized replacement cannot stop an idle session belonging to another account', async () => {
  const { broker, leases, stopped } = setup({
    authorizeScope: async (scope) => {
      if (scope.connectionId === scopeB.connectionId) throw new Error('Sitzungszugriff verweigert');
    },
  });
  const id = await broker.openAction(scopeA);
  await broker.finishAction(scopeA, id);
  await assert.rejects(broker.openAction(scopeB), /verweigert/);
  assert.deepEqual(stopped, []);
  assert.equal(leases.get(id)?.active, true);
  assert.equal(await broker.openAction(scopeA), id);
  await broker.close(scopeA, id);
});

for (const age of [20000, 120000]) {
  test(`account action cannot borrow a session beyond its reuse cutoff: ${age}`, async () => {
    let now = Date.now();
    const { broker, stopped } = setup({ now: () => now });
    const first = await broker.openAction(scopeA);
    if (age === 120000) {
      for (let index = 0; index < 11; index++) {
        await broker.finishAction(scopeA, first);
        now += 10000;
        assert.equal(await broker.openAction(scopeA), first);
      }
    }
    await broker.finishAction(scopeA, first);
    now += age === 120000 ? 10000 : age;
    const next = await broker.openAction(scopeA);
    assert.notEqual(next, first);
    assert.deepEqual(stopped, ['provider-account-a']);
    await broker.close(scopeA, next);
  });
}

test('emits session telemetry for parallel browser sessions, warm reuse, and close duration', async () => {
  let now = 1_700_000_000_000;
  const telemetry: BrowserSessionTelemetryEvent[] = [];
  const { broker } = setup({
    now: () => now,
    onSessionEvent: (event) => telemetry.push(event),
  });
  const first = await broker.openAction(scopeA);
  await broker.finishAction(scopeA, first);
  now += 5_000;
  const second = await broker.open({
    ...scopeB,
    userAccessToken: '',
    syncRead: {
      operationId: 'op-b',
      runnerId: 'runner-b',
      workerEpoch: 1,
      sessionId: 'lease-2',
      expiresAt: new Date(now + 60_000).toISOString(),
      absoluteExpiresAt: new Date(now + 600_000).toISOString(),
    },
  });
  now += 3_000;
  assert.equal(await broker.openAction(scopeA), first);
  await broker.finishAction(scopeA, first);
  now += 4_000;
  await broker.close(
    {
      ...scopeB,
      userAccessToken: '',
      syncRead: {
        operationId: 'op-b',
        runnerId: 'runner-b',
        workerEpoch: 1,
        sessionId: 'lease-2',
        expiresAt: new Date(now + 60_000).toISOString(),
        absoluteExpiresAt: new Date(now + 600_000).toISOString(),
      },
    },
    second,
  );
  now += 2_000;
  await broker.close(scopeA, first);
  assert.deepEqual(telemetry, [
    {
      event: 'marketplace_browser_session_telemetry',
      phase: 'opened',
      kind: 'interactive',
      activeSessions: 1,
      peakConcurrentSessions: 1,
      reusedCount: 0,
    },
    {
      event: 'marketplace_browser_session_telemetry',
      phase: 'opened',
      kind: 'sync',
      activeSessions: 2,
      peakConcurrentSessions: 2,
      reusedCount: 0,
    },
    {
      event: 'marketplace_browser_session_telemetry',
      phase: 'reused',
      kind: 'interactive',
      activeSessions: 2,
      peakConcurrentSessions: 2,
      reusedCount: 1,
    },
    {
      event: 'marketplace_browser_session_telemetry',
      phase: 'closed',
      kind: 'sync',
      activeSessions: 1,
      peakConcurrentSessions: 2,
      reusedCount: 0,
      durationMs: 7_000,
      uncleanStop: false,
    },
    {
      event: 'marketplace_browser_session_telemetry',
      phase: 'closed',
      kind: 'interactive',
      activeSessions: 0,
      peakConcurrentSessions: 2,
      reusedCount: 1,
      durationMs: 14_000,
      uncleanStop: false,
    },
  ]);
});

test('only background reads may start without a browser, every other action opens the browser', async () => {
  const opened: string[] = [];
  const handle = { run: async () => undefined as never, close: async () => undefined };
  const broker = createTestBroker({
    leases: {
      acquire: async (scope) => ({
        id: `lease-${opened.length}`,
        scope,
        expiresAt: Date.now() + 60_000,
        active: true,
      }),
      assertActive: async () => true,
      release: async () => undefined,
    },
    profiles: { resolve: async () => 'profile-a' },
    browsers: {
      open: async () => {
        opened.push('browser');
        return handle;
      },
      openForRead: async (_profileId, purpose) => {
        opened.push(purpose);
        return handle;
      },
      stop: async () => undefined,
    },
  });
  const binding = {
    runnerId: 'runner-a',
    workerEpoch: 1,
    sessionId: 'lease-0',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    absoluteExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  };
  await broker.open({ ...scopeA, syncRead: { ...binding, operationId: 'operation-a' } });
  await broker.open(scopeA);
  await broker.open({
    ...scopeA,
    messageWrite: { ...binding, messageId: 'm', claimToken: 'c', workerId: 'w' },
  });
  const action = { ...binding, actionId: 'a', claimToken: 'c', workerId: 'w' };
  await broker.open({ ...scopeA, accountAction: { ...action, readPurpose: 'conversation' } });
  await broker.open({ ...scopeA, accountAction: { ...action, readPurpose: 'listing' } });
  await broker.open({ ...scopeA, accountAction: action });
  assert.deepEqual(opened, ['sync', 'browser', 'browser', 'conversation', 'listing', 'browser']);
});

for (const [name, answers, outcome] of [
  ['waits until the browser slot is granted', ['waiting', 'offline', 'granted'], 'started'],
  ['gives up when its session has ended', ['waiting', 'ended'], 'refused'],
] as const)
  test(`a direct read ${name}`, async () => {
    const remaining: string[] = [...answers];
    const events: string[] = [];
    let heartbeats = 0;
    const broker = new MarketplaceBrowserSessionBroker({
      recovery: { recover: async () => undefined },
      browserSlotRetryDelayMs: 1,
      leases: {
        acquire: async (scope) => ({
          id: 'lease-a',
          scope,
          expiresAt: Date.now() + 60_000,
          active: true,
        }),
        assertActive: async () => {
          heartbeats += 1;
          return true;
        },
        release: async () => {
          events.push('released');
        },
        requestBrowser: async () => {
          const answer = remaining.shift();
          if (answer === 'offline') throw new Error('offline');
          return answer as 'granted' | 'waiting' | 'ended';
        },
      },
      profiles: { resolve: async () => 'profile-a' },
      browsers: {
        open: async () => {
          throw new Error('unused');
        },
        openForRead: async (_profileId, _purpose, waitForBrowser) => {
          await waitForBrowser();
          events.push('started');
          return { run: async () => undefined as never, close: async () => undefined };
        },
        stop: async () => undefined,
      },
    });
    const opening = broker.open({
      ...scopeA,
      syncRead: {
        operationId: 'operation-a',
        runnerId: 'runner-a',
        workerEpoch: 1,
        sessionId: 'lease-a',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        absoluteExpiresAt: new Date(Date.now() + 600_000).toISOString(),
      },
    });
    if (outcome === 'started') await opening;
    else await assert.rejects(opening);
    assert.deepEqual(events, [outcome === 'started' ? 'started' : 'released']);
    assert.deepEqual(remaining, []);
    assert.ok(heartbeats >= 2);
  });

test('Versand fällt auch bei fehlendem Direktzugriff nie auf einen Browser zurück', async () => {
  let launches = 0;
  let releases = 0;
  const broker = createTestBroker({
    leases: {
      acquire: async (scope) => ({
        id: 'lease',
        scope,
        expiresAt: Date.now() + 60000,
        active: true,
      }),
      assertActive: async () => true,
      release: async () => {
        releases++;
      },
    },
    profiles: { resolve: async () => 'profile' },
    browsers: {
      open: async () => {
        launches++;
        throw new Error('Unerwarteter Start');
      },
      stop: async () => undefined,
    },
  });
  await assert.rejects(broker.open(scopeA, 'shipping'));
  assert.equal(launches, 0);
  assert.equal(releases, 1);
});
