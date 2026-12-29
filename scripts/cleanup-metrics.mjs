// Kennzahlen der Aufräumaktion (docs/cleanup/README.md).
// `--check` scheitert, wenn ein Stand neue Altlasten hinzufügt oder eine übergroße
// Datei anlegt oder vergrößert. Die übrigen Kennzahlen werden nur berichtet.
import { execFile } from 'node:child_process';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  changedCodeFiles,
  countLines,
  grownLargeFiles,
  hasLineLimit,
  LARGE_FILE_LINES,
} from './large-file-limit.mjs';

export const BASELINE_PATH = 'docs/cleanup/cleanup-metrics-baseline.json';

const ignoredDirectories = new Set([
  'node_modules',
  'dist',
  '.angular',
  '.git',
  'test-results',
  'playwright-report',
  'coverage',
]);

const palette =
  'gray|slate|zinc|neutral|stone|red|green|blue|yellow|amber|orange|emerald|indigo|violet|purple|pink|rose|sky|teal|cyan|lime|fuchsia';
const tailwindPalettePattern = new RegExp(
  `\\b(?:bg|text|border|ring|from|to|via|fill|stroke|shadow|outline|divide|placeholder|accent|caret|decoration)-(?:${palette})-\\d{2,3}\\b`,
  'gu',
);
// `&#123;` ist ein HTML-Zeichen (geschweifte Klammer), keine Farbe.
const hexColorPattern = /(?<!&)#(?:[0-9a-fA-F]{6}\b|[0-9a-fA-F]{3}\b(?![0-9a-fA-F-]))/gu;
const arbitraryValuePattern = /\b[a-z][a-z0-9-]*-\[[^\]\s]+\]/gu;
const arbitraryFontSizePattern = /\btext-\[\d+(?:\.\d+)?(?:px|rem)\]/gu;
const importantPattern = /!important/gu;
const rawButtonPattern = /<button\b(?![^>]*\bdata-shared-ui-exception=)/gu;
// Tabellen mit freigegebener Ausnahme (Druck, Diagrammtext, Positionseditor) zählen nicht.
const unmarkedTablePattern = /<table\b(?![^>]*\bdata-shared-ui-exception=)[^>]*>/u;
const dataTablePattern = /<app-data-table\b/u;
const workspacePattern = /workspace/giu;
const workspaceTextPattern = /arbeitsbereich/giu;
const unitTestCasePattern = /^\s*(?:it|test)(?:\.each\([^)]*\))?\(/gmu;
const browserTestCasePattern = /^\s*test(?:\.each\([^)]*\))?\(/gmu;
const styleAssertionPattern = /getComputedStyle|boundingBox\(|toHaveCSS\(|toHaveScreenshot\(/u;
const componentSelectorPattern = /selector:\s*'([a-z][a-z0-9-]*)'/gu;

/** Kennzahlen, die je Datei gezählt werden und in einem PR nicht steigen dürfen. */
export const FILE_DEBT_METRICS = [
  'rawButtons',
  'tablesWithoutDataTable',
  'tailwindPaletteColors',
  'hexColorsInComponents',
  'arbitraryFontSizes',
  'arbitraryValues',
  'importantRules',
];

/** Kennzahlen, die nur sinken dürfen. */
export const DEBT_METRICS = [...FILE_DEBT_METRICS, 'unusedSharedComponents'];

export const METRIC_LABELS = {
  rawButtons: 'Eigene <button> außerhalb von shared und Shop ohne freigegebene Ausnahme',
  tablesWithoutDataTable: 'Vorlagen mit <table> ohne app-data-table und ohne freigegebene Ausnahme',
  tailwindPaletteColors: 'Tailwind-Standardfarben statt Theme',
  hexColorsInComponents: 'Feste Hex-Farben in Komponenten',
  arbitraryFontSizes: 'Feste Schriftgrößen (text-[13px] …)',
  arbitraryValues: 'Freie Tailwind-Werte (-[…])',
  importantRules: '!important in Stildateien',
  unusedSharedComponents: 'Shared Components ohne Verwender',
  globalStyleLines: 'Zeilen in globalen Stildateien (src/styles.css, src/styles/)',
  componentStyleFiles: 'Eigene Stildateien in src/app',
  largeFiles: `Code-Dateien über ${LARGE_FILE_LINES} Zeilen`,
  workspaceReferencesApp: 'Treffer „workspace“ in src/app',
  workspaceReferencesDatabase: 'Treffer „workspace“ in supabase/',
  workspaceReferencesServices: 'Treffer „workspace“ in services/ und tools/',
  workspaceReferencesLanding: 'Treffer „workspace“ in landing/',
  workspaceUiTexts: 'Treffer „Arbeitsbereich“ in App und Landingpage',
  unitTestFiles: 'Unit-/Komponenten-Testdateien',
  unitTestCases: 'Unit-/Komponenten-Testfälle',
  browserTestFiles: 'Browsertest-Dateien (e2e)',
  browserTestCases: 'Browsertest-Fälle (e2e)',
  browserStyleTestFiles: 'Browsertest-Dateien mit Style-/Positionsprüfung',
  scriptTestFiles: 'Skripttests (scripts/)',
  serviceTestFiles: 'Testdateien der Dienste (services/)',
  testLines: 'Zeilen Testcode in src',
  appLines: 'Zeilen App-Code in src',
};

const isSpec = (path) => /\.spec\.ts$/u.test(path);
const count = (source, pattern) => source.match(pattern)?.length ?? 0;

async function listFiles(root, directory) {
  const absolute = join(root, directory);
  const result = [];
  let entries;
  try {
    entries = await readdir(absolute, { withFileTypes: true });
  } catch {
    return result;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (ignoredDirectories.has(entry.name)) continue;
      result.push(...(await listFiles(root, join(directory, entry.name))));
    } else if (entry.isFile()) {
      result.push(join(directory, entry.name).split(sep).join('/'));
    }
  }
  return result;
}

// Nur Dateien, die Git kennt oder kennen würde: lokale Zwischenstände wie
// supabase/.temp verfälschen sonst die Zählung.
async function listProjectFiles(root, areas) {
  try {
    const output = await git(root, [
      'ls-files',
      '--cached',
      '--others',
      '--exclude-standard',
      '-z',
      '--',
      ...areas,
    ]);
    return [...new Set(output.split('\0').filter(Boolean))];
  } catch {
    return (await Promise.all(areas.map((area) => listFiles(root, area)))).flat();
  }
}

async function readAll(root, paths) {
  const files = await Promise.all(
    paths.map(async (path) => {
      try {
        return { path, source: await readFile(join(root, path), 'utf8') };
      } catch (error) {
        // git ls-files zeigt eine im Arbeitsordner gelöschte Datei bis zum Staging weiterhin an.
        if (error.code === 'ENOENT') return null;
        throw error;
      }
    }),
  );
  return files.filter(Boolean);
}

/** Element-Selektoren der Shared Components, die außerhalb ihres Ordners nie vorkommen. */
export function findUnusedSharedComponents(files) {
  const sharedComponentFiles = files.filter(
    ({ path }) =>
      path.startsWith('src/app/shared/components/') &&
      path.endsWith('.ts') &&
      !isSpec(path) &&
      !path.includes('test-host'),
  );
  const consumers = files.filter(
    ({ path }) => path.startsWith('src/app/') && /\.(?:html|ts)$/u.test(path) && !isSpec(path),
  );
  const unused = [];
  for (const { path, source } of sharedComponentFiles) {
    const folder = path.slice(0, path.lastIndexOf('/') + 1);
    for (const match of source.matchAll(componentSelectorPattern)) {
      const selector = match[1];
      if (selector.endsWith('-host')) continue;
      const used = consumers.some(
        ({ path: consumerPath, source: consumerSource }) =>
          !consumerPath.startsWith(folder) && consumerSource.includes(selector),
      );
      if (!used) unused.push(selector);
    }
  }
  return unused.sort();
}

/** Beitrag einer einzelnen Datei zu den Schuld-Kennzahlen. */
export function fileDebt(path, source) {
  const debt = Object.fromEntries(FILE_DEBT_METRICS.map((key) => [key, 0]));
  if (path.startsWith('src/') && /\.(?:s?css)$/u.test(path))
    debt.importantRules = count(source, importantPattern);
  if (!path.startsWith('src/app/') || isSpec(path)) return debt;
  const template = path.endsWith('.html');
  if (
    template &&
    !path.startsWith('src/app/shared/components/') &&
    !path.startsWith('src/app/features/store/')
  )
    debt.rawButtons = count(source, rawButtonPattern);
  if (
    template &&
    !path.startsWith('src/app/shared/components/data-table/') &&
    unmarkedTablePattern.test(source) &&
    !dataTablePattern.test(source)
  )
    debt.tablesWithoutDataTable = 1;
  if (/\.(?:ts|html)$/u.test(path))
    debt.tailwindPaletteColors = count(source, tailwindPalettePattern);
  if (/\.(?:html|s?css)$/u.test(path)) debt.hexColorsInComponents = count(source, hexColorPattern);
  if (template) {
    debt.arbitraryFontSizes = count(source, arbitraryFontSizePattern);
    debt.arbitraryValues = count(source, arbitraryValuePattern);
  }
  return debt;
}

/** Veränderung der Schuld-Kennzahlen durch geänderte Dateien (vorher/nachher). */
export function diffDebt(changes) {
  const delta = Object.fromEntries(FILE_DEBT_METRICS.map((key) => [key, 0]));
  const files = Object.fromEntries(FILE_DEBT_METRICS.map((key) => [key, []]));
  for (const { path, before, after } of changes) {
    const old = fileDebt(path, before ?? '');
    const next = fileDebt(path, after ?? '');
    for (const key of FILE_DEBT_METRICS) {
      const change = next[key] - old[key];
      delta[key] += change;
      if (change > 0) files[key].push({ path, change });
    }
  }
  return { delta, files };
}

/** Zählt alle Kennzahlen aus einer Dateiliste mit Inhalt. */
export function collectMetrics(files) {
  const app = files.filter(({ path }) => path.startsWith('src/app/'));
  const appCode = app.filter(({ path }) => !isSpec(path));
  const componentStyles = appCode.filter(({ path }) => /\.(?:s?css)$/u.test(path));
  const sum = (list, pattern) =>
    list.reduce((total, { source }) => total + count(source, pattern), 0);

  const srcTs = files.filter(({ path }) => path.startsWith('src/') && path.endsWith('.ts'));
  const unitSpecs = srcTs.filter(({ path }) => isSpec(path));
  const browserSpecs = files.filter(
    ({ path }) => path.startsWith('e2e/') && path.endsWith('.spec.ts'),
  );
  const largeFiles = files
    .filter(({ path }) => hasLineLimit(path))
    .map(({ path, source }) => ({ path, lines: countLines(source) }))
    .filter(({ lines }) => lines > LARGE_FILE_LINES)
    .sort((a, b) => b.lines - a.lines);
  const unusedSharedComponents = findUnusedSharedComponents(files);
  const inArea = (prefixes) =>
    files.filter(({ path }) => prefixes.some((prefix) => path.startsWith(prefix)));
  const tsAndTemplates = appCode.filter(({ path }) => /\.(?:ts|html)$/u.test(path));

  const debt = Object.fromEntries(FILE_DEBT_METRICS.map((key) => [key, 0]));
  for (const { path, source } of files) {
    const fileValues = fileDebt(path, source);
    for (const key of FILE_DEBT_METRICS) debt[key] += fileValues[key];
  }

  const metrics = {
    ...debt,
    unusedSharedComponents: unusedSharedComponents.length,
    globalStyleLines: files
      .filter(({ path }) => path === 'src/styles.css' || /^src\/styles\/[^/]+\.css$/u.test(path))
      .reduce((total, { source }) => total + countLines(source), 0),
    componentStyleFiles: componentStyles.length,
    largeFiles: largeFiles.length,
    workspaceReferencesApp: sum(appCode, workspacePattern),
    workspaceReferencesDatabase: sum(inArea(['supabase/']), workspacePattern),
    workspaceReferencesServices: sum(inArea(['services/', 'tools/']), workspacePattern),
    workspaceReferencesLanding: sum(inArea(['landing/']), workspacePattern),
    workspaceUiTexts: sum([...tsAndTemplates, ...inArea(['landing/'])], workspaceTextPattern),
    unitTestFiles: unitSpecs.length,
    unitTestCases: sum(unitSpecs, unitTestCasePattern),
    browserTestFiles: browserSpecs.length,
    browserTestCases: sum(browserSpecs, browserTestCasePattern),
    browserStyleTestFiles: browserSpecs.filter(({ source }) => styleAssertionPattern.test(source))
      .length,
    scriptTestFiles: files.filter(({ path }) => /^scripts\/[^/]+\.test\.(?:mjs|py)$/u.test(path))
      .length,
    serviceTestFiles: inArea(['services/']).filter(({ path }) =>
      /\.(?:test|spec)\.(?:[cm]?[jt]s)$/u.test(path),
    ).length,
    testLines: unitSpecs.reduce((total, { source }) => total + countLines(source), 0),
    appLines: srcTs
      .filter(({ path }) => !isSpec(path))
      .reduce((total, { source }) => total + countLines(source), 0),
  };
  return { metrics, details: { unusedSharedComponents, largeFiles } };
}

/** Schuld-Kennzahlen, die gegenüber dem Startwert gestiegen sind. */
export function compareWithBaseline(metrics, baseline) {
  const increased = [];
  const decreased = [];
  for (const key of DEBT_METRICS) {
    const before = baseline[key];
    if (typeof before !== 'number') continue;
    if (metrics[key] > before) increased.push({ key, before, after: metrics[key] });
    if (metrics[key] < before) decreased.push({ key, before, after: metrics[key] });
  }
  return { increased, decreased };
}

const textFile = /\.(?:ts|mjs|cjs|js|html|css|scss|sql|py|md|json)$/u;
const exec = promisify(execFile);
const git = async (root, args) =>
  (await exec('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })).stdout;

/** Vergleichsstand: im CI der PR-Basis-Commit, lokal der gemeinsame Vorfahre mit origin/master. */
export async function resolveBase(root, environment = process.env) {
  const requested = environment.CLEANUP_BASE_SHA?.trim();
  if (requested) {
    if (!/^[0-9a-f]{40}$/u.test(requested)) return null;
    try {
      await git(root, ['cat-file', '-e', `${requested}^{commit}`]);
    } catch {
      try {
        // Der Quality-Job klont flach; der Basis-Commit wird einzeln nachgeladen.
        await git(root, ['fetch', '--no-tags', '--depth=1', 'origin', requested]);
      } catch {
        return null;
      }
    }
    return requested;
  }
  try {
    return (await git(root, ['merge-base', 'HEAD', 'origin/master'])).trim() || null;
  } catch {
    return null;
  }
}

/** Geänderte Dateien gegenüber dem Vergleichsstand, inklusive Arbeitskopie und neuer Dateien. */
export async function changedFiles(root, base) {
  const tracked = (await git(root, ['diff', '--name-only', '--no-renames', base]))
    .split(/\r?\n/u)
    .filter(Boolean);
  const untracked = (await git(root, ['ls-files', '--others', '--exclude-standard']))
    .split(/\r?\n/u)
    .filter(Boolean);
  const paths = [...new Set([...tracked, ...untracked])].filter(
    (path) => path.startsWith('src/') && /\.(?:ts|html|css|scss)$/u.test(path),
  );
  return Promise.all(
    paths.map(async (path) => {
      let before = '';
      let after = '';
      try {
        before = await git(root, ['show', `${base}:${path}`]);
      } catch {
        // neue Datei
      }
      try {
        after = await readFile(join(root, path), 'utf8');
      } catch {
        // gelöschte Datei
      }
      return { path, before, after };
    }),
  );
}

export async function measure(root) {
  const areas = ['src', 'e2e', 'landing', 'supabase', 'services', 'tools', 'scripts'];
  const paths = (await listProjectFiles(root, areas))
    .filter((path) => textFile.test(path))
    .filter((path) => !path.startsWith('supabase/migrations/'))
    .filter((path) => path !== 'src/app/core/models/supabase.types.ts');
  return collectMetrics(await readAll(root, paths));
}

function printReport({ metrics, details }, baseline) {
  for (const [key, label] of Object.entries(METRIC_LABELS)) {
    const debt = DEBT_METRICS.includes(key) ? '*' : ' ';
    const before = baseline?.[key];
    const delta =
      typeof before === 'number' && before !== metrics[key]
        ? ` (Start ${before}, ${metrics[key] - before > 0 ? '+' : ''}${metrics[key] - before})`
        : '';
    console.log(`${debt} ${String(metrics[key]).padStart(7)}  ${label}${delta}`);
  }
  console.log('\n* = darf nur sinken');
  if (details.unusedSharedComponents.length > 0) {
    console.log(`\nShared Components ohne Verwender: ${details.unusedSharedComponents.join(', ')}`);
  }
  if (details.largeFiles.length > 0) {
    console.log('\nGrößte Code-Dateien:');
    for (const file of details.largeFiles) {
      console.log(`  ${String(file.lines).padStart(6)}  ${file.path}`);
    }
  }
}

async function main(argv) {
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  const result = await measure(root);
  const baselineFile = join(root, BASELINE_PATH);
  if (argv.includes('--write-baseline')) {
    await writeFile(baselineFile, `${JSON.stringify(result.metrics, null, 2)}\n`);
    console.log(`Startwerte gespeichert: ${relative(root, baselineFile)}`);
    return 0;
  }
  let baseline = null;
  try {
    baseline = JSON.parse(await readFile(baselineFile, 'utf8'));
  } catch {
    if (argv.includes('--check')) {
      console.error(`Startwerte fehlen: ${BASELINE_PATH}`);
      return 1;
    }
  }
  if (argv.includes('--json')) {
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }
  if (argv.includes('--check')) {
    const base = await resolveBase(root);
    if (base) {
      const { delta, files } = diffDebt(await changedFiles(root, base));
      const rising = FILE_DEBT_METRICS.filter((key) => delta[key] > 0);
      for (const key of rising) {
        console.error(`Neu in diesem Stand: ${METRIC_LABELS[key]} +${delta[key]}`);
        for (const { path, change } of files[key]) console.error(`  +${change}  ${path}`);
      }
      if (rising.length > 0) {
        console.error(
          'Neue Altlasten bitte vermeiden (docs/cleanup/README.md). Shared Components und Theme-Variablen nutzen.',
        );
      }
      const grownFiles = grownLargeFiles(await changedCodeFiles(root, base));
      for (const { path, before, after } of grownFiles) {
        console.error(
          before === 0
            ? `Neue Datei mit ${after} Zeilen: ${path}`
            : `Zu große Datei gewachsen: ${path} von ${before} auf ${after} Zeilen`,
        );
      }
      if (grownFiles.length > 0) {
        console.error(
          `Höchstens ${LARGE_FILE_LINES} Zeilen je Code-Datei. Nach Aufgaben aufteilen (docs/cleanup/README.md).`,
        );
      }
      if (rising.length > 0 || grownFiles.length > 0) return 1;
      const falling = FILE_DEBT_METRICS.filter((key) => delta[key] < 0);
      console.log(
        falling.length
          ? `Aufräumkennzahlen gegenüber ${base.slice(0, 8)} gesunken: ${falling.map((key) => `${METRIC_LABELS[key]} ${delta[key]}`).join(', ')}.`
          : `Keine neuen Altlasten gegenüber ${base.slice(0, 8)}.`,
      );
      return 0;
    }
    console.log('Kein Vergleichsstand gefunden; Vergleich mit den gespeicherten Startwerten.');
    const { increased, decreased } = compareWithBaseline(result.metrics, baseline);
    for (const { key, before, after } of increased) {
      console.error(`Gestiegen: ${METRIC_LABELS[key]} ${before} → ${after}`);
    }
    if (increased.length > 0) {
      console.error(
        'Neue Altlasten bitte vermeiden (docs/cleanup/README.md). Shared Components und Theme-Variablen nutzen.',
      );
      return 1;
    }
    if (decreased.length > 0) {
      console.log(
        `Aufräumkennzahlen gesunken (${decreased.length}). Startwerte mit \`npm run cleanup:metrics -- --write-baseline\` nachziehen.`,
      );
    } else {
      console.log('Aufräumkennzahlen unverändert.');
    }
    return 0;
  }
  printReport(result, baseline);
  return 0;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  process.exitCode = await main(process.argv.slice(2));
}
