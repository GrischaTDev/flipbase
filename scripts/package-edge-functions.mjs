// Packt alle Edge Functions des Supabase-Funktionsdienstes für das Release-Abbild.
//
// Das Deploy-Skript spiegelt jeden Funktionsordner aus diesem Paket nach
// /opt/supabase/volumes/functions/<name>/ und prüft danach jede Datei gegen
// manifest.sha256. Tests und versteckte Dateien (etwa lokale .env-Geheimnisse)
// gehören nicht in das Paket. Die Ordner main und hello stellt die
// Supabase-Installation bereit; sie dürfen im Repository nicht entstehen.
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const [destination, requestedCommit] = process.argv.slice(2);
const commit = requestedCommit || '0000000000000000000000000000000000000000';
if (!destination || !/^[a-f0-9]{40}$/u.test(commit))
  throw new Error('Edge function artifact requires a release commit');

const sourceRoot = 'supabase/functions';
const reservedDirectories = new Set(['main', 'hello']);
const functionNamePattern = /^[A-Za-z0-9_-]+$/u;
const filePathPattern = /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_.-]+)+$/u;
const testFilePattern = /\.test\.[cm]?[jt]s$/u;

async function collectFiles(directory, relativeDirectory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const relativePath = `${relativeDirectory}/${entry.name}`;
    if (entry.isDirectory()) {
      files.push(...(await collectFiles(join(directory, entry.name), relativePath)));
    } else if (entry.isFile()) {
      if (!testFilePattern.test(entry.name)) files.push(relativePath);
    } else {
      throw new Error(`Unsupported edge function entry: ${relativePath}`);
    }
  }
  return files;
}

const files = [];
for (const entry of await readdir(sourceRoot, { withFileTypes: true })) {
  if (entry.name.startsWith('.')) continue;
  if (!entry.isDirectory()) throw new Error(`Unexpected file in ${sourceRoot}: ${entry.name}`);
  if (!functionNamePattern.test(entry.name) || reservedDirectories.has(entry.name))
    throw new Error(`Invalid edge function directory: ${entry.name}`);
  files.push(...(await collectFiles(join(sourceRoot, entry.name), entry.name)));
}
files.sort();
if (files.length === 0) throw new Error('No edge function sources found');

const functionsDestination = join(destination, 'functions');
const manifest = [];
for (const file of files) {
  if (!filePathPattern.test(file) || file.split('/').includes('..'))
    throw new Error(`Invalid edge function path: ${file}`);
  const target = join(functionsDestination, file);
  await mkdir(join(target, '..'), { recursive: true });
  await copyFile(join(sourceRoot, file), target);
  const hash = createHash('sha256')
    .update(await readFile(target))
    .digest('hex');
  manifest.push(`${hash}  ${file}`);
}
await writeFile(join(destination, 'manifest.sha256'), `${manifest.join('\n')}\n`);
await writeFile(join(destination, 'deployment.json'), `${JSON.stringify({ commit })}\n`);
