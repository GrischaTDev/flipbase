import { effect, inject, Injectable } from '@angular/core';
import { SyncStatusService } from '../../../core/services/sync-status.service';
import { ToastService } from './toast.service';

/** Hält fehlgeschlagene Datenbankvorgänge und ihre Fehler-Toasts synchron. */
@Injectable({ providedIn: 'root' })
export class ToastSyncBridgeService {
  private readonly syncStatus = inject(SyncStatusService);
  private readonly toast = inject(ToastService);
  private readonly toastIdBySyncId = new Map<number, number>();
  private readonly syncIdByToastId = new Map<number, number>();

  private readonly syncReconciliation = effect(() => {
    const failures = this.syncStatus.failures();
    const currentSyncIds = new Set(failures.map((entry) => entry.id));

    for (const entry of failures) {
      if (this.toastIdBySyncId.has(entry.id)) continue;

      const toastId = this.toast.error(`${entry.operation} fehlgeschlagen.`, entry.message);
      this.toastIdBySyncId.set(entry.id, toastId);
      this.syncIdByToastId.set(toastId, entry.id);
    }

    for (const [syncId, toastId] of this.toastIdBySyncId) {
      if (currentSyncIds.has(syncId)) continue;

      this.toastIdBySyncId.delete(syncId);
      this.syncIdByToastId.delete(toastId);
      this.toast.dismiss(toastId);
    }
  });

  private readonly toastReconciliation = effect(() => {
    const currentToastIds = new Set(this.toast.toasts().map((entry) => entry.id));

    for (const [toastId, syncId] of this.syncIdByToastId) {
      if (currentToastIds.has(toastId)) continue;

      this.syncIdByToastId.delete(toastId);
      this.toastIdBySyncId.delete(syncId);
      this.syncStatus.dismiss(syncId);
    }
  });
}
