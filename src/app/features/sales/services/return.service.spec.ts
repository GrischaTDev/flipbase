import '@angular/compiler';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Injector, runInInjectionContext } from '@angular/core';
import { ReturnService } from './return.service';
import { InventoryItem, Sale } from '../../../core/models/flipbase.models';
import { ReturnRecord } from '../../../core/models/return.models';
import { creditNoteSnapshotFixture } from '../../../../test-support/company-document.fixture';

describe('ReturnService & Credit Note Engine (Chapter 25)', () => {
  let service: ReturnService;

  beforeEach(() => {
    const injector = Injector.create({ providers: [] });
    service = runInInjectionContext(injector, () => new ReturnService());
    Object.assign(service, {
      salesService: {
        recordReturn: vi.fn(async (input: { refundAmount: number }) => ({
          data: {
            sale: {
              ...sampleSale,
              returned_at: '2026-08-27T10:00:00.000Z',
              refund_amount: input.refundAmount,
            },
            restockedQuantity: 1,
            saleReturnedAt: '2026-08-27T10:00:00.000Z',
            returnRecord: {
              ...sampleReturn,
              refund_amount: input.refundAmount,
              is_full_refund: input.refundAmount === sampleSale.sale_price,
              credit_note_snapshot: creditNoteSnapshotFixture(),
            },
          },
          error: null,
          reportedBySyncStatus: false,
        })),
      },
    });
  });

  const sampleSale: Sale = {
    packaging_cost: 0,
    other_costs: 0,
    id: 'sale-99',
    workspace_id: 'ws-1',
    inventory_item_id: 'item-99',
    platform: 'ebay',
    sale_price: 150.0,
    sale_date: '2026-08-10',
    platform_fee: 15.0,
    shipping_cost: 5.0,
    net_profit: 50.0,
    roi: 50.0,
  };

  const sampleItem: InventoryItem = {
    condition: 'used',
    id: 'item-99',
    workspace_id: 'ws-1',
    title: 'Nintendo Switch OLED',
    status: 'sold',
    allocated_purchase_cost: 80.0,
  };

  const sampleReturn: ReturnRecord = {
    id: 'return-1',
    workspace_id: 'ws-1',
    sale_id: sampleSale.id,
    inventory_item_id: sampleItem.id,
    credit_note_number: 'GS-2026-0001',
    return_date: '2026-09-19',
    reason: 'other',
    refund_amount: 10,
    is_full_refund: true,
    restock_action: 'keep_with_buyer',
    created_at: '2026-09-19T10:00:00.000Z',
    credit_note_snapshot: creditNoteSnapshotFixture(),
  };

  function connectReturn(response: { data: unknown; error: Error | null }) {
    const eq = vi.fn(() => query);
    const query = { select: () => query, eq, maybeSingle: async () => response };
    const report = vi.fn();
    let workspaceId = 'ws-1';
    Object.assign(service, {
      supabase: { client: { from: () => query } },
      workspaceService: { currentWorkspace: () => ({ id: workspaceId }) },
      syncStatus: { report },
    });
    return { eq, report, switchWorkspace: () => (workspaceId = 'ws-2') };
  }

  it('liest genau die gewünschte Retoure mit ihren Gutschriftdaten', async () => {
    const { eq } = connectReturn({ data: { ...sampleReturn, notes: null }, error: null });

    const loaded = await service.loadReturn('return-1');

    expect(eq.mock.calls).toEqual([
      ['workspace_id', 'ws-1'],
      ['id', 'return-1'],
    ]);
    expect(loaded).toMatchObject({ credit_note_number: 'GS-2026-0001', refund_amount: 10 });
    expect(loaded?.notes).toBeUndefined();
    expect(service.generateCreditNoteInvoice(loaded!, sampleSale)?.total).toBe(-10);
  });

  it('meldet eine nicht lesbare Retoure und verwirft Antworten nach einem Kontowechsel', async () => {
    const failed = connectReturn({ data: null, error: new Error('offline') });
    expect(await service.loadReturn('return-1')).toBeNull();
    expect(failed.report).toHaveBeenCalledOnce();

    const switched = connectReturn({ data: sampleReturn, error: null });
    const pending = service.loadReturn('return-1');
    switched.switchWorkspace();
    expect(await pending).toBeNull();
    expect(switched.report).not.toHaveBeenCalled();
  });

  it('übernimmt eine verspätete Retourenbuchung nicht in den neuen Workspace', async () => {
    let currentWorkspaceId = 'ws-1';
    let resolveBooking!: (value: {
      data: {
        sale: Sale;
        restockedQuantity: number;
        saleReturnedAt: string;
      };
      error: null;
      reportedBySyncStatus: false;
    }) => void;
    const response = new Promise<Parameters<typeof resolveBooking>[0]>((resolve) => {
      resolveBooking = resolve;
    });
    Object.assign(service, {
      workspaceService: { currentWorkspace: () => ({ id: currentWorkspaceId }) },
      salesService: { recordReturn: vi.fn(() => response) },
    });

    const operation = service.processReturn({
      sale: sampleSale,
      item: sampleItem,
      reason: 'other',
      refundAmount: 10,
      isFullRefund: false,
      restockAction: 'keep_with_buyer',
    });
    currentWorkspaceId = 'ws-2';
    resolveBooking({
      data: {
        sale: { ...sampleSale, returned_at: '2026-09-19T10:00:00.000Z' },
        restockedQuantity: 0,
        saleReturnedAt: '2026-09-19T10:00:00.000Z',
      },
      error: null,
      reportedBySyncStatus: false,
    });
    const result = await operation;

    expect(result.status).toBe('error');
    expect(result.error?.message).toContain('Konto');
    expect(result.data).toBeNull();
  });

  it('should process full return, restock ready item and generate credit note invoice', async () => {
    const result = await service.processReturn({
      sale: sampleSale,
      item: sampleItem,
      reason: 'buyer_remorse',
      refundAmount: 150.0,
      isFullRefund: true,
      restockAction: 'restock_ready',
      buyerName: 'Lisa Schmidt',
      notes: 'OVP noch versiegelt.',
    });

    expect(result.status).toBe('success');
    const returnRec = result.data;
    expect(returnRec).not.toBeNull();
    expect(returnRec?.credit_note_number).toContain('GS-2026');
    expect(returnRec?.refund_amount).toBe(150.0);
    expect(returnRec?.is_full_refund).toBe(true);

    // Verify credit note invoice
    expect(returnRec?.creditNoteInvoice).toBeDefined();
    expect(returnRec?.creditNoteInvoice?.invoiceNumber).toBe(returnRec?.credit_note_number);
    expect(returnRec?.creditNoteInvoice?.total).toBe(-150.0);
    expect(returnRec?.creditNoteInvoice?.taxClause).toContain('§ 25a UStG');
  });

  it('should process partial refund / discount agreement', async () => {
    const result = await service.processReturn({
      sale: sampleSale,
      item: sampleItem,
      reason: 'not_as_described',
      refundAmount: 20.0,
      isFullRefund: false,
      restockAction: 'keep_with_buyer',
      buyerName: 'Thomas Becker',
      notes: 'Einigung auf 20 € Nachlass wegen kleinem Kratzer.',
    });

    expect(result.status).toBe('success');
    expect(result.data?.refund_amount).toBe(20.0);
    expect(result.data?.is_full_refund).toBe(false);
    expect(result.data?.restock_action).toBe('keep_with_buyer');
    expect(result.data?.creditNoteInvoice?.total).toBe(-20.0);
  });
});
