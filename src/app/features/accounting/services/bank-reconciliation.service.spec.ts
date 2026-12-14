import '@angular/compiler';
import {
  createEnvironmentInjector,
  EnvironmentInjector,
  provideZonelessChangeDetection,
  runInInjectionContext,
  signal,
} from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { BankReconciliationService } from './bank-reconciliation.service';
import { StoreService } from '../../../core/services/store.service';
import { SalesService } from '../../../core/services/sales.service';
import { PurchaseService } from '../../../core/services/purchase.service';
import { InvoiceService } from '../../../core/services/invoice.service';
import { describe, it, expect, beforeEach } from 'vitest';
import { BankTransaction } from '../../../core/models/bank-reconciliation.models';
import { StoreOrder } from '../../../core/models/store.models';
import { Purchase, Sale } from '../../../core/models/flipbase.models';
import { Invoice } from '../../../core/models/invoice.models';

describe('BankReconciliationService', () => {
  let service: BankReconciliationService;
  let mockStoreOrders: ReturnType<typeof signal<StoreOrder[]>>;
  let mockSales: ReturnType<typeof signal<Sale[]>>;
  let mockPurchases: ReturnType<typeof signal<Purchase[]>>;
  let injector: EnvironmentInjector;

  beforeEach(() => {
    if (typeof globalThis.localStorage !== 'undefined' && globalThis.localStorage?.clear) {
      globalThis.localStorage.clear();
    }

    mockStoreOrders = signal<StoreOrder[]>([]);
    mockSales = signal<Sale[]>([]);
    mockPurchases = signal<Purchase[]>([]);

    const mockStoreService = {
      orders: mockStoreOrders,
      updatePaymentStatus: (orderId: string, status: StoreOrder['paymentStatus']) => {
        mockStoreOrders.update((orders) =>
          orders.map((o) => (o.id === orderId ? { ...o, paymentStatus: status } : o)),
        );
      },
    };

    const mockSalesService = {
      sales: mockSales,
    };

    const mockPurchaseService = {
      purchases: mockPurchases,
    };

    const mockInvoiceService = {
      invoices: signal<Invoice[]>([]),
      createInvoiceFromStoreOrder: () => ({ id: 'inv-1', invoiceNumber: 'RE-2026-001' }),
      generateInvoiceForOrder: () => ({ id: 'inv-1', invoiceNumber: 'RE-2026-001' }),
    };

    injector = createEnvironmentInjector(
      [
        provideZonelessChangeDetection(),
        { provide: StoreService, useValue: mockStoreService },
        { provide: SalesService, useValue: mockSalesService },
        { provide: PurchaseService, useValue: mockPurchaseService },
        { provide: InvoiceService, useValue: mockInvoiceService },
        BankReconciliationService,
      ],
      null as unknown as EnvironmentInjector,
    );

    service = runInInjectionContext(injector, () => new BankReconciliationService());
  });

  it('should be created and start with clean transactions', () => {
    expect(service).toBeTruthy();
    expect(Array.isArray(service.transactions())).toBe(true);
  });

  it('should parse German Sparkasse CSV format correctly', () => {
    const csvData = `Buchungstag;Beguenstigter/Zahlungspflichtiger;Verwendungszweck;Betrag
15.08.2026;Max Mustermann;Bestellung ORD-987654 Webshop;149,99
14.08.2026;DHL Paket GmbH;Portoabrechnung Geschäftskunde;-39,50`;

    const parsed = service.parseCsv(csvData);
    expect(parsed.length).toBe(2);

    expect(parsed[0].bookingDate).toBe('2026-08-15');
    expect(parsed[0].counterpartyName).toBe('Max Mustermann');
    expect(parsed[0].purpose).toBe('Bestellung ORD-987654 Webshop');
    expect(parsed[0].amount).toBe(149.99);

    expect(parsed[1].bookingDate).toBe('2026-08-14');
    expect(parsed[1].counterpartyName).toBe('DHL Paket GmbH');
    expect(parsed[1].amount).toBe(-39.5);
  });

  it('should parse MT940 statement text', () => {
    const mt940Data = `:20:START
:25:DE89370400440532013000
:28C:00001
:60F:C260801EUR1000,00
:61:2608150815CR120,50NTRFNONREF
:86:SEPA-GUTSCHRIFT?32Anna Schmidt?20Bestellung ORD-112233
:61:2608140814DR45,00NTRFNONREF
:86:SEPA-LASTSCHRIFT?32DHL Express?20Versandkosten`;

    const parsed = service.parseMt940(mt940Data);
    expect(parsed.length).toBe(2);

    expect(parsed[0].bookingDate).toBe('2026-08-15');
    expect(parsed[0].amount).toBe(120.5);
    expect(parsed[0].counterpartyName).toBe('Anna Schmidt');

    expect(parsed[1].bookingDate).toBe('2026-08-14');
    expect(parsed[1].amount).toBe(-45.0);
  });

  it('should match incoming bank payment with an existing store order and calculate 100% confidence', () => {
    const tx: BankTransaction = {
      id: 'test-tx-1',
      bookingDate: '2026-08-16',
      counterpartyName: 'Tobias Meyer',
      purpose: 'Zahlung fuer Bestellung ORD-100200',
      amount: 89.99,
      currency: 'EUR',
      status: 'pending',
    };

    // Inject a pending store order with matching number and amount
    mockStoreOrders.set([
      {
        id: 'ord-test-1',
        orderNumber: 'ORD-100200',
        status: 'confirmed',
        createdAt: '2026-08-15T10:00:00Z',
        items: [],
        customer: {
          firstName: 'Tobias',
          lastName: 'Meyer',
          email: 'tobias@test.de',
          street: 'Teststr.',
          houseNumber: '1',
          zip: '10115',
          city: 'Berlin',
          country: 'Deutschland',
          shippingMethod: 'dhl_standard',
          paymentMethod: 'bank_transfer',
        },
        subtotal: 84.0,
        shippingCost: 5.99,
        total: 89.99,
        paymentStatus: 'pending',
        paymentMethod: 'bank_transfer',
      },
    ]);

    const matchedTx = service.runMatchingEngine(tx);
    expect(matchedTx.match).toBeTruthy();
    expect(matchedTx.match?.confidence).toBe(100);
    expect(matchedTx.match?.confidenceLabel).toBe('exact');
    expect(matchedTx.match?.targetReference).toBe('ORD-100200');
  });

  it('should book transaction and update store order payment status', async () => {
    mockStoreOrders.set([
      {
        id: 'ord-book-1',
        orderNumber: 'ORD-BOOK-99',
        status: 'confirmed',
        createdAt: '2026-08-15T10:00:00Z',
        items: [],
        customer: {
          firstName: 'Klaus',
          lastName: 'Mueller',
          email: 'klaus@test.de',
          street: 'Teststr.',
          houseNumber: '1',
          zip: '10115',
          city: 'Berlin',
          country: 'Deutschland',
          shippingMethod: 'dhl_standard',
          paymentMethod: 'bank_transfer',
        },
        subtotal: 50.0,
        shippingCost: 0,
        total: 50.0,
        paymentStatus: 'pending',
        paymentMethod: 'bank_transfer',
      },
    ]);

    const tx: BankTransaction = {
      id: 'tx-book-test',
      bookingDate: '2026-08-16',
      counterpartyName: 'Klaus Mueller',
      purpose: 'Bestellung ORD-BOOK-99',
      amount: 50.0,
      currency: 'EUR',
      status: 'pending',
    };

    const matched = service.runMatchingEngine(tx);
    service.transactions.set([matched]);

    const result = await service.bookTransaction('tx-book-test');
    expect(result.success).toBe(true);

    const updatedTx = service.transactions().find((t) => t.id === 'tx-book-test');
    expect(updatedTx?.status).toBe('booked');

    const updatedOrder = mockStoreOrders().find((o) => o.id === 'ord-book-1');
    expect(updatedOrder?.paymentStatus).toBe('paid');
  });

  it('does not treat an unknown draft purchase price as a zero-priced bank match', () => {
    mockPurchases.set([
      {
        id: 'purchase-without-price',
        workspace_id: 'ws-1',
        type: 'single',
        title: 'Unbekannter Ankauf',
        purchase_date: '2026-08-31',
        purchase_price: null,
        cost_allocation_mode: 'even',
        entry_status: 'draft',
      } as unknown as Purchase,
    ]);
    const transaction: BankTransaction = {
      id: 'unknown-price-transaction',
      bookingDate: '2026-08-31',
      counterpartyName: 'Unbekannter Ankauf',
      purpose: 'Unbekannter Ankauf',
      amount: -0.01,
      currency: 'EUR',
      status: 'pending',
    };

    const result = service.runMatchingEngine(transaction);

    expect(result.match?.targetType).not.toBe('purchase');
  });

  describe('Speichern in der Datenbank', () => {
    /**
     * Der Kontenabgleich lag frueher nur im Browser-Speicher: Die Tabelle
     * `bank_transactions` wurde gelesen, aber nie beschrieben. Ein anderes
     * Geraet zeigte nichts, ein geleerter Browser loeschte alles, und die
     * naechtliche Sicherung erfasste nichts davon.
     *
     * Diese Tests pruefen, was tatsaechlich an die Datenbank geschickt wird -
     * ohne echte Verbindung, damit sie ueberall laufen.
     */
    interface Gesendet {
      funktion?: string;
      parameter?: Record<string, unknown>;
    }

    function mitAttrappe(): { gesendet: Gesendet } {
      const gesendet: Gesendet = {};

      const client = {
        rpc(funktion: string, parameter: Record<string, unknown>) {
          gesendet.funktion = funktion;
          gesendet.parameter = parameter;
          const transaktionen = parameter['p_transactions'] as unknown[];
          return Promise.resolve({ data: transaktionen.length, error: null });
        },
      };

      const persistenceInjector = createEnvironmentInjector(
        [
          { provide: SupabaseService, useValue: { client } },
          { provide: WorkspaceService, useValue: { currentWorkspace: () => ({ id: 'ws-1' }) } },
        ],
        injector,
      );
      service = runInInjectionContext(persistenceInjector, () => new BankReconciliationService());

      return { gesendet };
    }

    const beispiel: BankTransaction = {
      id: '11111111-1111-4111-8111-111111111111',
      bookingDate: '2026-08-20',
      counterpartyName: 'Max Mustermann',
      counterpartyIban: 'DE89 1005 0000 1234 5678 90',
      purpose: 'Bestellung ORD-1 Webshop',
      amount: 149.99,
      currency: 'EUR',
      sourceFormat: 'csv_sparkasse',
      status: 'pending',
    };

    it('schickt die Bewegungen atomar an die Replace-Funktion', async () => {
      const { gesendet } = mitAttrappe();
      service.transactions.set([beispiel]);

      await service.ignoreTransaction(beispiel.id);

      expect(gesendet.funktion).toBe('replace_bank_transactions');
      expect(gesendet.parameter?.['p_transactions']).toHaveLength(1);
    });

    it('uebersetzt die Felder in die Spalten der Tabelle', async () => {
      const { gesendet } = mitAttrappe();
      service.transactions.set([beispiel]);

      await service.ignoreTransaction(beispiel.id);

      const zeile = (gesendet.parameter?.['p_transactions'] as Record<string, unknown>[])[0];
      expect(gesendet.parameter?.['p_workspace_id']).toBe('ws-1');
      expect(zeile['booking_date']).toBe('2026-08-20');
      expect(zeile['counterparty_name']).toBe('Max Mustermann');
      expect(zeile['amount']).toBe(149.99);
      // Der Status kommt aus der gerade ausgefuehrten Aenderung mit.
      expect(zeile['status']).toBe('ignored');
    });

    it('übergibt beim Zurücksetzen eine leere Liste an dieselbe Transaktion', async () => {
      const { gesendet } = mitAttrappe();
      service.transactions.set([beispiel]);

      await service.resetStatement();

      expect(gesendet.funktion).toBe('replace_bank_transactions');
      expect(gesendet.parameter?.['p_transactions']).toEqual([]);
    });
  });
  describe('Manuelle Zuordnung', () => {
    const tx: BankTransaction = {
      id: 'manual-tx',
      bookingDate: '2026-10-19',
      counterpartyName: 'Käufer',
      purpose: 'Hemd',
      amount: 80,
      currency: 'EUR',
      status: 'pending',
    };
    const match = {
      targetType: 'sale' as const,
      targetId: 'sale-1',
      targetReference: 'VK-1',
      targetAmount: 80,
      confidence: 0,
      confidenceLabel: 'probable' as const,
      reason: 'Manuell',
    };
    it('speichert manuell als bereit und bucht nicht automatisch', async () => {
      service.transactions.set([tx]);
      expect((await service.manualAssign(tx.id, match)).success).toBe(true);
      expect(service.transactions()[0]).toMatchObject({
        status: 'matched',
        match: { confidence: 100, confidenceLabel: 'manual' },
      });
      expect(service.transactions()[0].bookedAt).toBeUndefined();
    });
    it('verändert gebuchte und ignorierte Bewegungen nicht', async () => {
      for (const status of ['booked', 'ignored'] as const) {
        service.transactions.set([{ ...tx, status }]);
        expect((await service.manualAssign(tx.id, match)).success).toBe(false);
        expect(service.transactions()[0].status).toBe(status);
      }
    });
    it('verhindert doppelte Ziele, falsche Richtung und unbekannte Zielarten', async () => {
      service.transactions.set([tx, { ...tx, id: 'already', status: 'booked', match }]);
      expect((await service.manualAssign(tx.id, match)).success).toBe(false);
      service.transactions.set([tx]);
      expect(
        (await service.manualAssign(tx.id, { ...match, targetType: 'purchase' })).success,
      ).toBe(false);
      expect((await service.manualAssign(tx.id, { ...match, targetType: 'unknown' })).success).toBe(
        false,
      );
    });
  });
});
