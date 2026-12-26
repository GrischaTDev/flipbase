import { inject } from '@angular/core';
import type { ActivatedRouteSnapshot, GuardResult, RouterStateSnapshot } from '@angular/router';
import { LastOverviewStartService } from '../services/last-overview-start.service';

type AccessCheck = (
  route: ActivatedRouteSnapshot,
  state: RouterStateSnapshot,
) => Promise<GuardResult>;

/**
 * Führt eine Zugangsprüfung immer vollständig aus. Nur beim App-Start mit gespeichertem
 * Stand der Übersicht wartet die Anzeige nicht länger auf das Ergebnis als auf den Code.
 */
export function checkBehindLastOverview(check: AccessCheck): AccessCheck {
  return async (route, state) => {
    const start = inject(LastOverviewStartService, { optional: true });
    return start?.canOpenBeforeCheck(state.url)
      ? start.openUnlessChecked(check(route, state), state.root)
      : check(route, state);
  };
}
