import { randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { chmod, lstat, mkdir, readdir, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { browserCommandLimit } from './browser-action-contracts.ts';
import type {
  BrowserDesktop,
  BrowserDragPoint,
  BrowserLaunchSettings,
} from './cloud-browser-contracts.ts';
import { ChromiumContainerLauncher } from './chromium-container-launcher.ts';
import type { ChromiumPoolMetrics } from './chromium-pool-metrics.ts';
import { ChromiumProfileStore } from './chromium-profile-store.ts';
import type { ShippingTarget } from './chromium-broker-client.ts';
import { parseCheckoutPreparation, type CheckoutPreparation } from './vinted-checkout-draft.ts';
import type { PreparationStep, PreparationResult } from './vinted-direct-checkout.ts';
import { VintedDirectRequests, type DirectReadProxy } from './vinted-direct-request.ts';
import type { VintedDirectResponse } from './vinted-direct-allowed-addresses.ts';
import {
  CloudBrowserStoppedUncleanlyError,
  CloudBrowserStopUncertainError,
} from './cloud-browser-contracts.ts';

export interface ChromiumHostOperations {
  capacity?(): number;
  metrics?(): Promise<ChromiumPoolMetrics>;
  launch(profileId: string, settings: BrowserLaunchSettings): Promise<string>;
  recover(profileId: string): Promise<void>;
  inspect(profileId: string): Promise<number[]>;
  archive(profileId: string): Promise<void>;
  purge(profileId: string): Promise<void>;
  desktop(profileId: string): BrowserDesktop;
  invoke?(profileId: string, session: string, command: unknown): Promise<unknown>;
  /** Direktzugriff nur bei beendetem Browserprofil. Versandaufträge sind an eine Transaktion gebunden. */
  openDirectRead?(
    profileId: string,
    proxy: DirectReadProxy,
    shipping?: ShippingTarget,
    checkout?: CheckoutPreparation,
  ): Promise<{ session: string; accessExpiresAt: number | null }>;
  prepareCheckout?(
    profileId: string,
    session: string,
    step: PreparationStep,
  ): Promise<PreparationResult>;
  orderShippingLabel?(
    profileId: string,
    session: string,
    order: unknown,
  ): Promise<VintedDirectResponse>;
  directRead?(
    profileId: string,
    session: string,
    path: unknown,
    offer?: unknown,
  ): Promise<VintedDirectResponse>;
  closeDirectRead?(profileId: string): void;
}

export function chromiumHostOperations(
  launcher: ChromiumContainerLauncher,
  profileRoot: string,
  capacity = 1,
  directReads = new VintedDirectRequests(),
): ChromiumHostOperations {
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 8)
    throw new Error('Ungültige Browserkapazität');
  const profiles = new ChromiumProfileStore({
    root: profileRoot,
    inspectProfileProcesses: (directory) => launcher.inspectProfileProcesses(directory),
  });
  const contexts = new Map<string, { id: string; expiresAt: number }>();
  return {
    capacity: () => capacity,
    metrics: () => launcher.browserMetrics(capacity),
    launch: async (profileId, settings) => {
      if (contexts.size >= capacity || contexts.has(profileId))
        throw new Error('Browserlimit erreicht');
      directReads.close(profileId);
      const session = { id: randomUUID(), expiresAt: Date.now() + 12 * 60_000 };
      contexts.set(profileId, session);
      try {
        if (
          (
            await readdir(profileRoot).catch((error: unknown) => {
              if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
              throw error;
            })
          ).length > 4096
        )
          throw new Error('Profillimit erreicht');
        const directory = await profiles.prepareStopped(profileId);
        await launcher.launch(directory, settings);
        return session.id;
      } catch (error) {
        if (!(error instanceof CloudBrowserStopUncertainError)) contexts.delete(profileId);
        throw error;
      }
    },
    recover: async (profileId) => {
      directReads.close(profileId);
      let warning: CloudBrowserStoppedUncleanlyError | undefined;
      try {
        await launcher.recover(profileId);
      } catch (error) {
        if (!(error instanceof CloudBrowserStoppedUncleanlyError)) throw error;
        warning = error;
      }
      contexts.delete(profileId);
      if (warning) throw warning;
    },
    inspect: (profileId) => launcher.inspectProfileProcesses(profiles.directory(profileId)),
    purge: async (profileId) => {
      if (contexts.has(profileId)) throw new Error('Browserprofil ist noch geöffnet');
      // Der Broker serialisiert Aufträge pro Profil. Vor dem Löschen prüft der
      // Store Eigentümer, realen Pfad und Prozessstopp auch nach einem Neustart.
      const directory = await profiles.prepareStopped(profileId);
      await rm(directory, { recursive: true, maxRetries: 2 });
    },
    archive: async (profileId) => {
      if (contexts.has(profileId)) throw new Error('Browserprofil ist noch geöffnet');
      const directory = profiles.directory(profileId);
      const archiveRoot = join(dirname(profileRoot), 'archive');
      await mkdir(archiveRoot, { recursive: true, mode: 0o700 });
      const status = await lstat(archiveRoot);
      if (
        !status.isDirectory() ||
        status.isSymbolicLink() ||
        (process.platform !== 'win32' && status.uid !== process.getuid?.())
      )
        throw new Error('Unsicheres Profilarchiv');
      await chmod(archiveRoot, 0o700);
      const target = join(archiveRoot, profileId);
      const archived = await lstat(target).catch((error: unknown) => {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
        throw error;
      });
      if (archived) {
        if (!archived.isDirectory() || archived.isSymbolicLink())
          throw new Error('Unsicheres Profilarchiv');
        // Ein bereits vorhandenes Archiv darf niemals ein neues aktives Profil ersetzen.
        try {
          await lstat(directory);
        } catch (error) {
          if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return;
          throw error;
        }
        throw new Error('Profil und Archiv bestehen gleichzeitig');
      }
      await profiles.prepareStopped(profileId);
      await rename(directory, target);
    },
    desktop: (profileId) => launcher.desktop(profiles.directory(profileId)),
    invoke: async (profileId, sessionId, command) => {
      const session = contexts.get(profileId);
      if (!session || session.id !== sessionId || session.expiresAt <= Date.now())
        throw new Error('Browsersitzung abgelaufen');
      return launcher.command(profileId, command);
    },
    openDirectRead: async (profileId, proxy, shipping, checkout) => {
      if (contexts.has(profileId) || !profileId.startsWith('chromium_'))
        throw new Error('Browserprofil ist noch geöffnet');
      // Bestätigt auch nach einem Neustart, dass kein Browser dieses Profil noch verwendet.
      return directReads.open(
        profileId,
        await profiles.prepareStopped(profileId),
        proxy,
        shipping,
        checkout,
      );
    },
    prepareCheckout: async (profileId, session, step) => {
      if (contexts.has(profileId)) throw new Error('Browserprofil ist noch geöffnet');
      return directReads.prepareCheckout(profileId, session, step);
    },
    orderShippingLabel: async (profileId, session, order) => {
      if (contexts.has(profileId)) throw new Error('Browserprofil ist noch geöffnet');
      return directReads.orderShippingLabel(profileId, session, order);
    },
    directRead: async (profileId, session, path, offer) => {
      if (contexts.has(profileId)) throw new Error('Browserprofil ist noch geöffnet');
      return directReads.read(profileId, session, path, offer);
    },
    closeDirectRead: (profileId) => directReads.close(profileId),
  };
}

function record(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new Error('Ungültiger Brokerauftrag');
  return input as Record<string, unknown>;
}
function number(input: unknown): number {
  if (typeof input !== 'number' || !Number.isFinite(input))
    throw new Error('Ungültige Browserposition');
  return input;
}
function proxySettings(input: unknown): DirectReadProxy {
  const proxy = record(input);
  const address = new URL(String(proxy.server));
  if (
    Object.keys(proxy).some((key) => !['server', 'username', 'password'].includes(key)) ||
    typeof proxy.server !== 'string' ||
    address.protocol !== 'http:' ||
    address.username ||
    address.password ||
    address.pathname !== '/' ||
    address.search ||
    address.hash ||
    (proxy.username !== undefined &&
      (typeof proxy.username !== 'string' || proxy.username.length > 1024)) ||
    (proxy.password !== undefined &&
      (typeof proxy.password !== 'string' || proxy.password.length > 1024))
  )
    throw new Error('Ungültige Proxykonfiguration');
  return proxy as unknown as DirectReadProxy;
}
function launchSettings(input: unknown): BrowserLaunchSettings {
  const settings = record(input);
  const allowed = ['headless', 'locale', 'viewport', 'proxy', 'acceptDownloads', 'timeout'];
  if (
    Object.keys(settings).some((key) => !allowed.includes(key)) ||
    (settings.headless !== undefined && settings.headless !== false) ||
    (settings.locale !== undefined && settings.locale !== 'de-DE') ||
    (settings.acceptDownloads !== undefined && settings.acceptDownloads !== false) ||
    (settings.timeout !== undefined && settings.timeout !== 60_000)
  )
    throw new Error('Ungültiger Browserstart');
  const viewport =
    settings.viewport === undefined ? { width: 1280, height: 900 } : record(settings.viewport);
  if (
    Object.keys(viewport).some((key) => !['width', 'height'].includes(key)) ||
    typeof viewport.width !== 'number' ||
    !Number.isSafeInteger(viewport.width) ||
    viewport.width < 640 ||
    viewport.width > 2560 ||
    typeof viewport.height !== 'number' ||
    !Number.isSafeInteger(viewport.height) ||
    viewport.height < 480 ||
    viewport.height > 1600
  )
    throw new Error('Ungültige Browseranzeige');
  if (settings.proxy !== undefined) proxySettings(settings.proxy);
  return settings as BrowserLaunchSettings;
}

export async function dispatchChromiumHostCommand(
  input: unknown,
  operations: ChromiumHostOperations,
): Promise<unknown> {
  const request = record(input);
  const profileId = request.profileId;
  if (
    typeof profileId !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(profileId) ||
    (profileId.startsWith('chromium_') &&
      !/^chromium_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(profileId))
  )
    throw new Error('Ungültige Profilkennung');
  const keys: Record<string, string[]> = {
    launch: ['settings'],
    invoke: ['session', 'command'],
    openDirectRead: ['proxy', 'shipping', 'checkout'],
    prepareCheckout: ['session', 'step'],
    orderShippingLabel: ['session', 'order'],
    directRead: ['session', 'path', 'offer'],
    closeDirectRead: [],
    recover: [],
    inspect: [],
    archive: [],
    purge: [],
    capture: [],
    click: ['x', 'y'],
    type: ['text'],
    press: ['key'],
    drag: ['points'],
  };
  const action = request.action;
  if (
    typeof action !== 'string' ||
    !Object.hasOwn(keys, action) ||
    Object.keys(request).some(
      (key) => !['action', 'profileId', ...(keys[action] ?? [])].includes(key),
    )
  )
    throw new Error('Nicht erlaubter Brokerauftrag');
  if (action === 'launch')
    return { session: await operations.launch(profileId, launchSettings(request.settings)) };
  if (action === 'invoke') {
    if (
      !operations.invoke ||
      typeof request.session !== 'string' ||
      !/^[0-9a-f-]{36}$/.test(request.session)
    )
      throw new Error('Ungültige Sitzungsberechtigung');
    return operations.invoke(profileId, request.session, request.command);
  }
  if (action === 'openDirectRead') {
    if (!operations.openDirectRead) throw new Error('Direkter Abruf nicht verfügbar');
    let shipping: ShippingTarget | undefined;
    if (request.shipping !== undefined) {
      const { transactionId, readOnly } = record(request.shipping);
      if (
        typeof transactionId !== 'string' ||
        !/^[1-9][0-9]{0,31}$/.test(transactionId) ||
        typeof readOnly !== 'boolean'
      )
        throw new Error('Ungültiger Versandauftrag');
      shipping = { transactionId, readOnly };
    }
    if (request.checkout !== undefined) {
      if (shipping) throw new Error('Uneindeutiger Direktauftrag');
      return operations.openDirectRead(
        profileId,
        proxySettings(request.proxy),
        undefined,
        parseCheckoutPreparation(request.checkout),
      );
    }
    return operations.openDirectRead(profileId, proxySettings(request.proxy), shipping);
  }
  if (action === 'prepareCheckout') {
    const { session, step } = request;
    if (
      !operations.prepareCheckout ||
      typeof session !== 'string' ||
      !/^[0-9a-f-]{36}$/.test(session) ||
      (step !== 'verify' && step !== 'inquiry' && step !== 'build')
    )
      throw new Error('Ungültiger Kassenschritt');
    return operations.prepareCheckout(profileId, session, step);
  }
  if (action === 'orderShippingLabel') {
    if (
      !operations.orderShippingLabel ||
      typeof request.session !== 'string' ||
      !/^[0-9a-f-]{36}$/.test(request.session)
    )
      throw new Error('Ungültige Versandfreigabe');
    return operations.orderShippingLabel(profileId, request.session, request.order);
  }
  if (action === 'directRead') {
    if (
      !operations.directRead ||
      typeof request.session !== 'string' ||
      !/^[0-9a-f-]{36}$/.test(request.session)
    )
      throw new Error('Ungültige Sitzungsberechtigung');
    return operations.directRead(profileId, request.session, request.path, request.offer);
  }
  if (action === 'closeDirectRead') {
    operations.closeDirectRead?.(profileId);
    return {};
  }
  if (action === 'recover') {
    try {
      await operations.recover(profileId);
    } catch (error) {
      if (error instanceof CloudBrowserStoppedUncleanlyError)
        return { stopped: true, clean: false };
      throw error;
    }
    return {};
  }
  if (action === 'inspect') return { processes: await operations.inspect(profileId) };
  if (action === 'purge') {
    if (!profileId.startsWith('chromium_')) throw new Error('Ungültiges Cloudprofil');
    await operations.purge(profileId);
    return { purged: true };
  }
  if (action === 'archive') {
    await operations.archive(profileId);
    return {};
  }
  const desktop = operations.desktop(profileId);
  if (action === 'capture')
    return { image: Buffer.from(await desktop.capture()).toString('base64') };
  if (action === 'click') await desktop.click(number(request.x), number(request.y));
  if (action === 'type') {
    if (typeof request.text !== 'string') throw new Error('Ungültiger Browsertext');
    await desktop.type(request.text);
  }
  if (action === 'press') {
    if (!['Enter', 'Tab', 'Escape', 'Backspace'].includes(String(request.key)))
      throw new Error('Ungültige Browsertaste');
    await desktop.press(request.key as 'Enter' | 'Tab' | 'Escape' | 'Backspace');
  }
  if (action === 'drag') {
    if (!Array.isArray(request.points) || request.points.length > 256)
      throw new Error('Ungültige Browserbewegung');
    const points: BrowserDragPoint[] = request.points.map((inputPoint) => {
      const point = record(inputPoint);
      if (Object.keys(point).some((key) => !['x', 'y', 'elapsedMs'].includes(key)))
        throw new Error('Ungültige Browserbewegung');
      return { x: number(point.x), y: number(point.y), elapsedMs: number(point.elapsedMs) };
    });
    await desktop.drag(points);
  }
  return {};
}

export function chromiumHostHandler(token: string, operations: ChromiumHostOperations) {
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('Privater Broker-Schlüssel fehlt');
  const pending = new Map<string, Promise<void>>();
  let queued = 0;
  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const authorization = Buffer.from(request.headers.authorization ?? '');
    const expected = Buffer.from(`Bearer ${token}`);
    response.setHeader('Cache-Control', 'no-store');
    if (authorization.length !== expected.length || !timingSafeEqual(authorization, expected)) {
      response.writeHead(401).end();
      return;
    }
    if (request.method === 'GET' && request.url === '/capacity') {
      response
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ capacity: operations.capacity?.() ?? 1 }));
      return;
    }
    if (request.method === 'GET' && request.url === '/metrics') {
      if (!operations.metrics) {
        response.writeHead(503).end();
        return;
      }
      try {
        const metrics = await operations.metrics();
        response
          .writeHead(200, { 'Content-Type': 'application/json' })
          .end(JSON.stringify(metrics));
      } catch {
        response.writeHead(503).end('{"error":"Browser-Leistungsdaten nicht verfügbar"}');
      }
      return;
    }
    if (request.method !== 'POST' || request.url !== '/command') {
      response.writeHead(404).end();
      return;
    }
    if (queued >= 32) {
      response.writeHead(429).end();
      return;
    }
    queued += 1;
    try {
      const chunks: Buffer[] = [];
      let length = 0;
      for await (const chunk of request) {
        const bytes = Buffer.from(chunk);
        length += bytes.length;
        if (length > browserCommandLimit) throw new Error('Brokerauftrag zu groß');
        chunks.push(bytes);
      }
      const input: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const profileId = record(input).profileId;
      if (typeof profileId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(profileId))
        throw new Error('Ungültige Profilkennung');
      const command = (pending.get(profileId) ?? Promise.resolve()).then(() =>
        dispatchChromiumHostCommand(input, operations),
      );
      const settled = command.then(
        () => undefined,
        () => undefined,
      );
      pending.set(profileId, settled);
      void settled.then(() => {
        if (pending.get(profileId) === settled) pending.delete(profileId);
      });
      const result = await command;
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result));
    } catch {
      response.writeHead(409).end('{"error":"Browserauftrag nicht bestätigt"}');
    } finally {
      queued -= 1;
    }
  };
}
