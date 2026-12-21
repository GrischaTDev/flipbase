import { existsSync } from 'node:fs';
import { lstat, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { firefox, type BrowserContext } from 'playwright';
import { getRandomPreset, launchOptions } from 'camoucat';
import type { BrowserConnection } from '../src/gologin-cloud-browser.ts';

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

  await mkdir(profileDir, { recursive: true, mode: 0o700 });
  // Der Host-Broker stellt sicher, dass kein anderer Container dieses Profil nutzt.
  // Ein zurückgebliebener Firefox-Lock-Symlink aus einem vorigen Containerstopp wird entfernt.
  await unlink(join(profileDir, 'lock')).catch((error: unknown) => {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
  });
  const identity = await loadOrCreateCamoucatIdentity(options.identityFile);

  const built = await launchOptions({
    os: 'windows',
    locale: 'de-DE',
    headless: false,
    geoip: false,
    i_know_what_im_doing: true,
    preset: identity.preset as NonNullable<Parameters<typeof launchOptions>[0]>['preset'],
    window: [options.width, options.height],
    ...(options.hasProxy ? { proxy: { server: 'http://127.0.0.1:3128' } } : {}),
    config: { timezone: 'Europe/Berlin' },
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
    acceptDownloads: false,
    locale: 'de-DE',
    timezoneId: 'Europe/Berlin',
    viewport: { width: options.width, height: options.height },
    ...(options.hasProxy ? { proxy: { server: 'http://127.0.0.1:3128' } } : {}),
    timeout: 60_000,
  });

  const page = context.pages().at(0) ?? (await context.newPage());
  if (!page) {
    await context.close().catch(() => undefined);
    throw new Error('Browserseite fehlt');
  }

  const version = context.browser()?.version() ?? '159.0';
  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        context.close(),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error('Camoucat-Stopp unbestätigt')), 30_000);
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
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
  };

  const connection: BrowserConnection = {
    close,
    version: () => version,
    contexts: () => [context],
  };

  return { context, connection, close };
}
