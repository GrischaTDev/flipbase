import {
  Purchase,
  PurchaseType,
  TrackingCarrier,
  InboundTrackingStatus,
} from '../models/flipbase.models';
import { PURCHASE_SELLER_DETAILS_CONFLICT_MESSAGE } from '../models/purchase-entry';
import { purchaseFromMutationResult } from '../models/purchase-record';
import {
  normalizePurchaseSellerDetails,
  PurchaseSellerDetails,
} from '../models/purchase-seller.models';
import {
  applyPurchaseChange,
  type PurchaseWriteTarget,
  type PurchaseEntrySources,
  type PurchaseRecords,
} from './purchase-write-target';

export interface PurchaseChanges {
  type?: PurchaseType;
  title?: string;
  purchase_date?: string;
  purchase_price?: number | null;
  source_id?: string | null;
  supplier_id?: string | null;
  notes?: string | null;
  tracking_number?: string | null;
  tracking_carrier?: TrackingCarrier | null;
  receiving_status?: Purchase['receiving_status'];
  shipment_status?: Purchase['shipment_status'];
  content_status?: Purchase['content_status'];
  supplier_reference?: string | null;
  discount_amount?: number;
}

/**
 * Aendert die Stammangaben eines Einkaufs.
 *
 * Bis hierhin liess sich an einem Einkauf nur die Sendungsnummer und der
 * Verteilungsmodus aendern. Ein Zahlendreher im Preis bedeutete: loeschen und
 * neu anlegen - und weil die Artikel per Fremdschluessel am Einkauf haengen,
 * waren sie damit auch weg.
 *
 * Die Artikel bleiben unberuehrt. Wer den Einkaufspreis aendert, aendert
 * damit nicht die bereits verteilten Kosten - das macht der Kostenallokator
 * bewusst als eigener Schritt. Dasselbe gilt fuer die Einkaufsart: Sie
 * beschreibt die Herkunft, nicht den Bestand - ein Lot, das sich als Mystery
 * Box entpuppt, behaelt seine bereits erfassten Artikel.
 */
export async function savePurchaseChanges(
  { supabase, syncStatus }: PurchaseWriteTarget,
  records: PurchaseRecords,
  { sourcesService, suppliersService }: PurchaseEntrySources,
  purchaseId: string,
  updates: PurchaseChanges,
): Promise<{ error: Error | null }> {
  const source = updates.source_id
    ? sourcesService.sources().find((s) => s.id === updates.source_id)
    : undefined;
  const supplier = updates.supplier_id
    ? suppliersService.suppliers().find((s) => s.id === updates.supplier_id)
    : undefined;

  // Der Sendungsstatus haengt an der Nummer und wird nur angefasst, wenn die
  // Nummer selbst im Spiel war: Eine nachgetragene Sendung ist unterwegs,
  // eine geloeschte gibt es nicht mehr. Eine reine Preiskorrektur darf eine
  // laufende Zustellung dagegen nicht zurueckwerfen.
  const shipmentStatus: InboundTrackingStatus | undefined =
    updates.tracking_number === undefined
      ? undefined
      : updates.tracking_number?.trim()
        ? 'in_transit'
        : 'pending';

  const applyChange = (p: Purchase): Purchase => ({
    ...p,
    ...updates,
    source: updates.source_id === undefined ? p.source : source,
    supplier: updates.supplier_id === undefined ? p.supplier : supplier,
    tracking_status: shipmentStatus ?? p.tracking_status,
    updated_at: new Date().toISOString(),
  });

  try {
    const { error } = await supabase.client
      .from('purchases')
      .update({
        type: updates.type,
        title: updates.title,
        purchase_date: updates.purchase_date,
        purchase_price: updates.purchase_price,
        source_id: updates.source_id,
        supplier_id: updates.supplier_id,
        notes: updates.notes,
        tracking_number:
          updates.tracking_number === undefined
            ? undefined
            : updates.tracking_number?.trim() || null,
        // Ohne Nummer ergibt ein Dienstleister keinen Sinn - er bliebe sonst
        // als Rest einer geloeschten Sendung stehen.
        tracking_carrier: shipmentStatus === 'pending' ? null : updates.tracking_carrier,
        tracking_status: shipmentStatus,
        receiving_status: updates.receiving_status,
        shipment_status: updates.shipment_status,
        content_status: updates.content_status,
        supplier_reference: updates.supplier_reference,
        discount_amount: updates.discount_amount,
        updated_at: new Date().toISOString(),
      })
      .eq('id', purchaseId);

    if (error) {
      return { error: syncStatus.report('Aendern des Einkaufs', error) };
    }
  } catch (e: unknown) {
    return { error: syncStatus.report('Aendern des Einkaufs', e) };
  }

  applyPurchaseChange(records, purchaseId, applyChange);
  return { error: null };
}

/**
 * Trägt Quelle und Verkäuferangaben nach, auch bei abgeschlossenen Einkäufen.
 * Kosten, Positionen, Bestand und Status bleiben unberührt; ein veralteter
 * Versionsstand wird als Konflikt gemeldet statt still zu überschreiben.
 */
export async function saveSellerDetails(
  { supabase, syncStatus }: PurchaseWriteTarget,
  records: PurchaseRecords,
  { workspaceService, sourcesService, suppliersService }: PurchaseEntrySources,
  purchaseId: string,
  expectedVersion: number,
  details: PurchaseSellerDetails,
  reason: string | null,
): Promise<{ error: Error | null; conflict: boolean }> {
  const workspace = workspaceService.currentWorkspace();
  if (!workspace) return { error: new Error('Kein aktives Konto'), conflict: false };

  const normalized = normalizePurchaseSellerDetails(details);
  const source = normalized.source_id
    ? sourcesService.sources().find((entry) => entry.id === normalized.source_id)
    : undefined;
  const supplier = normalized.supplier_id
    ? suppliersService.suppliers().find((entry) => entry.id === normalized.supplier_id)
    : undefined;
  const apply = (purchase: Purchase, version: number, confirmed?: Purchase): Purchase => ({
    ...purchase,
    ...(confirmed ?? {}),
    ...normalized,
    source,
    supplier,
    seller_details_version: version,
    updated_at: confirmed?.updated_at ?? new Date().toISOString(),
  });

  try {
    const { data, error } = await supabase.client.rpc('update_purchase_seller_details', {
      p_workspace_id: workspace.id,
      p_purchase_id: purchaseId,
      p_expected_version: expectedVersion,
      p_details: { ...normalized },
      p_reason: reason?.trim() || undefined,
    });
    if (error) {
      if (error.code === '40001') {
        return { error: new Error(PURCHASE_SELLER_DETAILS_CONFLICT_MESSAGE), conflict: true };
      }
      return {
        error: syncStatus.report('Speichern der Verkäuferangaben', error),
        conflict: false,
      };
    }
    const confirmed = purchaseFromMutationResult(data);
    if (!confirmed) {
      return {
        error: syncStatus.report(
          'Speichern der Verkäuferangaben',
          new Error('Die bestätigte Einkaufsänderung fehlt.'),
        ),
        conflict: false,
      };
    }
    applyPurchaseChange(records, purchaseId, (purchase) =>
      apply(purchase, confirmed.seller_details_version ?? expectedVersion, confirmed),
    );
    return { error: null, conflict: false };
  } catch (cause: unknown) {
    return {
      error: syncStatus.report('Speichern der Verkäuferangaben', cause),
      conflict: false,
    };
  }
}
