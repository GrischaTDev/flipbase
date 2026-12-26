import { isMemberPage, memberHome } from '../config/member-pages';
import { inject } from '@angular/core';
import { CanActivateChildFn, Router } from '@angular/router';
import { ACCOUNTANT_HOME, isAccountantPage } from '../config/accountant-pages';
import { AuthService } from '../services/auth.service';
import { WorkspaceService } from '../services/workspace.service';
import { checkBehindLastOverview } from './check-behind-last-overview';

/** Führt Steuerberater von Seiten weg, die nur zum Bearbeiten da sind. */
export const accountantPagesGuard: CanActivateChildFn = checkBehindLastOverview(
  async (_route, state) => {
    const workspace = inject(WorkspaceService);
    const router = inject(Router);
    // Hinter dem gespeicherten Stand läuft diese Prüfung schon, bevor die Sitzung bereit ist.
    await inject(AuthService).sessionReady;
    await workspace.ensureLoaded();
    if (workspace.currentRole() === 'member') {
      const permissions = workspace.permissions();
      if (/^\/settings\/?(?:[?#]|$)/u.test(state.url))
        return router.createUrlTree(['/settings/notifications']);
      return isMemberPage(state.url, permissions) || router.parseUrl(memberHome(permissions));
    }
    if (
      workspace.currentRole() === 'admin' &&
      /^\/(plans|settings\/subscription)(?:[/?#]|$)/u.test(state.url)
    )
      return router.parseUrl('/dashboard');
    if (workspace.currentRole() !== 'accountant' || isAccountantPage(state.url)) return true;
    return router.createUrlTree([ACCOUNTANT_HOME]);
  },
);
