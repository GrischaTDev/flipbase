import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  collectMetrics,
  compareWithBaseline,
  DEBT_METRICS,
  diffDebt,
  fileDebt,
  findUnusedSharedComponents,
  measure,
  METRIC_LABELS,
} from './cleanup-metrics.mjs';

const file = (path, source) => ({ path, source });

test('Kennzahlen berücksichtigen Löschungen und neue Dateien vor dem Staging', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cleanup-metrics-'));
  try {
    execFileSync('git', ['init', '--quiet'], { cwd: root });
    await mkdir(join(root, 'e2e'));
    const removed = join(root, 'e2e', 'removed.spec.ts');
    await writeFile(removed, "test('old', () => {});");
    execFileSync('git', ['add', 'e2e'], { cwd: root });
    await unlink(removed);
    await writeFile(
      join(root, 'e2e', 'new.spec.ts'),
      "test('one', () => {});\ntest('two', () => {});",
    );
    const { metrics } = await measure(root);
    assert.equal(metrics.browserTestFiles, 1);
    assert.equal(metrics.browserTestCases, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('counts UI debt in feature templates but not in shared components or tests', () => {
  const { metrics } = collectMetrics([
    file(
      'src/app/features/sales/sales.component.html',
      `<button class="bg-gray-100 text-red-600 text-[13px] w-[3px]">A</button>
       <table></table>
       <div style="color: #fcc601"></div>`,
    ),
    file('src/app/shared/components/button/button.component.html', '<button></button>'),
    file('src/app/features/store/store.component.html', '<button></button>'),
    file(
      'src/app/layout/header/header.component.html',
      '<button data-shared-ui-exception="menu-item"></button>',
    ),
    file('src/app/features/sales/sales.component.spec.ts', "it('a', () => 'bg-gray-100');"),
    file(
      'src/app/features/catalog/catalog.component.html',
      '<app-data-table><table></table></app-data-table>',
    ),
    file(
      'src/app/features/purchases/purchase-print.component.html',
      '<table data-shared-ui-exception="static-table"></table>',
    ),
    file('src/styles.css', '.a { color: red !important; }\n.b {}'),
    file('src/styles/flipbase-print.css', '.c {}'),
  ]);

  assert.equal(metrics.rawButtons, 1);
  assert.equal(metrics.tablesWithoutDataTable, 1);
  assert.equal(metrics.tailwindPaletteColors, 2);
  assert.equal(metrics.hexColorsInComponents, 1);
  assert.equal(metrics.arbitraryFontSizes, 1);
  assert.equal(metrics.arbitraryValues, 2);
  assert.equal(metrics.importantRules, 1);
  assert.equal(metrics.globalStyleLines, 3);
});

test('reports workspace references and German workspace texts per area', () => {
  const { metrics } = collectMetrics([
    file('src/app/core/services/workspace.service.ts', 'const workspaceId = 1; // Workspace'),
    file('src/app/layout/header/header.component.html', 'Arbeitsbereich wechseln'),
    file('supabase/schemas/10_core.sql', 'workspace_id uuid'),
    file('services/marketplace-worker/src/job.ts', 'workspaceId'),
    file('landing/index.html', 'Mehrere Arbeitsbereiche, eigene Workspaces'),
  ]);

  assert.equal(metrics.workspaceReferencesApp, 2);
  assert.equal(metrics.workspaceReferencesDatabase, 1);
  assert.equal(metrics.workspaceReferencesServices, 1);
  assert.equal(metrics.workspaceReferencesLanding, 1);
  assert.equal(metrics.workspaceUiTexts, 2);
});

test('counts unit and browser tests and browser files that assert styles', () => {
  const { metrics } = collectMetrics([
    file('src/app/a.spec.ts', "it('one', () => {});\n  it('two', () => {});"),
    file('src/app/a.ts', 'export const a = 1;\nexport const b = 2;'),
    file('e2e/layout.spec.ts', "test('x', async () => { await el.boundingBox(); });"),
    file('e2e/sale.spec.ts', "test('sells', async () => {});\ntest('cancels', async () => {});"),
    file('scripts/foo.test.mjs', ''),
    file('services/push-worker/src/push.test.ts', ''),
  ]);

  assert.equal(metrics.unitTestFiles, 1);
  assert.equal(metrics.unitTestCases, 2);
  assert.equal(metrics.browserTestFiles, 2);
  assert.equal(metrics.browserTestCases, 3);
  assert.equal(metrics.browserStyleTestFiles, 1);
  assert.equal(metrics.scriptTestFiles, 1);
  assert.equal(metrics.serviceTestFiles, 1);
  assert.equal(metrics.appLines, 2);
});

test('finds shared components whose selector is never used outside their folder', () => {
  const unused = findUnusedSharedComponents([
    file('src/app/shared/components/badge/badge.component.ts', "selector: 'app-badge',"),
    file('src/app/shared/components/legacy/legacy.component.ts', "selector: 'app-legacy',"),
    file('src/app/shared/components/legacy/legacy.component.html', '<app-legacy />'),
    file('src/app/shared/components/legacy/legacy-test-host.ts', "selector: 'app-legacy-host',"),
    file('src/app/features/sales/sales.component.html', '<app-badge />'),
  ]);

  assert.deepEqual(unused, ['app-legacy']);
});

test('fails only when a debt metric rises above its baseline', () => {
  const baseline = { rawButtons: 10, importantRules: 5, unitTestCases: 100 };

  assert.deepEqual(
    compareWithBaseline({ rawButtons: 11, importantRules: 4, unitTestCases: 300 }, baseline),
    {
      increased: [{ key: 'rawButtons', before: 10, after: 11 }],
      decreased: [{ key: 'importantRules', before: 5, after: 4 }],
    },
  );
  assert.deepEqual(compareWithBaseline({ rawButtons: 10, importantRules: 5 }, baseline), {
    increased: [],
    decreased: [],
  });
});

test('labels every debt metric', () => {
  for (const key of DEBT_METRICS) assert.ok(METRIC_LABELS[key], key);
});

test('counts debt per file only where the rule applies', () => {
  assert.deepEqual(fileDebt('src/app/shared/components/button/button.component.html', '<button>'), {
    rawButtons: 0,
    tablesWithoutDataTable: 0,
    tailwindPaletteColors: 0,
    hexColorsInComponents: 0,
    arbitraryFontSizes: 0,
    arbitraryValues: 0,
    importantRules: 0,
  });
  assert.equal(fileDebt('src/styles.css', 'a { color: red !important; }').importantRules, 1);
  assert.equal(fileDebt('src/app/a.spec.ts', "'bg-red-500'").tailwindPaletteColors, 0);
});

test('judges a change by what it adds, not by debt that already existed', () => {
  const unchanged = '<button class="bg-gray-100"></button>';
  const { delta, files } = diffDebt([
    {
      path: 'src/app/features/a/a.html',
      before: unchanged,
      after: unchanged + '<button></button>',
    },
    { path: 'src/app/features/b/b.html', before: '<table></table>', after: '' },
    { path: 'src/app/features/c/c.html', before: '', after: '<p class="text-red-600"></p>' },
  ]);

  assert.equal(delta.rawButtons, 1);
  assert.equal(delta.tablesWithoutDataTable, -1);
  assert.equal(delta.tailwindPaletteColors, 1);
  assert.deepEqual(files.rawButtons, [{ path: 'src/app/features/a/a.html', change: 1 }]);
  assert.deepEqual(files.tablesWithoutDataTable, []);
});
