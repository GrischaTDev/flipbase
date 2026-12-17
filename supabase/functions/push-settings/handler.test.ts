// deno-lint-ignore-file require-await
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPushSettingsHandler } from './handler.ts';
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
test('unverified auth and unknown payload fields never reach database', async () => {
  let executions = 0;
  const handler = createPushSettingsHandler({
    renew: async () => null,
    origins: [],
    publicKey: 'B'.repeat(87),
    keyId: 'v1',
    enabled: true,
    async authenticate() {
      return { userId: id, sessionId: id };
    },
    async execute() {
      executions++;
    },
  });
  for (const body of [
    { action: 'settings', installationId: id, userId: id },
    { action: 'test', deviceId: id, workspaceId: id, extra: true },
  ])
    assert.equal(
      (
        await handler(
          new Request('https://example.test', {
            method: 'POST',
            headers: { authorization: 'Bearer checked' },
            body: JSON.stringify(body),
          }),
        )
      ).status,
      400,
    );
  assert.equal(executions, 0);
  assert.equal(
    (await handler(new Request('https://example.test', { method: 'POST', body: '{}' }))).status,
    401,
  );
});
test('settings returns server key rotation and current binding without secrets', async () => {
  const handler = createPushSettingsHandler({
    renew: async () => null,
    origins: [],
    publicKey: 'public',
    keyId: 'v2',
    enabled: false,
    async authenticate() {
      return { userId: id, sessionId: id };
    },
    async execute(userId, sessionId) {
      assert.equal(userId, id);
      assert.equal(sessionId, id);
      return {
        binding: { deviceId: id, active: false, keyId: 'v1' },
        preferences: [],
        allowedCategories: [],
      };
    },
  });
  const response = await handler(
    new Request('https://example.test', {
      method: 'POST',
      headers: { authorization: 'Bearer checked' },
      body: JSON.stringify({ action: 'settings', installationId: id }),
    }),
  );
  assert.deepEqual(await response.json(), {
    binding: { deviceId: id, active: false, keyId: 'v1' },
    preferences: [],
    allowedCategories: [],
    publicKey: 'public',
    keyId: 'v2',
    enabled: false,
  });
});

test('database authorization and throttling retain their HTTP status', async () => {
  const { PushSettingsError } = await import('./handler.ts');
  for (const status of [403, 429, 503]) {
    const handler = createPushSettingsHandler({
      renew: async () => null,
      origins: [],
      publicKey: 'B'.repeat(87),
      keyId: 'v1',
      enabled: true,
      allowAll: true,
      async authenticate() {
        return { userId: id, sessionId: id };
      },
      async execute() {
        throw new PushSettingsError(status, 'denied');
      },
    });
    const response = await handler(
      new Request('https://example.test', {
        method: 'POST',
        headers: { authorization: 'Bearer checked' },
        body: JSON.stringify({ action: 'test', deviceId: id, workspaceId: id }),
      }),
    );
    assert.equal(response.status, status);
  }
});
test('pilot settings stay disabled and activation/test are blocked for other users', async () => {
  let executions = 0;
  const handler = createPushSettingsHandler({
    renew: async () => null,
    origins: [],
    publicKey: 'B'.repeat(87),
    keyId: 'v1',
    enabled: true,
    allowAll: false,
    pilotUsers: [],
    pilotDevices: [],
    authenticate: async () => ({ userId: id, sessionId: id }),
    execute: async () => {
      executions++;
      return { binding: null };
    },
  });
  const call = (body: Record<string, unknown>) =>
    handler(
      new Request('https://example.test', {
        method: 'POST',
        headers: { authorization: 'Bearer checked' },
        body: JSON.stringify(body),
      }),
    );
  assert.equal(
    (await (await call({ action: 'settings', installationId: id })).json()).enabled,
    false,
  );
  assert.equal((await call({ action: 'test', deviceId: id, workspaceId: id })).status, 409);
  assert.equal(executions, 1);
});

test('pilot device admission needs server-confirmed ownership; revoke stays available', async () => {
  for (const ownsDevice of [false, true]) {
    const handler = createPushSettingsHandler({
      renew: async () => null,
      origins: [],
      publicKey: 'B'.repeat(87),
      keyId: 'v1',
      enabled: true,
      pilotDevices: [id],
      authenticate: async () => ({ userId: id, sessionId: id }),
      ownsDevice: async () => ownsDevice,
      execute: async () => ({ binding: { deviceId: id } }),
    });
    const call = (body: Record<string, unknown>) =>
      handler(
        new Request('https://example.test', {
          method: 'POST',
          headers: { authorization: 'Bearer checked' },
          body: JSON.stringify(body),
        }),
      );
    assert.equal(
      (await (await call({ action: 'settings', installationId: id })).json()).enabled,
      ownsDevice,
    );
    assert.equal(
      (await call({ action: 'test', deviceId: id, workspaceId: id })).status,
      ownsDevice ? 200 : 409,
    );
    assert.equal((await call({ action: 'revoke', deviceId: id })).status, 200);
  }
});
test('pilot user can activate only with complete public configuration', async () => {
  for (const publicKey of ['', 'B'.repeat(87)]) {
    const handler = createPushSettingsHandler({
      renew: async () => null,
      origins: [],
      publicKey,
      keyId: 'v1',
      enabled: true,
      pilotUsers: [id],
      authenticate: async () => ({ userId: id, sessionId: id }),
      execute: async () => ({ binding: null }),
    });
    const response = await handler(
      new Request('https://example.test', {
        method: 'POST',
        headers: { authorization: 'Bearer checked' },
        body: JSON.stringify({ action: 'settings', installationId: id }),
      }),
    );
    assert.equal((await response.json()).enabled, !!publicKey);
  }
});

test('subscription renewal accepts only provider subscriptions and never executes account actions', async () => {
  const calls: unknown[] = [];
  const handler = createPushSettingsHandler({
    origins: [],
    publicKey: 'B'.repeat(87),
    keyId: 'v1',
    enabled: true,
    renew: async (input) => {
      calls.push(input);
      return id;
    },
    authenticate: async () => {
      throw new Error('unexpected authentication');
    },
    execute: async () => {
      throw new Error('unexpected account action');
    },
  });
  const body = {
    oldAuth: 'x'.repeat(22),
    oldEndpointHash: 'b'.repeat(64),
    subscription: {
      endpoint: 'https://fcm.googleapis.com/changed',
      p256dh: 'y'.repeat(87),
      auth: 'z'.repeat(22),
    },
  };
  const send = (payload: unknown) =>
    handler(
      new Request('https://example.test', {
        method: 'POST',
        headers: { authorization: 'PushSubscription' },
        body: JSON.stringify(payload),
      }),
    );
  assert.equal((await send({ ...body, action: 'register' })).status, 400);
  assert.equal(
    (
      await send({
        ...body,
        subscription: { ...body.subscription, endpoint: 'https://example.test/' },
      })
    ).status,
    400,
  );
  assert.deepEqual(await (await send(body)).json(), { deviceId: id });
  assert.deepEqual(calls, [body]);
});

test('authenticated renewal requires the configured key and an admitted user or device', async () => {
  const calls: unknown[] = [];
  const handler = createPushSettingsHandler({
    origins: [],
    publicKey: 'B'.repeat(87),
    keyId: 'v1',
    enabled: true,
    pilotDevices: [id],
    authenticate: async () => ({ userId: id, sessionId: id }),
    renew: async () => null,
    execute: async (_user, _session, input) => {
      calls.push(input);
      return { deviceId: id, status: 'active' };
    },
  });
  const body = {
    action: 'renew',
    deviceId: id,
    keyId: 'v1',
    tokenHash: 'f'.repeat(64),
    subscription: {
      endpoint: 'https://fcm.googleapis.com/current',
      p256dh: 'p'.repeat(87),
      auth: 'a'.repeat(22),
    },
  };
  const send = (payload: unknown) =>
    handler(
      new Request('https://example.test', {
        method: 'POST',
        headers: { authorization: 'Bearer checked' },
        body: JSON.stringify(payload),
      }),
    );
  assert.equal((await send({ ...body, keyId: 'old' })).status, 409);
  assert.equal(
    (await send({ ...body, deviceId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' })).status,
    409,
  );
  assert.deepEqual(await (await send(body)).json(), { deviceId: id, status: 'active' });
  assert.deepEqual(calls, [body]);
});
