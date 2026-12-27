import { inject } from '@angular/core';
import { Router, type RedirectFunction } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { PlatformFeatureSwitchService } from '../../core/services/platform-feature-switch.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { MarketplaceApiService } from './shared/services/marketplace-api.service';

/** Der Menüeinstieg lässt den eigenständig freigegebenen Feed erreichbar. */
export const vintedWorkspaceEntryRedirect: RedirectFunction = async ({ queryParams, fragment }) => {
  const router = inject(Router);
  const auth = inject(AuthService);
  const workspace = inject(WorkspaceService);
  const switches = inject(PlatformFeatureSwitchService);
  const api = inject(MarketplaceApiService);
  let target = '/marketplaces/vinted/feed';

  try {
    await auth.sessionReady;
    await workspace.ensureLoaded();
    const userId = auth.currentUser()?.id;
    const current = workspace.currentWorkspace();
    if (workspace.currentRole?.() === 'member' && workspace.permissions().includes('vinted'))
      return router.createUrlTree(['/marketplaces/vinted/listings'], {
        queryParams,
        fragment: fragment ?? undefined,
      });
    if (
      userId &&
      current &&
      !current.archived_at &&
      (await switches.isEnabled('vinted')) &&
      (await api.canManage(current.id)) &&
      auth.currentUser()?.id === userId &&
      workspace.currentWorkspace()?.id === current.id &&
      !workspace.currentWorkspace()?.archived_at
    ) {
      target = '/marketplaces/vinted/accounts';
    }
  } catch {
    // Ein Fehler der Kontoverwaltung sperrt den unabhängigen Feed nicht mit.
  }

  return router.createUrlTree([target], { queryParams, fragment: fragment ?? undefined });
};

/** Der Gebührenrechner benötigt keine laufende eBay-Integration. */
export const ebayWorkspaceEntryRedirect: RedirectFunction = async ({ queryParams, fragment }) => {
  const router = inject(Router);
  const switches = inject(PlatformFeatureSwitchService);
  const target = (await switches.isEnabled('ebay'))
    ? '/marketplaces/ebay/listings'
    : '/marketplaces/ebay/fee-calculator';
  return router.createUrlTree([target], { queryParams, fragment: fragment ?? undefined });
};
