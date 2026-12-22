import {
  provideClientHydration,
  withNoHttpTransferCache,
  withNoIncrementalHydration,
} from '@angular/platform-browser';

// Das Formular wird zusammenhängend aktiv. Die CSP erlaubt kein Inline-Skript für Event Replay.
export const publicPageHydration = provideClientHydration(
  withNoHttpTransferCache(),
  withNoIncrementalHydration(),
);
