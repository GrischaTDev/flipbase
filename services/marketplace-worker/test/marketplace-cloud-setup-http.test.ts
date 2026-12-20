import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { AddressInfo } from 'node:net';
import { MarketplaceBrowserHttpApi } from '../src/marketplace-browser-http-api.ts';
import {
  CloudSetupPresenceRequiredError,
  MarketplaceCloudSetup,
} from '../src/marketplace-cloud-setup.ts';
import {
  VintedLoginPendingError,
  VintedVerificationRequiredError,
} from '../src/vinted-browser-reader.ts';
import {
  CloudSetupBlockedError,
  CloudSetupSubscriptionChangeError,
  SupabaseMarketplaceCloudSetupStore,
} from '../src/supabase-marketplace-cloud-setup-store.ts';

const workspaceId = '37100000-0000-4000-8000-000000000011';
const connectionId = '37100000-0000-4000-8000-000000000021';
const userId = '37100000-0000-4000-8000-000000000001';
const setupId = '37100000-0000-4000-8000-000000000031';
const sessionId = '37100000-0000-4000-8000-000000000032';
const resumeRequest = { workspaceId, connectionId, requestId: setupId };
const resumedSetup = {
  workspaceId,
  connectionId,
  setupId,
  state: 'reserved',
  sessionId: null,
  startState: 'idle',
  waitReason: null,
  version: 0,
  startActionId: null,
};

async function resumeFixture(
  context: TestContext,
  databaseResponse: () => Response,
  readOnly = false,
) {
  const calls: string[] = [];
  const unexpected = (operation: string) => async (): Promise<never> => {
    calls.push(operation);
    throw new Error('Unexpected resume operation');
  };
  const broker = {
    open: unexpected('browser.open'),
    close: unexpected('browser.close'),
    run: unexpected('browser.run'),
  };
  const service = new MarketplaceCloudSetup({
    store: new SupabaseMarketplaceCloudSetupStore({
      url: 'https://example.test',
      publishableKey: 'public',
      serviceRoleKey: 'server',
      runtime: { workerId: '37100000-0000-4000-8000-000000000041', workerEpoch: 1 },
      fetch: async (url, request) => {
        calls.push(new URL(String(url)).pathname);
        assert.equal(new Headers(request?.headers).get('authorization'), 'Bearer fixture');
        assert.equal(new Headers(request?.headers).get('apikey'), 'public');
        assert.deepEqual(JSON.parse(String(request?.body)), {
          p_workspace_id: workspaceId,
          p_connection_id: connectionId,
          p_request_id: setupId,
        });
        return databaseResponse();
      },
    }),
    refreshInventory: unexpected('inventory.refresh'),
    purchaseIp: unexpected('ip.purchase'),
    purchaseCompleted: unexpected('purchase.complete'),
    reconcilePurchases: unexpected('purchase.reconcile'),
    profiles: {
      prepareCloudSetup: unexpected('profile.prepare'),
      cleanupCloudSetup: unexpected('profile.cleanup'),
    },
    broker,
  });
  const server = new MarketplaceBrowserHttpApi({
    users: { userId: async () => userId },
    broker,
    cloudSetups: service,
    readOnly,
  }).createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  context.after(
    () =>
      new Promise<void>((resolve, reject) =>
        server.close((failure) => (failure ? reject(failure) : resolve())),
      ),
  );
  return {
    calls,
    post: (body: unknown = resumeRequest, authorization: string | null = 'Bearer fixture') =>
      fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/marketplace-browser/cloud-setups/resume`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(authorization ? { authorization } : {}),
          },
          body: JSON.stringify(body),
        },
      ),
  };
}

for (const result of [
  { status: 'normal' },
  { status: 'ready', setup: resumedSetup },
  { status: 'ready', setup: { ...resumedSetup, state: 'login', sessionId } },
  { status: 'ready', setup: { ...resumedSetup, state: 'verified', sessionId } },
  { status: 'pending' },
  { status: 'unavailable' },
])
  test(`resume returns the authorized ${result.status}${result.setup ? ` ${result.setup.state}` : ''} result without allocation or browser work`, async (context) => {
    const fixture = await resumeFixture(context, () => Response.json(result));
    const response = await fixture.post();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), result);
    assert.deepEqual(fixture.calls, ['/rest/v1/rpc/marketplace_cloud_setup_resume']);
  });

test('resume refuses new-account input and malformed scope before accessing the database', async (context) => {
  const fixture = await resumeFixture(context, () => Response.json({ status: 'normal' }));
  for (const body of [
    { workspaceId, requestId: setupId, displayName: 'New account' },
    { workspaceId, requestId: setupId },
    { ...resumeRequest, connectionId: null },
    { ...resumeRequest, connectionId: 'invalid' },
    { ...resumeRequest, workspaceId: 'invalid' },
    { ...resumeRequest, requestId: 'invalid' },
    { ...resumeRequest, setupId },
  ]) {
    const response = await fixture.post(body);
    assert.equal(response.status, 400);
  }
  assert.deepEqual(fixture.calls, []);
});

test('resume requires authentication and refuses read-only workers before accessing the database', async (context) => {
  const fixture = await resumeFixture(context, () => Response.json({ status: 'normal' }));
  assert.equal((await fixture.post(resumeRequest, null)).status, 401);
  assert.deepEqual(fixture.calls, []);
  const readOnly = await resumeFixture(context, () => Response.json({ status: 'normal' }), true);
  assert.equal((await readOnly.post()).status, 503);
  assert.deepEqual(readOnly.calls, []);
});

for (const [databaseCode, status, code] of [
  ['55P03', 409, 'cloud_switch_blocked'],
  ['P5101', 409, 'subscription_change_blocks_setup'],
  ['42501', 503, 'cloud_ip_check_failed'],
] as const)
  test(`resume reports ${databaseCode} safely without falling back to allocation`, async (context) => {
    const fixture = await resumeFixture(context, () =>
      Response.json({ code: databaseCode, message: 'private database text' }, { status: 400 }),
    );
    const response = await fixture.post();
    assert.equal(response.status, status);
    const result = await response.json();
    assert.equal(result.code, code);
    assert.ok(!JSON.stringify(result).includes('private'));
    assert.deepEqual(fixture.calls, ['/rest/v1/rpc/marketplace_cloud_setup_resume']);
  });

test('resume refuses foreign, private, inactive and malformed database responses', async (context) => {
  let databaseResult: unknown;
  const fixture = await resumeFixture(context, () => Response.json(databaseResult));
  for (const result of [
    { status: 'ready', setup: { ...resumedSetup, connectionId: userId } },
    { status: 'ready', setup: { ...resumedSetup, workspaceId: userId } },
    { status: 'ready', setup: { ...resumedSetup, networkId: 'private-network' } },
    { status: 'ready', setup: { ...resumedSetup, state: 'cancelled' } },
    { status: 'ready', setup: { ...resumedSetup, state: 'cleanup_pending' } },
    { status: 'ready', setup: { ...resumedSetup, state: 'finalizing' } },
    { status: 'ready', setup: { ...resumedSetup, state: 'completed' } },
    { status: 'ready' },
    { status: 'normal', setup: resumedSetup },
    { status: 'pending', networkId: 'private-network' },
    { status: 'no_capacity' },
    { status: 'purchase_pending' },
    { status: ['normal'] },
    { status: ['pending'] },
    null,
  ]) {
    databaseResult = result;
    const response = await fixture.post();
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.equal(body.code, 'cloud_ip_check_failed');
    assert.ok(!JSON.stringify(body).includes('private-network'));
  }
  assert.ok(fixture.calls.every((path) => path === '/rest/v1/rpc/marketplace_cloud_setup_resume'));
});

type SetupService = Pick<
  MarketplaceCloudSetup,
  | 'availability'
  | 'begin'
  | 'resume'
  | 'read'
  | 'requestOpen'
  | 'connectPresence'
  | 'authorize'
  | 'assertPresent'
  | 'verificationRequired'
  | 'verify'
  | 'complete'
  | 'cancel'
>;
function setupService(overrides: Partial<SetupService>): SetupService {
  const unexpected = async (): Promise<never> => {
    throw new Error('Unexpected setup operation');
  };
  return {
    availability: unexpected,
    begin: unexpected,
    resume: unexpected,
    read: unexpected,
    requestOpen: unexpected,
    connectPresence: unexpected,
    authorize: unexpected,
    assertPresent: () => undefined,
    verificationRequired: unexpected,
    verify: unexpected,
    complete: unexpected,
    cancel: unexpected,
    ...overrides,
  };
}

for (const disconnected of [false, true])
  for (const action of ['login', 'identify'] as const)
    test(`cloud ${action} marks the server-observed SMS challenge for its bound session, disconnected: ${disconnected}`, async (context) => {
      const observed: unknown[] = [];
      const setup = {
        ...resumedSetup,
        state: 'login' as const,
        sessionId,
        startState: 'running' as const,
      };
      const server = new MarketplaceBrowserHttpApi({
        users: { userId: async () => userId },
        broker: {
          open: async () => sessionId,
          close: async () => {
            throw new Error('must not close SMS');
          },
          run: async (_scope, _id, operation) =>
            operation({
              version: () => 'fixture',
              identify: async () => {
                if (action === 'identify') throw new VintedVerificationRequiredError();
                throw new VintedLoginPendingError();
              },
              login: async () => 'verification_required',
            }),
        },
        cloudSetups: setupService({
          authorize: async (scope) => ({ ...scope, cloudSetup: { setupId } }),
          read: async () => setup,
          verificationRequired: async (scope, id, session) => {
            observed.push([scope, id, session]);
            if (disconnected) throw new CloudSetupPresenceRequiredError();
          },
        }),
        onLoginDiagnostic: () => undefined,
      }).createServer();
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      context.after(
        () =>
          new Promise<void>((resolve, reject) =>
            server.close((error) => (error ? reject(error) : resolve())),
          ),
      );
      const response = await fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/marketplace-browser/cloud-setups/${setupId}/${action}`,
        {
          method: 'POST',
          headers: { authorization: 'Bearer fixture', 'content-type': 'application/json' },
          body: JSON.stringify({
            workspaceId,
            connectionId,
            ...(action === 'login'
              ? { credentials: { username: 'seller', password: 'fixture-password' } }
              : {}),
          }),
        },
      );
      assert.equal(response.status, action === 'login' ? 200 : disconnected ? 503 : 422);
      if (disconnected)
        assert.deepEqual(
          await response.json(),
          action === 'login'
            ? { status: 'submission_unconfirmed' }
            : { code: 'cloud_setup_action_unconfirmed' },
        );
      assert.deepEqual(observed, [
        [
          {
            workspaceId,
            connectionId,
            userId,
            userAccessToken: 'fixture',
            cloudSetup: { setupId },
          },
          setupId,
          sessionId,
        ],
      ]);
    });

for (const loss of [
  'before_broker',
  'lease_check',
  'verification_callback',
  'submitted_return',
  'submitted_callback',
] as const)
  test(`cloud SMS verification reports ${loss} without replay or browser stop`, async (context) => {
    let present = true;
    let submissions = 0;
    let stopped = 0;
    let runs = 0;
    const setup = {
      ...resumedSetup,
      state: 'login' as const,
      sessionId,
      startState: 'running' as const,
    };
    const server = new MarketplaceBrowserHttpApi({
      users: { userId: async () => userId },
      broker: {
        open: async () => sessionId,
        close: async () => {
          stopped++;
        },
        run: async (_scope, _id, operation) => {
          runs++;
          if (loss === 'lease_check') present = false;
          try {
            return await operation({
              version: () => 'fixture',
              verify: async (_code, authorize) => {
                if (loss === 'submitted_return' || loss === 'submitted_callback') {
                  submissions++;
                  present = false;
                  if (loss === 'submitted_callback') await authorize();
                  return 'submitted';
                }
                if (loss === 'verification_callback') present = false;
                await authorize();
                submissions++;
                return 'submitted';
              },
            });
          } catch (error) {
            stopped++;
            throw error;
          }
        },
      },
      cloudSetups: setupService({
        authorize: async (scope) => ({ ...scope, cloudSetup: { setupId } }),
        read: async () => {
          if (loss === 'before_broker') present = false;
          return setup;
        },
        assertPresent: () => {
          if (!present) throw new CloudSetupPresenceRequiredError();
        },
      }),
    }).createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    context.after(
      () =>
        new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        ),
    );
    const response = await fetch(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/marketplace-browser/cloud-setups/${setupId}/verify`,
      {
        method: 'POST',
        headers: { authorization: 'Bearer fixture', 'content-type': 'application/json' },
        body: JSON.stringify({ workspaceId, connectionId, code: '123456' }),
      },
    );
    const beforeOperation = loss === 'before_broker' || loss === 'lease_check';
    assert.equal(response.status, beforeOperation ? 409 : 200);
    assert.deepEqual(
      await response.json(),
      beforeOperation
        ? { code: 'cloud_setup_presence_required' }
        : { status: loss === 'submitted_return' ? 'submitted' : 'submission_unconfirmed' },
    );
    assert.equal(submissions, loss.startsWith('submitted_') ? 1 : 0);
    assert.equal(stopped, 0);
    assert.equal(runs, loss === 'before_broker' ? 0 : 1);
  });

for (const technicalFailure of [false, true]) {
  test(`capacity result is neutral and technical check failure is explicit: ${technicalFailure}`, async () => {
    let starts = 0;
    const server = new MarketplaceBrowserHttpApi({
      users: { userId: async () => userId },
      broker: {
        open: async () => {
          starts++;
          return sessionId;
        },
        close: async () => undefined,
        run: async () => {
          throw new Error('must not run');
        },
      },
      cloudSetups: setupService({
        begin: async () => {
          if (technicalFailure) throw new Error('private DB error');
          return { status: 'no_capacity' };
        },
      }),
    }).createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const response = await fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/marketplace-browser/cloud-setups/begin`,
        {
          method: 'POST',
          headers: { authorization: 'Bearer fixture', 'content-type': 'application/json' },
          body: JSON.stringify({ workspaceId, displayName: 'Pilot', requestId: setupId }),
        },
      );
      assert.equal(response.status, technicalFailure ? 503 : 200);
      const result = await response.json();
      if (technicalFailure) {
        assert.equal(result.code, 'cloud_ip_check_failed');
        assert.ok(!JSON.stringify(result).includes('private DB'));
      } else assert.deepEqual(result, { status: 'no_capacity' });
      assert.equal(starts, 0);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((failure) => (failure ? reject(failure) : resolve())),
      );
    }
  });
}

test('setup identity stages verification without invoking normal account writer', async () => {
  let normalConfirmations = 0;
  let staged = 0;
  let inputs = 0;
  let allowed = false;
  const setupView = {
    workspaceId,
    connectionId,
    setupId,
    state: 'login' as const,
    sessionId,
    startState: 'running' as const,
    startActionId: null,
    waitReason: null,
    version: 1,
  };
  const server = new MarketplaceBrowserHttpApi({
    users: { userId: async () => userId },
    broker: {
      open: async () => sessionId,
      close: async () => undefined,
      run: async (scope, id, operation) => {
        assert.equal(scope.cloudSetup?.setupId, setupId);
        assert.equal(id, sessionId);
        return operation({
          version: () => 'fixture',
          identify: async () => ({ id: '123', username: 'seller' }),
          canEnterSetupInput: async () => allowed,
          click: async () => {
            inputs++;
          },
        });
      },
    },
    accounts: {
      confirm: async () => {
        normalConfirmations++;
      },
    },
    cloudSetups: setupService({
      authorize: async (scope) => ({ ...scope, cloudSetup: { setupId } }),
      read: async () => (staged ? { ...setupView, state: 'verified' } : setupView),
      verify: async () => {
        staged++;
      },
    }),
  }).createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const click = () =>
      fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/marketplace-browser/cloud-setups/${setupId}/input`,
        {
          method: 'POST',
          headers: { authorization: 'Bearer fixture', 'content-type': 'application/json' },
          body: JSON.stringify({
            workspaceId,
            connectionId,
            input: { kind: 'click', x: 0.5, y: 0.5 },
          }),
        },
      );
    assert.equal((await click()).status, 403);
    assert.equal(inputs, 0);
    allowed = true;
    assert.equal((await click()).status, 200);
    assert.equal(inputs, 1);
    const response = await fetch(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/marketplace-browser/cloud-setups/${setupId}/identify`,
      {
        method: 'POST',
        headers: { authorization: 'Bearer fixture', 'content-type': 'application/json' },
        body: JSON.stringify({ workspaceId, connectionId }),
      },
    );
    assert.equal(response.status, 200);
    assert.equal((await response.json()).externalAccountId, '123');
    assert.equal(staged, 1);
    assert.equal(normalConfirmations, 0);
    assert.equal((await click()).status, 403);
    assert.equal(inputs, 1);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((failure) => (failure ? reject(failure) : resolve())),
    );
  }
});

for (const [failure, code] of [
  [new CloudSetupBlockedError(), 'cloud_switch_blocked'],
  [new CloudSetupSubscriptionChangeError(), 'subscription_change_blocks_setup'],
] as const)
  test(`blocked switch is reported with its own code: ${code}`, async () => {
    const server = new MarketplaceBrowserHttpApi({
      users: { userId: async () => userId },
      broker: {
        open: async () => sessionId,
        close: async () => undefined,
        run: async () => {
          throw new Error('must not run');
        },
      },
      cloudSetups: setupService({
        begin: async () => {
          throw failure;
        },
      }),
    }).createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const response = await fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/marketplace-browser/cloud-setups/begin`,
        {
          method: 'POST',
          headers: { authorization: 'Bearer fixture', 'content-type': 'application/json' },
          body: JSON.stringify({ workspaceId, connectionId, requestId: setupId }),
        },
      );
      assert.equal(response.status, 409);
      const result = await response.json();
      assert.equal(result.code, code);
      assert.ok(!String(result.error).includes('IP'));
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((failure) => (failure ? reject(failure) : resolve())),
      );
    }
  });
