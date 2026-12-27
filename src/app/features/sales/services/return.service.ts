import { Injectable, inject } from '@angular/core';
import { RestockAction, ReturnReason, ReturnRecord } from '../../../core/models/return.models';
import { Invoice } from '../../../core/models/invoice.models';
import { InventoryItem, Sale } from '../../../core/models/flipbase.models';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { WebhookService } from '../../../core/services/webhook.service';
import { WebPushService } from '../../../core/services/web-push.service';
import { SupabaseService } from '../../../core/services/supabase.service';
import { SyncStatusService } from '../../../core/services/sync-status.service';
import { SalesService } from '../../../core/services/sales.service';
import { readCreditNoteCompanySnapshot } from '../../../core/models/company-document.models';

export interface ProcessReturnResult {
  readonly status: 'success' | 'error';
  readonly data: ReturnRecord | null;
  readonly error: Error | null;
}

@Injectable({
  providedIn: 'root',
})
export class ReturnService {
  private readonly supabase = inject(SupabaseService, { optional: true });
  private readonly syncStatus = inject(SyncStatusService, { optional: true })!;
  private readonly salesService = inject(SalesService, { optional: true });
  private readonly workspaceService = inject(WorkspaceService, { optional: true });
  private readonly webhookService = inject(WebhookService, { optional: true });
  private readonly webPushService = inject(WebPushService, { optional: true });

  /** Liest eine gespeicherte Retoure mit ihren Gutschriftdaten; Ladefehler werden gemeldet. */
  async loadReturn(returnId: string): Promise<ReturnRecord | null> {
    const workspaceId = this.workspaceService?.currentWorkspace()?.id;
    if (!workspaceId || !this.supabase) return null;
    const { data, error } = await this.supabase.client
      .from('returns')
      .select('*')
      .eq('workspace_id', workspaceId)
      .eq('id', returnId)
      .maybeSingle();
    if (!this.isCurrentWorkspace(workspaceId)) return null;
    if (error || !data) {
      this.syncStatus.report(
        'Laden der Gutschrift',
        error ?? new Error('Die Gutschrift wurde nicht gefunden.'),
      );
      return null;
    }
    return {
      ...data,
      reason: data.reason as ReturnReason,
      restock_action: data.restock_action as RestockAction,
      refund_amount: Number(data.refund_amount || 0),
      buyer_name: data.buyer_name || undefined,
      notes: data.notes || undefined,
      credit_note_snapshot: readCreditNoteCompanySnapshot(data.credit_note_snapshot),
    };
  }

  private isCurrentWorkspace(workspaceId: string): boolean {
    return !this.workspaceService || this.workspaceService.currentWorkspace()?.id === workspaceId;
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
        error: this.syncStatus.report('Speichern der Retoure', new Error('Verkaufsservice fehlt.')),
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
      };
    }
    const booking = await this.salesService.recordReturn({
      bookingKey: payload.bookingKey,
      sale: payload.sale,
      refundAmount: payload.refundAmount,
      restock,
      restockAction: payload.restockAction,
      reason: payload.reason,
      notes: payload.notes ?? null,
      buyerName: payload.buyerName ?? null,
    });
    if (booking.error || !booking.data) {
      return { status: 'error', data: null, error: booking.error };
    }
    if (!this.isCurrentWorkspace(requestedWorkspaceId)) {
      return {
        status: 'error',
        data: null,
        error: new Error('Das Konto wurde während des Speicherns gewechselt.'),
      };
    }

    const confirmedSale: Sale = {
      ...payload.sale,
      ...booking.data.sale,
      inventory_item: booking.data.sale.inventory_item ?? payload.sale.inventory_item,
    };
    const returnRecord: ReturnRecord | null = booking.data.returnRecord
      ? {
          ...booking.data.returnRecord,
          sale: confirmedSale,
          inventory_item: confirmedSale.inventory_item,
          creditNoteInvoice:
            this.generateCreditNoteInvoice(booking.data.returnRecord, confirmedSale) ?? undefined,
        }
      : null;
    const creditNoteNumber = returnRecord ? ` ${returnRecord.credit_note_number}` : '';

    // 5. Notifications
    if (this.webPushService) {
      this.webPushService.sendNotification(
        `↩️ Retoure erfasst${creditNoteNumber && ':' + creditNoteNumber}`,
        {
          body: `Erstattung von ${payload.refundAmount.toFixed(2)} € gebucht für ${payload.item?.title || 'Artikel'}.`,
          tag: `return-${returnRecord?.id ?? confirmedSale.id}`,
        },
      );
    }

    if (this.webhookService) {
      this.webhookService.addNotification({
        title: `↩️ Retoure & Gutschrift${creditNoteNumber}`,
        message: `${payload.refundAmount.toFixed(2)} € Erstattung (${payload.reason}) für ${payload.item?.title || 'Artikel'}.`,
        type: 'alert',
      });
    }

    return { status: 'success', data: returnRecord, error: null };
  }

  /**
   * Generates a formal § 25a UStG Credit Note (Gutschrift) matching the DIN-A4 Invoice layout.
   */
  generateCreditNoteInvoice(returnRecord: ReturnRecord, sale: Sale): Invoice | null {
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
