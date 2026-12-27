import type { Injector } from '@angular/core';
import type { PagePreparation } from '../../layout/page-preload.service';
import { PlatformOperatorService } from '../../core/services/platform-operator.service';
import {
  PreparedReadService,
  whileOperatorUnchanged,
} from '../../core/services/prepared-read.service';
import { BrandLabelAdminBrandsService } from './services/brand-label-admin-brands.service';
import { PUBLISHED_SIZES_KEY, loadSizeLibrary, sizeLibraryKey } from './services/label-page-reads';
import { SizeReferenceService } from './services/size-reference.service';

export async function preloadPublishedSizes(
  injector: Injector,
  { isCurrent }: PagePreparation,
): Promise<void> {
  // Der Leserstand hängt vom Betreiberrecht ab; ohne vorherige Prüfung läse die Seite zweimal.
  await injector.get(PlatformOperatorService).isOperator();
  const service = injector.get(SizeReferenceService);
  await injector
    .get(PreparedReadService)
    .prepare(
      PUBLISHED_SIZES_KEY,
      () => service.list(false),
      whileOperatorUnchanged(injector, isCurrent),
    );
}

export function preloadSizeReferences(
  injector: Injector,
  preparation: PagePreparation,
): Promise<void> {
  return preloadSizeLibrary(injector, preparation, false);
}

export function preloadSizeManagement(
  injector: Injector,
  preparation: PagePreparation,
): Promise<void> {
  return preloadSizeLibrary(injector, preparation, true);
}

async function preloadSizeLibrary(
  injector: Injector,
  { isCurrent }: PagePreparation,
  admin: boolean,
): Promise<void> {
  await injector.get(PlatformOperatorService).isOperator();
  const service = injector.get(SizeReferenceService);
  const brands = injector.get(BrandLabelAdminBrandsService);
  await injector
    .get(PreparedReadService)
    .prepare(
      sizeLibraryKey(admin),
      () => loadSizeLibrary(service, brands, admin),
      whileOperatorUnchanged(injector, isCurrent),
    );
}
