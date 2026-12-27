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

/** So lange gilt ein vor dem Öffnen gelesener Stand für die Seite, die danach erscheint. */
const HANDOVER_MS = 10_000;

/** Nur laufende Lesezugriffe teilen. Nach einem Schreibvorgang muss neu gelesen werden. */
export class PendingRead<T> {
  private pending?: { context: unknown; request: Promise<T> };
  private handover?: { context: unknown; request: Promise<T>; startedAt: number };

  /** Liest für eine Seite, die gleich erscheint; ihr erster Aufruf von `run` übernimmt den Stand. */
  prepare(context: unknown, read: () => Promise<T>): Promise<T> {
    this.handover = undefined;
    const request = this.run(context, read);
    this.handover = { context, request, startedAt: Date.now() };
    return request;
  }

  run(context: unknown, read: () => Promise<T>): Promise<T> {
    const handover = this.handover;
    this.handover = undefined;
    if (handover && handover.context === context && Date.now() - handover.startedAt <= HANDOVER_MS)
      return handover.request;
    if (this.pending && this.pending.context === context) return this.pending.request;
    const request = read().finally(() => {
      if (this.pending?.request === request) this.pending = undefined;
    });
    this.pending = { context, request };
    return request;
  }

  invalidate(): void {
    this.pending = undefined;
    this.handover = undefined;
  }
}
