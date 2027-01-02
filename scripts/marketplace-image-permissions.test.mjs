import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  marketplaceReleaseManifest,
  planMarketplaceRelease as planMarketplaceReleaseImplementation,
  publicMarketplaceImage,
  publicationReceipt,
  publisherJobLogs,
} from './marketplace-release.mjs';

function planMarketplaceRelease(environment, options = {}) {
  let elapsed = 0;
  return planMarketplaceReleaseImplementation(environment, {
    now: () => elapsed,
    wait: async (milliseconds) => {
      elapsed += milliseconds;
    },
    ...options,
  });
}

const workflow = await readFile(
  new URL('../.github/workflows/marketplace-worker-image.yml', import.meta.url),
  'utf8',
);
const publisher = await readFile(
  new URL('../.github/workflows/marketplace-image-publish.yml', import.meta.url),
  'utf8',
);
const ci = await readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
const jobHeaders = (source) =>
  source
    .split(/^jobs:\s*$/m)[1]
    .split(/(?=^  [a-z][\w-]*:\s*$)/m)
    .filter((block) => block.trim())
    .map((block) => block.split(/^    steps:/m)[0]);
const verificationHeaders = jobHeaders(workflow);
const publicationHeaders = jobHeaders(publisher);

test('wiederverwendete Imageprüfung erhält in sämtlichen Jobs ausschließlich Leserechte', () => {
  assert.match(workflow, /^permissions:\r?\n  contents: read\r?\n(?!  )/m);
  // GitHub validiert alle Jobs des aufgerufenen Workflows vor ihren if-Bedingungen.
  assert.doesNotMatch(workflow, /packages:\s*write/u);
  assert.equal(verificationHeaders.length, 1);
  for (const header of verificationHeaders) {
    assert.match(header, /^    permissions:\r?\n      contents: read\r?\n(?!      )/m);
    assert.doesNotMatch(header, /packages:|secrets:|environment:/);
  }
  assert.match(workflow, /^  workflow_call:$/m);
  assert.doesNotMatch(workflow, /^  (?:workflow_dispatch|pull_request|push):$/m);
  assert.doesNotMatch(workflow, /docker\/login-action|docker push|secrets\.GITHUB_TOKEN/u);
  assert.match(ci, /^permissions:\r?\n  contents: read\r?\n(?!  )/m);
  const caller = ci.slice(ci.indexOf('  marketplace-images:'), ci.indexOf('  pwa:'));
  assert.doesNotMatch(caller, /packages:|secrets:/);
  assert.match(caller, /uses: \.\/\.github\/workflows\/marketplace-worker-image\.yml/u);
});

test('nur der getrennte master-Publisher erhält nach freigegebenem Plan Schreibrechte', () => {
  assert.match(publisher, /^on:\r?\n  workflow_dispatch:$/m);
  assert.match(publisher, /^  workflow_call:$/m);
  assert.doesNotMatch(publisher, /^  (?:pull_request|push):$/m);
  assert.equal(publicationHeaders.length, 4);
  assert.match(
    publicationHeaders[0],
    /^    if: github.repository == 'GrischaTDev\/flipbase' && github.ref == 'refs\/heads\/master' && \(github.event_name == 'push' \|\| github.event_name == 'workflow_dispatch'\)$/m,
  );
  const publishHeader = publicationHeaders.find((header) => /^  publish:/m.test(header));
  assert.match(publishHeader, /^    needs: plan$/m);
  assert.match(publishHeader, /^    if: needs.plan.outputs.operation == 'release'$/m);
  assert.match(
    publishHeader,
    /^    permissions:\r?\n      contents: read\r?\n      packages: write$/m,
  );
  assert.equal(publisher.match(/packages: write/gu)?.length, 1);
  assert.doesNotMatch(publisher, /pull_request_target|workflow_run|continue-on-error|push: true/);
  assert.match(publisher, /selectMarketplaceChecks\(null\)/u);
  const orderedSteps = [
    'node scripts/run-marketplace-checks.mjs extension',
    'node scripts/run-marketplace-checks.mjs worker-browser',
    'run: node scripts/run-marketplace-checks.mjs images',
    'uses: docker/login-action@',
    'docker push "$image"',
    'push_image "ghcr.io/grischatdev/flipbase-marketplace-worker:sha-$GITHUB_SHA"',
    'push_image "ghcr.io/grischatdev/flipbase-chromium-broker:sha-$GITHUB_SHA"',
    'push_image "ghcr.io/grischatdev/flipbase-chromium-session:sha-$GITHUB_SHA"',
  ].map((step) => publisher.indexOf(step));
  assert.ok(orderedSteps.every((position) => position >= 0));
  assert.deepEqual(
    orderedSteps,
    [...orderedSteps].sort((left, right) => left - right),
  );
  assert.equal(publisher.match(/^\s+docker push /gmu)?.length, 1);
  assert.equal(publisher.match(/^\s+push_image /gmu)?.length, 3);
  assert.match(publisher, /"workerImageRequired":true,"sessionImageRequired":true/u);
  assert.match(publisher, /^  cancel-in-progress: false$/m);
  assert.match(workflow, /cancel-in-progress: \$\{\{ github.event_name == 'pull_request' \}\}/);
  for (const source of [workflow, publisher]) assert.match(source, /persist-credentials: false/);
});

test('Erweiterung läuft als eigener Job einmal und wird vor Veröffentlichung sowie im Aggregat geprüft', () => {
  const browser = ci.slice(ci.indexOf('  browser-smoke:'), ci.indexOf('  extension:'));
  assert.doesNotMatch(
    browser,
    /kleinanzeigen-extension-browser|kleinanzeigen-publication-browser|run-marketplace-checks.mjs extension/,
  );
  assert.equal(ci.match(/run-marketplace-checks\.mjs extension/gu)?.length, 1);
  for (const job of ['  image:', '  required-checks:']) {
    const block = ci.slice(ci.indexOf(job)).split(/(?=^  [a-z][\w-]*:\s*$)/m)[0];
    assert.match(block, /needs:\s*\[[^\]]*extension[^\]]*worker-browser[^\]]*marketplace-images/);
    assert.match(block, /EXTENSION_RESULT: \$\{\{ needs.extension.result \}\}/);
    assert.match(block, /WORKER_BROWSER_RESULT: \$\{\{ needs.worker-browser.result \}\}/);
    assert.match(block, /MARKETPLACE_IMAGES_RESULT: \$\{\{ needs.marketplace-images.result \}\}/);
  }
});

test('beide Imagejobs behalten den wegwerfbaren gehosteten Ubuntu-Runner', () => {
  const headers = [...verificationHeaders, ...publicationHeaders];
  assert.equal(headers.length, 5);
  for (const header of headers) assert.match(header, /^    runs-on: ubuntu-24\.04$/m);
  for (const source of [workflow, publisher])
    assert.doesNotMatch(source, /(?:RUNNER_ENVIRONMENT|RUNNER_OS|GITHUB_ACTIONS):/);
});

test('automatischer Marketplace-Aufrufer wartet auf ausgewählte Prüfungen und Webmigrationen', () => {
  const caller = ci.slice(ci.indexOf('  marketplace-release:'), ci.indexOf('  release:'));
  assert.match(caller, /needs: \[changes, required-checks, deploy\]/u);
  assert.match(caller, /github.event_name == 'push' && github.ref == 'refs\/heads\/master'/u);
  assert.match(caller, /needs.required-checks.result == 'success'/u);
  assert.match(caller, /needs.deploy.result == 'success' \|\| needs.deploy.result == 'skipped'/u);
  assert.match(
    caller,
    /worker_image_required == 'true' \|\| needs.changes.outputs.session_image_required == 'true'/u,
  );
  assert.match(caller, /contents: read\n      actions: read\n      packages: write/u);
  assert.match(caller, /uses: \.\/\.github\/workflows\/marketplace-image-publish\.yml/u);
  assert.doesNotMatch(caller, /secrets: inherit|continue-on-error/u);
});

test('Marketplace-Aufrufer übergibt genau die beiden deklarierten Deployment-Secrets', () => {
  const caller = ci.slice(ci.indexOf('  marketplace-release:'), ci.indexOf('  release:'));
  const passed = [...caller.matchAll(/^      ([A-Z_]+): \$\{\{ secrets\.([A-Z_]+) \}\}$/gmu)];
  assert.deepEqual(
    passed.map(([, target, source]) => [target, source]),
    [
      ['MARKETPLACE_DEPLOY_SSH_KEY', 'MARKETPLACE_DEPLOY_SSH_KEY'],
      ['MARKETPLACE_DEPLOY_KNOWN_HOSTS', 'MARKETPLACE_DEPLOY_KNOWN_HOSTS'],
    ],
  );
  const declaration = publisher.split('  workflow_call:')[1].split(/^jobs:/mu)[0];
  assert.deepEqual(
    [...declaration.matchAll(/^      ([A-Z_]+):\r?\n        required: true$/gmu)].map(
      ([, name]) => name,
    ),
    ['MARKETPLACE_DEPLOY_SSH_KEY', 'MARKETPLACE_DEPLOY_KNOWN_HOSTS'],
  );
});

test('Publisher übernimmt Erweiterungs- und Workerbrowserprüfung nur mit CI-Nachweis aus dem Push', () => {
  const declaration = publisher.split('  workflow_call:')[1].split(/^jobs:/mu)[0];
  assert.match(
    declaration,
    /^    inputs:\n      pr_checks_reused:\n        description: [^\n]+\n        type: boolean\n        default: false\n        required: false\n    secrets:$/mu,
  );
  // Manuelle Läufe kennen den Eingang nicht und prüfen deshalb immer vollständig.
  const manual = publisher.split('  workflow_dispatch:')[1].split('  workflow_call:')[0];
  assert.doesNotMatch(manual, /pr_checks_reused/u);
  assert.equal(publisher.match(/inputs\.pr_checks_reused/gu)?.length, 1);
  const step = publisher
    .split('      - name: Check local extension and worker forms before manual publication')[1]
    .split('      - name: ')[0];
  assert.match(
    step,
    /^          PR_CHECKS_REUSED: \$\{\{ github.event_name == 'push' && inputs.pr_checks_reused == true \}\}$/mu,
  );
  const shortcut = step.indexOf('if [ "$PR_CHECKS_REUSED" = "true" ]; then');
  assert.ok(shortcut >= 0);
  for (const command of [
    'npm ci --ignore-scripts',
    'selectMarketplaceChecks(null)',
    'node scripts/run-marketplace-checks.mjs extension',
    'node scripts/run-marketplace-checks.mjs worker-browser',
  ])
    assert.ok(
      step.indexOf(command) > shortcut,
      `Vollprüfung bleibt hinter dem Nachweis: ${command}`,
    );
  const caller = ci.slice(ci.indexOf('  marketplace-release:'), ci.indexOf('  release:'));
  assert.deepEqual(
    [...caller.matchAll(/^    with:\n((?:      [^\n]+\n)+)/gmu)].map(([, inputs]) => inputs),
    ["      pr_checks_reused: ${{ needs.changes.outputs.tests_reused == 'true' }}\n"],
  );
});

test(
  'Publisher-Prüfschritt überspringt nur mit Nachweis und prüft sonst vollständig',
  { skip: process.platform !== 'linux' ? 'Die echte CI-Shellprüfung benötigt Linux.' : false },
  async () => {
    const script = deploymentShellStep(
      'Check local extension and worker forms before manual publication',
    );
    for (const reused of ['true', 'false', '']) {
      const directory = await mkdtemp(join(tmpdir(), 'flipbase-marketplace-reuse-'));
      try {
        const bin = join(directory, 'bin');
        const calls = join(directory, 'calls');
        const summary = join(directory, 'summary');
        await mkdir(bin);
        // Jeder echte Prüfbefehl wird protokolliert und schlägt fehl.
        for (const tool of ['npm', 'npx', 'node'])
          await writeFile(join(bin, tool), `#!/bin/sh\necho "${tool} $*" >> "${calls}"\nexit 7\n`, {
            mode: 0o755,
          });
        const result = spawnSync(
          'bash',
          ['--noprofile', '--norc', '-e', '-o', 'pipefail', '-c', script],
          {
            encoding: 'utf8',
            env: {
              PATH: `${bin}:${process.env.PATH}`,
              PR_CHECKS_REUSED: reused,
              GITHUB_STEP_SUMMARY: summary,
              FLIPBASE_WORKER_BROWSERS_PATH: join(directory, 'browsers'),
            },
          },
        );
        assert.equal(result.error, undefined);
        const invoked = await readFile(calls, 'utf8').catch(() => '');
        if (reused === 'true') {
          assert.equal(result.status, 0);
          assert.equal(invoked, '');
          assert.match(await readFile(summary, 'utf8'), /PR-Nachweis für denselben Dateibaum/u);
        } else {
          // Ohne Nachweis startet sofort die bisherige Vollprüfung mit npm ci.
          assert.notEqual(result.status, 0);
          assert.equal(invoked, 'npm ci --ignore-scripts\n');
        }
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    }
  },
);

function deploymentShellStep(name) {
  const step = publisher.split(`      - name: ${name}`)[1]?.split('      - name: ')[0];
  const script = step?.split('        run: |')[1];
  assert.ok(script, `Der echte Shellschritt fehlt: ${name}`);
  return script.replace(/^          /gmu, '');
}

test(
  'fehlende Marketplace-SSH-Werte brechen vor jeder Datei und Übergabe an Folgeschritte ab',
  { skip: process.platform !== 'linux' ? 'Die echte CI-Shellprüfung benötigt Linux.' : false },
  async () => {
    const script = deploymentShellStep('Set up the restricted Marketplace SSH identity');
    for (const [key, hosts] of [
      ['', ''],
      ['', 'fixture-host'],
      ['fixture-key', ''],
    ]) {
      const directory = await mkdtemp(join(tmpdir(), 'flipbase-marketplace-missing-'));
      try {
        const result = spawnSync(
          'bash',
          ['--noprofile', '--norc', '-e', '-o', 'pipefail', '-c', script],
          {
            encoding: 'utf8',
            env: {
              PATH: process.env.PATH,
              RUNNER_TEMP: directory,
              GITHUB_ENV: join(directory, 'job-environment'),
              SSH_KEY: key,
              KNOWN_HOSTS: hosts,
            },
          },
        );
        assert.equal(result.error, undefined);
        assert.notEqual(
          result.status,
          0,
          'Leere Werte dürfen keinen erfolgreichen Schritt ergeben.',
        );
        assert.deepEqual(
          await readdir(directory),
          [],
          'Kein unvollständiges SSH-Paket weiterreichen.',
        );
        for (const value of [key, hosts].filter(Boolean))
          assert.ok(!`${result.stdout}${result.stderr}`.includes(value));
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    }
  },
);

test(
  'vollständige Marketplace-SSH-Werte bleiben privat und werden nach Gebrauch entfernt',
  { skip: process.platform !== 'linux' ? 'Die echte CI-Shellprüfung benötigt Linux.' : false },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'flipbase-marketplace-identity-'));
    const key = 'fixture-private-key\nsecond-line\n';
    const hosts = 'fixture-host ssh-ed25519 fixture-public-key\n';
    const environment = {
      PATH: process.env.PATH,
      RUNNER_TEMP: directory,
      GITHUB_ENV: join(directory, 'job-environment'),
      SSH_KEY: key,
      KNOWN_HOSTS: hosts,
    };
    try {
      const result = spawnSync(
        'bash',
        [
          '--noprofile',
          '--norc',
          '-e',
          '-o',
          'pipefail',
          '-c',
          deploymentShellStep('Set up the restricted Marketplace SSH identity'),
        ],
        { encoding: 'utf8', env: environment },
      );
      assert.equal(result.status, 0, result.stderr);
      const jobEnvironment = await readFile(environment.GITHUB_ENV, 'utf8');
      const identity = /^MARKETPLACE_SSH_DIR=(.+)\n$/u.exec(jobEnvironment)?.[1];
      assert.ok(identity?.startsWith(`${directory}/marketplace-ssh.`));
      assert.equal(await readFile(join(identity, 'id_ed25519'), 'utf8'), `${key}\n`);
      assert.equal(await readFile(join(identity, 'known_hosts'), 'utf8'), `${hosts}\n`);
      assert.equal((await stat(identity)).mode & 0o777, 0o700);
      for (const filename of ['id_ed25519', 'known_hosts'])
        assert.equal((await stat(join(identity, filename))).mode & 0o777, 0o600);
      assert.equal(`${result.stdout}${result.stderr}`, '');
      const cleanup = spawnSync(
        'bash',
        [
          '--noprofile',
          '--norc',
          '-e',
          '-o',
          'pipefail',
          '-c',
          deploymentShellStep('Remove the temporary SSH identity'),
        ],
        { encoding: 'utf8', env: { ...environment, MARKETPLACE_SSH_DIR: identity } },
      );
      assert.equal(cleanup.status, 0, cleanup.stderr);
      assert.deepEqual(await readdir(directory), ['job-environment']);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test('nur der freigeschaltete production-Job erhält den eigenen Hostschlüssel und feste SSH-Befehle', () => {
  const beforeDeploy = publisher.slice(publisher.indexOf('jobs:'), publisher.indexOf('  deploy:'));
  const deploy = publisher.slice(publisher.indexOf('  deploy:'));
  assert.doesNotMatch(beforeDeploy, /MARKETPLACE_DEPLOY_SSH_KEY|DEPLOY_KNOWN_HOSTS|\bssh /u);
  assert.match(deploy, /environment:\n      name: marketplace-production/u);
  assert.match(deploy, /secrets.MARKETPLACE_DEPLOY_KNOWN_HOSTS/u);
  assert.match(deploy, /group: deploy-production\n      cancel-in-progress: false/u);
  assert.match(deploy, /DEPLOY_ENABLED: \$\{\{ vars.MARKETPLACE_DEPLOY_ENABLED \}\}/u);
  assert.match(deploy, /if: steps.enabled.outputs.enabled == 'true'/u);
  assert.match(deploy, /secrets.MARKETPLACE_DEPLOY_SSH_KEY/u);
  assert.doesNotMatch(
    deploy,
    /secrets\.DEPLOY_SSH_KEY|packages: write|StrictHostKeyChecking=no|ssh-keyscan/u,
  );
  assert.match(deploy, /marketplace-deploy-v1/u);
  assert.match(deploy, /marketplace-status-v1 < \/dev\/null/u);
  assert.match(deploy, /-o IdentitiesOnly=yes -o StrictHostKeyChecking=yes/u);
  assert.match(deploy, /-o ForwardAgent=no -o RequestTTY=no/u);
  assert.ok(deploy.indexOf('marketplace-release.mjs check') < deploy.indexOf('SSH_KEY:'));
  assert.match(deploy, /Remove the temporary SSH identity/u);
});

const releaseSha = '8'.repeat(40);
const currentSha = 'a'.repeat(40);
const releaseEnvironment = {
  GITHUB_REPOSITORY: 'GrischaTDev/flipbase',
  GITHUB_REF: 'refs/heads/master',
  GITHUB_SHA: currentSha,
  GITHUB_EVENT_NAME: 'push',
  GITHUB_RUN_ID: '123',
  GITHUB_RUN_ATTEMPT: '1',
};
const checkedJob = { name: 'Required checks', status: 'completed', conclusion: 'success' };
const publicationJob = {
  id: 789,
  status: 'completed',
  conclusion: 'success',
  steps: [
    'Check local extension and worker forms before manual publication',
    'Build and check selected marketplace images',
    'Publish verified marketplace images',
  ].map((name) => ({
    name,
    status: 'completed',
    conclusion: 'success',
    started_at: '2026-10-29T12:00:00Z',
    completed_at: '2026-10-29T12:00:10Z',
  })),
};
const receiptFixture = {
  job_id: publicationJob.id,
  worker_digest: `sha256:${'1'.repeat(64)}`,
  broker_digest: `sha256:${'2'.repeat(64)}`,
  session_digest: `sha256:${'3'.repeat(64)}`,
};
const publicationLogFixture = [
  ['flipbase-marketplace-worker', receiptFixture.worker_digest],
  ['flipbase-chromium-broker', receiptFixture.broker_digest],
  ['flipbase-chromium-session', receiptFixture.session_digest],
]
  .flatMap(([name, digest]) => [
    `2026-10-29T12:00:01.1234567Z The push refers to repository [ghcr.io/grischatdev/${name}]`,
    `2026-10-29T12:00:02.1234567Z sha-${releaseSha}: digest: ${digest} size: 2617`,
  ])
  .join('\n');
const publicationLogs = async (id) => {
  assert.equal(id, publicationJob.id);
  return publicationLogFixture;
};
function runFixture(sha = currentSha, overrides = {}) {
  return {
    id: 123,
    run_attempt: 1,
    head_sha: sha,
    head_branch: 'master',
    head_repository: { full_name: 'GrischaTDev/flipbase' },
    event: 'push',
    path: '.github/workflows/ci.yml',
    status: 'completed',
    conclusion: 'success',
    ...overrides,
  };
}

function releaseApi({
  master = currentSha,
  run = runFixture(),
  expectedAttempt = '1',
  jobs = [checkedJob],
  publications = [publicationJob],
  overrides = {},
} = {}) {
  return async (path) => {
    if (Object.hasOwn(overrides, path)) return overrides[path];
    if (path === 'git/ref/heads/master')
      return { ref: 'refs/heads/master', object: { type: 'commit', sha: master } };
    if (path === `actions/runs/123/attempts/${expectedAttempt}`) return run;
    if (path === 'actions/runs/123/jobs?filter=latest&per_page=100&page=1') return { jobs };
    if (path === `compare/${releaseSha}...${currentSha}`)
      return {
        status: 'ahead',
        base_commit: { sha: releaseSha },
        merge_base_commit: { sha: releaseSha },
      };
    if (
      path ===
      `actions/workflows/ci.yml/runs?event=push&status=success&head_sha=${releaseSha}&per_page=100`
    )
      return { workflow_runs: [runFixture(releaseSha)] };
    if (
      path ===
      `actions/workflows/ci.yml/runs?event=push&status=failure&head_sha=${releaseSha}&per_page=100`
    )
      return { workflow_runs: [] };
    if (
      path ===
      `actions/workflows/ci.yml/runs?event=push&status=success&head_sha=${currentSha}&per_page=100`
    )
      return { workflow_runs: [run] };
    if (
      path ===
      `actions/workflows/marketplace-image-publish.yml/runs?event=workflow_dispatch&status=success&head_sha=${releaseSha}&per_page=100`
    )
      return {
        workflow_runs: [
          runFixture(releaseSha, {
            id: 456,
            path: '.github/workflows/marketplace-image-publish.yml',
            event: 'workflow_dispatch',
          }),
        ],
      };
    if (path === 'actions/runs/456/jobs?filter=latest&per_page=100&page=1')
      return { jobs: publications };
    throw new Error(`Unerwarteter API-Aufruf: ${path}`);
  };
}

test('laufende Hauptzweig-CI darf erst nach ihrem eigenen grünen Sammelgate veröffentlichen', async () => {
  const plan = await planMarketplaceRelease(releaseEnvironment, {
    api: releaseApi({ run: runFixture(currentSha, { status: 'in_progress', conclusion: null }) }),
  });
  assert.deepEqual(plan, { operation: 'release', commit: currentSha });
  for (const jobs of [
    [],
    [{ ...checkedJob, conclusion: 'failure' }],
    [checkedJob, { status: 'completed', conclusion: 'cancelled' }],
  ]) {
    await assert.rejects(
      planMarketplaceRelease(releaseEnvironment, { api: releaseApi({ jobs }) }),
      /CI-Prüfungen/u,
    );
  }
});

const openWorkflowRunStatuses = ['queued', 'in_progress', 'requested', 'waiting', 'pending'];

test('verzögerte Pflichtprüfungen werden nur lesend bis zum eigenen aktuellen Erfolg neu abgefragt', async () => {
  for (const initialJobs of [
    [],
    ...openWorkflowRunStatuses.map((status) => [{ ...checkedJob, status, conclusion: null }]),
  ]) {
    let reads = 0;
    let waits = 0;
    let elapsed = 0;
    const fallback = releaseApi({
      run: runFixture(currentSha, { status: 'queued', conclusion: null }),
    });
    const api = async (path, options) => {
      assert.ok(options.timeoutMs > 0 && options.timeoutMs <= 30000);
      if (path === 'actions/runs/123/jobs?filter=latest&per_page=100&page=1') {
        reads += 1;
        return { jobs: reads === 1 ? initialJobs : [checkedJob] };
      }
      return fallback(path);
    };
    assert.deepEqual(
      await planMarketplaceRelease(releaseEnvironment, {
        api,
        now: () => elapsed,
        wait: async (milliseconds) => {
          waits += 1;
          elapsed += milliseconds;
        },
      }),
      { operation: 'release', commit: currentSha },
    );
    assert.equal(reads, 2);
    assert.equal(waits, 1);
    assert.equal(elapsed, 10000);
  }
});

test('Wartebudget umfasst API-Zeit und endet ohne Freigabe bei dauerhaft offenen Prüfungen', async () => {
  let elapsed = 0;
  let reads = 0;
  const fallback = releaseApi({ jobs: [{ ...checkedJob, status: 'queued', conclusion: null }] });
  await assert.rejects(
    planMarketplaceRelease(releaseEnvironment, {
      now: () => elapsed,
      wait: async (milliseconds) => {
        elapsed += milliseconds;
      },
      api: async (path, options) => {
        assert.ok(options.timeoutMs > 0 && options.timeoutMs <= Math.min(30000, 480000 - elapsed));
        elapsed += Math.min(6000, options.timeoutMs);
        reads += 1;
        return fallback(path);
      },
    }),
    /CI-Prüfungen.*Zeitlimit/u,
  );
  assert.equal(elapsed, 480000);
  assert.ok(reads > 3 && reads < 100);
  const planTimeout = /^    timeout-minutes: (\d+)$/m.exec(publicationHeaders[0]);
  assert.ok(planTimeout);
  assert.ok(Number(planTimeout[1]) * 60000 >= elapsed + 120000);
  assert.ok(Number(planTimeout[1]) <= 15);
});

test('verspätete positive API-Antworten erteilen an keiner Freigabegrenze eine Zustimmung', async () => {
  for (const delayedCall of [1, 2, 3, 4]) {
    let elapsed = 0;
    let calls = 0;
    const fallback = releaseApi();
    await assert.rejects(
      planMarketplaceRelease(releaseEnvironment, {
        now: () => elapsed,
        wait: async () => {
          throw new Error('Positive Antworten benötigen kein Warten');
        },
        api: async (path) => {
          calls += 1;
          const response = await fallback(path);
          if (calls === delayedCall) elapsed = 480000;
          return response;
        },
      }),
      /CI-Prüfungen.*Zeitlimit/u,
    );
    assert.equal(calls, delayedCall);
  }
});

test('sichtbare abgeschlossene Fehler und ungültige Pflichtprüfungszustände erlauben kein Warten', async () => {
  const pending = { ...checkedJob, status: 'queued', conclusion: null };
  for (const jobs of [
    [pending, { name: 'Quality', status: 'completed', conclusion: 'failure' }],
    [pending, { name: 'Quality', status: 'completed', conclusion: 'cancelled' }],
    ...['failure', 'cancelled', 'skipped', 'neutral', null].map((conclusion) => [
      { ...checkedJob, conclusion },
    ]),
    ...[undefined, 'success', 'failure'].map((conclusion) => [{ ...pending, conclusion }]),
    [{ ...pending, status: 'unrecognized' }],
  ]) {
    let waits = 0;
    await assert.rejects(
      planMarketplaceRelease(releaseEnvironment, {
        api: releaseApi({ jobs }),
        wait: async () => {
          waits += 1;
          throw new Error('Warten ist hier nicht erlaubt');
        },
      }),
      /CI-Prüfungen/u,
    );
    assert.equal(waits, 0);
  }
});

test('Warten übernimmt keine alten Ergebnisse und bricht bei Fehlern oder geändertem Hauptzweig sofort ab', async () => {
  for (const changes of [
    'failed_job',
    'master',
    'run_id',
    'attempt',
    'run_failure',
    'unknown_check',
  ]) {
    let elapsed = 0;
    let waits = 0;
    let reads = 0;
    const fallback = releaseApi();
    await assert.rejects(
      planMarketplaceRelease(releaseEnvironment, {
        now: () => elapsed,
        wait: async (milliseconds) => {
          waits += 1;
          elapsed += milliseconds;
        },
        api: async (path) => {
          if (waits > 0 && path === 'git/ref/heads/master' && changes === 'master') {
            return { ref: 'refs/heads/master', object: { type: 'commit', sha: 'b'.repeat(40) } };
          }
          if (waits > 0 && path === 'actions/runs/123/attempts/1') {
            const override =
              changes === 'run_id'
                ? { id: 124 }
                : changes === 'attempt'
                  ? { run_attempt: 2 }
                  : changes === 'run_failure'
                    ? { conclusion: 'failure' }
                    : {};
            return runFixture(currentSha, override);
          }
          if (path === 'actions/runs/123/jobs?filter=latest&per_page=100&page=1') {
            reads += 1;
            if (reads === 1)
              return { jobs: [{ ...checkedJob, status: 'queued', conclusion: null }] };
            return {
              jobs:
                changes === 'failed_job'
                  ? [checkedJob, { name: 'Quality', status: 'completed', conclusion: 'failure' }]
                  : [{ ...checkedJob, status: 'unrecognized', conclusion: null }],
            };
          }
          return fallback(path);
        },
      }),
      /CI-Prüfungen|CI-Lauf|überholt/u,
    );
    assert.equal(waits, 1);
    assert.ok(reads <= 2);
  }
  let masterReads = 0;
  const fallback = releaseApi();
  await assert.rejects(
    planMarketplaceRelease(releaseEnvironment, {
      api: async (path) => {
        if (path === 'git/ref/heads/master' && ++masterReads === 2)
          return { ref: 'refs/heads/master', object: { type: 'commit', sha: 'b'.repeat(40) } };
        return fallback(path);
      },
    }),
    /überholt/u,
  );
  assert.equal(masterReads, 2);
});

test('eigener CI-Lauf liest genau seinen aktuellen Versuch ohne Rückfall auf die Gesamtübersicht', async () => {
  for (const [expectedAttempt, returnedAttempt] of [
    ['1', 1],
    ['2', 2],
  ]) {
    const environment = { ...releaseEnvironment, GITHUB_RUN_ATTEMPT: expectedAttempt };
    const run = runFixture(currentSha, {
      run_attempt: returnedAttempt,
      status: 'waiting',
      conclusion: null,
    });
    assert.deepEqual(
      await planMarketplaceRelease(environment, { api: releaseApi({ run, expectedAttempt }) }),
      { operation: 'release', commit: currentSha },
    );
    for (const runAttempt of [
      undefined,
      '1',
      0,
      Number.MAX_SAFE_INTEGER + 1,
      returnedAttempt + 1,
    ]) {
      await assert.rejects(
        planMarketplaceRelease(environment, {
          api: releaseApi({ run: { ...run, run_attempt: runAttempt }, expectedAttempt }),
        }),
        /CI-Laufidentität/u,
      );
    }
    await assert.rejects(
      planMarketplaceRelease(environment, {
        api: releaseApi({
          overrides: { [`actions/runs/123/attempts/${expectedAttempt}`]: null },
          expectedAttempt,
        }),
      }),
      /CI-Laufidentität/u,
    );
  }
  for (const variable of ['GITHUB_RUN_ID', 'GITHUB_RUN_ATTEMPT']) {
    for (const invalid of [undefined, '', '0', '01', '-1', '1.5', '1/path', '9007199254740992']) {
      await assert.rejects(
        planMarketplaceRelease(
          { ...releaseEnvironment, [variable]: invalid },
          { api: releaseApi() },
        ),
        /CI-Lauf/u,
      );
    }
  }
});

test('offene CI-Zustände erlauben den eigenen Rollout ausschließlich nach grünen Pflichtprüfungen', async () => {
  for (const status of openWorkflowRunStatuses) {
    const run = runFixture(currentSha, { status, conclusion: null });
    assert.deepEqual(
      await planMarketplaceRelease(releaseEnvironment, { api: releaseApi({ run }) }),
      {
        operation: 'release',
        commit: currentSha,
      },
    );
    for (const jobs of [
      [],
      [{ ...checkedJob, status: 'in_progress', conclusion: null }],
      [{ ...checkedJob, conclusion: 'failure' }],
      [{ ...checkedJob, conclusion: 'cancelled' }],
      [checkedJob, { status: 'completed', conclusion: 'failure' }],
      [checkedJob, { status: 'completed', conclusion: 'cancelled' }],
    ]) {
      await assert.rejects(
        planMarketplaceRelease(releaseEnvironment, { api: releaseApi({ run, jobs }) }),
        /CI-Prüfungen/u,
      );
    }
  }
});

test('offene CI-Zustände behalten sämtliche Identitäts-, Ergebnis- und Hauptzweiggrenzen', async () => {
  for (const status of openWorkflowRunStatuses) {
    for (const changes of [
      { id: 124 },
      { id: '123' },
      { id: 0 },
      { id: Number.MAX_SAFE_INTEGER + 1 },
      { head_sha: releaseSha },
      { head_repository: { full_name: 'fork/flipbase' } },
      { head_branch: 'feature' },
      { path: '.github/workflows/fake.yml' },
      { event: 'pull_request' },
      { conclusion: 'success' },
      { conclusion: 'failure' },
      { conclusion: 'cancelled' },
      { conclusion: undefined },
      { conclusion: '' },
    ]) {
      await assert.rejects(
        planMarketplaceRelease(releaseEnvironment, {
          api: releaseApi({
            run: runFixture(currentSha, { status, conclusion: null, ...changes }),
          }),
        }),
        /CI-Lauf/u,
      );
    }
    await assert.rejects(
      planMarketplaceRelease(releaseEnvironment, {
        api: releaseApi({
          master: 'b'.repeat(40),
          run: runFixture(currentSha, { status, conclusion: null }),
        }),
      }),
      /überholt/u,
    );
  }
  for (const conclusion of [
    null,
    undefined,
    'failure',
    'cancelled',
    'timed_out',
    'neutral',
    'skipped',
    'stale',
    'action_required',
  ]) {
    await assert.rejects(
      planMarketplaceRelease(releaseEnvironment, {
        api: releaseApi({ run: runFixture(currentSha, { status: 'completed', conclusion }) }),
      }),
      /CI-Lauf/u,
    );
  }
});

test('CI-Laufdiagnose trennt Identität und Zustand und übernimmt keine beliebigen API-Felder', async () => {
  for (const [changes, expectedMessage, expectedState] of [
    [{ id: 124 }, /CI-Laufidentität/u],
    [
      { status: 'completed', conclusion: 'failure' },
      /CI-Laufzustand/u,
      { status: 'completed', conclusion: 'failure' },
    ],
    [
      { status: 'unknown-status-must-not-be-logged', conclusion: null },
      /CI-Laufzustand/u,
      { status: 'unknown', conclusion: null },
    ],
    [
      { status: undefined, conclusion: null },
      /CI-Laufzustand/u,
      { status: 'missing', conclusion: null },
    ],
    [
      { status: 'pending', conclusion: undefined },
      /CI-Laufzustand/u,
      { status: 'pending', conclusion: 'missing' },
    ],
    [
      { status: 'pending', conclusion: 'unknown-conclusion-must-not-be-logged' },
      /CI-Laufzustand/u,
      { status: 'pending', conclusion: 'unknown' },
    ],
  ]) {
    await assert.rejects(
      planMarketplaceRelease(releaseEnvironment, {
        api: releaseApi({
          run: runFixture(currentSha, {
            ...changes,
            private_payload: 'private-must-not-be-logged'.repeat(1000),
          }),
        }),
      }),
      (error) => {
        assert.match(error.message, expectedMessage);
        assert.ok(Buffer.byteLength(error.message) < 2048);
        assert.doesNotMatch(
          error.message,
          /private-must-not-be-logged|unknown-status-must-not-be-logged|unknown-conclusion-must-not-be-logged/u,
        );
        if (expectedState)
          assert.deepEqual(
            JSON.parse(error.message.slice(error.message.indexOf('{'))),
            expectedState,
          );
        return true;
      },
    );
  }
});

test('fremde Quellen, PR-Auslöser, Branches und verfälschte CI-Zuordnungen werden abgewiesen', async () => {
  for (const changes of [
    { GITHUB_REPOSITORY: 'other/flipbase' },
    { GITHUB_REF: 'refs/heads/feature' },
    { GITHUB_EVENT_NAME: 'pull_request' },
    { GITHUB_EVENT_NAME: 'workflow_run' },
    { GITHUB_SHA: 'a; echo wrong' },
    { RELEASE_OPERATION: 'status' },
  ])
    await assert.rejects(
      planMarketplaceRelease({ ...releaseEnvironment, ...changes }, { api: releaseApi() }),
    );
  for (const changes of [
    { head_sha: releaseSha },
    { head_repository: { full_name: 'fork/flipbase' } },
    { head_branch: 'feature' },
    { path: '.github/workflows/fake.yml' },
    { event: 'pull_request' },
    { conclusion: 'failure' },
  ])
    await assert.rejects(
      planMarketplaceRelease(releaseEnvironment, {
        api: releaseApi({ run: runFixture(currentSha, changes) }),
      }),
      /CI-Lauf/u,
    );
});

test('neuer master sperrt auch einen zuvor zulässigen automatischen Release vor SSH', async () => {
  await assert.rejects(
    planMarketplaceRelease(releaseEnvironment, { api: releaseApi({ master: 'b'.repeat(40) }) }),
    /überholt/u,
  );
});

test('reiner Statusauftrag benötigt weder erfolgreiche CI noch eine Veröffentlichung', async () => {
  const plan = await planMarketplaceRelease(
    { ...releaseEnvironment, GITHUB_EVENT_NAME: 'workflow_dispatch', RELEASE_OPERATION: 'status' },
    {
      api: async (path) => {
        assert.equal(path, 'git/ref/heads/master');
        return { ref: 'refs/heads/master', object: { type: 'commit', sha: currentSha } };
      },
    },
  );
  assert.deepEqual(plan, { operation: 'status', commit: currentSha });
});

const existingEnvironment = {
  ...releaseEnvironment,
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  RELEASE_OPERATION: 'deploy-existing',
  RELEASE_COMMIT: releaseSha,
};

test('bereits veröffentlichter Hauptzweig-Release benötigt vollständigen CI- und Publishernachweis', async () => {
  assert.deepEqual(
    await planMarketplaceRelease(existingEnvironment, { api: releaseApi(), logs: publicationLogs }),
    {
      operation: 'deploy-existing',
      commit: releaseSha,
      receipts: [receiptFixture],
    },
  );
  await assert.rejects(
    planMarketplaceRelease(existingEnvironment, { api: releaseApi({ jobs: [] }) }),
    /Hauptzweig-CI-Lauf/u,
  );
  await assert.rejects(
    planMarketplaceRelease(existingEnvironment, { api: releaseApi({ publications: [] }) }),
    /Veröffentlichung/u,
  );
  await assert.rejects(
    planMarketplaceRelease(existingEnvironment, {
      api: releaseApi({
        publications: [{ ...publicationJob, steps: publicationJob.steps.slice(1) }],
      }),
    }),
    /Veröffentlichung/u,
  );
  for (const status of ['behind', 'diverged'])
    await assert.rejects(
      planMarketplaceRelease(existingEnvironment, {
        api: releaseApi({
          overrides: {
            [`compare/${releaseSha}...${currentSha}`]: {
              status,
              base_commit: { sha: releaseSha },
              merge_base_commit: { sha: releaseSha },
            },
          },
        }),
      }),
      /enthalten/u,
    );
  await assert.rejects(
    planMarketplaceRelease(
      { ...existingEnvironment, RELEASE_COMMIT: 'master' },
      { api: releaseApi() },
    ),
    /vollständige/u,
  );
});

test('wiederverwendeter Publisher im erfolgreichen Hauptlauf zählt als tatsächlicher Veröffentlichungsnachweis', async () => {
  const api = releaseApi({ jobs: [checkedJob, publicationJob] });
  const requests = [];
  await planMarketplaceRelease(existingEnvironment, {
    logs: publicationLogs,
    api: (path) => {
      requests.push(path);
      return api(path);
    },
  });
  assert.ok(
    !requests.some((path) => path.includes('workflows/marketplace-image-publish.yml/runs')),
  );
});

test('deploy-existing erlaubt bereits veröffentlichte Images, wenn nur der alte Marketplace-Deploy überholt wurde', async () => {
  const supersededDeploy = {
    name: 'Marketplace release / Deploy Marketplace to production',
    status: 'completed',
    conclusion: 'failure',
  };
  const failedRun = runFixture(releaseSha, { id: 321, conclusion: 'failure' });
  const baseOverrides = {
    [`actions/workflows/ci.yml/runs?event=push&status=success&head_sha=${releaseSha}&per_page=100`]:
      { workflow_runs: [] },
    [`actions/workflows/ci.yml/runs?event=push&status=failure&head_sha=${releaseSha}&per_page=100`]:
      { workflow_runs: [failedRun] },
  };
  const plan = await planMarketplaceRelease(existingEnvironment, {
    logs: publicationLogs,
    api: releaseApi({
      overrides: {
        ...baseOverrides,
        'actions/runs/321/jobs?filter=latest&per_page=100&page=1': {
          jobs: [checkedJob, publicationJob, supersededDeploy],
        },
      },
    }),
  });
  assert.deepEqual(plan, {
    operation: 'deploy-existing',
    commit: releaseSha,
    receipts: [receiptFixture],
  });
  // Scheiterte eine echte Prüfung oder die Veröffentlichung, bleibt deploy-existing gesperrt.
  for (const jobs of [
    [checkedJob, publicationJob, { name: 'Quality', status: 'completed', conclusion: 'failure' }],
    [checkedJob, { ...publicationJob, conclusion: 'failure' }, supersededDeploy],
    [{ ...checkedJob, conclusion: 'failure' }, publicationJob, supersededDeploy],
  ]) {
    await assert.rejects(
      planMarketplaceRelease(existingEnvironment, {
        logs: publicationLogs,
        api: releaseApi({
          overrides: {
            ...baseOverrides,
            'actions/runs/321/jobs?filter=latest&per_page=100&page=1': { jobs },
          },
        }),
      }),
      /Hauptzweig-CI-Lauf/u,
    );
  }
});

test(
  'GHCR verzögert neue Uploadversuche bei unknown blob und bricht bei dauerhaften Fehlern ab',
  { skip: process.platform !== 'linux' ? 'Die echte CI-Shellprüfung benötigt Linux.' : false },
  () => {
    const script = deploymentShellStep('Publish verified marketplace images');
    for (const [error, failures, delays, status] of [
      ['unknown blob', 3, [10, 30, 90], 0],
      ['unknown blob', 4, [10, 30, 90], 1],
      ['denied', 3, [10, 10], 1],
    ]) {
      const simulation = `
        sleep() { echo "wait $1" >&2; }
        calls=0
        docker() {
          [[ "$1" == push && "$2" == *:sha-"$GITHUB_SHA" ]] || return 1
          echo "The push refers to repository [\${2%:*}]"
          case "$2" in
            *-worker:*) digest=${receiptFixture.worker_digest} ;;
            *-broker:*) digest=${receiptFixture.broker_digest} ;;
            *-session:*)
              calls=$((calls + 1))
              if (( calls <= ${failures} )); then echo "${error}" >&2; return 1; fi
              digest=${receiptFixture.session_digest} ;;
            *) return 1 ;;
          esac
          echo "sha-$GITHUB_SHA: digest: $digest size: 2617"
        }
        ${script}`;
      const result = spawnSync('bash', ['-eo', 'pipefail', '-c', simulation], {
        encoding: 'utf8',
        env: { PATH: process.env.PATH, RUNNER_TEMP: tmpdir(), GITHUB_SHA: releaseSha },
      });
      assert.equal(result.status, status, result.stderr);
      assert.deepEqual(
        [...result.stderr.matchAll(/^wait (\d+)$/gm)].map((m) => Number(m[1])),
        delays,
      );
      if (status === 0) {
        const logs = result.stdout.replace(/^/gm, '2026-10-29T12:00:01Z ');
        assert.deepEqual(publicationReceipt(releaseSha, publicationJob, logs), receiptFixture);
      } else assert.ok(result.stdout.includes(error));
    }
  },
);

test('historischer Pushbeleg bindet drei Rollen an einen vollständigen erfolgreichen Job und exakten Release', () => {
  assert.deepEqual(
    publicationReceipt(releaseSha, publicationJob, publicationLogFixture),
    receiptFixture,
  );
  for (const logs of [
    publicationLogFixture.split('\n').slice(0, -1).join('\n'),
    `${publicationLogFixture}\n${publicationLogFixture}`,
    publicationLogFixture.replace(`sha-${releaseSha}`, `sha-${currentSha}`),
    publicationLogFixture.replaceAll('2026-10-29T12:00:0', '2026-10-29T11:00:0'),
    publicationLogFixture.replace('flipbase-chromium-broker', 'unexpected-image'),
    publicationLogFixture.replace(
      'ghcr.io/grischatdev/flipbase-chromium-broker',
      'docker.io/other/image',
    ),
  ])
    assert.throws(() => publicationReceipt(releaseSha, publicationJob, logs));
  assert.throws(
    () =>
      publicationReceipt(
        releaseSha,
        { ...publicationJob, conclusion: 'failure' },
        publicationLogFixture,
      ),
    /Publisherbeleg/u,
  );
  assert.throws(
    () =>
      publicationReceipt(releaseSha, { ...publicationJob, id: '789;bad' }, publicationLogFixture),
    /Publisherbeleg/u,
  );
});

test('fehlende oder nicht mehr aufbewahrte Publisherlogs erlauben keinen bestehenden Release', async () => {
  await assert.rejects(
    planMarketplaceRelease(existingEnvironment, { api: releaseApi(), logs: async () => '' }),
    /drei Image-Digests/u,
  );
  await assert.rejects(
    planMarketplaceRelease(existingEnvironment, {
      api: releaseApi(),
      logs: async () => {
        throw new Error('Publisherlogs nicht verfügbar');
      },
    }),
    /nicht verfügbar/u,
  );
});

test('Release-Manifest bindet genau die drei öffentlichen Digests an die zuvor geprüften Imageconfigs', async () => {
  const images = Object.fromEntries(
    ['worker_digest', 'broker_digest', 'session_digest'].map((field, index) => [
      field,
      {
        digest: `sha256:${String(index + 1).repeat(64)}`,
        configDigest: `sha256:${String(index + 4).repeat(64)}`,
      },
    ]),
  );
  const testedImages = Object.fromEntries(
    Object.entries(images).map(([field, image]) => [field, image.configDigest]),
  );
  const runtime = Buffer.from('reviewed runtime\n');
  const manifest = await marketplaceReleaseManifest(releaseSha, runtime, images, { testedImages });
  assert.deepEqual(manifest, {
    version: 1,
    commit: releaseSha,
    worker_digest: images.worker_digest.digest,
    broker_digest: images.broker_digest.digest,
    session_digest: images.session_digest.digest,
    runtime_sha256: createHash('sha256').update(runtime).digest('hex'),
  });
  await assert.rejects(
    marketplaceReleaseManifest(releaseSha, runtime, images, {
      testedImages: { ...testedImages, broker_digest: `sha256:${'9'.repeat(64)}` },
    }),
    /geprüften Abbild/u,
  );
  await assert.rejects(
    marketplaceReleaseManifest(releaseSha, runtime, {
      ...images,
      session_digest: { digest: 'latest' },
    }),
    /Digest/u,
  );
  assert.deepEqual(
    await marketplaceReleaseManifest(releaseSha, runtime, images, {
      publishedReceipts: [receiptFixture],
    }),
    manifest,
  );
  await assert.rejects(
    marketplaceReleaseManifest(releaseSha, runtime, images, {
      publishedReceipts: [{ ...receiptFixture, worker_digest: `sha256:${'9'.repeat(64)}` }],
    }),
    /Publisherbeleg/u,
  );
  // Einzelrollen aus verschiedenen erfolgreichen Läufen dürfen nicht zusammengesetzt werden.
  await assert.rejects(
    marketplaceReleaseManifest(releaseSha, runtime, images, {
      publishedReceipts: [
        { ...receiptFixture, worker_digest: `sha256:${'9'.repeat(64)}` },
        { ...receiptFixture, job_id: 790, broker_digest: `sha256:${'9'.repeat(64)}` },
      ],
    }),
    /Publisherbeleg/u,
  );
});

function registryFixture({
  platform = 'amd64',
  wrongDigest = false,
  duplicatePlatform = false,
  redirectHost,
} = {}) {
  const json = (value) => JSON.stringify(value);
  const digest = (body) => `sha256:${createHash('sha256').update(body).digest('hex')}`;
  const config = json({ os: 'linux', architecture: platform });
  const configDigest = digest(config);
  const manifest = json({
    schemaVersion: 2,
    mediaType: 'application/vnd.oci.image.manifest.v1+json',
    config: { digest: configDigest },
  });
  const manifestDigest = digest(manifest);
  const descriptor = { digest: manifestDigest, platform: { os: 'linux', architecture: 'amd64' } };
  const index = json({
    schemaVersion: 2,
    manifests: duplicatePlatform ? [descriptor, descriptor] : [descriptor],
  });
  return {
    digest: digest(index),
    configDigest,
    request: async (url, options) => {
      if (url.startsWith('https://ghcr.io/token?')) {
        assert.equal(options.redirect, 'error');
        assert.equal(options.headers, undefined);
        return new Response(json({ token: 'public-scope-token' }));
      }
      if (url.startsWith('https://pkg-containers.githubusercontent.com/')) {
        assert.equal(options.redirect, 'error');
        assert.equal(options.headers, undefined);
        return new Response(config);
      }
      assert.equal(options.redirect, 'manual');
      assert.equal(options.headers.Authorization, 'Bearer public-scope-token');
      if (redirectHost && url.includes('/blobs/')) {
        return new Response(null, {
          status: 307,
          headers: { location: `https://${redirectHost}/public-config` },
        });
      }
      const body = url.endsWith(`/sha-${releaseSha}`)
        ? index
        : url.includes('/blobs/')
          ? config
          : manifest;
      return new Response(body, {
        headers: {
          'docker-content-digest': wrongDigest ? `sha256:${'0'.repeat(64)}` : digest(body),
        },
      });
    },
  };
}

test('öffentliche Registry-Leseprüfung bindet Index, Plattformmanifest und Config über tatsächliche Bytes', async () => {
  const fixture = registryFixture();
  assert.deepEqual(
    await publicMarketplaceImage('grischatdev/flipbase-marketplace-worker', releaseSha, fixture),
    { digest: fixture.digest, configDigest: fixture.configDigest },
  );
  for (const options of [
    { platform: 'arm64' },
    { wrongDigest: true },
    { duplicatePlatform: true },
  ]) {
    await assert.rejects(
      publicMarketplaceImage(
        'grischatdev/flipbase-marketplace-worker',
        releaseSha,
        registryFixture(options),
      ),
    );
  }
  await assert.rejects(
    publicMarketplaceImage('other/image', releaseSha, fixture),
    /Registry-Verweis/u,
  );
  await assert.rejects(
    publicMarketplaceImage('grischatdev/flipbase-marketplace-worker', 'latest', fixture),
    /Registry-Verweis/u,
  );
});

test('öffentliche Config darf zum GitHub-CDN weiterleiten, ohne den Registry-Bearer mitzuschicken', async () => {
  const fixture = registryFixture({ redirectHost: 'pkg-containers.githubusercontent.com' });
  assert.deepEqual(
    await publicMarketplaceImage('grischatdev/flipbase-marketplace-worker', releaseSha, fixture),
    { digest: fixture.digest, configDigest: fixture.configDigest },
  );
  await assert.rejects(
    publicMarketplaceImage(
      'grischatdev/flipbase-marketplace-worker',
      releaseSha,
      registryFixture({ redirectHost: 'other.example' }),
    ),
    /Unerwartetes Ziel/u,
  );
});

test('Publisherprotokoll mit Farbzeichen liefert den vollständigen Imagebeleg', async () => {
  const commit = 'a'.repeat(40);
  const storage = 'https://logs.example.test/job.txt?sig=1';
  const redirect = () => new Response(null, { status: 302, headers: { location: storage } });
  const images = {
    worker_digest: ['grischatdev/flipbase-marketplace-worker', `sha256:${'1'.repeat(64)}`],
    broker_digest: ['grischatdev/flipbase-chromium-broker', `sha256:${'2'.repeat(64)}`],
    session_digest: ['grischatdev/flipbase-chromium-session', `sha256:${'3'.repeat(64)}`],
  };
  const time = '2027-01-01T23:40:00.1234567Z';
  const log = [
    `${time} \u001b[36;1mdocker push\u001b[0m`,
    ...Object.values(images).flatMap(([name, digest]) => [
      `${time} The push refers to repository [ghcr.io/${name}]`,
      `${time} sha-${commit}: digest: ${digest} size: 1234`,
    ]),
  ].join('\n');
  const requests = [];
  const logs = await publisherJobLogs(7, {
    token: 'test-token',
    request: async (url, options) => {
      requests.push([url, options.headers?.Authorization]);
      return requests.length === 1 ? redirect() : new Response(log);
    },
  });
  // Die Anmeldung geht nur an GitHub, nie an den signierten Speicherlink.
  assert.deepEqual(requests, [
    ['https://api.github.com/repos/GrischaTDev/flipbase/actions/jobs/7/logs', 'Bearer test-token'],
    [storage, undefined],
  ]);
  const step = {
    status: 'completed',
    conclusion: 'success',
    started_at: '2027-01-01T23:39:00Z',
    completed_at: '2027-01-01T23:41:00Z',
  };
  const job = {
    id: 7,
    status: 'completed',
    conclusion: 'success',
    steps: [
      'Check local extension and worker forms before manual publication',
      'Build and check selected marketplace images',
      'Publish verified marketplace images',
    ].map((name) => ({ name, ...step })),
  };
  assert.deepEqual(publicationReceipt(commit, job, logs), {
    job_id: 7,
    ...Object.fromEntries(Object.entries(images).map(([field, [, digest]]) => [field, digest])),
  });
});

test('Fehlende Anmeldung, Weiterleitung oder zu große Protokolle geben keinen Release frei', async () => {
  const redirect = () =>
    new Response(null, { status: 302, headers: { location: 'https://logs.example.test/job.txt' } });
  const load = (responses, token = 'test-token') =>
    publisherJobLogs(7, { token, request: async () => responses.shift() });
  await assert.rejects(load([], ''), /Anmeldung/u);
  await assert.rejects(load([new Response('nein', { status: 403 })]), /kein Publisherprotokoll/u);
  await assert.rejects(load([redirect(), new Response('weg', { status: 404 })]), /nicht lesbar/u);
  await assert.rejects(
    load([redirect(), new Response(new Uint8Array(8 * 1024 * 1024 + 1))]),
    /zu groß/u,
  );
});
