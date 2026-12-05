/**
 * Feste Startstufen der Chromium-Sitzung im Container. Die Sitzung schreibt die zuletzt
 * erreichte Stufe in eine Datei; der Container-Starter liest sie bei einem gescheiterten
 * Start und protokolliert nur Werte aus dieser Liste, nie freie Fehlermeldungen.
 */
export const chromiumStartupSteps = [
  'configuration',
  'proxy',
  'display',
  'window_manager',
  'chrome',
  'devtools_socket',
  'devtools_connected',
  'commands',
] as const;

export type ChromiumStartupStep = (typeof chromiumStartupSteps)[number];

export const chromiumStartupStepFile = '/tmp/startup-step';

export function parseChromiumStartupStep(value: string): ChromiumStartupStep | 'unknown' {
  const trimmed = value.trim();
  return chromiumStartupSteps.find((step) => step === trimmed) ?? 'unknown';
}
