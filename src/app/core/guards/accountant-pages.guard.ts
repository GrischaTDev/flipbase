import { inject } from '@angular/core';
import { CanActivateChildFn, Router } from '@angular/router';
import { ACCOUNTANT_HOME, isAccountantPage } from '../config/accountant-pages';
import { WorkspaceService } from '../services/workspace.service';

/** Führt Steuerberater von Seiten weg, die nur zum Bearbeiten da sind. */
export const accountantPagesGuard: CanActivateChildFn = async (_route, state) => {
  const workspace = inject(WorkspaceService);
  const router = inject(Router);
  await workspace.ensureLoaded();
  if (workspace.currentRole() !== 'accountant' || isAccountantPage(state.url)) return true;
  return router.createUrlTree([ACCOUNTANT_HOME]);
};
