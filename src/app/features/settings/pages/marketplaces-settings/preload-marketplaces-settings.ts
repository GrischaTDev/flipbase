import type { Injector } from '@angular/core';
import { MarketplaceSettingsService } from '../../../../core/services/marketplace-settings.service';
import { preloadImage } from '../../../../core/utils/preload-image';
import { waitUntil } from '../../../../core/utils/wait-until';
import { marketplacePlatformAppearance } from '../../../../shared/models/marketplace-platform';

const PLATFORMS = ['vinted', 'ebay', 'kleinanzeigen'] as const;

/** Wartet auf die Auswahl der Marktplätze, die der Dienst selbst lädt, und auf ihre Logos. */
export async function preloadMarketplacesSettings(injector: Injector): Promise<void> {
  const marketplaces = injector.get(MarketplaceSettingsService);
  await Promise.all([
    waitUntil(injector, () => marketplaces.ready() || !!marketplaces.error()),
    ...PLATFORMS.map((platform) => preloadImage(marketplacePlatformAppearance(platform).logo)),
  ]);
}
