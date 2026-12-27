import type { Injector } from '@angular/core';
import type { PreparePage } from '../../layout/page-preload.service';
import { BrandService } from '../../core/services/brand.service';
import { PreparedReadService } from '../../core/services/prepared-read.service';
import { SalePlatformsService } from '../../core/services/sale-platforms.service';
import { SourcesService } from '../../core/services/sources.service';
import { SuppliersService } from '../../core/services/suppliers.service';
import { WorkspaceMemberService } from '../../core/services/workspace-member.service';
import { preloadImage } from '../../core/utils/preload-image';
import { waitUntil } from '../../core/utils/wait-until';
import { marketplacePlatformAppearance } from '../../shared/models/marketplace-platform';
import { masterDataPreparedKey, type MasterDataSection } from './master-data-view';

export function preloadMasterDataSection(section: MasterDataSection): PreparePage {
  return async (injector, { isCurrent }) => {
    const members = injector.get(WorkspaceMemberService);
    await Promise.all([
      injector
        .get(PreparedReadService)
        .prepare(masterDataPreparedKey(section), () => loadEntries(injector, section), isCurrent),
      // Von der Rolle hängen die Knöpfe zum Anlegen und Bearbeiten ab.
      waitUntil(injector, () => members.isCurrentWorkspaceLoaded()),
    ]);
  };
}

/** `false`, wenn die Seite selbst noch einmal lesen und einen Fehler melden soll. */
async function loadEntries(injector: Injector, section: MasterDataSection): Promise<boolean> {
  if (section === 'brands') {
    const brands = injector.get(BrandService);
    await brands.reload();
    return brands.confirmed() && !brands.loadError();
  }
  if (section === 'sources')
    return !(await injector.get(SourcesService).getManagementSources()).error;
  if (section === 'platforms') {
    const platforms = injector.get(SalePlatformsService);
    await platforms.reload();
    await Promise.all(
      platforms
        .options()
        .map(({ value }) => preloadImage(marketplacePlatformAppearance(value).logo)),
    );
    return platforms.loadedWorkspaceId() !== null && !platforms.error();
  }
  // Lädt die Verkäufer bereits beim Erzeugen selbst.
  const suppliers = injector.get(SuppliersService);
  await waitUntil(injector, () => suppliers.confirmed() || !!suppliers.loadError());
  return false;
}
