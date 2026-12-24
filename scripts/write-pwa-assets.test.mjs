import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const script = new URL('./write-pwa-assets.mjs', import.meta.url);
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'flipbase-pwa-'));
  await mkdir(join(root, 'fonts'));
  await mkdir(join(root, 'mock-data'));
  await mkdir(join(root, 'sounds'));
  await writeFile(join(root, 'index.html'), '<html><app-root></app-root></html>');
  await writeFile(join(root, 'main-ABC123.js'), 'main');
  await writeFile(join(root, 'fonts/font.woff2'), 'font');
  await writeFile(join(root, 'mock-data/private.json'), 'private');
  await writeFile(join(root, 'sounds/sale-cash-register.wav'), 'cash-register-a');
  await writeFile(join(root, 'sounds/unlisted.mp3'), 'unlisted audio');
  await writeFile(join(root, 'private.wav'), 'private audio');
  await writeFile(join(root, 'deployment.json'), '{"commit":"release"}');
  await writeFile(
    join(root, 'sw.js'),
    'const BUILD_ID="__PWA_BUILD_ID__"; const INVENTORY_HASH="__PWA_INVENTORY_SHA256__"; const VERSION=__PWA_VERSION_JSON__;',
  );
  await writeFile(
    join(root, 'build-version.json'),
    JSON.stringify({ nummer: '0.42.7', commit: 'abcdef0', stand: '2026-10-18' }),
  );
  return root;
}
function build(root) {
  const result = spawnSync(
    process.execPath,
    [script.pathname.replace(/^\/(\w:)/, '$1'), root, join(root, 'build-version.json')],
    {
      encoding: 'utf8',
    },
  );
  assert.equal(result.status, 0, result.stderr);
}
test('inventory contains all app chunks, content hashes and a baked worker identity; excludes business/deployment data', async () => {
  const root = await fixture();
  try {
    build(root);
    const text = await readFile(join(root, 'pwa-assets.json'), 'utf8');
    const inventory = JSON.parse(text);
    assert.deepEqual(
      inventory.assets.map((asset) => asset.url),
      ['/fonts/font.woff2', '/index.html', '/main-ABC123.js', '/sounds/sale-cash-register.wav'],
    );
    assert.match(inventory.buildId, /^[a-f0-9]{64}$/);
    assert.equal(
      inventory.assets.find((asset) => asset.url === '/main-ABC123.js').sha256,
      createHash('sha256').update('main').digest('hex'),
    );
    assert.equal(
      inventory.assets.find((asset) => asset.url === '/sounds/sale-cash-register.wav').sha256,
      createHash('sha256').update('cash-register-a').digest('hex'),
    );
    const worker = await readFile(join(root, 'sw.js'), 'utf8');
    assert.ok(worker.includes(inventory.buildId));
    assert.ok(worker.includes(createHash('sha256').update(text).digest('hex')));
    assert.equal(worker.includes('__PWA_'), false);
    assert.ok(worker.includes('0.42.7'));
    assert.equal(inventory.versionLabel, '0.42.7');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test('only the neutral client shell goes into the offline cache, all HTML shares its build', async () => {
  const root = await fixture();
  try {
    await rename(join(root, 'index.html'), join(root, 'index.csr.html'));
    for (const name of ['kuendigen', 'widerrufen']) {
      await writeFile(join(root, name + '.html'), `<html><app-root>${name}</app-root></html>`);
    }
    build(root);
    const inventory = JSON.parse(await readFile(join(root, 'pwa-assets.json'), 'utf8'));
    assert.deepEqual(
      inventory.assets.filter(({ url }) => url.endsWith('.html')).map(({ url }) => url),
      ['/index.html'],
    );
    for (const name of ['index', 'kuendigen', 'widerrufen']) {
      assert.equal(
        await readFile(join(root, name + '.html'), 'utf8'),
        `<html data-flipbase-build="${inventory.buildId}"><app-root>${name === 'index' ? '' : name}</app-root></html>`,
      );
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('the client shell opens the API connection before the app starts', async () => {
  const root = await fixture();
  try {
    await writeFile(join(root, 'index.html'), '<html><head></head><app-root></app-root></html>');
    build(root);
    const html = await readFile(join(root, 'index.html'), 'utf8');
    assert.match(html, /<link rel="preconnect" href="https?:\/\/[^/"]+" crossorigin \/><\/head>/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('same input produces same identity; changed chunks, sounds or version produce a new build', async () => {
  const roots = await Promise.all([fixture(), fixture(), fixture(), fixture(), fixture()]);
  try {
    build(roots[0]);
    build(roots[1]);
    const first = JSON.parse(await readFile(join(roots[0], 'pwa-assets.json'), 'utf8')).buildId;
    assert.equal(
      JSON.parse(await readFile(join(roots[1], 'pwa-assets.json'), 'utf8')).buildId,
      first,
    );
    await writeFile(join(roots[2], 'chunk-XYZ987.js'), 'lazy');
    build(roots[2]);
    assert.notEqual(
      JSON.parse(await readFile(join(roots[2], 'pwa-assets.json'), 'utf8')).buildId,
      first,
    );
    await writeFile(join(roots[3], 'build-version.json'), JSON.stringify({ nummer: '0.42.8' }));
    build(roots[3]);
    assert.notEqual(
      JSON.parse(await readFile(join(roots[3], 'pwa-assets.json'), 'utf8')).buildId,
      first,
    );
    await writeFile(join(roots[4], 'sounds/sale-cash-register.wav'), 'cash-register-b');
    build(roots[4]);
    assert.notEqual(
      JSON.parse(await readFile(join(roots[4], 'pwa-assets.json'), 'utf8')).buildId,
      first,
    );
  } finally {
    for (const root of roots) await rm(root, { recursive: true, force: true });
  }
});
