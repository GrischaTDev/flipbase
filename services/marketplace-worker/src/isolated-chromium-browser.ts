import type { CloudBrowserHandle } from './cloud-browser-contracts.ts';
import { readdir } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import {
  ChromiumStartError,
  CloudBrowserStopUncertainError,
  CloudBrowserStoppedUncleanlyError,
} from './cloud-browser-contracts.ts';
import { BrowserActionFailedError, unexpectedFailureDetail } from './vinted-listing-read-error.ts';
import type { ChromiumProfileStore, ChromiumProfileLease } from './chromium-profile-store.ts';
import type { ChromiumBrokerClient } from './chromium-broker-client.ts';
import type { ChromiumProfileNetwork } from './vinted-login-network.ts';
import {
  openVintedSyncDirectOrBrowser,
  type VintedReadAttempt,
  type VintedReadPurpose,
} from './vinted-sync-direct-or-browser.ts';
import { requestVintedShippingLabel } from './vinted-browser-shipping-label.ts';
import { VintedDirectBlockPause } from './vinted-direct-block-pause.ts';
import { openCheckoutSession } from './vinted-checkout-session.ts';

interface IsolatedChromiumOptions {
  sessionImage?: string;
  /** Pause vor dem zweiten Ladeversuch der Startseite; nur Tests verkürzen sie. */
  initializeRetryDelayMs?: number;
  profiles: Pick<ChromiumProfileStore, 'acquire' | 'prepareStopped' | 'recoverStopped'>;
  launcher: Pick<ChromiumBrokerClient, 'launch' | 'recover'> &
    Partial<Pick<ChromiumBrokerClient, 'openDirectRead'>>;
  network: { resolve(profileId: string): Promise<ChromiumProfileNetwork> };
  inspectLoginNetwork?: (
    network: ChromiumProfileNetwork,
  ) => Promise<import('./vinted-login-network.ts').LoginNetwork>;
  /** Messwerte eines Abgleichs, der ohne Browser beginnen durfte. */
  onReadAttempts?: (
    connectionId: string,
    attempts: readonly VintedReadAttempt[],
    purpose: VintedReadPurpose | 'shipping',
  ) => void;
}

async function readLoginEnvironment(
  directory: string,
  image?: string,
): Promise<NonNullable<CloudBrowserHandle['loginEnvironment']>> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => undefined);
  const existing =
    entries?.some((entry) => entry.name === 'camoucat' && entry.isDirectory()) &&
    entries.some((entry) => entry.name === 'camoucat-identity.json' && entry.isFile());
  return {
    profile: entries?.length === 0 ? 'empty' : existing ? 'existing' : 'unknown',
    sessionImage: image?.match(/(?:@|:)(sha256:[a-f0-9]{64}|sha-[a-f0-9]{40})$/)?.[1] ?? null,
  };
}

/** Der Controller verwaltet Profile und Reservierungen, aber keine Playwright-Verbindung. */
export class IsolatedChromiumBrowser {
  private readonly options: IsolatedChromiumOptions;
  private readonly leases = new Map<string, ChromiumProfileLease>();
  private readonly directReads = new VintedDirectBlockPause();
  // Ein abgelehnter Schein darf für den nächsten regulären Kontoabgleich keinen Browser erzwingen.
  private readonly shippingBlocks = new VintedDirectBlockPause();
  private readonly checkoutBlocks = new VintedDirectBlockPause();
  constructor(options: IsolatedChromiumOptions) {
    this.options = options;
  }
  async openShipping(profileId: string, connectionId: string): Promise<CloudBrowserHandle> {
    const { launcher, network } = this.options;
    const lease = await this.options.profiles.acquire(profileId);
    this.leases.set(profileId, lease);
    return {
      run: async (operation) =>
        operation({
          version: () => 'direct',
          requestShippingLabel: async (...args) => {
            const startedAt = Date.now();
            const steps: import('./vinted-direct-reader.ts').VintedDirectReadStep[] = [];
            const result = await requestVintedShippingLabel(
              async (target) => {
                const route = await network.resolve(profileId);
                if (
                  !launcher.openDirectRead ||
                  route.kind !== 'proxy' ||
                  !route.server.startsWith('http:') ||
                  !this.shippingBlocks.mayReadDirectly(profileId)
                )
                  throw new Error('Direkter Versandzugriff nicht verfügbar');
                const { server, username, password } = route;
                return launcher.openDirectRead(
                  lease.directory,
                  { server, username, password },
                  target,
                );
              },
              () => this.shippingBlocks.blocked(profileId),
              steps,
              ...args,
            );
            if (steps.length)
              this.options.onReadAttempts?.(
                connectionId,
                [
                  {
                    method: 'direct',
                    startedAt,
                    durationMs: Date.now() - startedAt,
                    steps,
                    result:
                      result.outcome === 'ready'
                        ? 'ok'
                        : result.errorCode === 'challenge_required'
                          ? 'blocked'
                          : result.errorCode === 'login_required'
                            ? 'unauthorized'
                            : (result.errorCode ?? result.outcome),
                  },
                ],
                'shipping',
              );
            if (result.outcome !== 'failed') this.shippingBlocks.succeeded(profileId);
            return result;
          },
        }),
      close: async () => {
        await lease.confirmStopped();
        this.leases.delete(profileId);
      },
    };
  }
  async open(profileId: string, start?: 'checkout'): Promise<CloudBrowserHandle> {
    const lease = await this.options.profiles.acquire(profileId);
    this.leases.set(profileId, lease);
    const { launcher, network } = this.options;
    if (
      start === 'checkout' &&
      launcher.openDirectRead &&
      this.checkoutBlocks.mayReadDirectly(profileId)
    ) {
      const route = await network.resolve(profileId).catch(() => undefined);
      if (route?.kind === 'proxy' && route.server.startsWith('http:')) {
        const proxy = { server: route.server, username: route.username, password: route.password };
        return openCheckoutSession({
          profileId,
          policy: this.checkoutBlocks,
          openDirect: (target) =>
            launcher.openDirectRead!(lease.directory, proxy, undefined, target),
          startBrowser: () => this.start(profileId, lease, 'checkout', route),
          release: async (startAttempted) => {
            if (this.leases.get(profileId) !== lease) return;
            // Ein unbestätigter Start hält das Profil bis zum bestätigten Stopp gesperrt.
            if (startAttempted) return this.stop(profileId);
            await lease.confirmStopped();
            this.leases.delete(profileId);
          },
        });
      }
    }
    return this.start(profileId, lease, start);
  }

  /**
   * Reserviert das Profil, liest aber zuerst ohne Browser. Camoucat startet erst, wenn Vinted
   * ablehnt oder die Anmeldung erneuert werden muss. Ohne eigene IP startet der Browser direkt.
   */
  async openDirectFirst(
    profileId: string,
    connectionId: string,
    purpose: VintedReadPurpose,
    waitForBrowser: () => Promise<void>,
  ): Promise<CloudBrowserHandle> {
    const { launcher, network, onReadAttempts } = this.options;
    const lease = await this.options.profiles.acquire(profileId);
    this.leases.set(profileId, lease);
    const route = await network.resolve(profileId).catch(() => undefined);
    const release = async () => {
      await lease.confirmStopped();
      this.leases.delete(profileId);
    };
    if (!launcher.openDirectRead || route?.kind !== 'proxy' || !route.server.startsWith('http:')) {
      try {
        await waitForBrowser();
      } catch (error) {
        await release();
        throw error;
      }
      return this.start(profileId, lease);
    }
    const proxy = { server: route.server, username: route.username, password: route.password };
    return openVintedSyncDirectOrBrowser({
      profileId,
      policy: this.directReads,
      openDirect: () => launcher.openDirectRead!(lease.directory, proxy),
      waitForBrowser,
      startBrowser: () => this.start(profileId, lease),
      stopBrowser: () => this.stop(profileId),
      release,
      onAttempts: (attempts) => onReadAttempts?.(connectionId, attempts, purpose),
    });
  }

  private async start(
    profileId: string,
    lease: ChromiumProfileLease,
    start?: 'checkout',
    route?: ChromiumProfileNetwork,
  ): Promise<CloudBrowserHandle> {
    let handle: CloudBrowserHandle;
    let phase: ChromiumStartError['phase'] = 'network';
    let network: ChromiumProfileNetwork;
    // Nach dem Start wäre auch ein neues Profil bereits gefüllt.
    const loginEnvironment = this.options.inspectLoginNetwork
      ? await readLoginEnvironment(lease.directory, this.options.sessionImage)
      : undefined;
    try {
      network = route ?? (await this.options.network.resolve(profileId));
      phase = 'launch';
      handle = await this.options.launcher.launch(lease.directory, {
        headless: false,
        acceptDownloads: false,
        locale: 'de-DE',
        viewport: { width: 1280, height: 900 },
        timeout: 60000,
        ...(network.kind === 'proxy'
          ? {
              proxy: {
                server: network.server,
                username: network.username,
                password: network.password,
              },
            }
          : {}),
      });
      // Die artikelgebundene Kasse lädt als erste Seite das Inserat und prüft dort das Konto.
      if (start !== 'checkout') {
        phase = 'initialize';
        const initialize = () => handle.run(async (browser) => browser.initialize?.());
        try {
          await initialize();
        } catch (firstError) {
          if (firstError instanceof CloudBrowserStopUncertainError) throw firstError;
          // Die Cloud-IP lehnt die erste Verbindung gelegentlich ab; der Browser selbst läuft.
          await wait(this.options.initializeRetryDelayMs ?? 1_500);
          await initialize();
        }
      }
    } catch (error) {
      if (error instanceof CloudBrowserStopUncertainError) throw error;
      let unclean = error instanceof CloudBrowserStoppedUncleanlyError;
      try {
        try {
          await this.options.launcher.recover(profileId);
        } catch (stopError) {
          if (!(stopError instanceof CloudBrowserStoppedUncleanlyError)) throw stopError;
          unclean = true;
        }
        await lease.confirmStopped();
        this.leases.delete(profileId);
      } catch {
        throw new CloudBrowserStopUncertainError();
      }
      if (unclean) throw new CloudBrowserStoppedUncleanlyError();
      // Private Anbieterantworten dürfen die öffentliche Fehlergrenze nicht verlassen.
      throw new ChromiumStartError(
        phase,
        error instanceof BrowserActionFailedError ? error.detail : unexpectedFailureDetail(error),
      );
    }
    let stopped = false;
    const inspect = this.options.inspectLoginNetwork;
    return {
      loginEnvironment,
      loginNetwork: inspect ? () => inspect(network) : undefined,
      run: (operation) => handle.run(operation),
      close: async () => {
        if (stopped) return;
        let warning: CloudBrowserStoppedUncleanlyError | undefined;
        try {
          await handle.close();
        } catch (error) {
          if (!(error instanceof CloudBrowserStoppedUncleanlyError)) throw error;
          warning = error;
        }
        await lease.confirmStopped();
        this.leases.delete(profileId);
        stopped = true;
        if (warning) throw warning;
      },
    };
  }
  async stop(profileId: string): Promise<void> {
    let warning: CloudBrowserStoppedUncleanlyError | undefined;
    try {
      await this.options.launcher.recover(profileId);
    } catch (error) {
      if (!(error instanceof CloudBrowserStoppedUncleanlyError)) throw error;
      warning = error;
    }
    const lease = this.leases.get(profileId);
    if (lease) {
      await lease.confirmStopped();
      this.leases.delete(profileId);
    } else await this.options.profiles.recoverStopped(profileId);
    await this.options.profiles.prepareStopped(profileId);
    if (warning) throw warning;
  }
}
