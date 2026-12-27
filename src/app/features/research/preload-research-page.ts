import type { Injector } from '@angular/core';
import { waitUntil } from '../../core/utils/wait-until';
import { PriceTrackerService } from './services/price-tracker.service';

/** Der Dienst liest die beobachteten Artikel bereits beim Erzeugen selbst. */
export function preloadResearchPage(injector: Injector): Promise<void> {
  const tracker = injector.get(PriceTrackerService);
  return waitUntil(injector, () => tracker.hasLoaded());
}
