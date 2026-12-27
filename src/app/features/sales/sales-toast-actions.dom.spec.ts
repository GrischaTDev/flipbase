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

const item: InventoryItem = {
  id: 'item-1',
  workspace_id: 'workspace-1',
  title: 'Testartikel',
  condition: 'used',
  status: 'sold',
  allocated_purchase_cost: 20,
};

const sale: Sale = {
  id: 'sale-1',
  workspace_id: 'workspace-1',
  inventory_item_id: item.id,
  platform: 'kleinanzeigen',
  sale_price: 50,
  sale_date: '2026-08-24',
  platform_fee: 0,
  shipping_cost: 0,
  packaging_cost: 0,
  other_costs: 0,
  net_profit: 30,
  roi: 150,
  inventory_item: item,
};

const returnRecord: ReturnRecord = {
  id: 'return-1',
  workspace_id: 'workspace-1',
  sale_id: sale.id,
  inventory_item_id: item.id,
  credit_note_number: 'GS-2026-0001',
  return_date: '2026-08-24',
  reason: 'buyer_remorse',
  refund_amount: 50,
  is_full_refund: true,
  restock_action: 'restock_ready',
  created_at: '2026-08-24T10:00:00.000Z',
};

function createComponent() {
  const toast = new ToastService();
  const syncStatus = new SyncStatusService();
  const salesService = {
    loadSale: vi.fn(async () => sale),
  };
  const returnService = {
    processReturn: vi.fn<() => Promise<ProcessReturnResult>>(async () => ({
      status: 'success' as const,
      data: returnRecord,
      error: null,
    })),
  };
  const detailLoading = signal(false);
  const component = Object.create(SalesComponent.prototype) as SalesComponent;
  const invoiceService = {
    generateInvoiceForSale: vi.fn(async () => ({
      data: { id: 'invoice-1' },
      error: null,
      created: true,
      reportedBySyncStatus: false,
    })),
  };
  Object.assign(component, {
    dialog: { ask: vi.fn(async () => true) },
    salesService,
    detailSale: signal<Sale | null>(null),
    detail: { isLoading: detailLoading },
    list: { reload: vi.fn() },
    returnService,
    toast,
    syncStatus,
    invoiceService,
    selectedSaleForReturn: signal(sale),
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
    component,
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
    const { component } = createComponent();

    const row = salesListRow(sale);
    component.openRecordHistory(row);
    expect(component.selectedSaleForHistory()).toEqual(row);

    component.closeRecordHistory();
    expect(component.selectedSaleForHistory()).toBeNull();
  });

  it('startet bei einem Doppelklick nur eine Rechnungserstellung', async () => {
    const { component, invoiceService } = createComponent();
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

    const first = component.openInvoiceForSale(sale.id);
    const second = component.openInvoiceForSale(sale.id);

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
    const { component, invoiceService, toast } = createComponent();

    await component.openInvoiceForSale(sale.id);

    expect(component.activeInvoice()).toMatchObject({ id: 'invoice-1' });
    expect(toast.toasts()[0]).toMatchObject({ type: 'success', title: 'Rechnung wurde erstellt.' });

    invoiceService.generateInvoiceForSale.mockResolvedValue({
      data: { id: 'invoice-1' },
      error: null,
      created: false,
      reportedBySyncStatus: false,
    } as never);
    toast.toasts().forEach((message) => toast.dismiss(message.id));
    await component.openInvoiceForSale(sale.id);
    expect(toast.toasts()).toEqual([]);
  });

  it('öffnet bei fehlgeschlagener Rechnungserstellung keinen Dialog und dedupliziert Sync-Fehler', async () => {
    const { component, invoiceService, syncStatus, toast } = createComponent();
    const failure = syncStatus.report('Erstellen der Rechnung', new Error('offline'));
    invoiceService.generateInvoiceForSale.mockResolvedValue({
      data: null,
      error: failure,
      created: false,
      reportedBySyncStatus: true,
    } as never);

    await component.openInvoiceForSale(sale.id);

    expect(component.activeInvoice()).toBeNull();
    expect(toast.toasts()).toEqual([]);
  });
  it('zeigt konkrete Unternehmensfelder und bewahrt die Rechnungssperre ohne Belegdialog', async () => {
    const { component, invoiceService, toast } = createComponent();
    const error = new CompanyDocumentError(['legalName', 'taxIdentifier']);
    invoiceService.generateInvoiceForSale.mockResolvedValueOnce({
      data: null,
      error,
      created: false,
      reportedBySyncStatus: false,
    } as never);

    await component.openInvoiceForSale(sale.id);

    expect(component.activeInvoice()).toBeNull();
    expect(component.companySettingsRequired()).toBe(true);
    expect(component.companySettingsMessage()).toBe(error.message);
    expect(toast.toasts()[0]).toMatchObject({
      type: 'error',
      description: error.message,
    });

    await component.openInvoiceForSale(sale.id);
    expect(component.companySettingsRequired()).toBe(false);
    expect(component.companySettingsMessage()).toBeNull();
    expect(component.activeInvoice()).toMatchObject({ id: 'invoice-1' });
  });

  it('liest den geöffneten Verkauf neu, solange seine Einzelheiten noch nachladen', async () => {
    const { component, detailLoading, salesService } = createComponent();
    Object.assign(component, { detailSale: signal<Sale | null>(sale) });
    salesService.loadSale.mockResolvedValue({ ...sale, refund_amount: 20 });

    await component.openReturnModal(sale.id);
    expect(salesService.loadSale).not.toHaveBeenCalled();
    expect(component.returnForm.controls.refundAmount.value).toBe(50);

    detailLoading.set(true);
    await component.openReturnModal(sale.id);
    expect(salesService.loadSale).toHaveBeenCalledOnce();
    expect(component.returnForm.controls.refundAmount.value).toBe(30);
  });

  it('öffnet weder Retoure noch Rechnung, wenn der Verkauf nicht geladen werden kann', async () => {
    const { component, invoiceService, salesService, toast } = createComponent();
    component.isReturnModalOpen.set(false);
    salesService.loadSale.mockRejectedValue(new Error('offline'));

    await component.openReturnModal(sale.id);
    await component.openInvoiceForSale(sale.id);

    expect(component.isReturnModalOpen()).toBe(false);
    expect(invoiceService.generateInvoiceForSale).not.toHaveBeenCalled();
    expect(component.isCreatingInvoice()).toBe(false);
    expect(toast.toasts()).toEqual([]);
  });

  it('bestätigt eine erfolgreich erfasste Retoure und schließt den Dialog erst dann', async () => {
    const { component, toast } = createComponent();

    await component.onSubmitReturn();

    expect(component.isReturnModalOpen()).toBe(false);
    expect(toast.toasts()[0]).toMatchObject({ type: 'success', title: 'Retoure wurde erfasst.' });
  });

  it('behält den Retourendialog bei einem lokalen Fehler geöffnet und meldet ihn persistent', async () => {
    const { component, returnService, toast } = createComponent();
    returnService.processReturn.mockResolvedValue({
      status: 'error',
      data: null,
      error: new Error('Retoure konnte nicht gespeichert werden'),
    });

    await component.onSubmitReturn();

    expect(component.isReturnModalOpen()).toBe(true);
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
    const { component, returnService } = createComponent();
    let resolveReturn!: (value: ProcessReturnResult) => void;
    returnService.processReturn.mockImplementationOnce(
      () =>
        new Promise<ProcessReturnResult>((resolve) => {
          resolveReturn = resolve;
        }),
    );

    const first = component.onSubmitReturn();
    const second = component.onSubmitReturn();
    resolveReturn({
      status: 'success',
      data: returnRecord,
      error: null,
    });
    await Promise.all([first, second]);

    expect(returnService.processReturn).toHaveBeenCalledOnce();
    expect(component.isReturnModalOpen()).toBe(false);
  });
});
