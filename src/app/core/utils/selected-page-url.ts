import { inject, type Signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  GuardsCheckEnd,
  NavigationCancel,
  NavigationEnd,
  NavigationError,
  Router,
} from '@angular/router';
import { filter, map } from 'rxjs';

/**
 * Adresse für die Markierung im Menü. Sie wechselt, sobald feststeht, dass die Seite geöffnet
 * werden darf – also schon während ihre Werte noch geladen werden.
 */
export function selectedPageUrl(): Signal<string> {
  const router = inject(Router);
  return toSignal(
    router.events.pipe(
      map((event) => {
        if (event instanceof GuardsCheckEnd)
          return event.shouldActivate ? event.urlAfterRedirects : null;
        if (event instanceof NavigationEnd) return event.urlAfterRedirects;
        // Die bisherige Seite bleibt stehen, also gehört auch ihre Markierung zurück.
        if (event instanceof NavigationCancel || event instanceof NavigationError)
          return router.url;
        return null;
      }),
      filter((url) => url !== null),
    ),
    { initialValue: router.url },
  );
}
