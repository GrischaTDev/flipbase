import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AddressInfo } from 'node:net';
import {
  MarketplaceBrowserHttpApi,
  SupabaseBrowserUserVerifier,
} from '../src/marketplace-browser-http-api.ts';
import type { BrowserInfo } from '../src/cloud-browser-contracts.ts';
import type { MarketplaceSyncRunner } from '../src/marketplace-sync-runner.ts';
import { accountActionRoutes } from '../src/marketplace-account-action-runner.ts';
import type { SupabaseMarketplaceAccountActionStore } from '../src/supabase-marketplace-account-action-store.ts';
import { CloudNetworkUnavailableError } from '../src/supabase-marketplace-cloud-setup-store.ts';
import {
  VintedInteractionRequiredError,
  VintedLoginPendingError,
  VintedLoginRejectedError,
  VintedVerificationRequiredError,
} from '../src/vinted-browser-reader.ts';
import {
  MarketplaceBrowserSessionBusyError,
  MarketplaceBrowserSessionEndedError,
  type BrowserSessionScope,
} from '../src/marketplace-browser-session-broker.ts';
import type {
  VintedLoginDiagnosticEvent,
  VintedLoginDiagnosticSink,
} from '../src/vinted-browser-login.ts';

const workspaceA = '25600000-0000-4000-8000-000000000011';
const workspaceB = '25600000-0000-4000-8000-000000000012';
const accountA = '25600000-0000-4000-8000-000000000021';
const accountB = '25600000-0000-4000-8000-000000000022';
const sessionId = '25600000-0000-4000-8000-000000000031';

async function setup(
  frame = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]),
  captureGate?: Promise<void>,
  readOnly = false,
  runError?: Error,
  prepare?: (scope: BrowserSessionScope) => Promise<void>,
  identity?: { id: string; username: string } | Error | null,
  confirm?: (scope: BrowserSessionScope, id: string) => Promise<void>,
  loginGate?: Promise<void>,
  remove?: (scope: BrowserSessionScope, stop: () => Promise<void>) => Promise<void>,
  operations?: Pick<MarketplaceSyncRunner, 'start' | 'read'>,
  scheduledSync?: () => {
    enabled: boolean;
    authorizationVersion: number;
    allowedIntervals: number[];
  },
) {
  const inputs: string[] = [];
  let owner: BrowserSessionScope | undefined;
  let opens = 0;
  let runs = 0;
  let closes = 0;
  const browser: BrowserInfo = {
    version: () => 'synthetic browser',
    capture: async () => {
      await captureGate;
      return frame;
    },
    click: async (x, y) => {
      inputs.push(`click:${x}:${y}`);
    },
    drag: async (points) => {
      inputs.push(`drag:${JSON.stringify(points)}`);
    },
    type: async (value) => {
      inputs.push(`type:${value}`);
    },
    press: async (key) => {
      inputs.push(`press:${key}`);
    },
    identify: async () => {
      if (identity instanceof Error) throw identity;
      return identity ?? null;
    },
    login: async (credentials, authorize) => {
      await loginGate;
      await authorize();
      inputs.push(`login:${credentials.username}`);
      return 'submitted';
    },
    register: async (details, authorize) => {
      await authorize();
      inputs.push(`register:${details.username}:${details.email}:${details.termsAccepted}`);
      return 'submitted';
    },
    verify: async (_code, authorize) => {
      await authorize();
      inputs.push('verification-submitted');
      return 'submitted';
    },
    registrationStep: async (step, _value, authorize) => {
      await authorize();
      inputs.push(`registration-step:${step}`);
      return step === 'code' ? 'submitted' : 'filled';
    },
  };
  const broker = {
    open: async (scope: BrowserSessionScope) => {
      opens++;
      owner = scope;
      return sessionId;
    },
    run: async <T>(
      scope: BrowserSessionScope,
      id: string,
      operation: (value: BrowserInfo) => Promise<T>,
    ) => {
      if (
        id !== sessionId ||
        !owner ||
        scope.workspaceId !== owner.workspaceId ||
        scope.connectionId !== owner.connectionId ||
        scope.userId !== owner.userId
      )
        throw new Error('Sitzungszugriff verweigert');
      runs += 1;
      if (runError) throw runError;
      return operation(browser);
    },
    close: async (scope: BrowserSessionScope, id: string) => {
      if (
        id !== sessionId ||
        scope.userId !== owner?.userId ||
        scope.connectionId !== owner.connectionId
      )
        throw new Error('Sitzungszugriff verweigert');
      owner = undefined;
      closes += 1;
    },
    reconcile: async () => undefined,
  };
  const api = new MarketplaceBrowserHttpApi({
    broker,
    customerCloudAccounts: async (accountId) =>
      accountId ? { addresses: [{ ip: '192.0.2.1' }] } : { customers: [] },
    profiles:
      prepare || remove ? { prepare: prepare ?? (async () => undefined), remove } : undefined,
    accounts: confirm ? { confirm: async (scope, id) => confirm(scope, id) } : undefined,
    operations,
    scheduledSync,
    readOnly,
    users: {
      isOperator: async (token) => token !== 'token-member',
      userId: async (token) => {
        if (token === 'token-a' || token === 'token-a-renewed')
          return '25600000-0000-4000-8000-000000000001';
        if (token === 'token-b') return '25600000-0000-4000-8000-000000000002';
        if (token === 'token-member') return '25600000-0000-4000-8000-000000000003';
        throw new Error('invalid');
      },
    },
  });
  const server = api.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${address.port}`;
  const request = (path: string, body: unknown, token = 'token-a') =>
    fetch(`${url}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  const close = async () =>
    new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  return {
    request,
    close,
    url,
    inputs,
    runs: () => runs,
    closes: () => closes,
    opens: () => opens,
  };
}

test('nur Betreiber dürfen Cloud-Zuordnungen und Adressen lesen', async () => {
  const api = await setup();
  const path = '/marketplace-browser/admin/cloud-accounts';
  try {
    const proxies = '/marketplace-browser/admin/proxy-ips';
    assert.equal((await api.request(proxies, { action: 'list' }, 'invalid')).status, 401);
    assert.equal((await api.request(proxies, { action: 'buy' }, 'token-member')).status, 403);
    assert.equal((await api.request(proxies, { action: 'list' })).status, 503);
    assert.equal((await api.request(path, {}, 'invalid')).status, 401);
    for (const body of [{}, { accountId: accountA }]) {
      const forbidden = await api.request(path, body, 'token-member');
      assert.equal(forbidden.status, 403);
      assert.doesNotMatch(await forbidden.text(), /192\.0\.2/);
    }
    assert.equal((await api.request(path, { accountId: 'invalid' })).status, 400);
    assert.equal((await api.request(path, { accountId: accountA, all: true })).status, 400);
    assert.deepEqual(await (await api.request(path, {})).json(), { customers: [] });
    const response = await api.request(path, { accountId: accountA });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { addresses: [{ ip: '192.0.2.1' }] });
  } finally {
    await api.close();
  }
});

test('Hintergrundauftrag ist für fremde Nutzer und Konten nicht lesbar', async () => {
  const id = '25600000-0000-4000-8000-000000000041';
  const starts: BrowserSessionScope[] = [];
  const operations = {
    start: async (scope: BrowserSessionScope) => {
      starts.push(scope);
      return id;
    },
    read: async (scope: BrowserSessionScope, operationId: string) =>
      operationId === id &&
      scope.userId === starts[0]?.userId &&
      scope.workspaceId === starts[0]?.workspaceId &&
      scope.connectionId === starts[0]?.connectionId
        ? {
            id,
            state: 'running' as const,
            stage: 'profile' as const,
            errorCode: null,
            observedAt: null,
            counts: null,
          }
        : null,
  };
  const api = await setup(
    undefined,
    undefined,
    false,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    operations,
  );
  try {
    const created = await api.request('/marketplace-browser/connections/sync/start', {
      workspaceId: workspaceA,
      connectionId: accountA,
    });
    assert.equal(created.status, 202);
    assert.deepEqual(await created.json(), { id });
    const body = { workspaceId: workspaceA, connectionId: accountA, operationId: id };
    const own = await api.request('/marketplace-browser/connections/sync/status', body);
    assert.equal(own.status, 200);
    assert.equal((await own.json()).stage, 'profile');
    assert.equal(
      (await api.request('/marketplace-browser/connections/sync/status', body, 'token-b')).status,
      404,
    );
    assert.equal(
      (
        await api.request('/marketplace-browser/connections/sync/status', {
          ...body,
          connectionId: accountB,
        })
      ).status,
      404,
    );
  } finally {
    await api.close();
  }
});

test('reports availability at the same path used by the Angular test page', async () => {
  const api = await setup();
  try {
    const response = await fetch(`${api.url}/marketplace-browser/healthz`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      ok: true,
      readOnly: false,
      apiVersion: 2,
      accountActionsEnabled: false,
      dragSupported: true,
    });
  } finally {
    await api.close();
  }
});

test('reports scheduling only while the actual dispatcher is ready and authorized', async () => {
  let active = true;
  const api = await setup(
    undefined,
    undefined,
    false,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    () => ({ enabled: active, authorizationVersion: 1, allowedIntervals: [15] }),
  );
  try {
    const enabled = (await (await fetch(`${api.url}/marketplace-browser/healthz`)).json()) as {
      scheduledSync?: { enabled: boolean };
    };
    assert.equal(enabled.scheduledSync?.enabled, true);
    active = false;
    const disabled = (await (await fetch(`${api.url}/marketplace-browser/healthz`)).json()) as {
      scheduledSync?: { enabled: boolean };
    };
    assert.equal(disabled.scheduledSync?.enabled, false);
  } finally {
    await api.close();
  }
});

test('prepares the bound browser profile before opening and hides provider errors', async () => {
  const prepared: string[] = [];
  const api = await setup(undefined, undefined, false, undefined, async (scope) => {
    prepared.push(`${scope.userId}:${scope.workspaceId}:${scope.connectionId}`);
  });
  try {
    const scope = { workspaceId: workspaceA, connectionId: accountA };
    assert.equal((await api.request('/marketplace-browser/sessions', scope)).status, 201);
    assert.deepEqual(prepared, [`25600000-0000-4000-8000-000000000001:${workspaceA}:${accountA}`]);
  } finally {
    await api.close();
  }
  const failed = await setup(undefined, undefined, false, undefined, async () => {
    throw new Error('provider-token-must-stay-private');
  });
  try {
    const response = await failed.request('/marketplace-browser/sessions', {
      workspaceId: workspaceA,
      connectionId: accountA,
    });
    assert.equal(response.status, 409);
    assert.equal((await response.text()).includes('provider-token-must-stay-private'), false);
  } finally {
    await failed.close();
  }
});

test('unavailable cloud network returns only a fixed code before opening a browser', async () => {
  const api = await setup(undefined, undefined, false, undefined, async () => {
    throw new CloudNetworkUnavailableError();
  });
  try {
    const response = await api.request('/marketplace-browser/sessions', {
      workspaceId: workspaceA,
      connectionId: accountA,
    });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { code: 'cloud_network_unavailable' });
    assert.equal(api.opens(), 0);
  } finally {
    await api.close();
  }
});

test('read-only mode refuses all browser input before accessing the session', async () => {
  const api = await setup(undefined, undefined, true);
  try {
    const response = await fetch(`${api.url}/marketplace-browser/healthz`);
    assert.deepEqual(await response.json(), {
      ok: true,
      readOnly: true,
      apiVersion: 2,
      accountActionsEnabled: false,
      dragSupported: false,
    });
    const scope = { workspaceId: workspaceA, connectionId: accountA };
    await api.request('/marketplace-browser/sessions', scope);
    const input = await api.request(`/marketplace-browser/sessions/${sessionId}/input`, {
      ...scope,
      input: { kind: 'click', x: 0.5, y: 0.5 },
    });
    assert.equal(input.status, 403);
    assert.deepEqual(api.inputs, []);
    assert.equal(api.runs(), 0);
  } finally {
    await api.close();
  }
});

test('confirms only the active account and returns a bounded identity', async () => {
  const confirmed: string[] = [];
  const api = await setup(
    undefined,
    undefined,
    false,
    undefined,
    undefined,
    { id: '12345', username: 'my-vinted' },
    async (scope, id) => {
      confirmed.push(`${scope.workspaceId}:${scope.connectionId}:${scope.userId}:${id}`);
    },
  );
  try {
    const scope = { workspaceId: workspaceA, connectionId: accountA };
    await api.request('/marketplace-browser/sessions', scope);
    const path = `/marketplace-browser/sessions/${sessionId}/identify`;
    assert.equal((await api.request(path, { ...scope, connectionId: accountB })).status, 409);
    assert.equal((await api.request(path, { ...scope, workspaceId: workspaceB })).status, 409);
    assert.equal((await api.request(path, scope, 'token-b')).status, 409);
    assert.deepEqual(confirmed, []);
    const response = await api.request(path, scope);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      workspaceId: workspaceA,
      connectionId: accountA,
      externalAccountId: '12345',
      username: 'my-vinted',
    });
    assert.deepEqual(confirmed, [
      `${workspaceA}:${accountA}:25600000-0000-4000-8000-000000000001:${sessionId}`,
    ]);
  } finally {
    await api.close();
  }
});

test('does not confirm absent identity, read-only mode or interrupted session', async () => {
  for (const [readOnly, error, expected] of [
    [false, undefined, 422],
    [true, undefined, 403],
    [false, new MarketplaceBrowserSessionEndedError(), 410],
  ] as const) {
    let confirmations = 0;
    const api = await setup(undefined, undefined, readOnly, error, undefined, null, async () => {
      confirmations++;
    });
    try {
      const scope = { workspaceId: workspaceA, connectionId: accountA };
      await api.request('/marketplace-browser/sessions', scope);
      assert.equal(
        (await api.request(`/marketplace-browser/sessions/${sessionId}/identify`, scope)).status,
        expected,
      );
      assert.equal(confirmations, 0);
    } finally {
      await api.close();
    }
  }
});

test('reports a visible Vinted login form without exposing browser content or confirming the account', async () => {
  let confirmations = 0;
  const api = await setup(
    undefined,
    undefined,
    false,
    new VintedLoginPendingError(),
    undefined,
    null,
    async () => {
      confirmations++;
    },
  );
  try {
    const scope = { workspaceId: workspaceA, connectionId: accountA };
    await api.request('/marketplace-browser/sessions', scope);
    const response = await api.request(
      `/marketplace-browser/sessions/${sessionId}/identify`,
      scope,
    );
    assert.equal(response.status, 422);
    assert.deepEqual(await response.json(), { code: 'vinted_login_pending' });
    assert.equal(confirmations, 0);
  } finally {
    await api.close();
  }
});

test('reports only confirmed session endings as gone for the bound account', async () => {
  const api = await setup(undefined, undefined, true, new MarketplaceBrowserSessionEndedError());
  try {
    const scope = { workspaceId: workspaceA, connectionId: accountA };
    await api.request('/marketplace-browser/sessions', scope);
    const path = `/marketplace-browser/sessions/${sessionId}/frame`;
    assert.equal((await api.request(path, scope)).status, 410);
    assert.equal((await api.request(path, { ...scope, connectionId: accountB })).status, 409);
  } finally {
    await api.close();
  }
});

test('returns only a bounded image and accepts individual inputs for the bound account', async () => {
  const api = await setup();
  try {
    const started = await api.request('/marketplace-browser/sessions', {
      workspaceId: workspaceA,
      connectionId: accountA,
    });
    assert.equal(started.status, 201);
    const result: unknown = await started.json();
    assert.deepEqual(result, { id: sessionId });
    assert.equal(started.headers.get('Cache-Control'), 'no-store');
    const path = `/marketplace-browser/sessions/${sessionId}`;
    const scope = { workspaceId: workspaceA, connectionId: accountA };
    const frame = await api.request(`${path}/frame`, scope, 'token-a-renewed');
    assert.equal(frame.status, 200);
    assert.equal(frame.headers.get('Content-Type'), 'image/jpeg');
    assert.deepEqual(
      new Uint8Array(await frame.arrayBuffer()),
      Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]),
    );
    assert.equal(
      (await api.request(`${path}/input`, { ...scope, input: { kind: 'click', x: 0.25, y: 0.75 } }))
        .status,
      200,
    );
    assert.equal(
      (
        await api.request(`${path}/input`, {
          ...scope,
          input: { kind: 'type', value: 'synthetic text' },
        })
      ).status,
      200,
    );
    assert.equal(
      (await api.request(`${path}/input`, { ...scope, input: { kind: 'press', key: 'Tab' } }))
        .status,
      200,
    );
    assert.deepEqual(api.inputs, ['click:0.25:0.75', 'type:synthetic text', 'press:Tab']);
    assert.equal((await api.request(`${path}/close`, scope)).status, 204);
  } finally {
    await api.close();
  }
});

test('accepts only the supplied bounded drag path for the authorized session', async () => {
  const api = await setup();
  try {
    const scope = { workspaceId: workspaceA, connectionId: accountA };
    await api.request('/marketplace-browser/sessions', scope);
    const points = Array.from({ length: 128 }, (_, index) => ({
      x: 0.12345678901234568,
      y: 0.9876543210987654,
      elapsedMs: index === 127 ? 15_000 : index * 10,
    }));
    const body = { ...scope, input: { kind: 'drag', points } };
    assert.ok(Buffer.byteLength(JSON.stringify(body)) < 16 * 1024);
    const path = `/marketplace-browser/sessions/${sessionId}/input`;
    assert.equal((await api.request(path, body, 'token-b')).status, 409);
    assert.equal((await api.request(path, { ...body, workspaceId: workspaceB })).status, 409);
    assert.equal((await api.request(path, { ...body, connectionId: accountB })).status, 409);
    assert.equal(api.runs(), 0);
    const response = await api.request(path, body, 'token-a-renewed');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { accepted: true });
    assert.deepEqual(api.inputs, [`drag:${JSON.stringify(points)}`]);
    assert.equal(api.runs(), 1);
  } finally {
    await api.close();
  }
});

test('rejects malformed drag paths before accessing the browser', async () => {
  const api = await setup();
  try {
    const scope = { workspaceId: workspaceA, connectionId: accountA };
    await api.request('/marketplace-browser/sessions', scope);
    const firstPoint = { x: 0.1, y: 0.2, elapsedMs: 0 };
    const lastPoint = { x: 0.8, y: 0.2, elapsedMs: 100 };
    const invalidPaths: unknown[] = [
      null,
      {},
      [],
      [firstPoint],
      [firstPoint, null],
      Array.from({ length: 129 }, (_, index) => ({ ...firstPoint, elapsedMs: index })),
      [{ ...firstPoint, elapsedMs: 1 }, lastPoint],
      [firstPoint, { ...lastPoint, elapsedMs: 0 }],
      [firstPoint, lastPoint, { ...lastPoint, elapsedMs: 50 }],
      [firstPoint, { ...lastPoint, elapsedMs: -1 }],
      [firstPoint, { ...lastPoint, elapsedMs: 0.5 }],
      [firstPoint, { ...lastPoint, elapsedMs: 15_001 }],
      [firstPoint, { ...lastPoint, elapsedMs: Infinity }],
      [firstPoint, { ...lastPoint, x: NaN }],
      [firstPoint, { ...lastPoint, x: -0.01 }],
      [firstPoint, { ...lastPoint, y: 1 }],
      [firstPoint, { ...lastPoint, y: '0.2' }],
    ];
    const path = `/marketplace-browser/sessions/${sessionId}/input`;
    for (const points of invalidPaths) {
      const response = await api.request(path, { ...scope, input: { kind: 'drag', points } });
      assert.equal(response.status, 400);
    }
    const oversizedResponse = await api.request(path, {
      ...scope,
      input: { kind: 'drag', points: [firstPoint, lastPoint] },
      padding: 'x'.repeat(16 * 1024),
    });
    assert.equal(oversizedResponse.status, 413);
    assert.equal(api.runs(), 0);
    assert.deepEqual(api.inputs, []);
  } finally {
    await api.close();
  }
});

test('read-only mode rejects a drag before accessing the browser', async () => {
  const api = await setup(undefined, undefined, true);
  try {
    const scope = { workspaceId: workspaceA, connectionId: accountA };
    await api.request('/marketplace-browser/sessions', scope);
    const response = await api.request(`/marketplace-browser/sessions/${sessionId}/input`, {
      ...scope,
      input: {
        kind: 'drag',
        points: [
          { x: 0.1, y: 0.2, elapsedMs: 0 },
          { x: 0.8, y: 0.2, elapsedMs: 100 },
        ],
      },
    });
    assert.equal(response.status, 403);
    assert.equal(api.runs(), 0);
    assert.deepEqual(api.inputs, []);
  } finally {
    await api.close();
  }
});

test('rejects missing auth, another operator, workspace and account before browser access', async () => {
  const api = await setup();
  try {
    const path = `/marketplace-browser/sessions/${sessionId}/frame`;
    const scope = { workspaceId: workspaceA, connectionId: accountA };
    assert.equal(
      (await api.request('/marketplace-browser/sessions', scope, 'bad-token')).status,
      401,
    );
    assert.equal((await api.request('/marketplace-browser/sessions', scope)).status, 201);
    assert.equal((await api.request(path, scope, 'token-b')).status, 409);
    assert.equal(
      (await api.request(path, { workspaceId: workspaceB, connectionId: accountA })).status,
      409,
    );
    assert.equal(
      (await api.request(path, { workspaceId: workspaceA, connectionId: accountB })).status,
      409,
    );
    assert.equal(api.runs(), 0);
  } finally {
    await api.close();
  }
});

test('rejects oversized frames and malformed input without exposing internal errors', async () => {
  const api = await setup(Uint8Array.from([0xff, 0xd8, ...new Array<number>(512 * 1024).fill(0)]));
  try {
    const scope = { workspaceId: workspaceA, connectionId: accountA };
    await api.request('/marketplace-browser/sessions', scope);
    const path = `/marketplace-browser/sessions/${sessionId}`;
    const frame = await api.request(`${path}/frame`, scope);
    assert.equal(frame.status, 502);
    assert.equal((await frame.text()).includes('synthetic browser'), false);
    assert.equal(
      (await api.request(`${path}/input`, { ...scope, input: { kind: 'click', x: 1.1, y: 0.5 } }))
        .status,
      400,
    );
    assert.equal(
      (await api.request(`${path}/input`, { ...scope, input: { kind: 'press', key: 'Control+L' } }))
        .status,
      400,
    );
    assert.deepEqual(api.inputs, []);
  } finally {
    await api.close();
  }
});

test('verifies the bearer token with Supabase Auth without returning its response body', async () => {
  const verifier = new SupabaseBrowserUserVerifier(
    'https://example.test',
    'public-test-key',
    async (_input, init) => {
      assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer user-test-token');
      return Response.json({ id: '25600000-0000-4000-8000-000000000001' });
    },
  );
  assert.equal(await verifier.userId('user-test-token'), '25600000-0000-4000-8000-000000000001');
});

test('rejects oversized requests before opening a browser session', async () => {
  const api = await setup();
  try {
    const response = await api.request('/marketplace-browser/sessions', {
      workspaceId: workspaceA,
      connectionId: accountA,
      padding: 'x'.repeat(16_384),
    });
    assert.equal(response.status, 413);
    assert.equal(api.runs(), 0);
  } finally {
    await api.close();
  }
});

test('allows only one operation at a time for an authenticated session', async () => {
  let releaseCapture!: () => void;
  const captureGate = new Promise<void>((resolve) => {
    releaseCapture = resolve;
  });
  const api = await setup(undefined, captureGate);
  try {
    const scope = { workspaceId: workspaceA, connectionId: accountA };
    await api.request('/marketplace-browser/sessions', scope);
    const path = `/marketplace-browser/sessions/${sessionId}`;
    const first = api.request(`${path}/frame`, scope);
    for (let attempt = 0; attempt < 20 && api.runs() === 0; attempt += 1)
      await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(api.runs(), 1);
    assert.equal(
      (await api.request(`${path}/input`, { ...scope, input: { kind: 'press', key: 'Tab' } }))
        .status,
      429,
    );
    assert.deepEqual(api.inputs, []);
    releaseCapture();
    assert.equal((await first).status, 200);
  } finally {
    releaseCapture();
    await api.close();
  }
});

test('binds one login submission to its user, workspace and account without returning secrets', async () => {
  const api = await setup();
  try {
    const scope = { workspaceId: workspaceA, connectionId: accountA };
    await api.request('/marketplace-browser/sessions', scope);
    const path = `/marketplace-browser/sessions/${sessionId}/login`;
    const credentials = { username: 'synthetic-user', password: 'synthetic-password' };
    const response = await api.request(path, { ...scope, credentials });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'submitted' });
    assert.deepEqual(api.inputs, ['login:synthetic-user']);
    for (const other of [
      { ...scope, workspaceId: workspaceB },
      { ...scope, connectionId: accountB },
    ])
      assert.equal((await api.request(path, { ...other, credentials })).status, 409);
    assert.equal((await api.request(path, { ...scope, credentials }, 'token-b')).status, 409);
    assert.equal((await api.request(path, { ...scope, credentials }, 'expired')).status, 401);
    assert.equal(api.inputs.length, 1);
    assert.equal(
      (await api.request(path, { ...scope, credentials: { ...credentials, password: '' } })).status,
      400,
    );
    assert.equal(
      (
        await api.request(path, {
          ...scope,
          credentials: { ...credentials, url: 'https://other.example' },
        })
      ).status,
      400,
    );
  } finally {
    await api.close();
  }
});

test('requires operator access for both registration routes in an owned session', async () => {
  const api = await setup();
  try {
    const scope = { workspaceId: workspaceA, connectionId: accountA };
    assert.equal(
      (await api.request('/marketplace-browser/sessions', scope, 'token-member')).status,
      201,
    );
    for (const route of ['register', 'registration-step']) {
      const response = await api.request(
        `/marketplace-browser/sessions/${sessionId}/${route}`,
        scope,
        'token-member',
      );
      assert.equal(response.status, 403);
    }
    assert.deepEqual(api.inputs, []);
  } finally {
    await api.close();
  }
});

test('submits one registration only with accepted terms and valid details', async () => {
  const api = await setup();
  try {
    const scope = { workspaceId: workspaceA, connectionId: accountA };
    await api.request('/marketplace-browser/sessions', scope);
    const path = `/marketplace-browser/sessions/${sessionId}/register`;
    const registration = {
      username: 'synthetic1',
      email: 'synthetic@example.com',
      password: 'secret12',
      termsAccepted: true,
    };
    for (const invalid of [
      { ...registration, termsAccepted: false },
      { ...registration, termsAccepted: 'true' },
      { ...registration, username: 'with space' },
      { ...registration, email: 'no-at-sign' },
      { ...registration, password: 'short1' },
      { ...registration, newsletter: true },
    ])
      assert.equal((await api.request(path, { ...scope, registration: invalid })).status, 400);
    assert.deepEqual(api.inputs, []);
    for (const other of [
      { ...scope, workspaceId: workspaceB },
      { ...scope, connectionId: accountB },
    ])
      assert.equal((await api.request(path, { ...other, registration })).status, 409);
    const response = await api.request(path, { ...scope, registration });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'submitted' });
    assert.deepEqual(api.inputs, ['register:synthetic1:synthetic@example.com:true']);
  } finally {
    await api.close();
  }
});

test('confirms an already authenticated profile without sending credentials again', async () => {
  const confirmations: string[] = [];
  const api = await setup(
    undefined,
    undefined,
    false,
    undefined,
    undefined,
    { id: '12345', username: 'own-test' },
    async (scope, id) => {
      confirmations.push(`${scope.workspaceId}:${scope.connectionId}:${id}`);
    },
  );
  try {
    const scope = { workspaceId: workspaceA, connectionId: accountA };
    await api.request('/marketplace-browser/sessions', scope);
    const path = `/marketplace-browser/sessions/${sessionId}/login`;
    const credentials = { username: 'unused-user', password: 'unused-password' };
    const response = await api.request(path, { ...scope, credentials });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'already_authenticated' });
    assert.deepEqual(api.inputs, []);
    assert.deepEqual(confirmations, [`${workspaceA}:${accountA}:${sessionId}`]);
    assert.equal(
      (await api.request(path, { ...scope, connectionId: accountB, credentials })).status,
      409,
    );
    assert.equal((await api.request(path, { ...scope, credentials }, 'token-b')).status, 409);
    assert.deepEqual(confirmations, [`${workspaceA}:${accountA}:${sessionId}`]);
  } finally {
    await api.close();
  }
});

test('preserves a pending Vinted code challenge without submitting credentials again', async () => {
  const api = await setup(
    undefined,
    undefined,
    false,
    undefined,
    undefined,
    new VintedVerificationRequiredError(),
    async () => assert.fail('an unverified profile must not be connected'),
  );
  try {
    const scope = { workspaceId: workspaceA, connectionId: accountA };
    await api.request('/marketplace-browser/sessions', scope);
    const response = await api.request(`/marketplace-browser/sessions/${sessionId}/login`, {
      ...scope,
      credentials: { username: 'unused-user', password: 'unused-password' },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'verification_required' });
    assert.deepEqual(api.inputs, []);
  } finally {
    await api.close();
  }
});

test('preserves a visible human check and browser view without submitting credentials again', async () => {
  const api = await setup(
    undefined,
    undefined,
    false,
    undefined,
    undefined,
    new VintedInteractionRequiredError(),
    async () => assert.fail('must not confirm an account awaiting interaction'),
  );
  try {
    const scope = { workspaceId: workspaceA, connectionId: accountA };
    await api.request('/marketplace-browser/sessions', scope);
    const response = await api.request(`/marketplace-browser/sessions/${sessionId}/login`, {
      ...scope,
      credentials: { username: 'synthetic', password: 'synthetic-secret' },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'interaction_required' });
    assert.deepEqual(api.inputs, []);
    assert.equal(
      (await api.request(`/marketplace-browser/sessions/${sessionId}/frame`, scope)).status,
      200,
    );
    assert.equal(api.closes(), 0);
  } finally {
    await api.close();
  }
});

test('does not report an existing session as connected when account confirmation fails', async () => {
  const api = await setup(
    undefined,
    undefined,
    false,
    undefined,
    undefined,
    { id: '12345', username: 'own-test' },
    async () => {
      throw new Error('private database detail');
    },
  );
  try {
    const scope = { workspaceId: workspaceA, connectionId: accountA };
    await api.request('/marketplace-browser/sessions', scope);
    const response = await api.request(`/marketplace-browser/sessions/${sessionId}/login`, {
      ...scope,
      credentials: { username: 'unused-user', password: 'unused-password' },
    });
    assert.equal(response.status, 409);
    assert.deepEqual(api.inputs, []);
    assert.equal(JSON.stringify(await response.json()).includes('private database detail'), false);
  } finally {
    await api.close();
  }
});

test('does not confirm an authenticated profile after expiry or browser interruption', async () => {
  for (const reason of ['expired', 'interrupted'] as const) {
    let confirmations = 0;
    const api = await setup(
      undefined,
      undefined,
      false,
      new MarketplaceBrowserSessionEndedError(reason),
      undefined,
      { id: '12345', username: 'own-test' },
      async () => {
        confirmations++;
      },
    );
    try {
      const scope = { workspaceId: workspaceA, connectionId: accountA };
      await api.request('/marketplace-browser/sessions', scope);
      const response = await api.request(`/marketplace-browser/sessions/${sessionId}/login`, {
        ...scope,
        credentials: { username: 'unused-user', password: 'unused-password' },
      });
      assert.equal(response.status, 410);
      assert.equal(confirmations, 0);
      assert.deepEqual(api.inputs, []);
    } finally {
      await api.close();
    }
  }
});

test('bindet die Codebestätigung an Nutzer, Workspace und Konto', async () => {
  const api = await setup();
  try {
    const scope = { workspaceId: workspaceA, connectionId: accountA };
    await api.request('/marketplace-browser/sessions', scope);
    const path = `/marketplace-browser/sessions/${sessionId}/verify`;
    assert.equal((await api.request(path, { ...scope, code: '123456' }, 'expired')).status, 401);
    assert.equal(
      (await api.request(path, { ...scope, connectionId: accountB, code: '123456' })).status,
      409,
    );
    assert.equal(
      (await api.request(path, { ...scope, workspaceId: workspaceB, code: '123456' })).status,
      409,
    );
    assert.equal((await api.request(path, { ...scope, code: '123456' }, 'token-b')).status, 409);
    assert.deepEqual(api.inputs, []);
    const response = await api.request(path, { ...scope, code: '123456' });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'submitted' });
    assert.deepEqual(api.inputs, ['verification-submitted']);
    assert.equal((await api.request(path, { ...scope, code: 'abc' })).status, 400);
    assert.equal((await api.request(`${path.replace('/verify', '/close')}`, scope)).status, 204);
    assert.equal((await api.request(path, { ...scope, code: '123456' })).status, 409);
  } finally {
    await api.close();
  }
});

test('nimmt Registrierungscodes und Telefonnummern nur gültig und kontogebunden an', async () => {
  const api = await setup();
  try {
    const scope = { workspaceId: workspaceA, connectionId: accountA };
    await api.request('/marketplace-browser/sessions', scope);
    const path = `/marketplace-browser/sessions/${sessionId}/registration-step`;
    assert.equal(
      (await api.request(path, { ...scope, step: 'code', value: '1234' }, 'token-b')).status,
      409,
    );
    for (const invalid of [
      { step: 'code', value: 'abc' },
      { step: 'code', value: '123' },
      { step: 'phone_number', value: '+49 170' },
      { step: 'password', value: '1234' },
    ])
      assert.equal((await api.request(path, { ...scope, ...invalid })).status, 400);
    assert.deepEqual(api.inputs, []);
    const code = await api.request(path, { ...scope, step: 'code', value: '1234' });
    assert.equal(code.status, 200);
    assert.deepEqual(await code.json(), { status: 'submitted' });
    const phone = await api.request(path, { ...scope, step: 'phone_number', value: '1701234567' });
    assert.deepEqual(await phone.json(), { status: 'filled' });
    assert.deepEqual(api.inputs, ['registration-step:code', 'registration-step:phone_number']);
  } finally {
    await api.close();
  }
});

test('löscht Konten nur über den angemeldeten, kontogebundenen Workerpfad', async () => {
  const removed: string[] = [];
  const api = await setup(
    undefined,
    undefined,
    false,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    async (scope, stop) => {
      await stop();
      removed.push(`${scope.userId}:${scope.workspaceId}:${scope.connectionId}`);
    },
  );
  try {
    const path = '/marketplace-browser/connections/delete';
    const scope = { workspaceId: workspaceA, connectionId: accountA };
    assert.equal((await api.request(path, scope, 'expired')).status, 401);
    assert.deepEqual(removed, []);
    assert.equal((await api.request(path, scope)).status, 204);
    assert.deepEqual(removed, [`25600000-0000-4000-8000-000000000001:${workspaceA}:${accountA}`]);
  } finally {
    await api.close();
  }
});

test('rejects login in read-only mode and for ended sessions', async () => {
  for (const readOnly of [true, false]) {
    const api = await setup(
      undefined,
      undefined,
      readOnly,
      new MarketplaceBrowserSessionEndedError(),
    );
    try {
      const scope = { workspaceId: workspaceA, connectionId: accountA };
      await api.request('/marketplace-browser/sessions', scope);
      const response = await api.request(`/marketplace-browser/sessions/${sessionId}/login`, {
        ...scope,
        credentials: { username: 'synthetic', password: 'synthetic' },
      });
      assert.equal(response.status, readOnly ? 403 : 410);
      assert.equal(api.inputs.length, 0);
    } finally {
      await api.close();
    }
  }
});

test('close interrupts an in-flight login before any later credential submission', async () => {
  let resumeLogin!: () => void;
  const gate = new Promise<void>((resolve) => {
    resumeLogin = resolve;
  });
  const api = await setup(
    undefined,
    undefined,
    false,
    undefined,
    undefined,
    undefined,
    undefined,
    gate,
  );
  try {
    const scope = { workspaceId: workspaceA, connectionId: accountA };
    await api.request('/marketplace-browser/sessions', scope);
    const path = `/marketplace-browser/sessions/${sessionId}`;
    const pending = api.request(`${path}/login`, {
      ...scope,
      credentials: { username: 'synthetic', password: 'synthetic' },
    });
    for (let attempt = 0; attempt < 50 && api.runs() === 0; attempt++)
      await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(api.runs(), 1);
    try {
      assert.equal((await api.request(`${path}/close`, scope)).status, 204);
    } finally {
      resumeLogin();
    }
    await pending;
    assert.deepEqual(api.inputs, []);
  } finally {
    resumeLogin();
    await api.close();
  }
});

test('returns a safe rejection code only after the scoped broker check', async () => {
  const { VintedLoginRejectedError } = await import('../src/vinted-browser-reader.ts');
  const api = await setup(
    undefined,
    undefined,
    false,
    new VintedLoginRejectedError(),
    undefined,
    undefined,
    async () => {
      throw new Error('must not confirm');
    },
  );
  try {
    const scope = { workspaceId: workspaceA, connectionId: accountA };
    await api.request('/marketplace-browser/sessions', scope);
    const response = await api.request(
      `/marketplace-browser/sessions/${sessionId}/identify`,
      scope,
    );
    assert.equal(response.status, 422);
    assert.deepEqual(await response.json(), {
      code: 'vinted_login_rejected',
      error: 'Vinted hat die Zugangsdaten abgelehnt',
    });
    const other = await api.request(`/marketplace-browser/sessions/${sessionId}/identify`, {
      ...scope,
      workspaceId: workspaceB,
    });
    assert.equal(other.status, 409);
    assert.equal(JSON.stringify(await other.json()).includes('vinted_login_rejected'), false);
  } finally {
    await api.close();
  }
});

test('keeps the real broker lease alive after duplicate starts while awaiting login verification', async () => {
  const { MarketplaceBrowserSessionBroker } =
    await import('../src/marketplace-browser-session-broker.ts');
  for (const [loginError, expectedCode] of [
    [new VintedLoginRejectedError(), 'vinted_login_rejected'],
    [new VintedLoginPendingError(), 'vinted_login_pending'],
    [new VintedVerificationRequiredError(), 'vinted_verification_required'],
    [new VintedInteractionRequiredError(), 'vinted_interaction_required'],
  ] as const) {
    let active = true;
    let stopped = false;
    let reserved = false;
    const broker = new MarketplaceBrowserSessionBroker({
      recovery: { recover: async () => undefined },
      leases: {
        acquire: async (scope) => {
          if (reserved) throw new MarketplaceBrowserSessionBusyError();
          reserved = true;
          return { id: sessionId, scope, expiresAt: Date.now() + 60_000, active: true };
        },
        assertActive: async () => active,
        release: async () => {
          active = false;
        },
      },
      profiles: { resolve: async () => 'synthetic-profile' },
      browsers: {
        open: async () => ({
          close: async () => {
            stopped = true;
          },
          run: async (operation) =>
            operation({
              version: () => 'synthetic',
              identify: async () => {
                throw loginError;
              },
              capture: async () => Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]),
            }),
        }),
        stop: async () => {
          stopped = true;
        },
      },
    });
    const api = new MarketplaceBrowserHttpApi({
      broker,
      users: { userId: async () => '25600000-0000-4000-8000-000000000001' },
      accounts: { confirm: async () => assert.fail('must not confirm a rejected login') },
    });
    const server = api.createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as AddressInfo;
    const post = (path: string) =>
      fetch(`http://127.0.0.1:${address.port}/marketplace-browser/sessions${path}`, {
        method: 'POST',
        headers: { Authorization: 'Bearer synthetic', 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId: workspaceA, connectionId: accountA }),
      });
    try {
      assert.equal((await post('')).status, 201);
      const identified = await post(`/${sessionId}/identify`);
      assert.equal(identified.status, 422);
      assert.equal((await identified.json()).code, expectedCode);
      const duplicate = await post('');
      assert.equal(duplicate.status, 409);
      assert.equal((await duplicate.json()).code, 'browser_session_busy');
      assert.equal(active, true);
      assert.equal(stopped, false);
      assert.equal((await post(`/${sessionId}/frame`)).status, 200);
      const stillPending = await post(`/${sessionId}/identify`);
      assert.equal(stillPending.status, 422);
      assert.equal((await stillPending.json()).code, expectedCode);
    } finally {
      await broker.shutdown();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }
});

test('compares manual and automatic login entry points and records datensparsame phase diagnostics', async () => {
  const diagnostics: VintedLoginDiagnosticEvent[] = [];
  const allDiagnostics: VintedLoginDiagnosticEvent[] = [];
  let identifyCalls = 0;
  let loginCalls = 0;
  let confirmations = 0;
  let loginSubmissionStarted = true;
  let failDiagnosticSink = false;
  let browserDiagnostic: VintedLoginDiagnosticSink | undefined;
  let nextIdentify: () => Promise<{ id: string; username: string } | null> = async () => {
    throw new VintedLoginPendingError();
  };
  let nextLogin: () => Promise<
    'submitted' | 'interaction_required' | 'verification_required'
  > = async () => 'submitted';
  let runFailure: Error | null = null;
  let activeOwner: BrowserSessionScope | undefined;

  const api = new MarketplaceBrowserHttpApi({
    users: {
      userId: async (token) =>
        token === 'token-a'
          ? '25600000-0000-4000-8000-000000000001'
          : Promise.reject(new Error('nope')),
    },
    accounts: {
      confirm: async () => {
        confirmations++;
      },
    },
    onLoginDiagnostic: (event) => {
      diagnostics.push(event);
      allDiagnostics.push(event);
      if (failDiagnosticSink) throw new Error('synthetic diagnostic failure');
    },
    broker: {
      open: async (scope) => {
        activeOwner = scope;
        return sessionId;
      },
      run: async (scope, id, operation) => {
        if (!activeOwner || id !== sessionId || scope.connectionId !== activeOwner.connectionId)
          throw new Error('wrong session');
        if (runFailure) throw runFailure;
        return operation({
          version: () => 'synthetic',
          capture: async () => Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]),
          click: async () => undefined,
          type: async () => undefined,
          identify: async () => {
            identifyCalls++;
            return nextIdentify();
          },
          login: async (_credentials, authorize, diagnosticContext, onDiagnostic) => {
            await authorize();
            loginCalls++;
            assert.ok(diagnosticContext);
            assert.ok(onDiagnostic);
            browserDiagnostic = onDiagnostic;
            const progress: VintedLoginDiagnosticEvent = {
              event: 'marketplace_login_diagnostic',
              attemptId: diagnosticContext.attemptId,
              elapsedMs: diagnosticContext.elapsedMs,
              phase: 'submit_started',
              submissionAttempts: loginSubmissionStarted ? 1 : 0,
              submissionStarted: loginSubmissionStarted,
              responseConfirmed: false,
              challengeDetected: false,
              outcome: 'unknown',
              abortKind: 'none',
            };
            if (loginSubmissionStarted) onDiagnostic(progress);
            const status = await nextLogin();
            onDiagnostic({
              ...progress,
              phase: loginSubmissionStarted ? 'post_submit' : 'goto_login',
              responseConfirmed: status !== 'submitted',
              challengeDetected: status === 'interaction_required',
              outcome: status,
              abortKind: status === 'interaction_required' ? 'interaction_required' : 'none',
            });
            return status;
          },
        });
      },
      close: async () => {
        activeOwner = undefined;
      },
    },
  });
  const server = api.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const post = (path: string, body: unknown) =>
    fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-a', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  const scope = { workspaceId: workspaceA, connectionId: accountA };
  const secretCredentials = { username: 'secret-member-login', password: 'secret-member-pass' };

  try {
    // 1. Manueller Einstieg: Vorschau + Eingabe + manuelle Kontoprüfung ohne automatischen Login.
    assert.equal((await post('/marketplace-browser/sessions', scope)).status, 201);
    assert.equal(
      (await post(`/marketplace-browser/sessions/${sessionId}/frame`, scope)).status,
      200,
    );
    assert.equal(
      (
        await post(`/marketplace-browser/sessions/${sessionId}/input`, {
          ...scope,
          input: { kind: 'click', x: 0.5, y: 0.5 },
        })
      ).status,
      200,
    );
    assert.equal(loginCalls, 0);
    assert.equal(identifyCalls, 0);
    assert.equal(diagnostics.length, 0);
    assert.equal(
      (await post(`/marketplace-browser/sessions/${sessionId}/close`, scope)).status,
      204,
    );
    assert.equal(diagnostics.length, 0);

    // 2. Automatisch · Sperrmeldung vor dem Formular (Vorprüfung): 0 Formularübermittlungen.
    assert.equal((await post('/marketplace-browser/sessions', scope)).status, 201);
    nextIdentify = async () => {
      throw new VintedInteractionRequiredError();
    };
    const precheckBlocked = await post(`/marketplace-browser/sessions/${sessionId}/login`, {
      ...scope,
      credentials: secretCredentials,
    });
    assert.equal(precheckBlocked.status, 200);
    assert.deepEqual(await precheckBlocked.json(), { status: 'interaction_required' });
    assert.equal(loginCalls, 0);
    assert.equal(identifyCalls, 1);
    assert.equal(diagnostics.at(-1)?.phase, 'precheck');
    assert.equal(diagnostics.at(-1)?.submissionAttempts, 0);
    assert.equal(diagnostics.at(-1)?.submissionStarted, false);
    assert.equal(diagnostics.at(-1)?.outcome, 'interaction_required');
    assert.equal(
      (await post(`/marketplace-browser/sessions/${sessionId}/close`, scope)).status,
      204,
    );
    assert.equal(diagnostics.at(-1)?.phase, 'session_close');
    assert.equal(diagnostics.at(-1)?.abortKind, 'user_close');
    assert.equal(diagnostics.at(-1)?.outcome, 'unknown');

    // Derselbe Prüfstatus kann vor oder nach dem Klick auftreten; die Diagnose folgt dem Browser.
    for (const status of ['interaction_required', 'verification_required'] as const) {
      for (const submitted of [false, true]) {
        diagnostics.length = 0;
        assert.equal((await post('/marketplace-browser/sessions', scope)).status, 201);
        nextIdentify = async () => {
          throw new VintedLoginPendingError();
        };
        nextLogin = async () => status;
        loginSubmissionStarted = submitted;
        // Auch eine defekte Diagnosesenke darf weder Ergebnis noch Übermittlungsstand ändern.
        failDiagnosticSink = status === 'verification_required' && submitted;
        const callsBefore: number = loginCalls;
        const response = await post(`/marketplace-browser/sessions/${sessionId}/login`, {
          ...scope,
          credentials: secretCredentials,
        });
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { status });
        assert.equal(loginCalls, callsBefore + 1);
        assert.deepEqual(
          diagnostics.map((event) => event.phase),
          submitted
            ? ['submit_started', 'post_submit', 'form_login']
            : ['goto_login', 'form_login'],
        );
        const formDiagnostic = diagnostics[0]!;
        const formAttemptId = formDiagnostic.attemptId;
        const countBeforeForeignEvent = diagnostics.length;
        browserDiagnostic?.({
          ...formDiagnostic,
          attemptId: workspaceB,
          submissionAttempts: 1,
          submissionStarted: true,
        });
        assert.equal(diagnostics.length, countBeforeForeignEvent);
        if (status === 'interaction_required' && submitted) {
          // Eine verspätete Meldung setzt den bereits belegten Beginn nicht zurück.
          browserDiagnostic?.({
            ...formDiagnostic,
            elapsedMs: 0,
            submissionAttempts: 0,
            submissionStarted: false,
          });
          assert.equal(diagnostics.at(-1)?.submissionStarted, true);
          assert.equal(diagnostics.at(-1)?.submissionAttempts, 1);
        }
        nextIdentify = async () => {
          throw status === 'interaction_required'
            ? new VintedInteractionRequiredError()
            : new VintedVerificationRequiredError();
        };
        assert.equal(
          (await post(`/marketplace-browser/sessions/${sessionId}/identify`, scope)).status,
          422,
        );
        assert.equal(diagnostics.at(-1)?.phase, 'post_submit_identify');
        assert.equal(diagnostics.at(-1)?.outcome, status);
        assert.equal(
          (await post(`/marketplace-browser/sessions/${sessionId}/close`, scope)).status,
          204,
        );
        assert.equal(diagnostics.at(-1)?.phase, 'session_close');
        const countAfterClose = diagnostics.length;
        browserDiagnostic?.(formDiagnostic);
        assert.equal(diagnostics.length, countAfterClose);
        for (const event of diagnostics) {
          assert.equal(event.attemptId, formAttemptId);
          assert.equal(event.submissionAttempts, submitted ? 1 : 0);
          assert.equal(event.submissionStarted, submitted);
        }
        assert.equal(confirmations, 0);
      }
    }
    failDiagnosticSink = false;

    // Ein Fehler nach begonnenem Klick erhält den tatsächlichen Stand auch ohne Endstatus.
    diagnostics.length = 0;
    assert.equal((await post('/marketplace-browser/sessions', scope)).status, 201);
    nextIdentify = async () => {
      throw new VintedLoginPendingError();
    };
    nextLogin = async () => {
      throw new MarketplaceBrowserSessionEndedError('interrupted');
    };
    loginSubmissionStarted = true;
    assert.equal(
      (
        await post(`/marketplace-browser/sessions/${sessionId}/login`, {
          ...scope,
          credentials: secretCredentials,
        })
      ).status,
      410,
    );
    assert.deepEqual(
      diagnostics.map((event) => event.phase),
      ['submit_started', 'form_login'],
    );
    assert.equal(diagnostics[0]?.attemptId, diagnostics[1]?.attemptId);
    assert.equal(diagnostics.at(-1)?.submissionAttempts, 1);
    assert.equal(diagnostics.at(-1)?.submissionStarted, true);
    assert.equal(diagnostics.at(-1)?.outcome, 'unknown');
    assert.equal(diagnostics.at(-1)?.abortKind, 'session_ended');
    assert.equal(
      (await post(`/marketplace-browser/sessions/${sessionId}/close`, scope)).status,
      204,
    );
    assert.equal(diagnostics.length, 2);

    // 3. Automatisch · Sperrmeldung nach dem Absenden: genau 1 Übermittlung, kein doppeltes Log-Spam.
    diagnostics.length = 0;
    identifyCalls = 0;
    loginCalls = 0;
    assert.equal((await post('/marketplace-browser/sessions', scope)).status, 201);
    nextIdentify = async () => {
      throw new VintedLoginPendingError();
    };
    nextLogin = async () => 'submitted';
    loginSubmissionStarted = true;
    const submitted = await post(`/marketplace-browser/sessions/${sessionId}/login`, {
      ...scope,
      credentials: secretCredentials,
    });
    assert.equal(submitted.status, 200);
    assert.deepEqual(await submitted.json(), { status: 'submitted' });
    assert.equal(loginCalls, 1);
    assert.equal(diagnostics.length, 3);
    const attemptId = diagnostics[0]!.attemptId;
    assert.deepEqual(
      diagnostics.map((event) => event.phase),
      ['submit_started', 'post_submit', 'form_login'],
    );
    assert.equal(diagnostics[0]?.submissionAttempts, 1);
    assert.equal(diagnostics[0]?.submissionStarted, true);
    assert.equal(diagnostics[0]?.responseConfirmed, false);
    nextIdentify = async () => {
      throw new VintedInteractionRequiredError();
    };
    assert.equal(
      (await post(`/marketplace-browser/sessions/${sessionId}/identify`, scope)).status,
      422,
    );
    assert.equal(
      (await post(`/marketplace-browser/sessions/${sessionId}/identify`, scope)).status,
      422,
    );
    assert.equal(loginCalls, 1);
    assert.equal(identifyCalls, 3);
    // Wiederholte identische interaction_required-Abfrage wird dedupliziert.
    assert.equal(diagnostics.length, 4);
    assert.equal(diagnostics.at(-1)?.attemptId, attemptId);
    assert.equal(diagnostics.at(-1)?.phase, 'post_submit_identify');
    assert.equal(diagnostics.at(-1)?.outcome, 'interaction_required');
    assert.equal(diagnostics.at(-1)?.responseConfirmed, true);

    // 4. Lösbare Prüfung geht in 2FA und danach in Bestätigung über; Vorgang endet sauber.
    nextIdentify = async () => {
      throw new VintedVerificationRequiredError();
    };
    assert.equal(
      (await post(`/marketplace-browser/sessions/${sessionId}/identify`, scope)).status,
      422,
    );
    assert.equal(diagnostics.at(-1)?.outcome, 'verification_required');
    nextIdentify = async () => ({ id: '555', username: 'confirmed-member' });
    assert.equal(
      (await post(`/marketplace-browser/sessions/${sessionId}/identify`, scope)).status,
      200,
    );
    assert.equal(confirmations, 1);
    assert.equal(diagnostics.at(-1)?.outcome, 'authenticated');
    assert.equal(diagnostics.at(-1)?.attemptId, attemptId);
    assert.equal(
      (await post(`/marketplace-browser/sessions/${sessionId}/close`, scope)).status,
      204,
    );
    // Nach bestätigtem Konto erzeugt close keinen Abbruch-Eintrag.
    assert.equal(diagnostics.at(-1)?.outcome, 'authenticated');

    // 5. Verbindungsabbruch / Sitzungsende unterscheidet sich klar vom Benutzerabbruch.
    diagnostics.length = 0;
    assert.equal((await post('/marketplace-browser/sessions', scope)).status, 201);
    nextIdentify = async () => {
      throw new VintedLoginPendingError();
    };
    assert.equal(
      (
        await post(`/marketplace-browser/sessions/${sessionId}/login`, {
          ...scope,
          credentials: secretCredentials,
        })
      ).status,
      200,
    );
    runFailure = new MarketplaceBrowserSessionEndedError('interrupted');
    assert.equal(
      (await post(`/marketplace-browser/sessions/${sessionId}/identify`, scope)).status,
      410,
    );
    assert.equal(diagnostics.at(-1)?.phase, 'post_submit_identify');
    assert.equal(diagnostics.at(-1)?.outcome, 'unknown');
    assert.equal(diagnostics.at(-1)?.abortKind, 'session_ended');
    assert.equal(confirmations, 1);

    const lastByAttempt = new Map<string, VintedLoginDiagnosticEvent>();
    for (const event of allDiagnostics) {
      const previous = lastByAttempt.get(event.attemptId);
      if (previous) {
        assert.ok(event.elapsedMs >= previous.elapsedMs);
        assert.ok(event.submissionAttempts >= previous.submissionAttempts);
        if (previous.submissionStarted) assert.equal(event.submissionStarted, true);
      }
      lastByAttempt.set(event.attemptId, event);
    }
    const serialized = JSON.stringify(allDiagnostics);
    for (const forbidden of [
      'secret-member-login',
      'secret-member-pass',
      'confirmed-member',
      workspaceA,
      accountA,
      sessionId,
      'vinted.de',
      'http',
    ])
      assert.equal(serialized.includes(forbidden), false, forbidden);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Kontoaktionen werden nur geprüft eingereiht und nie direkt im Browser ausgeführt', async () => {
  const requestId = '25600000-0000-4000-8000-000000000061';
  const scope = { workspaceId: workspaceA, connectionId: accountA, requestId };
  const enqueued: string[] = [];
  const forbidden = async () => assert.fail('Der Browser darf hier nicht starten');
  const call = async (
    path: string,
    body: unknown,
    options: { queue: boolean; local?: boolean },
  ) => {
    const server = new MarketplaceBrowserHttpApi({
      users: { userId: async () => '25600000-0000-4000-8000-000000000001' },
      broker: { open: forbidden, run: forbidden, close: forbidden },
      readOnly: options.local,
      accountActions: options.queue
        ? ({
            enqueue: async (_scope: BrowserSessionScope, _id: string, kind: string) => {
              enqueued.push(kind);
              return { action: { id: requestId } };
            },
          } as unknown as SupabaseMarketplaceAccountActionStore)
        : undefined,
    }).createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      await response.text();
      return response.status;
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  };
  for (const path of Object.keys(accountActionRoutes)) {
    assert.equal(await call(path, scope, { queue: false }), 503, path);
    assert.equal(await call(path, scope, { queue: false, local: true }), 403, path);
    assert.equal(await call(path, { ...scope, fremd: true }, { queue: true }), 400, path);
    assert.equal(await call(path, { ...scope, requestId: 'x' }, { queue: true }), 400, path);
  }
  assert.deepEqual(enqueued, []);
  const read = '/marketplace-browser/profile/details/read';
  assert.equal(await call(read, scope, { queue: true }), 202);
  assert.deepEqual(enqueued, ['profile_details_read']);
  assert.equal(await call('/marketplace-browser/connections/sync', scope, { queue: true }), 404);
});

test('health reports listing support only for an explicitly enabled write runtime', async () => {
  for (const [listingPublishingEnabled, readOnly, expected] of [
    [undefined, false, undefined],
    [false, false, false],
    [true, false, true],
    [true, true, false],
  ]) {
    const unused = async () => assert.fail('Die Statusabfrage öffnet keine Sitzung');
    const server = new MarketplaceBrowserHttpApi({
      users: { userId: unused },
      broker: { open: unused, run: unused, close: unused },
      listingPublishingEnabled,
      readOnly,
    }).createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const response = await fetch(`http://127.0.0.1:${port}/marketplace-browser/healthz`);
      assert.equal(response.status, 200);
      const body = (await response.json()) as { listingPublishingEnabled?: boolean };
      assert.equal(body.listingPublishingEnabled, expected);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }
});
