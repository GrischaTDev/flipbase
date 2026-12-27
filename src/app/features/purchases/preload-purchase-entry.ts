import type { Injector } from '@angular/core';
import { isWorkspaceShopActive } from '../../core/models/workspace-shop.models';
import { CatalogService } from '../../core/services/catalog.service';
import { SourcesService } from '../../core/services/sources.service';
import { SuppliersService } from '../../core/services/suppliers.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { waitUntil } from '../../core/utils/wait-until';

/** Liest Verkäufer, Bezugsquellen und Artikelstamm für die Einkaufsmaske. */
export async function preloadPurchaseEntry(injector: Injector): Promise<void> {
  const workspace = injector.get(WorkspaceService).currentWorkspace();
  if (!workspace) return;
  // Beide Dienste laden selbst, sobald sie zum ersten Mal gebraucht werden.
  const sources = injector.get(SourcesService);
  const suppliers = injector.get(SuppliersService);
  await Promise.allSettled([
    isWorkspaceShopActive(workspace)
      ? injector.get(CatalogService).prepareProducts(workspace.id)
      : undefined,
    waitUntil(injector, () => !sources.isLoading()),
    waitUntil(injector, () => suppliers.confirmed() || suppliers.loadError() !== null),
  ]);
}
