import { effect, type Injector } from '@angular/core';

/** Endet, sobald die Bedingung aus Signals zum ersten Mal zutrifft. */
export function waitUntil(injector: Injector, condition: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    const check = effect(
      () => {
        if (!condition()) return;
        check.destroy();
        resolve();
      },
      { injector, manualCleanup: true },
    );
  });
}
