import type { Injector } from '@angular/core';
import { CompanyProfileService } from '../../../../core/services/company-profile.service';
import { StoreService } from '../../../../core/services/store.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { waitUntil } from '../../../../core/utils/wait-until';

/** Wartet auf Shop- und Unternehmensdaten, die beide Dienste selbst laden. */
export async function preloadStoreSettings(injector: Injector): Promise<void> {
  const workspaceId = injector.get(WorkspaceService).currentWorkspace()?.id;
  if (!workspaceId) return;
  const company = injector.get(CompanyProfileService);
  const store = injector.get(StoreService);
  await waitUntil(
    injector,
    () =>
      (company.loadedWorkspaceId() === workspaceId || !!company.loadError()) &&
      (store.loadedWorkspaceId() === workspaceId || store.loadError()),
  );
}
