import { inject } from '@angular/core';
import { type CanMatchFn, Router } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { SupabaseService } from '../../core/services/supabase.service';
import { WorkspaceAccessService } from '../../core/services/workspace-access.service';
import { accountSubscriptionStatus } from './account-subscription-status';

export const expiredSubscriptionGuard: CanMatchFn = async () => {
  const auth = inject(AuthService);
  const access = inject(WorkspaceAccessService);
  const router = inject(Router);
  const client = inject(SupabaseService).client;
  await auth.sessionReady;
  const userId = auth.currentUser()?.id;
  // Angemeldete mit aktivem Zugang nutzen weiterhin die regulären Seiten und deren Guards.
  if (!userId || !auth.canAccessApp() || access.hasActiveAccess()) return false;
  try {
    await access.refresh();
    if (access.hasActiveAccess()) return false;
    if (access.expired()) {
      // Der Server prüft Inhaberschaft, Archivierung, Sperre und Widerruf.
      const status = await accountSubscriptionStatus(client);
      if (auth.currentUser()?.id === userId && access.expired() && status.eligible === true)
        return true;
    }
  } catch {
    // Die Zugangsseite bietet die erneute Prüfung an.
  }
  return router.createUrlTree(['/beta-ended']);
};
