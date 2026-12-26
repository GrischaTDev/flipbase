import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { WorkspaceAccessService } from '../services/workspace-access.service';
import { WorkspaceService } from '../services/workspace.service';
import { AuthService } from '../services/auth.service';
import { SupabaseService } from '../services/supabase.service';
import { AppStartupService } from '../services/app-startup.service';
import { ToastService } from '../../shared/components/toast/toast.service';
import { loadRouteCode } from '../utils/load-route-code';
import { checkBehindLastOverview } from './check-behind-last-overview';

export const workspaceAccessGuard: CanActivateFn = checkBehindLastOverview(
  async (_route, state) => {
    const access = inject(WorkspaceAccessService);
    const workspace = inject(WorkspaceService);
    const router = inject(Router);
    const auth = inject(AuthService);
    const startup = inject(AppStartupService, { optional: true });
    const toast = inject(ToastService, { optional: true });
    // Programmdateien sind öffentlich. Angezeigt wird die Seite erst nach der Prüfung.
    if (inject(SupabaseService).hasStoredSession()) void loadRouteCode(state.root);
    try {
      // Angular startet Guards derselben Route parallel. Die Sitzung muss auch hier bereit sein.
      await auth.sessionReady;
      const userId = auth.currentUser()?.id;
      if (!userId || !auth.canAccessApp())
        return router.createUrlTree(['/auth/login'], {
          queryParams: state.url && state.url !== '/' ? { redirectTo: state.url } : {},
        });
      const rows = await access.refresh('navigation');
      if (userId !== auth.currentUser()?.id) return false;
      await workspace.ensureLoaded();
      if (userId !== auth.currentUser()?.id) return false;
      const loadError = workspace.loadError();
      if (loadError) throw loadError;
      const currentId = workspace.currentWorkspace()?.id;
      const allowed = rows.some(
        (row) => row.workspace_id === currentId && row.access_status === 'active',
      );
      if (!allowed && rows.some((row) => row.access_status === 'active'))
        throw new Error('Das aktive Konto konnte nicht geladen werden.');
      if (!allowed && /^\/community(?:\/|$)/.test(state.url))
        return router.parseUrl(state.url.replace(/^\/community/, '/support'));
      if (!allowed) return router.createUrlTree(['/beta-ended']);
      return true;
    } catch {
      startup?.failStartup('navigation');
      if (!toast?.toasts().some((message) => message.title === 'Verbindung fehlgeschlagen'))
        toast?.error(
          'Verbindung fehlgeschlagen',
          'Dein Zugang konnte gerade nicht geprüft werden. Bitte versuche es erneut.',
        );
      return false;
    }
  },
);
