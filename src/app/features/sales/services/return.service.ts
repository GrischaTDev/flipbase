import { Injectable, effect, inject, signal } from '@angular/core';
import { RestockAction, ReturnReason, ReturnRecord } from '../../../core/models/return.models';
import { Invoice } from '../../../core/models/invoice.models';
import { InventoryItem, Sale, Workspace } from '../../../core/models/flipbase.models';
import { InventoryService } from '../../../core/services/inventory.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { WebhookService } from '../../../core/services/webhook.service';
import { WebPushService } from '../../../core/services/web-push.service';
import { SupabaseService } from '../../../core/services/supabase.service';
import { SyncStatusService } from '../../../core/services/sync-status.service';
import { SalesService } from '../../../core/services/sales.service';
import { Tables } from '../../../core/models/supabase.types';
import { readCreditNoteCompanySnapshot } from '../../../core/models/company-document.models';

export interface ProcessReturnResult {
  readonly status: 'success' | 'partial' | 'error';
  readonly data: ReturnRecord | null;
  readonly error: Error | null;
  readonly problems: readonly ReturnFollowUpProblem[];
}

export type ReturnFollowUpKind = 'inventory_status' | 'sale_return_status';

export interface ReturnFollowUpProblem {
  readonly kind: ReturnFollowUpKind;
  readonly error: Error;
  readonly reportedBySyncStatus: boolean;
}

@Injectable({
  providedIn: 'root',
})
export class ReturnService {
  private readonly supabase = inject(SupabaseService, { optional: true });
  private readonly syncStatus = inject(SyncStatusService, { optional: true })!;
  private readonly inventoryService = inject(InventoryService, { optional: true });
  private readonly salesService = inject(SalesService, { optional: true });
  private readonly workspaceService = inject(WorkspaceService, { optional: true });
  private readonly webhookService = inject(WebhookService, { optional: true });
  private readonly webPushService = inject(WebPushService, { optional: true });

  readonly returns = signal<ReturnRecord[]>([]);
  readonly isLoading = signal<boolean>(false);
  private loadVersion = 0;

  constructor() {
    // Hinweis: effect() benoetigt einen ChangeDetectionScheduler. Die
    // Service-Tests erzeugen die Dienste noch mit einem blanken Injector, in
    // dem dieser fehlt. Bis die Testumgebung auf TestBed mit jsdom
    // umgestellt ist, bleibt dieser Schutz noetig - ohne ihn schlagen 39 Tests
    // fehl. Danach ersatzlos entfernen.
    try {
      effect(() => {
        const ws = this.workspaceService?.currentWorkspace();
        void this.loadReturns(ws?.id ?? '');
      });
    } catch {
      // nur Testumgebung ohne Scheduler
    }
  }

  async loadReturns(workspaceId: string): Promise<void> {
    const requestedWorkspaceId = workspaceId.trim();
    const loadVersion = (this.loadVersion ?? 0) + 1;
    this.loadVersion = loadVersion;
    this.returns.set([]);
    if (!requestedWorkspaceId) {
      this.isLoading.set(false);
      return;
    }
    if (!this.isCurrentWorkspace(requestedWorkspaceId) || !this.supabase) return;

    this.isLoading.set(true);
    try {
      const { data, error } = await this.supabase.client
        .from('returns')
        .select('*')
        .eq('workspace_id', requestedWorkspaceId)
        .order('return_date', { ascending: false });

      if (!this.isCurrentLoad(requestedWorkspaceId, loadVersion)) return;
      if (error) {
        this.syncStatus?.melde('Laden der Retouren', error);
      } else {
        const mapped: ReturnRecord[] = ((data ?? []) as Tables<'returns'>[]).map((r) => ({
          ...r,
          reason: r.reason as ReturnReason,
          restock_action: r.restock_action as RestockAction,
          refund_amount: Number(r.refund_amount || 0),
          buyer_name: r.buyer_name || undefined,
          notes: r.notes || undefined,
          credit_note_snapshot: readCreditNoteCompanySnapshot(
            (r as unknown as Record<string, unknown>)['credit_note_snapshot'],
          ),
        }));
        this.returns.set(mapped);
      }
    } catch (err) {
      if (this.isCurrentLoad(requestedWorkspaceId, loadVersion)) {
        this.syncStatus?.melde('Laden der Retouren', err);
      }
    } finally {
      if (this.loadVersion === loadVersion) this.isLoading.set(false);
    }
  }

  private isCurrentWorkspace(workspaceId: string): boolean {
    return !this.workspaceService || this.workspaceService.currentWorkspace()?.id === workspaceId;
  }

  private isCurrentLoad(workspaceId: string, loadVersion: number): boolean {
    return this.loadVersion === loadVersion && this.isCurrentWorkspace(workspaceId);
  }

  /**
   * Stellt den Belegzustand nach einer bereits atomar gebuchten Retoure lokal
   * bereit. Diese Methode schreibt bewusst nicht in die Datenbank: Die
   * Datenbankbuchung wurde zuvor vollständig durch `record_sale_return`
   * bestätigt und darf nicht ein zweites Mal ausgelöst werden.
   */
  materializeConfirmedReturn(input: {
    sale: Sale;
    reason: ReturnReason;
    refundAmount: number;
    isFullRefund: boolean;
    restockAction: RestockAction;
    notes?: string;
  }): ReturnRecord {
    const existing = this.returns().find((entry) => entry.sale_id === input.sale.id);
    if (existing) return existing;

    const workspace = this.workspaceService?.currentWorkspace() ?? null;
    const returnDate =
      input.sale.returned_at?.slice(0, 10) ?? new Date().toISOString().slice(0, 10);
    const returnRecord: ReturnRecord = {
      id: `atomic-return-${input.sale.id}`,
      workspace_id: input.sale.workspace_id,
      sale_id: input.sale.id,
      inventory_item_id: input.sale.inventory_item_id ?? null,
      credit_note_number: `GS-${returnDate.slice(0, 4)}-${(this.returns().length + 1).toString().padStart(4, '0')}`,
      return_date: returnDate,
      reason: input.reason,
      refund_amount: Number(input.refundAmount.toFixed(2)),
      is_full_refund: input.isFullRefund,
      restock_action: input.restockAction,
      buyer_name: input.sale.buyer_notes || 'Kunde',
      notes: input.notes,
      created_at: input.sale.returned_at ?? new Date().toISOString(),
      sale: input.sale,
      inventory_item: input.sale.inventory_item,
    };
    returnRecord.creditNoteInvoice =
      this.generateCreditNoteInvoice(returnRecord, input.sale, workspace) ?? undefined;
    this.uebernehmeRetoureLokal(returnRecord);
    return returnRecord;
  }

  /**
   * Processes a return / refund, updates inventory stock accordingly, and generates a credit note.
   */
  async processReturn(payload: {
    bookingKey?: string;
    sale: Sale;
    item?: InventoryItem;
    reason: ReturnReason;
    refundAmount: number;
    isFullRefund: boolean;
    restockAction: RestockAction;
    buyerName?: string;
    notes?: string;
  }): Promise<ProcessReturnResult> {
    if (!this.salesService) {
      return {
        status: 'error',
        data: null,
        error: this.syncStatus.melde('Speichern der Retoure', new Error('Verkaufsservice fehlt.')),
        problems: [],
      };
    }

    const restock =
      payload.isFullRefund &&
      (payload.restockAction === 'restock_ready' || payload.restockAction === 'restock_repair');
    const requestedWorkspaceId =
      this.workspaceService?.currentWorkspace()?.id ?? payload.sale.workspace_id;
    if (payload.sale.workspace_id !== requestedWorkspaceId) {
      return {
        status: 'error',
        data: null,
        error: new Error('Der Verkauf gehört nicht zum aktiven Konto.'),
        problems: [],
      };
    }
    const booking = await this.salesService.recordReturn({
      bookingKey: payload.bookingKey,
      saleId: payload.sale.id,
      refundAmount: payload.refundAmount,
      restock,
      restockAction: payload.restockAction,
      reason: payload.reason,
      notes: payload.notes ?? null,
      buyerName: payload.buyerName ?? null,
    });
    if (booking.error || !booking.data) {
      return { status: 'error', data: null, error: booking.error, problems: [] };
    }
    if (!this.isCurrentWorkspace(requestedWorkspaceId)) {
      return {
        status: 'error',
        data: null,
        error: new Error('Das Konto wurde während des Speicherns gewechselt.'),
        problems: [],
      };
    }

    const confirmedSale: Sale = {
      ...payload.sale,
      ...booking.data.sale,
      inventory_item: booking.data.sale.inventory_item ?? payload.sale.inventory_item,
    };
    const gespeicherteRetoure = booking.data.returnRecord
      ? this.materializePersistedReturn(booking.data.returnRecord, confirmedSale)
      : this.materializeConfirmedReturn({
          sale: confirmedSale,
          reason: payload.reason,
          refundAmount: payload.refundAmount,
          isFullRefund: payload.isFullRefund,
          restockAction: payload.restockAction,
          notes: payload.notes,
        });

    // 5. Notifications
    if (this.webPushService) {
      this.webPushService.sendNotification(
        `↩️ Retoure erfasst: ${gespeicherteRetoure.credit_note_number}`,
        {
          body: `Erstattung von ${payload.refundAmount.toFixed(2)} € gebucht für ${payload.item?.title || 'Artikel'}.`,
          tag: `return-${gespeicherteRetoure.id}`,
        },
      );
    }

    if (this.webhookService) {
      this.webhookService.addNotification({
        title: `↩️ Retoure & Gutschrift ${gespeicherteRetoure.credit_note_number}`,
        message: `${payload.refundAmount.toFixed(2)} € Erstattung (${payload.reason}) für ${payload.item?.title || 'Artikel'}.`,
        type: 'alert',
      });
    }

    return { status: 'success', data: gespeicherteRetoure, error: null, problems: [] };
  }

  private meldeFehler(vorgang: string, ursache: unknown): Error {
    if (ursache instanceof Error && this.syncStatus?.istZentralGemeldet(ursache)) return ursache;
    return this.syncStatus?.melde(vorgang, ursache) ?? this.alsError(ursache);
  }

  private alsError(ursache: unknown): Error {
    return ursache instanceof Error ? ursache : new Error('Die Aktion ist fehlgeschlagen.');
  }

  private erstelleProblem(kind: ReturnFollowUpKind, error: Error): ReturnFollowUpProblem {
    return {
      kind,
      error,
      reportedBySyncStatus: this.syncStatus?.istZentralGemeldet(error) ?? false,
    };
  }

  private uebernehmeRetoureLokal(retoure: ReturnRecord): void {
    this.returns.update((list) => [
      retoure,
      ...list.filter((eintrag) => eintrag.id !== retoure.id),
    ]);
  }

  /** Ergänzt eine vom RPC erzeugte Retoure nur noch um die lokale Belegansicht. */
  private materializePersistedReturn(returnRecord: ReturnRecord, sale: Sale): ReturnRecord {
    const existing = this.returns().find((entry) => entry.id === returnRecord.id);
    if (existing) return existing;
    const materialized: ReturnRecord = {
      ...returnRecord,
      sale,
      inventory_item: sale.inventory_item,
    };
    materialized.creditNoteInvoice =
      this.generateCreditNoteInvoice(
        materialized,
        sale,
        this.workspaceService?.currentWorkspace() ?? null,
      ) ?? undefined;
    this.uebernehmeRetoureLokal(materialized);
    return materialized;
  }

  /**
   * Generates a formal § 25a UStG Credit Note (Gutschrift) matching the DIN-A4 Invoice layout.
   */
  generateCreditNoteInvoice(
    returnRecord: ReturnRecord,
    sale: Sale,
    _workspace: Workspace | null,
  ): Invoice | null {
    if (returnRecord.workspace_id !== sale.workspace_id || returnRecord.sale_id !== sale.id)
      return null;
    const snapshot = readCreditNoteCompanySnapshot(returnRecord.credit_note_snapshot);
    if (!snapshot) return null;
    const originalReference = snapshot.originalInvoiceNumber
      ? `Rechnung ${snapshot.originalInvoiceNumber}`
      : `Verkauf ${sale.external_order_id || sale.id}`;

    return {
      id: returnRecord.id,
      invoiceNumber: returnRecord.credit_note_number,
      orderNumber: sale.external_order_id || sale.id,
      invoiceDate: returnRecord.return_date,
      deliveryDate: returnRecord.return_date,
      seller: structuredClone(snapshot.seller),
      buyer: structuredClone(snapshot.buyer),
      items: [
        {
          sku: sale.inventory_item_id || 'ART-RET',
          title: `GUTSCHRIFT zu ${originalReference}: ${sale.lines?.map((line) => line.title_snapshot).join(', ') || sale.inventory_item?.title || 'Artikel'}`,
          condition: sale.inventory_item?.condition || 'Gebraucht',
          quantity: 1,
          unitPrice: -returnRecord.refund_amount,
          totalPrice: -returnRecord.refund_amount,
        },
      ],
      subtotal: -returnRecord.refund_amount,
      shippingCost: 0,
      total: -returnRecord.refund_amount,
      taxMode: snapshot.taxMode,
      taxClause: snapshot.taxClause,
      paymentMethod: `Erstattung via ${sale.platform}`,
      paymentStatus: 'paid',
      notes: `Grund: ${this.getReasonLabel(returnRecord.reason)}. ${returnRecord.notes || ''}`,
    };
  }

  getReasonLabel(reason: ReturnReason): string {
    switch (reason) {
      case 'buyer_remorse':
        return 'Widerruf / Nichtgefallen (14 Tage)';
      case 'defective':
        return 'Artikel defekt / Transportschaden';
      case 'not_as_described':
        return 'Zustand weicht von Beschreibung ab';
      case 'wrong_item':
        return 'Falscher Artikel geliefert';
      case 'lost_in_transit':
        return 'Sendungsverlust';
      default:
        return 'Sonstiger Grund / Kulanz';
    }
  }
}
