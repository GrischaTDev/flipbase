import {
  Purchase,
  PurchaseLine,
  InventoryItem,
  TrackingCarrier,
  InboundTrackingStatus,
} from '../models/flipbase.models';
import { MutationResult } from '../models/mutation-result.model';
import {
  ReceiveIndividualPurchaseLineInput,
  ReceiveIndividualPurchaseResult,
} from '../models/purchase-entry';
import { purchaseFromMutationResult } from '../models/purchase-record';
import { PurchaseWriteTarget } from './purchase-write-target';

export async function savePurchaseStatus(
  { supabase, syncStatus }: PurchaseWriteTarget,
  onSaved: (purchase: Purchase) => void,
  purchaseId: string,
  status: 'ordered' | 'arrived',
): Promise<{ error: Error | null }> {
  try {
    const { data, error } = await supabase.client.rpc('update_purchase_workflow', {
      p_purchase_id: purchaseId,
      p_status: status,
    });
    if (error) return { error: syncStatus.report('Ändern des Einkaufsstatus', error) };
    const updated = purchaseFromMutationResult(data);
    if (!updated) {
      return {
        error: syncStatus.report(
          'Ändern des Einkaufsstatus',
          new Error('Die bestätigte Einkaufsänderung fehlt.'),
        ),
      };
    }

    onSaved(updated);
    return { error: null };
  } catch (error: unknown) {
    return { error: syncStatus.report('Ändern des Einkaufsstatus', error) };
  }
}

export async function savePurchaseTracking(
  { supabase, syncStatus }: PurchaseWriteTarget,
  onSaved: (purchase: Purchase) => void,
  existing: Purchase,
  trackingNumber: string | null,
  carrier?: TrackingCarrier | null,
  status?: InboundTrackingStatus | null,
): Promise<{ data: Purchase | null; error: Error | null }> {
  const pendingUpdate: Purchase = {
    ...existing,
    tracking_number: trackingNumber ? trackingNumber.trim() : null,
    tracking_carrier: trackingNumber ? carrier || existing.tracking_carrier || 'dhl' : null,
    tracking_status: status ?? 'pending',
    updated_at: new Date().toISOString(),
  };

  try {
    const { data, error } = await supabase.client.rpc('update_purchase_tracking', {
      p_purchase_id: existing.id,
      p_tracking_number: pendingUpdate.tracking_number ?? '',
      p_tracking_carrier: pendingUpdate.tracking_carrier ?? '',
      p_tracking_status: pendingUpdate.tracking_status ?? 'pending',
    });
    if (error) {
      return {
        data: null,
        error: syncStatus.report('Aktualisieren des Tracking-Status', error),
      };
    }
    const updated = purchaseFromMutationResult(data);
    if (!updated) {
      return {
        data: null,
        error: syncStatus.report(
          'Aktualisieren des Tracking-Status',
          new Error('Die bestätigte Trackingänderung fehlt.'),
        ),
      };
    }

    onSaved(updated);
    return { data: updated, error: null };
  } catch (error: unknown) {
    return {
      data: null,
      error: syncStatus.report('Aktualisieren des Tracking-Status', error),
    };
  }
}

export async function receivePurchaseItem(
  { supabase, syncStatus }: PurchaseWriteTarget,
  workspaceId: string,
  purchaseId: string,
  purchaseLineId: string,
  input: ReceiveIndividualPurchaseLineInput,
): Promise<MutationResult<ReceiveIndividualPurchaseResult>> {
  try {
    const { data, error } = await supabase.client.rpc('receive_individual_purchase_line', {
      p_workspace_id: workspaceId,
      p_purchase_id: purchaseId,
      p_purchase_line_id: purchaseLineId,
      p_item: {
        title: input.title,
        condition: input.condition,
      },
    });
    if (error || !data) {
      const reported = syncStatus.report(
        'Wareneingang für Einzelartikel buchen',
        error ?? new Error('Die Einkaufsposition wurde nicht zurückgegeben.'),
      );
      return { data: null, error: reported, reportedBySyncStatus: true };
    }
    const value = data as Record<string, unknown>;
    const confirmed = value['purchase_line'] as PurchaseLine;
    const inventoryItem = value['inventory_item'] as InventoryItem;
    const purchase = value['purchase'] as Purchase;
    if (!confirmed || !inventoryItem || !purchase) {
      return {
        data: null,
        error: new Error('Der Einzelartikel-Wareneingang wurde unvollständig zurückgegeben.'),
        reportedBySyncStatus: false,
      };
    }

    return {
      data: { purchaseLine: confirmed, inventoryItem, purchase },
      error: null,
      reportedBySyncStatus: false,
    };
  } catch (error: unknown) {
    const reported = syncStatus.report('Wareneingang für Einzelartikel buchen', error);
    return { data: null, error: reported, reportedBySyncStatus: true };
  }
}
