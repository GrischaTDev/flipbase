import { Purchase } from '../../../../core/models/flipbase.models';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { PurchaseCostingService } from '../../services/purchase-costing.service';
import type { PendingPurchaseDocument } from '../../../../core/models/purchase-document.models';
import { PurchaseDocumentService } from '../../services/purchase-document.service';
import { OfflinePurchaseDraft } from '../../models/offline-purchase-draft.models';
import { Signal, WritableSignal } from '@angular/core';

/** Belege und Abschluss laufen erst nach bestätigter Speicherung des Einkaufs. */
export async function uploadPurchaseDocuments(
  purchaseId: string,
  documents: WritableSignal<readonly PendingPurchaseDocument[]>,
  offlineDraft: Signal<OfflinePurchaseDraft | null>,
  service: PurchaseDocumentService,
) {
  const pendingDocuments = documents();
  if (pendingDocuments.length === 0) return 0;

  const failed: PendingPurchaseDocument[] = [];
  for (const pending of pendingDocuments) {
    documents.update((current) =>
      current.map((document) =>
        document.id === pending.id
          ? { ...document, status: 'uploading' as const, error: null }
          : document,
      ),
    );
    let error: Error | null;
    try {
      ({ error } = offlineDraft()
        ? await service.upload(
            purchaseId,
            pending.file,
            pending.documentType,
            null,
            null,
            offlineDraft()?.workspaceId,
            offlineDraft() ? pending.id : undefined,
            offlineDraft()?.userId,
          )
        : await service.upload(purchaseId, pending.file, pending.documentType));
    } catch (cause: unknown) {
      error = purchaseActionError(cause);
    }
    if (error) failed.push({ ...pending, status: 'error', error: error.message });
  }

  documents.set(failed);
  return failed.length;
}

export async function finalizePurchaseDraft(purchase: Purchase, costing: PurchaseCostingService) {
  let result: Awaited<ReturnType<PurchaseCostingService['finalizePurchase']>>;
  try {
    result = await costing.finalizePurchase(purchase.workspace_id, purchase.id);
  } catch (cause: unknown) {
    result = {
      data: null,
      error: purchaseActionError(cause),
      reportedBySyncStatus: false,
    };
  }
  return result;
}

export function notifyPurchaseCompletion(
  toast: ToastService,
  missingReceipt: boolean,
  missingRefresh: boolean,
): void {
  toast.success('Erfassung wurde abgeschlossen.');
  if (missingReceipt) {
    toast.warning(
      'Einkauf abgeschlossen, Eigenbeleg fehlt.',
      'Öffne den Einkauf und erstelle den Eigenbeleg dort erneut.',
    );
  }
  if (missingRefresh) {
    toast.warning(
      'Der Einkauf ist abgeschlossen, aber noch nicht vollständig neu geladen.',
      'Bitte lade die Seite erneut.',
    );
  }
}

export function purchaseActionError(cause: unknown): Error {
  return cause instanceof Error ? cause : new Error('Die Aktion ist fehlgeschlagen.');
}
