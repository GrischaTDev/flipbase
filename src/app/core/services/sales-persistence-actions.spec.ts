import '@angular/compiler';
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { InventoryItem, Sale } from '../models/flipbase.models';
import { Invoice } from '../models/invoice.models';
import { ReturnService } from '../../features/sales/services/return.service';
import { InvoiceService } from './invoice.service';
import { SalesService } from './sales.service';
import { SyncStatusService } from './sync-status.service';

const workspace = { id: 'workspace-1', name: 'Test-Workspace' };
const item: InventoryItem = {
  id: 'item-1',
  workspace_id: workspace.id,
  title: 'Testartikel',
  condition: 'used',
  status: 'ready',
  allocated_purchase_cost: 20,
};
const sale: Sale = {
  id: 'sale-1',
  workspace_id: workspace.id,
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
};
const invoice: Invoice = {
  id: 'invoice-1',
  invoiceNumber: 'RE-2026-0001',
  orderNumber: 'order-1',
  invoiceDate: '2026-08-24',
  deliveryDate: '2026-08-24',
  seller: {
    name: 'Flipbase',
    street: 'Musterstraße 1',
    postalCode: '10115',
    city: 'Berlin',
    country: 'DE',
  },
  buyer: {
    name: 'Max Mustermann',
    street: 'Testweg 2',
    postalCode: '10117',
    city: 'Berlin',
    country: 'DE',
  },
  items: [],
  subtotal: 50,
  shippingCost: 0,
  total: 50,
  taxMode: 'diff_25a',
  taxClause: '§ 25a UStG',
  paymentMethod: 'Überweisung',
  paymentStatus: 'paid',
};

describe('Verkaufsnahe Schreibvorgänge', () => {
  it('legt einen Verkauf bei abgelehnter Datenbankspeicherung nicht lokal an', async () => {
    const syncStatus = new SyncStatusService();
    const service = Object.create(SalesService.prototype) as SalesService;
    Object.assign(service, {
      workspaceService: { currentWorkspace: () => workspace },
      inventoryService: {
        items: signal([item]),
        updateItemStatus: async () => ({ error: null }),
      },
      profitEngine: {
        calculateProfit: () => 30,
        calculateRoi: () => 150,
        calculateHoldingDurationDays: () => 0,
      },
      webhookService: { sendSaleNotification: () => undefined },
      syncStatus,
      sales: signal<Sale[]>([]),
      supabase: {
        client: {
          from: () => ({
            insert: () => ({
              select: () => ({
                maybeSingle: async () => ({ data: null, error: new Error('offline') }),
              }),
            }),
          }),
        },
      },
    });

    const result = await service.createSale({
      inventory_item_id: item.id,
      platform: 'kleinanzeigen',
      sale_price: 50,
      sale_date: '2026-08-24',
    });

    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(Error);
    expect(service.sales()).toEqual([]);
  });

  it('belässt eine Retoure bei abgelehnter Datenbankspeicherung außerhalb des lokalen Zustands', async () => {
    const syncStatus = new SyncStatusService();
    const service = Object.create(ReturnService.prototype) as ReturnService;
    Object.assign(service, {
      workspaceService: { currentWorkspace: () => workspace },
      syncStatus,
      supabase: {
        client: {
          from: () => ({
            insert: () => ({
              select: () => ({ single: async () => ({ data: null, error: new Error('offline') }) }),
            }),
          }),
        },
      },
    });

    const result = await service.processReturn({
      sale: sale,
      item: item,
      reason: 'buyer_remorse',
      refundAmount: 50,
      isFullRefund: true,
      restockAction: 'restock_ready',
    });

    expect(result.status).toBe('error');
    expect(result.data).toBeNull();
  });

  it('merkt eine E-Mail erst nach bestätigter Datenbankspeicherung als versendet vor', async () => {
    const syncStatus = new SyncStatusService();
    const service = Object.create(InvoiceService.prototype) as InvoiceService;
    Object.assign(service, {
      workspaceService: { currentWorkspace: () => workspace },
      syncStatus,
      sentEmails: signal([]),
      supabase: {
        client: {
          from: () => ({
            insert: () => ({
              select: () => ({
                maybeSingle: async () => ({ data: null, error: new Error('offline') }),
              }),
            }),
          }),
        },
      },
    });

    const result = await service.prepareConfirmationEmail(invoice);

    expect(result.success).toBe(false);
    expect(result.error).toBeInstanceOf(Error);
    expect(service.sentEmails()).toEqual([]);
  });

  it('übernimmt einen atomar persistierten Verkauf ohne lokalen Status-Nachschritt', async () => {
    const syncStatus = new SyncStatusService();
    const recordSale = vi.fn(async () => ({
      data: {
        sale: { ...sale, id: 'sale-db-1' },
        sale_lines: [],
        lot_allocations: [],
        stock_movements: [],
      },
      error: null,
    }));
    const service = Object.create(SalesService.prototype) as SalesService;
    Object.assign(service, {
      workspaceService: { currentWorkspace: () => workspace },
      inventoryService: {
        items: signal([item]),
        refreshInventory: vi.fn(async () => undefined),
      },
      stockService: { refreshPositions: vi.fn(async () => undefined) },
      profitEngine: {
        calculateProfit: () => 30,
        calculateRoi: () => 150,
        calculateHoldingDurationDays: () => 0,
      },
      webhookService: { sendSaleNotification: vi.fn() },
      syncStatus,
      sales: signal<Sale[]>([]),
      changeCount: signal(0),
      isLoading: signal(false),
      loadedWorkspaceId: signal(workspace.id),
      supabase: {
        client: { rpc: recordSale },
      },
    });

    const result = await service.createSale({
      inventory_item_id: item.id,
      platform: 'kleinanzeigen',
      sale_price: 50,
      sale_date: '2026-08-24',
    });
    expect(result).toMatchObject({ error: null, data: { id: 'sale-db-1' } });
    expect(service.sales().map((sale) => sale.id)).toEqual(['sale-db-1']);
    expect(recordSale).toHaveBeenCalledOnce();
  });

  it('übernimmt eine persistierte Retoure trotz fehlendem Nachschritt lokal', async () => {
    const syncStatus = new SyncStatusService();
    const scheduleItemStatusRetry = vi.fn();
    const service = Object.create(ReturnService.prototype) as ReturnService;
    Object.assign(service, {
      workspaceService: { currentWorkspace: () => workspace },
      syncStatus,
      salesService: {
        recordReturn: async () => ({
          data: {
            sale: { ...sale, returned_at: '2026-08-24T12:00:00.000Z' },
            returnRecord: {
              id: 'return-db-1',
              workspace_id: workspace.id,
              sale_id: sale.id,
              inventory_item_id: item.id,
              credit_note_number: 'GS-2026-0001',
              return_date: '2026-08-24',
              reason: 'buyer_remorse',
              refund_amount: 50,
              is_full_refund: true,
              restock_action: 'restock_ready',
              created_at: '2026-08-24T12:00:00.000Z',
            },
            restockedQuantity: 1,
            saleReturnedAt: '2026-08-24T12:00:00.000Z',
          },
          error: null,
          reportedBySyncStatus: false,
        }),
      },
    });

    const result = await service.processReturn({
      sale: sale,
      item: item,
      reason: 'buyer_remorse',
      refundAmount: 50,
      isFullRefund: true,
      restockAction: 'restock_ready',
    });

    expect(result).toMatchObject({ status: 'success', data: { id: 'return-db-1' } });
    expect(scheduleItemStatusRetry).not.toHaveBeenCalled();
  });

  it('bietet weder direkten Löschpfad noch lokale Nachholwarteschlange an', () => {
    expect('deleteSale' in SalesService.prototype).toBe(false);
    expect('retryPendingFollowUps' in SalesService.prototype).toBe(false);
    expect('scheduleItemStatusRetry' in SalesService.prototype).toBe(false);
  });

  it('weist die freie Änderung eines gebuchten Verkaufs ohne Datenbankzugriff zurück', async () => {
    const from = vi.fn();
    const syncStatus = new SyncStatusService();
    const service = Object.create(SalesService.prototype) as SalesService;
    Object.assign(service, {
      sales: signal<Sale[]>([sale]),
      profitEngine: {
        calculateProfit: vi.fn(() => 25),
        calculateRoi: vi.fn(() => 100),
      },
      syncStatus,
      supabase: { client: { from } },
    });

    const result = await service.updateSale(sale.id, { platform_fee: 5 });

    expect(result).toMatchObject({
      data: null,
      status: 'error',
      error: expect.objectContaining({
        message: expect.stringContaining('Korrekturvorgang'),
      }),
    });
    expect(from).not.toHaveBeenCalled();
    expect(service.sales()).toEqual([sale]);
  });

  it('weist den alten direkten Retourenvermerk ohne Datenbankzugriff zurück', async () => {
    const from = vi.fn();
    const service = Object.create(SalesService.prototype) as SalesService;
    Object.assign(service, {
      sales: signal<Sale[]>([sale]),
      supabase: { client: { from } },
    });

    const result = await service.markAsReturned(sale.id, sale.sale_price);

    expect(result.error?.message).toContain('atomaren Retourenpfad');
    expect(from).not.toHaveBeenCalled();
    expect(service.sales()).toEqual([sale]);
  });
});
