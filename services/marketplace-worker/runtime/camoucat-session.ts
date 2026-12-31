import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { lstat, mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { firefox, type BrowserContext } from 'playwright';
import { getRandomPreset, launchOptions } from 'camoucat';
import type { BrowserConnection } from '../src/cloud-browser-contracts.ts';

export const camoucatExecutablePath = '/opt/camoucat/camoucat';
export const camoucatProfileDirectory = '/profile/camoucat';
export const camoucatIdentityFile = '/profile/camoucat-identity.json';

interface StoredCamoucatIdentity {
  version: 1;
  os: 'windows';
  preset: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Hält pro Profil genau eine Windows-Identität dauerhaft fest, damit Vinted
 * bei wiederholten Sitzungen dasselbe Gerät statt eines neuen Rechners sieht.
 */
export async function loadOrCreateCamoucatIdentity(
  identityFile = camoucatIdentityFile,
): Promise<StoredCamoucatIdentity> {
  try {
    const metadata = await lstat(identityFile);
    if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > 65_536)
      throw new Error('Ungültige Camoucat-Profilidentität');
    const parsed: unknown = JSON.parse(await readFile(identityFile, 'utf8'));
    if (
      !isRecord(parsed) ||
      parsed.version !== 1 ||
      parsed.os !== 'windows' ||
      !isRecord(parsed.preset)
    )
      throw new Error('Ungültige Camoucat-Profilidentität');
    return parsed as unknown as StoredCamoucatIdentity;
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
  }

  const preset = getRandomPreset('windows');
  if (!isRecord(preset)) throw new Error('Windows-Geräteprofil für Camoucat fehlt');
  const identity: StoredCamoucatIdentity = { version: 1, os: 'windows', preset };
  const pending = `${identityFile}.pending`;
  await writeFile(pending, `${JSON.stringify(identity)}\n`, { mode: 0o600 });
  await rename(pending, identityFile);
  return identity;
}

export interface CamoucatSessionHandle {
  context: BrowserContext;
  connection: BrowserConnection;
  close(): Promise<void>;
}

export const camoucatOpenboxConfig = `<?xml version="1.0" encoding="UTF-8"?>
<openbox_config xmlns="http://openbox.org/3.4/rc">
  <resistance>
    <strength>0</strength>
    <screen_edge_strength>0</screen_edge_strength>
  </resistance>
  <focus>
    <focusNew>yes</focusNew>
    <followMouse>no</followMouse>
  </focus>
  <placement>
    <policy>Smart</policy>
    <center>no</center>
  </placement>
  <theme>
    <keepBorder>no</keepBorder>
  </theme>
  <desktops>
    <number>1</number>
    <firstdesk>1</firstdesk>
  </desktops>
  <mouse>
    <context name="Client">
      <mousebind button="Left" action="Press">
        <action name="Focus"/>
        <action name="Raise"/>
      </mousebind>
      <mousebind button="Middle" action="Press">
        <action name="Focus"/>
        <action name="Raise"/>
      </mousebind>
      <mousebind button="Right" action="Press">
        <action name="Focus"/>
        <action name="Raise"/>
      </mousebind>
    </context>
  </mouse>
  <applications>
    <application class="*">
      <decor>no</decor>
      <position force="yes">
        <x>0</x>
        <y>0</y>
      </position>
      <maximized>yes</maximized>
    </application>
  </applications>
</openbox_config>
`;

async function runX11Command(command: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 3_000 }, (error, stdout) => {
      resolve(error ? null : stdout);
    });
  });
}

/** Stellt sicher, dass das Camoucat-Fenster ohne Rand exakt das gesamte Xvfb-Display ausfüllt. */
async function maximizeCamoucatWindow(width: number, height: number): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const output = await runX11Command('wmctrl', ['-l']);
    const lines = (output ?? '')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (lines.length > 0) {
      for (const line of lines) {
        const windowId = line.split(/\s+/u)[0];
        if (!windowId) continue;
        await runX11Command('wmctrl', [
          '-i',
          '-r',
          windowId,
          '-b',
          'remove,maximized_vert,maximized_horz',
        ]);
        await runX11Command('wmctrl', ['-i', '-r', windowId, '-e', `0,0,0,${width},${height}`]);
        await runX11Command('wmctrl', [
          '-i',
          '-r',
          windowId,
          '-b',
          'add,maximized_vert,maximized_horz',
        ]);
        await runX11Command('wmctrl', ['-i', '-a', windowId]);
      }
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

export async function waitForWindowManager(): Promise<void> {
  for (let attempt = 0; attempt < 25; attempt++) {
    const output = await runX11Command('wmctrl', ['-m']);
    if (output && output.includes('Openbox')) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

export interface CamoucatScreenConfig {
  width: number;
  height: number;
  availWidth: number;
  availHeight: number;
}

const WINDOWS_TASKBAR_HEIGHT = 48;
const FALLBACK_DESKTOP_WIDTH = 1920;
const FALLBACK_DESKTOP_HEIGHT = 1080;

/**
 * Liefert eine zum Fenster passende Windows-Bildschirmgeometrie.
 * Kleinere Presets (z. B. 1280×720) würden sonst unterhalb unseres 1280×900-Fensters liegen
 * oder ein Fenster außerhalb von (0, 0) platzieren.
 */
export function resolveCamoucatScreenConfig(
  preset: Record<string, unknown>,
  windowWidth: number,
  windowHeight: number,
): CamoucatScreenConfig {
  const rawScreen = isRecord(preset.screen) ? preset.screen : null;
  const presetWidth =
    rawScreen && typeof rawScreen.width === 'number' && Number.isFinite(rawScreen.width)
      ? Math.trunc(rawScreen.width)
      : 0;
  const presetHeight =
    rawScreen && typeof rawScreen.height === 'number' && Number.isFinite(rawScreen.height)
      ? Math.trunc(rawScreen.height)
      : 0;
  const presetAvailHeight =
    rawScreen && typeof rawScreen.availHeight === 'number' && Number.isFinite(rawScreen.availHeight)
      ? Math.trunc(rawScreen.availHeight)
      : presetHeight - WINDOWS_TASKBAR_HEIGHT;

  if (
    presetWidth >= windowWidth &&
    presetHeight >= windowHeight &&
    presetAvailHeight >= windowHeight
  ) {
    return {
      width: presetWidth,
      height: presetHeight,
      availWidth: presetWidth,
      availHeight: Math.min(presetHeight, presetAvailHeight),
    };
  }

  const width = Math.max(FALLBACK_DESKTOP_WIDTH, windowWidth);
  const height = Math.max(FALLBACK_DESKTOP_HEIGHT, windowHeight + WINDOWS_TASKBAR_HEIGHT);
  return {
    width,
    height,
    availWidth: width,
    availHeight: height - WINDOWS_TASKBAR_HEIGHT,
  };
}

/** Erst im vom Broker freigegebenen Profil anlegen. Ein vorhandener Altbestand bleibt unberührt. */
export async function prepareCamoucatProfileDirectory(profileDir: string): Promise<void> {
  const parent = dirname(profileDir);
  if ((await realpath(parent)) !== parent) throw new Error('Ungültiger Camoucat-Profilpfad');
  await mkdir(profileDir, { recursive: true, mode: 0o700 });
  const directory = await lstat(profileDir);
  if (
    !directory.isDirectory() ||
    (process.platform !== 'win32' &&
      (directory.uid !== process.getuid?.() || (directory.mode & 0o777) !== 0o700))
  )
    throw new Error('Ungültiges Camoucat-Profilverzeichnis');

  // Nach bestätigtem Containerstopp darf nur der zurückgebliebene Firefox-Link entfernt werden.
  const lock = join(profileDir, 'lock');
  const marker = await lstat(lock).catch((error: unknown) => {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    return null;
  });
  if (!marker) return;
  if (!marker.isSymbolicLink()) throw new Error('Unbekannte Camoucat-Profilsperre');
  await unlink(lock);
}

export async function launchCamoucatSession(options: {
  width: number;
  height: number;
  hasProxy: boolean;
  executablePath?: string;
  profileDirectory?: string;
  identityFile?: string;
}): Promise<CamoucatSessionHandle> {
  const profileDir = options.profileDirectory ?? camoucatProfileDirectory;
  const executablePath = options.executablePath ?? camoucatExecutablePath;

  await prepareCamoucatProfileDirectory(profileDir);
  const identity = await loadOrCreateCamoucatIdentity(options.identityFile);
  const screen = resolveCamoucatScreenConfig(identity.preset, options.width, options.height);

  const built = await launchOptions({
    os: 'windows',
    locale: 'de-DE',
    headless: false,
    geoip: false,
    i_know_what_im_doing: true,
    fingerprint_preset: identity.preset,
    // Camoucat ersetzt sonst exportierte Produktfotos durch Zufallsfarben. Auch in
    // bestehenden Profilen die alten Canvas-Sperren für die Hauptseite zurücknehmen.
    canvas_noise: false,
    firefox_user_prefs: {
      // Firefox berücksichtigt die Kapazität in KiB nur bei fester Cachegröße.
      'browser.cache.disk.smart_size.enabled': false,
      'browser.cache.disk.capacity': 128 * 1024,
      'privacy.baselineFingerprintingProtection.overrides':
        '+CanvasExtractionFromThirdPartiesIsBlocked',
    },
    window: [options.width, options.height],
    ...(options.hasProxy ? { proxy: { server: 'http://127.0.0.1:3128' } } : {}),
    config: {
      timezone: 'Europe/Berlin',
      // Sperrt das GTK-/X11-Fenster auf (0, 0), damit Camoucat es nach dem Start
      // nicht relativ zu einem größeren Monitor versetzt und native Klicks danebenliegen.
      'window.screenX': 0,
      'window.screenY': 0,
      'screen.width': screen.width,
      'screen.height': screen.height,
      'screen.availWidth': screen.availWidth,
      'screen.availHeight': screen.availHeight,
    },
    executable_path: executablePath,
    enable_cache: true,
    exclude_addons: ['UBO'],
  });

  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(built.env ?? {})) {
    if (value !== undefined && value !== null) env[key] = String(value);
  }
  env.DISPLAY = ':99';
  env.HOME = '/home/node';
  env.TZ = 'Europe/Berlin';
  env.LANG = 'de_DE.UTF-8';
  env.LANGUAGE = 'de_DE:de';

  const context = await firefox.launchPersistentContext(profileDir, {
    executablePath: built.executablePath ?? executablePath,
    args: built.args,
    env,
    firefoxUserPrefs: built.firefoxUserPrefs,
    headless: false,
    // chromium-session.ts übernimmt SIGTERM/SIGINT selbst, damit context.close() nicht
    // mit Playwrights eingebautem Signal-Beender kollidiert und fälschlich Exit 75 auslöst.
    handleSIGTERM: false,
    handleSIGINT: false,
    handleSIGHUP: false,
    acceptDownloads: false,
    locale: 'de-DE',
    timezoneId: 'Europe/Berlin',
    viewport: null,
    ...(options.hasProxy ? { proxy: { server: 'http://127.0.0.1:3128' } } : {}),
    timeout: 60_000,
  });

  const page = context.pages().at(0) ?? (await context.newPage());
  if (!page) {
    await context.close().catch(() => undefined);
    throw new Error('Browserseite fehlt');
  }
  await maximizeCamoucatWindow(options.width, options.height);

  const version = context.browser()?.version() ?? '159.0';
  let closed = false;
  let contextClosed = false;
  context.on('close', () => {
    contextClosed = true;
  });
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      if (!contextClosed) {
        await Promise.race([
          context.close().catch((error: unknown) => {
            if (
              contextClosed ||
              (error instanceof Error &&
                /Target page, context or browser has been closed|Browser has been closed/i.test(
                  error.message,
                ))
            )
              return;
            throw error;
          }),
          new Promise<never>((_, reject) => {
            timeout = setTimeout(() => reject(new Error('Camoucat-Stopp unbestätigt')), 30_000);
          }),
        ]);
      }
    } finally {
      clearTimeout(timeout);
      // Stellt sicher, dass alle Sitzungscookies vor dem Containerende in cookies.sqlite
      // zusammengeführt sind, damit rein lesende Direktabrufe (?immutable=1) sie sofort sehen.
      const cookieFile = join(profileDir, 'cookies.sqlite');
      if (existsSync(cookieFile)) {
        try {
          const database = new DatabaseSync(cookieFile);
          try {
            database.exec('PRAGMA wal_checkpoint(TRUNCATE)');
          } finally {
            database.close();
          }
        } catch {
          // Fehlende oder leere Cookie-Datenbank darf den bestätigten Stopp nicht entwerten.
        }
      }
    }
  };

  const connection: BrowserConnection = {
    close,
    version: () => version,
    contexts: () => [context],
  };

  return { context, connection, close };
}
