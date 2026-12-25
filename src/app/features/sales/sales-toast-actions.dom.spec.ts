import '@angular/compiler';
import { signal } from '@angular/core';
import { FormControl, FormGroup, Validators } from '@angular/forms';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { CompanyDocumentError } from '../../core/models/company-document.models';
import { InventoryItem, Sale } from '../../core/models/flipbase.models';
import { ReturnRecord } from '../../core/models/return.models';
import { ProcessReturnResult } from './services/return.service';
import { SyncStatusService } from '../../core/services/sync-status.service';
import { ToastService } from '../../shared/components/toast/toast.service';
import { SalesComponent } from './sales.component';
import { salesListRow } from '../../../test-support/sales-page.fixture';

const artikel: InventoryItem = {
  id: 'item-1',
  workspace_id: 'workspace-1',
  title: 'Testartikel',
  condition: 'used',
  status: 'sold',
  allocated_purchase_cost: 20,
};

const verkauf: Sale = {
  id: 'sale-1',
  workspace_id: 'workspace-1',
  inventory_item_id: artikel.id,
  platform: 'kleinanzeigen',
  sale_price: 50,
  sale_date: '2026-08-24',
  platform_fee: 0,
  shipping_cost: 0,
  packaging_cost: 0,
  other_costs: 0,
  net_profit: 30,
  roi: 150,
  inventory_item: artikel,
};

const retoure: ReturnRecord = {
  id: 'return-1',
  workspace_id: 'workspace-1',
  sale_id: verkauf.id,
  inventory_item_id: artikel.id,
  credit_note_number: 'GS-2026-0001',
  return_date: '2026-08-24',
  reason: 'buyer_remorse',
  refund_amount: 50,
  is_full_refund: true,
  restock_action: 'restock_ready',
  created_at: '2026-08-24T10:00:00.000Z',
};

function erstelleKomponente() {
  const toast = new ToastService();
  const syncStatus = new SyncStatusService();
  const salesService = {
    loadSale: vi.fn(async () => verkauf),
  };
  const returnService = {
    processReturn: vi.fn<() => Promise<ProcessReturnResult>>(async () => ({
      status: 'success' as const,
      data: retoure,
      error: null,
    })),
  };
  const detailLoading = signal(false);
  const komponente = Object.create(SalesComponent.prototype) as SalesComponent;
  const invoiceService = {
    generateInvoiceForSale: vi.fn(async () => ({
      data: { id: 'invoice-1' },
      error: null,
      created: true,
      reportedBySyncStatus: false,
    })),
  };
  Object.assign(komponente, {
    dialog: { frage: vi.fn(async () => true) },
    salesService,
    detailSale: signal<Sale | null>(null),
    detail: { isLoading: detailLoading },
    list: { reload: vi.fn() },
    returnService,
    toast,
    syncStatus,
    invoiceService,
    selectedSaleForReturn: signal(verkauf),
    isReturnModalOpen: signal(true),
    selectedSaleForHistory: signal<Sale | null>(null),
    isProcessingReturn: signal(false),
    isCreatingInvoice: signal(false),
    companySettingsRequired: signal(false),
    companySettingsMessage: signal<string | null>(null),
    activeInvoice: signal(null),
    returnForm: new FormGroup({
      reason: new FormControl('buyer_remorse', {
        nonNullable: true,
        validators: [Validators.required],
      }),
      refundAmount: new FormControl(50, { nonNullable: true, validators: [Validators.required] }),
      isFullRefund: new FormControl(true, { nonNullable: true }),
      restockAction: new FormControl('restock_ready', {
        nonNullable: true,
        validators: [Validators.required],
      }),
      notes: new FormControl(''),
    }),
  });
  return {
    komponente,
    detailLoading,
    invoiceService,
    returnService,
    salesService,
    syncStatus,
    toast,
  };
}

describe('SalesComponent – Aktionsmeldungen', () => {
  it('öffnet und schließt den Verlauf für genau den ausgewählten Verkauf', () => {
    const { komponente } = erstelleKomponente();

    const row = salesListRow(verkauf);
    komponente.openRecordHistory(row);
    expect(komponente.selectedSaleForHistory()).toEqual(row);

    komponente.closeRecordHistory();
    expect(komponente.selectedSaleForHistory()).toBeNull();
  });

  it('startet bei einem Doppelklick nur eine Rechnungserstellung', async () => {
    const { komponente, invoiceService } = erstelleKomponente();
    let resolve!: (value: {
      data: { id: string };
      error: null;
      created: boolean;
      reportedBySyncStatus: boolean;
    }) => void;
    invoiceService.generateInvoiceForSale.mockImplementation(
      () =>
        new Promise((resolver) => {
          resolve = resolver;
        }),
    );

    const first = komponente.openInvoiceForSale(verkauf.id);
    const second = komponente.openInvoiceForSale(verkauf.id);

    await vi.waitFor(() => expect(invoiceService.generateInvoiceForSale).toHaveBeenCalledOnce());
    resolve({
      data: { id: 'invoice-1' },
      error: null,
      created: true,
      reportedBySyncStatus: false,
    });
    await Promise.all([first, second]);
  });

  it('öffnet eine Rechnung erst nach bestätigter Erstellung und bestätigt nur die Neuerstellung', async () => {
    const { komponente, invoiceService, toast } = erstelleKomponente();

    await komponente.openInvoiceForSale(verkauf.id);

    expect(komponente.activeInvoice()).toMatchObject({ id: 'invoice-1' });
    expect(toast.toasts()[0]).toMatchObject({ type: 'success', title: 'Rechnung wurde erstellt.' });

    invoiceService.generateInvoiceForSale.mockResolvedValue({
      data: { id: 'invoice-1' },
      error: null,
      created: false,
      reportedBySyncStatus: false,
    } as never);
    toast.toasts().forEach((meldung) => toast.dismiss(meldung.id));
    await komponente.openInvoiceForSale(verkauf.id);
    expect(toast.toasts()).toEqual([]);
  });

  it('öffnet bei fehlgeschlagener Rechnungserstellung keinen Dialog und dedupliziert Sync-Fehler', async () => {
    const { komponente, invoiceService, syncStatus, toast } = erstelleKomponente();
    const fehler = syncStatus.melde('Erstellen der Rechnung', new Error('offline'));
    invoiceService.generateInvoiceForSale.mockResolvedValue({
      data: null,
      error: fehler,
      created: false,
      reportedBySyncStatus: true,
    } as never);

    await komponente.openInvoiceForSale(verkauf.id);

    expect(komponente.activeInvoice()).toBeNull();
    expect(toast.toasts()).toEqual([]);
  });
  it('zeigt konkrete Unternehmensfelder und bewahrt die Rechnungssperre ohne Belegdialog', async () => {
    const { komponente, invoiceService, toast } = erstelleKomponente();
    const error = new CompanyDocumentError(['legalName', 'taxIdentifier']);
    invoiceService.generateInvoiceForSale.mockResolvedValueOnce({
      data: null,
      error,
      created: false,
      reportedBySyncStatus: false,
    } as never);

    await komponente.openInvoiceForSale(verkauf.id);

    expect(komponente.activeInvoice()).toBeNull();
    expect(komponente.companySettingsRequired()).toBe(true);
    expect(komponente.companySettingsMessage()).toBe(error.message);
    expect(toast.toasts()[0]).toMatchObject({
      type: 'error',
      description: error.message,
    });

    await komponente.openInvoiceForSale(verkauf.id);
    expect(komponente.companySettingsRequired()).toBe(false);
    expect(komponente.companySettingsMessage()).toBeNull();
    expect(komponente.activeInvoice()).toMatchObject({ id: 'invoice-1' });
  });

  it('liest den geöffneten Verkauf neu, solange seine Einzelheiten noch nachladen', async () => {
    const { komponente, detailLoading, salesService } = erstelleKomponente();
    Object.assign(komponente, { detailSale: signal<Sale | null>(verkauf) });
    salesService.loadSale.mockResolvedValue({ ...verkauf, refund_amount: 20 });

    await komponente.openReturnModal(verkauf.id);
    expect(salesService.loadSale).not.toHaveBeenCalled();
    expect(komponente.returnForm.controls.refundAmount.value).toBe(50);

    detailLoading.set(true);
    await komponente.openReturnModal(verkauf.id);
    expect(salesService.loadSale).toHaveBeenCalledOnce();
    expect(komponente.returnForm.controls.refundAmount.value).toBe(30);
  });

  it('öffnet weder Retoure noch Rechnung, wenn der Verkauf nicht geladen werden kann', async () => {
    const { komponente, invoiceService, salesService, toast } = erstelleKomponente();
    komponente.isReturnModalOpen.set(false);
    salesService.loadSale.mockRejectedValue(new Error('offline'));

    await komponente.openReturnModal(verkauf.id);
    await komponente.openInvoiceForSale(verkauf.id);

    expect(komponente.isReturnModalOpen()).toBe(false);
    expect(invoiceService.generateInvoiceForSale).not.toHaveBeenCalled();
    expect(komponente.isCreatingInvoice()).toBe(false);
    expect(toast.toasts()).toEqual([]);
  });

  it('bestätigt eine erfolgreich erfasste Retoure und schließt den Dialog erst dann', async () => {
    const { komponente, toast } = erstelleKomponente();

    await komponente.onSubmitReturn();

    expect(komponente.isReturnModalOpen()).toBe(false);
    expect(toast.toasts()[0]).toMatchObject({ type: 'success', title: 'Retoure wurde erfasst.' });
  });

  it('behält den Retourendialog bei einem lokalen Fehler geöffnet und meldet ihn persistent', async () => {
    const { komponente, returnService, toast } = erstelleKomponente();
    returnService.processReturn.mockResolvedValue({
      status: 'error',
      data: null,
      error: new Error('Retoure konnte nicht gespeichert werden'),
    });

    await komponente.onSubmitReturn();

    expect(komponente.isReturnModalOpen()).toBe(true);
    expect(toast.toasts()[0]).toMatchObject({
      type: 'error',
      title: 'Retoure konnte nicht erfasst werden.',
      persistent: true,
    });
  });

  it('bietet für gebuchte Verkäufe nur den Retouren- und keinen Editier- oder Löschpfad an', async () => {
    const template = await readFile(resolve('src/app/features/sales/sales.component.html'), {
      encoding: 'utf8',
    });
    const root = new DOMParser().parseFromString(template, 'text/html');

    expect('onDeleteSale' in SalesComponent.prototype).toBe(false);
    expect(
      [...root.querySelectorAll('app-button')].find(
        (button) => button.getAttribute('(clicked)') === 'openReturnModal(sale.id)',
      ) ?? null,
    ).not.toBeNull();
    expect(root.querySelector('app-table-action-button[label="Verkauf bearbeiten"]')).toBeNull();
    expect(root.querySelector('app-table-action-button[label="Verkauf stornieren"]')).toBeNull();
    expect(root.body.textContent).not.toContain('Gebuchte Verkäufe bleiben unverändert erhalten');
  });

  it('bucht bei zwei sofort parallelen Retourenaufrufen nur einmal', async () => {
    const { komponente, returnService } = erstelleKomponente();
    let resolveReturn!: (value: ProcessReturnResult) => void;
    returnService.processReturn.mockImplementationOnce(
      () =>
        new Promise<ProcessReturnResult>((resolve) => {
          resolveReturn = resolve;
        }),
    );

    const first = komponente.onSubmitReturn();
    const second = komponente.onSubmitReturn();
    resolveReturn({
      status: 'success',
      data: retoure,
      error: null,
    });
    await Promise.all([first, second]);

    expect(returnService.processReturn).toHaveBeenCalledOnce();
    expect(komponente.isReturnModalOpen()).toBe(false);
  });
});
