/**
 * Verhindert, dass handgeschriebener Code wieder in übergroßen Dateien landet.
 * Vorhandene große Dateien bleiben erlaubt, dürfen aber nicht weiter wachsen.
 */
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

export const LARGE_FILE_LINES = 800;

const exec = promisify(execFile);
const codeFile = /^(?:src|services|tools|scripts|supabase\/functions)\/.*\.(?:[cm]?[jt]s|html)$/u;
const testFile = /\.(?:spec|test)\.[cm]?[jt]s$|\/(?:tests?|testing|fixtures)\//u;
const generatedFiles = new Set(['src/app/core/models/supabase.types.ts']);

/** SQL-Dateien richten sich nach ihrem Thema, die Landingpage besteht aus vollständigen Einzelseiten. */
export const hasLineLimit = (path) =>
  codeFile.test(path) && !testFile.test(path) && !generatedFiles.has(path);

/** Zählt Zeilen wie ein Editor; der abschließende Zeilenumbruch ist keine eigene Zeile. */
export const countLines = (source) =>
  source.length === 0 ? 0 : source.split('\n').length - (source.endsWith('\n') ? 1 : 0);

/** Geänderte Dateien, die über der Grenze liegen und dabei gewachsen sind. */
export function grownLargeFiles(changes) {
  return changes
    .filter(({ path }) => hasLineLimit(path))
    .map(({ path, before, after }) => ({
      path,
      before: countLines(before),
      after: countLines(after),
    }))
    .filter(({ before, after }) => after > LARGE_FILE_LINES && after > before);
}

/** Änderungen gegenüber dem Vergleichsstand; verschobene Dateien behalten ihre alte Größe. */
export async function changedCodeFiles(root, base) {
  const git = async (...args) =>
    (await exec('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })).stdout;
  const tokens = (await git('diff', '--name-status', '--find-renames', '-z', base)).split('\0');
  const changes = [];
  for (let index = 0; index < tokens.length - 1;) {
    const status = tokens[index++];
    const previousPath = tokens[index++];
    const path = /^[RC]/u.test(status) ? tokens[index++] : previousPath;
    if (status !== 'D') changes.push({ path, previousPath: status === 'A' ? null : previousPath });
  }
  const untracked = await git('ls-files', '--others', '--exclude-standard', '-z');
  for (const path of untracked.split('\0').filter(Boolean))
    changes.push({ path, previousPath: null });
  return Promise.all(
    changes
      .filter(({ path }) => hasLineLimit(path))
      .map(async ({ path, previousPath }) => ({
        path,
        before: previousPath ? await git('show', `${base}:${previousPath}`) : '',
        after: await readFile(join(root, path), 'utf8'),
      })),
  );
}
