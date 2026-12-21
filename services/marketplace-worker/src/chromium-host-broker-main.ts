import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { GoLoginSessionProxy } from './gologin-session-proxy.ts';
import { ChromiumContainerLauncher } from './chromium-container-launcher.ts';
import { chromiumHostHandler, chromiumHostOperations } from './chromium-host-broker.ts';

async function main(): Promise<void> {
  const capacity = Number(process.env['MARKETPLACE_BROWSER_MAX_CONCURRENT'] ?? '2');
  const rawEngine = process.env['MARKETPLACE_SESSION_ENGINE'];
  if (
    rawEngine !== undefined &&
    rawEngine !== '' &&
    rawEngine !== 'chrome' &&
    rawEngine !== 'camoucat'
  )
    throw new Error('Ungültige Sitzungsbrowser-Konfiguration');
  const defaultEngine = rawEngine === 'camoucat' ? 'camoucat' : undefined;
  const profileRoot = '/var/lib/flipbase-chromium/profiles';
  const launcher = new ChromiumContainerLauncher({
    onUncleanStop: (exitCode, oomKilled) => {
      process.stderr.write(
        `${JSON.stringify({ event: 'chromium_browser_stopped_uncleanly', exitCode, oomKilled })}\n`,
      );
    },
    onStartFailure: (stage, startupStep) => {
      process.stderr.write(
        `${JSON.stringify({ event: 'chromium_container_start_failed', stage, ...(startupStep ? { startupStep } : {}) })}\n`,
      );
    },
    image: process.env['MARKETPLACE_CHROMIUM_IMAGE'] ?? '',
    hostId: process.env['MARKETPLACE_CHROMIUM_HOST_ID'] ?? '',
    network: 'flipbase-browser',
    profileRoot,
    hostProfileRoot: '/opt/flipbase-marketplace/chromium/profiles',
    ...(defaultEngine ? { defaultEngine } : {}),
  });
  const token = (await readFile('/run/secrets/chromium-broker-token', 'utf8')).trim();
  const goLoginProxy = new GoLoginSessionProxy();
  goLoginProxy.server.listen(4181, '172.30.88.3');
  const handler = chromiumHostHandler(
    token,
    chromiumHostOperations(launcher, profileRoot, goLoginProxy, capacity),
  );
  const server = createServer((request, response) => {
    void handler(request, response);
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.maxConnections = 64;
  server.listen(4180, '0.0.0.0');
}
void main().catch(() => {
  process.stderr.write('Privater Chromium-Broker konnte nicht gestartet werden.\n');
  process.exitCode = 1;
});
