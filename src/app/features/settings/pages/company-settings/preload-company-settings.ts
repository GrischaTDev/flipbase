import type { Injector } from '@angular/core';
import { CompanyProfileService } from '../../../../core/services/company-profile.service';
import { StoreService } from '../../../../core/services/store.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { preloadImage } from '../../../../core/utils/preload-image';
import { waitUntil } from '../../../../core/utils/wait-until';
import type { PagePreparation } from '../../../../layout/page-preload.service';

/** Wartet auf Unternehmens- und Shopdaten, die beide Dienste selbst laden, sowie auf das Logo. */
export async function preloadCompanySettings(
  injector: Injector,
  { withImages }: PagePreparation,
): Promise<void> {
  const workspaceId = injector.get(WorkspaceService).currentWorkspace()?.id;
  if (!workspaceId) return;
  const company = injector.get(CompanyProfileService);
  // Liefert den Vorschlag für die früher im Shop hinterlegte Bankverbindung.
  const store = injector.get(StoreService);
  await waitUntil(
    injector,
    () =>
      (company.loadedWorkspaceId() === workspaceId || !!company.loadError()) &&
      (store.loadedWorkspaceId() === workspaceId || store.loadError()),
  );
  await company.logoSettled();
  if (withImages) await preloadImage(company.logoUrl());
}
