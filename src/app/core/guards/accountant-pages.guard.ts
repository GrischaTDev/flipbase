import { isMemberPage, memberHome } from '../config/member-pages';
import { inject } from '@angular/core';
import { CanActivateChildFn, Router } from '@angular/router';
import { ACCOUNTANT_HOME, isAccountantPage } from '../config/accountant-pages';
import { WorkspaceService } from '../services/workspace.service';

/** Führt Steuerberater von Seiten weg, die nur zum Bearbeiten da sind. */
export const accountantPagesGuard: CanActivateChildFn = async (_route, state) => {
  const workspace = inject(WorkspaceService);
  const router = inject(Router);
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
};
