// Baut das Paket der Browser-Erweiterung für den Chrome Web Store:
// node scripts/package-browser-extension.mjs → dist/browser-extension/flipbase-<version>.zip
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const extensionFolder = join(root, 'tools/flipbase-extension');
// Ein fester Zeitstempel hält das Paket bei gleichem Inhalt bytegleich.
const archiveDate = new Date('2026-01-01T00:00:00Z');

const isLocalAddress = (pattern) =>
  /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\//u.test(pattern);

/** Entfernt die Adressen der lokalen Entwicklung; Nutzer brauchen sie nicht. */
export function createStoreManifest(manifest) {
  return {
    ...manifest,
    host_permissions: manifest.host_permissions.filter((pattern) => !isLocalAddress(pattern)),
    content_scripts: manifest.content_scripts
      .map((script) => ({
        ...script,
        matches: script.matches.filter((pattern) => !isLocalAddress(pattern)),
      }))
      .filter((script) => script.matches.length > 0),
  };
}

function listFiles(folder) {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? listFiles(join(folder, entry.name)) : [join(folder, entry.name)],
  );
}

export async function packageBrowserExtension() {
  const manifest = JSON.parse(readFileSync(join(extensionFolder, 'manifest.json'), 'utf8'));
  const archive = new JSZip();
  const files = listFiles(extensionFolder)
    .map((file) => relative(extensionFolder, file).replaceAll('\\', '/'))
    .filter((file) => /\.(?:js|css|html|json|png)$/u.test(file))
    .sort();
  for (const file of files) {
    const content =
      file === 'manifest.json'
        ? JSON.stringify(createStoreManifest(manifest), null, 2) + '\n'
        : readFileSync(join(extensionFolder, file));
    archive.file(file, content, { date: archiveDate, createFolders: false });
  }
  return {
    version: manifest.version,
    content: await archive.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 9 },
    }),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { version, content } = await packageBrowserExtension();
  const outputFolder = join(root, 'dist/browser-extension');
  const output = join(outputFolder, `flipbase-${version}.zip`);
  mkdirSync(outputFolder, { recursive: true });
  writeFileSync(output, content);
  console.log(`${output} (${Math.round(content.length / 1024)} kB)`);
}
