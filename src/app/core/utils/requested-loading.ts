import { linkedSignal, untracked } from '@angular/core';

export interface RequestedLoading {
  (): boolean;
  /** Nach dem Start eines Abrufs aufrufen. Läuft keiner, bleibt der Knopf frei. */
  start(): void;
}

/**
 * Ladezustand eines Knopfs: Er gilt vom Klick bis zum Ende dieses Abrufs. Automatische Abfragen
 * ändern an der Oberfläche nichts.
 */
export function requestedLoading(loading: () => boolean): RequestedLoading {
  const requested = linkedSignal<boolean, boolean>({
    source: loading,
    computation: (active, previous) => active && previous?.value === true,
  });
  return Object.assign(() => requested(), {
    start: () => requested.set(untracked(loading)),
  });
}
