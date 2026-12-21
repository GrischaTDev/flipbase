import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ChromiumAccountProfileRegistry } from '../src/chromium-account-profile-registry.ts';
import { ChromiumProfileProvisioner } from '../src/chromium-profile-provisioner.ts';
import type { PrivateCloudSetup } from '../src/supabase-marketplace-cloud-setup-store.ts';

const scope = {
  workspaceId: 'workspace-a',
  connectionId: 'account-a',
  userId: 'user-a',
  userAccessToken: 'user-token',
};

test('cloud cleanup retries a failed purge before discarding the binding and creates a fresh profile on reuse', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cloud-profile-cleanup-'));
  try {
    let fail = true;
    const events: string[] = [];
    const registry = new ChromiumAccountProfileRegistry({
      root,
      hostId: 'host-a',
      purgeProfile: async (id) => {
        events.push('purge:' + id);
        if (fail) throw new Error('purge unavailable');
      },
    });
    const networkId = 'iproyal-test-a';
    const old = await registry.create({ ...scope, networkId });
    const profilePath = join(root, 'profiles', old.profileId);
    await mkdir(profilePath, { recursive: true });
    await writeFile(join(profilePath, 'cookies'), 'old');
    const setup: PrivateCloudSetup = {
      setup: {
        ...scope,
        setupId: 'setup-a',
        state: 'cleanup_pending',
        sessionId: null,
        startState: 'idle',
        waitReason: null,
        version: 0,
        startActionId: null,
      },
      networkId,
      profileId: old.profileId,
      previousProfileId: null,
      expiresAt: '2099-01-01T00:00:00Z',
      ipExpiresAt: '2099-01-01T00:00:00Z',
    };
    const provisioner = new ChromiumProfileProvisioner({
      supabaseUrl: 'https://example.test',
      publishableKey: 'public',
      serviceRoleKey: 'server',
      registry,
      stopProfile: async () => {
        events.push('stop');
      },
      cloudSetups: {
        readAuthorized: async () => setup,
        assertNetwork: async () => null,
        step: async (_scope, _id, action) => {
          events.push(action);
          return setup;
        },
      },
      fetch: async () => Response.json([]),
    });
    await assert.rejects(provisioner.cleanupCloudSetup(scope, setup), /purge unavailable/);
    assert.deepEqual(events, ['stop', 'detach', 'purge:' + old.profileId]);
    assert.equal((await registry.resolve(old.profileId)).networkId, networkId);
    fail = false;
    await provisioner.cleanupCloudSetup(scope, setup);
    await provisioner.cleanupCloudSetup(scope, setup);
    assert.equal(await registry.find(scope.workspaceId, scope.connectionId), null);
    await assert.rejects(readFile(join(profilePath, 'cookies')), { code: 'ENOENT' });
    await assert.rejects(readFile(join(root, 'archive', old.profileId + '.json')), {
      code: 'ENOENT',
    });
    const fresh = await registry.create({ ...scope, networkId, connectionId: 'account-b' });
    assert.notEqual(fresh.profileId, old.profileId);
    await assert.rejects(
      provisioner.cleanupCloudSetup(scope, { ...setup, profileId: fresh.profileId }),
    );
    assert.equal((await registry.resolve(fresh.profileId)).connectionId, 'account-b');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

for (const existingProfile of [false, true]) {
  test(`a missing reserved IP cannot reuse or recreate a direct profile: existing=${existingProfile}`, async () => {
    const root = await mkdtemp(join(tmpdir(), 'chromium-missing-proxy-'));
    try {
      const registry = new ChromiumAccountProfileRegistry({ root, hostId: 'host-a' });
      const old = existingProfile ? await registry.create(scope) : null;
      const provisioner = new ChromiumProfileProvisioner({
        supabaseUrl: 'https://example.test',
        publishableKey: 'public',
        serviceRoleKey: 'server',
        registry,
        cloudSetups: {
          assertNetwork: async () => null,
          readAuthorized: async () => {
            throw new Error('no setup');
          },
          step: async () => {
            throw new Error('no transition');
          },
        },
        fetch: async (input, request) => {
          if (String(input).includes('marketplace_list_connections'))
            return Response.json({
              connections: [
                { ...scope, marketplace: 'vinted', executionMode: 'cloud', status: 'connected' },
              ],
            });
          assert.notEqual(request?.method, 'POST');
          return Response.json(old ? [{ provider_profile_id: old.profileId }] : []);
        },
      });
      await assert.rejects(provisioner.prepare(scope), /Cloud-IP muss zuerst/);
      assert.equal(
        (await registry.find(scope.workspaceId, scope.connectionId))?.profileId ?? null,
        old?.profileId ?? null,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
}

for (const uncertainStop of [false, true]) {
  test(`cloud setup replaces only a stopped old profile, uncertain=${uncertainStop}`, async () => {
    const root = await mkdtemp(join(tmpdir(), 'chromium-cloud-provision-'));
    try {
      const registry = new ChromiumAccountProfileRegistry({ root, hostId: 'host-a' });
      const old = await registry.create({
        workspaceId: scope.workspaceId,
        connectionId: scope.connectionId,
      });
      let mapping: string | null = old.profileId;
      let privateSetup: PrivateCloudSetup = {
        setup: {
          ...scope,
          setupId: 'setup-a',
          state: 'reserved',
          sessionId: null,
          startState: 'idle',
          waitReason: null,
          version: 0,
          startActionId: null,
        },
        networkId: 'iproyal-test-a',
        profileId: null,
        previousProfileId: null,
        expiresAt: '2099-01-01T00:00:00Z',
        ipExpiresAt: '2099-01-01T00:00:00Z',
      };
      const events: string[] = [];
      const provisioner = new ChromiumProfileProvisioner({
        supabaseUrl: 'https://example.test',
        publishableKey: 'public',
        serviceRoleKey: 'server',
        registry,
        networks: { resolve: () => ({ kind: 'proxy', server: 'http://proxy.example.test:12323' }) },
        stopProfile: async () => {
          events.push('stop');
          if (uncertainStop) throw new Error('uncertain');
        },
        cloudSetups: {
          readAuthorized: async () => privateSetup,
          assertNetwork: async () => null,
          step: async (_scope, _id, action, fields) => {
            events.push(action);
            if (action === 'unmap') {
              assert.equal(fields?.profileId, old.profileId);
              mapping = null;
              privateSetup = { ...privateSetup, previousProfileId: old.profileId };
            }
            if (action === 'bind') {
              mapping = fields?.profileId ?? null;
              privateSetup = {
                ...privateSetup,
                profileId: mapping,
                setup: { ...privateSetup.setup, state: 'login' },
              };
              throw new Error('lost binding ACK');
            }
            return privateSetup;
          },
        },
        fetch: async (url, request) => {
          assert.notEqual(request?.method, 'DELETE');
          if (String(url).includes('marketplace_browser_sessions')) return Response.json([]);
          return Response.json(mapping ? [{ provider_profile_id: mapping }] : []);
        },
      });
      if (uncertainStop) {
        await assert.rejects(provisioner.prepareCloudSetup(scope, 'setup-a'));
        assert.deepEqual(events, ['stop']);
        assert.equal(
          (await registry.find(scope.workspaceId, scope.connectionId))?.profileId,
          old.profileId,
        );
      } else {
        await provisioner.prepareCloudSetup(scope, 'setup-a');
        assert.deepEqual(events, ['stop', 'unmap', 'bind']);
        assert.ok(mapping);
        assert.notEqual(mapping, old.profileId);
        assert.equal((await registry.resolve(mapping)).networkId, 'iproyal-test-a');
        await provisioner.prepareCloudSetup(scope, 'setup-a');
        assert.deepEqual(events, ['stop', 'unmap', 'bind']);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
}

test('new Chromium account rechecks user access and persists namespace without GoLogin APIs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'chromium-provision-'));
  let profileId: string | undefined;
  let authorizations = 0;
  try {
    const registry = new ChromiumAccountProfileRegistry({ root, hostId: 'host-a' });
    const provisioner = new ChromiumProfileProvisioner({
      supabaseUrl: 'https://example.test',
      publishableKey: 'public',
      serviceRoleKey: 'server',
      registry,
      fetch: async (input, options) => {
        const url = new URL(String(input));
        assert.equal(url.host, 'example.test');
        if (url.pathname.endsWith('marketplace_list_connections')) {
          assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer user-token');
          authorizations++;
          return Response.json({
            connections: [
              { ...scope, marketplace: 'vinted', executionMode: 'cloud', status: 'login_required' },
            ],
          });
        }
        if (options?.method === 'POST') {
          profileId = (JSON.parse(String(options.body)) as Record<string, string>)[
            'provider_profile_id'
          ];
          return new Response(null, { status: 201 });
        }
        return Response.json(profileId ? [{ provider_profile_id: profileId }] : []);
      },
    });
    await provisioner.prepare(scope);
    assert.ok(profileId);
    assert.match(profileId, /^chromium_/);
    assert.equal((await registry.resolve(profileId)).connectionId, scope.connectionId);
    assert.ok(authorizations >= 2);
    await provisioner.prepare(scope);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('existing GoLogin mapping is delegated and never silently migrated', async () => {
  const root = await mkdtemp(join(tmpdir(), 'chromium-provision-'));
  let delegated = 0;
  try {
    const provisioner = new ChromiumProfileProvisioner({
      supabaseUrl: 'https://example.test',
      publishableKey: 'public',
      serviceRoleKey: 'server',
      registry: new ChromiumAccountProfileRegistry({ root, hostId: 'host-a' }),
      legacy: {
        prepare: async () => {
          delegated++;
        },
      },
      fetch: async (input, options) => {
        if (String(input).includes('marketplace_list_connections'))
          return Response.json({
            connections: [
              { ...scope, marketplace: 'vinted', executionMode: 'cloud', status: 'connected' },
            ],
          });
        assert.notEqual(options?.method, 'POST');
        return Response.json([{ provider_profile_id: 'existing-gologin' }]);
      },
    });
    await provisioner.prepare(scope);
    assert.equal(delegated, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('unresolved stop blocks connection deletion and local archive', async () => {
  const root = await mkdtemp(join(tmpdir(), 'chromium-provision-'));
  let stopped = false;
  try {
    const provisioner = new ChromiumProfileProvisioner({
      supabaseUrl: 'https://example.test',
      publishableKey: 'public',
      serviceRoleKey: 'server',
      registry: new ChromiumAccountProfileRegistry({ root, hostId: 'host-a' }),
      fetch: async (input, options) => {
        assert.notEqual(options?.method, 'DELETE');
        const url = String(input);
        if (url.includes('marketplace_list_connections'))
          return Response.json({
            connections: [
              { ...scope, marketplace: 'vinted', executionMode: 'cloud', status: 'paused' },
            ],
          });
        if (url.includes('marketplace_set_paused')) return Response.json({});
        if (url.includes('marketplace_browser_sessions')) return Response.json([{ id: 1 }]);
        return Response.json([
          { provider_profile_id: 'chromium_00000000-0000-4000-8000-000000000001' },
        ]);
      },
    });
    await assert.rejects(
      provisioner.remove(scope, async () => {
        stopped = true;
      }),
    );
    assert.equal(stopped, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

for (const committed of [false, true]) {
  test(`lost provisioning ACK reconciles same private reference without duplicate: committed=${committed}`, async () => {
    const root = await mkdtemp(join(tmpdir(), 'chromium-provision-'));
    let mapping: string | null = null;
    let attempts = 0;
    const createdIds: string[] = [];
    try {
      const registry = new ChromiumAccountProfileRegistry({ root, hostId: 'host-a' });
      const provisioner = new ChromiumProfileProvisioner({
        supabaseUrl: 'https://example.test',
        publishableKey: 'public',
        serviceRoleKey: 'server',
        registry,
        fetch: async (input, options) => {
          if (String(input).includes('marketplace_list_connections'))
            return Response.json({
              connections: [
                { ...scope, marketplace: 'vinted', executionMode: 'cloud', status: 'needs_login' },
              ],
            });
          if (options?.method === 'POST') {
            const profileId = (JSON.parse(String(options.body)) as Record<string, string>)[
              'provider_profile_id'
            ];
            if (!profileId) throw new Error('missing profile');
            attempts++;
            createdIds.push(profileId);
            if (attempts > 1 || committed) mapping = profileId;
            if (attempts === 1) throw new Error('lost ACK');
            return new Response(null, { status: 201 });
          }
          return Response.json(mapping ? [{ provider_profile_id: mapping }] : []);
        },
      });
      if (committed) await provisioner.prepare(scope);
      else await assert.rejects(provisioner.prepare(scope));
      await provisioner.prepare(scope);
      assert.equal(new Set(createdIds).size, 1);
      assert.equal(
        (await registry.find(scope.workspaceId, scope.connectionId))?.profileId,
        mapping,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
}

test('empty DB session list does not permit deletion if orphan process stop is uncertain', async () => {
  const root = await mkdtemp(join(tmpdir(), 'chromium-provision-'));
  let stops = 0;
  try {
    const registry = new ChromiumAccountProfileRegistry({ root, hostId: 'host-a' });
    const profile = await registry.create({
      workspaceId: scope.workspaceId,
      connectionId: scope.connectionId,
    });
    const provisioner = new ChromiumProfileProvisioner({
      supabaseUrl: 'https://example.test',
      publishableKey: 'public',
      serviceRoleKey: 'server',
      registry,
      stopProfile: async () => {
        stops++;
        throw new Error('uncertain');
      },
      fetch: async (input, options) => {
        assert.notEqual(options?.method, 'DELETE');
        const url = String(input);
        if (url.includes('marketplace_list_connections'))
          return Response.json({
            connections: [
              { ...scope, marketplace: 'vinted', executionMode: 'cloud', status: 'paused' },
            ],
          });
        if (url.includes('marketplace_set_paused')) return Response.json({});
        if (url.includes('marketplace_browser_sessions')) return Response.json([]);
        return Response.json([{ provider_profile_id: profile.profileId }]);
      },
    });
    await assert.rejects(provisioner.remove(scope, async () => undefined));
    assert.equal(stops, 1);
    assert.deepEqual(await registry.resolve(profile.profileId), profile);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('local accounts cannot create a Chromium profile or call providers', async () => {
  const root = await mkdtemp(join(tmpdir(), 'chromium-local-reject-'));
  try {
    let requests = 0;
    const registry = new ChromiumAccountProfileRegistry({ root, hostId: 'host-a' });
    const provisioner = new ChromiumProfileProvisioner({
      supabaseUrl: 'https://example.test',
      publishableKey: 'public',
      serviceRoleKey: 'server',
      registry,
      fetch: async (input) => {
        requests++;
        assert.ok(String(input).endsWith('marketplace_list_connections'));
        return Response.json({
          connections: [
            { ...scope, marketplace: 'vinted', status: 'connected', executionMode: 'local' },
          ],
        });
      },
    });
    await assert.rejects(provisioner.prepare(scope));
    assert.equal(requests, 1);
    assert.equal(await registry.find(scope.workspaceId, scope.connectionId), null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('external profile setup refuses unsafe changes and reports incomplete cleanup', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'cloud-profile-guards-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const profileId = 'external-test';
  const setup: PrivateCloudSetup = {
    setup: {
      ...scope,
      setupId: 'setup-a',
      state: 'reserved',
      sessionId: null,
      startState: 'idle',
      waitReason: null,
      version: 1,
      startActionId: null,
    },
    networkId: 'network-a',
    profileId: null,
    previousProfileId: null,
    expiresAt: '2099-01-01T00:00:00Z',
    ipExpiresAt: '2099-01-01T00:00:00Z',
  };
  const events: string[] = [];
  const options = {
    supabaseUrl: 'https://example.test',
    publishableKey: 'public',
    serviceRoleKey: 'server',
    registry: new ChromiumAccountProfileRegistry({ root, hostId: 'host-a' }),
    cloudSetupProvider: 'gologin',
    stopProfile: async () => {
      events.push('stop');
    },
    networks: { resolve: () => ({ kind: 'proxy', server: 'http://proxy.example:8080' }) },
    cloudSetups: {
      readAuthorized: async () => setup,
      step: async (_scope, _id, action) => {
        events.push(action);
        throw new Error('unconfirmed');
      },
      assertNetwork: async () => null,
    },
    legacy: {
      prepare: async () => undefined,
      createWindowsProfileWithProxy: async () => {
        events.push('create');
        return profileId;
      },
      deleteProfileById: async () => {
        events.push('delete');
        throw new Error('private-provider-token');
      },
    },
    fetch: async () => Response.json([]),
  } satisfies ConstructorParameters<typeof ChromiumProfileProvisioner>[0];
  const setupId = setup.setup.setupId;
  await t.test('preserves existing accounts before stopping or unmapping', async () => {
    const provisioner = new ChromiumProfileProvisioner({
      ...options,
      fetch: async () => Response.json([{ provider_profile_id: 'existing-profile' }]),
    });
    await assert.rejects(
      provisioner.prepareCloudSetup(scope, setupId),
      /Bestehende Profilzuordnung/,
    );
    assert.deepEqual(events, []);
  });
  await t.test('rejects HTTPS before touching an existing mapping', async () => {
    const provisioner = new ChromiumProfileProvisioner({
      ...options,
      networks: { resolve: () => ({ kind: 'proxy', server: 'https://proxy.example:8443' }) },
      fetch: async () => Response.json([{ provider_profile_id: 'existing-profile' }]),
    });
    await assert.rejects(provisioner.prepareCloudSetup(scope, setupId), /Proxy-Protokoll/);
    assert.deepEqual(events, []);
  });
  await t.test('refuses cleanup without a provider before detaching', async () => {
    const provisioner = new ChromiumProfileProvisioner({
      ...options,
      legacy: { prepare: async () => undefined },
    });
    await assert.rejects(
      provisioner.cleanupCloudSetup(scope, {
        ...setup,
        profileId,
        setup: { ...setup.setup, state: 'cleanup_pending' },
      }),
      /Profilbereinigung fehlt/,
    );
    assert.deepEqual(events, []);
  });
  await t.test('never deletes a bound profile after an inconsistent acknowledgement', async () => {
    let state = setup;
    const provisioner = new ChromiumProfileProvisioner({
      ...options,
      cloudSetups: {
        ...options.cloudSetups,
        readAuthorized: async () => state,
        step: async () => {
          state = { ...setup, profileId, networkId: 'network-b' };
          throw new Error('unconfirmed');
        },
      },
    });
    await assert.rejects(provisioner.prepareCloudSetup(scope, setupId), /Cloudprofilzuordnung/);
    assert.deepEqual(events.splice(0), ['create']);
  });
  await t.test('reports a failed rollback without exposing provider details', async () => {
    const provisioner = new ChromiumProfileProvisioner(options);
    await assert.rejects(provisioner.prepareCloudSetup(scope, setupId), {
      message: 'Browserprofil konnte nicht bereinigt werden',
    });
    assert.deepEqual(events, ['create', 'bind', 'delete']);
  });
  await t.test('does not archive an existing local profile', async () => {
    const existing = await options.registry.create({ ...scope, networkId: 'other-network' });
    const provisioner = new ChromiumProfileProvisioner(options);
    await assert.rejects(
      provisioner.prepareCloudSetup(scope, setupId),
      /Bestehende Profilzuordnung/,
    );
    assert.equal(
      (await options.registry.find(scope.workspaceId, scope.connectionId))?.profileId,
      existing.profileId,
    );
  });
});

test('cloud setup with gologin provider creates a Windows profile with custom proxy and deletes it on cleanup', async () => {
  const root = await mkdtemp(join(tmpdir(), 'chromium-gologin-setup-'));
  try {
    const registry = new ChromiumAccountProfileRegistry({ root, hostId: 'host-a' });
    const events: string[] = [];
    let mappedProfile: string | null = null;
    const setupId = '37100000-0000-4000-8000-000000000099';
    const gologinProfileId = 'gologin-win-profile-1';
    const setupRecord = (
      state: 'reserved' | 'login' | 'cleanup_pending',
      profileId: string | null,
    ) => ({
      setup: {
        workspaceId: scope.workspaceId,
        connectionId: scope.connectionId,
        setupId,
        state,
        sessionId: null,
        startState: 'idle' as const,
        waitReason: null,
        version: 1,
        startActionId: null,
      },
      networkId: 'iproyal-de-1',
      profileId,
      previousProfileId: null,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      ipExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const provisioner = new ChromiumProfileProvisioner({
      supabaseUrl: 'https://example.test',
      publishableKey: 'public',
      serviceRoleKey: 'server',
      registry,
      cloudSetupProvider: 'gologin',
      stopProfile: async (id) => {
        events.push(`stop:${id}`);
      },
      networks: {
        resolve: () => ({
          kind: 'proxy',
          server: 'http://203.0.113.10:12321',
          username: 'isp-user',
          password: 'isp-password',
        }),
      },
      cloudSetups: {
        readAuthorized: async () => setupRecord('reserved', mappedProfile),
        step: async (_scope, _setupId, action, fields) => {
          events.push(`step:${action}:${fields?.profileId ?? ''}`);
          if (action === 'bind' && fields?.profileId) mappedProfile = fields.profileId;
          if (action === 'detach') mappedProfile = null;
          return setupRecord(action === 'detach' ? 'cleanup_pending' : 'login', mappedProfile);
        },
        assertNetwork: async () =>
          mappedProfile ? { profileId: mappedProfile, networkId: 'iproyal-de-1' } : null,
      },
      legacy: {
        prepare: async () => undefined,
        createWindowsProfileWithProxy: async (connectionId, proxy) => {
          events.push(`create:${connectionId}:${proxy.mode}:${proxy.host}:${proxy.port}`);
          return gologinProfileId;
        },
        deleteProfileById: async (id) => {
          events.push(`delete:${id}`);
        },
      },
      fetch: async (input) => {
        const url = String(input);
        if (url.includes('/rest/v1/marketplace_browser_profiles'))
          return Response.json(mappedProfile ? [{ provider_profile_id: mappedProfile }] : []);
        if (url.includes('/rest/v1/marketplace_browser_sessions')) return Response.json([]);
        throw new Error(`Unexpected URL: ${url}`);
      },
    });

    await provisioner.prepareCloudSetup(scope, setupId);
    assert.equal(mappedProfile, gologinProfileId);
    assert.equal(await registry.find(scope.workspaceId, scope.connectionId), null);

    await provisioner.cleanupCloudSetup(scope, setupRecord('cleanup_pending', gologinProfileId));
    assert.equal(mappedProfile, null);
    assert.deepEqual(events, [
      `create:${scope.connectionId}:http:203.0.113.10:12321`,
      `step:bind:${gologinProfileId}`,
      `stop:${gologinProfileId}`,
      `step:detach:${gologinProfileId}`,
      `delete:${gologinProfileId}`,
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('gologin cloud-setup accounts reopen via legacy provider and remove via cloud cleanup', async () => {
  const root = await mkdtemp(join(tmpdir(), 'flipbase-gologin-cloud-lifecycle-'));
  try {
    const registry = new ChromiumAccountProfileRegistry({ root, hostId: 'pilot-01' });
    const gologinProfileId = '67a1b2c3d4e5f60718293a4b';
    const events: string[] = [];
    const provisioner = new ChromiumProfileProvisioner({
      supabaseUrl: 'https://example.test',
      publishableKey: 'public',
      serviceRoleKey: 'server',
      registry,
      cloudSetupProvider: 'gologin',
      stopProfile: async (id) => {
        events.push(`stop:${id}`);
      },
      cleanupCloudConnection: async (target) => {
        events.push(`cleanup:${target.connectionId}`);
      },
      networks: {
        resolve: () => ({
          kind: 'proxy',
          server: 'http://203.0.113.10:12321',
          username: 'isp-user',
          password: 'isp-password',
        }),
      },
      cloudSetups: {
        readAuthorized: async () => {
          throw new Error('Unexpected readAuthorized');
        },
        step: async () => {
          throw new Error('Unexpected step');
        },
        assertNetwork: async () => ({ profileId: gologinProfileId, networkId: 'iproyal-de-1' }),
      },
      legacy: {
        prepare: async (target) => {
          events.push(`legacy-prepare:${target.connectionId}`);
        },
        remove: async () => {
          events.push('legacy-remove');
        },
      },
      fetch: async (input, init) => {
        const url = String(input);
        if (url.endsWith('/rest/v1/rpc/marketplace_list_connections'))
          return Response.json({
            connections: [
              {
                workspaceId: scope.workspaceId,
                connectionId: scope.connectionId,
                marketplace: 'vinted',
                executionMode: 'cloud',
                status: 'connected',
              },
            ],
          });
        if (url.endsWith('/rest/v1/rpc/marketplace_set_paused')) {
          events.push('pause');
          return Response.json(true);
        }
        if (url.includes('/rest/v1/marketplace_browser_profiles'))
          return Response.json([{ provider_profile_id: gologinProfileId }]);
        if (url.includes('/rest/v1/marketplace_cloud_setups')) return Response.json([{ id: 1 }]);
        if (url.includes('/rest/v1/marketplace_browser_sessions')) return Response.json([]);
        if (url.includes('/rest/v1/marketplace_connections') && init?.method === 'DELETE') {
          events.push('delete-connection');
          return Response.json([{ id: scope.connectionId }]);
        }
        throw new Error(`Unexpected URL: ${url}`);
      },
    });

    await provisioner.prepare(scope);
    await provisioner.remove(scope, async () => {
      events.push('stop-sessions');
    });

    assert.deepEqual(events, [
      `legacy-prepare:${scope.connectionId}`,
      'pause',
      'stop-sessions',
      `stop:${gologinProfileId}`,
      `cleanup:${scope.connectionId}`,
      'delete-connection',
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
