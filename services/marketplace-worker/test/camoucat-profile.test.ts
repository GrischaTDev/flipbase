import assert from 'node:assert/strict';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { prepareCamoucatProfileDirectory } from '../runtime/camoucat-session.ts';
import type { ChromiumContainerLauncher } from '../src/chromium-container-launcher.ts';
import { ChromiumProfileStore } from '../src/chromium-profile-store.ts';
import { CloudBrowserStopUncertainError } from '../src/cloud-browser-contracts.ts';

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'flipbase-camoucat-profile-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const profileId = 'chromium_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const directory = join(root, profileId);
  const profile = join(directory, 'camoucat');
  await mkdir(join(directory, 'Default'), { recursive: true, mode: 0o700 });
  return { root, profileId, directory, profile };
}

test('erst die freigegebene Sitzung legt das separate Camoucat-Profil neben dem Altbestand an', async (t) => {
  const { chromiumHostOperations } = await import('../src/chromium-host-broker.ts');
  const { root, profileId, directory, profile } = await fixture(t);
  const legacy = join(directory, 'Default', 'sentinel');
  await writeFile(legacy, 'unverändert');
  let running = true;
  const launcher = {
    inspectProfileProcesses: async () => (running ? [101] : []),
    launch: async (path: string) => prepareCamoucatProfileDirectory(join(path, 'camoucat')),
    recover: async () => undefined,
  } as unknown as ChromiumContainerLauncher;
  const operations = chromiumHostOperations(launcher, root);
  await assert.rejects(operations.launch(profileId, {}), CloudBrowserStopUncertainError);
  await assert.rejects(lstat(profile), { code: 'ENOENT' });
  running = false;
  await operations.recover(profileId);
  await operations.launch(profileId, {});
  assert.deepEqual(await readdir(profile), []);
  await writeFile(join(profile, 'sentinel'), 'neu');
  await operations.recover(profileId);
  await operations.launch(profileId, {});
  assert.equal(await readFile(join(profile, 'sentinel'), 'utf8'), 'neu');
  assert.equal(await readFile(legacy, 'utf8'), 'unverändert');
  await operations.recover(profileId);
});

test('ein reserviertes Worker-Profil verhindert einen zweiten Start vor der Profilanlage', async (t) => {
  const { IsolatedChromiumBrowser } = await import('../src/isolated-chromium-browser.ts');
  const { root, profileId, profile } = await fixture(t);
  const profiles = new ChromiumProfileStore({
    root: join(root, 'metadata'),
    inspectProfileProcesses: async () => [],
  });
  const lease = await profiles.acquire(profileId);
  const browser = new IsolatedChromiumBrowser({
    profiles,
    network: { resolve: async () => ({ kind: 'direct' }) },
    launcher: {
      launch: async () => assert.fail('Kein Browserstart für ein gesperrtes Profil'),
      recover: async () => undefined,
    },
  });
  await assert.rejects(browser.open(profileId), /gesperrt/);
  await assert.rejects(lstat(profile), { code: 'ENOENT' });
  await lease.confirmStopped();
});

test(
  'Camoucat akzeptiert nur ein privates Verzeichnis und entfernt ausschließlich alte Lock-Links',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { root, directory, profile } = await fixture(t);
    const alias = join(root, 'alias');
    await symlink(directory, alias);
    await assert.rejects(prepareCamoucatProfileDirectory(join(alias, 'camoucat')));
    await assert.rejects(lstat(profile), { code: 'ENOENT' });
    await symlink(join(directory, 'Default'), profile);
    await assert.rejects(prepareCamoucatProfileDirectory(profile));
    assert.deepEqual(await readdir(join(directory, 'Default')), []);
    await rm(profile);
    await prepareCamoucatProfileDirectory(profile);
    const info = await lstat(profile);
    assert.equal(info.mode & 0o777, 0o700);
    assert.equal(info.uid, process.getuid!());
    const lock = join(profile, 'lock');
    const target = join(root, 'target');
    await writeFile(target, 'erhalten');
    await symlink(target, lock);
    await prepareCamoucatProfileDirectory(profile);
    await assert.rejects(lstat(lock), { code: 'ENOENT' });
    assert.equal(await readFile(target, 'utf8'), 'erhalten');
    await chmod(profile, 0o755);
    await assert.rejects(prepareCamoucatProfileDirectory(profile));
    assert.equal((await lstat(profile)).mode & 0o777, 0o755);
  },
);

test('unbekannte Sperrdateien bleiben auch beim Neustart unangetastet', async (t) => {
  const { profile } = await fixture(t);
  await prepareCamoucatProfileDirectory(profile);
  await writeFile(join(profile, 'lock'), 'behalten');
  await assert.rejects(prepareCamoucatProfileDirectory(profile));
  assert.equal(await readFile(join(profile, 'lock'), 'utf8'), 'behalten');
});
