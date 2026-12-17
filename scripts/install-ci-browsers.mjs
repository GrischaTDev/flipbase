// Installiert Playwright-Browser im CI ohne unnötigen apt-Lauf.
// `playwright install --with-deps` fragt bei jedem Job den Ubuntu-Paketspiegel ab.
// Antwortet der Spiegel langsam, hing dieser Schritt am 8. Dezember 2026 bis zu
// 15 Minuten. Der Runner bringt alle Bibliotheken für Chromium mit; es fehlten nur
// Zusatzschriften für CJK- und Sonderzeichen. Flipbase liefert seine Schrift (Inter)
// selbst aus und vergleicht keine Bildschirmfotos. Deshalb wird zuerst nur der
// Browser geladen und apt nur genutzt, wenn der Browser ohne Pakete nicht startet.
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const allowedBrowsers = new Set(['chromium', 'firefox', 'webkit']);
export const APT_RETRY_CONFIG =
  'Acquire::Retries "3";\nAcquire::http::Timeout "20";\nAcquire::https::Timeout "20";\n';

export function parseArguments(argv) {
  const onlyShell = argv.includes('--only-shell');
  const browsers = argv.filter((arg) => arg !== '--only-shell');
  if (!browsers.length || browsers.some((browser) => !allowedBrowsers.has(browser)))
    throw new Error('Aufruf: install-ci-browsers.mjs [--only-shell] chromium|firefox|webkit …');
  if (onlyShell && browsers.some((browser) => browser !== 'chromium'))
    throw new Error('--only-shell gilt nur für chromium.');
  return { onlyShell, browsers };
}

/** Startet jeden Browser einmal kopflos; scheitert, wenn Systembibliotheken fehlen. */
export function launchCheck(browsers) {
  return [
    "import { createRequire } from 'node:module';",
    "const playwright = createRequire(process.cwd() + '/')('playwright-core');",
    `for (const name of ${JSON.stringify(browsers)}) {`,
    '  const browser = await playwright[name].launch();',
    '  await browser.close();',
    '}',
  ].join('\n');
}

function run(command, args, { input } = {}) {
  return new Promise((resolveExit) => {
    const child = spawn(command, args, {
      stdio: [input ? 'pipe' : 'inherit', 'inherit', 'inherit'],
    });
    if (input) child.stdin.end(input);
    child.on('error', (error) => {
      console.error(error.message);
      resolveExit(1);
    });
    child.on('exit', (code) => resolveExit(code ?? 1));
  });
}

export async function installBrowsers(
  { onlyShell, browsers },
  runCommand = run,
  log = console.log,
) {
  const started = Date.now();
  const seconds = () => `${Math.round((Date.now() - started) / 1000)} s`;
  const browserArgs = [...(onlyShell ? ['--only-shell'] : []), ...browsers];

  if ((await runCommand('npx', ['playwright', 'install', ...browserArgs])) !== 0)
    throw new Error('Browserdownload fehlgeschlagen.');
  log(`Browser geladen nach ${seconds()}.`);

  if (
    (await runCommand(process.execPath, ['--input-type=module', '-e', launchCheck(browsers)])) === 0
  ) {
    log(`Browser startet ohne zusätzliche Systempakete (${seconds()}).`);
    return 'present';
  }

  log('Browser startet nicht; fehlende Systempakete werden mit apt nachinstalliert.');
  await runCommand('sudo', ['tee', '/etc/apt/apt.conf.d/80-flipbase-retries'], {
    input: APT_RETRY_CONFIG,
  });
  if ((await runCommand('npx', ['playwright', 'install-deps', ...browsers])) !== 0)
    throw new Error('Systempakete für den Browser konnten nicht installiert werden.');
  log(`Systempakete installiert nach ${seconds()}.`);
  return 'installed';
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    await installBrowsers(parseArguments(process.argv.slice(2)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
