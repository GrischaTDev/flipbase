import type { Injector } from '@angular/core';
import { PreparedReadService } from '../../core/services/prepared-read.service';
import { preloadImage } from '../../core/utils/preload-image';
import { labelImageKey } from './components/label-image/label-image.component';
import { LabelMediaService } from './services/label-media.service';

/** Holt die kurzlebigen Bildadressen samt Bild; die Anzeige übernimmt dieselbe Adresse. */
export async function preloadLabelImages(
  injector: Injector,
  assetIds: readonly number[],
  isCurrent: () => boolean,
): Promise<void> {
  const prepared = injector.get(PreparedReadService);
  const media = injector.get(LabelMediaService);
  await Promise.allSettled(
    [...new Set(assetIds)].map(async (assetId) =>
      preloadImage(
        await prepared.prepare(labelImageKey(assetId), () => media.signedUrl(assetId), isCurrent),
      ),
    ),
  );
}
