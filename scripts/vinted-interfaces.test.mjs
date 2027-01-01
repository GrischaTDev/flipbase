import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { glob } from 'node:fs/promises';
import test from 'node:test';
import { vintedInterfaces } from '../supabase/functions/_shared/vinted-interfaces.ts';

const sourcePatterns = [
  'services/{marketplace-worker,sniper}/src/**/*.ts',
  'supabase/functions/**/*.ts',
  'tools/flipbase-extension/*.js',
];
const ignored = /\.test\.ts$|\/provider-interface-probe\/|_shared\/vinted-interfaces\.ts$/;

// Diese Aufrufe löst Vinteds Webseite selbst aus; Flipbase wartet nur ihr Ende ab.
const observedSessionPaths = ['/web/api/auth/refresh', '/web/api/auth/expire-cookies'];

const pathOf = (url) => url.replace(/^https:\/\/[^/]+/, '');
const fixedPart = (path) => path.split('{')[0];

async function readSources() {
  const sources = new Map();
  for await (const file of glob(sourcePatterns)) {
    const path = file.replaceAll('\\', '/');
    if (ignored.test(path)) continue;
    const text = await readFile(path, 'utf8');
    sources.set(path, text.replace(/\/\*[\s\S]*?\*\/|(?<=^|\s)\/\/.*$/gm, ''));
  }
  return sources;
}

/** Fester Anfang jeder Vinted-Adresse, die als Zeichenkette im Code steht. */
function usedAddresses(text) {
  return [
    ...text.matchAll(
      /['"`](?:https:\/\/(?:www|api|api\.edge|core)\.vinted\.de)?(\/(?:api\/v2|web\/api|messaging\/main|escrow-orders\/api\/v2|pricing\/public\/api\/v1|shipping-estimation)\/[^'"`$?{\s]*)/g,
    ),
  ].map((match) => match[1]);
}

test('jede verwendete Vinted-Adresse steht in der Schnittstellenliste', async () => {
  const known = [
    ...vintedInterfaces.map(({ url }) => fixedPart(pathOf(url))),
    ...observedSessionPaths,
  ];
  const unknown = [];
  for (const [file, text] of await readSources())
    for (const address of usedAddresses(text))
      if (
        !known.some(
          (path) => path.startsWith(address) || (path.endsWith('/') && address.startsWith(path)),
        )
      )
        unknown.push(`${file}: ${address}`);
  assert.deepEqual(unknown, []);
});

test('jeder Listeneintrag wird von den genannten Dateien verwendet', async () => {
  const sources = await readSources();
  assert.equal(new Set(vintedInterfaces.map(({ id }) => id)).size, vintedInterfaces.length);
  for (const { id, url, usedIn } of vintedInterfaces) {
    assert.ok(usedIn.length, id);
    // Kennungen und Dienstadressen werden im Code zusammengesetzt; der letzte feste Teil genügt.
    const marker = pathOf(url)
      .split('/')
      .findLast((part) => part && !part.startsWith('{'));
    for (const file of usedIn) {
      const text = sources.get(file);
      assert.ok(text, `${id}: ${file} fehlt`);
      assert.ok(text.includes(marker), `${id}: ${file} verwendet ${marker} nicht`);
    }
  }
});
