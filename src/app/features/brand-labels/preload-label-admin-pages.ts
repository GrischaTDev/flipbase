import type { Injector } from '@angular/core';
import type { PagePreparation } from '../../layout/page-preload.service';
import {
  PreparedReadService,
  whileOperatorConfirmed,
} from '../../core/services/prepared-read.service';
import { preloadLabelImages } from './preload-label-images';
import { BrandLabelAdminBrandsService } from './services/brand-label-admin-brands.service';
import { BrandLabelAdminService } from './services/brand-label-admin.service';
import { LabelMediaService } from './services/label-media.service';
import {
  LABEL_ADMIN_START_FILTER,
  LABEL_BRANDS_KEY,
  LABEL_IMAGES_KEY,
  labelAdminKey,
  labelEditorKey,
  loadLabelAdminOverview,
  loadLabelEditorSource,
} from './services/label-page-reads';

/** So viele Bilder passen auf den ersten Bildschirm der Bildverwaltung. */
const VISIBLE_IMAGES = 9;

export async function preloadLabelAdmin(
  injector: Injector,
  { isCurrent }: PagePreparation,
): Promise<void> {
  const service = injector.get(BrandLabelAdminService);
  const brands = injector.get(BrandLabelAdminBrandsService);
  await injector
    .get(PreparedReadService)
    .prepare(
      labelAdminKey(LABEL_ADMIN_START_FILTER, 0),
      () => loadLabelAdminOverview(service, brands, LABEL_ADMIN_START_FILTER, 0),
      whileOperatorConfirmed(injector, isCurrent),
    );
}

export async function preloadLabelBrands(
  injector: Injector,
  { isCurrent }: PagePreparation,
): Promise<void> {
  const brands = injector.get(BrandLabelAdminBrandsService);
  await injector
    .get(PreparedReadService)
    .prepare(LABEL_BRANDS_KEY, () => brands.list(), whileOperatorConfirmed(injector, isCurrent));
}

export async function preloadLabelImageManagement(
  injector: Injector,
  preparation: PagePreparation,
): Promise<void> {
  const media = injector.get(LabelMediaService);
  const isCurrent = whileOperatorConfirmed(injector, preparation.isCurrent);
  const images = await injector
    .get(PreparedReadService)
    .prepare(LABEL_IMAGES_KEY, () => media.list(), isCurrent);
  if (!preparation.withImages) return;
  const visible = images.slice(0, VISIBLE_IMAGES).map(({ assetId }) => assetId);
  await preloadLabelImages(injector, visible, isCurrent);
}

export async function preloadLabelEditor(
  injector: Injector,
  preparation: PagePreparation,
): Promise<void> {
  const referenceId = Number(preparation.params['id']);
  if (!Number.isInteger(referenceId) || referenceId < 1) return;
  const service = injector.get(BrandLabelAdminService);
  const brands = injector.get(BrandLabelAdminBrandsService);
  const media = injector.get(LabelMediaService);
  const isCurrent = whileOperatorConfirmed(injector, preparation.isCurrent);
  const { reference } = await injector
    .get(PreparedReadService)
    .prepare(
      labelEditorKey(referenceId),
      () => loadLabelEditorSource(service, brands, media, referenceId),
      isCurrent,
    );
  if (!preparation.withImages) return;
  const assigned = reference?.draft?.input.images.map(({ assetId }) => assetId) ?? [];
  await preloadLabelImages(injector, assigned, isCurrent);
}
