import { linkedSignal } from '@angular/core';
import type { WorkspaceService } from './workspace.service';

/** Ein Ergebnis gilt nur bis zum nächsten Wechsel von Konto oder Leserechten. */
export function workspaceValue<T>(workspace: WorkspaceService | null, initial: T) {
  return linkedSignal({
    source: () => workspace && readContext(workspace),
    computation: () => initial,
  });
}

export function readContext(workspace: WorkspaceService) {
  return workspace.readContext ? workspace.readContext() : workspace.currentWorkspace()?.id;
}

/** Nur laufende Lesezugriffe teilen. Nach einem Schreibvorgang muss neu gelesen werden. */
export class PendingRead<T> {
  private pending?: { context: unknown; request: Promise<T> };

  run(context: unknown, read: () => Promise<T>): Promise<T> {
    if (this.pending && this.pending.context === context) return this.pending.request;
    const request = read().finally(() => {
      if (this.pending?.request === request) this.invalidate();
    });
    this.pending = { context, request };
    return request;
  }

  invalidate(): void {
    this.pending = undefined;
  }
}
