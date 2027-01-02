import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import JSZip from 'jszip';
import { packageBrowserExtension } from './package-browser-extension.mjs';
import { checkStoreUpdate, publishBrowserExtension } from './publish-browser-extension.mjs';

const { version, content } = await packageBrowserExtension();
const archive = await JSZip.loadAsync(content);
const manifest = JSON.parse(await archive.file('manifest.json').async('string'));

test('Das Store-Paket enthält keine Adressen der lokalen Entwicklung', () => {
  assert.doesNotMatch(JSON.stringify(manifest), /localhost|127\.0\.0\.1/u);
  assert.ok(manifest.host_permissions.includes('https://www.vinted.de/*'));
  assert.ok(manifest.content_scripts[0].matches.includes('https://app.flipbase.de/*'));
});

test('Jede im Manifest oder Hintergrunddienst genannte Datei liegt im Paket', async () => {
  const background = await archive.file('background.js').async('string');
  const imported = [...background.matchAll(/^importScripts\(([\s\S]*?)\);/gmu)].flatMap((call) =>
    [...call[1].matchAll(/'([^']+)'/gu)].map((file) => file[1]),
  );
  assert.ok(imported.length > 10);
  const referenced = [
    manifest.background.service_worker,
    ...imported,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
    ...manifest.content_scripts.flatMap((script) => [...(script.js ?? []), ...(script.css ?? [])]),
    ...manifest.web_accessible_resources.flatMap((entry) => entry.resources),
    'pairing.html',
    'kleinanzeigen-pairing.html',
  ];
  assert.deepEqual(
    referenced.filter((file) => !archive.file(file)),
    [],
  );
});

test('Interne Notizen bleiben draußen und die gemeldete Version stimmt', async () => {
  assert.equal(archive.file('README.md'), null);
  assert.equal(manifest.version, version);
  const bridge = await archive.file('flipbase-bridge.js').async('string');
  const announced = [...bridge.matchAll(/version: '([^']+)'/gu)].map((match) => match[1]);
  assert.deepEqual([...new Set(announced)], [version]);
});

test('Nur eine höhere Chrome-Version erlaubt Änderungen an ausgelieferten Dateien', () => {
  const paths = ['tools/flipbase-extension/background.js'];
  assert.equal(checkStoreUpdate(paths, '1.9', '1.10'), true);
  assert.equal(checkStoreUpdate(['tools/flipbase-extension/README.md'], '1', '1'), false);
  assert.equal(checkStoreUpdate(['.github/workflows/chrome-store-release.yml'], '1', '1'), true);
  for (const next of ['1.8', '1.9.0.0', '1.09', '1.65536', '1.9.0.0.1', '0', undefined]) {
    assert.throws(() => checkStoreUpdate(paths, '1.9', next));
  }
});

const itemId = 'fagliobkefmlpnlijmlmfajooiiidelb';
const publisherId = '00000000-0000-0000-0000-000000000001';
const published = {
  state: 'PUBLISHED',
  distributionChannels: [{ crxVersion: '1.9' }],
};
const ready = { publishedItemRevisionStatus: published };
const pending = { state: 'PENDING_REVIEW', distributionChannels: [{ crxVersion: '1.10' }] };
const success = { uploadState: 'SUCCEEDED', crxVersion: '1.10' };

function store(...responses) {
  const calls = [];
  async function submit() {
    return publishBrowserExtension({
      token: 'test-token',
      publisherId,
      version: '1.10',
      content,
      sleep: async () => {},
      request: async (url, options) => {
        calls.push({ url, ...options });
        const reply = responses.shift();
        assert.ok(reply, 'Unerwarteter Store-Aufruf');
        return reply instanceof Response ? reply : Response.json({ itemId, ...reply });
      },
    });
  }
  return { calls, submit };
}

test('Ein geprüftes ZIP geht mit normaler Prüfung und automatischer Freigabe an den Store', async () => {
  const { calls, submit } = store(ready, success, pending);
  assert.match(await submit(), /PENDING_REVIEW/u);
  const origin = 'https://chromewebstore.googleapis.com';
  const path = `v2/publishers/${publisherId}/items/${itemId}`;
  assert.deepEqual(
    calls.map(({ method, url }) => [method, url]),
    [
      ['GET', `${origin}/${path}:fetchStatus`],
      ['POST', `${origin}/upload/${path}:upload`],
      ['POST', `${origin}/${path}:publish`],
    ],
  );
  assert.ok(calls.every(({ headers }) => headers.Authorization === 'Bearer test-token'));
  assert.equal(calls[1].body, content);
  assert.equal(calls[1].headers['Content-Type'], 'application/zip');
  assert.deepEqual(JSON.parse(calls[2].body), {
    publishType: 'DEFAULT_PUBLISH',
    skipReview: false,
    blockOnWarnings: true,
  });
});

test('Gleiche, ältere und bereits eingereichte Versionen lösen keinen Upload aus', async () => {
  for (const current of [
    { submittedItemRevisionStatus: pending },
    ...['1.10.0', '1.11'].map((crxVersion) => ({
      publishedItemRevisionStatus: { ...published, distributionChannels: [{ crxVersion }] },
    })),
  ]) {
    const { calls, submit } = store(current);
    await submit();
    assert.equal(calls.length, 1);
  }
});

test('Unklare oder gesperrte Artikel, gestaffelte Freigaben und fremde Prüfungen bleiben unberührt', async () => {
  for (const status of [
    {},
    { ...ready, itemId: 'other' },
    { ...ready, warned: true },
    { ...ready, takenDown: true },
    { ...ready, lastAsyncUploadState: 'IN_PROGRESS' },
    { publishedItemRevisionStatus: { ...published, distributionChannels: [{}, {}] } },
    ...['PENDING_REVIEW', 'STAGED', 'REJECTED', 'CANCELLED'].map((state) => ({
      ...ready,
      submittedItemRevisionStatus: { state },
    })),
    new Response('test-token', { status: 403 }),
  ]) {
    const { calls, submit } = store(status);
    await assert.rejects(submit(), /Dashboard prüfen/u);
    assert.equal(calls.length, 1);
  }
});

test('Nur der bestätigte Upload darf zur Prüfung, auch bei verzögerter Verarbeitung', async () => {
  const uploading = { uploadState: 'IN_PROGRESS' };
  const done = { ...ready, lastAsyncUploadState: 'SUCCEEDED' };
  const { calls, submit } = store(
    ready,
    uploading,
    { ...ready, lastAsyncUploadState: 'IN_PROGRESS' },
    done,
    pending,
  );
  await submit();
  assert.deepEqual(
    calls.map(({ method }) => method),
    ['GET', 'POST', 'GET', 'GET', 'POST'],
  );
  for (const replies of [
    [{ ...success, crxVersion: '1.11' }],
    [{ uploadState: 'FAILED' }],
    [uploading, { ...done, submittedItemRevisionStatus: pending }],
    [uploading, { ...ready, lastAsyncUploadState: 'FAILED' }],
    [uploading, ...Array(12).fill({ lastAsyncUploadState: 'IN_PROGRESS' })],
  ]) {
    const failed = store(ready, ...replies);
    await assert.rejects(failed.submit());
    assert.ok(!failed.calls.some(({ url }) => url.endsWith(':publish')));
  }
  await assert.rejects(store(ready, success, { state: 'REJECTED' }).submit(), /nicht bestätigt/u);
});

test('Nur der geprüfte Hauptzweig darf das Dienstkonto zum Einreichen verwenden', () => {
  const caller = readFileSync(
    new URL('../.github/workflows/ci.yml', import.meta.url),
    'utf8',
  ).split('  chrome-store-release:')[1];
  const workflow = readFileSync(
    new URL('../.github/workflows/chrome-store-release.yml', import.meta.url),
    'utf8',
  );
  assert.ok(caller.includes("github.ref == 'refs/heads/master'"));
  assert.ok(caller.includes("needs.required-checks.result == 'success'"));
  assert.ok(caller.includes("github.event_name == 'push'"));
  assert.ok(caller.includes('uses: ./.github/workflows/chrome-store-release.yml'));
  assert.match(workflow, /on:\s+workflow_call:\s+permissions:/u);
  const [build, release] = workflow.split('  publish:');
  assert.doesNotMatch(build, /id-token: write/u);
  assert.match(release, /id-token: write/u);
  assert.ok(release.includes('needs.package.outputs.artifact'));
  assert.ok(release.includes('https://www.googleapis.com/auth/chromewebstore'));
  assert.ok(release.includes('create_credentials_file: false'));
  assert.ok(release.includes('run: node scripts/publish-browser-extension.mjs --submit'));
  assert.doesNotMatch(workflow, /secrets\.|credentials_json:/u);
});
