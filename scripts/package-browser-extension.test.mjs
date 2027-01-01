import assert from 'node:assert/strict';
import { test } from 'node:test';
import JSZip from 'jszip';
import { packageBrowserExtension } from './package-browser-extension.mjs';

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
