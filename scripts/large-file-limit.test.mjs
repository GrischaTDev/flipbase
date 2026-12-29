import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  changedCodeFiles,
  countLines,
  grownLargeFiles,
  hasLineLimit,
  LARGE_FILE_LINES,
} from './large-file-limit.mjs';

const source = (lines) => 'x\n'.repeat(lines);
const path = 'src/app/core/services/sales.service.ts';

test('blocks new large files and growth, but accepts existing size and shrinking', () => {
  const grown = (before, after) =>
    grownLargeFiles([{ path, before: source(before), after: source(after) }]).length;

  assert.equal(countLines(source(LARGE_FILE_LINES)), LARGE_FILE_LINES);
  assert.equal(grown(0, LARGE_FILE_LINES), 0);
  assert.equal(grown(0, LARGE_FILE_LINES + 1), 1);
  assert.equal(grown(790, 805), 1);
  assert.equal(grown(900, 901), 1);
  assert.equal(grown(900, 900), 0);
  assert.equal(grown(900, 850), 0);
});

test('covers handwritten code of all parts, not tests, generated types or SQL', () => {
  for (const covered of [
    path,
    'src/app/features/sales/sales.component.html',
    'services/marketplace-worker/src/vinted-browser-favorites.ts',
    'tools/flipbase-extension/vinted-local-core.js',
    'supabase/functions/cloud-billing/index.ts',
    'scripts/preflight.mjs',
  ])
    assert.equal(hasLineLimit(covered), true, covered);
  for (const excluded of [
    'src/app/core/services/sales.service.spec.ts',
    'src/app/core/models/supabase.types.ts',
    'services/marketplace-worker/test/browser.test.ts',
    'supabase/schemas/database.sql',
    'landing/index.html',
    'docs/cleanup/README.md',
  ])
    assert.equal(hasLineLimit(excluded), false, excluded);
});

test('compares with the base commit and keeps the size of moved files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'large-file-limit-'));
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', ...args], {
      cwd: root,
      encoding: 'utf8',
    }).trim();
  const lines = (count) => Array.from({ length: count }, (_, line) => `line ${line}\n`).join('');
  try {
    git('init', '--quiet');
    git('config', 'core.autocrlf', 'false');
    await mkdir(join(root, 'src'));
    await writeFile(join(root, 'src/large.ts'), lines(900));
    await writeFile(join(root, 'src/existing.ts'), lines(850));
    git('add', '.');
    git('commit', '--quiet', '-m', 'base');
    const base = git('rev-parse', 'HEAD');

    git('mv', 'src/large.ts', 'src/moved.ts');
    await writeFile(join(root, 'src/existing.ts'), lines(860));
    await writeFile(join(root, 'src/new.ts'), lines(801));

    assert.deepEqual(
      grownLargeFiles(await changedCodeFiles(root, base)).sort((a, b) =>
        a.path.localeCompare(b.path),
      ),
      [
        { path: 'src/existing.ts', before: 850, after: 860 },
        { path: 'src/new.ts', before: 0, after: 801 },
      ],
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
