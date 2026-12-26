import type { ActivatedRouteSnapshot } from '@angular/router';

/**
 * Lädt den Code der Zielseite, während die Guards noch prüfen. Der Router fordert
 * ihn sonst erst danach an. Der Browser lädt dieselbe Datei nicht doppelt, und
 * einen Ladefehler meldet weiterhin der Router.
 */
export async function loadRouteCode(route: ActivatedRouteSnapshot): Promise<void> {
  await Promise.all([loadComponentCode(route), ...route.children.map(loadRouteCode)]);
}

async function loadComponentCode({ routeConfig }: ActivatedRouteSnapshot): Promise<void> {
  try {
    await routeConfig?.loadComponent?.();
  } catch {
    // Der Router versucht es selbst und behandelt auch einen veralteten Dateistand.
  }
}
