import type { WritableSignal } from '@angular/core';
import type { Purchase } from '../models/flipbase.models';
import type { SourcesService } from './sources.service';
import type { SupabaseService } from './supabase.service';
import type { SuppliersService } from './suppliers.service';
import type { SyncStatusService } from './sync-status.service';
import type { WorkspaceService } from './workspace.service';

export interface PurchaseWriteTarget {
  readonly supabase: SupabaseService;
  readonly syncStatus: SyncStatusService;
}
export interface PurchaseEntrySources {
  readonly workspaceService: WorkspaceService;
  readonly suppliersService: SuppliersService;
  readonly sourcesService: SourcesService;
}
export interface PurchaseRecords {
  readonly purchasesRaw: WritableSignal<Purchase[]>;
  readonly selectedPurchaseRaw: WritableSignal<Purchase | null>;
  /** Meldet seitenweisen Ansichten eine gespeicherte Änderung. */
  readonly announceChange: () => void;
}

/** Sucht in der geladenen Gesamtliste und im geöffneten Einkauf. */
export function findLoadedPurchase(
  { purchasesRaw, selectedPurchaseRaw }: PurchaseRecords,
  purchaseId: string,
): Purchase | undefined {
  const selected = selectedPurchaseRaw();
  return selected?.id === purchaseId
    ? selected
    : purchasesRaw().find((purchase) => purchase.id === purchaseId);
}

/** Übernimmt eine bestätigte Änderung in Liste und bereits geöffneten Einkauf. */
export function applyPurchaseChange(
  { purchasesRaw, selectedPurchaseRaw, announceChange }: PurchaseRecords,
  purchaseId: string,
  apply: (purchase: Purchase) => Purchase,
): void {
  const update = (purchase: Purchase) => (purchase.id === purchaseId ? apply(purchase) : purchase);
  purchasesRaw.update((list) => list.map(update));
  selectedPurchaseRaw.update((purchase) => (purchase ? update(purchase) : null));
  announceChange();
}
