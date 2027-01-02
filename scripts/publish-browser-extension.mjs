import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const itemId = 'fagliobkefmlpnlijmlmfajooiiidelb';
const manifestPath = 'tools/flipbase-extension/manifest.json';

// Chrome vergleicht bis zu vier Zahlen von 0 bis 65535, fehlende Stellen zählen als 0.
function versionNumber(version) {
  if (
    typeof version !== 'string' ||
    !/^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){0,3}$/u.test(version)
  ) {
    throw new Error('Ungültige Chrome-Version.');
  }
  const parts = version.split('.').map(Number);
  if (!parts.some(Boolean) || parts.some((part) => part > 65535))
    throw new Error('Ungültige Chrome-Version.');
  return [0, 1, 2, 3].reduce((value, i) => value * 65536n + BigInt(parts[i] ?? 0), 0n);
}

export function checkStoreUpdate(paths, previous, version) {
  if (
    paths.some((path) => /^tools\/flipbase-extension\/.*\.(?:js|css|html|json|png)$/u.test(path))
  ) {
    if (versionNumber(version) <= versionNumber(previous)) {
      throw new Error(
        'Erhöhe die Version in manifest.json und flipbase-bridge.js für das geänderte Store-Paket.',
      );
    }
    return true;
  }
  return paths.some((path) =>
    [
      '.github/workflows/chrome-store-release.yml',
      'scripts/package-browser-extension.mjs',
      'scripts/publish-browser-extension.mjs',
    ].includes(path),
  );
}

export async function publishBrowserExtension({
  publisherId,
  token,
  version,
  content,
  request = fetch,
  sleep = wait,
}) {
  if (!token || !/^[a-f0-9-]{36}$/u.test(publisherId ?? '') || !content?.length) {
    throw new Error('Store-Anmeldung, Publisher oder Paket fehlt.');
  }
  const target = versionNumber(version);
  const item = `v2/publishers/${publisherId}/items/${itemId}`;
  async function call(method, body) {
    const upload = method === 'upload';
    const url = `https://chromewebstore.googleapis.com/${upload ? 'upload/' : ''}${item}:${method}`;
    const response = await request(url, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(60000),
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body && { 'Content-Type': upload ? 'application/zip' : 'application/json' }),
      },
      body,
    });
    if (!response.ok)
      throw new Error(
        `Chrome Web Store ${method} fehlgeschlagen (HTTP ${response.status}). Dashboard prüfen.`,
      );
    const result = await response.json();
    if (result.itemId !== itemId || result.warned || result.takenDown) {
      throw new Error('Abweichender Artikel oder Richtlinienhinweis. Dashboard prüfen.');
    }
    return result;
  }

  const status = await call('fetchStatus');
  const submitted = status.submittedItemRevisionStatus;
  if (submitted) {
    if (
      submitted.state === 'PENDING_REVIEW' &&
      submitted.distributionChannels?.some((channel) => channel.crxVersion === version)
    ) {
      return `Version ${version} ist bereits in Prüfung.`;
    }
    throw new Error(
      'Offene, zurückgezogene oder abgelehnte Einreichung. Dashboard prüfen und nach Klärung erneut starten.',
    );
  }
  const published = status.publishedItemRevisionStatus;
  if (
    published?.state !== 'PUBLISHED' ||
    published.distributionChannels?.length !== 1 ||
    status.lastAsyncUploadState === 'IN_PROGRESS'
  ) {
    throw new Error(
      'Keine eindeutige veröffentlichte Version oder laufender Upload. Dashboard prüfen.',
    );
  }
  if (target <= versionNumber(published.distributionChannels[0].crxVersion)) {
    return `Version ${version} ist kein Update.`;
  }

  const upload = await call('upload', content);
  let state = upload.uploadState;
  if (state === 'SUCCEEDED' && upload.crxVersion !== version) {
    throw new Error('Google meldet eine abweichende Paketversion.');
  }
  for (let attempt = 0; state === 'IN_PROGRESS' && attempt < 12; attempt++) {
    await sleep(5000);
    const current = await call('fetchStatus');
    if (current.submittedItemRevisionStatus)
      throw new Error('Zwischenzeitliche Einreichung. Dashboard prüfen.');
    state = current.lastAsyncUploadState;
  }
  if (state !== 'SUCCEEDED') throw new Error('Upload nicht bestätigt. Keine Einreichung.');
  const result = await call(
    'publish',
    JSON.stringify({
      publishType: 'DEFAULT_PUBLISH',
      skipReview: false,
      blockOnWarnings: true,
    }),
  );
  if (!['PENDING_REVIEW', 'PUBLISHED'].includes(result.state)) {
    throw new Error('Google hat die Einreichung nicht bestätigt. Dashboard prüfen.');
  }
  return `Version ${version} eingereicht (${result.state}).`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { version } = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (process.argv[2] === '--check-version') {
    const base = process.env.BASE_SHA;
    if (!/^[a-f0-9]{40}$/u.test(base ?? '')) throw new Error('Ungültiger Basis-Commit.');
    const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
    const paths = git('diff', '--name-only', '--no-renames', '-z', base, 'HEAD').split('\0');
    const previous = JSON.parse(git('show', `${base}:${manifestPath}`));
    const required = checkStoreUpdate(paths, previous.version, version);
    appendFileSync(process.env.GITHUB_OUTPUT, `required=${required}\n`);
  } else if (process.argv[2] === '--submit') {
    versionNumber(version);
    console.log(
      await publishBrowserExtension({
        publisherId: process.env.CHROME_STORE_PUBLISHER_ID,
        token: process.env.CHROME_STORE_TOKEN,
        version,
        content: readFileSync(`dist/browser-extension/flipbase-${version}.zip`),
      }),
    );
  } else {
    throw new Error('Erwarte --check-version oder --submit.');
  }
}
