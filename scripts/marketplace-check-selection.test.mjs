import assert from 'node:assert/strict';
import { access, mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { execFile, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import ts from 'typescript';
import { promisify } from 'node:util';
import { marketplaceImageChecks } from './marketplace-image-checks.mjs';

const exec = promisify(execFile);
import {
  selectMarketplaceChecks,
  selectMarketplaceChecksFromFiles,
} from './marketplace-check-selection.mjs';
import {
  buildWorkerBrowserMatrix,
  marketplaceCheckCommands,
  marketplaceImageCommands,
  runMarketplaceChecks,
  selectWorkerBrowserShard,
  workerBrowserWeights,
} from './run-marketplace-checks.mjs';

const select = (paths, files = {}) => selectMarketplaceChecksFromFiles(paths, files);
const browserTest =
  'services/marketplace-worker/test/browser/vinted-listing-photos.browser.test.ts';
const sessionTest = 'services/marketplace-worker/test/browser/camoucat-session.browser.test.ts';

test('Dokumentation und unabhängige Oberfläche starten keine Marketplace-Prüfung', () => {
  for (const path of ['docs/testing.md', 'src/app/features/sales/sales.component.html']) {
    assert.deepEqual(select([path]), {
      extensionRequired: false,
      workerBrowserTests: [],
      workerImageRequired: false,
      sessionImageRequired: false,
    });
  }
});

test('Session-spezifische Inputs bauen keine Worker-/Brokerimages', () => {
  for (const path of [
    'services/marketplace-worker/Dockerfile.chromium-session',
    'services/marketplace-worker/runtime/chromium-session.ts',
    'tools/cloud-browser-pilot/proxy-forwarder.mjs',
    sessionTest,
  ]) {
    const plan = select([path], { [sessionTest]: '' });
    assert.deepEqual(plan.workerBrowserTests, [], path);
    assert.equal(plan.workerImageRequired, false, path);
    assert.equal(plan.sessionImageRequired, true, path);
  }
});

test('alle externen COPY-Inputs des Worker-Dockerfiles erreichen beide benötigten Images', async () => {
  const dockerfile = await readFile(
    new URL('../services/marketplace-worker/Dockerfile', import.meta.url),
    'utf8',
  );
  const inputs = [...dockerfile.matchAll(/^COPY (?!-)(.+)\s+\S+$/gmu)].flatMap((match) =>
    match[1].split(/\s+/u),
  );
  assert.ok(inputs.includes('tools/flipbase-extension/vinted-listing-runtime.js'));
  assert.ok(inputs.includes('supabase/functions/_shared/marketplace-profile-contracts.d.ts'));
  assert.ok(inputs.includes('supabase/functions/_shared/vinted-buyer.mts'));
  for (const path of inputs) {
    const plan = select([path.endsWith('/src') ? `${path}/example.ts` : path]);
    assert.equal(plan.workerImageRequired, true, path);
    assert.equal(plan.sessionImageRequired, true, path);
  }
});

test('native Browserauswahl verfolgt transitive Imports und entfernte Dateien', () => {
  const source = 'services/marketplace-worker/src/vinted-browser-listing-photos.ts';
  const dependency = 'services/marketplace-worker/src/upload-policy.ts';
  const files = {
    [browserTest]: "import { upload } from '../../src/vinted-browser-listing-photos.ts';",
    [source]: "export { upload } from './upload-policy.ts';",
    'services/marketplace-worker/test/browser/vinted-login.browser.test.ts':
      "import './unrelated.ts';",
  };
  assert.deepEqual(select([dependency], files).workerBrowserTests, [browserTest]);
  assert.deepEqual(
    select(['services/marketplace-worker/src/worker-queue.ts'], files).workerBrowserTests,
    [],
  );
  assert.deepEqual(select([browserTest], files).workerBrowserTests, [browserTest]);
});

test('Änderungen am Sandboxstart prüfen alle nativen Browser ohne zusätzliche Imagebauten', () => {
  const loginTest = 'services/marketplace-worker/test/browser/vinted-login.browser.test.ts';
  const files = {
    [browserTest]: '',
    [loginTest]: '',
    [sessionTest]: '',
  };
  for (const path of [
    'scripts/configure-worker-browser-sandbox.mjs',
    'scripts/configure-worker-browser-sandbox.test.mjs',
  ]) {
    assert.deepEqual(select([path], files), {
      extensionRequired: false,
      workerBrowserTests: [browserTest, loginTest],
      workerImageRequired: false,
      sessionImageRequired: false,
    });
  }
});

test('bestehende Veröffentlichungs-, Formular- und Uploadtests werden wirklich gefunden', async () => {
  for (const [source, expected] of [
    ['vinted-browser-listing-submit.ts', 'vinted-listing-submit.browser.test.ts'],
    ['vinted-browser-listing-category.ts', 'vinted-listing-category.browser.test.ts'],
    ['vinted-browser-listing-fields.ts', 'vinted-listing-fields.browser.test.ts'],
    ['vinted-browser-listing-photos.ts', 'vinted-listing-photos.browser.test.ts'],
    ['vinted-browser-listing-update.ts', 'vinted-listing-update.browser.test.ts'],
  ]) {
    const plan = await selectMarketplaceChecks([`services/marketplace-worker/src/${source}`]);
    assert.ok(
      plan.workerBrowserTests.includes(`services/marketplace-worker/test/browser/${expected}`),
      source,
    );
    assert.ok(!plan.workerBrowserTests.includes(sessionTest));
  }
});

test('Erweiterung hat genau zwei Befehle, ohne Browsermatrix oder leeren Ersatzlauf', () => {
  const plan = select(['tools/flipbase-extension/kleinanzeigen-publication-runtime.js']);
  assert.equal(plan.extensionRequired, true);
  assert.deepEqual(marketplaceCheckCommands('extension', plan), [
    ['scripts/kleinanzeigen-extension-browser.mjs'],
    ['scripts/kleinanzeigen-publication-browser.mjs'],
  ]);
  assert.deepEqual(marketplaceCheckCommands('extension', select(['docs/test.md'])), []);
});

test('Imagebefehl baut Session und Import-Smoke bei beiden Images genau einmal', () => {
  const { commands } = marketplaceImageCommands(select(null));
  assert.equal(
    commands.filter(
      ([command, args]) =>
        command === 'docker' &&
        args.includes('services/marketplace-worker/Dockerfile.chromium-session'),
    ).length,
    1,
  );
  assert.equal(
    commands.filter(([command, args]) => command === 'bash' && args[1] === 'session-imports')
      .length,
    1,
  );
  assert.equal(commands.filter(([command]) => command === 'docker').length, 3);
  const onlySession = marketplaceImageCommands(
    select(['tools/cloud-browser-pilot/proxy-forwarder.mjs']),
  );
  assert.equal(onlySession.commands.filter(([command]) => command === 'docker').length, 1);
  assert.ok(
    !onlySession.commands.some(
      ([command, args]) =>
        command === 'bash' &&
        ['worker-separation', 'worker-budgets', 'broker-sandbox', 'broker-isolation'].includes(
          args[1],
        ),
    ),
  );
  assert.deepEqual(marketplaceImageCommands(select(['docs/test.md'])).commands, []);
});

function sessionContextCopies(docker, contexts) {
  const stages = new Set(
    [...docker.matchAll(/^FROM[ \t]+\S+[ \t]+AS[ \t]+(\S+)[ \t]*\r?$/gimu)].map(([, name]) => name),
  );
  const copies = [];
  for (const [, context = '', inputs] of docker.matchAll(/^COPY (?:--from=(\S+) )?(.+)$/gmu)) {
    // Gebaute Binärdateien sind keine externen Quellmodule für die Importprüfung.
    if (stages.has(context)) continue;
    assert.ok(contexts.has(context), `Fehlender Baukontext: ${context}`);
    copies.push({ context, inputs });
  }
  return copies;
}

test('Session-Importprüfung trennt gebaute Programme von externen Laufzeitquellen', () => {
  const contexts = new Map([
    ['', 'services/marketplace-worker'],
    ['shared', 'supabase/functions/_shared'],
  ]);
  const docker = [
    'FROM node:24.24.0-bookworm-slim AS native-input',
    'RUN make static',
    'FROM node:24.24.0-bookworm-slim',
    'COPY --from=native-input /build/xdotool.static /usr/local/bin/xdotool',
    'COPY runtime ./runtime',
    'COPY --from=shared vinted-selling-tree.mjs /supabase/functions/_shared/',
  ].join('\n');
  assert.deepEqual(sessionContextCopies(docker, contexts), [
    { context: '', inputs: 'runtime ./runtime' },
    { context: 'shared', inputs: 'vinted-selling-tree.mjs /supabase/functions/_shared/' },
  ]);
  for (const prefix of ['', '# FROM node:24.24.0-bookworm-slim AS missing-context\n'])
    assert.throws(
      () =>
        sessionContextCopies(
          `${prefix}${docker}\nCOPY --from=missing-context runtime ./runtime`,
          contexts,
        ),
      /Fehlender Baukontext: missing-context/u,
    );
});

test('alle relativen Laufzeitimporte sind im tatsächlichen Session-Image enthalten', async () => {
  const { commands } = marketplaceImageCommands(select(null));
  const [, args] = commands.find(([, arguments_]) =>
    arguments_.includes('services/marketplace-worker/Dockerfile.chromium-session'),
  );
  const contexts = new Map([['', args.at(-1)]]);
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] !== '--build-context') continue;
    const [name, path] = args[index + 1].split('=');
    contexts.set(name, path);
  }
  const repository = fileURLToPath(new URL('../', import.meta.url));
  const files = new Map();
  async function copyInput(source, target) {
    if ((await stat(join(repository, source))).isDirectory()) {
      for (const name of await readdir(join(repository, source)))
        await copyInput(posix.join(source, name), posix.join(target, name));
    } else {
      files.set(target, source);
    }
  }
  const docker = await readFile(
    join(repository, 'services/marketplace-worker/Dockerfile.chromium-session'),
    'utf8',
  );
  for (const { context, inputs } of sessionContextCopies(docker, contexts)) {
    const paths = inputs.trim().split(/\s+/u);
    const destination = paths.pop();
    for (const path of paths) {
      const target = posix.resolve('/app', destination);
      await copyInput(
        posix.join(contexts.get(context), path),
        destination.endsWith('/') ? posix.join(target, posix.basename(path)) : target,
      );
    }
  }
  const pending = ['/app/runtime/chromium-session.ts'];
  const visited = new Set();
  while (pending.length) {
    const target = pending.pop();
    if (visited.has(target)) continue;
    visited.add(target);
    const source = files.get(target);
    assert.ok(source, `Fehlendes Laufzeitmodul: ${target}`);
    const compiled = ts.transpileModule(await readFile(join(repository, source), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    for (const { fileName } of ts.preProcessFile(compiled).importedFiles) {
      if (!fileName.startsWith('.')) continue;
      const dependency = posix.resolve(posix.dirname(target), fileName);
      assert.ok(files.has(dependency), `${source}: ${fileName} fehlt als ${dependency}`);
      pending.push(dependency);
    }
  }
});

test('ungültige Pläne, Pfadargumente und Broker ohne Session schlagen fehl', () => {
  assert.throws(() =>
    marketplaceImageCommands({ workerImageRequired: true, sessionImageRequired: false }),
  );
  assert.throws(() => marketplaceImageCommands(select(null), 'bad;tag'));
  assert.throws(() =>
    marketplaceCheckCommands('worker-browser', {
      extensionRequired: false,
      workerBrowserTests: ['--test-only'],
    }),
  );
  assert.throws(() =>
    marketplaceCheckCommands('worker-browser', {
      extensionRequired: false,
      workerBrowserTests: [sessionTest],
    }),
  );
});

test('bestehende Session-Kontextignore wählt genau das tatsächlich betroffene Image', async () => {
  const path = 'services/marketplace-worker/.dockerignore';
  assert.match(await readFile(new URL(`../${path}`, import.meta.url), 'utf8'), /node_modules/u);
  const plan = select([path]);
  assert.deepEqual(plan, {
    extensionRequired: false,
    workerBrowserTests: [],
    workerImageRequired: false,
    sessionImageRequired: true,
  });
  const builds = marketplaceImageCommands(plan).commands.filter(
    ([command]) => command === 'docker',
  );
  assert.equal(builds.length, 1);
  assert.equal(builds[0][1].at(-1), dirname(path));
});

test('reine CI-Werkzeuge lösen weder Anbieterbrowser noch Imageveröffentlichung aus', () => {
  const files = {
    [browserTest]: "import '../../../../scripts/preflight.mjs';",
    'services/marketplace-worker/test/browser/vinted-login.browser.test.ts':
      "import '../../../../scripts/ci-tooling-paths.mjs';",
  };
  const paths = [
    '.github/workflows/ci.yml',
    'playwright.affected.config.ts',
    'playwright.ui.config.ts',
    'scripts/preflight.mjs',
    'scripts/preflight.test.mjs',
    'scripts/ci-checks.mjs',
    'scripts/ci-checks.test.mjs',
    'scripts/affected-tests.mjs',
    'scripts/browser-test-selection.mjs',
    'scripts/browser-test-timings.mjs',
    'scripts/install-test-selection-parser.mjs',
    'scripts/marketplace-check-selection.mjs',
    'scripts/marketplace-check-selection.test.mjs',
    'scripts/ci-tooling-paths.mjs',
  ];
  for (const changed of [...paths.map((path) => [path]), paths])
    assert.deepEqual(
      select(changed, files),
      {
        extensionRequired: false,
        workerBrowserTests: [],
        workerImageRequired: false,
        sessionImageRequired: false,
      },
      changed.join(', '),
    );
});

test('gemischte CI- und Laufzeitänderungen erhalten exakt den echten Marketplaceumfang', () => {
  const workerSource = 'services/marketplace-worker/src/vinted-browser-listing-photos.ts';
  const files = { [browserTest]: "import '../../src/vinted-browser-listing-photos.ts';" };
  const infrastructure = [
    '.github/workflows/ci.yml',
    'scripts/ci-tooling-paths.mjs',
    'scripts/ci-checks.test.mjs',
  ];
  for (const path of [
    workerSource,
    'tools/flipbase-extension/kleinanzeigen-publication-runtime.js',
    'services/marketplace-worker/Dockerfile',
    'services/marketplace-worker/Dockerfile.chromium-session',
    'services/marketplace-worker/runtime/chromium-session.ts',
    'services/marketplace-worker/.dockerignore',
    'services/marketplace-worker/package-lock.json',
    '.github/workflows/marketplace-worker-image.yml',
    'scripts/marketplace-release.mjs',
    'package-lock.json',
  ])
    assert.deepEqual(select([...infrastructure, path], files), select([path], files), path);
  assert.deepEqual(select([...infrastructure, workerSource], files).workerBrowserTests, [
    browserTest,
  ]);
  assert.equal(
    select([...infrastructure, 'services/marketplace-worker/Dockerfile'], files)
      .workerImageRequired,
    true,
  );
  assert.equal(
    select([...infrastructure, 'services/marketplace-worker/runtime/chromium-session.ts'], files)
      .sessionImageRequired,
    true,
  );
  assert.equal(select([...infrastructure, 'package-lock.json'], files).extensionRequired, true);
});

test('zentrale Imageworkflows und nicht freigestellte Hostwerkzeuge behalten sämtliche Marketplaceprüfbereiche', () => {
  const files = { [browserTest]: '' };
  const complete = {
    extensionRequired: true,
    workerBrowserTests: [browserTest],
    workerImageRequired: true,
    sessionImageRequired: true,
  };
  for (const path of [
    '.github/workflows/marketplace-worker-image.yml',
    '.github/workflows/marketplace-image-publish.yml',
    'scripts/marketplace-release.mjs',
    'scripts/marketplace-image-checks.mjs',
    'scripts/marketplace-image-permissions.mjs',
    'package.json',
    'package-lock.json',
  ]) {
    assert.deepEqual(select([path], files), complete, path);
  }
  assert.deepEqual(select(null, files), complete, 'Fehlender Vergleich bleibt konservativ.');
});

async function withRunnerFixture(run) {
  const repository = await mkdtemp(join(tmpdir(), 'flipbase-marketplace-runner-'));
  try {
    await mkdir(join(repository, 'scripts'));
    await mkdir(join(repository, 'bin'));
    await run(repository);
  } finally {
    await rm(repository, { recursive: true, force: true });
  }
}

test('Runner verwendet die übergebene Umgebung und bewahrt positive Childexitcodes', async () => {
  await withRunnerFixture(async (repository) => {
    const capture = join(repository, 'environment.json');
    const script =
      'import {writeFileSync} from "node:fs"; writeFileSync(process.env.CAPTURE, JSON.stringify({ci:process.env.CI,sha:process.env.GITHUB_SHA,temp:process.env.RUNNER_TEMP,path:process.env.PATH})); process.exit(Number(process.env.FAIL_CODE ?? 0));';
    for (const name of [
      'kleinanzeigen-extension-browser.mjs',
      'kleinanzeigen-publication-browser.mjs',
    ])
      await writeFile(join(repository, 'scripts', name), script);
    const plan = { extensionRequired: true, workerBrowserTests: [] };
    const environment = {
      PATH: join(repository, 'bin'),
      CI: 'true',
      GITHUB_SHA: 'provided-commit',
      RUNNER_TEMP: repository,
      CAPTURE: capture,
      FAIL_CODE: '17',
    };
    await assert.rejects(
      runMarketplaceChecks('extension', plan, { repository, environment }),
      (error) => error.exitCode === 17,
    );
    assert.deepEqual(JSON.parse(await readFile(capture, 'utf8')), {
      ci: 'true',
      sha: 'provided-commit',
      temp: repository,
      path: [dirname(process.execPath), environment.PATH].join(delimiter),
    });
    const cli = fileURLToPath(new URL('./run-marketplace-checks.mjs', import.meta.url));
    const code = await new Promise((resolveExit, rejectExit) => {
      const child = spawn(process.execPath, [cli, 'extension'], {
        cwd: repository,
        env: { ...environment, MARKETPLACE_CHECK_PLAN: JSON.stringify(plan) },
        stdio: 'ignore',
      });
      child.once('error', rejectExit);
      child.once('exit', resolveExit);
    });
    assert.equal(code, 17);
  });
});

test('Imagebau und Fehlerdiagnose erhalten dieselbe Umgebung und verdecken den Fehler nicht', async () => {
  await withRunnerFixture(async (repository) => {
    const capture = join(repository, 'image-commands.jsonl');
    const script = `#!${process.execPath}\nconst fs=require('node:fs'); fs.appendFileSync(process.env.CAPTURE, JSON.stringify({args:process.argv.slice(2),sha:process.env.GITHUB_SHA,temp:process.env.RUNNER_TEMP,ci:process.env.CI,path:process.env.PATH})+'\\n'); if(process.argv.includes('session-imports'))process.exit(23);`;
    for (const name of ['docker', 'bash'])
      await writeFile(join(repository, 'bin', name), script, { mode: 0o755 });
    const environment = {
      PATH: join(repository, 'bin'),
      CI: 'true',
      GITHUB_ACTIONS: 'true',
      RUNNER_ENVIRONMENT: 'github-hosted',
      RUNNER_OS: 'Linux',
      GITHUB_SHA: 'provided-commit',
      RUNNER_TEMP: repository,
      CAPTURE: capture,
    };
    const plan = { workerImageRequired: false, sessionImageRequired: true };
    await assert.rejects(
      runMarketplaceChecks('images', plan, { repository, environment }),
      (error) => error.exitCode === 23,
    );
    const calls = (await readFile(capture, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    assert.equal(calls.length, 3);
    assert.ok(
      calls[0].args.includes('ghcr.io/grischatdev/flipbase-chromium-session:sha-provided-commit'),
    );
    assert.equal(calls[1].args[1], 'session-imports');
    assert.equal(calls[2].args[1], 'session-diagnostics');
    for (const call of calls)
      assert.deepEqual(
        { sha: call.sha, temp: call.temp, ci: call.ci, path: call.path },
        {
          sha: 'provided-commit',
          temp: repository,
          ci: 'true',
          path: [dirname(process.execPath), environment.PATH].join(delimiter),
        },
      );
  });
});

test('ein signalbeendeter Childprozess bleibt ein Fehler mit Exitcode eins', async () => {
  await withRunnerFixture(async (repository) => {
    await writeFile(
      join(repository, 'scripts/kleinanzeigen-extension-browser.mjs'),
      'process.kill(process.pid, "SIGTERM");',
    );
    await assert.rejects(
      runMarketplaceChecks(
        'extension',
        { extensionRequired: true, workerBrowserTests: [] },
        { repository, environment: {} },
      ),
      (error) => error.exitCode === 1,
    );
  });
});

test('Imageausführung lehnt lokale und ungeeignete Runner vor jedem Kindprozess ab', async () => {
  await withRunnerFixture(async (repository) => {
    const capture = join(repository, 'unexpected-process');
    const script = `#!${process.execPath}\nrequire('node:fs').writeFileSync(process.env.CAPTURE, 'started');`;
    for (const name of ['docker', 'bash', 'sudo'])
      await writeFile(join(repository, 'bin', name), script, { mode: 0o755 });
    const cli = fileURLToPath(new URL('./run-marketplace-checks.mjs', import.meta.url));
    const hosted = {
      GITHUB_ACTIONS: 'true',
      RUNNER_ENVIRONMENT: 'github-hosted',
      RUNNER_OS: 'Linux',
      RUNNER_TEMP: repository,
    };
    const rejected = [
      {},
      { CI: 'true' },
      { ...hosted, GITHUB_ACTIONS: '' },
      { ...hosted, RUNNER_ENVIRONMENT: '' },
      { ...hosted, RUNNER_ENVIRONMENT: 'self-hosted' },
      { ...hosted, RUNNER_OS: 'Windows' },
      { ...hosted, RUNNER_TEMP: '' },
      { ...hosted, RUNNER_TEMP: 'relative' },
    ];
    for (const context of rejected) {
      const environment = {
        ...context,
        PATH: join(repository, 'bin'),
        CAPTURE: capture,
        MARKETPLACE_CHECK_PLAN: JSON.stringify({
          workerImageRequired: true,
          sessionImageRequired: true,
        }),
      };
      await assert.rejects(
        exec(process.execPath, [cli, 'images'], { cwd: repository, env: environment }),
        (error) => error.code === 1 && /Vorabcheck unvollständig/u.test(error.stderr),
      );
      await assert.rejects(access(capture), { code: 'ENOENT' });
    }
    // Ein nicht ausgewählter Imagebereich benötigt auch lokal keinen Runner.
    await runMarketplaceChecks(
      'images',
      { workerImageRequired: false, sessionImageRequired: false },
      { repository, environment: {} },
    );
  });
});

test('direkte Shellprüfungen schützen auch sudo, Diagnosen und Cleanup vor lokalen Aufrufen', async () => {
  await withRunnerFixture(async (repository) => {
    const capture = join(repository, 'unexpected-host-command');
    const script = `#!${process.execPath}\nrequire('node:fs').appendFileSync(process.env.CAPTURE, 'started\\n');`;
    for (const name of ['docker', 'sudo'])
      await writeFile(join(repository, 'bin', name), script, { mode: 0o755 });
    const shell = fileURLToPath(new URL('./check-marketplace-images.sh', import.meta.url));
    const environment = {
      PATH: [dirname(process.execPath), join(repository, 'bin'), '/usr/bin', '/bin'].join(
        delimiter,
      ),
      CAPTURE: capture,
      CI: 'true',
      RUNNER_TEMP: repository,
      WORKER_IMAGE: 'fixture-worker',
      BROKER_IMAGE: 'fixture-broker',
    };
    for (const check of [...marketplaceImageChecks.map(({ id }) => id), 'session-diagnostics']) {
      await assert.rejects(
        exec('/bin/bash', [shell, check], { cwd: repository, env: environment }),
        (error) => error.code === 1 && /Vorabcheck unvollständig/u.test(error.stderr),
      );
      await assert.rejects(access(capture), { code: 'ENOENT' });
    }
    // Positiver Prozessgegenfall mit ausschließlich protokollierendem Dockerersatz.
    await exec('/bin/bash', [shell, 'worker-separation'], {
      cwd: repository,
      env: {
        ...environment,
        GITHUB_ACTIONS: 'true',
        RUNNER_ENVIRONMENT: 'github-hosted',
        RUNNER_OS: 'Linux',
      },
    });
    assert.equal((await readFile(capture, 'utf8')).trim().split('\n').length, 3);
  });
});

test('gemeinsamer Fotorenderer wählt Uploadbrowser und beide Images aus', () => {
  const renderer = 'supabase/functions/_shared/vinted-listing-photo-renderer.mts';
  const source = 'services/marketplace-worker/src/vinted-browser-photo-export.ts';
  const files = {
    [browserTest]:
      "import { exportVintedListingPhoto } from '../../src/vinted-browser-photo-export.ts';",
    [source]:
      "import { renderVintedListingPhoto } from '../../../supabase/functions/_shared/vinted-listing-photo-renderer.mts';",
    [renderer]: 'export function renderVintedListingPhoto() {}',
  };
  const plan = select([renderer], files);
  assert.deepEqual(plan.workerBrowserTests, [browserTest]);
  assert.equal(plan.workerImageRequired, true);
  assert.equal(plan.sessionImageRequired, true);
});

test('Worker-Browser-Sharding verteilt Dateien vollständig, eindeutig und ausgewogen', () => {
  const manyTests = [
    'services/marketplace-worker/test/browser/vinted-listing-submit-confirmation.browser.test.ts',
    'services/marketplace-worker/test/browser/vinted-listing-fields.browser.test.ts',
    'services/marketplace-worker/test/browser/vinted-listing-relist.browser.test.ts',
    'services/marketplace-worker/test/browser/vinted-listing-submit.browser.test.ts',
    'services/marketplace-worker/test/browser/vinted-login.browser.test.ts',
    'services/marketplace-worker/test/browser/vinted-listing-photos.browser.test.ts',
    'services/marketplace-worker/test/browser/vinted-listing-price.browser.test.ts',
    'services/marketplace-worker/test/browser/vinted-challenge.browser.test.ts',
    'services/marketplace-worker/test/browser/browser-drag.browser.test.ts',
  ];
  assert.deepEqual(buildWorkerBrowserMatrix([]), []);
  assert.deepEqual(buildWorkerBrowserMatrix(manyTests.slice(0, 2)), [{ shard: '1/1' }]);
  assert.deepEqual(buildWorkerBrowserMatrix(manyTests.slice(0, 5)), [
    { shard: '1/2' },
    { shard: '2/2' },
  ]);
  const matrix = buildWorkerBrowserMatrix(manyTests);
  assert.deepEqual(matrix, [
    { shard: '1/4' },
    { shard: '2/4' },
    { shard: '3/4' },
    { shard: '4/4' },
  ]);
  const plan = { extensionRequired: false, workerBrowserTests: manyTests };
  const combined = matrix.flatMap(({ shard }) => {
    const commands = marketplaceCheckCommands('worker-browser', plan, { shard, concurrency: 2 });
    assert.equal(commands.length, 1);
    assert.equal(commands[0][2], '--test-concurrency=2');
    return commands[0].slice(3);
  });
  assert.deepEqual([...combined].sort(), [...manyTests].sort());
  // Die vier schwersten Dateien landen auf vier verschiedenen Shards.
  const heavy = manyTests.slice(0, 4);
  for (const { shard } of matrix) {
    const filesInShard = selectWorkerBrowserShard(manyTests, shard);
    assert.equal(filesInShard.filter((file) => heavy.includes(file)).length, 1);
  }
  for (const invalidShard of ['0/4', '5/4', '1/0', 'bad'])
    assert.throws(() => marketplaceCheckCommands('worker-browser', plan, { shard: invalidShard }));
  for (const invalidConcurrency of ['0', '5', 'abc'])
    assert.throws(() =>
      marketplaceCheckCommands('worker-browser', plan, { concurrency: invalidConcurrency }),
    );
});

test('Gemessene Laufzeiten gehören zu vorhandenen Testdateien und lasten die Gruppen gleichmäßig aus', async () => {
  const directory = 'services/marketplace-worker/test/browser';
  const files = (await readdir(new URL(`../${directory}`, import.meta.url)))
    .filter((name) => name.endsWith('.browser.test.ts'))
    .map((name) => `${directory}/${name}`);
  const names = new Set(files.map((file) => posix.basename(file)));
  for (const name of workerBrowserWeights.keys()) assert.ok(names.has(name), name);
  const weight = (file) => workerBrowserWeights.get(posix.basename(file)) ?? 20;
  const groups = buildWorkerBrowserMatrix(files).map(({ shard }) =>
    selectWorkerBrowserShard(files, shard).reduce((total, file) => total + weight(file), 0),
  );
  assert.ok(Math.max(...groups) - Math.min(...groups) <= 40, groups.join(', '));
});

test('Marketplace-Imagebau aktiviert optional getrennte BuildKit-GHA-Scopes', () => {
  const { commands } = marketplaceImageCommands(select(null), 'sha-test', { cache: 'gha' });
  const dockerCalls = commands.filter(([command]) => command === 'docker').map(([, args]) => args);
  assert.equal(dockerCalls.length, 3);
  assert.ok(dockerCalls[0].includes('type=gha,scope=marketplace-worker'));
  assert.ok(dockerCalls[0].includes('type=gha,scope=marketplace-worker,mode=max'));
  assert.ok(dockerCalls[1].includes('type=gha,scope=marketplace-worker'));
  assert.ok(dockerCalls[1].includes('type=gha,scope=marketplace-broker'));
  assert.ok(dockerCalls[1].includes('type=gha,scope=marketplace-broker,mode=max'));
  assert.ok(dockerCalls[2].includes('type=gha,scope=marketplace-session'));
  assert.ok(dockerCalls[2].includes('type=gha,scope=marketplace-session,mode=max'));
  assert.throws(() => marketplaceImageCommands(select(null), 'sha-test', { cache: 'invalid' }));
});
