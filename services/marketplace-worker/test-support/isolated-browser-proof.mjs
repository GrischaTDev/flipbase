import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ChromiumBrokerClient } from '../dist/chromium-broker-client.js';

const execute = promisify(execFile);
const profileRoot = '/var/lib/flipbase-marketplace/profiles';
const first = 'chromium_42000000-0000-4000-8000-000000000001';
const second = 'chromium_42000000-0000-4000-8000-000000000002';
const client = await ChromiumBrokerClient.create(profileRoot);
const settings = {
  headless: false,
  locale: 'de-DE',
  viewport: { width: 1280, height: 900 },
  acceptDownloads: false,
  timeout: 60000,
};
async function container(profileId) {
  const { stdout } = await execute('docker', [
    'ps',
    '--quiet',
    '--no-trunc',
    '--filter',
    `label=de.flipbase.chromium.profile=${profileId}`,
  ]);
  const id = stdout.trim();
  assert.match(id, /^[a-f0-9]{64}$/);
  return id;
}
async function inside(id, source) {
  // Das simuliert vollständige Codeausführung im unprivilegierten Sitzungsprozess.
  const { stdout } = await execute('docker', [
    'exec',
    '-i',
    id,
    'node',
    '--input-type=module',
    '-e',
    source,
  ]);
  return stdout.trim();
}
async function start(profileId) {
  const before = performance.now();
  const handle = await client.launch(`${profileRoot}/${profileId}`, settings);
  process.stdout.write(
    `${JSON.stringify({ event: 'startup', milliseconds: Math.round(performance.now() - before) })}\n`,
  );
  return handle;
}
async function stop(handle, profileId) {
  try {
    await handle.close();
  } catch (error) {
    const { stdout } = await execute('docker', [
      'ps',
      '--all',
      '--quiet',
      '--no-trunc',
      '--filter',
      `label=de.flipbase.chromium.profile=${profileId}`,
    ]);
    if (stdout.trim()) {
      const { stdout: metadata } = await execute('docker', ['inspect', stdout.trim()]);
      const state = JSON.parse(metadata)[0].State;
      process.stdout.write(
        `${JSON.stringify({ event: 'unconfirmed_stop', profileId, status: state.Status, exitCode: state.ExitCode, running: state.Running, oomKilled: state.OOMKilled })}\n`,
      );
    }
    throw error;
  }
}
const handle = await start(first);
const id = await container(first);
// Ein Sitzungscontainer darf über das Netz keinen Debug-Port freigeben.
const { stdout: inspect } = await execute('docker', ['inspect', id]);
const address = Object.values(JSON.parse(inspect)[0].NetworkSettings.Networks)[0].IPAddress;
await assert.rejects(
  new Promise((resolve, reject) => {
    import('node:net')
      .then(({ connect }) => {
        const socket = connect({ host: address, port: 9222 });
        socket.setTimeout(1500, () => {
          socket.destroy();
          reject(new Error('Debug-Port geschlossen'));
        });
        socket.on('connect', () => {
          socket.destroy();
          resolve();
        });
        socket.on('error', reject);
      })
      .catch(reject);
  }),
);
// Nur in den eigens für diese Prüfung erzeugten Profilen. Der Prüfwert der
// Geräteidentität bleibt im zugehörigen Container und wird nie protokolliert.
const fixtureProfile = `
  import assert from 'node:assert/strict';
  import { access, readFile, readdir, writeFile } from 'node:fs/promises';
  import { createHash } from 'node:crypto';
  for (const path of ['/var/run/docker.sock', '/run/secrets/chromium-broker-token',
      '/var/lib/flipbase-chromium', '/var/lib/flipbase-marketplace'])
    await assert.rejects(access(path));
  assert.equal(Object.keys(process.env).some(key => /SUPABASE|SERVICE_ROLE|BROKER_TOKEN/i.test(key)), false);
  const identity = await readFile('/profile/camoucat-identity.json');
  assert.equal(JSON.parse(identity.toString('utf8')).version, 1);
  const digest = createHash('sha256').update(identity).digest('hex');
  const marker = '/profile/camoucat/flipbase-isolation-fixture';
  const entries = await readdir('/profile/camoucat', { withFileTypes: true });
  assert.ok(entries.some(entry => entry.isFile() && entry.name !== 'flipbase-isolation-fixture'));
`;
await inside(
  id,
  `${fixtureProfile}
    await assert.rejects(access('/profile/../${second}'));
    await writeFile(marker, digest, {mode:0o600, flag:'wx'});
  `,
);
for (let index = 0; index < 3; index++) {
  const before = performance.now();
  await handle.run(async (browser) => {
    assert.equal(await browser.identify(), null);
    const image = await browser.capture();
    assert.deepEqual([...image.subarray(0, 3)], [255, 216, 255]);
  });
  assert.equal(await container(first), id);
  process.stdout.write(
    `${JSON.stringify({ event: 'reused_actions', milliseconds: Math.round(performance.now() - before) })}\n`,
  );
}
const { stdout: stats } = await execute('docker', [
  'stats',
  '--no-stream',
  '--format',
  '{{json .}}',
  id,
]);
process.stdout.write(`${stats.trim()}\n`);
await stop(handle, first);
await assert.rejects(handle.run((browser) => browser.identify()));
assert.deepEqual(await client.inspectProfileProcesses(`${profileRoot}/${first}`), []);
const other = await start(second);
const otherId = await container(second);
assert.notEqual(otherId, id);
await inside(
  otherId,
  `${fixtureProfile}
    await assert.rejects(access('/profile/../${first}'));
    await assert.rejects(access(marker), {code:'ENOENT'});
  `,
);
await stop(other, second);
const resumed = await start(first);
const resumedId = await container(first);
assert.notEqual(resumedId, id);
await inside(
  resumedId,
  `${fixtureProfile}
    assert.ok((await readFile(marker, 'utf8')) === digest, 'Profil oder Camoucat-Identität gewechselt');
  `,
);
await stop(resumed, first);
process.stdout.write(
  'Isolierte Aktionen, Profilpersistenz, frische Kontowechsel und fehlende globale Rechte bestätigt.\n',
);
