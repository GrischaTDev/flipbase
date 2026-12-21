import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { Writable } from 'node:stream';
import { test, type TestContext } from 'node:test';
import type { Browser, BrowserContext } from 'playwright';
import { ChromiumContainerLauncher } from '../src/chromium-container-launcher.ts';
import { CloudBrowserStoppedUncleanlyError } from '../src/cloud-browser-contracts.ts';

const containerId = 'a'.repeat(64);
function fixture(
  exitCode = 0,
  existing = false,
  settings: {
    foreignProfile?: boolean;
    extraMount?: boolean;
    invalidNetwork?: boolean;
    missingAllocationRange?: boolean;
    firewallUnavailable?: boolean;
    removalUnconfirmed?: boolean;
    initiallyExited?: boolean;
    state?: Record<string, unknown>;
    startupFailure?: boolean;
    legacyRuntime?: boolean;
    onStartFailure?: (stage: string, startupStep?: string) => void;
    nativeDesktop?: boolean;
    startupStep?: string;
  } = {},
) {
  const calls: { args: string[]; input?: string }[] = [];
  let removed = !existing;
  let running = !settings.initiallyExited;
  let failNextInspection = false;
  let uncleanStop = false;
  const browser = {
    contexts: () => [context],
    newBrowserCDPSession: async () => ({
      send: async () => {
        running = false;
      },
    }),
  } as unknown as Browser;
  const context = {
    close: async () => undefined,
    browser: () => browser,
  } as unknown as BrowserContext;
  const launcher = new ChromiumContainerLauncher({
    stopResults: {
      read: async () => uncleanStop,
      write: async () => {
        uncleanStop = true;
      },
      clear: async () => {
        uncleanStop = false;
      },
    },
    image: `ghcr.io/grischatdev/flipbase-chromium-session:sha-${'b'.repeat(40)}`,
    profileRoot: '/controller/profiles',
    hostProfileRoot: '/host/profiles',
    hostId: 'pilot-01',
    network: 'flipbase-browser',
    onStartFailure: settings.onStartFailure,
    verifyFirewall: async () => {
      if (settings.firewallUnavailable) throw new Error('Firewall nicht geprüft');
    },
    executeDesktop: settings.nativeDesktop
      ? undefined
      : async (args, input) => {
          calls.push({ args, input });
          return Buffer.alloc(0);
        },
    execute: async (args, input) => {
      calls.push({ args, input });
      if (args[0] === 'image')
        return JSON.stringify([
          {
            Config: {
              Labels: !settings.legacyRuntime
                ? { 'de.flipbase.chromium.runtime': 'isolated-actions-v1' }
                : {},
            },
          },
        ]);
      if (args[0] === 'network')
        return JSON.stringify([
          {
            Name: 'flipbase-browser',
            Driver: 'bridge',
            EnableIPv6: false,
            Options: { 'com.docker.network.bridge.name': 'br-flipbase' },
            Labels: {
              'de.flipbase.chromium.network-policy': settings.invalidNetwork ? 'foreign' : 'v1',
            },
            IPAM: {
              Config: [
                {
                  Subnet: '172.30.88.0/24',
                  Gateway: '172.30.88.1',
                  ...(settings.missingAllocationRange ? {} : { IPRange: '172.30.88.128/25' }),
                },
              ],
            },
          },
        ]);
      if (args[0] === 'create') {
        removed = false;
        running = true;
        return containerId;
      }
      if (args[0] === 'ps') return removed ? '' : containerId;
      if (args[0] === 'inspect') {
        if (failNextInspection) {
          failNextInspection = false;
          throw new Error('Docker nicht erreichbar');
        }
        return JSON.stringify([
          {
            Id: containerId,
            Config: {
              Labels: {
                ...(!settings.legacyRuntime
                  ? { 'de.flipbase.chromium.runtime': 'isolated-actions-v1' }
                  : {}),
                'de.flipbase.chromium.role': 'session',
                'de.flipbase.chromium.host': 'pilot-01',
                'de.flipbase.chromium.profile': settings.foreignProfile
                  ? 'other-account'
                  : 'account-1',
              },
            },
            Mounts: [
              { Source: '/host/profiles/account-1', Destination: '/profile', RW: true },
              ...(settings.extraMount
                ? [
                    {
                      Source: '/var/run/docker.sock',
                      Destination: '/var/run/docker.sock',
                      RW: true,
                    },
                  ]
                : []),
            ],
            State: {
              Status: running ? 'running' : 'exited',
              Running: running,
              Paused: false,
              Dead: false,
              Restarting: false,
              Pid: running ? 100 : 0,
              OOMKilled: false,
              ExitCode: exitCode,
              ...settings.state,
            },
            NetworkSettings: { Networks: { 'flipbase-browser': { IPAddress: '172.30.88.128' } } },
          },
        ]);
      }
      if (args[0] === 'stop') {
        running = false;
        return containerId;
      }
      if (args[0] === 'exec' && args.includes('/tmp/startup-step'))
        return settings.startupStep ?? '';
      if (args[0] === 'exec' && settings.startupFailure) running = false;
      if (args[0] === 'exec' && args.includes('/app/runtime/session-command.ts')) {
        if (settings.startupFailure) throw new Error('Startup failed');
        return JSON.stringify({ ready: true });
      }
      if (args[0] === 'rm') {
        removed = !settings.removalUnconfirmed;
        return containerId;
      }
      return '';
    },
  });
  return {
    launcher,
    calls,
    context,
    failInspection: () => {
      failNextInspection = true;
    },
  };
}

function breakDockerInput(t: TestContext): { completed: () => boolean } {
  let completed = false;
  let failNext = true;
  const replacement = ((
    _command: string,
    _arguments: string[],
    options: { encoding?: string },
    callback: (error: Error | null, stdout: string | Buffer) => void,
  ) => {
    const stdin = new Writable({
      write(_chunk, _encoding, finish) {
        if (failNext) {
          failNext = false;
          finish(Object.assign(new Error('private-input-and-provider-error'), { code: 'EPIPE' }));
        } else {
          finish();
        }
      },
    });
    setImmediate(() => {
      completed = true;
      // Auch ein erfolgreicher Prozessabschluss darf den Eingabefehler nicht verdecken.
      callback(null, options.encoding === 'buffer' ? Buffer.alloc(0) : '');
    });
    return { stdin };
  }) as typeof childProcess.execFile;
  t.mock.method(childProcess, 'execFile', replacement);
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  return { completed: () => completed };
}

test('a broken Docker input rejects the operation without crashing or confirming cleanup', async (t) => {
  const child = breakDockerInput(t);
  const launcher = new ChromiumContainerLauncher({
    image: `ghcr.io/grischatdev/flipbase-chromium-session:sha-${'b'.repeat(40)}`,
    profileRoot: '/controller/profiles',
    hostProfileRoot: '/host/profiles',
    hostId: 'pilot-01',
    network: 'flipbase-browser',
  });
  await assert.rejects(launcher.inspectProfileProcesses('/controller/profiles/account-1'), {
    message: 'Docker-Sitzungsoperation fehlgeschlagen',
  });
  assert.equal(child.completed(), true);
  assert.deepEqual(await launcher.inspectProfileProcesses('/controller/profiles/account-1'), []);
});

test('a broken desktop input rejects only that action and hides private pipe errors', async (t) => {
  const { launcher } = fixture(0, false, { nativeDesktop: true });
  await launcher.launch('/controller/profiles/account-1');
  const child = breakDockerInput(t);
  await assert.rejects(launcher.desktop('/controller/profiles/account-1').type('private-input'), {
    message: 'Browserbedienung fehlgeschlagen',
  });
  assert.equal(child.completed(), true);
  await launcher.desktop('/controller/profiles/account-1').type('next-input');
});

test('reports rejected firewall verification without creating a browser container', async () => {
  const failures: string[] = [];
  const { launcher, calls } = fixture(0, false, {
    firewallUnavailable: true,
    onStartFailure: (stage) => failures.push(stage),
  });
  await assert.rejects(launcher.launch('/controller/profiles/account-1'), /Firewall/);
  assert.deepEqual(failures, ['network_verification']);
  assert.equal(
    calls.some((call) => call.args[0] === 'create'),
    false,
  );
});

test('reports failed browser readiness while preserving confirmed container cleanup', async () => {
  const failures: string[] = [];
  const { launcher, calls } = fixture(78, false, {
    startupFailure: true,
    onStartFailure: (stage) => failures.push(stage),
  });
  await assert.rejects(launcher.launch('/controller/profiles/account-1'), /Containerstart/);
  assert.deepEqual(failures, ['browser_readiness']);
  assert.ok(calls.some((call) => call.args[0] === 'rm'));
  assert.deepEqual(await launcher.inspectProfileProcesses('/controller/profiles/account-1'), []);
});

test('reports the last reached startup step of a browser that never became ready', async () => {
  const failures: unknown[][] = [];
  const { launcher } = fixture(78, false, {
    startupFailure: true,
    startupStep: 'chrome\n',
    onStartFailure: (...fields) => failures.push(fields),
  });
  await assert.rejects(launcher.launch('/controller/profiles/account-1'), /Containerstart/);
  assert.deepEqual(failures, [['browser_readiness', 'chrome']]);
});

test('reports only known startup steps from the browser container', async () => {
  const failures: unknown[][] = [];
  const { launcher } = fixture(78, false, {
    startupFailure: true,
    startupStep: 'private-proxy-password',
    onStartFailure: (...fields) => failures.push(fields),
  });
  await assert.rejects(launcher.launch('/controller/profiles/account-1'), /Containerstart/);
  assert.deepEqual(failures, [['browser_readiness', 'unknown']]);
});

test('reports incompatible runtime images before creating a browser container', async () => {
  const failures: string[] = [];
  const { launcher, calls } = fixture(0, false, {
    legacyRuntime: true,
    onStartFailure: (stage) => failures.push(stage),
  });
  await assert.rejects(launcher.launch('/controller/profiles/account-1'), /Browserimage/);
  assert.deepEqual(failures, ['image_verification']);
  assert.equal(
    calls.some((call) => call.args[0] === 'create'),
    false,
  );
});

test('a failed diagnostic observer cannot replace cleanup or the original startup error', async () => {
  const { launcher, calls } = fixture(78, false, {
    startupFailure: true,
    onStartFailure: () => {
      throw new Error('private diagnostic failure');
    },
  });
  await assert.rejects(launcher.launch('/controller/profiles/account-1'), /Containerstart/);
  assert.ok(calls.some((call) => call.args[0] === 'rm'));
  assert.deepEqual(await launcher.inspectProfileProcesses('/controller/profiles/account-1'), []);
});

test('successful browser startup does not report a failure', async () => {
  const failures: string[] = [];
  const { launcher } = fixture(0, false, {
    onStartFailure: (stage) => failures.push(stage),
  });
  await launcher.launch('/controller/profiles/account-1');
  await launcher.recover('account-1');
  assert.deepEqual(failures, []);
});

test('creates only a private constrained session and sends secrets through stdin', async () => {
  const { launcher, calls } = fixture();
  await launcher.launch('/controller/profiles/account-1', {
    chromiumSandbox: true,
    proxy: {
      server: 'http://example.invalid:8080',
      username: 'private-user',
      password: 'private-password',
    },
  });
  const creation = calls.find((call) => call.args[0] === 'create');
  assert.ok(creation);
  assert.ok(creation.args.includes('--read-only'));
  assert.ok(creation.args.includes('--cap-drop=ALL'));
  assert.ok(creation.args.includes('--user=1000:1000'));
  assert.equal(
    creation.args.some(
      (argument) =>
        argument.includes('private-password') ||
        argument.includes('docker.sock') ||
        argument.startsWith('--publish'),
    ),
    false,
  );
  assert.ok(calls.some((call) => call.input?.includes('private-password')));
  await launcher.recover('account-1');
  assert.deepEqual(await launcher.inspectProfileProcesses('/controller/profiles/account-1'), []);
});

test('native desktop input stays in the verified profile container and stops after closure', async () => {
  const { launcher, calls } = fixture();
  await launcher.launch('/controller/profiles/account-1');
  const desktop = launcher.desktop('/controller/profiles/account-1');
  await desktop.type('fixture-private-password');
  const input = calls.find((call) => call.args.includes('xdotool'));
  assert.ok(input?.args.includes(containerId));
  assert.equal(input?.input, 'fixture-private-password');
  assert.equal(
    input?.args.some((argument) => argument.includes('fixture-private-password')),
    false,
  );
  await launcher.recover('account-1');
  await assert.rejects(desktop.type('fixture-private-password'));
});

test('rejects a legacy browser image before connecting its runtime', async () => {
  const { launcher } = fixture(0, false, { legacyRuntime: true });
  await assert.rejects(launcher.launch('/controller/profiles/account-1'));
});

test('a proven stopped browser with exit 75 releases capacity and reports its unclean profile', async () => {
  const { launcher, calls } = fixture(75, true, { initiallyExited: true });
  await assert.rejects(launcher.recover('account-1'), CloudBrowserStoppedUncleanlyError);
  assert.ok(calls.some((call) => call.args[0] === 'rm'));
  assert.deepEqual(await launcher.inspectProfileProcesses('/controller/profiles/account-1'), []);
  await assert.rejects(launcher.recover('account-1'), CloudBrowserStoppedUncleanlyError);
});

test('browser allocation must leave the controller address outside its dynamic pool', async () => {
  const { launcher, calls } = fixture(0, false, { missingAllocationRange: true });
  await assert.rejects(launcher.launch('/controller/profiles/account-1'), /Sitzungsnetz/);
  assert.equal(
    calls.some((call) => call.args[0] === 'create'),
    false,
  );
});

test('a forced but proven stopped container releases capacity without claiming a clean profile', async () => {
  const { launcher, calls } = fixture(137);
  await launcher.launch('/controller/profiles/account-1', {
    chromiumSandbox: true,
  });
  await assert.rejects(() => launcher.recover('account-1'), CloudBrowserStoppedUncleanlyError);
  assert.ok(calls.some((call) => call.args[0] === 'rm'));
  assert.deepEqual(await launcher.inspectProfileProcesses('/controller/profiles/account-1'), []);
});

test('out of memory and unexpected exit codes affect only the stopped profile', async () => {
  for (const [exitCode, state] of [
    [143, {}],
    [255, {}],
    [137, { OOMKilled: true }],
  ] as const) {
    const { launcher } = fixture(exitCode, true, { initiallyExited: true, state });
    await assert.rejects(launcher.recover('account-1'), CloudBrowserStoppedUncleanlyError);
    assert.deepEqual(await launcher.inspectProfileProcesses('/controller/profiles/account-1'), []);
  }
});

test('rejects escaping profile paths and unsupported launch flags before Docker mutation', async () => {
  const { launcher, calls } = fixture();
  await assert.rejects(() => launcher.launch('/controller/profiles/../other', {}), /Profil/);
  await assert.rejects(
    () => launcher.launch('/controller/profiles/account-1', { args: ['--no-sandbox'] }),
    /option/,
  );
  assert.equal(
    calls.some((call) => call.args[0] === 'create'),
    false,
  );
});

test('recovers only matching labelled containers and confirms removal', async () => {
  const { launcher, calls } = fixture(0, true);
  await launcher.recover('account-1');
  assert.ok(calls.some((call) => call.args[0] === 'stop'));
  assert.deepEqual(await launcher.inspectProfileProcesses('/controller/profiles/account-1'), []);
});

test('rejects missing current firewall and a foreign Docker network before creating a browser', async () => {
  for (const settings of [{ firewallUnavailable: true }, { invalidNetwork: true }]) {
    const { launcher, calls } = fixture(0, false, settings);
    await assert.rejects(() => launcher.launch('/controller/profiles/account-1', {}));
    assert.equal(
      calls.some((call) => call.args[0] === 'create'),
      false,
    );
  }
});

test('does not stop foreign profiles or sessions with additional mounts', async () => {
  for (const settings of [{ foreignProfile: true }, { extraMount: true }]) {
    const { launcher, calls } = fixture(0, true, settings);
    await assert.rejects(() => launcher.recover('account-1'));
    assert.equal(
      calls.some((call) => call.args[0] === 'stop' || call.args[0] === 'rm'),
      false,
    );
  }
});

test('a successful removal command alone does not release the profile', async () => {
  const { launcher } = fixture(0, true, { removalUnconfirmed: true });
  await assert.rejects(() => launcher.recover('account-1'));
  assert.deepEqual(await launcher.inspectProfileProcesses('/controller/profiles/account-1'), [1]);
});

test('a failed close can be retried after Docker becomes inspectable', async () => {
  const { launcher, failInspection } = fixture();
  await launcher.launch('/controller/profiles/account-1', {});
  failInspection();
  await assert.rejects(() => launcher.recover('account-1'));
  await launcher.recover('account-1');
  assert.deepEqual(await launcher.inspectProfileProcesses('/controller/profiles/account-1'), []);
});

test('accepts production launch options but keeps the container environment fixed', async () => {
  const { launcher, calls } = fixture();
  await launcher.launch('/controller/profiles/account-1', {
    headless: false,
    chromiumSandbox: true,
    acceptDownloads: false,
    timeout: 60_000,
    args: ['--disable-dev-shm-usage'],
    locale: 'de-DE',
    viewport: { width: 1280, height: 900 },
    env: {
      PATH: '/private-controller/path',
      HOME: '/private-controller/home',
      LANG: 'de_DE.UTF-8',
      TZ: 'Europe/Berlin',
      DISPLAY: ':99',
      SYSTEMROOT: 'C:\\Windows',
    },
  });

  const creation = calls.find((call) => call.args[0] === 'create');
  assert.ok(creation);
  assert.equal(
    creation.args.some((argument) => argument.includes('/private-controller')),
    false,
  );
  assert.equal(
    calls.some((call) => call.input?.includes('/private-controller')),
    false,
  );
  await launcher.recover('account-1');
});

test('recovers a confirmed clean startup failure and allows the same profile to reopen', async () => {
  const { launcher, calls } = fixture(78, true, { initiallyExited: true });
  await launcher.recover('account-1');
  assert.equal(
    calls.some((call) => call.args[0] === 'stop'),
    false,
  );
  assert.deepEqual(await launcher.inspectProfileProcesses('/controller/profiles/account-1'), []);
  await launcher.launch('/controller/profiles/account-1');
});

test('recovers a stopped runtime failure without restarting its container', async () => {
  const { launcher, calls } = fixture(1, true, { initiallyExited: true });
  await launcher.recover('account-1');
  assert.equal(
    calls.some((call) => call.args[0] === 'stop'),
    false,
  );
  assert.ok(calls.some((call) => call.args[0] === 'rm'));
  assert.deepEqual(await launcher.inspectProfileProcesses('/controller/profiles/account-1'), []);
});

test('confirms a runtime failure during close before releasing its profile', async () => {
  const { launcher } = fixture(1);
  await launcher.launch('/controller/profiles/account-1');
  await launcher.recover('account-1');
  assert.deepEqual(await launcher.inspectProfileProcesses('/controller/profiles/account-1'), []);
});

test('keeps unknown failures and unproven exits quarantined', async () => {
  for (const [exitCode, state] of [
    [1, { Status: 'dead' }],
    [1, { Running: true }],
    [1, { Dead: true }],
    [1, { Restarting: true }],
    [1, { Pid: 100 }],
    [1, { Paused: true }],
    [1, { Paused: null }],
    [1, { ExitCode: '1' }],
    [1, { ExitCode: -1 }],
    [1, { ExitCode: 256 }],
    [1, { ExitCode: 1.5 }],
    [1, { ExitCode: null }],
    [0, { Pid: 100 }],
    [0, { Restarting: true }],
    [78, { Status: 'dead' }],
    [78, { Status: 'created' }],
    [78, { Status: null }],
    [78, { Running: null }],
    [78, { Running: true }],
    [78, { Paused: null }],
    [78, { Dead: true }],
    [78, { Dead: null }],
    [78, { Restarting: true }],
    [78, { Restarting: null }],
    [78, { Pid: 100 }],
    [78, { Pid: null }],
    [78, { OOMKilled: null }],
    [78, { ExitCode: '78' }],
  ] as [number, Record<string, unknown>][]) {
    const { launcher, calls } = fixture(exitCode, true, { initiallyExited: true, state });
    await assert.rejects(() => launcher.recover('account-1'));
    assert.equal(
      calls.some((call) => call.args[0] === 'rm'),
      false,
    );
    assert.deepEqual(await launcher.inspectProfileProcesses('/controller/profiles/account-1'), [1]);
  }
});

test('does not release a clean startup failure until removal is confirmed', async () => {
  const { launcher } = fixture(78, true, {
    initiallyExited: true,
    removalUnconfirmed: true,
  });
  await assert.rejects(() => launcher.recover('account-1'));
  assert.deepEqual(await launcher.inspectProfileProcesses('/controller/profiles/account-1'), [1]);
});

test('keeps a stopped runtime failure reserved until removal is confirmed', async () => {
  const { launcher } = fixture(1, true, {
    initiallyExited: true,
    removalUnconfirmed: true,
  });
  await assert.rejects(() => launcher.recover('account-1'));
  assert.deepEqual(await launcher.inspectProfileProcesses('/controller/profiles/account-1'), [1]);
});

test('recognizes a confirmed startup failure before the connection deadline', async () => {
  const { launcher, calls } = fixture(78, false, { startupFailure: true });
  await assert.rejects(
    () => launcher.launch('/controller/profiles/account-1'),
    /Chromium-Containerstart fehlgeschlagen/,
  );
  assert.equal(
    calls.some((call) => call.args[0] === 'stop'),
    false,
  );
  assert.ok(calls.some((call) => call.args[0] === 'rm'));
  assert.deepEqual(await launcher.inspectProfileProcesses('/controller/profiles/account-1'), []);
});
