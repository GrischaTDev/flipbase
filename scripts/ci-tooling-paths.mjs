// Diese bekannten Werkzeuge steuern Prüfungen, werden aber nicht als
// Anwendungs-, Dienst- oder Image-Laufzeit ausgeliefert. Neue unbekannte
// Werkzeuge bleiben konservativ; keine ganze Verzeichnisgruppe ausnehmen.
const ciToolingPaths = new Set([
  'scripts/npm-toolchain.test.mjs',
  'scripts/update-package-lock.mjs',
  'scripts/update-package-lock.test.mjs',
  '.github/workflows/ci.yml',
  '.github/workflows/chrome-store-release.yml',
  'scripts/publish-browser-extension.mjs',
  'scripts/package-browser-extension.test.mjs',
  'playwright.config.ts',
  'playwright.affected.config.ts',
  'playwright.ui.config.ts',
  'playwright.pr.config.ts',
  'playwright.browsers.config.ts',
  'scripts/deploy-script.test.mjs',
  'scripts/browser-test-selection.mjs',
  'scripts/browser-test-timings.mjs',
  'scripts/ci-tooling-paths.mjs',
  'scripts/install-test-selection-parser.mjs',
  'scripts/playwright-pr-smoke.test.mjs',
  'scripts/run-affected-tests.mjs',
  ...[
    'install-ci-browsers',
    'affected-tests',
    'ci-checks',
    'detect-supabase-changes',
    'marketplace-check-selection',
    'preflight',
    'required-checks',
    'reuse-pr-checks',
  ].flatMap((name) => [`scripts/${name}.mjs`, `scripts/${name}.test.mjs`]),
]);

export function isCiToolingPath(path) {
  return ciToolingPaths.has(path);
}
