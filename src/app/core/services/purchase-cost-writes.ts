import {
  Purchase,
  PurchaseCost,
  CostAllocationMode,
  PurchaseCostTaxTreatment,
} from '../models/flipbase.models';
import { applyPurchaseChange, PurchaseWriteTarget, PurchaseRecords } from './purchase-write-target';

export type AdditionalPurchaseCosts = {
  type: string;
  amount: number;
  description?: string | null;
  taxTreatment?: PurchaseCostTaxTreatment | null;
}[];

function parsePurchaseCostTaxTreatment(value: unknown): PurchaseCostTaxTreatment | null {
  if (value === null || value === undefined) return null;
  if (value === 'purchase_price' || value === 'expense') return value;
  throw new Error(
    'Die zurückgegebene Kostenherkunft ist ungültig. Bitte den Einkauf erneut laden.',
  );
}

/**
 * Schreibt die im Formular erfassten Zusatzkosten als eigene Zeilen.
 *
 * Bis hierhin wurden sie nur zur Gesamtsumme addiert und diese Summe in den
 * Einkauf geschrieben. Beim naechsten Laden rechnet die Liste die Summe aber
 * aus Einkaufspreis plus Kostenzeilen neu - und ohne Zeilen kam wieder der
 * blanke Einkaufspreis heraus. Versand und Fahrtkosten waren damit still
 * verschwunden, und mit ihnen die Grundlage jeder Margenrechnung.
 *
 * Erst hier, nach dem Speichern: Vorher traegt der Einkauf nur eine
 * Behelfskennung, und der Fremdschluessel zeigte ins Leere.
 */
export async function insertPurchaseCosts(
  { supabase, syncStatus }: PurchaseWriteTarget,
  workspaceId: string,
  purchaseId: string,
  zeilen: PurchaseCost[],
): Promise<{ error: Error | null; reportedBySyncStatus: boolean }> {
  if (zeilen.length === 0) return { error: null, reportedBySyncStatus: false };

  try {
    const { error } = await supabase.client.from('purchase_costs').insert(
      zeilen.map((z) => ({
        workspace_id: workspaceId,
        purchase_id: purchaseId,
        type: z.type,
        amount: z.amount,
        description: z.description ?? null,
      })),
    );
    if (error) {
      return {
        error: syncStatus.melde('Speichern der Zusatzkosten', error),
        reportedBySyncStatus: true,
      };
    }
  } catch (e: unknown) {
    return {
      error: syncStatus.melde('Speichern der Zusatzkosten', e),
      reportedBySyncStatus: true,
    };
  }

  return { error: null, reportedBySyncStatus: false };
}

/**
 * Setzt die Zusatzkosten eines Einkaufs auf genau diese Liste.
 *
 * Der Erfassungsdialog kennt keine einzelnen Aenderungen - er schickt immer
 * alle Zeilen, die im Formular stehen. Deshalb wird ersetzt statt
 * abgeglichen: erst raeumen, dann schreiben. Ein Abgleich Zeile fuer Zeile
 * braeuchte stabile Kennungen im Formular, und ohne die stuende nach dem
 * zweiten Speichern jede Position doppelt da.
 *
 * Die Gesamtkosten werden mitgefuehrt. Sie sind zwar beim Laden ohnehin aus
 * Preis plus Kostenzeilen berechnet, aber bis dahin zeigt die Kachel sonst
 * den alten Betrag.
 */
export async function replacePurchaseCosts(
  { supabase, syncStatus }: PurchaseWriteTarget,
  records: PurchaseRecords,
  purchaseId: string,
  kosten: AdditionalPurchaseCosts,
): Promise<{ error: Error | null }> {
  const purchase = records.purchasesRaw().find((entry) => entry.id === purchaseId);
  if (!purchase) return { error: new Error('Der Einkauf wurde nicht gefunden.') };

  // Leerzeilen aus dem Formular sind keine Kosten. Sie wegzulassen ist
  // wichtiger als es aussieht: Eine Zeile mit 0 EUR haette sonst dauerhaft
  // in der Kostenaufstellung des Einkaufs gestanden.
  const zeilen: PurchaseCost[] = kosten
    .filter((k) => Number(k.amount) > 0)
    .map((k) => ({
      workspace_id: purchase.workspace_id,
      purchase_id: purchaseId,
      type: k.type,
      amount: Number(k.amount),
      description: k.description?.trim() || null,
      tax_treatment: k.taxTreatment ?? null,
    }));

  const summe = zeilen.reduce((acc, z) => acc + z.amount, 0);
  let gespeicherteZeilen = zeilen.map((zeile, index) => ({
    ...zeile,
    id: `cost-${Date.now()}-${index}`,
  }));

  const anwenden = (p: Purchase): Purchase => ({
    ...p,
    costs: gespeicherteZeilen,
    total_purchase_cost:
      p.purchase_price === null ? null : Number((Number(p.purchase_price) + summe).toFixed(2)),
    updated_at: new Date().toISOString(),
  });

  try {
    const { error: loeschFehler } = await supabase.client
      .from('purchase_costs')
      .delete()
      .eq('purchase_id', purchaseId);

    if (loeschFehler) {
      return { error: syncStatus.melde('Aendern der Zusatzkosten', loeschFehler) };
    }

    if (zeilen.length > 0) {
      const { data, error: schreibFehler } = await supabase.client
        .from('purchase_costs')
        .insert(
          zeilen.map((z) => ({
            workspace_id: purchase.workspace_id,
            purchase_id: purchaseId,
            type: z.type,
            amount: z.amount,
            description: z.description ?? null,
            tax_treatment: z.tax_treatment ?? null,
          })),
        )
        .select('id, purchase_id, type, amount, description, tax_treatment, created_at');

      if (schreibFehler) {
        return { error: syncStatus.melde('Aendern der Zusatzkosten', schreibFehler) };
      }

      gespeicherteZeilen = (data ?? []).map((zeile) => ({
        ...zeile,
        amount: Number(zeile.amount),
        tax_treatment: parsePurchaseCostTaxTreatment(zeile.tax_treatment),
      }));
    }
  } catch (e: unknown) {
    return { error: syncStatus.melde('Aendern der Zusatzkosten', e) };
  }

  applyPurchaseChange(records, purchaseId, anwenden);
  return { error: null };
}

export async function addPurchaseCost(
  { supabase, syncStatus }: PurchaseWriteTarget,
  records: PurchaseRecords,
  purchaseId: string,
  type: string,
  amount: number,
  description?: string,
  taxTreatment: PurchaseCostTaxTreatment | null = null,
): Promise<{ error: Error | null }> {
  const purchase = records.purchasesRaw().find((entry) => entry.id === purchaseId);
  if (!purchase) return { error: new Error('Der Einkauf wurde nicht gefunden.') };

  let costId: string;

  try {
    const { data, error } = await supabase.client
      .from('purchase_costs')
      .insert({
        workspace_id: purchase.workspace_id,
        purchase_id: purchaseId,
        type,
        amount,
        description: description?.trim() || null,
        tax_treatment: taxTreatment,
      })
      .select('id')
      .single();

    if (error) {
      return { error: syncStatus.melde('Hinzufügen der Einkaufskosten', error) };
    }
    costId = data.id;
  } catch (e: unknown) {
    return { error: syncStatus.melde('Hinzufügen der Einkaufskosten', e) };
  }

  const neueKosten: PurchaseCost = {
    id: costId,
    workspace_id: purchase.workspace_id,
    purchase_id: purchaseId,
    type,
    amount,
    description: description?.trim() || null,
    tax_treatment: taxTreatment,
  };
  const anwenden = (purchase: Purchase): Purchase => ({
    ...purchase,
    costs: [...(purchase.costs ?? []), neueKosten],
    total_purchase_cost:
      purchase.purchase_price === null
        ? null
        : Number(((purchase.total_purchase_cost ?? purchase.purchase_price) + amount).toFixed(2)),
  });

  applyPurchaseChange(records, purchaseId, anwenden);

  return { error: null };
}

export async function saveCostAllocationMode(
  { supabase, syncStatus }: PurchaseWriteTarget,
  purchaseId: string,
  mode: CostAllocationMode,
): Promise<{ error: Error | null }> {
  try {
    const { error } = await supabase.client
      .from('purchases')
      .update({ cost_allocation_mode: mode })
      .eq('id', purchaseId);

    if (error) {
      return { error: syncStatus.melde('Aktualisieren des Verteilungsmodus', error) };
    }
  } catch (e: unknown) {
    return { error: syncStatus.melde('Aktualisieren des Verteilungsmodus', e) };
  }

  return { error: null };
}

export async function removePurchaseCost(
  { supabase, syncStatus }: PurchaseWriteTarget,
  costId: string,
): Promise<{ error: Error | null }> {
  try {
    const { error } = await supabase.client.from('purchase_costs').delete().eq('id', costId);
    if (error) {
      return { error: syncStatus.melde('Löschen der Einkaufskosten', error) };
    }
  } catch (e: unknown) {
    return { error: syncStatus.melde('Löschen der Einkaufskosten', e) };
  }

  return { error: null };
}
