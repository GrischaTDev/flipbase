import { delimiter, dirname, posix } from 'node:path';
import {
  assertMarketplaceImageRunner,
  marketplaceImageChecks,
} from './marketplace-image-checks.mjs';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// In der CI gemessene Laufzeiten (Sekunden, Stand 01.01.2027); ohne Eintrag gelten 20.
// Eine Datei läuft intern nacheinander und begrenzt damit ihre Gruppe nach unten.
export const workerBrowserWeights = new Map([
  ['vinted-listing-submit-confirmation.browser.test.ts', 275],
  ['vinted-listing-fields.browser.test.ts', 210],
  ['vinted-listing-relist.browser.test.ts', 200],
  ['vinted-listing-submit.browser.test.ts', 185],
  ['vinted-listing-update.browser.test.ts', 180],
  ['vinted-listing-choices.browser.test.ts', 170],
  ['vinted-listing-submit-response.browser.test.ts', 140],
  ['vinted-listing-photos.browser.test.ts', 75],
  ['vinted-listing-accessories.browser.test.ts', 70],
  ['vinted-login.browser.test.ts', 60],
  ['vinted-login-stale-session.browser.test.ts', 55],
  ['vinted-listing-content.browser.test.ts', 50],
  ['vinted-listing-submit-transport.browser.test.ts', 45],
  ['vinted-listing-category.browser.test.ts', 40],
  ['vinted-listing-content-transport.browser.test.ts', 35],
  ['vinted-listing-price.browser.test.ts', 35],
  ['vinted-listing-result.browser.test.ts', 35],
  ['vinted-created-listing.browser.test.ts', 30],
  ['vinted-listing-delete.browser.test.ts', 30],
  ['vinted-session-refresh.browser.test.ts', 25],
]);

export function parseWorkerBrowserShard(shard) {
  if (shard === undefined || shard === null || shard === '') return null;
  if (typeof shard !== 'string' || !/^[1-9][0-9]*\/[1-9][0-9]*$/u.test(shard))
    throw new Error(`Ungültiger Worker-Browser-Shard: ${shard}`);
  const [index, total] = shard.split('/').map(Number);
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(total) || index < 1 || index > total)
    throw new Error(`Ungültiger Worker-Browser-Shard: ${shard}`);
  return { index, total };
}

export function parseWorkerBrowserConcurrency(concurrency) {
  if (concurrency === undefined || concurrency === null || concurrency === '') return 1;
  const text = String(concurrency).trim();
  if (!/^[1-4]$/u.test(text))
    throw new Error(`Ungültige Worker-Browser-Parallelität: ${concurrency}`);
  return Number(text);
}

/** Verteilt native Browsertests deterministisch nach Gewicht auf N Shards (ohne Verlust/Duplikat). */
export function selectWorkerBrowserShard(tests, shard) {
  const parsed = parseWorkerBrowserShard(shard);
  if (!parsed || parsed.total === 1) return [...tests];
  const buckets = Array.from({ length: parsed.total }, () => ({ weight: 0, files: [] }));
  const weighted = [...tests].sort((left, right) => {
    const leftWeight = workerBrowserWeights.get(posix.basename(left)) ?? 20;
    const rightWeight = workerBrowserWeights.get(posix.basename(right)) ?? 20;
    return rightWeight - leftWeight || left.localeCompare(right);
  });
  for (const file of weighted) {
    let target = buckets[0];
    for (const bucket of buckets) if (bucket.weight < target.weight) target = bucket;
    target.files.push(file);
    target.weight += workerBrowserWeights.get(posix.basename(file)) ?? 20;
  }
  return buckets[parsed.index - 1].files.sort();
}

export function buildWorkerBrowserMatrix(workerBrowserTests) {
  if (!Array.isArray(workerBrowserTests) || workerBrowserTests.length === 0) return [];
  const total = workerBrowserTests.length >= 8 ? 4 : workerBrowserTests.length >= 4 ? 2 : 1;
  return Array.from({ length: total }, (_, index) => ({ shard: `${index + 1}/${total}` }));
}

/** Dieselben konkreten Befehle werden lokal und in CI verwendet. */
export function marketplaceCheckCommands(kind, plan, { shard, concurrency } = {}) {
  if (
    !plan ||
    typeof plan.extensionRequired !== 'boolean' ||
    !Array.isArray(plan.workerBrowserTests)
  )
    throw new Error('Ungültiger Marketplace-Prüfplan.');
  if (kind === 'extension') {
    return plan.extensionRequired
      ? [
          ['scripts/kleinanzeigen-extension-browser.mjs'],
          ['scripts/kleinanzeigen-publication-browser.mjs'],
        ]
      : [];
  }
  if (kind !== 'worker-browser') throw new Error(`Unbekannte Marketplace-Prüfung: ${kind}`);
  const tests = [...new Set(plan.workerBrowserTests)].sort();
  if (
    tests.some(
      (path) =>
        typeof path !== 'string' ||
        !/^services\/marketplace-worker\/test\/browser\/[a-z0-9-]+\.browser\.test\.ts$/u.test(
          path,
        ) ||
        path.endsWith('/camoucat-session.browser.test.ts'),
    )
  )
    throw new Error('Ungültige native Worker-Browserauswahl.');
  const limit = parseWorkerBrowserConcurrency(concurrency);
  const selected = selectWorkerBrowserShard(tests, shard);
  return selected.length
    ? [['--experimental-strip-types', '--test', `--test-concurrency=${limit}`, ...selected]]
    : [];
}

/** Auswahl und Bau der tatsächlich geprüften Images bleiben ein gemeinsamer Befehl. */
export function marketplaceImageCommands(plan, imageTag = 'ci', { cache } = {}) {
  if (
    typeof plan?.workerImageRequired !== 'boolean' ||
    typeof plan?.sessionImageRequired !== 'boolean' ||
    (plan.workerImageRequired && !plan.sessionImageRequired)
  )
    throw new Error('Ungültige Imageauswahl.');
  if (!/^[a-zA-Z0-9_.-]+$/u.test(imageTag)) throw new Error('Ungültiger Imagetag.');
  if (cache !== undefined && cache !== null && cache !== '' && cache !== 'gha')
    throw new Error(`Ungültiger Imagecache: ${cache}`);
  const useGhaCache = cache === 'gha';
  const cacheArgs = (scope, extraFrom = []) =>
    useGhaCache
      ? [
          ...extraFrom.flatMap((source) => ['--cache-from', `type=gha,scope=${source}`]),
          '--cache-from',
          `type=gha,scope=${scope}`,
          '--cache-to',
          `type=gha,scope=${scope},mode=max`,
        ]
      : [];
  const workerImage = `ghcr.io/grischatdev/flipbase-marketplace-worker:${imageTag}`;
  const brokerImage = `ghcr.io/grischatdev/flipbase-chromium-broker:${imageTag}`;
  const sessionImage = `ghcr.io/grischatdev/flipbase-chromium-session:${imageTag}`;
  const commands = [];
  if (plan.workerImageRequired) {
    commands.push([
      'docker',
      [
        'buildx',
        'build',
        '--load',
        ...cacheArgs('marketplace-worker'),
        '--file',
        'services/marketplace-worker/Dockerfile',
        '--tag',
        workerImage,
        '.',
      ],
    ]);
    commands.push([
      'docker',
      [
        'buildx',
        'build',
        '--load',
        ...cacheArgs('marketplace-broker', ['marketplace-worker']),
        '--file',
        'services/marketplace-worker/Dockerfile',
        '--target',
        'chromium-broker',
        '--tag',
        brokerImage,
        '.',
      ],
    ]);
  }
  if (plan.sessionImageRequired)
    commands.push([
      'docker',
      [
        'buildx',
        'build',
        '--load',
        ...cacheArgs('marketplace-session'),
        '--file',
        'services/marketplace-worker/Dockerfile.chromium-session',
        '--build-context',
        'pilot=tools/cloud-browser-pilot',
        '--build-context',
        'extension=tools/flipbase-extension',
        '--build-context',
        'shared=supabase/functions/_shared',
        '--tag',
        sessionImage,
        'services/marketplace-worker',
      ],
    ]);
  // Import-Smoke vor jeder teuren Browser-/Brokerprüfung ausführen.
  const checks = [...marketplaceImageChecks].sort(
    (a, b) => Number(b.id === 'session-imports') - Number(a.id === 'session-imports'),
  );
  for (const check of checks)
    if (check.kind === 'worker' ? plan.workerImageRequired : plan.sessionImageRequired)
      commands.push(['bash', ['scripts/check-marketplace-images.sh', check.id]]);
  return {
    commands,
    env: {
      WORKER_IMAGE: workerImage,
      BROKER_IMAGE: brokerImage,
      SESSION_IMAGE: sessionImage,
      FLIPBASE_MARKETPLACE_IMAGE: workerImage,
      FLIPBASE_CHROMIUM_BROKER_IMAGE: brokerImage,
      MARKETPLACE_CHROMIUM_IMAGE: sessionImage,
    },
  };
}

export async function runMarketplaceChecks(
  kind,
  plan,
  { repository = process.cwd(), environment = process.env } = {},
) {
  const imagePlan =
    kind === 'images'
      ? marketplaceImageCommands(
          plan,
          environment.GITHUB_SHA ? `sha-${environment.GITHUB_SHA}` : 'ci',
          { cache: environment.MARKETPLACE_IMAGE_CACHE || undefined },
        )
      : null;
  const commands =
    imagePlan?.commands ??
    marketplaceCheckCommands(kind, plan, {
      shard: environment.WORKER_BROWSER_SHARD || undefined,
      concurrency: environment.WORKER_BROWSER_CONCURRENCY || undefined,
    }).map((args) => [process.execPath, args]);
  if (imagePlan && commands.length) assertMarketplaceImageRunner(environment);
  const env = {
    ...environment,
    PATH: [dirname(process.execPath), environment.PATH].filter(Boolean).join(delimiter),
    ...imagePlan?.env,
  };
  let sessionBuilt = false;
  for (const [command, arguments_] of commands) {
    try {
      await new Promise((resolveRun, rejectRun) => {
        const child = spawn(command, arguments_, { cwd: repository, env, stdio: 'inherit' });
        child.once('error', rejectRun);
        child.once('exit', (code, signal) => {
          if (code === 0) return resolveRun();
          const error = new Error(`Marketplace-Prüfung fehlgeschlagen (${signal ?? code}).`);
          error.exitCode = Number.isInteger(code) && code > 0 ? code : 1;
          rejectRun(error);
        });
      });
      if (
        command === 'docker' &&
        arguments_.includes('services/marketplace-worker/Dockerfile.chromium-session')
      )
        sessionBuilt = true;
    } catch (error) {
      if (imagePlan && sessionBuilt) {
        await new Promise((resolveDiagnostics) => {
          const diagnostic = spawn(
            'bash',
            ['scripts/check-marketplace-images.sh', 'session-diagnostics'],
            { cwd: repository, env, stdio: 'inherit' },
          );
          diagnostic.once('error', resolveDiagnostics);
          diagnostic.once('exit', resolveDiagnostics);
        });
      }
      throw error;
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (!process.env.MARKETPLACE_CHECK_PLAN) throw new Error('MARKETPLACE_CHECK_PLAN fehlt.');
    await runMarketplaceChecks(process.argv[2], JSON.parse(process.env.MARKETPLACE_CHECK_PLAN));
  } catch (error) {
    console.error(error);
    process.exitCode = Number.isInteger(error.exitCode) && error.exitCode > 0 ? error.exitCode : 1;
  }
}
