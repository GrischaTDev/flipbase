import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { resolve, join, relative, sep } from 'node:path';

const output = resolve(process.argv[2] ?? 'dist/flipbase/browser');
const versionPath = resolve(process.argv[3] ?? '.angular/cache/flipbase-build-version.json');
const versionMetadata = JSON.parse(await readFile(versionPath, 'utf8'));
const versionLabel = versionMetadata.nummer;
if (
  typeof versionLabel !== 'string' ||
  versionLabel.length > 80 ||
  !/^\d+\.\d+\.\d+(?:-[\da-zA-Z.-]+)?(?:\+[\da-zA-Z.-]+)?$/.test(versionLabel)
)
  throw new Error('Lesbare Version des Angular-Baus fehlt oder ist ungültig.');
const sha256 = (content) => createHash('sha256').update(content).digest('hex');
const rootFiles =
  /^(?:index\.html|manifest\.webmanifest|favicon\.ico|app-startup\.js|[\w-]+\.(?:js|css))$/;
const staticDirectories = /^(?:images|icons|fonts|i18n)\//;
const staticExtensions = /\.(?:js|css|woff2?|ttf|otf|svg|png|jpe?g|gif|ico|webp|avif|json)$/;
const soundFiles = /^sounds\/[\w-]+\.wav$/;

async function collect(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await collect(path)));
    else if (entry.isFile()) {
      const name = relative(output, path).split(sep).join('/');
      if (name === 'sw.js' || name === 'pwa-assets.json' || name === 'deployment.json') continue;
      if (
        rootFiles.test(name) ||
        (staticDirectories.test(name) && staticExtensions.test(name)) ||
        soundFiles.test(name)
      ) {
        files.push({ url: `/${name}`, sha256: sha256(await readFile(path)) });
      }
    }
  }
  return files;
}

const workerPath = join(output, 'sw.js');
const environmentFile =
  process.argv[4] ?? new URL('../src/environments/environment.ts', import.meta.url);
const environmentSource = await readFile(environmentFile, 'utf8');
const apiOrigin = /supabaseUrl:\s*['"]([^'"]+)['"]/.exec(environmentSource)?.[1];
const pushSettingsUrl = new URL('/functions/v1/push-settings', apiOrigin);
const template = (await readFile(workerPath, 'utf8')).replaceAll(
  '__PWA_PUSH_SETTINGS_URL_JSON__',
  JSON.stringify(pushSettingsUrl.href),
);
if (
  !template.includes('__PWA_BUILD_ID__') ||
  !template.includes('__PWA_INVENTORY_SHA256__') ||
  !template.includes('__PWA_VERSION_JSON__')
) {
  throw new Error(
    'PWA-Bau erwartet die unveränderte Worker-Vorlage. Erzeuge zuerst einen frischen Angular-Bau.',
  );
}
// Der Worker liefert bei Navigation immer die neutrale Angular-Hülle aus.
const indexPath = join(output, 'index.html');
const clientIndex = join(output, 'index.csr.html');
const prerendered = existsSync(clientIndex);
if (prerendered) await rename(clientIndex, indexPath);
const assets = (await collect(output)).sort((left, right) =>
  left.url.localeCompare(right.url, 'en'),
);
if (!assets.some((asset) => asset.url === '/index.html'))
  throw new Error('index.html fehlt im PWA-Bau.');
const buildId = sha256(JSON.stringify({ assets, template, versionLabel }));
// Die Identität folgt den unveränderten Eingabedateien. Erst danach trägt die
// HTML-Hülle sie für noch laufende Clients ein; der Inventarhash prüft die Ausgabe.
const documents = prerendered
  ? ['index.html', 'kuendigen.html', 'widerrufen.html']
  : ['index.html'];
for (const name of documents) {
  const path = join(output, name);
  const html = await readFile(path, 'utf8');
  await writeFile(
    path,
    html
      .replace('<html', `<html data-flipbase-build="${buildId}"`)
      // Die Verbindung zur API steht damit schon, wenn die App ihre erste Abfrage stellt.
      .replace(
        '</head>',
        `<link rel="preconnect" href="${new URL(apiOrigin).origin}" crossorigin /></head>`,
      ),
  );
}
const indexAsset = assets.find((asset) => asset.url === '/index.html');
indexAsset.sha256 = sha256(await readFile(indexPath));
const inventory = JSON.stringify({ version: 1, buildId, versionLabel, assets });
await writeFile(join(output, 'pwa-assets.json'), inventory);
await writeFile(
  workerPath,
  template
    .replaceAll('__PWA_BUILD_ID__', buildId)
    .replaceAll('__PWA_INVENTORY_SHA256__', sha256(inventory))
    .replaceAll('__PWA_VERSION_JSON__', JSON.stringify(versionLabel)),
);
console.log(`PWA-Bau ${buildId.slice(0, 12)}: ${assets.length} geprüfte App-Dateien.`);
