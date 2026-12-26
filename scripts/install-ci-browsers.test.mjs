import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  APT_RETRY_CONFIG,
  installBrowsers,
  launchCheck,
  parseArguments,
} from './install-ci-browsers.mjs';

function recorder(exitCodes) {
  const calls = [];
  const runCommand = async (command, args, options) => {
    const shown =
      command === process.execPath ? ['node', ...args.slice(0, 2), '<launch>'] : [command, ...args];
    calls.push({ command: shown.join(' '), input: options?.input });
    return exitCodes.shift() ?? 0;
  };
  return { calls, runCommand };
}

test('accepts known browsers and the headless shell only for chromium', () => {
  assert.deepEqual(parseArguments(['--only-shell', 'chromium']), {
    onlyShell: true,
    browsers: ['chromium'],
  });
  assert.deepEqual(parseArguments(['chromium', 'webkit']), {
    onlyShell: false,
    browsers: ['chromium', 'webkit'],
  });
  assert.throws(() => parseArguments([]));
  assert.throws(() => parseArguments(['chrome']));
  assert.throws(() => parseArguments(['--only-shell', 'webkit']));
});

test('skips apt when the browser starts without extra system packages', async () => {
  const { calls, runCommand } = recorder([0, 0]);

  assert.equal(
    await installBrowsers({ onlyShell: true, browsers: ['chromium'] }, runCommand, () => {}),
    'present',
  );
  assert.deepEqual(
    calls.map(({ command }) => command),
    ['npx playwright install --only-shell chromium', 'node --input-type=module -e <launch>'],
  );
});

test('installs missing packages with apt retries and fails loudly when apt fails', async () => {
  const missing = recorder([0, 1, 0, 0]);
  assert.equal(
    await installBrowsers(
      { onlyShell: false, browsers: ['chromium', 'webkit'] },
      missing.runCommand,
      () => {},
    ),
    'installed',
  );
  assert.deepEqual(
    missing.calls.map(({ command }) => command),
    [
      'npx playwright install chromium webkit',
      'node --input-type=module -e <launch>',
      'sudo tee /etc/apt/apt.conf.d/80-flipbase-retries',
      'npx playwright install-deps chromium webkit',
    ],
  );
  assert.equal(missing.calls[2].input, APT_RETRY_CONFIG);

  const broken = recorder([0, 1, 0, 100]);
  await assert.rejects(
    installBrowsers({ onlyShell: false, browsers: ['chromium'] }, broken.runCommand, () => {}),
    /Systempakete/u,
  );
  await assert.rejects(
    installBrowsers(
      { onlyShell: false, browsers: ['chromium'] },
      recorder([1]).runCommand,
      () => {},
    ),
    /Browserdownload/u,
  );
});

test('launch check starts every requested browser from the job folder', () => {
  const source = launchCheck(['chromium', 'webkit']);
  assert.match(source, /createRequire\(process\.cwd\(\) \+ '\/'\)\('playwright-core'\)/u);
  assert.match(source, /\["chromium","webkit"\]/u);
  assert.match(source, /await browser\.close\(\)/u);
});

test('native worker checks use a separate Firefox installation in CI and manual publication', async () => {
  for (const workflow of ['ci', 'marketplace-image-publish']) {
    const source = await readFile('.github/workflows/' + workflow + '.yml', 'utf8');
    assert.match(source, /-worker-firefox-.*services\/marketplace-worker\/package-lock\.json/u);
    const installs = [
      ...source.matchAll(/\.\.\/\.\.\/scripts\/install-ci-browsers\.mjs ([^)\r\n]+)/gu),
    ];
    assert.deepEqual(
      installs.map((match) => parseArguments(match[1].trim().split(/\s+/u))),
      [{ onlyShell: false, browsers: ['firefox'] }],
    );
    const sandbox = source.indexOf('node scripts/configure-worker-browser-sandbox.mjs');
    assert.ok(installs[0].index < sandbox);
    assert.ok(sandbox < source.indexOf('node scripts/run-marketplace-checks.mjs worker-browser'));
  }
});

test('CI installs browsers only through this helper and starts Supabase without unused services', async () => {
  const source = await readFile('.github/workflows/ci.yml', 'utf8');
  assert.doesNotMatch(source, /playwright install --with-deps/u);
  assert.match(source, /install-ci-browsers\.mjs --only-shell chromium/u);
  // Nur die Browsertests zeigen Bilder und brauchen deshalb die Bildverkleinerung.
  assert.deepEqual(source.match(/npx supabase start[^\n]*/gu), [
    'npx supabase start -x imgproxy,logflare,vector,supavisor',
    'npx supabase start -x logflare,vector,supavisor',
  ]);
});
