import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import ts from 'typescript';

const executeFile = promisify(execFile);
const root = fileURLToPath(new URL('..', import.meta.url));

/** Echte Supabase-Clients und Playwright-Fixtures, ausschließlich mit lokalem HTTP-Gegenüber. */
async function sessionHarness(
  context,
  { loginFailure = false, sessionSeconds = 900, invalidExpiry = false, setupFailure } = {},
) {
  const directory = await mkdtemp(join(tmpdir(), 'flipbase-session-contract-'));
  const logins = [];
  const workspaceTokens = new Map();
  const workerTokens = new Map();
  const waitingWorkers = [];
  const accounts = new Map();
  const sessions = new Map();
  const shopActivations = new Set();
  let adminToken;
  const reply = (response, status, data) => {
    response.writeHead(status, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(data));
  };
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined;
    const accessToken = request.headers.authorization?.replace(/^Bearer /u, '');
    if (url.pathname === '/auth/v1/admin/users') {
      if (
        !body.email.endsWith('@flipbase.local') ||
        body.email_confirm !== true ||
        !body.password ||
        accounts.has(body.email) ||
        !accessToken ||
        accessToken === 'local-contract-key'
      )
        return reply(response, 400, { msg: 'Ungültiges lokales Testkonto.' });
      adminToken ??= accessToken;
      const user = { id: randomUUID(), email: body.email, aud: 'authenticated' };
      accounts.set(user.email, {
        user,
        password: body.password,
        workspaceId: randomUUID(),
        prepared: false,
      });
      return reply(response, 200, user);
    }
    if (url.pathname === '/rest/v1/workspace_members') {
      const account = [...accounts.values()].find(
        ({ user }) => url.searchParams.get('user_id') === 'eq.' + user.id,
      );
      if (
        !account ||
        accessToken !== adminToken ||
        url.searchParams.get('select') !== 'workspace_id,role'
      )
        return reply(response, 403, { message: 'Keine eindeutige Testzuordnung.' });
      return reply(response, 200, {
        workspace_id: account.workspaceId,
        role: accounts.size > 1 && setupFailure === 'role' ? 'member' : 'owner',
      });
    }
    if (url.pathname === '/rest/v1/workspaces') {
      const account = [...accounts.values()].find(
        ({ workspaceId }) => url.searchParams.get('id') === 'eq.' + workspaceId,
      );
      if (
        !account ||
        accessToken !== adminToken ||
        request.method !== 'PATCH' ||
        !body.setup_completed_at
      )
        return reply(response, 403, { message: 'Ungültige Kontoeinrichtung.' });
      account.prepared = true;
      return reply(response, 200, {
        id: accounts.size > 1 && setupFailure === 'setup' ? randomUUID() : account.workspaceId,
      });
    }
    if (url.pathname === '/auth/v1/token') {
      const account = accounts.get(body.email);
      if (
        url.searchParams.get('grant_type') !== 'password' ||
        accessToken !== 'local-contract-key' ||
        !account?.prepared ||
        body.password !== account.password
      )
        return reply(response, 400, { msg: 'Unerwartete Anmeldung oder Refresh-Anfrage.' });
      if (loginFailure && logins.length > 0)
        return reply(response, 400, { msg: 'Anmeldung absichtlich abgelehnt.' });
      const now = Math.floor(Date.now() / 1000);
      const user =
        logins.length && setupFailure === 'identity'
          ? accounts.values().next().value.user
          : account.user;
      const payload = Buffer.from(
        JSON.stringify({ sub: user.id, aud: 'authenticated', iat: now, exp: now + 900 }),
      ).toString('base64url');
      const token = `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${payload}.${randomUUID()}`;
      logins.push(token);
      sessions.set(token, account);
      return reply(response, 200, {
        access_token: token,
        refresh_token: randomUUID(),
        token_type: 'bearer',
        expires_in: logins.length === 1 ? 900 : sessionSeconds,
        ...(logins.length > 1 && invalidExpiry ? { expires_at: 'invalid' } : {}),
        user,
      });
    }
    const active = sessions.get(accessToken);
    if (url.pathname === '/auth/v1/user') {
      if (!active) return reply(response, 401, { msg: 'Unbekannte Sitzung.' });
      return reply(response, 200, active.user);
    }
    if (url.pathname === '/rest/v1/rpc/set_workspace_shop_enabled') {
      if (
        !active ||
        active.workspaceId !== body.p_workspace_id ||
        body.p_enabled !== true ||
        body.p_expected_version !== 0
      )
        return reply(response, 403, { message: 'Fremde Kontositzung oder falscher Shop-Stand.' });
      shopActivations.add(active.workspaceId);
      return reply(response, 200, {
        workspace_id: body.p_workspace_id,
        shop_enabled: body.p_enabled,
        shop_entitled: true,
        shop_version: 1,
      });
    }
    if (url.pathname === '/rest/v1/suppliers') {
      if (!active || active.workspaceId !== body.workspace_id)
        return reply(response, 403, { message: 'Fremdes Testkonto.' });
      workspaceTokens.set(active.workspaceId, accessToken);
      return reply(response, 201, null);
    }
    if (url.pathname.startsWith('/fixture/workspace/'))
      return reply(response, 200, {
        accessToken: workspaceTokens.get(url.pathname.split('/').at(-1)),
      });
    if (url.pathname === '/fixture/workers') {
      workerTokens.set(body.worker, body.accessToken);
      waitingWorkers.push(response);
      if (workerTokens.size === 2)
        for (const waiting of waitingWorkers.splice(0)) reply(waiting, 200, {});
      return;
    }
    return reply(response, 404, { msg: 'Unbekannter Fixture-Endpunkt.' });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  context.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${server.address().port}`;

  for (const path of [
    'playwright.config.ts',
    'e2e/global-setup.ts',
    'e2e/support/fixtures.ts',
    'e2e/support/test-account.ts',
    'e2e/support/local-supabase.ts',
  ]) {
    const target = join(directory, path.replace(/\.ts$/u, '.js'));
    await mkdir(dirname(target), { recursive: true });
    const source = await readFile(join(root, path), 'utf8');
    await writeFile(
      target,
      ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      }).outputText,
    );
  }
  await mkdir(join(directory, 'src/environments'), { recursive: true });
  await writeFile(
    join(directory, 'src/environments/environment.development.js'),
    `exports.environment = ${JSON.stringify({ supabaseUrl: url, supabaseAnonKey: 'local-contract-key' })};`,
  );
  await symlink(join(root, 'node_modules'), join(directory, 'node_modules'), 'junction');
  await mkdir(join(directory, 'e2e/contracts'), { recursive: true });
  await writeFile(
    join(directory, 'contract.config.js'),
    `const base = require('./playwright.config.js').default;
module.exports = {
  ...base, testDir: './e2e/contracts', testMatch: '*.spec.js', webServer: undefined,
  globalSetup: './e2e/global-setup.js', fullyParallel: false, workers: 2,
  retries: 0, reporter: 'json', timeout: 15000,
};`,
  );
  await writeFile(
    join(directory, 'e2e/contracts/fixture.js'),
    `const { readFileSync } = require('node:fs');
const { test: base, expect } = require('../support/fixtures');
const { AUTH_STORAGE_KEY } = require('../support/test-account');
const test = base.extend({
  page: async ({ storageState }, use) => {
    // Der Zustand wird wie beim Context-Aufbau vor dem Seitenaufruf kopiert.
    const state = typeof storageState === 'string'
      ? JSON.parse(readFileSync(storageState, 'utf8')) : structuredClone(storageState);
    await use({ state });
  },
});
function session(page) {
  return JSON.parse(page.state.origins[0].localStorage.find(item => item.name === AUTH_STORAGE_KEY).value);
}
async function coherent(page, workspace) {
  const observed = await fetch(${JSON.stringify(url)} + '/fixture/workspace/' + workspace.id).then(r => r.json());
  expect(observed.accessToken).toBe(session(page).access_token);
  const identity = await workspace.client.auth.getUser();
  expect(identity.error).toBeNull();
  expect(identity.data.user.id).toBe(session(page).user.id);
  expect(page.state.origins[0].localStorage.map(entry => entry.name)).toEqual([AUTH_STORAGE_KEY]);
}
async function workerReady(page, worker) {
  await fetch(${JSON.stringify(url)} + '/fixture/workers', {
    method: 'POST', body: JSON.stringify({ worker, accessToken: session(page).access_token }),
  });
}
module.exports = { test, expect, session, coherent, workerReady };`,
  );
  return {
    directory,
    accounts,
    shopActivations,
    logins,
    workspaceTokens,
    workerTokens,
    async run() {
      const env = { ...process.env };
      for (const key of [
        'PLAYWRIGHT_JSON_OUTPUT_FILE',
        'PLAYWRIGHT_JSON_OUTPUT_NAME',
        'PLAYWRIGHT_JSON_OUTPUT_DIR',
      ])
        delete env[key];
      try {
        const { stdout } = await executeFile(
          process.execPath,
          [
            join(root, 'node_modules/@playwright/test/cli.js'),
            'test',
            '--config=contract.config.js',
          ],
          { cwd: directory, env, timeout: 45000, maxBuffer: 2 * 1024 * 1024 },
        );
        return { exitCode: 0, report: JSON.parse(stdout) };
      } catch (error) {
        if (!error.stdout) throw error;
        return { exitCode: error.code, report: JSON.parse(error.stdout) };
      }
    },
  };
}

test('trennt Testkonten und Sitzungen sowohl im selben als auch in parallelen Workern', async (context) => {
  const harness = await sessionHarness(context);
  await writeFile(
    join(harness.directory, 'e2e/contracts/lifetime.spec.js'),
    `const { test, expect, session, coherent, workerReady } = require('./fixture');
const originalNow = Date.now;
let firstAccount, firstId, renewedToken;
test.afterAll(() => { Date.now = originalNow; });
test('Browserzustand und Testkonto beginnen mit derselben Sitzung', async ({ page, workspace }, info) => {
  await coherent(page, workspace);
  await workerReady(page, info.workerIndex);
  firstAccount = session(page);
  firstId = workspace.id;
  const boundary = session(page).expires_at - 120;
  Date.now = () => boundary * 1000;
});
test('auch bei gültiger Sitzung erhält der nächste Fall ein eigenes Konto', async ({ page, workspace }) => {
  await coherent(page, workspace);
  expect(workspace.id).not.toBe(firstId);
  expect(session(page).access_token).not.toBe(firstAccount.access_token);
  expect(session(page).user.id).not.toBe(firstAccount.user.id);
  const foreign = await workspace.client.from('suppliers').insert({workspace_id: firstId});
  expect(foreign.status).toBe(403);
  const nearExpiry = session(page).expires_at - 119;
  Date.now = () => nearExpiry * 1000;
});
test('unter 120 Sekunden kommt vor dem nächsten Context eine neue Sitzung', async ({ page, workspace }) => {
  await coherent(page, workspace);
  renewedToken = session(page).access_token;
  expect(renewedToken).not.toBe(firstAccount.access_token);
  expect(session(page).expires_at - Math.floor(Date.now() / 1000)).toBeGreaterThanOrEqual(120);
  const expired = session(page).expires_at + 1;
  Date.now = () => expired * 1000;
});
test('auch eine vollständig abgelaufene Sitzung wird regulär neu angemeldet', async ({ page, workspace }) => {
  await coherent(page, workspace);
  expect(session(page).access_token).not.toBe(renewedToken);
});
test.describe('bewusst anonymer Context', () => {
  test.use({ storageState: { cookies: [], origins: [] }, shopEnabled: false });
  test('behält den leeren Zustand', async ({ page }) => {
    expect(page.state).toEqual({ cookies: [], origins: [] });
  });
});
test.describe('eigener Contextzustand', () => {
  const ownState = { cookies: [], origins: [{ origin: 'http://127.0.0.1:4200', localStorage: [{ name: 'own-session', value: 'owned' }] }] };
  test.use({ storageState: ownState });
  test('behält seine eigene Sitzung', async ({ page }) => { expect(page.state).toEqual(ownState); });
});`,
  );
  await writeFile(
    join(harness.directory, 'e2e/contracts/parallel.spec.js'),
    `const { test, coherent, workerReady } = require('./fixture');
test('zweiter Worker erhält ein unabhängiges Konto', async ({ page, workspace }, info) => {
  await coherent(page, workspace);
  await workerReady(page, info.workerIndex);
});`,
  );
  const { exitCode, report } = await harness.run();
  assert.equal(exitCode, 0, JSON.stringify(report.errors?.length ? report.errors : report.suites));
  assert.equal(report.stats.expected, 7);
  assert.equal(report.stats.unexpected, 0);
  assert.equal(harness.logins.length, 8, 'Eine globale Anmeldung und eine je Testfall.');
  assert.equal(harness.accounts.size, 8);
  assert.equal(harness.workspaceTokens.size, 7);
  assert.equal(new Set(harness.workspaceTokens.values()).size, 7);
  assert.equal(harness.shopActivations.size, 6, 'Der anonyme Fall aktiviert den Shop nicht.');
  assert.equal(new Set(harness.workerTokens.values()).size, 2);
  for (const token of harness.workerTokens.values()) assert.notEqual(token, harness.logins[0]);
  const originalState = JSON.parse(
    await readFile(join(harness.directory, 'e2e/.auth/session.json'), 'utf8'),
  );
  assert.equal(
    JSON.parse(originalState.origins[0].localStorage[0].value).access_token,
    harness.logins[0],
  );
});

test('genau 120 Sekunden Restgültigkeit reichen für den Seitenaufruf', async (context) => {
  const harness = await sessionHarness(context, { sessionSeconds: 120 });
  await writeFile(
    join(harness.directory, 'e2e/contracts/boundary.spec.js'),
    `const { test, expect, session, coherent } = require('./fixture');
const now = Math.floor(Date.now() / 1000);
Date.now = () => now * 1000;
test('Grenzwert', async ({page, workspace}) => {
  await coherent(page, workspace);
  expect(session(page).expires_at - now).toBe(120);
});`,
  );
  const { exitCode, report } = await harness.run();
  assert.equal(exitCode, 0);
  assert.equal(report.stats.expected, 1);
});

test('fehlende Inhaberschaft, fehlerhafte Einrichtung oder ungültige Sitzung stoppen vor den Fachaktionen', async (context) => {
  for (const [options, expectedMessage] of [
    [{ loginFailure: true }, /Anmeldung absichtlich abgelehnt/u],
    [{ sessionSeconds: 60 }, /120 Sekunden/u],
    [{ sessionSeconds: 119 }, /120 Sekunden/u],
    [{ invalidExpiry: true }, /Ablaufdatum/u],
    [{ setupFailure: 'role' }, /Inhaberschaft/u],
    [{ setupFailure: 'setup' }, /vorbereitet/u],
    [{ setupFailure: 'identity' }, /Testsitzung gehört nicht/u],
  ]) {
    const harness = await sessionHarness(context, options);
    await writeFile(
      join(harness.directory, 'e2e/contracts/rejected.spec.js'),
      `const { test } = require('./fixture');
const now = Math.floor(Date.now() / 1000);
Date.now = () => now * 1000;
test('darf keine unbrauchbare Sitzung einsetzen', async ({ workspace }) => {});`,
    );
    const { exitCode, report } = await harness.run();
    assert.equal(exitCode, 1);
    assert.equal(report.stats.unexpected, 1);
    assert.equal(harness.workspaceTokens.size, 0);
    assert.equal(harness.shopActivations.size, 0);
    const error = report.suites[0].specs[0].tests[0].results[0].error.message;
    assert.match(error, expectedMessage);
  }
});
