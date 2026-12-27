import type { Injector } from '@angular/core';
import { CompanyProfileService } from '../../../../core/services/company-profile.service';
import { FulfillmentService } from '../../../../core/services/fulfillment.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { waitUntil } from '../../../../core/utils/wait-until';

/** Wartet auf Versandangaben und Unternehmensanschrift, die beide Dienste selbst laden. */
export async function preloadShippingSettings(injector: Injector): Promise<void> {
  const workspaceId = injector.get(WorkspaceService).currentWorkspace()?.id;
  if (!workspaceId) return;
  const company = injector.get(CompanyProfileService);
  const fulfillment = injector.get(FulfillmentService);
  await waitUntil(
    injector,
    () =>
      (company.loadedWorkspaceId() === workspaceId || !!company.loadError()) &&
      fulfillment.loadedWorkspaceId() === workspaceId,
  );
}
