import { execFile } from 'node:child_process';
import { appendFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { isCiToolingPath } from './ci-tooling-paths.mjs';

const execFileAsync = promisify(execFile);
const zeroSha = '0000000000000000000000000000000000000000';
const commitShaPattern = /^[0-9a-f]{40}$/i;

async function git(repository, arguments_) {
  return execFileAsync('git', arguments_, {
    cwd: repository,
    encoding: 'utf8',
  });
}

async function commitExists(repository, commit) {
  try {
    await git(repository, ['cat-file', '-e', `${commit}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

async function directParent(repository, headSha) {
  try {
    const { stdout } = await git(repository, ['rev-parse', '--verify', `${headSha}^`]);
    const parent = stdout.trim();
    return commitShaPattern.test(parent) ? parent : null;
  } catch {
    return null;
  }
}

/** Ermittelt die geänderten Pfade für den von GitHub vorgegebenen Vergleich. */
export async function detectChangedPaths({
  repository = process.cwd(),
  eventName,
  prBaseSha,
  pushBeforeSha,
  headSha,
}) {
  if (!commitShaPattern.test(headSha ?? '') || !(await commitExists(repository, headSha))) {
    throw new Error(`HEAD-Commit ist nicht auflösbar: ${headSha ?? '<leer>'}`);
  }

  let baseSha;
  if (eventName === 'pull_request') {
    baseSha = prBaseSha;
  } else if (eventName === 'push') {
    baseSha = pushBeforeSha;
  } else {
    return null;
  }

  if (!baseSha || baseSha === zeroSha) {
    baseSha = await directParent(repository, headSha);
    if (!baseSha) return null;
  }

  if (!commitShaPattern.test(baseSha) || !(await commitExists(repository, baseSha))) {
    throw new Error(`Vergleichscommit ist nicht auflösbar: ${baseSha}`);
  }

  const { stdout } = await git(repository, [
    'diff',
    '--name-only',
    '--no-renames',
    baseSha,
    headSha,
  ]);
  return stdout.split(/\r?\n/u).filter(Boolean);
}

const sharedValidationPaths = new Set([
  '.github/workflows/ci.yml',
  'package.json',
  'package-lock.json',
  'scripts/detect-supabase-changes.mjs',
  'scripts/detect-supabase-changes.test.mjs',
  'scripts/required-checks.mjs',
  'scripts/required-checks.test.mjs',
  'scripts/reuse-pr-checks.mjs',
  'scripts/reuse-pr-checks.test.mjs',
  'scripts/preflight.mjs',
  'scripts/preflight.test.mjs',
  'scripts/check-local-migrations.mjs',
  'scripts/check-local-migrations.test.mjs',
  'scripts/ci-checks.mjs',
  'scripts/ci-checks.test.mjs',
]);

const migrationDeploymentPaths = new Set([
  'deploy/deploy.sh',
  'deploy/apply-release-migrations.sh',
  'deploy/migration-backup.sh',
  'scripts/package-migrations.mjs',
  'scripts/package-migrations.test.mjs',
  'scripts/check-migration-changes.mjs',
  'scripts/check-migration-changes.test.mjs',
  'scripts/check-migration-transactions.sh',
  'deploy/docker-compose.app.yml',
  'docker/Dockerfile',
  '.dockerignore',
  'scripts/deploy-script.test.mjs',
  'scripts/release-migrations.test.mjs',
  'scripts/migration-backup.test.mjs',
]);

function isDocumentationOnly(path) {
  return path.startsWith('docs/') || (!path.includes('/') && path.endsWith('.md'));
}

/**
 * Der Marketplace-Worker ist ein eigenes Paket mit eigenem Abbild. Seine Typen, Tests und sein
 * Bau laufen bei passenden Änderungen im Qualitäts-Job, sein Abbild im wiederverwendbaren Workflow. Nur diese Dateien
 * werden auch von Anwendungscode, Anwendungstests, E2E-Tests oder der Erweiterung (direkt oder
 * über Laufzeitimporte) eingebunden und bleiben deshalb anwendungsrelevant. Ein Test in
 * affected-tests.test.mjs belegt, dass keine weitere Worker-Datei Anwendungstests auswählt.
 */
export const workerPathsUsedByApplication = [
  'services/marketplace-worker/src/browser-step-limit.ts',
  'services/marketplace-worker/src/marketplace-account-action-payload.ts',
  'services/marketplace-worker/src/supabase-marketplace-account-action-store.ts',
  'services/marketplace-worker/src/vinted-browser-challenge.ts',
  'services/marketplace-worker/src/vinted-browser-listing-category.ts',
  'services/marketplace-worker/src/vinted-browser-listing-extras.ts',
  'services/marketplace-worker/src/vinted-browser-listing-fields.ts',
  'services/marketplace-worker/src/vinted-browser-listing-form.ts',
  'services/marketplace-worker/src/vinted-browser-listing-item.ts',
  'services/marketplace-worker/src/vinted-browser-listing-photo-order.ts',
  'services/marketplace-worker/src/vinted-browser-listing-photos.ts',
  'services/marketplace-worker/src/vinted-browser-photo-export.ts',
  'services/marketplace-worker/src/vinted-browser-reader.ts',
  'services/marketplace-worker/src/vinted-listing-contracts.ts',
  'services/marketplace-worker/src/vinted-listing-form-controls.ts',
  'services/marketplace-worker/src/vinted-listing-form-mapping.ts',
  'services/marketplace-worker/src/vinted-listing-photo-look.ts',
  'services/marketplace-worker/src/vinted-listing-photo-variants.ts',
  'services/marketplace-worker/src/vinted-listing-read-error.ts',
  'services/marketplace-worker/src/vinted-negotiation-contracts.ts',
  'services/marketplace-worker/src/vinted-profile-contracts.ts',
  'services/marketplace-worker/test/fixtures/',
];

function isWorkerOnly(path) {
  return (
    path.startsWith('services/marketplace-worker/') &&
    !workerPathsUsedByApplication.some((shared) => path.startsWith(shared))
  );
}

function selectsPath(path, prefix) {
  return path.startsWith(prefix) || sharedValidationPaths.has(path);
}

export function pathsSelectPush(paths) {
  return (
    paths === null ||
    paths.some(
      (path) =>
        !isCiToolingPath(path) &&
        (sharedValidationPaths.has(path) ||
          path.startsWith('services/push-worker/') ||
          path.startsWith('supabase/functions/push-') ||
          path.startsWith('supabase/functions/beta-register/') ||
          path.startsWith('supabase/functions/cloud-billing/') ||
          path.startsWith('supabase/functions/ai-connection/') ||
          path.startsWith('supabase/functions/ebay-order-observer/') ||
          path.startsWith('supabase/functions/provider-interface-probe/') ||
          path.startsWith('supabase/functions/_shared/') ||
          /^supabase\/schemas\/47[012]_web_push_/u.test(path) ||
          [
            'deploy/deploy.sh',
            'deploy/Caddyfile',
            'deploy/docker-compose.ai-connections.yml',
            'docker/Dockerfile',
            '.dockerignore',
            'scripts/package-push-functions.mjs',
          ].includes(path) ||
          path.startsWith('deploy/docker-compose.push') ||
          path.startsWith('deploy/push-main/')),
    )
  );
}

export function classifyChanges(paths) {
  if (paths === null) {
    return {
      application: true,
      application_tests: true,
      supabase: true,
      sniper: true,
      documentation_only: false,
    };
  }

  const runtimePaths = paths.filter((path) => !isCiToolingPath(path));
  return {
    // Über die Release-Auswahl laufen auch SQL-Paket und Versionsprüfung. Reine
    // Worker-Änderungen verändern weder Web-Abbild noch SQL-Paket und lösen sie nicht aus.
    application: runtimePaths.some((path) => !isDocumentationOnly(path) && !isWorkerOnly(path)),
    // Nur eigenständige Dienstpakete sind sicher vom Frontend abgrenzbar.
    // Unbekannte oder gemischte Änderungen bleiben im vollständigen Prüfumfang.
    application_tests: runtimePaths.some(
      (path) =>
        !isDocumentationOnly(path) && !path.startsWith('services/sniper/') && !isWorkerOnly(path),
    ),
    supabase: runtimePaths.some(
      (path) =>
        selectsPath(path, 'supabase/') ||
        migrationDeploymentPaths.has(path) ||
        path === 'scripts/db-test-fixture.test.mjs' ||
        path === 'scripts/prepare-db-tests.mjs' ||
        path === 'scripts/schema-functions.mjs',
    ),
    sniper: runtimePaths.some((path) => selectsPath(path, 'services/sniper/')),
    // Ein unbekannter Vergleich oder ein leerer Diff darf den Qualitätsjob nicht ersetzen.
    documentation_only: paths.length > 0 && paths.every(isDocumentationOnly),
  };
}

async function main() {
  const event = {
    eventName: process.env.EVENT_NAME,
    prBaseSha: process.env.PR_BASE_SHA,
    pushBeforeSha: process.env.PUSH_BEFORE_SHA,
    headSha: process.env.HEAD_SHA,
  };

  const paths = await detectChangedPaths(event);
  const changes = classifyChanges(paths);

  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) throw new Error('GITHUB_OUTPUT fehlt.');
  await appendFile(
    outputPath,
    `application=${changes.application}\nsupabase=${changes.supabase}\nsniper=${changes.sniper}\napplication_tests=${changes.application_tests}\npush=${pathsSelectPush(paths)}\ndocumentation_only=${changes.documentation_only}\n`,
    'utf8',
  );
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
