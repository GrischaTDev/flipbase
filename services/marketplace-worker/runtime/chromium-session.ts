import { spawn, type ChildProcess } from 'node:child_process';
import { lstat, readFile, unlink, writeFile } from 'node:fs/promises';
import { type Server } from 'node:http';
import { execFile } from 'node:child_process';
import { chromium, type Browser } from 'playwright';
let remoteConnection: Browser | undefined;
let localConnection: Browser | undefined;
import { vintedBrowserActions } from '../src/vinted-browser-actions.ts';
import { ChromiumDesktopControls } from '../src/chromium-desktop-controls.ts';
import { commandRecord } from '../src/isolated-browser-actions.ts';
import { startSessionCommands } from './session-command-server.ts';
import { connect } from 'node:net';
import { createProxyForwarder } from '../../../tools/cloud-browser-pilot/proxy-forwarder.mjs';
import { closeChromeSession } from './chrome-session-stop.ts';
import {
  parseChromeSessionConfiguration,
  type SessionBrowserEngine,
} from './chrome-session-config.ts';
import {
  camoucatOpenboxConfig,
  camoucatProfileDirectory,
  launchCamoucatSession,
  waitForWindowManager,
  type CamoucatSessionHandle,
} from './camoucat-session.ts';
import {
  chromiumStartupStepFile,
  type ChromiumStartupStep,
} from '../src/chromium-startup-steps.ts';

let browser: ChildProcess | undefined;
let camoucatSession: CamoucatSessionHandle | undefined;
let display: ChildProcess | undefined;
let windowManager: ChildProcess | undefined;
let proxy: Server | undefined;
let finishing = false;
let isReady = false;
let commandServer: Awaited<ReturnType<typeof startSessionCommands>> | undefined;
// 78 kennzeichnet ausschließlich einen Startfehler mit erfolgreich geschlossenem Profil.
async function finish(exitCode: 0 | 1 | 78): Promise<void> {
  if (finishing) return;
  finishing = true;
  process.exitCode = exitCode;
  if (camoucatSession) {
    try {
      await camoucatSession.close();
    } catch {
      process.exitCode = 75;
    }
    camoucatSession = undefined;
  }
  if (browser && browser.exitCode === null && browser.signalCode === null) {
    try {
      await closeChromeSession(
        localConnection,
        () => browser?.exitCode === null && browser.signalCode === null,
      );
    } catch {
      process.exitCode = 75;
    }
    // 75 meldet den unsauberen Profilabschluss. Der Host muss das physische
    // Containerende trotzdem unabhängig bestätigen, bevor er andere Konten startet.
    if (browser.exitCode === null && browser.signalCode === null) {
      process.exitCode = 75;
      browser.kill('SIGKILL');
    }
  }
  commandServer?.close();
  if (remoteConnection)
    await remoteConnection.close().catch(() => {
      process.exitCode = 75;
    });
  proxy?.closeAllConnections();
  proxy?.close();
  windowManager?.kill('SIGTERM');
  display?.kill('SIGTERM');
}
process.on('SIGTERM', () => {
  void finish(0);
});
process.on('SIGINT', () => {
  void finish(0);
});
async function waitForSocket(address: string | number): Promise<void> {
  for (let attempt = 0; attempt < 100 && !finishing; attempt++) {
    const ready = await new Promise<boolean>((resolve) => {
      const socket = typeof address === 'string' ? connect(address) : connect(address, '127.0.0.1');
      socket.setTimeout(250);
      socket.on('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.on('error', () => {
        socket.destroy();
        resolve(false);
      });
      socket.on('timeout', () => {
        socket.destroy();
        resolve(false);
      });
    });
    if (ready) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Chrome-Sitzungsdienst nicht bereit');
}

/** Hält nur die feste Startstufe fest; ein Schreibfehler darf den Start nicht beeinflussen. */
async function markStartupStep(step: ChromiumStartupStep): Promise<void> {
  await writeFile(chromiumStartupStepFile, step, { mode: 0o600 }).catch(() => undefined);
}
/**
 * Umlaute, ß und € liegen damit fest auf der Tastatur. Sonst belegt xdotool für jedes solche
 * Zeichen kurz eine freie Taste um, und ein ausgelasteter Chrome verpasst den Anschlag.
 * Ohne die Belegung bleibt die Eingabe möglich; die Anmeldung prüft jedes Feld und tippt neu.
 */
async function useGermanKeyboardLayout(): Promise<void> {
  await new Promise<void>((resolve) => {
    execFile('setxkbmap', ['de', 'nodeadkeys'], { timeout: 5_000 }, () => resolve());
  });
}
async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false;
    throw error;
  }
}

/** Bestehende Profile behalten ihre Engine; nur neue Profile übernehmen die Vorgabe. */
async function resolveSessionEngine(
  requested: SessionBrowserEngine,
): Promise<SessionBrowserEngine> {
  if (await pathExists(camoucatProfileDirectory)) return 'camoucat';
  if (await pathExists('/profile/Default')) return 'chrome';
  return requested;
}

async function startup(): Promise<void> {
  await markStartupStep('configuration');
  let serialized: string | undefined;
  const deadline = Date.now() + 60_000;
  while (!serialized && Date.now() < deadline && !finishing) {
    try {
      serialized = await readFile('/tmp/startup.json', 'utf8');
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  if (!serialized || serialized.length > 16_384) throw new Error('Sitzungskonfiguration fehlt');
  const metadata = await lstat('/tmp/startup.json');
  if (!metadata.isFile() || metadata.isSymbolicLink() || (metadata.mode & 0o077) !== 0)
    throw new Error('Private Sitzungskonfiguration erforderlich');
  await unlink('/tmp/startup.json');
  const configuration = commandRecord(JSON.parse(serialized));
  if (configuration.remoteEndpoint !== undefined) {
    if (
      typeof configuration.remoteEndpoint !== 'string' ||
      !/^ws:\/\/172\.30\.88\.3:4181\/session\/[0-9a-f-]{36}$/.test(configuration.remoteEndpoint)
    )
      throw new Error('Ungültiger GoLogin-Sitzungskanal');
    await markStartupStep('devtools_socket');
    const connection = await chromium.connectOverCDP(configuration.remoteEndpoint, {
      timeout: 30000,
    });
    remoteConnection = connection;
    await markStartupStep('devtools_connected');
    const page = connection.contexts()[0]?.pages()[0];
    if (!page) throw new Error('Browserseite fehlt');
    await markStartupStep('commands');
    commandServer = await startSessionCommands(vintedBrowserActions(connection));
    isReady = true;
    return;
  }
  const settings = parseChromeSessionConfiguration(configuration);
  const engine = await resolveSessionEngine(settings.engine);
  if (engine === 'chrome') {
    try {
      await lstat('/profile/SingletonLock');
      throw new Error('Chromeprofil ist noch gesperrt');
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    }
  }
  process.env.DISPLAY = ':99';
  process.env.HOME = '/home/node';
  process.env.TZ = 'Europe/Berlin';
  process.env.LANG = 'de_DE.UTF-8';
  process.env.LANGUAGE = 'de_DE:de';
  if (settings.proxy) {
    await markStartupStep('proxy');
    proxy = createProxyForwarder(settings.proxy);
    proxy.on('error', () => {
      void finish(isReady ? 1 : 78);
    });
    await new Promise<void>((resolve) => proxy?.listen(3128, '127.0.0.1', resolve));
  }
  if (finishing) return;
  await markStartupStep('display');
  display = spawn(
    'Xvfb',
    [
      ':99',
      '-screen',
      '0',
      `${settings.width}x${settings.height}x24`,
      '-nolisten',
      'tcp',
      '-ac',
      '-noreset',
    ],
    { stdio: 'ignore' },
  );
  display.on('error', () => {
    void finish(isReady ? 1 : 78);
  });
  display.on('exit', () => {
    if (!finishing) void finish(isReady ? 1 : 78);
  });
  await waitForSocket('/tmp/.X11-unix/X99');
  if (finishing) return;
  await useGermanKeyboardLayout();
  if (finishing) return;
  await markStartupStep('window_manager');
  const openboxArgs: string[] = [];
  if (engine === 'camoucat') {
    const configPath = '/tmp/openbox-camoucat.xml';
    await writeFile(configPath, camoucatOpenboxConfig, { mode: 0o600 });
    openboxArgs.push('--config-file', configPath);
  }
  windowManager = spawn('openbox', openboxArgs, { stdio: 'ignore' });
  windowManager.on('error', () => {
    void finish(isReady ? 1 : 78);
  });
  windowManager.on('exit', () => {
    if (!finishing) void finish(isReady ? 1 : 78);
  });
  if (engine === 'camoucat') await waitForWindowManager();
  const desktop = new ChromiumDesktopControls({
    width: settings.width,
    height: settings.height,
    authorize: async () => {
      if (finishing) throw new Error('Sitzung beendet');
    },
    execute: (argumentsList, input, signal) =>
      new Promise((resolve, reject) => {
        const program = argumentsList[0];
        if (!program) return reject(new Error('Browserbedienung fehlt'));
        const child = execFile(
          program,
          argumentsList.slice(1),
          { encoding: 'buffer', timeout: 15000, maxBuffer: 8 * 1024 * 1024, signal },
          (error, stdout) =>
            error ? reject(new Error('Browserbedienung fehlgeschlagen')) : resolve(stdout),
        );
        // Ein Abbruch kann den Eingabekanal schließen, während Text noch geschrieben wird.
        child.stdin?.on('error', () => reject(new Error('Browserbedienung fehlgeschlagen')));
        child.stdin?.end(input ?? '');
      }),
  });
  await markStartupStep('chrome');
  if (engine === 'camoucat') {
    await markStartupStep('devtools_socket');
    camoucatSession = await launchCamoucatSession({
      width: settings.width,
      height: settings.height,
      hasProxy: Boolean(settings.proxy),
    });
    if (finishing) return;
    camoucatSession.context.on('close', () => {
      if (!finishing) void finish(isReady ? 0 : 78);
    });
    await markStartupStep('devtools_connected');
    await markStartupStep('commands');
    commandServer = await startSessionCommands(
      vintedBrowserActions(camoucatSession.connection, desktop),
    );
    isReady = true;
    return;
  }
  browser = spawn('google-chrome-stable', settings.argumentsList, { stdio: 'ignore' });
  browser.on('error', () => {
    void finish(isReady ? 1 : 78);
  });
  browser.on('exit', (code) => {
    if (!finishing) void finish(isReady ? (code === 0 ? 0 : 1) : 78);
  });
  await waitForSocket(9223);
  if (finishing) return;
  await markStartupStep('devtools_socket');
  const connection = await chromium.connectOverCDP('http://127.0.0.1:9223', {
    timeout: 10000,
    noDefaults: true,
  });
  localConnection = connection;
  await markStartupStep('devtools_connected');
  const page = connection.contexts()[0]?.pages()[0];
  if (!page) throw new Error('Browserseite fehlt');
  await markStartupStep('commands');
  commandServer = await startSessionCommands(vintedBrowserActions(connection, desktop));
  isReady = true;
}
// Fehlermeldungen können Browser-URLs oder Zugangsdaten enthalten und werden nicht ausgegeben.
startup().catch(() => {
  void finish(isReady ? 1 : 78);
});
