import type { VintedReadPurpose } from './vinted-sync-direct-or-browser.ts';
import type { CloudBrowserHandle } from './cloud-browser-contracts.ts';
import {
  chromiumAccountProfileIdPattern,
  type ChromiumAccountProfileRegistry,
} from './chromium-account-profile-registry.ts';

interface BrowserProvider {
  open(profileId: string, start?: 'checkout'): Promise<CloudBrowserHandle>;
  stop(profileId: string): Promise<void>;
}

interface BrowserProviders {
  chromium: BrowserProvider & {
    openShipping?(profileId: string, connectionId: string): Promise<CloudBrowserHandle>;
    openDirectFirst?(
      profileId: string,
      connectionId: string,
      purpose: VintedReadPurpose,
      waitForBrowser: () => Promise<void>,
    ): Promise<CloudBrowserHandle>;
  };
  chromiumRegistry: Pick<ChromiumAccountProfileRegistry, 'resolve'>;
}

/** Auch Recovery verwendet die kopierte Sitzungsreferenz statt der aktuellen Kontokonfiguration. */
export class MarketplaceProfileBrowser {
  private readonly providers: BrowserProviders;
  constructor(providers: BrowserProviders) {
    this.providers = providers;
  }
  async open(profileId: string, start?: 'checkout'): Promise<CloudBrowserHandle> {
    return (await this.resolveProvider(profileId)).open(profileId, start);
  }
  async openShipping(profileId: string, connectionId: string): Promise<CloudBrowserHandle> {
    await this.resolveProvider(profileId);
    const { chromium } = this.providers;
    if (!chromium.openShipping)
      throw new Error('Direkter Versandzugriff für dieses Profil nicht verfügbar');
    return chromium.openShipping(profileId, connectionId);
  }
  /** Abgleiche, geöffnete Chats und Inseratprüfungen lesen zuerst ohne Browser. */
  async openForRead(
    profileId: string,
    purpose: VintedReadPurpose,
    waitForBrowser: () => Promise<void>,
  ): Promise<CloudBrowserHandle> {
    const provider = await this.resolveProvider(profileId);
    const { chromium, chromiumRegistry } = this.providers;
    if (provider === chromium && chromium.openDirectFirst) {
      const { connectionId } = await chromiumRegistry.resolve(profileId);
      return chromium.openDirectFirst(profileId, connectionId, purpose, waitForBrowser);
    }
    await waitForBrowser();
    return provider.open(profileId);
  }
  async stop(profileId: string): Promise<void> {
    return (await this.resolveProvider(profileId)).stop(profileId);
  }
  private async resolveProvider(profileId: string): Promise<BrowserProvider> {
    if (!chromiumAccountProfileIdPattern.test(profileId))
      throw new Error('Ungültige Chromiumprofilreferenz');
    // Ohne Hostnachweis darf Recovery eine fremde Sitzung nicht freigeben.
    await this.providers.chromiumRegistry.resolve(profileId);
    return this.providers.chromium;
  }
}
