import type { Injector } from '@angular/core';
import type { Purchase } from '../../core/models/flipbase.models';
import type { PurchaseDocument } from '../../core/models/purchase-document.models';
import { PreparedReadService } from '../../core/services/prepared-read.service';
import { PurchaseService, type PurchaseDetailRead } from '../../core/services/purchase.service';
import { PurchaseDocumentService } from './services/purchase-document.service';

const detailKey = (purchaseId: string): string => `purchase-detail:${purchaseId}`;
const documentsKey = (purchaseId: string): string => `purchase-documents:${purchaseId}`;

export function preparePurchase(
  injector: Injector,
  purchaseId: string,
  workspaceId: string,
  isCurrent: () => boolean,
): Promise<PurchaseDetailRead | null> {
  return injector
    .get(PreparedReadService)
    .prepare(
      detailKey(purchaseId),
      () => injector.get(PurchaseService).readPurchaseDetail(purchaseId, workspaceId),
      isCurrent,
    );
}

export function preparePurchaseDocuments(
  injector: Injector,
  purchaseId: string,
  isCurrent: () => boolean,
): Promise<readonly PurchaseDocument[]> {
  return injector
    .get(PreparedReadService)
    .prepare(
      documentsKey(purchaseId),
      () => injector.get(PurchaseDocumentService).readForPurchase(purchaseId),
      isCurrent,
    );
}

/** Zeigt den vorbereiteten Einkauf sofort; sonst liest der Dienst ihn. */
export function openPurchase(
  purchases: PurchaseService,
  reads: PreparedReadService,
  purchaseId: string,
): Purchase | null | Promise<Purchase | null> {
  const key = detailKey(purchaseId);
  const prepared = reads.take<PurchaseDetailRead | null>(key)?.value;
  return prepared
    ? purchases.showPurchaseDetail(prepared)
    : purchases.getPurchaseById(
        purchaseId,
        reads.read<PurchaseDetailRead | null>(key, async () => null),
      );
}

/** Zeigt die vorbereiteten Belege sofort; sonst liest der Dienst sie. */
export function openPurchaseDocuments(
  documents: PurchaseDocumentService,
  reads: PreparedReadService,
  purchaseId: string,
): void | Promise<void> {
  const key = documentsKey(purchaseId);
  const prepared = reads.take<readonly PurchaseDocument[]>(key)?.value;
  return prepared
    ? documents.showForPurchase(purchaseId, prepared)
    : documents.loadForPurchase(purchaseId, () =>
        reads.read(key, () => documents.readForPurchase(purchaseId)),
      );
}
