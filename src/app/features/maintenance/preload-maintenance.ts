import type { Injector } from '@angular/core';
import { PlatformFeatureSwitchService } from '../../core/services/platform-feature-switch.service';

export async function preloadMaintenance(injector: Injector): Promise<void> {
  await injector.get(PlatformFeatureSwitchService).refresh(0);
}
