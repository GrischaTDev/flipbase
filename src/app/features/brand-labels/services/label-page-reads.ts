import type {
  LabelAdminFilter,
  LabelAdminPage,
  LabelAdminReference,
} from '../models/brand-label-admin';
import type { LabelAdminBrand } from '../models/brand-label-admin-brands';
import type { SizeReference } from '../models/size-reference';
import type { BrandLabelAdminBrandsService } from './brand-label-admin-brands.service';
import type { BrandLabelAdminService } from './brand-label-admin.service';
import type { LabelAdminImage, LabelMediaService } from './label-media.service';
import type { SizeReferenceService } from './size-reference.service';

// Schlüssel und Abrufe teilen sich die Seiten der Labelbibliothek mit ihrer Vorbereitung.

export const LABEL_BRANDS_KEY = 'label-brands';
export const LABEL_IMAGES_KEY = 'label-images';
export const PUBLISHED_SIZES_KEY = 'label-sizes:published';
export const sizeLibraryKey = (admin: boolean) => `label-sizes:${admin}`;
export const labelEditorKey = (referenceId: number) => `label-editor:${referenceId}`;
export const labelAdminKey = (filter: LabelAdminFilter, offset: number) =>
  `label-admin:${JSON.stringify([filter, offset])}`;

export const LABEL_ADMIN_START_FILTER: LabelAdminFilter = {
  brandId: null,
  state: 'all',
  search: '',
};

export interface LabelAdminOverview {
  readonly page: LabelAdminPage;
  readonly brands: readonly LabelAdminBrand[];
  readonly readerEnabled: boolean;
}

export async function loadLabelAdminOverview(
  service: BrandLabelAdminService,
  brandsService: BrandLabelAdminBrandsService,
  filter: LabelAdminFilter,
  offset: number,
): Promise<LabelAdminOverview> {
  const [page, brands, readerEnabled] = await Promise.all([
    service.list(filter, offset),
    brandsService.list(),
    service.readerSettings(),
  ]);
  return { page, brands, readerEnabled };
}

export interface LabelEditorSource {
  readonly reference: LabelAdminReference | null;
  readonly brands: readonly LabelAdminBrand[];
  readonly images: readonly LabelAdminImage[];
}

export async function loadLabelEditorSource(
  service: BrandLabelAdminService,
  brandsService: BrandLabelAdminBrandsService,
  media: LabelMediaService,
  referenceId: number,
): Promise<LabelEditorSource> {
  const [reference, brands, images] = await Promise.all([
    service.detail(referenceId),
    brandsService.list(),
    media.list(),
  ]);
  return { reference, brands, images };
}

export interface SizeLibraryContent {
  readonly items: readonly SizeReference[];
  readonly brands: readonly LabelAdminBrand[];
}

export async function loadSizeLibrary(
  service: SizeReferenceService,
  brandsService: BrandLabelAdminBrandsService,
  admin: boolean,
): Promise<SizeLibraryContent> {
  const items = await service.list(admin);
  return { items, brands: admin ? await brandsService.list() : [] };
}
