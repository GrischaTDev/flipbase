import { preloadImage } from '../../core/utils/preload-image';
import { marketplacePlatformAppearance } from '../../shared/models/marketplace-platform';

export function preloadDashboardLogos(): void {
  for (const platform of ['vinted', 'ebay', 'kleinanzeigen'])
    void preloadImage(marketplacePlatformAppearance(platform).logo);
}
