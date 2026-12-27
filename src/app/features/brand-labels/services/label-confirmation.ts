import { afterNextRender, DestroyRef, effect, inject, Injector, type Signal } from '@angular/core';
import {
  ConfirmDialogService,
  type ConfirmDialogRequest,
} from '../../../shared/components/confirm-dialog/confirm-dialog.service';

/** Eine Antwort gilt nur für dieselben Redaktionsdaten und unveränderte Eingaben. */
export function injectLabelConfirmation(
  scope: Signal<string | null>,
  state: () => readonly unknown[],
) {
  const dialog = inject(ConfirmDialogService);
  const destroy = inject(DestroyRef);
  const injector = inject(Injector);
  let pending: ConfirmDialogRequest | null = null;
  effect((onCleanup) => {
    scope();
    // Bei Rollenentzug oder Seitenwechsel nur die eigene Rückfrage schließen.
    onCleanup(() => {
      if (pending && dialog.request() === pending) dialog.answer(false);
    });
  });

  return async (question: ConfirmDialogRequest, waitForClose = false): Promise<boolean> => {
    const account = scope();
    if (!account || destroy.destroyed) return false;
    const before = state();
    pending = question;
    const accepted = await dialog.ask(question);
    if (accepted && waitForClose && !destroy.destroyed) {
      // Vor einer zweiten Rückfrage den ersten Dialog samt Fokusfalle vollständig abbauen.
      await new Promise<void>((resolve) => {
        const unregister = destroy.onDestroy(resolve);
        afterNextRender(
          () => {
            unregister();
            resolve();
          },
          { injector },
        );
      });
    }
    if (pending !== question) return false;
    pending = null;
    if (!accepted || destroy.destroyed || scope() !== account || dialog.request()) return false;
    const after = state();
    return before.every((value, index) => value === after[index]);
  };
}
