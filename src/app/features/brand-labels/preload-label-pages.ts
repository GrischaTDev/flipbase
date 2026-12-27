import type { Injector } from '@angular/core';
import type { PagePreparation } from '../../layout/page-preload.service';
import { PlatformOperatorService } from '../../core/services/platform-operator.service';
import {
  PreparedReadService,
  whileOperatorUnchanged,
} from '../../core/services/prepared-read.service';
import { openingQueryParams } from '../../core/utils/opening-query-params';
import { labelFiltersFromQueryParams } from './models/brand-label-filters';
import { preloadLabelImages } from './preload-label-images';
import { BrandLabelReaderService } from './services/brand-label-reader.service';
import {
  labelViewKey,
  loadLabelView,
  type LabelReadIntent,
} from './services/brand-label-reader-state';

export function preloadLabelLibrary(
  injector: Injector,
  preparation: PagePreparation,
): Promise<void> {
  const filter = labelFiltersFromQueryParams(
    openingQueryParams(injector),
    new Date().getFullYear(),
  );
  return preloadLabelView(injector, preparation, { type: 'list', filter });
}

export function preloadLabelDetail(
  injector: Injector,
  preparation: PagePreparation,
): Promise<void> {
  const { brand = '', label = '' } = preparation.params;
  return preloadLabelView(injector, preparation, { type: 'detail', brand, slug: label });
}

async function preloadLabelView(
  injector: Injector,
  preparation: PagePreparation,
  intent: LabelReadIntent,
): Promise<void> {
  // Der Leserstand hängt vom Betreiberrecht ab; ohne vorherige Prüfung läse die Seite zweimal.
  await injector.get(PlatformOperatorService).isOperator();
  const isCurrent = whileOperatorUnchanged(injector, preparation.isCurrent);
  const service = injector.get(BrandLabelReaderService);
  const { page, detail } = await injector
    .get(PreparedReadService)
    .prepare(labelViewKey(intent), () => loadLabelView(service, intent), isCurrent);
  if (!preparation.withImages) return;
  const assetIds = page?.items.map(({ coverAssetId }) => coverAssetId) ?? [];
  const detailIds = detail?.images.map(({ assetId }) => assetId) ?? [];
  await preloadLabelImages(injector, [...assetIds, ...detailIds], isCurrent);
}
