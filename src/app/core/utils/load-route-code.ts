import type { ActivatedRouteSnapshot } from '@angular/router';

/**
 * Lädt den Code der Zielseite, während die Guards noch prüfen. Der Router fordert
 * ihn sonst erst danach an. Der Browser lädt dieselbe Datei nicht doppelt, und
 * einen Ladefehler meldet weiterhin der Router.
 */
export function loadRouteCode(route: ActivatedRouteSnapshot): void {
  void loadComponentCode(route);
  for (const child of route.children) loadRouteCode(child);
}

async function loadComponentCode({ routeConfig }: ActivatedRouteSnapshot): Promise<void> {
  try {
    await routeConfig?.loadComponent?.();
  } catch {
    // Der Router versucht es selbst und behandelt auch einen veralteten Dateistand.
  }
}
